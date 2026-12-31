import { Hono, type Context } from "hono";
import { aesGcmDecrypt, emailAad, getVersionedKeyHex, maskEmail, normalizeBlob } from "../crypto/envelope";
import { consumeRateLimitBucket } from "../db/rate-limit";
import { EXPECTED_CHAIN_ID, type Env } from "../env";
import {
  buildClearSessionCookie,
  buildSetSessionCookie,
  getSessionCookieName,
  isOriginAllowed,
  parseCookie,
  SESSION_TTL_SECONDS,
} from "./cookies";
import {
  buildSiweMessage,
  constantTimeEqual,
  hmacSha256Hex,
  normalizeIp,
  normalizeWalletAddress,
  randomHex,
  recoverPersonalSignAddress,
  sha256Hex,
} from "./crypto";

const NONCE_TTL_SECONDS = 300; // 5 minutes
const AUTH_RATE_WINDOW_SECONDS = 600; // 10 minutes
const AUTH_IP_LIMIT = 20;
const AUTH_WALLET_LIMIT = 10;

export interface AuthSessionRow {
  session_id: string;
  user_id: string;
  wallet_address: string;
  csrf_token_hash: string;
  expires_at: number;
  email_verified_at: number | null;
  vault_address: string | null;
}

export type AuthAppEnv = {
  Bindings: Env;
  Variables: {
    session: AuthSessionRow;
  };
};

