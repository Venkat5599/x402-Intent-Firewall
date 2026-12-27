import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const PRIVATE_KEY = process.env.PRIVATE_KEY || "";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.19",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    hardhat: {
      // the browser tests run a local chain that calls itself Cronos testnet
      chainId: Number(process.env.HARDHAT_CHAIN_ID || 31337),
    },
    localhost: { url: process.env.LOCAL_RPC || "http://127.0.0.1:8545" },
    "cronos-testnet": {
      url: process.env.CRONOS_TESTNET_RPC || "https://evm-t3.cronos.org",
      chainId: 338,
      accounts: PRIVATE_KEY ? [PRIVATE_KEY] : [],
    },
    "cronos-mainnet": {
      url: process.env.CRONOS_MAINNET_RPC || "https://evm.cronos.org",
      chainId: 25,
      accounts: PRIVATE_KEY ? [PRIVATE_KEY] : [],
    },
  },
  etherscan: {
    apiKey: {
      "cronos-testnet": process.env.CRONOSCAN_API_KEY || "",
      "cronos-mainnet": process.env.CRONOSCAN_API_KEY || "",
    },
    customChains: [
      {
        network: "cronos-testnet",
        chainId: 338,
        urls: {
          apiURL: `https://explorer-api.cronos.org/testnet/api/v1/hardhat/contract?apikey=${process.env.CRONOSCAN_API_KEY || ""}`,
          browserURL: "https://explorer.cronos.com/testnet",
        },
      },
      {
        network: "cronos-mainnet",
        chainId: 25,
        urls: {
          apiURL: `https://explorer-api.cronos.org/mainnet/api/v1/hardhat/contract?apikey=${process.env.CRONOSCAN_API_KEY || ""}`,
          browserURL: "https://explorer.cronos.com",
        },
      },
    ],
  },
  sourcify: {
    enabled: false,
  },
};

export default config;
