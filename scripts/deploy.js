// Deploy Round to QIE mainnet:  PRIVATE_KEY=0x... npx hardhat run scripts/deploy.js --network qie
const { ethers, network } = require("hardhat");

const QIE_MAINNET = {
  QUSDC: "0x3F43DA82eC9A4f5285F10FaF1F26EcA7319E5DA5",       // 6 decimals
  FREE_NAMES: "0x8777d01d509D0eA71FB38F88F79867da558d5018",  // QIE ID free-name record store
  PAID_NAMES: "0xCFBcBCA93c607590b211c81C7DBcdbd7eD6CC6ED",  // QIE ID paid-name record store
};

async function main() {
  if (network.config.chainId !== 1990) throw new Error("Run with --network qie (chain 1990)");
  const [deployer] = await ethers.getSigners();
  console.log("Deployer:", deployer.address);
  console.log("QIE balance:", ethers.formatEther(await ethers.provider.getBalance(deployer.address)));

  const Round = await ethers.getContractFactory("Round");
  const round = await Round.deploy(QIE_MAINNET.QUSDC, QIE_MAINNET.FREE_NAMES, QIE_MAINNET.PAID_NAMES);
  await round.waitForDeployment();
  const addr = await round.getAddress();
  console.log("Round deployed:", addr);
  console.log("Explorer:", `https://mainnet.qie.digital/address/${addr}`);

  // Sanity check: QIE ID resolution works against the live record stores.
  console.log("resolve('testtest99.qie') ->", await round.resolve("testtest99.qie"));
}

main().catch((e) => { console.error(e); process.exit(1); });