export function errorResponse(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 503,
  code: string,
  message: string,
) {
  return c.json({ error: { code, message, requestId: crypto.randomUUID() } }, status);
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

async function enforceAuthRateLimits(
  c: Context<AuthAppEnv>,
  routeKey: "nonce" | "verify",
  walletAddress: string,
): Promise<Response | null> {
  // Layer 1: approximate edge burst limiter (never authoritative).
  const rawIp = c.req.header("cf-connecting-ip");
  const normalizedIp = normalizeIp(rawIp);

  if (c.env.EDGE_RATE_LIMITER) {
    try {
      const edge = await c.env.EDGE_RATE_LIMITER.limit({ key: `auth:${routeKey}:${normalizedIp}` });
      if (!edge.success) {
        return errorResponse(c, 429, "RATE_LIMITED", "Too many authentication requests. Please retry later.");
      }
    } catch {
      // Edge limiter failure falls through to authoritative D1 limiter (never bypasses).
    }
  }

  // Layer 2: authoritative D1 IP-hash (evaluated FIRST) + wallet-hash buckets.
  const ipKeySecret = c.env.RATE_LIMIT_IP_KEY;
  if (!ipKeySecret || ipKeySecret.trim().length < 16) {
    return errorResponse(
      c,
      503,
      "QUOTA_DEGRADED",
      "Rate-limiting configuration unavailable; authentication temporarily paused.",
    );
  }

  const now = nowSeconds();
  const ipHash = await hmacSha256Hex(ipKeySecret, `ip:${normalizedIp}`);
  const walletHash = await hmacSha256Hex(ipKeySecret, `wallet:${walletAddress}`);

  const ipOutcome = await consumeRateLimitBucket(
    c.env.DB,
    `auth:${routeKey}:ip:${ipHash}`,
    now,
    AUTH_RATE_WINDOW_SECONDS,
    AUTH_IP_LIMIT,
  );
  if (!ipOutcome.allowed) {
    return ipOutcome.reason === "QUOTA_DEGRADED"
      ? errorResponse(c, 503, "QUOTA_DEGRADED", "Service temporarily throttled; please retry later.")
      : errorResponse(c, 429, "RATE_LIMITED", "Too many requests from this network. Please retry later.");
  }

  const walletOutcome = await consumeRateLimitBucket(
    c.env.DB,
    `auth:${routeKey}:wallet:${walletHash}`,
    now,
    AUTH_RATE_WINDOW_SECONDS,
    AUTH_WALLET_LIMIT,
  );
  if (!walletOutcome.allowed) {
    return walletOutcome.reason === "QUOTA_DEGRADED"
      ? errorResponse(c, 503, "QUOTA_DEGRADED", "Service temporarily throttled; please retry later.")
      : errorResponse(c, 429, "RATE_LIMITED", "Too many requests for this wallet. Please retry later.");
  }

  return null;
}

async function loadActiveSession(c: Context<AuthAppEnv>): Promise<AuthSessionRow | null> {
  const cookieName = getSessionCookieName(c.env.ENVIRONMENT, c.req.url);
  const rawToken = parseCookie(c.req.header("cookie"), cookieName);
  if (!rawToken || !/^[0-9a-f]{64}$/.test(rawToken)) {
    return null;
  }

  const tokenHash = await sha256Hex(rawToken);
  const now = nowSeconds();

  const row = await c.env.DB.prepare(
    `SELECT
       s.id AS session_id,
       s.user_id AS user_id,
       u.wallet_address AS wallet_address,
       s.csrf_token_hash AS csrf_token_hash,
       s.expires_at AS expires_at,
       u.email_verified_at AS email_verified_at,
       v.vault_address AS vault_address
     FROM auth_sessions s
     INNER JOIN users u ON u.id = s.user_id
     LEFT JOIN vaults v ON v.owner_user_id = u.id
     WHERE s.token_hash = ?1
       AND s.revoked_at IS NULL
       AND s.expires_at > ?2
     LIMIT 1`,
  )
    .bind(tokenHash, now)
    .first<AuthSessionRow>();

  return row ?? null;
}

export async function requireSessionAndCsrf(c: Context<AuthAppEnv>, requireCsrf: boolean): Promise<Response | null> {
  if (requireCsrf) {
    if (!isOriginAllowed(c.req.header("origin"), c.req.url)) {
      return errorResponse(c, 403, "ORIGIN_REJECTED", "Request origin does not match application origin.");
    }
  }

  let session: AuthSessionRow | null;
  try {
    session = await loadActiveSession(c);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Session verification temporarily unavailable.");
  }

  if (!session) {
    return errorResponse(c, 401, "UNAUTHENTICATED", "Valid session required.");
  }

  if (requireCsrf) {
    const csrfToken = c.req.header("x-csrf-token")?.trim();
    if (!csrfToken || !/^[0-9a-f]{64}$/.test(csrfToken)) {
      return errorResponse(c, 403, "CSRF_INVALID", "Missing or invalid CSRF token.");
    }
    const csrfHash = await sha256Hex(csrfToken);
    if (!constantTimeEqual(csrfHash, session.csrf_token_hash)) {
      return errorResponse(c, 403, "CSRF_INVALID", "CSRF token mismatch.");
    }
  }

  c.set("session", session);
  return null;
}

function validateOptionalChainId(raw: unknown): boolean {
  if (raw === undefined || raw === null) return true;
  return raw === EXPECTED_CHAIN_ID || raw === String(EXPECTED_CHAIN_ID);
}

export const authRoutes = new Hono<AuthAppEnv>();

// ---------------------------------------------------------------------------
// POST /api/v1/auth/nonce
// ---------------------------------------------------------------------------
authRoutes.post("/api/v1/auth/nonce", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid JSON request body.");
  }

  if (!validateOptionalChainId(body.chainId)) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Unsupported chainId: BNB Smart Chain Testnet (97) required.");
  }

  const walletAddress = normalizeWalletAddress(body.walletAddress);
  if (!walletAddress) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Valid non-zero walletAddress required.");
  }

  const limited = await enforceAuthRateLimits(c, "nonce", walletAddress);
  if (limited) return limited;

  const nonce = randomHex(32);
  const now = nowSeconds();
  const expiresAt = now + NONCE_TTL_SECONDS;
  const reqUrl = new URL(c.req.url);
  const domain = reqUrl.host;
  const uri = reqUrl.origin;

  const message = buildSiweMessage({
    domain,
    address: walletAddress,
    uri,
    chainId: EXPECTED_CHAIN_ID,
    nonce,
    issuedAt: new Date(now * 1000).toISOString(),
    expirationTime: new Date(expiresAt * 1000).toISOString(),
  });

  try {
    await c.env.DB.prepare(
      `INSERT INTO auth_nonces (nonce, wallet_address, domain, uri, chain_id, message, expires_at, consumed_at)
       VALUES (?1, ?2, ?3, ?4, 97, ?5, ?6, NULL)`,
    )
      .bind(nonce, walletAddress, domain, uri, message, expiresAt)
      .run();
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to store authentication challenge.");
  }

  c.header("Cache-Control", "no-store");
  return c.json({ nonce, message, chainId: EXPECTED_CHAIN_ID, expiresAt }, 200);
});

