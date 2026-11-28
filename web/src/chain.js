import { BrowserProvider, Contract, ContractFactory, JsonRpcProvider, formatUnits, parseUnits, MaxUint256 } from "ethers";
import roundAbi from "./roundAbi.json";
import { bytecode as roundBytecode } from "./roundBytecode.json";

// ── QIE mainnet facts (verified on-chain, Nov 2026) ──
export const CHAIN_ID = Number(import.meta.env.VITE_CHAIN_ID || 1990);
export const CHAIN_HEX = "0x7c6";
export const RPCS = [
  import.meta.env.VITE_RPC || "https://rpc1mainnet.qie.digital",
  "https://rpc2mainnet.qie.digital",
  "https://rpc3mainnet.qie.digital",
];
export const EXPLORER = "https://mainnet.qie.digital";
export const QUSDC = import.meta.env.VITE_QUSDC || "0x3F43DA82eC9A4f5285F10FaF1F26EcA7319E5DA5";
export const QUSDC_DECIMALS = 6;
// Set after deployment (VITE_ROUND_ADDRESS in .env, or edit here).
// QIE ID record stores (verified on mainnet, Nov 2026)
export const FREE_NAMES = "0x8777d01d509D0eA71FB38F88F79867da558d5018";
export const PAID_NAMES = "0xCFBcBCA93c607590b211c81C7DBcdbd7eD6CC6ED";

// The deployed Round contract. Set it here (or VITE_ROUND_ADDRESS) after deploying from #/deploy.
// A browser that just deployed one also remembers it locally so the app works straight away.
const BUILT_ADDRESS = import.meta.env.VITE_ROUND_ADDRESS || "0x0000000000000000000000000000000000000000";
const savedAddress = (() => { try { return window.localStorage.getItem("round:address"); } catch { return null; } })();
export const ROUND_ADDRESS = /^0x0+$/.test(BUILT_ADDRESS) && savedAddress ? savedAddress : BUILT_ADDRESS;
export const DEX_URL = "https://www.dex.qie.digital/";

const erc20Abi = [
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
];

export const read = new JsonRpcProvider(RPCS[0], CHAIN_ID, { staticNetwork: true });
export const roundRead = new Contract(ROUND_ADDRESS, roundAbi, read);
export const qusdcRead = new Contract(QUSDC, erc20Abi, read);

export const fmt = (v) => {
  const n = Number(formatUnits(v ?? 0n, QUSDC_DECIMALS));
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
export const toUnits = (s) => parseUnits(String(s || "0"), QUSDC_DECIMALS);
export const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "");

// ── QIE Wallet discovery (EIP-6963 first, then window.qie, then window.ethereum) ──
let announced = null;
if (typeof window !== "undefined") {
  window.addEventListener("eip6963:announceProvider", (e) => {
    if (e.detail?.info?.rdns === "me.qiewallet") announced = e.detail.provider;
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}
export function injected() {
  return announced || window.qie || window.ethereum || null;
}
export const isQieWallet = () => Boolean(announced || window.qie);

const QIE_PARAMS = {
  chainId: CHAIN_HEX, chainName: "QIE Mainnet",
  nativeCurrency: { name: "QIE", symbol: "QIE", decimals: 18 },
  rpcUrls: RPCS, blockExplorerUrls: [EXPLORER],
};
const chainOf = async (p) => parseInt(await p.request({ method: "eth_chainId" }), 16);

/** Get the wallet onto QIE. Same order QIE's own apps use: add the network, then switch if needed. */
export async function ensureQie(p) {
  if ((await chainOf(p)) === CHAIN_ID) return;
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
  } catch (e) {
    if (e?.code === 4001) throw e;
    // Unknown chain, or a wallet that reports it differently: add it, then switch.
    await p.request({ method: "wallet_addEthereumChain", params: [QIE_PARAMS] });
    if ((await chainOf(p)) !== CHAIN_ID) {
      await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
    }
  }
  if ((await chainOf(p)) !== CHAIN_ID) throw new Error("Switch your wallet to QIE Mainnet (chain 1990), then try again.");
}

const explain = (e) => {
  const raw = e?.data?.originalError?.message || e?.data?.message || e?.message || String(e);
  const code = e?.code ?? e?.data?.originalError?.code;
  if (code === 4001) return "You cancelled the request in your wallet.";
  if (code === -32002) return "Your wallet already has a request open. Open the wallet and finish or reject it, then try again.";
  return `Your wallet said: ${raw}${code != null ? ` (code ${code})` : ""}`;
};

export async function connect() {
  const p = injected();
  if (!p) throw new Error("No wallet found. Install QIE Wallet from qiewallet.me, then reload this page.");
  let acct;
  try {
    [acct] = await p.request({ method: "eth_requestAccounts" });
  } catch (e) { throw new Error(explain(e)); }
  if (!acct) throw new Error("Your wallet didn't share an account. Unlock it and try again.");
  try { await ensureQie(p); } catch (e) { throw new Error(explain(e)); }
  return acct;
}

export async function signerContracts() {
  const p = injected();
  await ensureQie(p);
  const bp = new BrowserProvider(p);
  bp.pollingInterval = 1500;
  const signer = await bp.getSigner();
  return {
    signer,
    round: new Contract(ROUND_ADDRESS, roundAbi, signer),
    qusdc: new Contract(QUSDC, erc20Abi, signer),
  };
}

/** Approve exactly what is needed (if not already allowed), then run the action. */
export async function withAllowance(amount, onStep) {
  const { signer, round, qusdc } = await signerContracts();
  const owner = await signer.getAddress();
  const have = await qusdc.allowance(owner, ROUND_ADDRESS);
  if (have < amount) {
    onStep?.("Approve QUSDC in your wallet");
    const tx = await qusdc.approve(ROUND_ADDRESS, amount);
    onStep?.("Waiting for the approval to confirm");
    await tx.wait();
  }
  return { round, owner };
}

// ── QIE ID ──

/** Forward lookup, done by the Round contract itself against QIE ID's record stores. */
export async function resolveName(raw) {
  let name = raw.trim().toLowerCase();
  if (!name) return null;
  if (!name.endsWith(".qie")) name += ".qie";
  const addr = await roundRead.resolve(name);
  return addr === "0x0000000000000000000000000000000000000000" ? { name, address: null } : { name, address: addr };
}

/** Reverse lookup via QIE's public MCP endpoint (checks the name resolves back on-chain). */
export async function reverseName(address) {
  try {
    const r = await fetch("https://mcp.qie.digital/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "qie_reverse_lookup", arguments: { address } } }),
    });
    const t = await r.text();
    const m = t.match(/"structuredContent":(\{[^}]*\})/);
    return m ? JSON.parse(m[1]).name || null : null;
  } catch {
    return null;
  }
}

