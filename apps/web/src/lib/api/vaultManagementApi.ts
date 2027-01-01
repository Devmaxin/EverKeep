import { AuthApiError, rotateCsrfToken } from "../authApi.ts";

export interface ManagedBeneficiaryItem {
  id: string;
  walletAddress: string;
  position: number;
  emailMasked: string | null;
  emailVerified: boolean;
  walletBound: boolean;
  confirmedOnchain: boolean;
  lifecycleStatus: string;
  isActive: boolean;
  hasName?: boolean;
  fullName?: string | null;
  nameUnavailable?: boolean;
  hasMessage?: boolean;
  messageUpdatedAt?: number | null;
  vaultStatus?: string;
}

export interface BeneficiaryProfileResponse {
  id: string;
  hasName: boolean;
  fullName: string | null;
  nameUnavailable: boolean;
  hasMessage: boolean;
  message: string | null;
  messageUnavailable: boolean;
  messageUpdatedAt: number | null;
  vaultStatus: string;
  editingLocked: boolean;
}

async function parseApiError(res: Response): Promise<AuthApiError> {
  let code: AuthApiError["code"] = "UNKNOWN_ERROR";
  let message = "Request failed. Please try again.";
  try {
    const json = (await res.json()) as { error?: { code?: string; message?: string } };
    if (typeof json?.error?.message === "string") message = json.error.message;
    if (res.status === 401) code = "UNAUTHENTICATED";
    else if (res.status === 403 && json?.error?.code === "CSRF_INVALID") code = "CSRF_INVALID";
    else if (res.status === 429) code = "RATE_LIMITED";
    else if (res.status === 400 || res.status === 409) code = "VALIDATION_ERROR";
    else if (res.status === 503) code = "QUOTA_DEGRADED";
  } catch {
    if (res.status === 401) code = "UNAUTHENTICATED";
  }
  return new AuthApiError(res.status, code, message);
}

