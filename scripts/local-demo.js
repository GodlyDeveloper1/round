// Local end-to-end check: deploys mocks + Round on a hardhat node and walks a circle into period 2.
const { ethers } = require("hardhat");
async function main() {
  const [owner, a, b, c] = await ethers.getSigners();
  const token = await (await ethers.getContractFactory("MockQUSDC")).deploy();
  const free = await (await ethers.getContractFactory("MockNameStore")).deploy(false);
  const paid = await (await ethers.getContractFactory("MockNameStore")).deploy(true);
  const round = await (await ethers.getContractFactory("Round")).deploy(token, free, paid);
  await free.set("ada.qie", a.address); await free.set("kofi.qie", b.address); await paid.set("mei.qie", c.address);
  for (const s of [a, b, c]) { await token.mint(s.address, 100_000000n); await token.connect(s).approve(round, ethers.MaxUint256); }
  await round.createCircle("December savings circle", ["ada.qie", "kofi.qie", "mei.qie"], [ethers.ZeroAddress, ethers.ZeroAddress, ethers.ZeroAddress],
    { contribution: 5_000000n, periodLength: 604800, joinWindow: 86400, depositMultiplier: 1, blockDefaulters: true });
  for (const s of [a, b, c]) await round.connect(s).join(1);
  for (const s of [a, b, c]) await round.connect(s).contribute(1);
  await round.connect(c).contribute(1);
  console.log("ROUND=" + (await round.getAddress()));
}
main().catch((e) => { console.error(e); process.exit(1); });
