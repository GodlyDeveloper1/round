import React, { useCallback, useEffect, useRef, useState } from "react";
import Dial, { MiniDial } from "./Dial.jsx";
import { useReveal, useScrollProgress, CountUp, Rise } from "./Motion.jsx";
import { circleCalendar, download, simulate } from "./extras.js";
import {
  ROUND_ADDRESS, EXPLORER, DEX_URL, connect, injected, resolveName, reverseName,
  trustSignal, loadCircle, roundRead, qusdcRead, signerContracts, withAllowance, fmt, toUnits, short,
  deployRound, rememberAddress, CHAIN_ID, isQieWallet, IS_TESTNET, NETWORK, NETWORK_NAME, switchNetwork, testFaucet, claimTestName, QUSDC,
  dexBalances, quoteQusdc, swapForQusdc, parseQie, fmtQie, DEX_ROUTER,
} from "./chain.js";
import { formatUnits } from "ethers";
const money = (x) => Number(x || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (v) => Number(formatUnits(v ?? 0n, 6));
const QIE_WALLET_URL = "https://qiewallet.me/";

const DEPLOYED = !/^0x0+$/.test(ROUND_ADDRESS);
const ZERO = "0x0000000000000000000000000000000000000000";

// ───────────────────────── routing & wallet ─────────────────────────
function useRoute() {
  const [hash, setHash] = useState(window.location.hash || "#/");
  useEffect(() => {
    const f = () => { setHash(window.location.hash || "#/"); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return hash.slice(1);
}

function useWallet() {
  const [account, setAccount] = useState(null);
  const [name, setName] = useState(null);
  const [balance, setBalance] = useState(null);
  const [error, setError] = useState(null);
  const [need, setNeed] = useState(null);
  const refresh = useCallback(async (a) => {
    if (!a) return;
    try { setBalance(await qusdcRead.balanceOf(a)); } catch { /* rpc hiccup */ }
  }, []);
  useEffect(() => {
    const p = injected();
    if (!p) return;
    const off = () => { try { return localStorage.getItem("round:disconnected") === "1"; } catch { return false; } };
    if (!off()) p.request({ method: "eth_accounts" }).then((a) => a[0] && setAccount(a[0])).catch(() => {});
    const onAcc = (a) => { if (!off()) setAccount(a[0] || null); };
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
  const showGet = (detail) => setNeed({ detail: detail || null, hasOther: Boolean(injected()) && !isQieWallet() });
  const doConnect = async () => {
    setError(null);
    if (!injected()) return showGet();
    try { setAccount(await connect()); try { localStorage.removeItem("round:disconnected"); } catch {} }
    catch (e) {
      if (/cancelled/i.test(e.message)) setError(e.message);
      else if (!isQieWallet()) showGet(e.message);
      else setError(e.message);
    }
  };
  // Opens QIE Wallet's account picker, so a user can move to another account without leaving the page.
  const switchAccount = async () => {
    setError(null);
    const p = injected();
    if (!p) return showGet();
    try {
      try { await p.request({ method: "wallet_requestPermissions", params: [{ eth_accounts: {} }] }); } catch (e) { if (e?.code === 4001) throw e; }
      try { localStorage.removeItem("round:disconnected"); } catch {}
      setAccount(await connect());
    } catch (e) { if (e?.code !== 4001) setError(e.message); }
  };
  const disconnect = async () => {
    const p = injected();
    try { await p?.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }); } catch { /* not every wallet supports it */ }
    try { localStorage.setItem("round:disconnected", "1"); } catch {}
    setAccount(null); setBalance(null);
  };
  return { account, name, balance, error, connect: doConnect, switchAccount, disconnect, refresh: () => refresh(account), need, showGet, closeGet: () => setNeed(null) };
}

function useCountdown(ts) {
  const [now, setNow] = useState(Date.now() / 1000);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, ts - now);
  const d = Math.floor(left / 86400), h = Math.floor((left % 86400) / 3600), m = Math.floor((left % 3600) / 60), s = Math.floor(left % 60);
  return { left, text: d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m ${s}s` };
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
    WrongStatus: "The circle isn't at the right stage for that.",
    NothingToWithdraw: "There's nothing left for you to withdraw.",
    BadParams: "Some of the circle settings aren't valid.",
  };
  const msg = e?.shortMessage || e?.message || String(e);
  for (const k of Object.keys(known)) if (msg.includes(k)) return known[k];
  if (/insufficient funds/i.test(msg)) return "Not enough QIE for gas. Top up a little QIE and try again.";
  if (/exceeds balance/i.test(msg)) return "Not enough QUSDC in this wallet.";
  return msg.length > 160 ? msg.slice(0, 160) + "…" : msg;
};

const initial = (m) => (m.name || m.address.slice(2)).charAt(0).toUpperCase();
const label = (m) => m.name || short(m.address);
const periodWord = (s) => (s >= 2592000 ? "month" : s >= 1209600 ? "fortnight" : s >= 604800 ? "week" : s >= 86400 ? "day" : "period");
const every = (s) => (s >= 2592000 ? "monthly" : s >= 1209600 ? "every 2 weeks" : s >= 604800 ? "weekly" : s >= 86400 ? "daily" : `every ${Math.round(s / 60)} min`);

// ───────────────────────── shared UI ─────────────────────────
function Logo({ size = 28 }) {
  const r = 12, c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r={r} fill="none" stroke="var(--track)" strokeWidth="5" />
      <circle cx="16" cy="16" r={r} fill="none" stroke="var(--ink)" strokeWidth="5" strokeDasharray={`${c / 3} ${c}`} transform="rotate(-90 16 16)" />
      <circle cx="16" cy="16" r={r} fill="none" stroke="var(--accent)" strokeWidth="5" strokeDasharray={`0 ${c / 3} ${c / 3} ${c}`} transform="rotate(-90 16 16)" />
    </svg>
  );
}

function Icon({ d, label: aria }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden={aria ? undefined : "true"} role={aria ? "img" : undefined} aria-label={aria}>
      <path d={d} />
    </svg>
  );
}
const I = {
  back: "M15 5l-7 7 7 7",
  check: "M5 12l5 5 9-10",
  share: "M12 3v12M7 8l5-5 5 5M5 14v6h14v-6",
  shield: "M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6l7-3z",
  close: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  cal: "M7 3v3M17 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  search: "M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM20 20l-4-4",
};

function TopBar({ wallet, back, title, sub, action }) {
  return (
    <div className="topbar">
      {back ? <a className="iconbtn" href={back} aria-label="Back"><Icon d={I.back} /></a> : <a href="#/" className="brand"><Logo /><span>Round</span></a>}
      {title && <div className="topbar-title"><strong>{title}</strong>{sub && <span>{sub}</span>}</div>}
      {action || (wallet.account
        ? <WalletMenu wallet={wallet} />
        : <button className="pill pill-ink pill-sm" onClick={wallet.connect}>Connect</button>)}
    </div>
  );
}

function WalletMenu({ wallet }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="wmenu" ref={ref}>
      <button className="walletchip" aria-haspopup="menu" aria-expanded={open} title={wallet.account} onClick={() => setOpen((o) => !o)}>
        <i className="wdot" aria-hidden="true" />{wallet.name || short(wallet.account)}
      </button>
      {open && (
        <div className="wpop" role="menu">
          <div className="wpop-head">
            <strong>{wallet.name || "QIE Wallet"}</strong>
            <span className="muted sm">{short(wallet.account)}{wallet.balance != null && `, ${fmt(wallet.balance)} QUSDC`}</span>
          </div>
          <button role="menuitem" onClick={() => { navigator.clipboard?.writeText(wallet.account); setCopied(true); setTimeout(() => setCopied(false), 1200); }}>{copied ? "Address copied" : "Copy address"}</button>
          <a role="menuitem" href={`#/r/${wallet.name || wallet.account}`} onClick={() => setOpen(false)}>My reputation</a>
          <a role="menuitem" href="#/get-qusdc" onClick={() => setOpen(false)}>Get QUSDC</a>
          <button role="menuitem" onClick={() => { setOpen(false); wallet.switchAccount(); }}>Switch account</button>
          <button role="menuitem" className="wdanger" onClick={() => { setOpen(false); wallet.disconnect(); }}>Disconnect</button>
        </div>
      )}
    </div>
  );
}

function Note({ kind = "info", children }) {
  return <div className={`note note-${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

function Sheet({ onClose, top, children }) {
  useEffect(() => {
    const f = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onClose]);
  return (
    <div className="sheet-wrap" role="dialog" aria-modal="true">
      <div className="sheet-top">
        <button className="iconbtn iconbtn-dark" onClick={onClose} aria-label="Close"><Icon d={I.close} /></button>
        {top}
      </div>
      <div className="sheet">{children}</div>
    </div>
  );
}

// ───────────────────────── testnet bar ─────────────────────────
function TestnetBar({ wallet }) {
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [name, setName] = useState("");
  if (!IS_TESTNET) return null;
  const ready = !/^0x0+$/.test(QUSDC);
  const run = async (fn, ok) => {
    setMsg(null);
    if (!wallet.account) return wallet.connect();
    try { setBusy(true); const r = await fn(); setMsg({ kind: "ok", text: ok(r) }); wallet.refresh(); }
    catch (e) { setMsg({ kind: "error", text: describeErr(e) }); } finally { setBusy(false); }
  };
  return (
    <div className="testbar">
      <div className="row between"><strong>QIE Testnet</strong><button className="link" onClick={() => switchNetwork("mainnet")}>Switch to mainnet</button></div>
      {!ready ? <span className="sm">Round isn't on testnet in this browser yet. <a href="#/deploy">Deploy it</a> first.</span> : (
        <>
          <span className="sm o85">Test tokens have no value. Get some, claim a test name, then try a circle.</span>
          <div className="row">
            <button className="pill pill-white pill-sm" disabled={busy} onClick={() => run(testFaucet, () => "100 test QUSDC added to your wallet.")}>Get 100 test QUSDC</button>
            <form className="row tight-row" onSubmit={(e) => { e.preventDefault(); if (name) run(() => claimTestName(name), (n) => `You're ${n} on testnet now.`); }}>
              <label htmlFor="tn" className="vh">Test name</label>
              <input id="tn" className="testinput" placeholder="yourname" value={name} onChange={(e) => setName(e.target.value.replace(/[^a-z0-9-]/gi, "").toLowerCase())} />
              <button className="pill pill-white pill-sm" disabled={busy || !name}>Claim .qie name</button>
            </form>
          </div>
        </>
      )}
      {msg && <span className={`sm ${msg.kind === "error" ? "b" : ""}`}>{msg.text}</span>}
    </div>
  );
}

