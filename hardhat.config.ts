import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-chai-matchers";
import type { HardhatUserConfig } from "hardhat/config";

// @fhevm/hardhat-plugin@0.4.2 rejects --network bscTestnet (Chain ID 97) at startup.
// Skip loading it ONLY when explicitly targeting bscTestnet so local Chain 31337
// compilation and FHEVM mock tests remain 100% unaffected.
const netIdx = process.argv.indexOf("--network");
const targetNetwork = netIdx !== -1 ? process.argv[netIdx + 1] : undefined;
if (targetNetwork !== "bscTestnet") {
  require("@fhevm/hardhat-plugin");
}

const bscTestnetPrivateKey = process.env.BSC_TESTNET_PRIVATE_KEY?.trim();
const bscTestnetAccounts = bscTestnetPrivateKey
  ? [bscTestnetPrivateKey.startsWith("0x") ? bscTestnetPrivateKey : `0x${bscTestnetPrivateKey}`]
  : [];

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.27",
    settings: {
      evmVersion: "cancun",
      viaIR: true,
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
  networks: {
    hardhat: {
      chainId: 31337,
    },
    bscTestnet: {
      chainId: 97,
      url: process.env.BSC_TESTNET_RPC_URL?.trim() || "https://bsc-testnet-dataseed.bnbchain.org",
      accounts: bscTestnetAccounts,
    },
  },
  mocha: {
    timeout: 120000,
  },
};

export default config;
