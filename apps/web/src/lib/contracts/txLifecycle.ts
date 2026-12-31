import {
  BSC_TESTNET_CHAIN_ID,
  CONTRACT_SELECTORS,
  CURRENT_VAULT_FACTORY_ADDRESS,
  CUSDC_MOCK_ADDRESS,
  ZERO_ADDRESS,
} from "./constants.ts";
import { normalizeAddress, parseChainId, toWalletError, type EthereumProvider } from "../wallet.ts";

/**
 * Verified keccak256("VaultCreated(address,address,uint256)") from IVaultFactory.sol.
 */
export const VAULT_CREATED_TOPIC0 =
  "0x0b045af6aff86dd2cda5342fd0329a354dc66759ff1eda00d7ecf13a76c7fb3b";

export type TxLifecycleStage =
  | "idle"
  | "preparing"
  | "awaiting_token_approval"
  | "awaiting_wallet_confirmation"
  | "submitted"
  | "confirming"
  | "confirmed"
  | "reconciliation_pending"
  | "failed"
  | "rejected";

export interface TxLifecycleState {
  stage: TxLifecycleStage;
  txHash: string | null;
  errorMessage: string | null;
}

export const INITIAL_TX_STATE: TxLifecycleState = {
  stage: "idle",
  txHash: null,
  errorMessage: null,
};

export interface PreparedTransaction {
  from: string;
  to: string;
  data: string;
  value?: string;
}

export interface RpcReceiptLog {
  address?: string;
  topics?: string[];
  data?: string;
}

export interface RpcTransactionReceipt {
  transactionHash?: string;
  to?: string | null;
  status?: string | number;
  blockNumber?: string | number;
  logs?: RpcReceiptLog[];
}

export interface FactoryPreflightResult {
  ok: boolean;
  errorMessage: string | null;
}

function decodeAddressWord(hex: unknown): string | null {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hex)) return null;
  return ("0x" + hex.slice(26)).toLowerCase();
}

function encodeAddressArg(address: string): string {
  const clean = address.trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(clean)) throw new Error("Invalid address argument.");
  return clean.padStart(64, "0");
}

/**
 * Estimates gas for a prepared transaction using the connected MetaMask provider.
 * Strictly read-only — never submits or signs.
 */