async function csrfMutate<T>(
  path: string,
  method: "POST" | "PUT" | "DELETE",
  body?: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const { csrfToken } = await rotateCsrfToken(fetchImpl);
  let res: Response;
  try {
    res = await fetchImpl(path, {
      method,
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "X-CSRF-Token": csrfToken,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new AuthApiError(0, "NETWORK_ERROR", "Unable to reach Everkeep backend.");
  }

  if (!res.ok) {
    throw await parseApiError(res);
  }
  return (await res.json()) as T;
}

/**
 * GET /api/v1/vaults/mine/beneficiaries (owner-authenticated)
 */
export async function listManagedBeneficiaries(
  fetchImpl: typeof fetch = fetch,
): Promise<ManagedBeneficiaryItem[]> {
  let res: Response;
  try {
    res = await fetchImpl("/api/v1/vaults/mine/beneficiaries", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new AuthApiError(0, "NETWORK_ERROR", "Unable to reach Everkeep backend.");
  }
  if (!res.ok) throw await parseApiError(res);
  const data = (await res.json()) as { items?: ManagedBeneficiaryItem[] };
  return Array.isArray(data.items) ? data.items : [];
}

/**
 * POST /api/v1/vaults/mine/beneficiaries
 * Supports optional Phase 4B fullName (1..80 chars) and personalMessage (0..2,000 chars).
 */
export function createBeneficiary(
  params: {
    walletAddress: string;
    email: string;
    position: number;
    fullName?: string;
    personalMessage?: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<ManagedBeneficiaryItem> {
  const payload: Record<string, unknown> = {
    walletAddress: params.walletAddress.trim().toLowerCase(),
    email: params.email.trim().toLowerCase(),
    position: params.position,
  };
  if (params.fullName !== undefined && params.fullName.trim().length > 0) {
    payload.fullName = params.fullName.trim();
  }
  if (params.personalMessage !== undefined && params.personalMessage.trim().length > 0) {
    payload.personalMessage = params.personalMessage;
  }
  return csrfMutate<ManagedBeneficiaryItem>(
    "/api/v1/vaults/mine/beneficiaries",
    "POST",
    payload,
    fetchImpl,
  );
}

/**
 * GET /api/v1/vaults/mine/beneficiaries/:id/profile
 * Owner-authenticated read of decrypted full name and personal message.
 */
export async function fetchBeneficiaryProfile(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BeneficiaryProfileResponse> {
  let res: Response;
  try {
    res = await fetchImpl(`/api/v1/vaults/mine/beneficiaries/${encodeURIComponent(id)}/profile`, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new AuthApiError(0, "NETWORK_ERROR", "Unable to reach Everkeep backend.");
  }
  if (!res.ok) throw await parseApiError(res);
  return (await res.json()) as BeneficiaryProfileResponse;
}

/**
 * PUT /api/v1/vaults/mine/beneficiaries/:id/name
 */
export function updateBeneficiaryName(
  id: string,
  name: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; hasName: boolean; fullName: string }> {
  return csrfMutate(
    `/api/v1/vaults/mine/beneficiaries/${encodeURIComponent(id)}/name`,
    "PUT",
    { name: name.trim() },
    fetchImpl,
  );
}

/**
 * PUT /api/v1/vaults/mine/beneficiaries/:id/message
 */
export function saveBeneficiaryMessage(
  id: string,
  message: string,
  opts?: { confirmOverwrite?: boolean },
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; hasMessage: boolean; messageUpdatedAt: number | null }> {
  const payload: Record<string, unknown> = { message };
  if (opts?.confirmOverwrite === true) {
    payload.confirmOverwrite = true;
  }
  return csrfMutate(
    `/api/v1/vaults/mine/beneficiaries/${encodeURIComponent(id)}/message`,
    "PUT",
    payload,
    fetchImpl,
  );
}

/**
 * DELETE /api/v1/vaults/mine/beneficiaries/:id/message
 */
export function deleteBeneficiaryMessage(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; id: string; hasMessage: boolean }> {
  return csrfMutate(
    `/api/v1/vaults/mine/beneficiaries/${encodeURIComponent(id)}/message`,
    "DELETE",
    undefined,
    fetchImpl,
  );
}

/**
 * PUT /api/v1/vaults/mine/beneficiaries/:id
 * Exact M3 schema: updates encrypted email only ({ email }).
 */
export function updateBeneficiaryEmail(
  id: string,
  email: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; emailMasked: string; lifecycleStatus: string }> {
  return csrfMutate(
    `/api/v1/vaults/mine/beneficiaries/${encodeURIComponent(id)}`,
    "PUT",
    { email: email.trim().toLowerCase() },
    fetchImpl,
  );
}

/**
 * DELETE /api/v1/vaults/mine/beneficiaries/:id
 */
export function removeBeneficiary(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean }> {
  return csrfMutate(`/api/v1/vaults/mine/beneficiaries/${encodeURIComponent(id)}`, "DELETE", undefined, fetchImpl);
}

/**
 * POST /api/v1/vaults/register
 */
export function registerDeployedVault(
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; vaultAddress: string; chainId: number }> {
  return csrfMutate("/api/v1/vaults/register", "POST", {}, fetchImpl);
}

/**
 * POST /api/v1/vaults/mine/sync
 */
export function syncVaultState(
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; blockNumber: number; status: string; beneficiaryCount: number }> {
  return csrfMutate("/api/v1/vaults/mine/sync", "POST", {}, fetchImpl);
}

/**
 * POST /api/v1/vaults/mine/transactions/track
 */
export function trackVaultTransaction(
  txHash: string,
  kind: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ txHash: string; kind: string; status: string; confirmations: number }> {
  return csrfMutate("/api/v1/vaults/mine/transactions/track", "POST", { txHash, kind }, fetchImpl);
}

/**
 * POST /api/v1/vaults/mine/check-in/relay
 * Exact M5 schema: { expiry, nonce, signature }
 */
export function submitRelayedCheckIn(
  params: { expiry: number; nonce: string; signature: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ checkInId: string; status: string }> {
  return csrfMutate(
    "/api/v1/vaults/mine/check-in/relay",
    "POST",
    {
      expiry: params.expiry,
      nonce: params.nonce,
      signature: params.signature,
    },
    fetchImpl,
  );
}

export interface WalletBindingChallenge {
  challengeId: string;
  message: string;
  chainId: number;
  expiresAt: number;
}

/**
 * POST /api/v1/beneficiaries/:id/wallet-challenge (owner-session + CSRF initiated)
 */
export function createBeneficiaryWalletChallenge(
  beneficiaryId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<WalletBindingChallenge> {
  return csrfMutate<WalletBindingChallenge>(
    `/api/v1/beneficiaries/${encodeURIComponent(beneficiaryId)}/wallet-challenge`,
    "POST",
    {},
    fetchImpl,
  );
}

/**
 * POST /api/v1/beneficiaries/:id/wallet-challenge/verify
 * Submits the beneficiary wallet's personal_sign signature for the exact SIWE challenge message.
 */
export async function verifyBeneficiaryWalletChallenge(
  beneficiaryId: string,
  params: { challengeId: string; signature: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; beneficiaryId: string; lifecycleStatus: string }> {
  let res: Response;
  try {
    res = await fetchImpl(
      `/api/v1/beneficiaries/${encodeURIComponent(beneficiaryId)}/wallet-challenge/verify`,
      {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          challengeId: params.challengeId,
          signature: params.signature,
        }),
      },
    );
  } catch {
    throw new AuthApiError(0, "NETWORK_ERROR", "Unable to reach Everkeep backend.");
  }
  if (!res.ok) {
    throw await parseApiError(res);
  }
  return (await res.json()) as { ok: boolean; beneficiaryId: string; lifecycleStatus: string };
}

export interface VaultReadinessResponse {
  ownerEmailVerified: boolean;
  beneficiariesCount: number;
  allBeneficiaryEmailsVerified: boolean;
  allBeneficiaryWalletsBound: boolean;
  allBeneficiariesConfirmedOnchain: boolean;
  readyToActivate: boolean;
}

/**
 * GET /api/v1/vaults/mine/readiness (owner-authenticated)
 */
export async function fetchVaultReadiness(
  fetchImpl: typeof fetch = fetch,
): Promise<VaultReadinessResponse> {
  let res: Response;
  try {
    res = await fetchImpl("/api/v1/vaults/mine/readiness", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new AuthApiError(0, "NETWORK_ERROR", "Unable to reach Everkeep backend.");
  }
  if (!res.ok) throw await parseApiError(res);
  return (await res.json()) as VaultReadinessResponse;
}
