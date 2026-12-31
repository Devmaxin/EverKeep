import {
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_RPC_URL,
  CONTRACT_SELECTORS,
  ZERO_ADDRESS,
} from "./constants.ts";
import type { ReadOnlyRpcOptions } from "./readOnlyRpc.ts";

export interface BeneficiaryVaultInspection {
  vaultAddress: string;
  ownerAddress: string;
  tokenAddress: string;
  status: "created" | "active" | "executed";
  beneficiaryCount: number;
  deadline: number;
  beneficiaries: string[];
}

export function isValidVaultAddress(raw: string): boolean {
  const clean = raw.trim().toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(clean) && clean !== ZERO_ADDRESS;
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

function decodeStatusWord(hex: unknown): "created" | "active" | "executed" | null {
  const num = decodeUintWord(hex);
  if (num === 0) return "created";
  if (num === 1) return "active";
  if (num === 2) return "executed";
  return null;
}

export function decodeAddressArray(hex: unknown): string[] | null {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]+$/.test(hex)) return null;
  const clean = hex.slice(2);
  if (clean.length < 128) return null;
  try {
    const offset = Number(BigInt("0x" + clean.slice(0, 64))) * 2;
    if (offset + 64 > clean.length) return null;
    const len = Number(BigInt("0x" + clean.slice(offset, offset + 64)));
    if (!Number.isInteger(len) || len < 0 || len > 32) return null;
    const start = offset + 64;
    if (start + len * 64 > clean.length) return null;

    const addresses: string[] = [];
    for (let i = 0; i < len; i++) {
      const word = clean.slice(start + i * 64, start + (i + 1) * 64);
      addresses.push(("0x" + word.slice(24)).toLowerCase());
    }
    return addresses;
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
  const timeoutMs = options.timeoutMs ?? 6_000;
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
    if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
    const json = (await res.json()) as { result?: unknown; error?: { message?: string } };
    if (json.error) throw new Error(json.error.message || "RPC error");
    return json.result;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}

/**
 * Account-free read-only inspection of a FamilyVault on BNB Smart Chain Testnet (Chain ID 97).
 * Never calls backend APIs and never exposes allocation percentages or balances.
 */
export async function readBeneficiaryVaultInspection(
  vaultAddress: string,
  options: ReadOnlyRpcOptions = {},
): Promise<BeneficiaryVaultInspection> {
  const clean = vaultAddress.trim().toLowerCase();
  if (!isValidVaultAddress(clean)) {
    throw new Error("Enter a valid non-zero FamilyVault address (0x...).");
  }

  const chainHex = await rpcCall("eth_chainId", [], options);
  const chainId = decodeUintWord(chainHex);
  if (chainId !== BSC_TESTNET_CHAIN_ID) {
    throw new Error(`Unexpected RPC chain ID: ${String(chainId)}. BNB Smart Chain Testnet (97) is required.`);
  }

  const [ownerRaw, tokenRaw, statusRaw, countRaw, deadlineRaw, beneficiariesRaw] = await Promise.all([
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.owner }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.token }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.status }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.beneficiaryCount }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.deadline }, "latest"], options),
    rpcCall("eth_call", [{ to: clean, data: CONTRACT_SELECTORS.getBeneficiaries }, "latest"], options),
  ]);

  const ownerAddress = decodeAddressWord(ownerRaw);
  const tokenAddress = decodeAddressWord(tokenRaw);
  const status = decodeStatusWord(statusRaw);
  const beneficiaryCount = decodeUintWord(countRaw);
  const deadline = decodeUintWord(deadlineRaw);
  const beneficiaries = decodeAddressArray(beneficiariesRaw);

  if (
    !ownerAddress ||
    !tokenAddress ||
    !status ||
    beneficiaryCount === null ||
    deadline === null ||
    beneficiaries === null
  ) {
    throw new Error("Could not verify this address as a valid FamilyVault on Chain 97.");
  }

  return {
    vaultAddress: clean,
    ownerAddress,
    tokenAddress,
    status,
    beneficiaryCount,
    deadline,
    beneficiaries,
  };
}

/**
 * Verifies whether a connected wallet matches a confirmed beneficiary slot on the vault.
 * Case-insensitive comparison; exposes zero allocation percentages or other wallets' amounts.
 */
export function verifyBeneficiarySlot(
  inspection: BeneficiaryVaultInspection,
  walletAddress: string | null | undefined,
): { isBeneficiary: boolean; slotIndex: number | null } {
  if (typeof walletAddress !== "string") return { isBeneficiary: false, slotIndex: null };
  const clean = walletAddress.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(clean)) return { isBeneficiary: false, slotIndex: null };

  const idx = inspection.beneficiaries.findIndex((b) => b.toLowerCase() === clean);
  if (idx === -1) return { isBeneficiary: false, slotIndex: null };
  return { isBeneficiary: true, slotIndex: idx };
}
