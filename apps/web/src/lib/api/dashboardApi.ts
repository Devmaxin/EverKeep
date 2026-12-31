import { AuthApiError } from "../authApi.ts";

export interface VaultRecord {
  vaultAddress: string;
  factoryAddress: string;
  tokenAddress: string;
  status: "created" | "active" | "executed" | string;
  reserveBps: number;
  intervalSeconds: number;
  graceSeconds: number;
  lastCheckInAt: number | null;
  deadlineAt: number | null;
  onchainNonce: string;
  depositsPaused: boolean;
  withdrawalsPaused: boolean;
  successionPaused: boolean;
  beneficiaryCount: number;
  createdBlock: number;
  lastSyncedBlock: number;
  depositPauseDisclosure?: string;
}

export interface VaultReadiness {
  ownerEmailVerified: boolean;
  beneficiariesCount: number;
  allBeneficiaryEmailsVerified: boolean;
  allBeneficiaryWalletsBound: boolean;
  allBeneficiariesConfirmedOnchain: boolean;
  readyToActivate: boolean;
}

/**
 * Privacy-sanitized beneficiary summary for dashboard display.
 * Intentionally omits any email or masked email field.
 */
export interface DashboardBeneficiary {
  id: string;
  walletAddress: string;
  position: number;
  emailVerified: boolean;
  walletBound: boolean;
  confirmedOnchain: boolean;
  lifecycleStatus: string;
  isActive: boolean;
}

export interface VaultTransactionItem {
  txHash: string;
  kind: string;
  status: string;
  blockNumber: number | null;
  blockHash: string | null;
  confirmations: number;
  createdAt: number;
}

export interface CheckInHistoryItem {
  id: string;
  mode: string;
  status: string;
  txHash: string | null;
  createdAt: number;
}

async function readJson<T>(
  path: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; allow404Null?: boolean } = {},
): Promise<T | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchImpl(path, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: options.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new AuthApiError(0, "NETWORK_ERROR", "Unable to reach Everkeep backend.");
  }

  if (options.allow404Null && res.status === 404) {
    return null;
  }

  if (!res.ok) {
    if (res.status === 401) {
      throw new AuthApiError(401, "UNAUTHENTICATED", "Your session has expired. Please sign in again.");
    }
    if (res.status === 429) {
      throw new AuthApiError(429, "RATE_LIMITED", "Too many requests. Please wait a moment and retry.");
    }
    throw new AuthApiError(res.status, "UNKNOWN_ERROR", "Unable to load dashboard data from backend.");
  }

  return (await res.json()) as T;
}

/**
 * GET /api/v1/vaults/mine (returns null when 404 NOT_FOUND / no vault registered).
 */
export function fetchMyVault(options?: {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<VaultRecord | null> {
  return readJson<VaultRecord>("/api/v1/vaults/mine", { ...options, allow404Null: true });
}

/**
 * GET /api/v1/vaults/mine/readiness
 */
export async function fetchVaultReadiness(options?: {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<VaultReadiness> {
  const data = await readJson<VaultReadiness>("/api/v1/vaults/mine/readiness", options);
  if (!data) throw new AuthApiError(500, "UNKNOWN_ERROR", "Missing readiness response.");
  return data;
}

/**
 * GET /api/v1/vaults/mine/beneficiaries
 * Strips emailMasked before returning to dashboard UI so beneficiary emails are never exposed.
 */
export async function fetchDashboardBeneficiaries(options?: {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<DashboardBeneficiary[]> {
  const data = await readJson<{ items?: Array<Record<string, unknown>> }>(
    "/api/v1/vaults/mine/beneficiaries",
    options,
  );
  const rawItems = Array.isArray(data?.items) ? data.items : [];
  return rawItems.map((item) => ({
    id: String(item.id ?? ""),
    walletAddress: String(item.walletAddress ?? "").toLowerCase(),
    position: typeof item.position === "number" ? item.position : 0,
    emailVerified: item.emailVerified === true,
    walletBound: item.walletBound === true,
    confirmedOnchain: item.confirmedOnchain === true,
    lifecycleStatus: String(item.lifecycleStatus ?? "designated"),
    isActive: item.isActive === true,
  }));
}

/**
 * GET /api/v1/vaults/mine/transactions
 */
export async function fetchVaultTransactions(options?: {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<VaultTransactionItem[]> {
  const data = await readJson<{ items?: VaultTransactionItem[] }>(
    "/api/v1/vaults/mine/transactions",
    options,
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export interface UnifiedActivityItem {
  id: string;
  source: "onchain_event" | "onchain_tx" | "offchain_checkin";
  category: string;
  title: string;
  status: string;
  reorged: boolean;
  txHash: string | null;
  blockNumber: number | null;
  confirmations: number | null;
  timestamp: number;
}

export interface UnifiedActivityResponse {
  items: UnifiedActivityItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

/**
 * GET /api/v1/vaults/mine/activity
 */
export async function fetchUnifiedActivity(options?: {
  limit?: number;
  offset?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<UnifiedActivityResponse> {
  const limit = options?.limit ?? 25;
  const offset = options?.offset ?? 0;
  const data = await readJson<UnifiedActivityResponse>(
    `/api/v1/vaults/mine/activity?limit=${limit}&offset=${offset}`,
    options,
  );
  return (
    data ?? {
      items: [],
      total: 0,
      limit,
      offset,
      hasMore: false,
    }
  );
}

/**
 * GET /api/v1/vaults/mine/check-in/history
 */
export async function fetchCheckInHistory(options?: {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<CheckInHistoryItem[]> {
  const data = await readJson<{ items?: CheckInHistoryItem[] }>(
    "/api/v1/vaults/mine/check-in/history",
    options,
  );
  return Array.isArray(data?.items) ? data.items : [];
}
