const BSC_TESTNET_CHAIN_ID = 97;

export interface NonceResponse {
  nonce: string;
  message: string;
  chainId: number;
  expiresAt: number;
}

export interface VerifyResponse {
  user: {
    id: string;
    walletAddress: string;
    emailVerified: boolean;
  };
  csrfToken: string;
}

export interface CsrfResponse {
  csrfToken: string;
}

export interface CurrentUserResponse {
  walletAddress: string;
  emailMasked: string | null;
  emailVerified: boolean;
  vaultAddress: string | null;
  sessionExpiresAt?: number | null;
}

export type AuthApiErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHENTICATED"
  | "ORIGIN_REJECTED"
  | "CSRF_INVALID"
  | "RATE_LIMITED"
  | "QUOTA_DEGRADED"
  | "NETWORK_ERROR"
  | "UNKNOWN_ERROR";

export class AuthApiError extends Error {
  status: number;
  code: AuthApiErrorCode;
  requestId?: string;

  constructor(status: number, code: AuthApiErrorCode, message: string, requestId?: string) {
    super(message);
    this.name = "AuthApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function mapKnownCode(raw: unknown): AuthApiErrorCode {
  switch (raw) {
    case "VALIDATION_ERROR":
    case "UNAUTHENTICATED":
    case "ORIGIN_REJECTED":
    case "CSRF_INVALID":
    case "RATE_LIMITED":
    case "QUOTA_DEGRADED":
      return raw;
    default:
      return "UNKNOWN_ERROR";
  }
}

function friendlyMessageFor(status: number, code: AuthApiErrorCode, serverMessage?: string): string {
  if (code === "RATE_LIMITED" || status === 429) {
    return "Too many authentication attempts. Please wait a few minutes and try again.";
  }
  if (code === "CSRF_INVALID") {
    return "Security token expired or invalid. Please retry the action.";
  }
  if (code === "ORIGIN_REJECTED") {
    return "Request origin was rejected by the backend. Open Everkeep from its primary URL.";
  }
  if (code === "QUOTA_DEGRADED" || status === 503) {
    return "The authentication service is temporarily unavailable. Please try again shortly.";
  }
  if (code === "UNAUTHENTICATED" || status === 401) {
    return serverMessage || "Your session or authentication challenge has expired. Please sign in again.";
  }
  if (code === "NETWORK_ERROR") {
    return "Unable to reach the Everkeep authentication service. Please check your connection and retry.";
  }
  return serverMessage || "Authentication request failed. Please try again.";
}

async function parseError(res: Response): Promise<AuthApiError> {
  let code: AuthApiErrorCode = "UNKNOWN_ERROR";
  let serverMessage: string | undefined;
  let requestId: string | undefined;

  try {
    const data = (await res.json()) as { error?: { code?: unknown; message?: unknown; requestId?: unknown } };
    if (data?.error) {
      code = mapKnownCode(data.error.code);
      if (typeof data.error.message === "string") serverMessage = data.error.message;
      if (typeof data.error.requestId === "string") requestId = data.error.requestId;
    }
  } catch {
    // Non-JSON error body (e.g. proxy offline)
  }

  if (code === "UNKNOWN_ERROR") {
    if (res.status === 401) code = "UNAUTHENTICATED";
    else if (res.status === 429) code = "RATE_LIMITED";
    else if (res.status === 503) code = "QUOTA_DEGRADED";
  }

  return new AuthApiError(res.status, code, friendlyMessageFor(res.status, code, serverMessage), requestId);
}

async function apiFetch<T>(
  path: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(path, {
      ...init,
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new AuthApiError(0, "NETWORK_ERROR", friendlyMessageFor(0, "NETWORK_ERROR"));
  }

  if (!res.ok) {
    throw await parseError(res);
  }

  try {
    return (await res.json()) as T;
  } catch {
    throw new AuthApiError(res.status, "UNKNOWN_ERROR", "Received an unreadable response from the server.");
  }
}

/**
 * POST /api/v1/auth/nonce
 * Requests a single-use SIWE challenge message bound to wallet and Chain ID 97.
 */
export function requestAuthNonce(
  walletAddress: string,
  fetchImpl: typeof fetch = fetch,
): Promise<NonceResponse> {
  return apiFetch<NonceResponse>(
    "/api/v1/auth/nonce",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        walletAddress,
        chainId: BSC_TESTNET_CHAIN_ID,
      }),
    },
    fetchImpl,
  );
}

/**
 * POST /api/v1/auth/verify
 * Submits the exact EIP-191 personal_sign signature for server verification and HttpOnly session cookie issuance.
 */
export function verifyAuthSignature(
  params: { walletAddress: string; nonce: string; signature: string },
  fetchImpl: typeof fetch = fetch,
): Promise<VerifyResponse> {
  return apiFetch<VerifyResponse>(
    "/api/v1/auth/verify",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        walletAddress: params.walletAddress,
        nonce: params.nonce,
        signature: params.signature,
        chainId: BSC_TESTNET_CHAIN_ID,
      }),
    },
    fetchImpl,
  );
}

/**
 * GET /api/v1/auth/csrf
 * Rotates and returns a fresh CSRF token tied to the active HttpOnly session cookie.
 */
export function rotateCsrfToken(fetchImpl: typeof fetch = fetch): Promise<CsrfResponse> {
  return apiFetch<CsrfResponse>("/api/v1/auth/csrf", { method: "GET" }, fetchImpl);
}

/**
 * POST /api/v1/auth/logout
 * Revokes the backend session using same-origin X-CSRF-Token verification and clears the HttpOnly cookie.
 */
export function logoutSession(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(
    "/api/v1/auth/logout",
    {
      method: "POST",
      headers: {
        "X-CSRF-Token": csrfToken,
      },
    },
    fetchImpl,
  );
}

/**
 * GET /api/v1/me
 * Verifies the active HttpOnly session cookie and returns the authenticated identity.
 */
export function fetchCurrentUser(fetchImpl: typeof fetch = fetch): Promise<CurrentUserResponse> {
  return apiFetch<CurrentUserResponse>("/api/v1/me", { method: "GET" }, fetchImpl);
}

/**
 * Allows only internal /app/* destinations after login to prevent open redirects.
 */
export function sanitizeRedirectPath(raw: string | null | undefined, fallback = "/app/dashboard"): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/app/") || trimmed.startsWith("/app/connect")) return fallback;
  if (trimmed.includes("//") || trimmed.includes("\\")) return fallback;
  return trimmed;
}
