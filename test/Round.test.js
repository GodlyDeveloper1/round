const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const U = (n) => ethers.parseUnits(String(n), 6); // QUSDC has 6 decimals
const DAY = 86400;
const terms = (o = {}) => ({
  contribution: U(10),
  periodLength: DAY,
  joinWindow: DAY,
  depositMultiplier: 1,
  blockDefaulters: false,
  ...o,
});

describe("Round", () => {
  let round, token, free, paidStore, owner, a, b, c, d, outsider;

  beforeEach(async () => {
    [owner, a, b, c, d, outsider] = await ethers.getSigners();
    token = await (await ethers.getContractFactory("MockQUSDC")).deploy();
    free = await (await ethers.getContractFactory("MockNameStore")).deploy(false);
    paidStore = await (await ethers.getContractFactory("MockNameStore")).deploy(true);
    round = await (await ethers.getContractFactory("Round")).deploy(token, free, paidStore);

    await free.set("ada.qie", a.address);
    await free.set("bola.qie", b.address);
    await paidStore.set("chi.qie", c.address);
    await paidStore.set("dee.qie", d.address);
    for (const s of [a, b, c, d, outsider]) {
      await token.mint(s.address, U(1000));
      await token.connect(s).approve(round, ethers.MaxUint256);
    }
  });

  const create = async (ids = ["ada.qie", "bola.qie", "chi.qie"], t = terms(), addrs) => {
    addrs = addrs || ids.map(() => ethers.ZeroAddress);
    await round.connect(owner).createCircle("Test circle", ids, addrs, t);
    return await round.circleCount();
  };
  const joinAll = async (id, signers = [a, b, c]) => {
    for (const s of signers) await round.connect(s).join(id);
  };
  const bal = async (s) => token.balanceOf(s.address ?? s);
  const pastDeadline = async (id) => time.increaseTo((await round.deadline(id)) + 1n);

  describe("QIE ID resolution", () => {
    it("resolves free names first, then paid names", async () => {
      expect(await round.resolve("ada.qie")).to.equal(a.address);
      expect(await round.resolve("chi.qie")).to.equal(c.address);
      expect(await round.resolve("nobody.qie")).to.equal(ethers.ZeroAddress);
    });

    it("prefers the free record when both stores hold the name", async () => {
      await paidStore.set("ada.qie", d.address);
      expect(await round.resolve("ada.qie")).to.equal(a.address);
    });

    it("stores names and payout order at creation", async () => {
      const id = await create();
      expect(await round.order(id)).to.deep.equal([a.address, b.address, c.address]);
      expect(await round.names(id)).to.deep.equal(["ada.qie", "bola.qie", "chi.qie"]);
      expect(await round.circlesOf(b.address)).to.deep.equal([id]);
    });

    it("reverts on an unknown name", async () => {
      await expect(create(["ada.qie", "ghost.qie"])).to.be.revertedWithCustomError(round, "NameNotFound").withArgs("ghost.qie");
    });

    it("accepts raw addresses where the name is empty", async () => {
      const id = await create(["ada.qie", ""], terms(), [ethers.ZeroAddress, outsider.address]);
      expect(await round.order(id)).to.deep.equal([a.address, outsider.address]);
    });

    it("rejects duplicates and bad terms", async () => {
      await expect(create(["ada.qie", "ada.qie"])).to.be.revertedWithCustomError(round, "DuplicateMember");
      await expect(create(["ada.qie"])).to.be.revertedWithCustomError(round, "BadParams");
      await expect(create(undefined, terms({ contribution: 0 }))).to.be.revertedWithCustomError(round, "BadParams");
      await expect(create(undefined, terms({ periodLength: 10 }))).to.be.revertedWithCustomError(round, "BadParams");
      await expect(create(undefined, terms({ depositMultiplier: 0 }))).to.be.revertedWithCustomError(round, "BadParams");
      await expect(create(["ada.qie", ""])).to.be.revertedWithCustomError(round, "BadParams");
    });
  });

  describe("joining", () => {
    it("takes the deposit and starts when everyone is in", async () => {
      const id = await create();
      await round.connect(a).join(id);
      await round.connect(b).join(id);
      expect((await round.circle(id)).status).to.equal(0n);
      await expect(round.connect(c).join(id)).to.emit(round, "Started");
      const circ = await round.circle(id);
      expect(circ.status).to.equal(1n);
      expect(await bal(round)).to.equal(U(30));
      expect(await round.deadline(id)).to.equal(circ.start + BigInt(DAY));
    });

    it("rejects outsiders, double joins and late joins", async () => {
      const id = await create();
      await expect(round.connect(outsider).join(id)).to.be.revertedWithCustomError(round, "NotInvited");
      await round.connect(a).join(id);
      await expect(round.connect(a).join(id)).to.be.revertedWithCustomError(round, "AlreadyJoined");
      await time.increase(DAY + 1);
      await expect(round.connect(b).join(id)).to.be.revertedWithCustomError(round, "TooLate");
    });

    it("cancel refunds deposits; only creator may cancel early", async () => {
      const id = await create();
      await round.connect(a).join(id);
      await expect(round.connect(b).cancel(id)).to.be.revertedWithCustomError(round, "TooEarly");
      await time.increase(DAY + 1);
      await round.connect(b).cancel(id);
      const before = await bal(a);
      await round.connect(a).withdraw(id);
      expect((await bal(a)) - before).to.equal(U(10));
      await expect(round.connect(a).withdraw(id)).to.be.revertedWithCustomError(round, "NothingToWithdraw");
      await expect(round.connect(b).withdraw(id)).to.be.revertedWithCustomError(round, "NothingToWithdraw");
    });

    it("deposit multiplier scales the deposit", async () => {
      const id = await create(undefined, terms({ depositMultiplier: 2 }));
      await round.connect(a).join(id);
      expect((await round.member(id, a.address)).depositLeft).to.equal(U(20));
    });
  });

  describe("happy path", () => {
    it("pays each pot automatically in order and returns deposits", async () => {
      const id = await create();
      await joinAll(id);
      const start = { a: await bal(a), b: await bal(b), c: await bal(c) };

      for (const [p, rcpt] of [[0, a], [1, b], [2, c]]) {
        await round.connect(a).contribute(id);
        await round.connect(b).contribute(id);
        await expect(round.connect(c).contribute(id)).to.emit(round, "Payout").withArgs(id, p, rcpt.address, U(30));
      }
      expect((await round.circle(id)).status).to.equal(2n);
      // Everyone paid 30 and received 30.
      expect(await bal(a)).to.equal(start.a);
      for (const s of [a, b, c]) await round.connect(s).withdraw(id);
      expect(await bal(round)).to.equal(0n);
      const r = await round.reputation(a.address);
      expect(r.circlesCompleted).to.equal(1n);
      expect(r.onTimePayments).to.equal(3n);
      expect(r.defaults).to.equal(0n);
    });

    it("blocks contributions outside the active state and double pays", async () => {
      const id = await create();
      await expect(round.connect(a).contribute(id)).to.be.revertedWithCustomError(round, "WrongStatus");
      await joinAll(id);
      await round.connect(a).contribute(id);
      await expect(round.connect(a).contribute(id)).to.be.revertedWithCustomError(round, "AlreadyPaid");
      await expect(round.connect(outsider).contribute(id)).to.be.revertedWithCustomError(round, "NotInvited");
      await expect(round.connect(a).withdraw(id)).to.be.revertedWithCustomError(round, "WrongStatus");
    });

    it("settle is not allowed before the deadline", async () => {
      const id = await create();
      await joinAll(id);
      await expect(round.settle(id)).to.be.revertedWithCustomError(round, "TooEarly");
    });

    it("a late but paid share still counts toward the pot", async () => {
      const id = await create();
      await joinAll(id);
      await round.connect(a).contribute(id);
      await round.connect(b).contribute(id);
      await time.increase(DAY + 10);
      await expect(round.connect(c).contribute(id)).to.emit(round, "Payout").withArgs(id, 0, a.address, U(30));
      expect((await round.reputation(c.address)).missedPayments).to.equal(1n);
    });
  });

  describe("defaults", () => {
    it("a miss before collecting is covered by the deposit and repaid from the member's own pot", async () => {
      const id = await create();
      await joinAll(id);
      // Period 0 (recipient ada): chi misses.
      await round.connect(a).contribute(id);
      await round.connect(b).contribute(id);
      await time.increase(DAY + 1);
      const aBefore = await bal(a);
      await expect(round.settle(id)).to.emit(round, "CoveredFromDeposit").withArgs(id, 0, c.address, U(10), false);
      expect((await bal(a)) - aBefore).to.equal(U(30)); // ada's pot is whole
      expect((await round.member(id, c.address)).depositLeft).to.equal(0n);

      // Period 1 (bola): all pay.
      for (const s of [a, b, c]) await round.connect(s).contribute(id);
      // Period 2 (chi): chi's pot first refills chi's deposit.
      const cBefore = await bal(c);
      await round.connect(a).contribute(id);
      await round.connect(b).contribute(id);
      await round.connect(c).contribute(id);
      expect((await bal(c)) - cBefore).to.equal(U(30 - 10 - 10)); // paid 10, got 30 - 10 refill
      const m = await round.member(id, c.address);
      expect(m.depositLeft).to.equal(U(10));
      expect(m.defaulted).to.equal(false);
      expect((await round.reputation(c.address)).circlesCompleted).to.equal(1n);
      for (const s of [a, b, c]) await round.connect(s).withdraw(id);
      expect(await bal(round)).to.equal(0n);
    });

    it("a member who collected and then misses forfeits the deposit to the members owed", async () => {
      const id = await create();
      await joinAll(id);
      // Period 0: ada collects.
      for (const s of [a, b, c]) await round.connect(s).contribute(id);
      // Period 1: ada vanishes.
      await round.connect(b).contribute(id);
      await round.connect(c).contribute(id);
      await pastDeadline(id);
      const bBefore = await bal(b);
      await expect(round.settle(id))
        .to.emit(round, "CoveredFromDeposit").withArgs(id, 1, a.address, U(10), true)
        .and.to.emit(round, "Defaulted").withArgs(id, a.address);
      expect((await bal(b)) - bBefore).to.equal(U(30)); // bola made whole
      const r = await round.reputation(a.address);
      expect(r.defaults).to.equal(1n);
      // Period 2: ada misses again, deposit gone -> chi is short 10.
      await round.connect(b).contribute(id);
      await round.connect(c).contribute(id);
      await pastDeadline(id);
      const cBefore = await bal(c);
      await expect(round.settle(id)).to.emit(round, "Shortfall").withArgs(id, 2, a.address, U(10));
      expect((await bal(c)) - cBefore).to.equal(U(20));
      expect((await round.circle(id)).status).to.equal(2n);
      expect((await round.reputation(a.address)).circlesCompleted).to.equal(0n);
      expect((await round.reputation(b.address)).circlesCompleted).to.equal(1n);
      await expect(round.connect(a).withdraw(id)).to.be.revertedWithCustomError(round, "NothingToWithdraw");
    });

    it("uncovered misses before collecting are withheld from the defaulter's pot and paid to those shorted", async () => {
      // 4 members, dee is last; dee misses periods 0,1,2 with a 1x deposit.
      const id = await create(["ada.qie", "bola.qie", "chi.qie", "dee.qie"]);
      await joinAll(id, [a, b, c, d]);
      const start = { a: await bal(a), b: await bal(b), c: await bal(c) };
      for (let p = 0; p < 3; p++) {
        for (const s of [a, b, c]) await round.connect(s).contribute(id);
        await pastDeadline(id);
        await round.settle(id);
      }
      // Period 0 covered by deposit (40), periods 1 & 2 short 10 each (30).
      expect(await round.shortBy(id, 1, d.address)).to.equal(U(10));
      expect((await round.member(id, d.address)).defaulted).to.equal(true);
      // Period 3: dee's turn. Pot 40 (dee pays now). 10 refills deposit, 10 to bola, 10 to chi, 10 to dee.
      for (const s of [a, b, c, d]) await round.connect(s).contribute(id);
      expect(await round.potPaid(id, 3)).to.equal(U(10));
      // Everyone else ends exactly even (paid 40, received 40).
      expect(await bal(a)).to.equal(start.a); // paid 40, received 40; deposit still inside
      for (const s of [a, b, c, d]) await round.connect(s).withdraw(id);
      expect(await bal(a)).to.equal(start.a + U(10)); // deposit returned
      expect(await bal(b)).to.equal(start.b + U(10)); // deposit returned
      expect(await bal(c)).to.equal(start.c + U(10));
      expect(await bal(round)).to.equal(0n);
      expect((await round.reputation(d.address)).defaults).to.equal(1n);
    });

    it("blockDefaulters keeps recorded defaulters out of new circles", async () => {
      const id = await create();
      await joinAll(id);
      for (const s of [a, b, c]) await round.connect(s).contribute(id);
      await pastDeadline(id);
      await round.settle(id); // ada, bola, chi all miss; ada already collected -> default
      expect((await round.reputation(a.address)).defaults).to.equal(1n);
      const id2 = await create(undefined, terms({ blockDefaulters: true }));
      await expect(round.connect(a).join(id2)).to.be.revertedWithCustomError(round, "HasDefaulted");
      await round.connect(b).join(id2);
    });

    it("everyone missing still advances and nothing is lost", async () => {
      const id = await create();
      await joinAll(id);
      for (let p = 0; p < 3; p++) {
        await pastDeadline(id);
        await round.settle(id);
      }
      expect((await round.circle(id)).status).to.equal(2n);
      for (const s of [a, b, c]) {
        try { await round.connect(s).withdraw(id); } catch (_) {}
      }
      expect(await bal(round)).to.equal(0n);
    });
  });

  it("paidStatus reports who has paid this period", async () => {
    const id = await create();
    await joinAll(id);
    await round.connect(b).contribute(id);
    expect(await round.paidStatus(id, 0)).to.deep.equal([false, true, false]);
  });
  it("invariant: random pay/miss patterns never lose or create money", async () => {
    const signers = [a, b, c, d];
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let run = 0; run < 12; run++) {
      const id = await create(["ada.qie", "bola.qie", "chi.qie", "dee.qie"], terms({ depositMultiplier: 1 + (run % 3) }));
      const before = await Promise.all(signers.map(bal));
      const roundBefore = await bal(round);
      await joinAll(id, signers);
      for (let p = 0; p < 4; p++) {
        let all = true;
        for (const s of signers) {
          if (rnd() < 0.7) await round.connect(s).contribute(id); else all = false;
        }
        if (!all) { await pastDeadline(id); await round.settle(id); }
      }
      expect((await round.circle(id)).status).to.equal(2n);
      let held = 0n;
      for (const s of signers) held += (await round.member(id, s.address)).depositLeft;
      expect((await bal(round)) - roundBefore).to.equal(held);
      for (const s of signers) { try { await round.connect(s).withdraw(id); } catch (_) {} }
      const after = await Promise.all(signers.map(bal));
      const delta = after.reduce((x, y) => x + y, 0n) - before.reduce((x, y) => x + y, 0n);
      // Money only moves between members: nothing is lost or created.
      expect(delta).to.equal(0n);
      expect(await bal(round)).to.equal(roundBefore);
    }
  });
});

