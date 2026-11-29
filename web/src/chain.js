import { BrowserProvider, Contract, ContractFactory, JsonRpcProvider, formatUnits, parseUnits, getAddress, MaxUint256 } from "ethers";
import roundAbi from "./roundAbi.json";
import { bytecode as roundBytecode } from "./roundBytecode.json";

import testnet from "./testnetContracts.json";

// ── Networks ──
// Mainnet facts verified on-chain (Nov 2026). Testnet has no QIE ID or official QUSDC, so the deploy page
// puts up Round's own test stand-ins (TestQUSDC with a faucet, TestNames with the QIE ID lookup interface).
const ZERO = "0x0000000000000000000000000000000000000000";
const store = {
  get: (k) => { try { return window.localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { window.localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};
const urlNet = (() => { try { return new URLSearchParams(window.location.search).get("net"); } catch { return null; } })();
if (urlNet === "testnet" || urlNet === "mainnet") store.set("round:network", urlNet);
export const NETWORK = import.meta.env.VITE_CHAIN_ID ? "local" : store.get("round:network") || import.meta.env.VITE_NETWORK || "mainnet";
export const IS_TESTNET = NETWORK === "testnet";
const k = (name) => `round:${NETWORK}:${name}`;

const NETS = {
  mainnet: {
    id: 1990, name: "QIE Mainnet", explorer: "https://mainnet.qie.digital",
    rpcs: ["https://rpc1mainnet.qie.digital", "https://rpc2mainnet.qie.digital", "https://rpc3mainnet.qie.digital"],
    qusdc: "0x3F43DA82eC9A4f5285F10FaF1F26EcA7319E5DA5",
    freeNames: "0x8777d01d509D0eA71FB38F88F79867da558d5018", paidNames: "0xCFBcBCA93c607590b211c81C7DBcdbd7eD6CC6ED",
  },
  testnet: {
    id: 1983, name: "QIE Testnet", explorer: "https://testnet.qie.digital",
    rpcs: [import.meta.env.VITE_TESTNET_RPC || "https://rpc5testnet.qie.digital", "https://rpc4testnet.qie.digital"],
    qusdc: store.get("round:testnet:token") || ZERO,
    freeNames: store.get("round:testnet:names") || ZERO, paidNames: store.get("round:testnet:names") || ZERO,
  },
  local: {
    id: Number(import.meta.env.VITE_CHAIN_ID || 31337), name: "Local", explorer: "https://mainnet.qie.digital",
    rpcs: [import.meta.env.VITE_RPC || "http://127.0.0.1:8545"],
    qusdc: import.meta.env.VITE_QUSDC || ZERO, freeNames: ZERO, paidNames: ZERO,
  },
};
const NET = NETS[NETWORK] || NETS.mainnet;
export const NETWORK_NAME = NET.name;
export const CHAIN_ID = NET.id;
export const CHAIN_HEX = "0x" + NET.id.toString(16);
export const RPCS = NET.rpcs;
export const EXPLORER = NET.explorer;
export const QUSDC = NET.qusdc;
export const QUSDC_DECIMALS = 6;
export const FREE_NAMES = NET.freeNames;
export const PAID_NAMES = NET.paidNames;

// The deployed Round contract. Built in for mainnet once deployed (VITE_ROUND_ADDRESS or edit here);
// a browser that deployed one from #/deploy remembers it, per network.
// Round on QIE mainnet, deployed 29 Nov 2026 (tx 0xabe492990d74454b0c9650b5549582b3073497491f249402eeab5fd3b508fc66).
export const MAINNET_ROUND = "0xbCafe605a9D4Df5f20c8509EDE0Fba39E2C41e60";
const BUILT_ADDRESS = NETWORK === "local" ? import.meta.env.VITE_ROUND_ADDRESS || ZERO : NETWORK === "mainnet" ? import.meta.env.VITE_ROUND_ADDRESS || MAINNET_ROUND : ZERO;
const savedAddress = store.get(k("address"));
export const ROUND_ADDRESS = /^0x0+$/.test(BUILT_ADDRESS) && savedAddress ? savedAddress : BUILT_ADDRESS;
export function switchNetwork(net) { store.set("round:network", net); window.location.href = window.location.pathname + window.location.hash; }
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
  chainId: CHAIN_HEX, chainName: NETWORK_NAME,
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
  if ((await chainOf(p)) !== CHAIN_ID) throw new Error(`Switch your wallet to ${NETWORK_NAME} (chain ${CHAIN_ID}), then try again.`);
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

/** QIE Wallet's own gas pre-check sometimes fails with "missing revert data" even for valid transactions.
 *  So Round estimates gas itself on the public QIE RPC and hands the wallet a ready gas limit.
 *  A real revert still surfaces, with its reason, from that estimate. */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function gasSafe(signer) {
  return new Proxy(signer, {
    get(t, prop) {
      if (prop === "sendTransaction") {
        return async (tx) => {
          if (tx.gasLimit == null) {
            const from = await t.getAddress();
            let g, last;
            for (let i = 0; i < 4 && g == null; i++) {
              try { g = await read.estimateGas({ ...tx, from }); } catch (e) { last = e; await sleep(1500); }
            }
            if (g == null) throw last;
            tx = { ...tx, gasLimit: (g * 13n) / 10n + 20000n };
          }
          return t.sendTransaction(tx);
        };
      }
      const v = Reflect.get(t, prop, t);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
}

export async function signerContracts() {
  const p = injected();
  await ensureQie(p);
  const bp = new BrowserProvider(p);
  bp.pollingInterval = 1500;
  const signer = gasSafe(await bp.getSigner());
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
  if (/^0x[0-9a-f]{40}$/.test(name)) return { name: "", address: getAddress(name) };
  if (!name.endsWith(".qie")) name += ".qie";
  const addr = await roundRead.resolve(name);
  return addr === "0x0000000000000000000000000000000000000000" ? { name, address: null } : { name, address: addr };
}

/** Reverse lookup via QIE's public MCP endpoint (checks the name resolves back on-chain). */
export async function reverseName(address) {
  if (IS_TESTNET) {
    if (/^0x0+$/.test(FREE_NAMES)) return null;
    try { return (await new Contract(FREE_NAMES, testnet.TestNames.abi, read).nameOf(address)) || null; } catch { return null; }
  }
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
    parts.push([`Round: ${done} ${done === 1 ? "circle" : "circles"} completed, ${defaults} ${defaults === 1 ? "default" : "defaults"}`, pts]);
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
  let token = QUSDC, names = [FREE_NAMES, PAID_NAMES];
  if (IS_TESTNET) {
    onStep?.("1 of 3: approve the test QUSDC token");
    const t = await new ContractFactory(testnet.TestQUSDC.abi, testnet.TestQUSDC.bytecode, signer).deploy();
    await t.waitForDeployment(); token = await t.getAddress(); store.set("round:testnet:token", token);
    onStep?.("2 of 3: approve the test name registry");
    const n = await new ContractFactory(testnet.TestNames.abi, testnet.TestNames.bytecode, signer).deploy();
    await n.waitForDeployment(); const na = await n.getAddress(); names = [na, na]; store.set("round:testnet:names", na);
  }
  const factory = new ContractFactory(roundAbi, roundBytecode, signer);
  onStep?.(IS_TESTNET ? "3 of 3: approve Round" : "Approve the deployment in your wallet");
  const c = await factory.deploy(token, names[0], names[1]);
  const tx = c.deploymentTransaction();
  onStep?.(`Deploying to ${NETWORK_NAME}`, tx?.hash);
  await c.waitForDeployment();
  const address = await c.getAddress();
  const check = IS_TESTNET ? null : await new Contract(address, roundAbi, read).resolve("testtest99.qie").catch(() => null);
  return { address, hash: tx?.hash, deployer: await signer.getAddress(), check, token, names: names[0] };
}
export function rememberAddress(a) { store.set(k("address"), a); }

// ── Testnet helpers ──
export async function testFaucet() {
  const { signer } = await signerContracts();
  const tx = await new Contract(QUSDC, testnet.TestQUSDC.abi, signer).faucet();
  await tx.wait();
}
export async function claimTestName(raw) {
  let name = raw.trim().toLowerCase();
  if (!name.endsWith(".qie")) name += ".qie";
  const { signer } = await signerContracts();
  const tx = await new Contract(FREE_NAMES, testnet.TestNames.abi, signer).claim(name);
  await tx.wait();
  return name;
}

// ── Get QUSDC (QIEDEX) ──
// Swaps go straight to QIEDEX's own router (a Uniswap V2 router; WETH() = WQIE). Round never holds the funds:
// the user signs every step in QIE Wallet and the QUSDC lands in their own wallet.
export const DEX_ROUTER = "0x08cd2e72e156D8563B4351eb4065C262A9f553Ef";
export const WQIE = "0x0087904D95BEe9E5F24dc8852804b547981A9139";
const routerAbi = [
  "function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[])",
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[])",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[])",
];
const PATH = [WQIE, QUSDC];
export const parseQie = (s) => parseUnits(String(s || "0"), 18);
export const fmtQie = (v) => Number(formatUnits(v, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 });

export async function dexBalances(owner) {
  const wqie = new Contract(WQIE, erc20Abi, read);
  const [qie, w, q] = await Promise.all([read.getBalance(owner), wqie.balanceOf(owner), qusdcRead.balanceOf(owner)]);
  return { qie, wqie: w, qusdc: q };
}

export async function quoteQusdc(amountIn) {
  if (!amountIn || amountIn <= 0n) return 0n;
  const router = new Contract(DEX_ROUTER, routerAbi, read);
  const out = await router.getAmountsOut(amountIn, PATH);
  return out[1];
}

/** from: "QIE" (native) or "WQIE". slippageBps: e.g. 200 = 2%. Returns the receipt. */
export async function swapForQusdc({ from, amountIn, slippageBps = 200, onStep }) {
  const p = injected();
  await ensureQie(p);
  const bp = new BrowserProvider(p);
  bp.pollingInterval = 1500;
  const signer = gasSafe(await bp.getSigner());
  const owner = await signer.getAddress();
  const router = new Contract(DEX_ROUTER, routerAbi, signer);
  const quoted = await quoteQusdc(amountIn);
  const minOut = (quoted * BigInt(10000 - slippageBps)) / 10000n;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
  let tx;
  try {
    if (from === "QIE") {
      onStep?.("Confirm the swap in QIE Wallet");
      tx = await router.swapExactETHForTokens(minOut, PATH, owner, deadline, { value: amountIn });
    } else {
      const wqie = new Contract(WQIE, erc20Abi, signer);
      if ((await wqie.allowance(owner, DEX_ROUTER)) < amountIn) {
        onStep?.("Approve WQIE in QIE Wallet");
        await (await wqie.approve(DEX_ROUTER, amountIn)).wait();
      }
      onStep?.("Confirm the swap in QIE Wallet");
      tx = await router.swapExactTokensForTokens(amountIn, minOut, PATH, owner, deadline);
    }
  } catch (e) { throw new Error(explain(e)); }
  onStep?.("Waiting for QIE to confirm");
  const r = await tx.wait();
  if (r.status !== 1) throw new Error("The swap didn't go through. Nothing was spent except gas.");
  return r;
}
