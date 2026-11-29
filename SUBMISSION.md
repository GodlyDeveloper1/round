# Round: QIE Hackathon 3.0 submission

**Track:** DeFi (also fits Consumer Apps & Social)

**One line:** A working mainnet product that uses QIE's identity and money layers together to fix the one known flaw in one of the world's most-used informal financial tools.

## Problem

Rotating savings circles let groups of people save and borrow without a bank. Every member pays a fixed amount each period, and one member takes the whole pot each period, in turns. They are used on every continent, and for many people they are the only credit available.

They break in one predictable way. A member who has already collected the pot stops paying, and the people at the end of the line, who have paid in every period, come up short. Because of this, people only join circles with people they know well, and organisers who hold the cash become a single point of failure.

## Solution

Round runs the circle as a QIE smart contract:

- **No one holds the money.** Contributions and deposits are held in QUSDC by the contract and move only by its rules.
- **The payout order is fixed when the circle is created**, and each pot is paid automatically when the last share arrives.
- **Every member posts a deposit.** If a member misses a payment after they've collected, their deposit is forfeited to the members they owe. If they miss before their turn, the deposit fills the gap and their own pot repays it later.
- **Members are invited by QIE ID.** The contract resolves `name.qie` on-chain, so the payout order is a list of names people recognise, not hex addresses.
- **Defaults are public.** Round keeps an on-chain record of circles completed and defaults for every wallet, and a circle can turn away anyone with a recorded default.

## Highlights for judges

- **Live on mainnet, verified, ownerless.** One contract, no admin keys, no fee, source verified on the QIE explorer.
- **Try the rules yourself.** The landing page's simulator lets you break a circle and watch where every QUSDC goes. It runs the contract's exact settlement logic, and the test suite checks the two agree on random scenarios.
- **A savings record other apps can use.** Every wallet builds an on-chain reputation (circles completed, on-time payments, defaults). Any QIE app can read it with one call (`#/build` has the code). Savings circles become a credit history.
- **Reminders that need no server.** Each circle exports its deadlines to the member's calendar, with an alert before each one.
- **Readable by machines.** `/llms.txt`, `/round.json` and JSON-LD describe Round for AI agents.

## QIE components used

1. **QUSDC**: the unit for every contribution, deposit and pot.
2. **QIE ID**: on-chain name resolution inside the contract (free and paid record stores), and reverse lookup in the app.
3. **QIE Wallet**: EIP-6963 discovery (`me.qiewallet`), chain switching to 1990, and every signature.
4. **QIEDEX**: an in-app Get QUSDC page swaps QIE or WQIE for QUSDC straight through QIEDEX's router, signed in QIE Wallet.
5. **Trust**: QIE ID trust scores are not yet readable by apps (QIE lists Trust Scores 2.0 for Dec 2026). Round shows a transparent trust signal from chain data and its own reputation record, and sorts the payout order by it. It will switch to QIE's score when that is available.

## What's live

- Round contract on QIE mainnet: [`0xbCafe605a9D4Df5f20c8509EDE0Fba39E2C41e60`](https://mainnet.qie.digital/address/0xbCafe605a9D4Df5f20c8509EDE0Fba39E2C41e60) (source fully verified)
- App and landing page: https://round-theta.vercel.app
- Circle #1 completed on mainnet: two members joined with QUSDC deposits, both pots were paid out automatically, and both deposits were withdrawn, leaving 0 QUSDC in the contract
- Tested end to end on QIE testnet with three wallets (create by name, join, pay, automatic payout), plus 23 automated contract tests
- Source: https://github.com/GodlyDeveloper1/round
- Demo video: https://youtu.be/K5OQwxgaMfg

## Why it can get real usage

A circle of 10 members running weekly makes at least 10 joins and 100 contributions, so 110+ on-chain transactions from one group. Circles are social by design: every member has to invite or be invited, so each new circle brings in new wallets. Round needs no liquidity, oracle or market to work. It only needs people who already save this way.

## After the hackathon

- Use QIE ID trust scores (2.0) for entry gates and payout order once they're open to apps.
- QIE ID trust bonds as an optional deposit.
- Bid-style circles, where members bid for early turns, a common variant of savings circles.
- Push reminders before each deadline, on top of today's calendar export.