describe("Testnet helpers", () => {
  it("TestNames works as a QIE ID store for Round, and TestQUSDC drips", async () => {
    const [a, b] = await ethers.getSigners();
    const tok = await (await ethers.getContractFactory("TestQUSDC")).deploy();
    const names = await (await ethers.getContractFactory("TestNames")).deploy();
    const round = await (await ethers.getContractFactory("Round")).deploy(tok, names, names);
    await names.connect(a).claim("ada.qie");
    await expect(names.connect(b).claim("ada.qie")).to.be.revertedWith("name taken");
    expect(await round.resolve("ada.qie")).to.equal(a.address);
    expect(await names.nameOf(a.address)).to.equal("ada.qie");
    await names.connect(a).claim("ada2.qie");
    expect(await round.resolve("ada.qie")).to.equal(ethers.ZeroAddress);
    await tok.connect(b).faucet();
    expect(await tok.balanceOf(b.address)).to.equal(100_000000n);
  });
});

describe("Rules simulator (web/src/extras.js) matches the contract", () => {
  it("gives every member the same result as Round on random miss patterns", async () => {
    const { simulate } = await import("../web/src/extras.js");
    const [, a, b, c, d] = await ethers.getSigners();
    const signers = [a, b, c, d];
    const token = await (await ethers.getContractFactory("MockQUSDC")).deploy();
    const names = await (await ethers.getContractFactory("TestNames")).deploy();
    const round = await (await ethers.getContractFactory("Round")).deploy(token, names, names);
    for (const s of signers) { await token.mint(s.address, U(100000)); await token.connect(s).approve(round, ethers.MaxUint256); }
    let seed = 11;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let run = 0; run < 10; run++) {
      const mult = 1 + (run % 2);
      const miss = [0, 1, 2, 3].map(() => [0, 1, 2, 3].map(() => rnd() < 0.3));
      await round.createCircle("sim", ["", "", "", ""], signers.map((s) => s.address),
        { contribution: U(10), periodLength: 86400, joinWindow: 86400, depositMultiplier: mult, blockDefaulters: false });
      const id = await round.circleCount();
      const before = await Promise.all(signers.map((s) => token.balanceOf(s.address)));
      for (const s of signers) await round.connect(s).join(id);
      for (let p = 0; p < 4; p++) {
        let all = true;
        for (let i = 0; i < 4; i++) { if (!miss[p][i]) await round.connect(signers[i]).contribute(id); else all = false; }
        if (!all) { await time.increaseTo((await round.deadline(id)) + 1n); await round.settle(id); }
      }
      for (const s of signers) { try { await round.connect(s).withdraw(id); } catch (_) {} }
      const after = await Promise.all(signers.map((s) => token.balanceOf(s.address)));
      const sim = simulate({ n: 4, C: 10, depositMult: mult, miss });
      for (let i = 0; i < 4; i++) {
        expect(Number(after[i] - before[i]) / 1e6).to.equal(sim.members[i].net, `run ${run} member ${i}`);
        expect((await round.member(id, signers[i].address)).defaulted).to.equal(sim.members[i].defaulted);
      }
    }
  });
});
