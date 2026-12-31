import {
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_RPC_URL,
  CONTRACT_SELECTORS,
  CURRENT_VAULT_FACTORY_ADDRESS,
  ZERO_ADDRESS,
} from "./constants.ts";

export interface ReadOnlyRpcOptions {
  rpcUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface OnChainFactorySummary {
  chainId: number;
  factoryAddress: string;
  vaultAddress: string | null;
  vaultCount: number | null;
}

export interface OnChainVaultLiveState {
  status: "created" | "active" | "executed";
  lastCheckInAt: number;
  deadlineAt: number;
  intervalSeconds: number;
  graceSeconds: number;
  depositsPaused: boolean;
  withdrawalsPaused: boolean;
  successionPaused: boolean;
}

function decodeBoolWord(hex: unknown): boolean | null {
  const num = decodeUintWord(hex);
  if (num === 0) return false;
  if (num === 1) return true;
  return null;
}

function decodeVaultStatusWord(hex: unknown): "created" | "active" | "executed" | null {
  const num = decodeUintWord(hex);
  if (num === 0) return "created";
  if (num === 1) return "active";
  if (num === 2) return "executed";
  return null;
}

/**
 * Authoritative read-only Chain 97 snapshot of FamilyVault check-in timestamps,
 * deadline, schedule, status, and independent pause flags.
 * Throws on wrong chain or malformed responses — never fabricates fallback timestamps.
 */
export async function readFamilyVaultLiveState(
  vaultAddress: string,
  options: ReadOnlyRpcOptions = {},
): Promise<OnChainVaultLiveState> {
  const clean = vaultAddress.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(clean) || clean === ZERO_ADDRESS) {
    throw new Error("Invalid FamilyVault address.");
  }

  const chainHex = await rpcCall("eth_chainId", [], options);
  const chainId = decodeUintWord(chainHex);
  if (chainId !== BSC_TESTNET_CHAIN_ID) {
    throw new Error(`Unexpected RPC chain ID: ${String(chainId)}`);
  }

  const [
    statusRaw,
    lastCheckInRaw,
    deadlineRaw,
    intervalRaw,
    graceRaw,
    depositsPausedRaw,
    withdrawalsPausedRaw,
    successionPausedRaw,
  ] = await Promise.all([
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.status }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.lastCheckIn }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.deadline }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.intervalSeconds }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.graceSeconds }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.depositsPaused }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.withdrawalsPaused }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.successionPaused }, "latest"], options),
  ]);

  const status = decodeVaultStatusWord(statusRaw);
  const lastCheckInAt = decodeUintWord(lastCheckInRaw);
  const deadlineAt = decodeUintWord(deadlineRaw);
  const intervalSeconds = decodeUintWord(intervalRaw);
  const graceSeconds = decodeUintWord(graceRaw);
  const depositsPaused = decodeBoolWord(depositsPausedRaw);
  const withdrawalsPaused = decodeBoolWord(withdrawalsPausedRaw);
  const successionPaused = decodeBoolWord(successionPausedRaw);

  if (
    status === null ||
    lastCheckInAt === null ||
    deadlineAt === null ||
    intervalSeconds === null ||
    graceSeconds === null ||
    depositsPaused === null ||
    withdrawalsPaused === null ||
    successionPaused === null
  ) {
    throw new Error("Malformed on-chain FamilyVault live state response.");
  }

  return {
    status,
    lastCheckInAt,
    deadlineAt,
    intervalSeconds,
    graceSeconds,
    depositsPaused,
    withdrawalsPaused,
    successionPaused,
  };
}

/**
 * Merges authoritative on-chain FamilyVault state onto a backend vault record.
 * Never lets an older on-chain lastCheckInAt overwrite a newer one already verified.
 */
export function mergeLiveVaultState<
  T extends {
    status: string;
    lastCheckInAt: number | null;
    deadlineAt: number | null;
    intervalSeconds: number;
    graceSeconds: number;
    depositsPaused: boolean;
    withdrawalsPaused: boolean;
    successionPaused: boolean;
  },
>(vault: T, live: OnChainVaultLiveState | null): T {
  if (!live) return vault;
  if (
    vault.lastCheckInAt !== null &&
    live.lastCheckInAt < vault.lastCheckInAt &&
    live.status !== "executed"
  ) {
    return vault;
  }
  return {
    ...vault,
    status: live.status,
    lastCheckInAt: live.lastCheckInAt,
    deadlineAt: live.deadlineAt,
    intervalSeconds: live.intervalSeconds,
    graceSeconds: live.graceSeconds,
    depositsPaused: live.depositsPaused,
    withdrawalsPaused: live.withdrawalsPaused,
    successionPaused: live.successionPaused,
  };
}

function encodeAddressArg(address: string): string {
  const clean = address.trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(clean)) {
    throw new Error("Invalid Ethereum address argument.");
  }
  return clean.padStart(64, "0");
}

function decodeAddressWord(hex: unknown): string | null {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hex)) return null;
  const addr = ("0x" + hex.slice(26)).toLowerCase();
  return addr === ZERO_ADDRESS ? null : addr;
}

function decodeUintWord(hex: unknown): number | null {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]+$/.test(hex)) return null;
  try {
    const val = BigInt(hex);
    if (val > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(val);
  } catch {
    return null;
  }
}

async function rpcCall(
  method: "eth_chainId" | "eth_call",
  params: unknown[],
  options: ReadOnlyRpcOptions = {},
): Promise<unknown> {
  const rpcUrl = options.rpcUrl ?? BSC_TESTNET_RPC_URL;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const fetchImpl = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const res = await fetchImpl(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`RPC HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: unknown; error?: { message?: string } };
    if (json.error) {
      throw new Error(json.error.message || "RPC error");
    }
    return json.result;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}

/**
 * Bounded read-only lookup against the current M7 VaultFactory on BNB Smart Chain Testnet (Chain ID 97).
 * Never submits transactions, never uses Multicall, and fails closed if Chain ID != 97.
 */
export async function readFactoryVaultForOwner(
  ownerAddress: string,
  options: ReadOnlyRpcOptions = {},
): Promise<OnChainFactorySummary> {
  const chainHex = await rpcCall("eth_chainId", [], options);
  const chainId = decodeUintWord(chainHex);
  if (chainId !== BSC_TESTNET_CHAIN_ID) {
    throw new Error(`Unexpected RPC chain ID: ${String(chainId)}`);
  }

  const vaultCallData = `${CONTRACT_SELECTORS.vaultOf}${encodeAddressArg(ownerAddress)}`;
  const [vaultRaw, countRaw] = await Promise.all([
    rpcCall(
      "eth_call",
      [{ to: CURRENT_VAULT_FACTORY_ADDRESS, data: vaultCallData }, "latest"],
      options,
    ),
    rpcCall(
      "eth_call",
      [{ to: CURRENT_VAULT_FACTORY_ADDRESS, data: CONTRACT_SELECTORS.vaultCount }, "latest"],
      options,
    ),
  ]);

  return {
    chainId,
    factoryAddress: CURRENT_VAULT_FACTORY_ADDRESS,
    vaultAddress: decodeAddressWord(vaultRaw),
    vaultCount: decodeUintWord(countRaw),
  };
}