// ───────────────────────── get QIE Wallet ─────────────────────────
function GetWallet({ wallet }) {
  if (!wallet.need) return null;
  const { detail, hasOther } = wallet.need;
  return (
    <div className="gw-wrap" role="dialog" aria-modal="true" aria-labelledby="gw-title" onClick={(e) => e.target === e.currentTarget && wallet.closeGet()}>
      <div className="gw">
        <button className="iconbtn gw-x" onClick={wallet.closeGet} aria-label="Close"><Icon d={I.close} /></button>
        <div className="gw-mark"><Logo size={64} /></div>
        <h2 id="gw-title">{hasOther ? "Round works with QIE Wallet" : "You need QIE Wallet"}</h2>
        <p className="muted">{hasOther
          ? "The wallet in this browser couldn't connect to the QIE network. Install QIE Wallet, the official wallet for QIE, and you'll be ready in a minute."
          : "Round runs on QIE. To join a circle, pay your share or start one, add QIE Wallet to this browser. It's free and takes about a minute."}</p>
        <ol className="gw-steps">
          <li><span>1</span>Install QIE Wallet in Chrome</li>
          <li><span>2</span>Create a wallet and keep the recovery phrase on paper</li>
          <li><span>3</span>Come back here and connect</li>
        </ol>
        <a className="pill pill-accent pill-block pill-lg" href={QIE_WALLET_URL} target="_blank" rel="noreferrer">Download QIE Wallet</a>
        <button className="pill pill-white pill-block" onClick={() => window.location.reload()}>I've installed it, reload</button>
        {detail && <details className="gw-detail"><summary>What went wrong</summary><p>{detail}</p></details>}
      </div>
    </div>
  );
}

// ───────────────────────── landing ─────────────────────────
const DEMO_NAMES = ["ada.qie", "kofi.qie", "mei.qie", "luis.qie", "priya.qie", "sam.qie"];

function useScrolled() {
  const [s, setS] = useState(false);
  useEffect(() => { const f = () => setS(window.scrollY > 12); f(); window.addEventListener("scroll", f, { passive: true }); return () => window.removeEventListener("scroll", f); }, []);
  return s;
}

function HeroPhone() {
  const [turn, setTurn] = useState(1);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setTurn((x) => (x + 1) % 3), 2600);
    return () => clearInterval(t);
  }, []);
  const members = [0, 1, 2].map((i) => ({ collected: i < turn }));
  const names = ["ada.qie", "kofi.qie", "mei.qie"];
  return (
    <div className="phone float">
      <div className="phone-screen">
        <strong className="phone-title">December circle</strong>
        <Dial members={members} current={turn} size={240} label="Payout dial demo">
          <span className="dial-k">This week's pot</span>
          <span className="dial-v"><CountUp value={1500} /></span>
          <span className="dial-u">QUSDC</span>
        </Dial>
        <span key={turn} className="chip-accent pop">{names[turn]} collects this week</span>
        <span className="pill pill-ink pill-block">Pay 500.00 QUSDC</span>
      </div>
    </div>
  );
}

function ScrollWords({ text, bright }) {
  const ref = useRef(null);
  const p = useScrollProgress(ref, { start: 0.9, end: 0.35 });
  const words = text.split(" ");
  return (
    <p ref={ref} className={bright ? "bright" : ""}>
      {words.map((w, i) => <span key={i} className="sw" style={{ opacity: 0.18 + 0.82 * Math.max(0, Math.min(1, p * words.length * 1.15 - i)) }}>{w} </span>)}
    </p>
  );
}

const STEPS = [
  ["Invite by QIE ID", "Each name is looked up on-chain, and the payout order is locked."],
  ["Everyone posts a deposit", "One period's share in QUSDC. The circle starts when the last member joins."],
  ["Pay each period", "When the last share lands, the whole pot goes out at once."],
  ["Get your deposit back", "After the last pot, withdraw what's left. Your record stays on-chain."],
];

function PinnedRotation() {
  const ref = useRef(null);
  const p = useScrollProgress(ref, { start: 0, end: 1 });
  const n = DEMO_NAMES.length;
  const turn = Math.min(n, Math.floor(p * (n + 0.999)));
  const step = Math.min(3, Math.floor(p * 4));
  const members = DEMO_NAMES.map((_, i) => ({ collected: i < turn }));
  return (
    <section id="how" className="pin" ref={ref}>
      <div className="pin-stage wrap">
        <div className="pin-left">
          <h2>How a circle runs</h2>
          <ol className="pin-steps">
            {STEPS.map(([h, t], i) => (
              <li key={h} className={i === step ? "on" : i < step ? "done" : ""}>
                <span>{String(i + 1).padStart(2, "0")}</span>
                <div><h3>{h}</h3><p>{t}</p></div>
              </li>
            ))}
          </ol>
        </div>
        <div className="pin-right">
          <Dial members={members} current={turn < n ? turn : -1} size={420} label="Six-member circle advancing as you scroll">
            <span className="dial-k">{turn < n ? `Turn ${turn + 1} of ${n}` : "Circle complete"}</span>
            <span className="dial-v">{turn < n ? DEMO_NAMES[turn] : "Done"}</span>
            <span className="dial-u">{turn < n ? "collects 1,500.00 QUSDC" : "deposits returned"}</span>
          </Dial>
          <div className="pin-bar" aria-hidden="true"><i style={{ transform: `scaleX(${p})` }} /></div>
        </div>
      </div>
    </section>
  );
}

function useLiveStats() {
  const [st, setSt] = useState(null);
  useEffect(() => {
    if (!DEPLOYED) return;
    Promise.all([roundRead.circleCount(), qusdcRead.balanceOf(ROUND_ADDRESS)])
      .then(([n, held]) => setSt({ circles: Number(n), held: num(held) }))
      .catch(() => {});
  }, []);
  return st;
}

const FAQ = [
  ["Is Round a bank?", "No. Round is software: a public contract on QIE that holds a circle's money and moves it by fixed rules. Nobody at Round can touch it. Check the rules for group savings where you live."],
  ["Does Round charge a fee?", "No. Members pay only QIE network gas, a fraction of a cent per payment."],
  ["What if someone never pays?", "Their deposit covers the missed share so the pot is still paid in full. If they had already collected, the deposit goes to the members they owe and a default is recorded on-chain."],
  ["Who decides the payout order?", "The person who starts the circle sets it, and the contract locks it. Round shows each member's trust signal, so the people with the strongest record can take the earlier turns."],
  ["Do I need a QIE ID?", "It's the easiest way to invite people, because the contract looks names up on-chain. Members can also be added by wallet address."],
  ["What if not everyone joins?", "After the join window anyone can cancel the circle, and every deposit can be withdrawn in full."],
];

const SIM_NAMES = ["ada.qie", "kofi.qie", "mei.qie", "sam.qie"];
const SIM_START = [[false, false, false, false], [false, false, false, false], [true, false, false, false], [false, false, false, false]];