export async function estimateTxGas(
  provider: EthereumProvider,
  tx: PreparedTransaction,
): Promise<bigint | null> {
  try {
    const raw = await provider.request({
      method: "eth_estimateGas",
      params: [{ from: tx.from, to: tx.to, data: tx.data, value: tx.value ?? "0x0" }],
    });
    if (typeof raw === "string" && /^0x[0-9a-fA-F]+$/.test(raw)) {
      return BigInt(raw);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Pre-flight validation for M7 VaultFactory before enabling final transaction review.
 * Checks Chain 97, deployed bytecode, token() == cUSDCMock, and vaultOf(owner) == 0.
 */
export async function verifyFactoryPreflight(
  provider: EthereumProvider,
  ownerAddress: string,
): Promise<FactoryPreflightResult> {
  const chainRaw = await provider.request({ method: "eth_chainId" });
  const chainId = parseChainId(chainRaw);
  if (chainId !== BSC_TESTNET_CHAIN_ID) {
    return {
      ok: false,
      errorMessage: "Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) before reviewing vault creation.",
    };
  }

  const code = await provider.request({
    method: "eth_getCode",
    params: [CURRENT_VAULT_FACTORY_ADDRESS, "latest"],
  });
  if (typeof code !== "string" || code === "0x" || code.length <= 2) {
    return {
      ok: false,
      errorMessage: "Approved M7 VaultFactory bytecode was not found on Chain 97.",
    };
  }

  const tokenRaw = await provider.request({
    method: "eth_call",
    params: [{ to: CURRENT_VAULT_FACTORY_ADDRESS, data: CONTRACT_SELECTORS.token }, "latest"],
  });
  const tokenAddress = decodeAddressWord(tokenRaw);
  if (!tokenAddress || tokenAddress !== CUSDC_MOCK_ADDRESS.toLowerCase()) {
    return {
      ok: false,
      errorMessage: "VaultFactory token() does not match the approved cUSDCMock address.",
    };
  }

  const existingVaultRaw = await provider.request({
    method: "eth_call",
    params: [
      {
        to: CURRENT_VAULT_FACTORY_ADDRESS,
        data: `${CONTRACT_SELECTORS.vaultOf}${encodeAddressArg(ownerAddress)}`,
      },
      "latest",
    ],
  });
  const existingVault = decodeAddressWord(existingVaultRaw);
  if (existingVault && existingVault !== ZERO_ADDRESS) {
    return {
      ok: false,
      errorMessage: "This wallet already owns a deployed FamilyVault on the M7 Factory.",
    };
  }

  return { ok: true, errorMessage: null };
}

/**
 * Submits a user-initiated transaction through MetaMask ONLY after revalidating
 * Chain ID 97 AND active authorized eth_accounts match tx.from immediately prior to signing.
 */
export async function submitMetaMaskTransaction(
  provider: EthereumProvider,
  tx: PreparedTransaction,
): Promise<string> {
  const expectedFrom = normalizeAddress(tx.from);
  if (!expectedFrom) {
    throw new Error("Invalid sender wallet address.");
  }

  const chainRaw = await provider.request({ method: "eth_chainId" });
  const chainId = parseChainId(chainRaw);
  if (chainId !== BSC_TESTNET_CHAIN_ID) {
    throw new Error("Wrong network: please switch MetaMask to BNB Smart Chain Testnet (Chain ID 97).");
  }

  const accountsRaw = await provider.request({ method: "eth_accounts" });
  const accounts = Array.isArray(accountsRaw)
    ? accountsRaw.map(normalizeAddress).filter((a): a is string => a !== null)
    : [];
  if (accounts.length === 0) {
    throw new Error("No authorized MetaMask account detected. Please reconnect your wallet.");
  }
  if (accounts[0] !== expectedFrom) {
    throw new Error("Active MetaMask account changed before signing. Please re-review and try again.");
  }

  let hash: unknown;
  try {
    hash = await provider.request({
      method: "eth_sendTransaction",
      params: [{ from: expectedFrom, to: tx.to, data: tx.data, value: tx.value ?? "0x0" }],
    });
  } catch (err) {
    throw toWalletError(err, "Transaction was not submitted.");
  }

  if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash)) {
    throw new Error("Wallet returned an invalid transaction hash.");
  }
  return hash.toLowerCase();
}

/**
 * Bounded polling for eth_getTransactionReceipt. Never loops indefinitely.
 */
export async function waitForTransactionReceipt(
  provider: EthereumProvider,
  txHash: string,
  options: {
    maxAttempts?: number;
    intervalMs?: number;
    sleepFn?: (ms: number) => Promise<void>;
  } = {},
): Promise<{ status: "found"; receipt: RpcTransactionReceipt } | { status: "timeout" }> {
  const maxAttempts = options.maxAttempts ?? 15;
  const intervalMs = options.intervalMs ?? 2_000;
  const sleep = options.sleepFn ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const receipt = (await provider.request({
      method: "eth_getTransactionReceipt",
      params: [txHash],
    })) as RpcTransactionReceipt | null;

    if (receipt && typeof receipt === "object") {
      return { status: "found", receipt };
    }

    if (attempt < maxAttempts - 1) {
      await sleep(intervalMs);
    }
  }

  return { status: "timeout" };
}

export function isReceiptSuccessful(receipt: RpcTransactionReceipt): boolean {
  return receipt.status === "0x1" || receipt.status === 1 || receipt.status === "1";
}

/**
 * Validates and decodes the exact VaultCreated(address indexed owner, address indexed vault, uint256 indexed vaultIndex)
 * event from a confirmed receipt. Never fabricates a vault address.
 */
export function decodeVaultCreatedFromReceipt(
  receipt: RpcTransactionReceipt,
  expectedFactory: string = CURRENT_VAULT_FACTORY_ADDRESS,
  expectedOwner?: string,
): { vaultAddress: string; ownerAddress: string } | null {
  if (!isReceiptSuccessful(receipt)) return null;
  if (!receipt.to || receipt.to.toLowerCase() !== expectedFactory.toLowerCase()) {
    return null;
  }

  const logs = Array.isArray(receipt.logs) ? receipt.logs : [];
  for (const log of logs) {
    if (!log.address || log.address.toLowerCase() !== expectedFactory.toLowerCase()) continue;
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if (topics.length < 4) continue;
    if (topics[0].toLowerCase() !== VAULT_CREATED_TOPIC0) continue;

    const ownerAddr = decodeAddressWord(topics[1]);
    const vaultAddr = decodeAddressWord(topics[2]);
    if (!ownerAddr || !vaultAddr || vaultAddr === ZERO_ADDRESS) continue;
    if (expectedOwner && ownerAddr !== expectedOwner.toLowerCase()) continue;

    return { ownerAddress: ownerAddr, vaultAddress: vaultAddr };
  }

  return null;
}

/**
 * Simple in-flight synchronous submission guard to prevent rapid double-clicks
 * from opening duplicate MetaMask prompts before React state updates flush.
 */
export function createSubmissionGuard() {
  let active = false;
  return {
    tryAcquire(): boolean {
      if (active) return false;
      active = true;
      return true;
    },
    release(): void {
      active = false;
    },
    isActive(): boolean {
      return active;
    },
  };
}
