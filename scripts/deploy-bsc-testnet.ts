import { ethers } from "hardhat";

/**
 * Everkeep — BNB Smart Chain Testnet Deployment Script (VaultFactory).
 *
 * NOT EXECUTED during Stage 1.5 preparation. Requires explicit project-owner
 * approval, a disposable testnet-only wallet in local untracked `.env`
 * (`BSC_TESTNET_PRIVATE_KEY`), and Node 24's native `--env-file=.env` flag:
 *
 *   node --env-file=.env node_modules/hardhat/internal/cli/bootstrap.js run scripts/deploy-bsc-testnet.ts --network bscTestnet
 *
 * Target network: BNB Smart Chain Testnet ONLY (Chain ID 97).
 * Mainnet deployment is intentionally unsupported and blocked.
 */
const EXPECTED_CHAIN_ID = 97n;
const VERIFIED_CUSDC_MOCK = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const EXPECTED_PROTOCOL_ID = 10001n;
const EXPECTED_DECIMALS = 6;
const ERC7984_INTERFACE_ID = "0x4958f2a4";
const MIN_DEPLOYER_TBNB_WEI = ethers.parseEther("0.015");

async function main() {
  // 1. Verify active network is strictly BNB Smart Chain Testnet (Chain ID 97).
  const network = await ethers.provider.getNetwork();
  if (network.chainId !== EXPECTED_CHAIN_ID) {
    throw new Error(
      `Preflight failed: expected Chain ID ${EXPECTED_CHAIN_ID.toString()} (BNB Smart Chain Testnet), got ${network.chainId.toString()}.`
    );
  }

  // 2. Verify a deployer signer is explicitly configured (never fall back to a default account).
  const signers = await ethers.getSigners();
  if (signers.length === 0 || !signers[0]) {
    throw new Error(
      "Preflight failed: no deployer signer configured. Set BSC_TESTNET_PRIVATE_KEY in local .env and invoke with `node --env-file=.env`."
    );
  }
  const deployer = signers[0];

  // 3. Verify the deployer address is valid and non-zero.
  if (!ethers.isAddress(deployer.address) || deployer.address === ethers.ZeroAddress) {
    throw new Error(`Preflight failed: invalid deployer address (${deployer.address}).`);
  }

  // 4. Verify the deployer holds sufficient tBNB for VaultFactory deployment.
  const balanceWei = await ethers.provider.getBalance(deployer.address);
  if (balanceWei < MIN_DEPLOYER_TBNB_WEI) {
    throw new Error(
      `Preflight failed: insufficient tBNB balance (${ethers.formatEther(balanceWei)} tBNB). Minimum required: ${ethers.formatEther(MIN_DEPLOYER_TBNB_WEI)} tBNB.`
    );
  }

  // 5. Verify cUSDCMock has deployed bytecode at the pinned address.
  const code = await ethers.provider.getCode(VERIFIED_CUSDC_MOCK);
  if (!code || code === "0x") {
    throw new Error(`Preflight failed: no bytecode found at verified cUSDCMock address ${VERIFIED_CUSDC_MOCK}.`);
  }

  // 6-8. Verify protocol ID, decimals, and ERC-7984 interface support.
  const token = new ethers.Contract(
    VERIFIED_CUSDC_MOCK,
    [
      "function confidentialProtocolId() view returns (uint256)",
      "function decimals() view returns (uint8)",
      "function supportsInterface(bytes4 interfaceId) view returns (bool)",
    ],
    ethers.provider
  );
  const [protocolId, decimals, supportsErc7984] = await Promise.all([
    token.confidentialProtocolId(),
    token.decimals(),
    token.supportsInterface(ERC7984_INTERFACE_ID),
  ]);

  if (protocolId !== EXPECTED_PROTOCOL_ID) {
    throw new Error(
      `Preflight failed: unexpected confidentialProtocolId (expected ${EXPECTED_PROTOCOL_ID.toString()}, got ${protocolId.toString()}).`
    );
  }
  if (Number(decimals) !== EXPECTED_DECIMALS) {
    throw new Error(
      `Preflight failed: unexpected token decimals (expected ${EXPECTED_DECIMALS}, got ${Number(decimals)}).`
    );
  }
  if (supportsErc7984 !== true) {
    throw new Error(
      `Preflight failed: cUSDCMock at ${VERIFIED_CUSDC_MOCK} does not report ERC-7984 interface support (${ERC7984_INTERFACE_ID}).`
    );
  }

  console.log("=== Everkeep VaultFactory Deployment (BNB Smart Chain Testnet) ===");
  console.log(`Network           : ${network.name} (Chain ID: ${network.chainId.toString()})`);
  console.log(`Deployer Address  : ${deployer.address}`);
  console.log(`Deployer Balance  : ${ethers.formatEther(balanceWei)} tBNB`);
  console.log(`Constructor Token : ${VERIFIED_CUSDC_MOCK} (protocolId=${protocolId.toString()}, decimals=${Number(decimals)}, ERC-7984=${supportsErc7984})`);

  const Factory = await ethers.getContractFactory("VaultFactory");
  const factory = await Factory.deploy(VERIFIED_CUSDC_MOCK);
  const deployTx = factory.deploymentTransaction();
  if (!deployTx) {
    throw new Error("Deployment transaction object was not returned by ethers.");
  }

  const receipt = await deployTx.wait();
  if (!receipt || receipt.status !== 1) {
    throw new Error(`Deployment transaction failed or missing receipt (txHash=${deployTx.hash}).`);
  }

  const factoryAddress = await factory.getAddress();
  console.log(`Factory Address   : ${factoryAddress}`);
  console.log(`Transaction Hash  : ${deployTx.hash}`);
  console.log(`Block Number      : ${receipt.blockNumber}`);
  console.log(`Gas Used          : ${receipt.gasUsed.toString()}`);
  console.log(`Explorer          : https://testnet.bscscan.com/address/${factoryAddress}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