function RulesSimulator() {
  const [miss, setMiss] = useState(SIM_START);
  const [mult, setMult] = useState(1);
  const C = 100;
  const res = simulate({ n: 4, C, depositMult: mult, miss });
  const toggle = (p, i) => setMiss((m) => m.map((row, pp) => row.map((v, ii) => (pp === p && ii === i ? !v : v))));
  const say = (n) => {
    const nm = SIM_NAMES[n.i];
    if (n.kind === "cover") return `${nm} missed before their turn. Their deposit covered it, so the pot stayed whole.`;
    if (n.kind === "forfeit") return `${nm} missed after collecting. Their deposit went straight into the pot. Default recorded.`;
    if (n.kind === "short") return `${nm}'s deposit ran out: ${n.amt} short. Default recorded.`;
    if (n.kind === "refill") return `${nm}'s pot refilled their deposit first (${n.amt}).`;
    if (n.kind === "restitution") return `${n.amt} of ${nm}'s pot went to ${SIM_NAMES[n.to]}, who they had shorted.`;
    return "";
  };
  const honest = res.members.every((m, i) => miss.some((row) => row[i]) || m.net >= 0);
  return (
    <section id="simulate" className="wrap block">
      <h2 data-reveal>Break a circle. Watch Round hold.</h2>
      <p className="lead-l" data-reveal>Four members, 100 QUSDC a month. Tap any square to make someone miss a payment. This runs Round's exact settlement rules, the same logic tested against the live contract.</p>
      <div className="sim" data-reveal>
        <div className="sim-grid" role="grid" aria-label="Who pays each month">
          <div className="sim-h" />
          {SIM_NAMES.map((n) => <div key={n} className="sim-h">{n}</div>)}
          {miss.map((row, p) => (
            <React.Fragment key={p}>
              <div className="sim-row">Month {p + 1}<small>{SIM_NAMES[p]} collects</small></div>
              {row.map((v, i) => (
                <button key={i} className={`sim-cell ${v ? "miss" : "paid"} ${i === p ? "rcpt" : ""}`} onClick={() => toggle(p, i)} aria-pressed={v}
                  aria-label={`${SIM_NAMES[i]}, month ${p + 1}: ${v ? "missed" : "paid"}`}>{v ? "Missed" : "Paid"}</button>
              ))}
            </React.Fragment>
          ))}
        </div>
        <div className="sim-side">
          <div className="seg" role="group" aria-label="Deposit size">
            {[1, 2].map((k) => <button key={k} className={mult === k ? "on" : ""} onClick={() => setMult(k)}>Deposit {k}x</button>)}
          </div>
          <div className="sim-res">
            {res.members.map((m, i) => (
              <div key={i} className={`sim-m ${m.defaulted ? "bad" : ""}`}>
                <strong>{SIM_NAMES[i]}</strong>
                <span className="xs muted">put in {m.paidIn}, got back {m.received}</span>
                <b className={m.net > 0 ? "pos" : m.net < 0 ? "neg" : ""}>{m.net > 0 ? `+${m.net}` : m.net < 0 ? `−${-m.net}` : "±0"}</b>
                <span className="xs b">{m.net === 0 ? (m.defaulted ? "paid it all through the deposit" : "made whole") : m.net > 0 ? "came out ahead" : "lost money"}</span>
                {m.defaulted && <em>default recorded</em>}
              </div>
            ))}
          </div>
          <ol className="sim-log">
            {res.log.map((l) => (
              <li key={l.p}>
                <strong>Month {l.p + 1}:</strong> {SIM_NAMES[l.p]} receives {l.net}.
                {l.notes.map((n, k) => <span key={k} className="lognote">{say(n)}</span>)}
              </li>
            ))}
          </ol>
          <p className={`sim-verdict ${honest ? "" : "warn"}`}>{honest ? "Everyone who paid every month came out even or ahead." : "Someone who paid every month lost money. Raise the deposit to protect them."}</p>
        </div>
      </div>
    </section>
  );
}

function Landing({ wallet }) {
  useReveal("landing");
  const scrolled = useScrolled();
  const live = useLiveStats();
  return (
    <main className="landing">
      <header className={`lhead ${scrolled ? "scrolled" : ""}`}>
        <div className="wrap lhead-in">
          <a href="#/" className="brand"><Logo size={30} /><span>Round</span></a>
          <nav><a href="#how">How it works</a><a href="#simulate">Try it</a><a href="#safety">Safety</a><a href="#/circles">Circles</a><a href="#faq">FAQ</a></nav>
          <a className="pill pill-ink" href="#/app">Launch app</a>
        </div>
      </header>

      <section className="hero wrap">
        <div className="hero-copy">
          <span className="tag fade-in"><i className="live-dot" />Now live on QIE mainnet</span>
          <h1><Rise text="Savings circles that enforce themselves." delay={0.1} /></h1>
          <p className="fade-in d2">Everyone pays in, one person takes the pot each turn. Round holds a deposit from every member, so the people who wait their turn always get paid.</p>
          <div className="row fade-in d3">
            <a className="pill pill-accent pill-lg" href="#/new">Start a circle</a>
            <a className="pill pill-white pill-lg" href="#how">See how it works</a>
          </div>
          <ul className="proof fade-in d3">
            <li><Icon d={I.shield} /> No admin keys</li>
            <li><Icon d={I.check} /> 0% Round fee</li>
            <li><Icon d={I.check} /> Verified contract</li>
          </ul>
        </div>
        <div className="hero-phone fade-in d2"><HeroPhone /></div>
      </section>

      <div className="ticker" aria-hidden="true">
        <div className="ticker-track">
          {[0, 1].map((k) => (
            <span key={k}>Contributions in QUSDC <b /> Members invited by QIE ID <b /> Signed in QIE Wallet <b /> Pots paid automatically <b /> Deposits cover missed payments <b /> Defaults recorded on-chain <b /></span>
          ))}
        </div>
      </div>

      <section className="wrap block oneline" data-reveal>
        <p className="eyebrowless">In one sentence</p>
        <h2>Six friends put in <em>250 QUSDC</em> a month. Each month, one of them takes home <em>1,500</em>. Round makes sure the sixth is paid as surely as the first.</h2>
      </section>

      <section className="dark">
        <div className="wrap split">
          <h2 data-reveal>Every circle has one weak spot.</h2>
          <div>
            <ScrollWords text="Savings circles run on every continent, under dozens of names. They let people save and borrow without a bank. And they all break the same way: someone takes the pot early, then stops paying." />
            <ScrollWords bright text="The people still waiting have paid in every month and come up short. So people only join circles with people they know, and an organiser holding the cash becomes the risk." />
          </div>
        </div>
      </section>

      <PinnedRotation />

      <RulesSimulator />

      <section id="why" className="wrap block">
        <h2 data-reveal>A circle, without the risk.</h2>
        <div className="compare" data-reveal>
          <div className="compare-col">
            <h3>The usual way</h3>
            <ul>
              <li>An organiser holds the cash</li>
              <li>A member who collects early can walk away</li>
              <li>The last in line carries all the risk</li>
              <li>You can only trust people you already know</li>
              <li>The record lives in a notebook or a group chat</li>
            </ul>
          </div>
          <div className="compare-col on">
            <h3>With Round</h3>
            <ul>
              <li>A public contract holds the money, nobody else</li>
              <li>Walking away costs the deposit, paid to those owed</li>
              <li>Every pot is paid in full, first turn to last</li>
              <li>QIE ID names and an on-chain record show who's reliable</li>
              <li>The schedule and every payment are on QIE for anyone to check</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="wrap block">
        <h2 data-reveal>Built on QIE's identity and money layers.</h2>
        <p className="lead-l" data-reveal>Not a logo wall. Each piece of QIE does a job inside the contract.</p>
        <div className="layers">
          <div className="layer" data-reveal><span className="layer-k">QIE ID</span><h3>Members by name</h3><p>The contract resolves every <b>name.qie</b> on-chain when a circle is created, then locks the payout order.</p></div>
          <div className="layer" data-reveal><span className="layer-k">QUSDC</span><h3>Dollars, not volatility</h3><p>Every share, deposit and pot is QUSDC, so a 250 pot is worth 250 when it's your turn.</p></div>
          <div className="layer" data-reveal><span className="layer-k">QIE Wallet</span><h3>Every signature yours</h3><p>Members join, pay and withdraw from their own wallet. Round never holds keys.</p></div>
          <div className="layer" data-reveal><span className="layer-k">QIEDEX</span><h3>One tap to top up</h3><p>Short on QUSDC? Swap QIE for it on QIEDEX straight from the payment screen.</p></div>
          <div className="layer wide" data-reveal><span className="layer-k">Trust</span><h3>Earlier turns go to the most reliable</h3><p>Early turns are effectively loans from everyone after them. Round keeps an on-chain record of circles completed and defaults for every wallet, shows a trust signal for each invitee, and can turn away anyone with a recorded default. It will use QIE ID trust scores as soon as they open to apps.</p></div>
        </div>
      </section>

      <section id="safety" className="wrap block">
        <div className="safety" data-reveal>
          <div>
            <h2>Nobody can run off with the pot.</h2>
            <p>Not a member, not the person who started the circle, not us. Round's rules are code on QIE mainnet, and anyone can read them.</p>
            <a className="link" href={`${EXPLORER}/address/${ROUND_ADDRESS}`} target="_blank" rel="noreferrer">Read the verified contract on the QIE explorer</a>
          </div>
          <ul>
            <li><b>0</b><span>admin keys or owner functions</span></li>
            <li><b>100%</b><span>of each pot paid to members, no Round fee</span></li>
            <li><b>23</b><span>automated tests, including a randomised check that money is never lost or created</span></li>
            <li><b>1</b><span>public contract holding every circle, source verified</span></li>
          </ul>
        </div>
      </section>

      <section className="wrap block">
        <h2 data-reveal>Built for money that moves every month.</h2>
        <div className="uses">
          {[["Families", "A monthly pot for school fees, rent or a big repair, taken in turns."], ["Coworkers", "Payday circles where everyone saves and one person gets a lump sum each month."], ["Friends abroad", "Circles that span countries, settled in dollars, with no organiser holding cash."], ["Small traders", "Rotating capital to restock or expand, from people you already trade with."]].map(([h, t]) => (
            <div className="use" key={h} data-reveal><h3>{h}</h3><p>{t}</p></div>
          ))}
        </div>
        <p className="recurring" data-reveal><b>Recurring by design.</b> A six-person monthly circle makes six payments and one payout every month, from six different wallets, for six months straight.</p>
      </section>

      <section className="wrap block">
        <div className="livebar" data-reveal>
          <div><span className="live-k"><i className="live-dot" />On QIE mainnet now</span><a className="link" href={`${EXPLORER}/address/${ROUND_ADDRESS}`} target="_blank" rel="noreferrer">{short(ROUND_ADDRESS)}</a></div>
          <div><b>{live ? live.circles : "…"}</b><span>circles created</span></div>
          <div><b>{live ? live.held.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "…"}</b><span>QUSDC held in circles</span></div>
          <div><b>29 Nov 2026</b><span>launched</span></div>
        </div>
      </section>

      <section id="rules" className="wrap block">
        <div className="rules" data-reveal>
          <h2>The rules, exactly</h2>
          <dl>
            <dt data-reveal>Miss before your turn</dt><dd data-reveal>Your deposit fills the gap. Your own pot refills it later.</dd>
            <dt data-reveal>Miss after your turn</dt><dd data-reveal>Your deposit goes to the people you owe, and a default is recorded on-chain.</dd>
            <dt data-reveal>Deposit runs out</dt><dd data-reveal>The shortfall is held back from your own pot and paid to those you shorted.</dd>
            <dt data-reveal>Not everyone joins</dt><dd data-reveal>Anyone can cancel after the join window. Every deposit comes back.</dd>
          </dl>
        </div>
      </section>

      <section id="faq" className="wrap block">
        <h2 data-reveal>Questions</h2>
        <div className="faq">
          {FAQ.map(([q, a]) => <details key={q} data-reveal><summary>{q}</summary><p>{a}</p></details>)}
        </div>
      </section>

      <section className="wrap block">
        <div className="next" data-reveal>
          <h2>What's next</h2>
          <ol>
            <li><b>QIE ID trust scores</b>Payout order and entry checks from QIE's own scores, when apps can read them.</li>
            <li><b>Reminders</b>A nudge before each deadline, so nobody misses by accident.</li>
            <li><b>Bid circles</b>Members bid for early turns, a common variant of savings circles.</li>
          </ol>
        </div>
      </section>

      <section className="wrap block cta" data-reveal>
        <h2>Start your circle in a minute.</h2>
        <div className="row"><a className="pill pill-accent pill-lg" href="#/new">Start a circle</a>{!wallet.account && <button className="pill pill-white pill-lg" onClick={wallet.connect}>Connect QIE Wallet</button>}</div>
      </section>

      <footer className="wrap lfoot">
        <a href="#/" className="brand"><Logo size={24} /><span>Round</span></a>
        <span>Savings circles that enforce themselves. Built on QIE.</span>
        <a href="#/circles">All circles</a>
        <a href="#/r">Reputation</a>
        <a href="#/build">Build on Round</a>
        <a href={`${EXPLORER}/address/${ROUND_ADDRESS}`} target="_blank" rel="noreferrer">Verified contract</a>
      </footer>
    </main>
  );
}