// ── Trust signal ──
// QIE ID trust scores are not yet readable by apps (QIE lists "Trust Scores 2.0" for Dec 2026).
// Until they are, Round shows a transparent signal built from public chain data plus Round's own
// on-chain record. Weights are shown to the user.
export async function trustSignal(address, hasName) {
  const parts = [];
  let score = 0;
  if (hasName) { score += 30; parts.push(["Holds a QIE ID", 30]); }
  try {
    const c = await fetch(`${EXPLORER}/api/v2/addresses/${address}/counters`).then((r) => r.json());
    const txs = Number(c.transactions_count || 0);
    const pts = Math.round(Math.min(txs, 200) / 200 * 30);
    score += pts; parts.push([`${txs} transactions on QIE`, pts]);
  } catch { parts.push(["Transaction history unavailable", 0]); }
  try {
    const r = await roundRead.reputation(address);
    const done = Number(r.circlesCompleted), defaults = Number(r.defaults);
    const pts = Math.min(done * 10, 40) - defaults * 40;
    score += pts;
    parts.push([`Round: ${done} circles completed, ${defaults} defaults`, pts]);
  } catch { /* contract not deployed yet */ }
  return { score: Math.max(0, Math.min(100, score)), parts };
}

export const STATUS = ["Forming", "Active", "Completed", "Cancelled"];

export async function loadCircle(id) {
  const [c, order, names] = await Promise.all([roundRead.circle(id), roundRead.order(id), roundRead.names(id)]);
  const period = Number(c.period);
  const size = Number(c.size);
  const [deadline, members, paidNow, pots] = await Promise.all([
    roundRead.deadline(id),
    Promise.all(order.map((a) => roundRead.member(id, a))),
    period < size ? roundRead.paidStatus(id, period) : Promise.resolve(order.map(() => true)),
    Promise.all(order.map((_, i) => (i < period ? roundRead.potPaid(id, i) : Promise.resolve(0n)))),
  ]);
  return {
    id: Number(id),
    title: c.title,
    creator: c.creator,
    contribution: c.contribution,
    deposit: c.deposit,
    periodLength: Number(c.periodLength),
    joinDeadline: Number(c.joinDeadline),
    start: Number(c.start),
    size,
    period,
    joinedCount: Number(c.joinedCount),
    paidCount: Number(c.paidCount),
    blockDefaulters: c.blockDefaulters,
    status: STATUS[Number(c.status)],
    deadline: Number(deadline),
    members: order.map((a, i) => ({
      address: a,
      name: names[i],
      joined: members[i].joined,
      collected: members[i].collected,
      defaulted: members[i].defaulted,
      withdrawn: members[i].withdrawn,
      depositLeft: members[i].depositLeft,
      paidNow: paidNow[i],
      pot: pots[i],
    })),
  };
}

export { MaxUint256 };

/** Deploy Round from the connected wallet (QIE Wallet signs; no private key leaves it). */
export async function deployRound(onStep) {
  const p = injected();
  if (!p) throw new Error("No wallet found. Install QIE Wallet from qiewallet.me, then reload this page.");
  try {
    await p.request({ method: "eth_requestAccounts" });
    await ensureQie(p);
  } catch (e) { throw new Error(explain(e)); }
  const bp = new BrowserProvider(p);
  bp.pollingInterval = 1500;
  const signer = await bp.getSigner();
  const factory = new ContractFactory(roundAbi, roundBytecode, signer);
  onStep?.("Approve the deployment in your wallet");
  const c = await factory.deploy(QUSDC, FREE_NAMES, PAID_NAMES);
  const tx = c.deploymentTransaction();
  onStep?.("Deploying to QIE mainnet", tx?.hash);
  await c.waitForDeployment();
  const address = await c.getAddress();
  const check = await new Contract(address, roundAbi, read).resolve("testtest99.qie").catch(() => null);
  return { address, hash: tx?.hash, deployer: await signer.getAddress(), check };
}
export function rememberAddress(a) { try { window.localStorage.setItem("round:address", a); } catch { /* storage blocked */ } }