// ---------------------------------------------------------------------------
// POST /api/v1/auth/verify
// ---------------------------------------------------------------------------
authRoutes.post("/api/v1/auth/verify", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid JSON request body.");
  }

  if (!validateOptionalChainId(body.chainId)) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Unsupported chainId: BNB Smart Chain Testnet (97) required.");
  }

  const walletAddress = normalizeWalletAddress(body.walletAddress);
  if (!walletAddress) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Valid non-zero walletAddress required.");
  }

  const nonce = typeof body.nonce === "string" ? body.nonce.trim() : "";
  if (!/^[0-9a-f]{64}$/.test(nonce)) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Valid nonce required.");
  }

  const signature = typeof body.signature === "string" ? body.signature.trim() : "";
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Valid 65-byte Ethereum signature required.");
  }

  const limited = await enforceAuthRateLimits(c, "verify", walletAddress);
  if (limited) return limited;

  const now = nowSeconds();
  let nonceRow: { nonce: string; message: string; chain_id: number; expires_at: number; consumed_at: number | null } | null;
  try {
    nonceRow = await c.env.DB.prepare(
      `SELECT nonce, message, chain_id, expires_at, consumed_at
       FROM auth_nonces
       WHERE nonce = ?1 AND wallet_address = ?2
       LIMIT 1`,
    )
      .bind(nonce, walletAddress)
      .first();
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Authentication database temporarily unavailable.");
  }

  if (!nonceRow || nonceRow.chain_id !== EXPECTED_CHAIN_ID || nonceRow.consumed_at !== null || nonceRow.expires_at <= now) {
    return errorResponse(c, 401, "UNAUTHENTICATED", "Invalid, expired, or already used authentication challenge.");
  }

  const recovered = recoverPersonalSignAddress(nonceRow.message, signature);
  if (!recovered || !constantTimeEqual(recovered, walletAddress)) {
    return errorResponse(c, 401, "UNAUTHENTICATED", "Signature verification failed.");
  }

  // Step 1: Atomic single-use nonce consumption BEFORE provisioning user or creating session.
  let consumed: { nonce: string } | null;
  try {
    consumed = await c.env.DB.prepare(
      `UPDATE auth_nonces
       SET consumed_at = ?1
       WHERE nonce = ?2
         AND wallet_address = ?3
         AND chain_id = 97
         AND consumed_at IS NULL
         AND expires_at > ?1
       RETURNING nonce`,
    )
      .bind(now, nonce, walletAddress)
      .first<{ nonce: string }>();
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Authentication database temporarily unavailable.");
  }

  if (!consumed) {
    return errorResponse(c, 401, "UNAUTHENTICATED", "Authentication challenge already consumed or expired.");
  }

  // Step 2: Atomic db.batch() — provision user (if first login), revoke all prior sessions, insert rotated session.
  const candidateUserId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const sessionToken = randomHex(32);
  const csrfToken = randomHex(32);
  const sessionTokenHash = await sha256Hex(sessionToken);
  const csrfTokenHash = await sha256Hex(csrfToken);
  const sessionExpiresAt = now + SESSION_TTL_SECONDS;

  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO users (id, wallet_address, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?3)
         ON CONFLICT(wallet_address) DO NOTHING`,
      ).bind(candidateUserId, walletAddress, now),
      c.env.DB.prepare(
        `UPDATE auth_sessions
         SET revoked_at = ?1
         WHERE user_id = (SELECT id FROM users WHERE wallet_address = ?2)
           AND revoked_at IS NULL`,
      ).bind(now, walletAddress),
      c.env.DB.prepare(
        `INSERT INTO auth_sessions (id, user_id, token_hash, csrf_token_hash, expires_at, revoked_at, created_at)
         SELECT ?1, id, ?2, ?3, ?4, NULL, ?5
         FROM users
         WHERE wallet_address = ?6`,
      ).bind(sessionId, sessionTokenHash, csrfTokenHash, sessionExpiresAt, now, walletAddress),
    ]);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to create session.");
  }

  let userRow: { id: string; wallet_address: string; email_verified_at: number | null } | null;
  try {
    userRow = await c.env.DB.prepare(
      `SELECT id, wallet_address, email_verified_at FROM users WHERE wallet_address = ?1 LIMIT 1`,
    )
      .bind(walletAddress)
      .first();
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to read authenticated user.");
  }

  if (!userRow) {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to read authenticated user.");
  }

  c.header("Set-Cookie", buildSetSessionCookie(c.env.ENVIRONMENT, c.req.url, sessionToken));
  c.header("Cache-Control", "no-store");
  return c.json(
    {
      user: {
        id: userRow.id,
        walletAddress: userRow.wallet_address,
        emailVerified: userRow.email_verified_at !== null,
      },
      csrfToken,
    },
    200,
  );
});

// ---------------------------------------------------------------------------
// GET /api/v1/auth/csrf (rotates CSRF token on every call)
// ---------------------------------------------------------------------------
authRoutes.get("/api/v1/auth/csrf", async (c) => {
  const denied = await requireSessionAndCsrf(c, false);
  if (denied) return denied;

  const session = c.get("session");
  const csrfToken = randomHex(32);
  const csrfTokenHash = await sha256Hex(csrfToken);

  try {
    const updated = await c.env.DB.prepare(
      `UPDATE auth_sessions
       SET csrf_token_hash = ?1
       WHERE id = ?2 AND revoked_at IS NULL AND expires_at > ?3
       RETURNING id`,
    )
      .bind(csrfTokenHash, session.session_id, nowSeconds())
      .first<{ id: string }>();

    if (!updated) {
      return errorResponse(c, 401, "UNAUTHENTICATED", "Session expired or revoked.");
    }
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to rotate CSRF token.");
  }

  c.header("Cache-Control", "no-store");
  return c.json({ csrfToken }, 200);
});

// ---------------------------------------------------------------------------
// POST /api/v1/auth/logout
// ---------------------------------------------------------------------------
authRoutes.post("/api/v1/auth/logout", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  try {
    await c.env.DB.prepare(`UPDATE auth_sessions SET revoked_at = ?1 WHERE id = ?2 AND revoked_at IS NULL`)
      .bind(nowSeconds(), session.session_id)
      .run();
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to revoke session.");
  }

  c.header("Set-Cookie", buildClearSessionCookie(c.env.ENVIRONMENT, c.req.url));
  c.header("Cache-Control", "no-store");
  return c.json({ ok: true }, 200);
});

// ---------------------------------------------------------------------------
// GET /api/v1/me
// ---------------------------------------------------------------------------
authRoutes.get("/api/v1/me", async (c) => {
  const denied = await requireSessionAndCsrf(c, false);
  if (denied) return denied;

  const session = c.get("session");
  let emailMasked: string | null = null;
  try {
    const row = await c.env.DB.prepare(
      `SELECT email_ciphertext, email_iv, email_tag, email_key_version FROM users WHERE id = ?1 LIMIT 1`,
    )
      .bind(session.user_id)
      .first<{
        email_ciphertext: unknown;
        email_iv: unknown;
        email_tag: unknown;
        email_key_version: number;
      }>();
    if (row?.email_ciphertext && row.email_iv && row.email_tag) {
      const keyHex = getVersionedKeyHex(c.env, "EMAIL_ENCRYPTION_KEY_V", row.email_key_version);
      const plain = await aesGcmDecrypt(
        keyHex,
        normalizeBlob(row.email_ciphertext),
        normalizeBlob(row.email_iv),
        normalizeBlob(row.email_tag),
        emailAad("users", session.user_id, row.email_key_version),
      );
      emailMasked = maskEmail(plain);
    }
  } catch {
    emailMasked = null;
  }

  c.header("Cache-Control", "no-store");
  return c.json(
    {
      walletAddress: session.wallet_address,
      emailMasked,
      emailVerified: session.email_verified_at !== null,
      vaultAddress: session.vault_address ?? null,
      sessionExpiresAt: session.expires_at,
    },
    200,
  );
});