// ───────────────────────── home ─────────────────────────
function Home({ wallet }) {
  const [circles, setCircles] = useState(null);
  const [lookup, setLookup] = useState("");
  useEffect(() => {
    if (!wallet.account || !DEPLOYED) return;
    (async () => {
      const ids = await roundRead.circlesOf(wallet.account);
      const list = await Promise.all([...ids].reverse().map((id) => loadCircle(id)));
      setCircles(list);
    })().catch(() => setCircles([]));
  }, [wallet.account]);

  const me = wallet.account?.toLowerCase();
  let held = 0n, next = null;
  for (const c of circles || []) {
    const i = c.members.findIndex((m) => m.address.toLowerCase() === me);
    if (i < 0) continue;
    held += c.members[i].withdrawn ? 0n : c.members[i].depositLeft;
    if (c.status === "Active" && i >= c.period) {
      const at = c.start + (i + 1) * c.periodLength;
      if (!next || at < next.at) next = { at, c, i, amount: c.contribution * BigInt(c.size) };
    }
  }

  return (
    <main className="app">
      <TopBar wallet={wallet} />
      <TestnetBar wallet={wallet} />
      {!wallet.account ? (
        <div className="empty">
          <Logo size={56} />
          <h1>Your circles live here.</h1>
          <p>Connect QIE Wallet to see the circles you're in, or start a new one.</p>
          <button className="pill pill-ink pill-block" onClick={wallet.connect}>Connect QIE Wallet</button>
          {wallet.error && <Note kind="error">{wallet.error}</Note>}
        </div>
      ) : (
        <>
          <div className="hello">
            <span className="muted">Held as your deposits</span>
            <div className="bignum"><CountUp value={num(held)} /> <small>QUSDC</small></div>
            <span className="muted sm">Wallet balance {wallet.balance != null ? `${fmt(wallet.balance)} QUSDC` : "…"}</span>
          </div>

          {next && (
            <a className="nextcard" href={`#/c/${next.c.id}`}>
              <div className="row between"><span className="o85">Your next payout</span><span className="glass">{new Date(next.at * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span></div>
              <div className="nextnum"><CountUp value={num(next.amount)} /> <small>QUSDC</small></div>
              <span className="o90">{next.c.title}, your turn is {next.i + 1} of {next.c.size}</span>
              <div className="bars" aria-hidden="true">{next.c.members.map((_, k) => <i key={k} className={k < next.c.period ? "on" : ""} />)}</div>
            </a>
          )}

          <div className="row between section-h"><h2>Your circles</h2><a href="#/new" className="link">Start one</a></div>
          {circles === null && <p className="muted">Loading…</p>}
          {circles?.length === 0 && <div className="card pad"><p>You're not in any circles yet. Start one, or ask a friend to invite your QIE ID.</p></div>}
          <div className="stack stagger">
            {circles?.map((c) => {
              const i = c.members.findIndex((m) => m.address.toLowerCase() === me);
              const mine = c.members[i];
              const badge = c.status === "Forming" ? (mine?.joined ? "Joined" : "Join") : c.status === "Active" ? (mine?.paidNow ? "Paid" : "Pay now") : c.status === "Completed" ? (mine?.depositLeft > 0n && !mine?.withdrawn ? "Withdraw" : "Done") : "Cancelled";
              const hot = badge === "Join" || badge === "Pay now" || badge === "Withdraw";
              return (
                <a key={c.id} className="card listrow" href={`#/c/${c.id}`}>
                  <MiniDial done={c.status === "Completed" ? c.size : c.period} current={c.status === "Active"} total={c.size} />
                  <div className="grow"><strong>{c.title}</strong><span className="muted sm">{c.size} members, {fmt(c.contribution)} QUSDC {every(c.periodLength)}</span></div>
                  <span className={hot ? "chip-accent" : "muted sm b"}>{badge}</span>
                </a>
              );
            })}
          </div>

          <div className="quick">
            <a href="#/get-qusdc" className="card quickcard"><Icon d={I.plus} /><span><strong>Get QUSDC</strong><small>Swap QIE in one step</small></span></a>
            <a href="#/circles" className="card quickcard"><Icon d={I.search} /><span><strong>Explore circles</strong><small>Every circle on QIE, live</small></span></a>
            <a href={`#/r/${wallet.name || wallet.account}`} className="card quickcard"><Icon d={I.shield} /><span><strong>My reputation</strong><small>Your on-chain record</small></span></a>
          </div>
          <form className="lookup" onSubmit={(e) => { e.preventDefault(); if (lookup) window.location.hash = `#/c/${lookup}`; }}>
            <label htmlFor="lk" className="vh">Open a circle by number</label>
            <input id="lk" placeholder="Open a circle by number" inputMode="numeric" value={lookup} onChange={(e) => setLookup(e.target.value.replace(/\D/g, ""))} />
            <button className="pill pill-ink pill-sm">Open</button>
          </form>
        </>
      )}
    </main>
  );
}

// ───────────────────────── create ─────────────────────────
const PERIODS = [["600", "Every 10 minutes (quick trial)"], ["86400", "Every day"], ["604800", "Every week"], ["1209600", "Every 2 weeks"], ["2592000", "Every 30 days"]];

function Create({ wallet }) {
  const [title, setTitle] = useState("");
  const [rows, setRows] = useState([]);
  const [input, setInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [addErr, setAddErr] = useState(null);
  const [amount, setAmount] = useState("5");
  const [period, setPeriod] = useState("604800");
  const [mult, setMult] = useState("1");
  const [joinDays, setJoinDays] = useState("1");
  const [block, setBlock] = useState(true);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const add = async (e) => {
    e?.preventDefault();
    setAddErr(null);
    if (!input.trim()) return;
    setAdding(true);
    try {
      const res = await resolveName(input);
      if (!res.address) { setAddErr(`${res.name} isn't a QIE ID yet. Check the spelling, or paste their 0x address.`); return; }
      if (rows.some((r) => r.address.toLowerCase() === res.address.toLowerCase())) { setAddErr(`${res.name || short(res.address)} is already in the list.`); return; }
      const trust = await trustSignal(res.address, Boolean(res.name));
      setRows((rs) => [...rs, { name: res.name, address: res.address, trust }]);
      setInput("");
    } catch {
      setAddErr("Couldn't look that name up. Try again.");
    } finally { setAdding(false); }
  };
  const move = (i, d) => setRows((rs) => { const a = [...rs]; const j = i + d; if (j < 0 || j >= a.length) return a; [a[i], a[j]] = [a[j], a[i]]; return a; });
  const sortByTrust = () => setRows((rs) => [...rs].sort((a, b) => b.trust.score - a.trust.score));
  const n = rows.length, amt = Number(amount || 0);
  const ready = n >= 2 && amt > 0;

  const submit = async () => {
    setError(null);
    if (!wallet.account) return wallet.connect();
    try {
      setBusy("Confirm in QIE Wallet");
      const { round } = await signerContracts();
      const tx = await round.createCircle(title.trim() || "Our circle", rows.map((r) => r.name || ""), rows.map((r) => (r.name ? ZERO : r.address)), {
        contribution: toUnits(amount), periodLength: BigInt(period), joinWindow: BigInt(Math.round(Number(joinDays) * 86400)),
        depositMultiplier: Number(mult), blockDefaulters: block,
      });
      setBusy("Creating your circle on QIE");
      const rc = await tx.wait();
      const ev = rc.logs.map((l) => { try { return round.interface.parseLog(l); } catch { return null; } }).find((x) => x?.name === "CircleCreated");
      window.location.hash = `#/c/${ev.args.id}`;
    } catch (err) { setError(describeErr(err)); } finally { setBusy(null); }
  };

  return (
    <main className="app">
      <TopBar wallet={wallet} back="#/app" title="Start a circle" />
      <TestnetBar wallet={wallet} />
      <h1 className="h1">Who's in, and in what order?</h1>
      <p className="muted lead">Earlier turns are loans from everyone after them. Put the people you trust most first.</p>

      <form className="addbar" onSubmit={add}>
        <label htmlFor="qid" className="vh">Add a member by QIE ID</label>
        <input id="qid" placeholder="QIE ID like ada.qie, or 0x address" value={input} onChange={(e) => setInput(e.target.value)} autoComplete="off" />
        <button className="pill pill-ink pill-sm" disabled={adding}>{adding ? "Finding…" : "Add"}</button>
      </form>
      {addErr && <Note kind="error">{addErr}</Note>}

      {n > 0 && (
        <ol className="stack tight">
          {rows.map((r, i) => (
            <li key={r.address} className="card listrow">
              <span className="turn">{i + 1}</span>
              <div className="grow"><strong>{r.name || short(r.address)}</strong><span className="muted xs">{r.name ? `${short(r.address)}, found on-chain` : "added by address"}</span></div>
              <span className={r.trust.score >= 50 ? "chip-accent" : "chip-grey"} title={r.trust.parts.map((p) => `${p[0]}: ${p[1] >= 0 ? "+" : ""}${p[1]}`).join("\n")}>Trust {r.trust.score}</span>
              <div className="updown">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${r.name || "member"} up`}>▲</button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === n - 1} aria-label={`Move ${r.name || "member"} down`}>▼</button>
              </div>
              <button type="button" className="x" onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))} aria-label={`Remove ${r.name || "member"}`}><Icon d={I.close} /></button>
            </li>
          ))}
        </ol>
      )}
      {n > 1 && <button type="button" className="link left" onClick={sortByTrust}>Sort by trust</button>}
      {n === 0 && <p className="muted sm pad-x">Add at least two members. Include yourself if you're saving too.</p>}

      <div className="card pad form">
        <label className="field"><span>Name</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="December circle" maxLength={60} /></label>
        <div className="grid2">
          <label className="field"><span>Each pays (QUSDC)</span><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} /></label>
          <label className="field"><span>How often</span><select value={period} onChange={(e) => setPeriod(e.target.value)}>{PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label className="field"><span>Deposit</span><select value={mult} onChange={(e) => setMult(e.target.value)}><option value="1">1 share</option><option value="2">2 shares</option><option value="3">3 shares</option></select></label>
          <label className="field"><span>Time to join</span><select value={joinDays} onChange={(e) => setJoinDays(e.target.value)}><option value="0.0416">1 hour</option><option value="1">1 day</option><option value="3">3 days</option><option value="7">7 days</option></select></label>
        </div>
        <label className="toggle"><input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} /><span>Turn away wallets with a recorded default</span></label>
      </div>

      <div className="card pad trio">
        <div><span className="muted sm">Each pays</span><strong>{money(amt)}</strong></div>
        <div><span className="muted sm">Pot</span><strong>{money((amt * n))}</strong></div>
        <div><span className="muted sm">Deposit</span><strong>{money((amt * Number(mult)))}</strong></div>
      </div>
      <p className="muted xs pad-x">Trust signal: holds a QIE ID (30), QIE transaction history (up to 30), circles completed on Round (up to 40), minus 40 per recorded default. Round will use QIE ID trust scores when they open to apps.</p>

      {error && <Note kind="error">{error}</Note>}
      {!DEPLOYED && <Note>The Round contract address isn't set in this build yet.</Note>}
      <button className="pill pill-ink pill-block pill-lg sticky-cta" disabled={wallet.account ? !ready || !!busy || !DEPLOYED : false} onClick={submit}>
        {busy || (wallet.account ? `Create circle of ${n || "…"}` : "Connect QIE Wallet")}
      </button>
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
  const [sheet, setSheet] = useState(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try { setC(await loadCircle(id)); setErr(null); } catch { setErr("This circle couldn't be loaded. Check the number and try again."); }
  }, [id]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  const cd = useCountdown(c ? (c.status === "Forming" ? c.joinDeadline : c.deadline) : 0);

  if (err) return <main className="app"><TopBar wallet={wallet} back="#/app" /><Note kind="error">{err}</Note></main>;
  if (!c) return <main className="app"><TopBar wallet={wallet} back="#/app" /><p className="muted">Loading circle {id}…</p></main>;

  const meIdx = c.members.findIndex((m) => m.address.toLowerCase() === wallet.account?.toLowerCase());
  const mine = meIdx >= 0 ? c.members[meIdx] : null;
  const current = c.status === "Active" ? c.period : c.status === "Completed" ? c.size : -1;
  const pot = c.contribution * BigInt(c.size);
  const rcpt = c.status === "Active" ? c.members[c.period] : null;
  const pw = periodWord(c.periodLength);
  const lastShare = c.status === "Active" && mine && !mine.paidNow && c.paidCount === c.size - 1;

  const act = async (fn, okText) => {
    setActionErr(null); setDone(null);
    try { await fn(); setDone(okText); setSheet(null); await load(); wallet.refresh(); }
    catch (e) { setActionErr(describeErr(e)); }
    finally { setBusy(null); }
  };
  const join = () => act(async () => {
    const { round } = await withAllowance(c.deposit, setBusy);
    setBusy("Confirm the deposit in QIE Wallet");
    const tx = await round.join(c.id); setBusy("Joining"); await tx.wait();
  }, "You're in. Your deposit is held by the circle.");
  const pay = () => act(async () => {
    const { round } = await withAllowance(c.contribution, setBusy);
    setBusy("Confirm in QIE Wallet");
    const tx = await round.contribute(c.id); setBusy("Paying"); await tx.wait();
  }, lastShare ? `Paid. The pot has gone to ${label(rcpt)}.` : "Paid. You're all set for this " + pw + ".");
  const simple = (fn, okText, msg) => act(async () => {
    const { round } = await signerContracts();
    setBusy("Confirm in QIE Wallet");
    const tx = await round[fn](c.id); setBusy(msg); await tx.wait();
  }, okText);

  const share = `${window.location.origin}${window.location.pathname}#/c/${c.id}`;
  const defaulters = c.members.filter((m) => m.defaulted);

  let headline, chip;
  if (c.status === "Forming") { headline = "Waiting for everyone to join"; chip = `${c.joinedCount} of ${c.size} joined, ${cd.left > 0 ? `closes in ${cd.text}` : "window closed"}`; }
  else if (c.status === "Active") { headline = `${pw[0].toUpperCase() + pw.slice(1)} ${c.period + 1} of ${c.size}`; chip = cd.left > 0 ? `${label(rcpt)} collects in ${cd.text}` : `Deadline passed, ${label(rcpt)} is due`; }
  else if (c.status === "Completed") { headline = "Every pot has been paid"; chip = "Circle complete"; }
  else { headline = "Cancelled before it started"; chip = "Deposits can be withdrawn"; }

  let primary = null;
  if (!wallet.account) primary = <button className="pill pill-ink pill-block pill-lg" onClick={wallet.connect}>Connect QIE Wallet</button>;
  else if (!mine) primary = <Note>This wallet isn't a member of this circle.</Note>;
  else if (c.status === "Forming" && !mine.joined && cd.left > 0) primary = <button className="pill pill-ink pill-block pill-lg" onClick={() => setSheet("join")}>Join with {fmt(c.deposit)} QUSDC deposit</button>;
  else if (c.status === "Active" && !mine.paidNow) primary = <button className="pill pill-ink pill-block pill-lg" onClick={() => setSheet("pay")}>Pay {fmt(c.contribution)} QUSDC</button>;
  else if ((c.status === "Completed" || c.status === "Cancelled") && mine.depositLeft > 0n && !mine.withdrawn)
    primary = <button className="pill pill-accent pill-block pill-lg" onClick={() => simple("withdraw", "Your deposit is back in your wallet.", "Withdrawing")} disabled={!!busy}>{busy || `Withdraw my ${fmt(mine.depositLeft)} deposit`}</button>;

  return (
    <main className="app">
      <TopBar wallet={wallet} back="#/app" title={c.title} sub={headline}
        action={<button className="iconbtn" aria-label="Copy invite link" onClick={() => { navigator.clipboard?.writeText(share); setCopied(true); setTimeout(() => setCopied(false), 1600); }}><Icon d={copied ? I.check : I.share} /></button>} />

      <div className="dial-wrap">
        <Dial members={c.members} current={current} size={320} label={`Payout dial for ${c.title}`}>
          <span className="dial-k">{c.status === "Active" ? `This ${pw}'s pot` : "Each pot"}</span>
          <span className="dial-v"><CountUp value={num(pot)} /></span>
          <span className="dial-u">QUSDC</span>
          <span className="chip-accent mt">{chip}</span>
        </Dial>
      </div>

      <div className="card members stagger">
        {c.members.map((m, i) => {
          const status = c.status === "Forming" ? (m.joined ? "joined" : "invited")
            : m.collected ? `Collected ${fmt(m.pot)}` : i === c.period && c.status === "Active" ? `Collects this ${pw}` : `Collects ${pw} ${i + 1}`;
          const paidNow = c.status === "Active" ? m.paidNow : c.status === "Forming" ? m.joined : false;
          return (
            <div key={m.address} className="mrow">
              <span className={`avatar ${m.defaulted ? "av-faded" : m.collected ? "av-ink" : i === c.period && c.status === "Active" ? "av-accent" : "av-grey"}`}>{initial(m)}</span>
              <div className="grow">
                <strong><a className="plain" href={`#/r/${m.name || m.address}`}>{label(m)}</a> {i === meIdx && <span className="muted w5">(you)</span>}</strong>
                <span className="muted xs">{m.defaulted ? "Defaulted, recorded on-chain" : status}</span>
              </div>
              {paidNow ? <span className="okmark"><Icon d={I.check} label={c.status === "Forming" ? "Joined" : "Paid"} /></span>
                : c.status === "Active" ? <span className="muted sm b">Due</span> : null}
            </div>
          );
        })}
      </div>

      {defaulters.length > 0 && (
        <div className="card ink pad row gap top">
          <Icon d={I.shield} />
          <div><strong className="block">Default recorded on-chain</strong><span className="sm o85">{defaulters.map(label).join(", ")} missed a payment. Their deposit covered the members they owed.</span></div>
        </div>
      )}

      {c.status === "Active" && (
        <button className="pill pill-white pill-block" onClick={() => download(`round-${c.id}-deadlines.ics`, circleCalendar(c, share, label))}>
          <Icon d={I.cal} /> Add every deadline to my calendar
        </button>
      )}
      <p className="muted sm inline-note"><Icon d={I.shield} /> <span>Each member's {fmt(c.deposit)} QUSDC deposit backs this circle.</span></p>

      {actionErr && <Note kind="error">{actionErr}</Note>}
      {done && <Note kind="ok">{done}</Note>}
      {mine && wallet.balance != null && wallet.balance < (c.status === "Forming" ? c.deposit : c.contribution) && (c.status === "Forming" || c.status === "Active") && (
        <Note>You need more QUSDC. <a href="#/get-qusdc">Swap QIE for QUSDC here</a>, in one step.</Note>
      )}

      <div className="sticky-cta stack tight">
        {primary}
        {c.status === "Active" && cd.left === 0 && (
          <button className="pill pill-white pill-block" onClick={() => simple("settle", "Settled. Missed shares were taken from deposits and the pot was paid.", "Settling")} disabled={!!busy}>Settle from deposits</button>
        )}
        {c.status === "Forming" && (cd.left === 0 || wallet.account?.toLowerCase() === c.creator.toLowerCase()) && (
          <button className="pill pill-white pill-block" onClick={() => simple("cancel", "Cancelled. Members who joined can withdraw their deposits.", "Cancelling")} disabled={!!busy}>Cancel circle</button>
        )}
      </div>

      <details className="card pad terms">
        <summary>Circle details</summary>
        <dl>
          <dt>Each pays</dt><dd>{fmt(c.contribution)} QUSDC {every(c.periodLength)}</dd>
          <dt>Deposit</dt><dd>{fmt(c.deposit)} QUSDC</dd>
          <dt>Defaulters</dt><dd>{c.blockDefaulters ? "Turned away" : "Allowed"}</dd>
          <dt>Contract</dt><dd><a href={`${EXPLORER}/address/${ROUND_ADDRESS}`} target="_blank" rel="noreferrer">{short(ROUND_ADDRESS)}</a></dd>
        </dl>
      </details>

      {sheet && (
        <Sheet onClose={() => !busy && setSheet(null)} top={
          <div className="sheet-amount">
            <span className="o70 sm">{sheet === "join" ? `Join ${c.title}` : `${c.title}, ${pw} ${c.period + 1}`}</span>
            <span className="huge">{fmt(sheet === "join" ? c.deposit : c.contribution)}</span>
            <span className="b">QUSDC</span>
            {sheet === "pay" && rcpt && <span className="darkchip"><span className="avatar av-accent sm-av">{initial(rcpt)}</span>Pot goes to {label(rcpt)}</span>}
          </div>
        }>
          <div className="kv"><span className="muted">From</span><strong>QIE Wallet, {wallet.name || short(wallet.account)}</strong></div>
          <div className="kv"><span className="muted">Balance after</span><strong>{wallet.balance != null ? `${fmt(wallet.balance - (sheet === "join" ? c.deposit : c.contribution))} QUSDC` : "…"}</strong></div>
          <div className="kv"><span className="muted">Network fee</span><strong>paid in QIE, a fraction of a cent</strong></div>
          <div className="callout">
            {sheet === "join"
              ? "Your deposit stays in the contract. You get it back when the circle ends, unless you miss a payment after collecting."
              : lastShare ? `You're the last share this ${pw}. The moment you pay, the full ${fmt(pot)} QUSDC pot goes to ${label(rcpt)}.` : `Your share is held by the contract until everyone has paid, then the pot goes to ${label(rcpt)}.`}
          </div>
          {actionErr && <Note kind="error">{actionErr}</Note>}
          <button className="pill pill-accent pill-block pill-lg" onClick={sheet === "join" ? join : pay} disabled={!!busy}>{busy || "Confirm in QIE Wallet"}</button>
        </Sheet>
      )}
    </main>
  );
}

// ───────────────────────── reputation passport ─────────────────────────
function Reputation({ who, wallet }) {
  const [q, setQ] = useState(who || "");
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const look = useCallback(async (value) => {
    setErr(null); setData(null);
    if (!value) return;
    setBusy(true);
    try {
      const res = await resolveName(value);
      if (!res?.address) { setErr(`${value} isn't a QIE ID or wallet address.`); return; }
      const name = res.name || (await reverseName(res.address));
      const [r, ids, trust] = await Promise.all([roundRead.reputation(res.address), roundRead.circlesOf(res.address), trustSignal(res.address, Boolean(name))]);
      const rep = { joined: Number(r.circlesJoined), completed: Number(r.circlesCompleted), onTime: Number(r.onTimePayments), missed: Number(r.missedPayments), defaults: Number(r.defaults) };
      setData({ address: res.address, name, rep, invited: ids.length, trust });
    } catch { setErr("Couldn't read that record. Try again."); } finally { setBusy(false); }
  }, []);
  useEffect(() => { if (who) look(who); }, [who, look]);
  const d = data;
  const paid = d ? d.rep.onTime + d.rep.missed : 0;
  const rel = d && paid > 0 ? Math.round((d.rep.onTime / paid) * 100) : null;
  return (
    <main className="app">
      <TopBar wallet={wallet} back="#/app" title="Reputation" sub="On-chain, readable by any app" />
      <form className="addbar" onSubmit={(e) => { e.preventDefault(); window.location.hash = `#/r/${q.trim()}`; }}>
        <label htmlFor="rq" className="vh">QIE ID or address</label>
        <input id="rq" placeholder="QIE ID like ada.qie, or 0x address" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
        <button className="pill pill-ink pill-sm" disabled={busy}>{busy ? "Reading…" : "Look up"}</button>
      </form>
      {err && <Note kind="error">{err}</Note>}
      {d && (
        <>
          <div className="passport">
            <div className="passport-top">
              <span className="avatar av-accent big-av">{(d.name || d.address.slice(2)).charAt(0).toUpperCase()}</span>
              <div className="grow"><strong className="pp-name">{d.name || short(d.address)}</strong><span className="xs o70">{short(d.address)}</span></div>
              {d.rep.defaults > 0 ? <span className="pp-flag">{d.rep.defaults} default{d.rep.defaults > 1 ? "s" : ""}</span> : <span className="pp-ok">No defaults</span>}
            </div>
            <div className="pp-score">
              <Dial members={Array.from({ length: 10 }, (_, i) => ({ collected: i < Math.round(d.trust.score / 10) }))} current={-1} size={200} label={`Trust signal ${d.trust.score} of 100`}>
                <span className="dial-k">Trust signal</span>
                <span className="dial-v"><CountUp value={d.trust.score} decimals={0} /></span>
                <span className="dial-u">of 100</span>
              </Dial>
            </div>
            <div className="pp-grid">
              <div><b><CountUp value={d.rep.completed} decimals={0} /></b><span>circles completed</span></div>
              <div><b><CountUp value={d.rep.joined} decimals={0} /></b><span>circles joined</span></div>
              <div><b>{rel == null ? "–" : `${rel}%`}</b><span>payments on time</span></div>
              <div><b><CountUp value={d.rep.missed} decimals={0} /></b><span>missed payments</span></div>
            </div>
          </div>
          <div className="card pad stack tight">
            <strong>How the trust signal adds up</strong>
            {d.trust.parts.map(([k, v]) => <div className="kv sm" key={k}><span className="muted">{k}</span><strong>{v >= 0 ? `+${v}` : v}</strong></div>)}
          </div>
          <div className="card pad stack tight">
            <strong>Any app or contract can read this record</strong>
            <pre className="code">{`Round(${short(ROUND_ADDRESS)})\n  .reputation(${short(d.address)})\n// → circlesJoined, circlesCompleted,\n//   onTimePayments, missedPayments, defaults`}</pre>
            <a className="link left" href="#/build">Build on Round</a>
          </div>
        </>
      )}
      {!d && !err && !busy && <p className="muted sm pad-x">Every wallet that uses Round builds a public savings record: circles completed, payments on time, and defaults. Look anyone up before you invite them.</p>}
    </main>
  );
}

// ───────────────────────── circles explorer ─────────────────────────
function Explore({ wallet }) {
  const [list, setList] = useState(null);
  const [total, setTotal] = useState(null);
  useEffect(() => {
    if (!DEPLOYED) { setList([]); return; }
    (async () => {
      const n = Number(await roundRead.circleCount());
      setTotal(n);
      const ids = Array.from({ length: Math.min(n, 40) }, (_, i) => n - i);
      const rows = await Promise.all(ids.map(async (id) => {
        const c = await roundRead.circle(id);
        return { id, title: c.title, size: Number(c.size), period: Number(c.period), joined: Number(c.joinedCount), status: ["Forming", "Active", "Completed", "Cancelled"][Number(c.status)], contribution: c.contribution, periodLength: Number(c.periodLength) };
      }));
      setList(rows);
    })().catch(() => setList([]));
  }, []);
  return (
    <main className="app">
      <TopBar wallet={wallet} back="#/app" title="All circles" sub={NETWORK_NAME} />
      <div className="statrow">
        <div className="card pad"><span className="muted sm">Circles on Round</span><strong className="statnum">{total ?? "…"}</strong></div>
        <div className="card pad"><span className="muted sm">Admin keys</span><strong className="statnum">0</strong></div>
      </div>
      {list === null && <p className="muted">Reading circles from QIE…</p>}
      {list?.length === 0 && <div className="card pad"><p>No circles yet. Be the first.</p><a className="pill pill-ink pill-sm" href="#/new">Start a circle</a></div>}
      <div className="stack stagger">
        {list?.map((c) => (
          <a key={c.id} className="card listrow" href={`#/c/${c.id}`}>
            <MiniDial done={c.status === "Completed" ? c.size : c.period} current={c.status === "Active"} total={c.size} />
            <div className="grow"><strong>{c.title}</strong><span className="muted sm">#{c.id}, {c.size} members, {fmt(c.contribution)} QUSDC {every(c.periodLength)}</span></div>
            <span className={c.status === "Active" ? "chip-accent" : "chip-grey"}>{c.status === "Forming" ? `${c.joined}/${c.size} joined` : c.status}</span>
          </a>
        ))}
      </div>
    </main>
  );
}

// ───────────────────────── get QUSDC ─────────────────────────
function GetQusdc({ wallet }) {
  const [from, setFrom] = useState("QIE");
  const [amount, setAmount] = useState("");
  const [bal, setBal] = useState(null);
  const [quote, setQuote] = useState(null);
  const [step, setStep] = useState("");
  const [err, setErr] = useState("");
  const [done, setDone] = useState(null);
  const refresh = useCallback(() => { if (wallet.account) dexBalances(wallet.account).then(setBal).catch(() => {}); }, [wallet.account]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    setQuote(null);
    let ok = true;
    const t = setTimeout(async () => {
      try { const v = parseQie(amount); if (v > 0n) { const q = await quoteQusdc(v); if (ok) setQuote(q); } } catch { if (ok) setQuote(null); }
    }, 250);
    return () => { ok = false; clearTimeout(t); };
  }, [amount]);
  const have = bal ? (from === "QIE" ? bal.qie : bal.wqie) : null;
  const gasReserve = parseQie("0.5");
  const max = have == null ? null : from === "QIE" ? (have > gasReserve ? have - gasReserve : 0n) : have;
  let amt = 0n; try { amt = parseQie(amount); } catch {}
  const tooMuch = max != null && amt > max;
  const go = async () => {
    setErr(""); setDone(null);
    try {
      const r = await swapForQusdc({ from, amountIn: amt, slippageBps: 200, onStep: setStep });
      setDone(r.hash); setAmount(""); refresh();
    } catch (e) { setErr(e.message || String(e)); }
    setStep("");
  };
  return (
    <main className="app">
      <TopBar wallet={wallet} back="#/app" title="Get QUSDC" sub="Swap QIE on QIEDEX" />
      <div className="card pad stack">
        <div className="seg" role="group" aria-label="Pay with">
          {["QIE", "WQIE"].map((t) => <button key={t} className={from === t ? "on" : ""} onClick={() => setFrom(t)}>{t}</button>)}
        </div>
        <label className="field"><span>You pay ({from})</span>
          <input inputMode="decimal" placeholder="0.0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} />
        </label>
        <div className="row between muted sm">
          <span>Balance: {have == null ? (wallet.account ? "…" : "connect to see") : `${fmtQie(have)} ${from}`}</span>
          {max != null && max > 0n && <button className="link" onClick={() => setAmount(formatUnitsQie(max))}>Use max{from === "QIE" ? " (keeps 0.5 QIE for gas)" : ""}</button>}
        </div>
        <div className="card pad recv">
          <span className="muted sm">You receive about</span>
          <strong className="statnum">{quote == null ? "0.00" : fmt(quote)} <small className="muted">QUSDC</small></strong>
          <span className="muted sm">At least {quote == null ? "0.00" : fmt((quote * 98n) / 100n)} QUSDC, or the swap cancels itself (2% slippage).</span>
        </div>
        {bal && <p className="muted sm">Your QUSDC: <strong>{fmt(bal.qusdc)}</strong></p>}
      </div>
      {err && <Note kind="error">{err}</Note>}
      {done && <Note kind="ok">Swapped. <a href={`${EXPLORER}/tx/${done}`} target="_blank" rel="noreferrer">View on the explorer</a>, or <a href="#/new">start a circle</a>.</Note>}
      <Note>Your swap goes straight to QIEDEX's router (<a href={`${EXPLORER}/address/${DEX_ROUTER}`} target="_blank" rel="noreferrer">{short(DEX_ROUTER)}</a>). Round never holds your funds, and you approve every step in QIE Wallet.</Note>
      <button className="pill pill-ink pill-block pill-lg sticky-cta" disabled={!!step || (wallet.account && (amt === 0n || tooMuch || quote == null))} onClick={wallet.account ? go : wallet.connect}>
        {step || (!wallet.account ? "Connect QIE Wallet" : tooMuch ? `Not enough ${from}` : amt === 0n ? "Enter an amount" : `Swap for ${quote == null ? "…" : fmt(quote)} QUSDC`)}
      </button>
    </main>
  );
}
const formatUnitsQie = (v) => { const s = formatUnits(v, 18); return s.includes(".") ? s.replace(/(\.\d{0,6}).*$/, "$1").replace(/\.$/, "") : s; };

// ───────────────────────── build on Round ─────────────────────────
function Build({ wallet }) {
  const iface = `interface IRound {
  struct Reputation {
    uint32 circlesJoined;
    uint32 circlesCompleted;
    uint32 onTimePayments;
    uint32 missedPayments;
    uint32 defaults;
  }
  function reputation(address who) external view returns (Reputation memory);
  function resolve(string calldata qieId) external view returns (address);
  function circleCount() external view returns (uint256);
  function circlesOf(address who) external view returns (uint256[] memory);
}

// Example: only lend to wallets that finished a circle and never defaulted
IRound constant ROUND = IRound(${ROUND_ADDRESS});
function eligible(address who) view returns (bool) {
  IRound.Reputation memory r = ROUND.reputation(who);
  return r.circlesCompleted > 0 && r.defaults == 0;
}`;
  const js = `import { Contract, JsonRpcProvider } from "ethers";
const qie = new JsonRpcProvider("https://rpc1mainnet.qie.digital");
const round = new Contract("${ROUND_ADDRESS}",
  ["function reputation(address) view returns (tuple(uint32,uint32,uint32,uint32,uint32))",
   "function resolve(string) view returns (address)"], qie);
const who = await round.resolve("ada.qie");
const [joined, completed, onTime, missed, defaults] = await round.reputation(who);`;
  return (
    <main className="app wide">
      <TopBar wallet={wallet} back="#/" title="Build on Round" sub="Open, ownerless, verified" />
      <h1 className="h1">A savings record any app can use.</h1>
      <p className="muted lead">Every wallet that saves with Round builds a public record on QIE: circles completed, payments on time, defaults. Lenders, marketplaces and other circles can read it from their own contracts with one call. No API key, no permission.</p>
      <div className="card pad stack tight">
        <div className="kv"><span className="muted">Round contract</span><a href={`${EXPLORER}/address/${ROUND_ADDRESS}`} target="_blank" rel="noreferrer"><strong>{short(ROUND_ADDRESS)}</strong></a></div>
        <div className="kv"><span className="muted">Network</span><strong>{NETWORK_NAME} (chain {CHAIN_ID})</strong></div>
        <div className="kv"><span className="muted">Source</span><strong>Verified on the explorer</strong></div>
        <div className="kv"><span className="muted">Owner</span><strong>None</strong></div>
      </div>
      <h2 className="h2">Read it from Solidity</h2>
      <pre className="code">{iface}</pre>
      <h2 className="h2">Read it from JavaScript</h2>
      <pre className="code">{js}</pre>
      <h2 className="h2">Events to index</h2>
      <div className="card pad stack tight sm">
        {[["CircleCreated", "id, creator, title"], ["Joined", "id, member, deposit"], ["Contributed", "id, period, member, amount"], ["Payout", "id, period, recipient, amount"], ["CoveredFromDeposit", "id, period, member, amount, forfeited"], ["Defaulted", "id, member"], ["Restitution", "id, from, to, amount"], ["Completed", "id"]].map(([e, a]) => (
          <div className="kv" key={e}><strong>{e}</strong><span className="muted">{a}</span></div>
        ))}
      </div>
      <p className="muted sm pad-x">For AI agents: a plain-text summary of Round lives at <a href="/llms.txt">/llms.txt</a>, and a machine-readable manifest at <a href="/round.json">/round.json</a>.</p>
    </main>
  );
}

// ───────────────────────── deploy ─────────────────────────
function Deploy({ wallet }) {
  const [step, setStep] = useState(null);
  const [hash, setHash] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const go = async () => {
    setError(null); setResult(null); setHash(null);
    try {
      const r = await deployRound((s, h) => { setStep(s); if (h) setHash(h); });
      rememberAddress(r.address);
      setResult(r);
    } catch (e) {
      if (!injected() || !isQieWallet()) wallet.showGet(e.message); else setError(describeErr(e));
    } finally { setStep(null); }
  };
  return (
    <main className="app">
      <TopBar wallet={wallet} back="#/" title="Deploy Round" sub={NETWORK_NAME} />
      <div className="seg" role="group" aria-label="Network">
        <button className={NETWORK === "mainnet" ? "on" : ""} onClick={() => switchNetwork("mainnet")}>Mainnet</button>
        <button className={NETWORK === "testnet" ? "on" : ""} onClick={() => switchNetwork("testnet")}>Testnet (free)</button>
      </div>
      <h1 className="h1">Put Round on {NETWORK_NAME}</h1>
      <p className="muted lead">Your wallet signs the deployment like any other transaction. No private key is copied anywhere, and the wallet that deploys gets no control over Round: the contract has no owner.</p>
      {IS_TESTNET ? (
        <div className="card pad stack tight">
          <div className="kv"><span className="muted">Stablecoin</span><strong>Test QUSDC, deployed with Round</strong></div>
          <div className="kv"><span className="muted">Names</span><strong>Test name registry (QIE ID isn't on testnet)</strong></div>
          <div className="kv"><span className="muted">Gas</span><strong>free test QIE from qie.digital/faucet</strong></div>
          <div className="kv"><span className="muted">Transactions</span><strong>3 approvals in your wallet</strong></div>
        </div>
      ) : (
      <div className="card pad stack tight">
        <div className="kv"><span className="muted">Stablecoin</span><strong>QUSDC {short("0x3F43DA82eC9A4f5285F10FaF1F26EcA7319E5DA5")}</strong></div>
        <div className="kv"><span className="muted">QIE ID, free names</span><strong>{short("0x8777d01d509D0eA71FB38F88F79867da558d5018")}</strong></div>
        <div className="kv"><span className="muted">QIE ID, paid names</span><strong>{short("0xCFBcBCA93c607590b211c81C7DBcdbd7eD6CC6ED")}</strong></div>
        <div className="kv"><span className="muted">Gas</span><strong>a little QIE in this wallet</strong></div>
      </div>
      )}
      {DEPLOYED && !result && <Note>This app already points at Round {short(ROUND_ADDRESS)}. Deploying again makes a second, separate contract.</Note>}
      {hash && !result && <Note>Sent. <a href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noreferrer">Watch it on the explorer</a>.</Note>}
      {error && <Note kind="error">{error}</Note>}
      {result && (
        <div className="card pad stack tight">
          <strong>Round is live on {NETWORK_NAME}.</strong>
          <div className="kv"><span className="muted">Contract</span><a href={`${EXPLORER}/address/${result.address}`} target="_blank" rel="noreferrer"><strong>{short(result.address)}</strong></a></div>
          {IS_TESTNET
            ? <div className="kv"><span className="muted">Test QUSDC</span><strong>{short(result.token)}</strong></div>
            : <div className="kv"><span className="muted">QIE ID check</span><strong>{result.check && !/^0x0+$/.test(result.check) ? "testtest99.qie resolves" : "couldn't confirm yet"}</strong></div>}
          <div className="addbar"><input readOnly value={result.address} aria-label="Contract address" onFocus={(e) => e.target.select()} /><button className="pill pill-ink pill-sm" onClick={() => { navigator.clipboard?.writeText(result.address); setCopied(true); }}>{copied ? "Copied" : "Copy"}</button></div>
          <p className="muted sm">{IS_TESTNET ? "This browser now uses Round on testnet. Get test QUSDC and claim a test name from the app's home screen, then start a circle." : "This browser now uses the new contract."}</p>
          <a className="pill pill-accent pill-block" href={IS_TESTNET ? "#/app" : "#/new"}>{IS_TESTNET ? "Go to the app" : "Start a circle"}</a>
        </div>
      )}
      {!result && (
        <button className="pill pill-ink pill-block pill-lg sticky-cta" onClick={wallet.account ? go : wallet.connect} disabled={!!step}>
          {step || (wallet.account ? "Deploy with QIE Wallet" : "Connect QIE Wallet")}
        </button>
      )}
    </main>
  );
}

// ───────────────────────── app ─────────────────────────
export default function App() {
  const route = useRoute();
  const wallet = useWallet();
  const m = route.match(/^\/c\/(\d+)/);
  let page;
  if (m) page = <CircleView id={m[1]} wallet={wallet} />;
  else if (route.startsWith("/new")) page = <Create wallet={wallet} />;
  else if (route.startsWith("/deploy")) page = <Deploy wallet={wallet} />;
  else if (route.startsWith("/r/") || route === "/r") page = <Reputation who={decodeURIComponent(route.slice(3))} wallet={wallet} />;
  else if (route.startsWith("/circles")) page = <Explore wallet={wallet} />;
  else if (route.startsWith("/build")) page = <Build wallet={wallet} />;
  else if (route.startsWith("/get-qusdc")) page = <GetQusdc wallet={wallet} />;
  else if (route.startsWith("/app") || route.startsWith("/mine")) page = <Home wallet={wallet} />;
  else page = <Landing wallet={wallet} />;
  return <>{page}<GetWallet wallet={wallet} /></>;
}
