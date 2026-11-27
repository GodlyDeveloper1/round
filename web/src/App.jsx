import React, { useCallback, useEffect, useMemo, useState } from "react";
import Ring from "./Ring.jsx";
import {
  ROUND_ADDRESS, QUSDC, EXPLORER, DEX_URL, connect, injected, isQieWallet, resolveName, reverseName,
  trustSignal, loadCircle, roundRead, qusdcRead, signerContracts, withAllowance, fmt, toUnits, short,
} from "./chain.js";

const GITHUB = "https://github.com/GodlyDeveloper1/round";
const DEPLOYED = !/^0x0+$/.test(ROUND_ADDRESS);

// ───────────────────────── routing ─────────────────────────
function useRoute() {
  const [hash, setHash] = useState(window.location.hash || "#/");
  useEffect(() => {
    const f = () => { setHash(window.location.hash || "#/"); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return hash.slice(1);
}

// ───────────────────────── wallet ─────────────────────────
function useWallet() {
  const [account, setAccount] = useState(null);
  const [name, setName] = useState(null);
  const [balance, setBalance] = useState(null);
  const [error, setError] = useState(null);

  const refresh = useCallback(async (a) => {
    if (!a) return;
    try { setBalance(await qusdcRead.balanceOf(a)); } catch { /* rpc hiccup */ }
  }, []);

  useEffect(() => {
    const p = injected();
    if (!p) return;
    p.request({ method: "eth_accounts" }).then((a) => a[0] && setAccount(a[0])).catch(() => {});
    const onAcc = (a) => setAccount(a[0] || null);
    p.on?.("accountsChanged", onAcc);
    p.on?.("chainChanged", () => window.location.reload());
    return () => p.removeListener?.("accountsChanged", onAcc);
  }, []);

  useEffect(() => {
    setName(null);
    if (!account) return;
    refresh(account);
    reverseName(account).then(setName);
  }, [account, refresh]);

  const doConnect = async () => {
    setError(null);
    try { setAccount(await connect()); } catch (e) { setError(e.message); }
  };
  return { account, name, balance, error, connect: doConnect, refresh: () => refresh(account) };
}

// ───────────────────────── shared bits ─────────────────────────
function Header({ wallet }) {
  return (
    <header className="bar">
      <a href="#/" className="mark" aria-label="Round home">
        <svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true">
          <circle cx="20" cy="20" r="17" fill="var(--paper)" stroke="var(--ink)" strokeWidth="4" />
          <path d="M20 3 A17 17 0 0 1 37 20 L20 20Z" fill="var(--red)" stroke="var(--ink)" strokeWidth="3" />
          <circle cx="20" cy="20" r="6" fill="var(--blue)" stroke="var(--ink)" strokeWidth="3" />
        </svg>
        <span>Round</span>
      </a>
      <nav>
        <a href="#/new">Start a circle</a>
        <a href="#/mine">My circles</a>
      </nav>
      {wallet.account ? (
        <div className="who" title={wallet.account}>
          <strong>{wallet.name || short(wallet.account)}</strong>
          <span>{wallet.balance != null ? `${fmt(wallet.balance)} QUSDC` : "…"}</span>
        </div>
      ) : (
        <button className="btn btn-ink" onClick={wallet.connect}>Connect QIE Wallet</button>
      )}
    </header>
  );
}

function Notice({ kind = "info", children }) {
  return <div className={`notice notice-${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

function useCountdown(ts) {
  const [now, setNow] = useState(Date.now() / 1000);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, ts - now);
  const d = Math.floor(left / 86400), h = Math.floor((left % 86400) / 3600), m = Math.floor((left % 3600) / 60), s = Math.floor(left % 60);
  const text = d > 0 ? `${d}d ${h}h ${m}m` : h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
  return { left, text };
}

const describeErr = (e) => {
  if (e?.code === 4001 || e?.code === "ACTION_REJECTED") return "You cancelled the request in your wallet.";
  const known = {
    NameNotFound: "One of those QIE IDs doesn't resolve to an address. Check the spelling.",
    DuplicateMember: "The same wallet appears twice in the list.",
    NotInvited: "This wallet isn't in this circle. Switch to the invited wallet.",
    AlreadyJoined: "You've already joined this circle.",
    TooLate: "The join window has closed.",
    TooEarly: "The deadline hasn't passed yet.",
    AlreadyPaid: "You've already paid this period.",
    HasDefaulted: "This circle doesn't accept wallets with a recorded Round default.",
    WrongStatus: "The circle isn't in the right stage for that.",
    NothingToWithdraw: "There's nothing left for you to withdraw.",
    BadParams: "Some of the circle settings aren't valid.",
  };
  const msg = e?.shortMessage || e?.message || String(e);
  for (const k of Object.keys(known)) if (msg.includes(k)) return known[k];
  if (/insufficient funds/i.test(msg)) return "Not enough QIE for gas. Top up a little QIE and try again.";
  if (/transfer amount exceeds balance|exceeds balance/i.test(msg)) return "Not enough QUSDC in this wallet.";
  return msg.length > 160 ? msg.slice(0, 160) + "…" : msg;
};

// ───────────────────────── landing ─────────────────────────
const DEMO = ["ada.qie", "kofi.qie", "mei.qie", "luis.qie", "priya.qie", "sam.qie"];

function Landing() {
  const [cur, setCur] = useState(2);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setCur((c) => (c + 1) % (DEMO.length + 2)), 1600);
    return () => clearInterval(t);
  }, []);
  const c = Math.min(cur, DEMO.length - 1);
  const members = DEMO.map((label, i) => ({
    label, collected: i < c, paid: i !== 4 && i !== c + 1,
  }));

  return (
    <main>
      <section className="hero">
        <div className="hero-copy">
          <h1>Savings circles that keep their promises.</h1>
          <p className="lede">
            Ajo, tanda, susu, hui, chit fund, paluwagan: everyone pays in, one person takes the pot each
            turn. Round runs the circle on QIE, so the people who wait their turn are paid as surely as the
            person who goes first.
          </p>
          <div className="row">
            <a className="btn btn-red" href="#/new">Start a circle</a>
            <a className="btn btn-plain" href="#how">See how it works</a>
          </div>
        </div>
        <div className="hero-ring">
          <Ring members={members} current={c} potLabel="60 QUSDC" />
        </div>
      </section>

      <section className="flaw">
        <div className="flaw-a">
          <h2>Every circle has one weak spot.</h2>
          <p>
            Someone takes the pot early, then stops paying. The members at the end of the line have paid
            in every period and come up short. It's the reason many people won't join a circle with
            anyone they don't know.
          </p>
        </div>
        <div className="flaw-b">
          <h2>Round closes it.</h2>
          <p>
            Everyone posts a deposit when they join. If you miss a payment after you've collected, your
            deposit pays the people you owe, automatically. Nobody can stop that from happening: not you,
            not the person who started the circle, not us.
          </p>
        </div>
      </section>

      <section id="how" className="how">
        <h2>How a circle runs</h2>
        <ol>
          <li>
            <h3>Invite by QIE ID</h3>
            <p>List your members by name, like <em>ada.qie</em>. Round looks each name up on-chain and fixes the payout order.</p>
          </li>
          <li>
            <h3>Everyone posts a deposit</h3>
            <p>One period's share by default, held in QUSDC by the contract. The circle starts when the last member joins.</p>
          </li>
          <li>
            <h3>Pay each period</h3>
            <p>When the last share lands, the whole pot goes to that period's member. Miss the deadline and your deposit covers your share.</p>
          </li>
          <li>
            <h3>Take your deposit back</h3>
            <p>When the last pot is paid, withdraw what's left of your deposit. Your record of completed circles stays on-chain.</p>
          </li>
        </ol>
      </section>

      <section className="rules">
        <h2>The rules, exactly</h2>
        <dl>
          <dt>Miss before your turn</dt>
          <dd>Your deposit fills the gap so today's pot is whole. Your own pot refills your deposit later.</dd>
          <dt>Miss after your turn</dt>
          <dd>Your deposit goes to the members you owe, and a default is recorded against your wallet.</dd>
          <dt>Deposit runs out</dt>
          <dd>The shortfall is held back from your own pot and paid to the members you shorted.</dd>
          <dt>Not everyone joins</dt>
          <dd>After the join window, anyone can cancel and every deposit can be withdrawn in full.</dd>
        </dl>
      </section>

      <section className="stack">
        <h2>Built on QIE</h2>
        <ul>
          <li><strong>QUSDC</strong> Contributions, deposits and pots are dollars, not a volatile coin.</li>
          <li><strong>QIE ID</strong> Members are invited by name. The contract resolves each name on-chain.</li>
          <li><strong>QIE Wallet</strong> Every approval and payment is signed in the member's own wallet.</li>
          <li><strong>QIEDEX</strong> Members without QUSDC can swap QIE for it in one step.</li>
          <li><strong>On-chain record</strong> Circles completed and defaults are public, so the next circle knows who it's inviting.</li>
        </ul>
      </section>

      <footer className="foot">
        <span>Round runs on QIE mainnet.</span>
        {DEPLOYED && <a href={`${EXPLORER}/address/${ROUND_ADDRESS}`} target="_blank" rel="noreferrer">Contract {short(ROUND_ADDRESS)}</a>}
        <a href={GITHUB} target="_blank" rel="noreferrer">Source on GitHub</a>
      </footer>
    </main>
  );
}

// ───────────────────────── create ─────────────────────────
const PERIODS = [
  ["600", "10 minutes (demo)"],
  ["86400", "Every day"],
  ["604800", "Every week"],
  ["1209600", "Every two weeks"],
  ["2592000", "Every 30 days"],
];

function MemberRow({ row, i, onChange, onRemove, canRemove }) {
  return (
    <li className={`mrow ${row.state}`}>
      <span className="mrow-turn" aria-label={`Turn ${i + 1}`}>{i + 1}</span>
      <input
        aria-label={`Member ${i + 1} QIE ID`}
        placeholder="name.qie"
        value={row.input}
        onChange={(e) => onChange({ input: e.target.value, state: "idle", address: null, trust: null })}
        onBlur={() => onChange(null, true)}
      />
      <span className="mrow-out">
        {row.state === "checking" && "Looking up…"}
        {row.state === "ok" && (
          <>
            <code>{short(row.address)}</code>
            {row.trust && <span className="trust" title={row.trust.parts.map((p) => `${p[0]}: ${p[1] >= 0 ? "+" : ""}${p[1]}`).join("\n")}>trust {row.trust.score}</span>}
          </>
        )}
        {row.state === "missing" && "No address for this name"}
      </span>
      {canRemove && <button type="button" className="x" onClick={onRemove} aria-label={`Remove member ${i + 1}`}>×</button>}
    </li>
  );
}

function Create({ wallet }) {
  const [title, setTitle] = useState("");
  const [rows, setRows] = useState([{ input: "", state: "idle" }, { input: "", state: "idle" }, { input: "", state: "idle" }]);
  const [amount, setAmount] = useState("5");
  const [period, setPeriod] = useState("604800");
  const [multiplier, setMultiplier] = useState("1");
  const [joinDays, setJoinDays] = useState("1");
  const [block, setBlock] = useState(true);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const check = async (i) => {
    const r = rows[i];
    if (!r.input.trim() || r.state === "ok") return;
    setRows((rs) => rs.map((x, j) => (j === i ? { ...x, state: "checking" } : x)));
    try {
      const res = await resolveName(r.input);
      if (!res.address) { setRows((rs) => rs.map((x, j) => (j === i ? { ...x, input: res.name, state: "missing" } : x))); return; }
      const trust = await trustSignal(res.address, true);
      setRows((rs) => rs.map((x, j) => (j === i ? { ...x, input: res.name, state: "ok", address: res.address, trust } : x)));
    } catch (e) {
      setRows((rs) => rs.map((x, j) => (j === i ? { ...x, state: "missing" } : x)));
    }
  };

  const sortByTrust = () => setRows((rs) => [...rs].sort((a, b) => (b.trust?.score ?? -1) - (a.trust?.score ?? -1)));
  const ready = rows.length >= 2 && rows.every((r) => r.state === "ok") && Number(amount) > 0;
  const pot = Number(amount || 0) * rows.length;

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!wallet.account) return wallet.connect();
    try {
      setBusy("Confirm in your wallet");
      const { round } = await signerContracts();
      const tx = await round.createCircle(
        title.trim() || "Our circle",
        rows.map((r) => r.input),
        rows.map(() => "0x0000000000000000000000000000000000000000"),
        {
          contribution: toUnits(amount),
          periodLength: BigInt(period),
          joinWindow: BigInt(Math.round(Number(joinDays) * 86400)),
          depositMultiplier: Number(multiplier),
          blockDefaulters: block,
        }
      );
      setBusy("Creating the circle on QIE");
      const rc = await tx.wait();
      const ev = rc.logs.map((l) => { try { return round.interface.parseLog(l); } catch { return null; } }).find((x) => x?.name === "CircleCreated");
      window.location.hash = `#/c/${ev.args.id}`;
    } catch (err) {
      setError(describeErr(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="page">
      <h1 className="page-title">Start a circle</h1>
      <div className="create-wrap">
      <form className="create" onSubmit={submit}>
        <label className="field">
          <span>Name of the circle</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Family ajo, December" maxLength={60} />
        </label>

        <fieldset className="field">
          <legend>Members, in payout order</legend>
          <p className="hint">Earlier turns are effectively loans from everyone after them. Put the people you trust most first, or sort by trust signal.</p>
          <ol className="mlist">
            {rows.map((r, i) => (
              <MemberRow key={i} row={r} i={i}
                canRemove={rows.length > 2}
                onRemove={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                onChange={(patch, blur) => (blur ? check(i) : setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...patch } : x))))}
              />
            ))}
          </ol>
          <div className="row">
            <button type="button" className="btn btn-plain" onClick={() => setRows((rs) => [...rs, { input: "", state: "idle" }])} disabled={rows.length >= 24}>Add a member</button>
            <button type="button" className="btn btn-plain" onClick={sortByTrust} disabled={!rows.some((r) => r.trust)}>Sort by trust signal</button>
          </div>
          <p className="hint small">
            Trust signal: holds a QIE ID (30), QIE transaction history (up to 30), circles completed on Round (up to 40), minus 40 per recorded default.
            QIE ID trust scores aren't open to apps yet; Round will use them when they are.
          </p>
        </fieldset>

        <div className="grid2">
          <label className="field">
            <span>Each member pays (QUSDC)</span>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} />
          </label>
          <label className="field">
            <span>How often</span>
            <select value={period} onChange={(e) => setPeriod(e.target.value)}>
              {PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Deposit</span>
            <select value={multiplier} onChange={(e) => setMultiplier(e.target.value)}>
              <option value="1">One period's share</option>
              <option value="2">Two periods' shares</option>
              <option value="3">Three periods' shares</option>
            </select>
          </label>
          <label className="field">
            <span>Time to join</span>
            <select value={joinDays} onChange={(e) => setJoinDays(e.target.value)}>
              <option value="0.0416">1 hour</option>
              <option value="1">1 day</option>
              <option value="3">3 days</option>
              <option value="7">7 days</option>
            </select>
          </label>
        </div>

        <label className="check">
          <input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} />
          <span>Turn away wallets with a recorded Round default</span>
        </label>

        <div className="summary">
          <p>
            {rows.length} members pay <strong>{amount || 0} QUSDC</strong> each period, so each pot is <strong>{pot} QUSDC</strong>.
            Each member posts a <strong>{Number(amount || 0) * Number(multiplier)} QUSDC</strong> deposit to join.
            The circle runs for {rows.length} periods.
          </p>
        </div>

        {error && <Notice kind="error">{error}</Notice>}
        {!DEPLOYED && <Notice>The Round contract address isn't set in this build yet.</Notice>}
        <button className="btn btn-red btn-big" disabled={wallet.account ? !ready || !!busy || !DEPLOYED : false}>
          {busy || (wallet.account ? "Create circle" : "Connect QIE Wallet to create")}
        </button>
      </form>
      <aside className="create-preview" aria-label="Preview of the payout order">
        <Ring
          members={rows.map((r, i) => ({ label: r.input.trim() || `turn ${i + 1}`, collected: false, paid: r.state === "ok" }))}
          current={0}
          potLabel={`${pot || 0} QUSDC`}
        />
        <p className="hint small">The yellow slice collects first. A blue dot means that name resolved on QIE.</p>
      </aside>
      </div>
    </main>
  );
}

// ───────────────────────── circle ─────────────────────────
function CircleView({ id, wallet }) {
  const [c, setC] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(null);
  const [actionErr, setActionErr] = useState(null);
  const [done, setDone] = useState(null);

  const load = useCallback(async () => {
    try { setC(await loadCircle(id)); setErr(null); } catch (e) { setErr("This circle couldn't be loaded. Check the number and try again."); }
  }, [id]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);

  const deadline = c?.status === "Forming" ? c.joinDeadline : c?.deadline || 0;
  const cd = useCountdown(deadline);

  if (err) return <main className="page"><Notice kind="error">{err}</Notice></main>;
  if (!c) return <main className="page"><p className="loading">Loading circle {id}…</p></main>;

  const me = c.members.findIndex((m) => m.address.toLowerCase() === wallet.account?.toLowerCase());
  const mine = me >= 0 ? c.members[me] : null;
  const label = (m) => m.name || short(m.address);
  const current = c.status === "Completed" ? c.size : c.period;
  const ring = c.members.map((m, i) => ({
    label: label(m),
    collected: m.collected,
    defaulted: m.defaulted,
    paid: c.status === "Active" ? m.paidNow : c.status === "Forming" ? m.joined : false,
  }));
  const pot = c.contribution * BigInt(c.size);

  const act = async (fn, okText) => {
    setActionErr(null); setDone(null);
    try { await fn(); setDone(okText); await load(); wallet.refresh(); }
    catch (e) { setActionErr(describeErr(e)); }
    finally { setBusy(null); }
  };
  const join = () => act(async () => {
    const { round } = await withAllowance(c.deposit, setBusy);
    setBusy("Confirm the deposit in your wallet");
    const tx = await round.join(c.id); setBusy("Joining"); await tx.wait();
  }, "You're in. Your deposit is held by the circle.");
  const contribute = () => act(async () => {
    const { round } = await withAllowance(c.contribution, setBusy);
    setBusy("Confirm your payment in your wallet");
    const tx = await round.contribute(c.id); setBusy("Paying"); await tx.wait();
  }, "Paid. If you were the last one, the pot has gone out.");
  const settle = () => act(async () => {
    const { round } = await signerContracts();
    setBusy("Confirm in your wallet");
    const tx = await round.settle(c.id); setBusy("Settling"); await tx.wait();
  }, "Settled. Missed shares were taken from deposits and the pot was paid.");
  const withdraw = () => act(async () => {
    const { round } = await signerContracts();
    setBusy("Confirm in your wallet");
    const tx = await round.withdraw(c.id); setBusy("Withdrawing"); await tx.wait();
  }, "Your deposit is back in your wallet.");
  const cancel = () => act(async () => {
    const { round } = await signerContracts();
    setBusy("Confirm in your wallet");
    const tx = await round.cancel(c.id); setBusy("Cancelling"); await tx.wait();
  }, "Cancelled. Members who joined can withdraw their deposits.");

  const share = `${window.location.origin}${window.location.pathname}#/c/${c.id}`;
  const short_ = wallet.balance != null && mine && wallet.balance < (c.status === "Forming" ? c.deposit : c.contribution);

  let primary = null;
  if (!wallet.account) primary = <button className="btn btn-ink btn-big" onClick={wallet.connect}>Connect QIE Wallet</button>;
  else if (!mine) primary = <Notice>This wallet isn't a member of this circle.</Notice>;
  else if (c.status === "Forming" && !mine.joined && cd.left > 0)
    primary = <button className="btn btn-red btn-big" onClick={join} disabled={!!busy}>{busy || `Join with a ${fmt(c.deposit)} QUSDC deposit`}</button>;
  else if (c.status === "Active" && !mine.paidNow)
    primary = <button className="btn btn-red btn-big" onClick={contribute} disabled={!!busy}>{busy || `Pay ${fmt(c.contribution)} QUSDC for period ${c.period + 1}`}</button>;
  else if ((c.status === "Completed" || c.status === "Cancelled") && mine.depositLeft > 0n && !mine.withdrawn)
    primary = <button className="btn btn-blue btn-big" onClick={withdraw} disabled={!!busy}>{busy || `Withdraw ${fmt(mine.depositLeft)} QUSDC deposit`}</button>;

  const stageText = {
    Forming: `${c.joinedCount} of ${c.size} have joined. ${cd.left > 0 ? `Join window closes in ${cd.text}.` : "The join window has closed."}`,
    Active: `Period ${c.period + 1} of ${c.size}: ${label(c.members[c.period])} collects. ${c.paidCount} of ${c.size} have paid. ${cd.left > 0 ? `Due in ${cd.text}.` : "The deadline has passed."}`,
    Completed: "Every pot has been paid. Members can withdraw what's left of their deposits.",
    Cancelled: "This circle was cancelled before it started. Members who joined can withdraw their deposits.",
  }[c.status];

  return (
    <main className="page circle">
      <div className="circle-head">
        <h1 className="page-title">{c.title}</h1>
        <p className="stage">{stageText}</p>
      </div>
      <div className="circle-body">
        <div className="circle-ring">
          <Ring members={ring} current={current} potLabel={`${fmt(pot)} QUSDC`} />
          <ul className="legend">
            <li><i className="sw sw-red" />Collected</li>
            <li><i className="sw sw-yellow" />Collects now</li>
            <li><i className="sw sw-blue" />{c.status === "Forming" ? "Joined" : "Paid this period"}</li>
            <li><i className="sw sw-ink" />Defaulted</li>
          </ul>
        </div>

        <div className="circle-side">
          <div className="actions">
            {primary}
            {c.status === "Active" && cd.left === 0 && (
              <button className="btn btn-plain" onClick={settle} disabled={!!busy}>Settle this period from deposits</button>
            )}
            {c.status === "Forming" && (cd.left === 0 || wallet.account?.toLowerCase() === c.creator.toLowerCase()) && (
              <button className="btn btn-plain" onClick={cancel} disabled={!!busy}>Cancel circle</button>
            )}
            {short_ && (
              <Notice>You need more QUSDC. <a href={DEX_URL} target="_blank" rel="noreferrer">Swap QIE for QUSDC on QIEDEX</a>.</Notice>
            )}
            {actionErr && <Notice kind="error">{actionErr}</Notice>}
            {done && <Notice kind="ok">{done}</Notice>}
          </div>

          <table className="sched">
            <caption>Payout schedule</caption>
            <thead><tr><th scope="col">Turn</th><th scope="col">Member</th><th scope="col">Pot</th><th scope="col">Deposit held</th></tr></thead>
            <tbody>
              {c.members.map((m, i) => (
                <tr key={m.address} className={i === c.period && c.status === "Active" ? "now" : ""}>
                  <td>{i + 1}</td>
                  <td>
                    <a href={`${EXPLORER}/address/${m.address}`} target="_blank" rel="noreferrer">{label(m)}</a>
                    {i === me && <span className="you">you</span>}
                    {m.defaulted && <span className="flag">defaulted</span>}
                  </td>
                  <td>{i < c.period ? `${fmt(m.pot)} paid` : c.start ? new Date((c.start + (i + 1) * c.periodLength) * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", hour: c.periodLength < 86400 ? "2-digit" : undefined, minute: c.periodLength < 86400 ? "2-digit" : undefined }) : "after start"}</td>
                  <td>{m.joined ? fmt(m.depositLeft) : "not joined"}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <dl className="terms">
            <dt>Each pays</dt><dd>{fmt(c.contribution)} QUSDC</dd>
            <dt>Every</dt><dd>{c.periodLength >= 86400 ? `${Math.round(c.periodLength / 86400)} day(s)` : `${Math.round(c.periodLength / 60)} minutes`}</dd>
            <dt>Deposit</dt><dd>{fmt(c.deposit)} QUSDC</dd>
            <dt>Defaulters</dt><dd>{c.blockDefaulters ? "Turned away" : "Allowed"}</dd>
          </dl>

          <div className="sharebox">
            <label htmlFor="share">Send this link to your members</label>
            <div className="row">
              <input id="share" readOnly value={share} onFocus={(e) => e.target.select()} />
              <button className="btn btn-plain" onClick={() => navigator.clipboard?.writeText(share)}>Copy link</button>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

// ───────────────────────── mine ─────────────────────────
function Mine({ wallet }) {
  const [list, setList] = useState(null);
  const [lookup, setLookup] = useState("");
  useEffect(() => {
    if (!wallet.account || !DEPLOYED) return;
    (async () => {
      const ids = await roundRead.circlesOf(wallet.account);
      const items = await Promise.all([...ids].reverse().map(async (id) => {
        const c = await roundRead.circle(id);
        return { id: Number(id), title: c.title, size: Number(c.size), period: Number(c.period), status: ["Forming", "Active", "Completed", "Cancelled"][Number(c.status)], contribution: c.contribution };
      }));
      setList(items);
    })().catch(() => setList([]));
  }, [wallet.account]);

  return (
    <main className="page">
      <h1 className="page-title">My circles</h1>
      <form className="row lookup" onSubmit={(e) => { e.preventDefault(); if (lookup) window.location.hash = `#/c/${lookup}`; }}>
        <input aria-label="Circle number" placeholder="Circle number" inputMode="numeric" value={lookup} onChange={(e) => setLookup(e.target.value.replace(/\D/g, ""))} />
        <button className="btn btn-plain">Open circle</button>
      </form>
      {!wallet.account && <button className="btn btn-ink btn-big" onClick={wallet.connect}>Connect QIE Wallet to see your circles</button>}
      {wallet.account && list === null && <p className="loading">Loading…</p>}
      {wallet.account && list?.length === 0 && (
        <div className="empty">
          <p>You're not in any circles yet. Start one, or ask a friend to invite your QIE ID.</p>
          <a className="btn btn-red" href="#/new">Start a circle</a>
        </div>
      )}
      {list?.length > 0 && (
        <ul className="mine">
          {list.map((c) => (
            <li key={c.id}>
              <a href={`#/c/${c.id}`}>
                <strong>{c.title}</strong>
                <span>{c.status === "Active" ? `Period ${c.period + 1} of ${c.size}` : c.status}, {fmt(c.contribution)} QUSDC each</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

// ───────────────────────── app ─────────────────────────
export default function App() {
  const route = useRoute();
  const wallet = useWallet();
  let page;
  const m = route.match(/^\/c\/(\d+)/);
  if (m) page = <CircleView id={m[1]} wallet={wallet} />;
  else if (route.startsWith("/new")) page = <Create wallet={wallet} />;
  else if (route.startsWith("/mine")) page = <Mine wallet={wallet} />;
  else page = <Landing />;
  return (
    <>
      <Header wallet={wallet} />
      {wallet.error && <div className="page"><Notice kind="error">{wallet.error}</Notice></div>}
      {page}
    </>
  );
}
