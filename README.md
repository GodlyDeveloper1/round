# Round

**Savings circles that enforce themselves.** Built on QIE mainnet for QIE Hackathon 3.0.

**Live app:** https://round-theta.vercel.app  
**Demo video (87 s):** https://youtu.be/K5OQwxgaMfg  
**Contract (verified):** [0xbCafe605a9D4Df5f20c8509EDE0Fba39E2C41e60](https://mainnet.qie.digital/address/0xbCafe605a9D4Df5f20c8509EDE0Fba39E2C41e60)

Rotating savings circles are one of the most widely used financial tools in the world, on every continent. N people each pay a fixed amount every period, and one of them takes the whole pot each period, in turns.

They have one known flaw. A member who has already collected the pot can stop paying, and the members at the end of the line lose money they have already paid in. Round fixes that flaw with a contract on QIE.

## How Round works

1. **Invite by QIE ID.** The creator lists members by name (`ada.qie`, `kofi.qie`, …). The contract resolves each name on-chain against QIE ID's record stores and fixes that list as the payout order.
2. **Everyone posts a deposit** in QUSDC (one period's share by default, up to three). The circle starts when the last member joins. If someone doesn't join in time, anyone can cancel and every deposit is refundable.
3. **Pay each period.** When the last share for a period arrives, the contract pays the whole pot to that period's member automatically.
4. **After the deadline, anyone can call `settle`.** Missed shares are drawn from the defaulters' deposits so the pot is paid in full.
5. **Take your deposit back** when the last pot has been paid.

Nobody holds the money: not the creator, and not Round. Funds sit in the contract and move only by these rules.

### The default rules

| Situation | What the contract does |
|---|---|
| Miss **before** your turn | Your deposit covers your share so today's pot is whole. Your own pot later refills your deposit (net settlement). No default is recorded. |
| Miss **after** your turn | Your deposit is forfeited to the members you owe, and a default is recorded against your wallet on-chain. |
| Deposit runs out before your turn | The uncovered shortfall is held back from your own pot and paid to the members you shorted. |
| Deposit runs out after your turn | The pot is short. A default is on your public record, and circles that turn away defaulters will refuse you. |

### Reputation

Round keeps an on-chain record for every wallet: `circlesJoined`, `circlesCompleted`, `onTimePayments`, `missedPayments` and `defaults`. Anyone can read it with `reputation(address)`, and a circle can refuse wallets that have a recorded default (`blockDefaulters`).

## What's in the app

| Page | What it does |
|---|---|
| Landing (`/`) | Product page with an **interactive rules simulator**: make anyone miss a payment and see exactly where every QUSDC goes. It runs a line-by-line port of the contract's settlement logic, and a test checks it against the real contract. |
| App (`#/app`) | Your circles, the next payout, deposits held |
| Start a circle (`#/new`) | Add members by QIE ID or address, reorder, sort by trust signal, set terms |
| Circle (`#/c/:id`) | Live payout dial, who has paid, pay or join sheets, settle, withdraw, and **"Add every deadline to my calendar"** (an `.ics` file with an alert before each payment) |
| Reputation (`#/r/:name`) | A wallet's **savings passport**: circles completed, payments on time, missed payments, defaults, trust signal |
| All circles (`#/circles`) | Every circle on the contract, live from QIE |
| Build on Round (`#/build`) | Solidity and JavaScript snippets for reading Round's reputation from other apps |
| Deploy (`#/deploy`) | Keyless deployment from QIE Wallet, on mainnet or free testnet |

For AI agents and crawlers the site also serves [`/llms.txt`](https://round-theta.vercel.app/llms.txt), a machine-readable manifest at [`/round.json`](https://round-theta.vercel.app/round.json), and schema.org JSON-LD.

## Composable reputation

`reputation(address)` is public. Any contract can use a wallet's savings record with one call, for example to lend only to people who finished a circle without defaulting:

```solidity
IRound.Reputation memory r = IRound(0xbCafe605a9D4Df5f20c8509EDE0Fba39E2C41e60).reputation(who);
bool eligible = r.circlesCompleted > 0 && r.defaults == 0;
```

## QIE integration

| Component | How Round uses it |
|---|---|
| **QUSDC** (`0x3F43DA82eC9A4f5285F10FaF1F26EcA7319E5DA5`, 6 decimals) | All contributions, deposits and pots. |
| **QIE ID** | The contract resolves names on-chain with `resolveCurrency(name, "qie")`, checking the free-name store (`0x8777d01d509D0eA71FB38F88F79867da558d5018`) first and then the paid-name store (`0xCFBcBCA93c607590b211c81C7DBcdbd7eD6CC6ED`). The app does reverse lookups through QIE's public MCP endpoint. |
| **QIE Wallet** | Detected through EIP-6963 (`me.qiewallet`), then `window.qie`. Every approval and payment is signed in the member's wallet. The app switches to or adds chain 1990. |
| **QIEDEX** | Members short on QUSDC are linked straight to swap QIE for QUSDC. |
| **Trust** | See the note below. |

**A note on QIE trust scores.** We checked QIE's docs, the QIE ID app, the partner portal and the QIE MCP server. In Nov 2026 the QIE ID trust score cannot be read or written by third-party apps, and qie.digital lists "Trust Scores 2.0" for Dec 2026. So Round:
- handles defaults by forfeiting deposits only, and writes its own reputation record on-chain;
- shows each invitee a transparent **trust signal** in the app: holds a QIE ID (+30), QIE transaction history (up to +30, from the explorer API), circles completed on Round (up to +40), minus 40 per recorded Round default. The creator can sort the payout order by it, because earlier turns are effectively loans from everyone after them.

When QIE opens trust scores to apps, the signal will switch to them.

## Repository

```
contracts/Round.sol           the protocol (one contract, many circles)
contracts/mocks/Mocks.sol     test-only QUSDC and QIE ID record stores
test/Round.test.js            23 tests: every rule, a randomized conservation check, and a check that
                              the website's rules simulator matches the contract exactly
contracts/testnet/            testnet-only TestQUSDC (faucet) and TestNames (QIE ID stand-in)
scripts/deploy.js             CLI deployment (the app's #/deploy page is the keyless way)
scripts/local-demo.js         local end-to-end fixture
web/                          the app (Vite + React + ethers v6)
```

## Run it

```bash
npm install --legacy-peer-deps
npx hardhat test

# app (already points at the mainnet contract)
cd web && npm install
npm run dev
# deploy your own copy: open http://localhost:5173/#/deploy and sign in QIE Wallet
# free testnet run:   open http://localhost:5173/?net=testnet#/deploy
```

The Hardhat config compiles with the `solc` npm package, so no compiler download is needed.

## Deployed

- **App:** https://round-theta.vercel.app
- **Round on QIE mainnet:** [`0xbCafe605a9D4Df5f20c8509EDE0Fba39E2C41e60`](https://mainnet.qie.digital/address/0xbCafe605a9D4Df5f20c8509EDE0Fba39E2C41e60), source fully verified on the explorer
- Details: [`DEPLOYMENT.md`](DEPLOYMENT.md)

## License

MIT
