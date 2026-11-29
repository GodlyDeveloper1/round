# Deployment

| | |
|---|---|
| App | https://round-theta.vercel.app (Vercel) |
| Network | QIE mainnet (chain 1990) |
| Round contract | [`0xbCafe605a9D4Df5f20c8509EDE0Fba39E2C41e60`](https://mainnet.qie.digital/address/0xbCafe605a9D4Df5f20c8509EDE0Fba39E2C41e60) |
| Source | Fully verified on the QIE explorer (Solidity 0.8.24, optimizer 200 runs) |
| Deploy transaction | [`0xabe49299…fc66`](https://mainnet.qie.digital/tx/0xabe492990d74454b0c9650b5549582b3073497491f249402eeab5fd3b508fc66) |
| Deployed | 29 Nov 2026 |
| Stablecoin | QUSDC `0x3F43DA82eC9A4f5285F10FaF1F26EcA7319E5DA5` (6 decimals) |
| QIE ID stores | free names `0x8777d01d509D0eA71FB38F88F79867da558d5018`, paid names `0xCFBcBCA93c607590b211c81C7DBcdbd7eD6CC6ED` |
| Owner | None. The contract has no owner or admin functions. |

The deploy was signed in QIE Wallet from the app's own deploy page (`#/deploy`), so no private key was ever used outside the wallet.

The same page can also put Round on QIE testnet, together with two testnet-only stand-ins (`contracts/testnet/`): TestQUSDC with a faucet, and TestNames, which has the same lookup interface as QIE ID's record stores, because QIE ID is not deployed on testnet.
