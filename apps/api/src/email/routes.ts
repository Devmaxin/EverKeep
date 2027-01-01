import { Hono, type Context } from "hono";
import {
  buildSiweMessage,
  constantTimeEqual,
  hmacSha256Hex,
  normalizeIp,
  normalizeWalletAddress,
  randomHex,
  recoverPersonalSignAddress,
  sha256Hex,
} from "../auth/crypto";
import { requireVaultNotExecutedOnchain } from "../beneficiaries/profileRoutes";
import { errorResponse, requireSessionAndCsrf, type AuthAppEnv } from "../auth/routes";
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  computeEmailHmac,
  emailAad,
  getCurrentKeyVersion,
  getVersionedKeyHex,
  maskEmail,
  normalizeBlob,
  normalizeEmail,
  verifTokenAad,
} from "../crypto/envelope";
import {
  decryptBeneficiaryName,
  encryptBeneficiaryMessage,
  encryptBeneficiaryName,
  MAX_BENEFICIARY_NAME_LENGTH,
  MAX_PERSONAL_MESSAGE_LENGTH,
  normalizeBeneficiaryName,
  normalizePersonalMessage,
  ProfileConfigError,
} from "../crypto/messageEnvelope";
import { consumeRateLimitBucket } from "../db/rate-limit";
import { EXPECTED_CHAIN_ID } from "../env";
import { verifySvixWebhook } from "../notifications/resend";

const EMAIL_VERIF_TTL_SECONDS = 86_400; // 24 hours
const CHALLENGE_AUTH_TTL_SECONDS = 1_800; // 30 minutes
const WALLET_CHALLENGE_TTL_SECONDS = 600; // 10 minutes
const MAX_BENEFICIARIES = 5;

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

async function checkStrictBucket(
  c: Context<AuthAppEnv>,
  bucketKey: string,
  windowSec: number,
  limit: number,
): Promise<Response | null> {
  const outcome = await consumeRateLimitBucket(c.env.DB, bucketKey, nowSeconds(), windowSec, limit);
  if (!outcome.allowed) {
    return outcome.reason === "QUOTA_DEGRADED"
      ? errorResponse(c, 503, "QUOTA_DEGRADED", "Service temporarily throttled; please retry later.")
      : errorResponse(c, 429, "RATE_LIMITED", "Rate limit exceeded. Please retry later.");
  }
  return null;
}

async function safeMaskStoredEmail(
  env: AuthAppEnv["Bindings"],
  table: "users" | "beneficiaries",
  id: string,
  ciphertext: unknown,
  iv: unknown,
  tag: unknown,
  keyVersion: number,
): Promise<string | null> {
  if (!ciphertext || !iv || !tag) return null;
  try {
    const keyHex = getVersionedKeyHex(env, "EMAIL_ENCRYPTION_KEY_V", keyVersion);
    const plain = await aesGcmDecrypt(
      keyHex,
      normalizeBlob(ciphertext),
      normalizeBlob(iv),
      normalizeBlob(tag),
      emailAad(table, id, keyVersion),
    );
    return maskEmail(plain);
  } catch {
    return null;
  }
}

async function queueEmailJob(
  db: D1Database,
  jobType: "email_dispatch",
  dedupeKey: string,
  payload: Record<string, string>,
  nowSec: number,
): Promise<string> {
  const jobId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO background_jobs (
         id, job_type, dedupe_key, payload_json, status,
         attempts, max_attempts, next_dispatch_at, next_run_at,
         created_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, 'pending', 0, 5, ?5, ?5, ?5, ?5)`,
    )
    .bind(jobId, jobType, dedupeKey, JSON.stringify(payload), nowSec)
    .run();
  return jobId;
}

/**
 * Rotation-aware per-vault duplicate-email guard for active beneficiaries.
 * Never queries other vaults or wallets. Checks EVERY distinct `hmac_key_version`
 * currently present among this vault's active beneficiaries (<= 5 rows).
 * NOTE: Without a schema migration adding a partial unique index, concurrent POST/PUT
 * requests for different beneficiary slots in the same vault cannot be serialized by SQLite alone.
 */
async function hasDuplicateActiveBeneficiaryEmail(
  db: D1Database,
  env: AuthAppEnv["Bindings"],
  vaultId: string,
  normalizedEmail: string,
  excludeBeneficiaryId?: string,
): Promise<boolean> {
  const rows = await db
    .prepare(
      `SELECT id, email_hmac, hmac_key_version
       FROM beneficiaries
       WHERE vault_id = ?1 AND is_active = 1`,
    )
    .bind(vaultId)
    .all<{ id: string; email_hmac: string; hmac_key_version: number }>();

  const candidates = excludeBeneficiaryId
    ? rows.results.filter((r) => r.id !== excludeBeneficiaryId)
    : rows.results;
  if (candidates.length === 0) return false;

  const versions = [...new Set(candidates.map((r) => r.hmac_key_version))];
  const hmacByVersion = new Map<number, string>();
  for (const ver of versions) {
    hmacByVersion.set(ver, await computeEmailHmac(env, normalizedEmail, ver));
  }

  for (const row of candidates) {
    const expected = hmacByVersion.get(row.hmac_key_version);
    if (expected && constantTimeEqual(row.email_hmac, expected)) {
      return true;
    }
  }
  return false;
}

export const emailRoutes = new Hono<AuthAppEnv>();

// ---------------------------------------------------------------------------
// PUT /api/v1/me/email
// ---------------------------------------------------------------------------
emailRoutes.put("/api/v1/me/email", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid JSON request body.");
  }

  const normalized = normalizeEmail(body.email);
  if (!normalized) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Valid email address required.");
  }

  const session = c.get("session");
  const now = nowSeconds();

  let emailKeyVer: number;
  let verifKeyVer: number;
  let hmacKeyVer: number;
  let emailKeyHex: string;
  let verifKeyHex: string;
  try {
    emailKeyVer = getCurrentKeyVersion(c.env, "CURRENT_EMAIL_KEY_VERSION");
    verifKeyVer = getCurrentKeyVersion(c.env, "CURRENT_VERIF_TOKEN_ENC_KEY_VERSION");
    hmacKeyVer = getCurrentKeyVersion(c.env, "CURRENT_HMAC_KEY_VERSION");
    emailKeyHex = getVersionedKeyHex(c.env, "EMAIL_ENCRYPTION_KEY_V", emailKeyVer);
    verifKeyHex = getVersionedKeyHex(c.env, "VERIF_TOKEN_ENC_KEY_V", verifKeyVer);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Encryption configuration unavailable.");
  }

  const emailEnv = await aesGcmEncrypt(emailKeyHex, normalized, emailAad("users", session.user_id, emailKeyVer));
  const emailHmac = await computeEmailHmac(c.env, normalized, hmacKeyVer);

  const verifId = crypto.randomUUID();
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const deliveryEnv = await aesGcmEncrypt(
    verifKeyHex,
    rawToken,
    verifTokenAad("owner_email_verifications", verifId, session.user_id, verifKeyVer),
  );
  const jobId = crypto.randomUUID();

  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE users
         SET email_ciphertext = ?1, email_iv = ?2, email_tag = ?3,
             email_hmac = ?4, email_key_version = ?5, hmac_key_version = ?6,
             email_verified_at = NULL, updated_at = ?7
         WHERE id = ?8`,
      ).bind(emailEnv.ciphertext, emailEnv.iv, emailEnv.tag, emailHmac, emailKeyVer, hmacKeyVer, now, session.user_id),
      c.env.DB.prepare(
        `UPDATE owner_email_verifications
         SET invalidated_at = COALESCE(invalidated_at, ?1),
             delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL,
             delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
         WHERE user_id = ?2 AND consumed_at IS NULL AND invalidated_at IS NULL`,
      ).bind(now, session.user_id),
      c.env.DB.prepare(
        `INSERT INTO owner_email_verifications (
           id, user_id, email_hmac, hmac_key_version, token_hash,
           delivery_token_ciphertext, delivery_token_iv, delivery_token_tag,
           delivery_token_enc_key_version, delivery_token_wiped_at,
           expires_at, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10, ?11)`,
      ).bind(
        verifId,
        session.user_id,
        emailHmac,
        hmacKeyVer,
        tokenHash,
        deliveryEnv.ciphertext,
        deliveryEnv.iv,
        deliveryEnv.tag,
        verifKeyVer,
        now + EMAIL_VERIF_TTL_SECONDS,
        now,
      ),
      c.env.DB.prepare(
        `INSERT INTO background_jobs (
           id, job_type, dedupe_key, payload_json, status,
           attempts, max_attempts, next_dispatch_at, next_run_at,
           created_at, updated_at
         ) VALUES (?1, 'email_dispatch', ?2, ?3, 'pending', 0, 5, ?4, ?4, ?4, ?4)`,
      ).bind(
        jobId,
        `owner_email_verif:${verifId}`,
        JSON.stringify({ table: "owner_email_verifications", verificationId: verifId }),
        now,
      ),
    ]);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to save encrypted email.");
  }

  // Enqueue strict { jobId } only (never tokens or emails).
  try {
    await c.env.JOBS_QUEUE.send({ jobId });
  } catch {
    // Durable D1 background_jobs row remains recoverable by Cron dispatcher.
  }

  c.header("Cache-Control", "no-store");
  return c.json({ emailMasked: maskEmail(normalized), emailVerified: false, verificationQueued: true }, 200);
});

// ---------------------------------------------------------------------------
// POST /api/v1/email-verifications/confirm (owner OR beneficiary token)
// ---------------------------------------------------------------------------
emailRoutes.post("/api/v1/email-verifications/confirm", async (c) => {
  const ipSecret = c.env.RATE_LIMIT_IP_KEY;
  if (!ipSecret || ipSecret.trim().length < 16) {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Rate-limiting configuration unavailable.");
  }
  const ipHash = await hmacSha256Hex(ipSecret, `ip:${normalizeIp(c.req.header("cf-connecting-ip"))}`);
  const limited = await checkStrictBucket(c, `email_verif:confirm:ip:${ipHash}`, 600, 15);
  if (limited) return limited;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid JSON request body.");
  }

  const rawToken = typeof body.token === "string" ? body.token.trim() : "";
  if (!/^[0-9a-f]{64}$/.test(rawToken)) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Valid verification token required.");
  }

  const tokenHash = await sha256Hex(rawToken);
  const consumptionToken = randomHex(16);
  const now = nowSeconds();

  // Attempt owner verification first in one atomic db.batch().
  try {
    const ownerRes = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE owner_email_verifications
         SET consumed_at = ?1,
             consumption_token = ?2,
             delivery_token_ciphertext = NULL,
             delivery_token_iv = NULL,
             delivery_token_tag = NULL,
             delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
         WHERE token_hash = ?3
           AND consumed_at IS NULL
           AND invalidated_at IS NULL
           AND expires_at > ?1
           AND EXISTS (
             SELECT 1 FROM users u
             WHERE u.id = owner_email_verifications.user_id
               AND u.email_hmac = owner_email_verifications.email_hmac
               AND u.hmac_key_version = owner_email_verifications.hmac_key_version
           )`,
      ).bind(now, consumptionToken, tokenHash),
      c.env.DB.prepare(
        `UPDATE users
         SET email_verified_at = COALESCE(email_verified_at, ?1), updated_at = ?1
         WHERE EXISTS (
           SELECT 1 FROM owner_email_verifications v
           WHERE v.user_id = users.id
             AND v.token_hash = ?2
             AND v.consumption_token = ?3
             AND v.email_hmac = users.email_hmac
             AND v.hmac_key_version = users.hmac_key_version
         )`,
      ).bind(now, tokenHash, consumptionToken),
    ]);

    if ((ownerRes[0]?.meta?.changes ?? 0) === 1 && (ownerRes[1]?.meta?.changes ?? 0) === 1) {
      c.header("Cache-Control", "no-store");
      return c.json({ ok: true, kind: "owner" }, 200);
    }

    // Attempt beneficiary verification in one atomic db.batch().
    const beneConsumption = randomHex(16);
    const challengeAuthToken = randomHex(32);
    const challengeAuthHash = await sha256Hex(challengeAuthToken);
    const challengeAuthExpires = now + CHALLENGE_AUTH_TTL_SECONDS;

    const beneRes = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE beneficiary_email_verifications
         SET consumed_at = ?1,
             consumption_token = ?2,
             challenge_auth_token_hash = ?3,
             challenge_auth_expires_at = ?4,
             delivery_token_ciphertext = NULL,
             delivery_token_iv = NULL,
             delivery_token_tag = NULL,
             delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
         WHERE token_hash = ?5
           AND consumed_at IS NULL
           AND invalidated_at IS NULL
           AND expires_at > ?1
           AND EXISTS (
             SELECT 1 FROM beneficiaries b
             WHERE b.id = beneficiary_email_verifications.beneficiary_id
               AND b.vault_id = beneficiary_email_verifications.vault_id
               AND b.is_active = 1
               AND b.email_hmac = beneficiary_email_verifications.email_hmac
               AND b.hmac_key_version = beneficiary_email_verifications.hmac_key_version
           )`,
      ).bind(now, beneConsumption, challengeAuthHash, challengeAuthExpires, tokenHash),
      c.env.DB.prepare(
        `UPDATE beneficiaries
         SET email_verified_at = COALESCE(email_verified_at, ?1),
             lifecycle_status = CASE WHEN lifecycle_status IN ('designated','email_pending') THEN 'email_verified' ELSE lifecycle_status END,
             updated_at = ?1
         WHERE is_active = 1
           AND EXISTS (
             SELECT 1 FROM beneficiary_email_verifications v
             WHERE v.beneficiary_id = beneficiaries.id
               AND v.vault_id = beneficiaries.vault_id
               AND v.token_hash = ?2
               AND v.consumption_token = ?3
               AND v.email_hmac = beneficiaries.email_hmac
               AND v.hmac_key_version = beneficiaries.hmac_key_version
           )`,
      ).bind(now, tokenHash, beneConsumption),
    ]);

    if ((beneRes[0]?.meta?.changes ?? 0) === 1 && (beneRes[1]?.meta?.changes ?? 0) === 1) {
      const row = await c.env.DB.prepare(
        `SELECT beneficiary_id, vault_id FROM beneficiary_email_verifications WHERE token_hash = ?1 LIMIT 1`,
      )
        .bind(tokenHash)
        .first<{ beneficiary_id: string; vault_id: string }>();

      c.header("Cache-Control", "no-store");
      return c.json(
        {
          ok: true,
          kind: "beneficiary",
          beneficiaryId: row?.beneficiary_id,
          vaultId: row?.vault_id,
          challengeAuthToken,
          challengeAuthExpiresAt: challengeAuthExpires,
        },
        200,
      );
    }

    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid, expired, or already used verification token.");
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to verify email token.");
  }
});

// ---------------------------------------------------------------------------
// POST /api/v1/email-verifications/resend (owner email resend)
// ---------------------------------------------------------------------------
emailRoutes.post("/api/v1/email-verifications/resend", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const subjectLimited = await checkStrictBucket(c, `email_verif:resend:user:${session.user_id}`, 3600, 3);
  if (subjectLimited) return subjectLimited;

  if (session.vault_address) {
    const vaultLimited = await checkStrictBucket(c, `email_verif:resend:vault:${session.vault_address}`, 86_400, 5);
    if (vaultLimited) return vaultLimited;
  }

  const user = await c.env.DB.prepare(
    `SELECT id, email_ciphertext, email_iv, email_tag, email_hmac, email_key_version, hmac_key_version
     FROM users WHERE id = ?1 LIMIT 1`,
  )
    .bind(session.user_id)
    .first<{
      id: string;
      email_ciphertext: unknown;
      email_iv: unknown;
      email_tag: unknown;
      email_hmac: string | null;
      email_key_version: number;
      hmac_key_version: number;
    }>();

  if (!user || !user.email_ciphertext || !user.email_hmac) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "No registered email address to verify.");
  }

  const now = nowSeconds();
  let verifKeyVer: number;
  let hmacKeyVer: number;
  let verifKeyHex: string;
  try {
    verifKeyVer = getCurrentKeyVersion(c.env, "CURRENT_VERIF_TOKEN_ENC_KEY_VERSION");
    hmacKeyVer = getCurrentKeyVersion(c.env, "CURRENT_HMAC_KEY_VERSION");
    verifKeyHex = getVersionedKeyHex(c.env, "VERIF_TOKEN_ENC_KEY_V", verifKeyVer);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Encryption configuration unavailable.");
  }

  let effectiveHmac = user.email_hmac;
  const stmts: D1PreparedStatement[] = [];

  // Opportunistically upgrade parent HMAC snapshot if behind CURRENT_HMAC_KEY_VERSION.
  if (user.hmac_key_version < hmacKeyVer) {
    try {
      const origCt = normalizeBlob(user.email_ciphertext);
      const origIv = normalizeBlob(user.email_iv);
      const origTag = normalizeBlob(user.email_tag);
      const emailKeyHex = getVersionedKeyHex(c.env, "EMAIL_ENCRYPTION_KEY_V", user.email_key_version);
      const plain = await aesGcmDecrypt(emailKeyHex, origCt, origIv, origTag, emailAad("users", user.id, user.email_key_version));
      effectiveHmac = await computeEmailHmac(c.env, plain, hmacKeyVer);
      stmts.push(
        c.env.DB.prepare(
          `UPDATE users SET email_hmac = ?1, hmac_key_version = ?2, updated_at = ?3
           WHERE id = ?4 AND email_hmac = ?5 AND email_ciphertext = ?6 AND email_iv = ?7 AND email_tag = ?8
             AND email_key_version = ?9 AND hmac_key_version = ?10`,
        ).bind(
          effectiveHmac,
          hmacKeyVer,
          now,
          user.id,
          user.email_hmac,
          origCt,
          origIv,
          origTag,
          user.email_key_version,
          user.hmac_key_version,
        ),
      );
    } catch {
      return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to upgrade email digest version.");
    }
  }

  const verifId = crypto.randomUUID();
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const deliveryEnv = await aesGcmEncrypt(
    verifKeyHex,
    rawToken,
    verifTokenAad("owner_email_verifications", verifId, user.id, verifKeyVer),
  );
  const jobId = crypto.randomUUID();

  stmts.push(
    c.env.DB.prepare(
      `UPDATE owner_email_verifications
       SET invalidated_at = COALESCE(invalidated_at, ?1),
           delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL,
           delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
       WHERE user_id = ?2 AND consumed_at IS NULL AND invalidated_at IS NULL`,
    ).bind(now, user.id),
    c.env.DB.prepare(
      `INSERT INTO owner_email_verifications (
         id, user_id, email_hmac, hmac_key_version, token_hash,
         delivery_token_ciphertext, delivery_token_iv, delivery_token_tag,
         delivery_token_enc_key_version, delivery_token_wiped_at,
         expires_at, created_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10, ?11)`,
    ).bind(
      verifId,
      user.id,
      effectiveHmac,
      hmacKeyVer,
      tokenHash,
      deliveryEnv.ciphertext,
      deliveryEnv.iv,
      deliveryEnv.tag,
      verifKeyVer,
      now + EMAIL_VERIF_TTL_SECONDS,
      now,
    ),
    c.env.DB.prepare(
      `INSERT INTO background_jobs (
         id, job_type, dedupe_key, payload_json, status,
         attempts, max_attempts, next_dispatch_at, next_run_at,
         created_at, updated_at
       ) VALUES (?1, 'email_dispatch', ?2, ?3, 'pending', 0, 5, ?4, ?4, ?4, ?4)`,
    ).bind(
      jobId,
      `owner_email_verif:${verifId}`,
      JSON.stringify({ table: "owner_email_verifications", verificationId: verifId }),
      now,
    ),
  );

  try {
    await c.env.DB.batch(stmts);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to queue verification resend.");
  }

  try {
    await c.env.JOBS_QUEUE.send({ jobId });
  } catch {
    // Recoverable via Cron.
  }

  c.header("Cache-Control", "no-store");
  return c.json({ ok: true, verificationQueued: true }, 200);
});

// ---------------------------------------------------------------------------
// Beneficiaries CRUD (Owner-scoped)
// ---------------------------------------------------------------------------
emailRoutes.get("/api/v1/vaults/mine/beneficiaries", async (c) => {
  const denied = await requireSessionAndCsrf(c, false);
  if (denied) return denied;

  const session = c.get("session");
  const vault = await c.env.DB.prepare(`SELECT id, status FROM vaults WHERE owner_user_id = ?1 LIMIT 1`)
    .bind(session.user_id)
    .first<{ id: string; status: string }>();
  if (!vault) {
    return c.json({ items: [] }, 200);
  }

  const rows = await c.env.DB.prepare(
    `SELECT b.id, b.wallet_address, b.position, b.email_ciphertext, b.email_iv, b.email_tag, b.email_key_version,
            b.name_ciphertext, b.name_iv, b.name_tag, b.name_key_version,
            b.email_verified_at, b.wallet_bound_at, b.confirmed_onchain, b.lifecycle_status, b.is_active,
            m.id AS message_id, m.updated_at AS message_updated_at
     FROM beneficiaries b
     LEFT JOIN beneficiary_messages m
       ON m.beneficiary_id = b.id AND m.vault_id = b.vault_id
     WHERE b.vault_id = ?1
     ORDER BY b.is_active DESC, b.position ASC`,
  )
    .bind(vault.id)
    .all<{
      id: string;
      wallet_address: string;
      position: number;
      email_ciphertext: unknown;
      email_iv: unknown;
      email_tag: unknown;
      email_key_version: number;
      name_ciphertext: unknown;
      name_iv: unknown;
      name_tag: unknown;
      name_key_version: number | null;
      email_verified_at: number | null;
      wallet_bound_at: number | null;
      confirmed_onchain: number;
      lifecycle_status: string;
      is_active: number;
      message_id: string | null;
      message_updated_at: number | null;
    }>();

  const items = await Promise.all(
    rows.results.map(async (r) => {
      const hasName = r.name_ciphertext !== null && r.name_iv !== null && r.name_tag !== null;
      let fullName: string | null = null;
      let nameUnavailable = false;
      if (hasName) {
        try {
          fullName = await decryptBeneficiaryName(
            c.env,
            r.id,
            r.name_ciphertext,
            r.name_iv,
            r.name_tag,
            r.name_key_version,
          );
        } catch {
          nameUnavailable = true;
        }
      }
      return {
        id: r.id,
        walletAddress: r.wallet_address,
        position: r.position,
        emailMasked: await safeMaskStoredEmail(
          c.env,
          "beneficiaries",
          r.id,
          r.email_ciphertext,
          r.email_iv,
          r.email_tag,
          r.email_key_version,
        ),
        emailVerified: r.email_verified_at !== null,
        walletBound: r.wallet_bound_at !== null,
        confirmedOnchain: r.confirmed_onchain === 1,
        lifecycleStatus: r.lifecycle_status,
        isActive: r.is_active === 1,
        hasName,
        fullName,
        nameUnavailable,
        hasMessage: r.message_id !== null,
        messageUpdatedAt: r.message_updated_at ?? null,
        vaultStatus: vault.status,
      };
    }),
  );

  c.header("Cache-Control", "no-store");
  return c.json({ items }, 200);
});

emailRoutes.post("/api/v1/vaults/mine/beneficiaries", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const vault = await c.env.DB.prepare(
    `SELECT id, vault_address, status, beneficiary_count FROM vaults WHERE owner_user_id = ?1 LIMIT 1`,
  )
    .bind(session.user_id)
    .first<{ id: string; vault_address: string; status: string; beneficiary_count: number }>();
  if (!vault) {
    return errorResponse(c, 404, "NOT_FOUND", "No vault registered for this account.");
  }

  const locked = await requireVaultNotExecutedOnchain(
    c,
    c.env,
    vault.vault_address,
    vault.status,
    "Beneficiaries",
  );
  if (locked) return locked;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid JSON request body.");
  }

  const walletAddress = normalizeWalletAddress(body.walletAddress);
  const email = normalizeEmail(body.email);
  const position = body.position;
  if (!walletAddress || !email || typeof position !== "number" || !Number.isInteger(position) || position < 0 || position > 4) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Valid walletAddress, email, and position (0..4) required.");
  }

  // Optional Phase 4B profile fields (validated strictly when provided).
  const hasFullNameInput = body.fullName !== undefined && body.fullName !== null;
  let normalizedFullName: string | null = null;
  if (hasFullNameInput) {
    normalizedFullName = normalizeBeneficiaryName(body.fullName);
    if (!normalizedFullName) {
      return errorResponse(
        c,
        400,
        "VALIDATION_ERROR",
        `Beneficiary full name must be between 1 and ${MAX_BENEFICIARY_NAME_LENGTH} characters.`,
      );
    }
  }

  const hasMessageInput = body.personalMessage !== undefined && body.personalMessage !== null;
  let normalizedMessage: string | null = null;
  if (hasMessageInput) {
    normalizedMessage = normalizePersonalMessage(body.personalMessage);
    if (normalizedMessage === null) {
      return errorResponse(
        c,
        400,
        "VALIDATION_ERROR",
        `Personal message must be a valid string of at most ${MAX_PERSONAL_MESSAGE_LENGTH} characters.`,
      );
    }
  }
  const hasNonEmptyMessage = normalizedMessage !== null && normalizedMessage.trim().length > 0;

  // Server-side self-beneficiary invariant: never allow the authenticated owner wallet as a beneficiary.
  if (walletAddress === normalizeWalletAddress(session.wallet_address)) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Owner wallet cannot be added as a beneficiary.");
  }

  const activeCountRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS c FROM beneficiaries WHERE vault_id = ?1 AND is_active = 1`,
  )
    .bind(vault.id)
    .first<{ c: number }>();
  if (Number(activeCountRow?.c ?? 0) >= MAX_BENEFICIARIES) {
    return errorResponse(c, 409, "VALIDATION_ERROR", "Maximum of 5 active beneficiaries reached.");
  }

  let emailKeyVer: number;
  let verifKeyVer: number;
  let hmacKeyVer: number;
  let emailKeyHex: string;
  let verifKeyHex: string;
  try {
    emailKeyVer = getCurrentKeyVersion(c.env, "CURRENT_EMAIL_KEY_VERSION");
    verifKeyVer = getCurrentKeyVersion(c.env, "CURRENT_VERIF_TOKEN_ENC_KEY_VERSION");
    hmacKeyVer = getCurrentKeyVersion(c.env, "CURRENT_HMAC_KEY_VERSION");
    emailKeyHex = getVersionedKeyHex(c.env, "EMAIL_ENCRYPTION_KEY_V", emailKeyVer);
    verifKeyHex = getVersionedKeyHex(c.env, "VERIF_TOKEN_ENC_KEY_V", verifKeyVer);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Encryption configuration unavailable.");
  }

  const now = nowSeconds();
  const beneId = crypto.randomUUID();
  let emailEnv: Awaited<ReturnType<typeof aesGcmEncrypt>>;
  let emailHmac: string;
  try {
    emailEnv = await aesGcmEncrypt(emailKeyHex, email, emailAad("beneficiaries", beneId, emailKeyVer));
    emailHmac = await computeEmailHmac(c.env, email, hmacKeyVer);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Encryption configuration unavailable.");
  }

  // Per-vault, rotation-aware duplicate-email guard (never queries other wallets or vaults).
  let isDupEmail: boolean;
  try {
    isDupEmail = await hasDuplicateActiveBeneficiaryEmail(c.env.DB, c.env, vault.id, email);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to verify beneficiary email uniqueness.");
  }
  if (isDupEmail) {
    return errorResponse(c, 409, "VALIDATION_ERROR", "An active beneficiary in this vault already uses that email address.");
  }

  const verifId = crypto.randomUUID();
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  let deliveryEnv: Awaited<ReturnType<typeof aesGcmEncrypt>>;
  let nameEnv: Awaited<ReturnType<typeof encryptBeneficiaryName>> | null = null;
  let messageEnv: Awaited<ReturnType<typeof encryptBeneficiaryMessage>> | null = null;
  try {
    deliveryEnv = await aesGcmEncrypt(
      verifKeyHex,
      rawToken,
      verifTokenAad("beneficiary_email_verifications", verifId, beneId, verifKeyVer),
    );
    if (normalizedFullName) {
      nameEnv = await encryptBeneficiaryName(c.env, beneId, normalizedFullName);
    }
    if (hasNonEmptyMessage && normalizedMessage) {
      messageEnv = await encryptBeneficiaryMessage(c.env, vault.id, beneId, normalizedMessage);
    }
  } catch (err) {
    if (err instanceof ProfileConfigError) {
      return errorResponse(c, 503, "QUOTA_DEGRADED", "Profile encryption configuration unavailable.");
    }
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Encryption configuration unavailable.");
  }
  const jobId = crypto.randomUUID();
  const messageId = messageEnv ? crypto.randomUUID() : null;

  const insertStmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO beneficiaries (
         id, vault_id, wallet_address, position,
         email_ciphertext, email_iv, email_tag, email_hmac,
         email_key_version, hmac_key_version,
         name_ciphertext, name_iv, name_tag, name_key_version,
         lifecycle_status, is_active, confirmed_onchain,
         created_at, updated_at
       )
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 'email_pending', 1, 0, ?15, ?15
       WHERE (SELECT COUNT(*) FROM beneficiaries WHERE vault_id = ?2 AND is_active = 1) < ?16
         AND EXISTS (SELECT 1 FROM vaults v WHERE v.id = ?2 AND v.owner_user_id = ?17 AND v.status != 'executed')`,
    ).bind(
      beneId,
      vault.id,
      walletAddress,
      position,
      emailEnv.ciphertext,
      emailEnv.iv,
      emailEnv.tag,
      emailHmac,
      emailKeyVer,
      hmacKeyVer,
      nameEnv ? nameEnv.ciphertext : null,
      nameEnv ? nameEnv.iv : null,
      nameEnv ? nameEnv.tag : null,
      nameEnv ? nameEnv.keyVersion : null,
      now,
      MAX_BENEFICIARIES,
      session.user_id,
    ),
    c.env.DB.prepare(
      `UPDATE vaults
       SET beneficiary_count = (SELECT COUNT(*) FROM beneficiaries WHERE vault_id = ?1 AND is_active = 1),
           updated_at = ?2
       WHERE id = ?1`,
    ).bind(vault.id, now),
    c.env.DB.prepare(
      `INSERT INTO beneficiary_email_verifications (
         id, beneficiary_id, vault_id, email_hmac, hmac_key_version, token_hash,
         delivery_token_ciphertext, delivery_token_iv, delivery_token_tag,
         delivery_token_enc_key_version, delivery_token_wiped_at,
         expires_at, created_at
       )
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, ?11, ?12
       WHERE EXISTS (SELECT 1 FROM beneficiaries WHERE id = ?2 AND vault_id = ?3 AND is_active = 1)`,
    ).bind(
      verifId,
      beneId,
      vault.id,
      emailHmac,
      hmacKeyVer,
      tokenHash,
      deliveryEnv.ciphertext,
      deliveryEnv.iv,
      deliveryEnv.tag,
      verifKeyVer,
      now + EMAIL_VERIF_TTL_SECONDS,
      now,
    ),
    c.env.DB.prepare(
      `INSERT INTO background_jobs (
         id, job_type, dedupe_key, payload_json, status,
         attempts, max_attempts, next_dispatch_at, next_run_at,
         created_at, updated_at
       )
       SELECT ?1, 'email_dispatch', ?2, ?3, 'pending', 0, 5, ?4, ?4, ?4, ?4
       WHERE EXISTS (SELECT 1 FROM beneficiary_email_verifications WHERE id = ?5)`,
    ).bind(
      jobId,
      `bene_email_verif:${verifId}`,
      JSON.stringify({ table: "beneficiary_email_verifications", verificationId: verifId }),
      now,
      verifId,
    ),
  ];

  if (messageEnv && messageId) {
    insertStmts.push(
      c.env.DB.prepare(
        `INSERT INTO beneficiary_messages (
           id, vault_id, beneficiary_id,
           message_ciphertext, message_iv, message_tag,
           message_key_version, encryption_scheme,
           created_at, updated_at
         )
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9
         WHERE EXISTS (SELECT 1 FROM beneficiaries WHERE id = ?3 AND vault_id = ?2 AND is_active = 1)`,
      ).bind(
        messageId,
        vault.id,
        beneId,
        messageEnv.ciphertext,
        messageEnv.iv,
        messageEnv.tag,
        messageEnv.keyVersion,
        messageEnv.scheme,
        now,
      ),
    );
  }

  let batchRes: D1Result[];
  try {
    batchRes = await c.env.DB.batch(insertStmts);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("UNIQUE")) {
      return errorResponse(c, 409, "VALIDATION_ERROR", "Beneficiary wallet or position already in use.");
    }
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to create beneficiary.");
  }

  if ((batchRes[0]?.meta?.changes ?? 0) !== 1) {
    return errorResponse(c, 409, "VALIDATION_ERROR", "Maximum of 5 active beneficiaries reached.");
  }

  try {
    await c.env.JOBS_QUEUE.send({ jobId });
  } catch {
    // Recoverable via Cron.
  }

  c.header("Cache-Control", "no-store");
  return c.json(
    {
      id: beneId,
      walletAddress,
      position,
      emailMasked: maskEmail(email),
      emailVerified: false,
      walletBound: false,
      confirmedOnchain: false,
      lifecycleStatus: "email_pending",
      isActive: true,
      hasName: Boolean(nameEnv),
      fullName: normalizedFullName,
      nameUnavailable: false,
      hasMessage: Boolean(messageEnv),
      messageUpdatedAt: messageEnv ? now : null,
    },
    201,
  );
});

emailRoutes.put("/api/v1/vaults/mine/beneficiaries/:id", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const beneId = c.req.param("id");
  const bene = await c.env.DB.prepare(
    `SELECT b.id, b.vault_id, b.wallet_address, b.position, v.vault_address, v.status AS vault_status
     FROM beneficiaries b
     INNER JOIN vaults v ON v.id = b.vault_id
     WHERE b.id = ?1 AND v.owner_user_id = ?2 AND b.is_active = 1
     LIMIT 1`,
  )
    .bind(beneId, session.user_id)
    .first<{
      id: string;
      vault_id: string;
      wallet_address: string;
      position: number;
      vault_address: string;
      vault_status: string;
    }>();

  if (!bene) {
    return errorResponse(c, 404, "NOT_FOUND", "Active beneficiary not found.");
  }

  const locked = await requireVaultNotExecutedOnchain(
    c,
    c.env,
    bene.vault_address,
    bene.vault_status,
    "Beneficiaries",
  );
  if (locked) return locked;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid JSON request body.");
  }

  const email = normalizeEmail(body.email);
  if (!email) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Valid email address required.");
  }

  let emailKeyVer: number;
  let verifKeyVer: number;
  let hmacKeyVer: number;
  let emailKeyHex: string;
  let verifKeyHex: string;
  try {
    emailKeyVer = getCurrentKeyVersion(c.env, "CURRENT_EMAIL_KEY_VERSION");
    verifKeyVer = getCurrentKeyVersion(c.env, "CURRENT_VERIF_TOKEN_ENC_KEY_VERSION");
    hmacKeyVer = getCurrentKeyVersion(c.env, "CURRENT_HMAC_KEY_VERSION");
    emailKeyHex = getVersionedKeyHex(c.env, "EMAIL_ENCRYPTION_KEY_V", emailKeyVer);
    verifKeyHex = getVersionedKeyHex(c.env, "VERIF_TOKEN_ENC_KEY_V", verifKeyVer);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Encryption configuration unavailable.");
  }

  // Per-vault, rotation-aware duplicate-email guard excluding the beneficiary being updated.
  let isDupEmail: boolean;
  try {
    isDupEmail = await hasDuplicateActiveBeneficiaryEmail(c.env.DB, c.env, bene.vault_id, email, bene.id);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to verify beneficiary email uniqueness.");
  }
  if (isDupEmail) {
    return errorResponse(c, 409, "VALIDATION_ERROR", "An active beneficiary in this vault already uses that email address.");
  }

  const now = nowSeconds();
  let emailEnv: Awaited<ReturnType<typeof aesGcmEncrypt>>;
  let emailHmac: string;
  const verifId = crypto.randomUUID();
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  let deliveryEnv: Awaited<ReturnType<typeof aesGcmEncrypt>>;
  try {
    emailEnv = await aesGcmEncrypt(emailKeyHex, email, emailAad("beneficiaries", bene.id, emailKeyVer));
    emailHmac = await computeEmailHmac(c.env, email, hmacKeyVer);
    deliveryEnv = await aesGcmEncrypt(
      verifKeyHex,
      rawToken,
      verifTokenAad("beneficiary_email_verifications", verifId, bene.id, verifKeyVer),
    );
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Encryption configuration unavailable.");
  }
  const jobId = crypto.randomUUID();

  try {
    const batchRes = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE beneficiaries
         SET email_ciphertext = ?1, email_iv = ?2, email_tag = ?3,
             email_hmac = ?4, email_key_version = ?5, hmac_key_version = ?6,
             email_verified_at = NULL, wallet_bound_at = NULL, confirmed_onchain = 0,
             lifecycle_status = 'email_pending', updated_at = ?7
         WHERE id = ?8 AND vault_id = ?9 AND is_active = 1
           AND EXISTS (SELECT 1 FROM vaults v WHERE v.id = ?9 AND v.owner_user_id = ?10 AND v.status != 'executed')`,
      ).bind(
        emailEnv.ciphertext,
        emailEnv.iv,
        emailEnv.tag,
        emailHmac,
        emailKeyVer,
        hmacKeyVer,
        now,
        bene.id,
        bene.vault_id,
        session.user_id,
      ),
      c.env.DB.prepare(
        `UPDATE beneficiary_email_verifications
         SET invalidated_at = COALESCE(invalidated_at, ?1),
             delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL,
             delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
         WHERE beneficiary_id = ?2 AND consumed_at IS NULL AND invalidated_at IS NULL
           AND EXISTS (SELECT 1 FROM vaults v WHERE v.id = ?3 AND v.owner_user_id = ?4 AND v.status != 'executed')`,
      ).bind(now, bene.id, bene.vault_id, session.user_id),
      c.env.DB.prepare(
        `UPDATE beneficiary_wallet_challenges
         SET invalidated_at = COALESCE(invalidated_at, ?1)
         WHERE beneficiary_id = ?2 AND verified_at IS NULL AND invalidated_at IS NULL
           AND EXISTS (SELECT 1 FROM vaults v WHERE v.id = ?3 AND v.owner_user_id = ?4 AND v.status != 'executed')`,
      ).bind(now, bene.id, bene.vault_id, session.user_id),
      c.env.DB.prepare(
        `INSERT INTO beneficiary_email_verifications (
           id, beneficiary_id, vault_id, email_hmac, hmac_key_version, token_hash,
           delivery_token_ciphertext, delivery_token_iv, delivery_token_tag,
           delivery_token_enc_key_version, delivery_token_wiped_at,
           expires_at, created_at
         )
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, ?11, ?12
         WHERE EXISTS (SELECT 1 FROM beneficiaries b INNER JOIN vaults v ON v.id = b.vault_id WHERE b.id = ?2 AND b.vault_id = ?3 AND b.is_active = 1 AND v.owner_user_id = ?13 AND v.status != 'executed')`,
      ).bind(
        verifId,
        bene.id,
        bene.vault_id,
        emailHmac,
        hmacKeyVer,
        tokenHash,
        deliveryEnv.ciphertext,
        deliveryEnv.iv,
        deliveryEnv.tag,
        verifKeyVer,
        now + EMAIL_VERIF_TTL_SECONDS,
        now,
        session.user_id,
      ),
      c.env.DB.prepare(
        `INSERT INTO background_jobs (
           id, job_type, dedupe_key, payload_json, status,
           attempts, max_attempts, next_dispatch_at, next_run_at,
           created_at, updated_at
         )
         SELECT ?1, 'email_dispatch', ?2, ?3, 'pending', 0, 5, ?4, ?4, ?4, ?4
         WHERE EXISTS (SELECT 1 FROM beneficiary_email_verifications WHERE id = ?5)`,
      ).bind(
        jobId,
        `bene_email_verif:${verifId}`,
        JSON.stringify({ table: "beneficiary_email_verifications", verificationId: verifId }),
        now,
        verifId,
      ),
    ]);
    if ((batchRes[0]?.meta?.changes ?? 0) !== 1) {
      return errorResponse(
        c,
        409,
        "VALIDATION_ERROR",
        "Beneficiary email could not be updated because the vault or beneficiary state changed.",
      );
    }
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to update beneficiary.");
  }

  try {
    await c.env.JOBS_QUEUE.send({ jobId });
  } catch {
    // Recoverable via Cron.
  }

  c.header("Cache-Control", "no-store");
  return c.json({ id: bene.id, emailMasked: maskEmail(email), lifecycleStatus: "email_pending" }, 200);
});

emailRoutes.delete("/api/v1/vaults/mine/beneficiaries/:id", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const beneId = c.req.param("id");
  const bene = await c.env.DB.prepare(
    `SELECT b.id, b.vault_id, v.vault_address, v.status AS vault_status
     FROM beneficiaries b
     INNER JOIN vaults v ON v.id = b.vault_id
     WHERE b.id = ?1 AND v.owner_user_id = ?2 AND b.is_active = 1
     LIMIT 1`,
  )
    .bind(beneId, session.user_id)
    .first<{ id: string; vault_id: string; vault_address: string; vault_status: string }>();

  if (!bene) {
    return errorResponse(c, 404, "NOT_FOUND", "Active beneficiary not found.");
  }

  const locked = await requireVaultNotExecutedOnchain(
    c,
    c.env,
    bene.vault_address,
    bene.vault_status,
    "Beneficiaries",
  );
  if (locked) return locked;

  const now = nowSeconds();
  try {
    const batchRes = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE beneficiaries
         SET is_active = 0, confirmed_onchain = 0, lifecycle_status = 'removed', updated_at = ?1
         WHERE id = ?2 AND vault_id = ?3 AND is_active = 1
           AND EXISTS (SELECT 1 FROM vaults v WHERE v.id = ?3 AND v.owner_user_id = ?4 AND v.status != 'executed')`,
      ).bind(now, bene.id, bene.vault_id, session.user_id),
      c.env.DB.prepare(
        `DELETE FROM beneficiary_messages
         WHERE beneficiary_id = ?1 AND vault_id = ?2
           AND EXISTS (SELECT 1 FROM vaults v WHERE v.id = ?2 AND v.owner_user_id = ?3 AND v.status != 'executed')`,
      ).bind(bene.id, bene.vault_id, session.user_id),
      c.env.DB.prepare(
        `UPDATE beneficiary_email_verifications
         SET invalidated_at = COALESCE(invalidated_at, ?1),
             delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL,
             delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
         WHERE beneficiary_id = ?2 AND (invalidated_at IS NULL OR delivery_token_wiped_at IS NULL)
           AND EXISTS (SELECT 1 FROM vaults v WHERE v.id = ?3 AND v.owner_user_id = ?4 AND v.status != 'executed')`,
      ).bind(now, bene.id, bene.vault_id, session.user_id),
      c.env.DB.prepare(
        `UPDATE beneficiary_wallet_challenges
         SET invalidated_at = COALESCE(invalidated_at, ?1)
         WHERE beneficiary_id = ?2 AND verified_at IS NULL AND invalidated_at IS NULL
           AND EXISTS (SELECT 1 FROM vaults v WHERE v.id = ?3 AND v.owner_user_id = ?4 AND v.status != 'executed')`,
      ).bind(now, bene.id, bene.vault_id, session.user_id),
      c.env.DB.prepare(
        `UPDATE vaults
         SET beneficiary_count = (SELECT COUNT(*) FROM beneficiaries WHERE vault_id = ?1 AND is_active = 1),
             updated_at = ?2
         WHERE id = ?1 AND owner_user_id = ?3 AND status != 'executed'`,
      ).bind(bene.vault_id, now, session.user_id),
    ]);
    if ((batchRes[0]?.meta?.changes ?? 0) !== 1) {
      return errorResponse(
        c,
        409,
        "VALIDATION_ERROR",
        "Beneficiary could not be removed because the vault or beneficiary state changed.",
      );
    }
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to remove beneficiary.");
  }

  c.header("Cache-Control", "no-store");
  return c.json({ ok: true }, 200);
});

// ---------------------------------------------------------------------------
// POST /api/v1/vaults/mine/beneficiaries/:id/resend-verification
// ---------------------------------------------------------------------------
emailRoutes.post("/api/v1/vaults/mine/beneficiaries/:id/resend-verification", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const beneId = c.req.param("id");
  const bene = await c.env.DB.prepare(
    `SELECT b.id, b.vault_id, b.email_ciphertext, b.email_iv, b.email_tag,
            b.email_hmac, b.email_key_version, b.hmac_key_version, b.email_verified_at
     FROM beneficiaries b
     INNER JOIN vaults v ON v.id = b.vault_id
     WHERE b.id = ?1 AND v.owner_user_id = ?2 AND b.is_active = 1
     LIMIT 1`,
  )
    .bind(beneId, session.user_id)
    .first<{
      id: string;
      vault_id: string;
      email_ciphertext: unknown;
      email_iv: unknown;
      email_tag: unknown;
      email_hmac: string;
      email_key_version: number;
      hmac_key_version: number;
      email_verified_at: number | null;
    }>();

  if (!bene) {
    return errorResponse(c, 404, "NOT_FOUND", "Active beneficiary not found.");
  }
  if (bene.email_verified_at !== null) {
    return errorResponse(c, 409, "VALIDATION_ERROR", "Beneficiary email is already verified.");
  }

  const beneLimited = await checkStrictBucket(c, `bene_verif:resend:bene:${bene.id}`, 3600, 3);
  if (beneLimited) return beneLimited;
  const vaultLimited = await checkStrictBucket(c, `bene_verif:resend:vault:${bene.vault_id}`, 86_400, 10);
  if (vaultLimited) return vaultLimited;

  const now = nowSeconds();
  let verifKeyVer: number;
  let hmacKeyVer: number;
  let verifKeyHex: string;
  try {
    verifKeyVer = getCurrentKeyVersion(c.env, "CURRENT_VERIF_TOKEN_ENC_KEY_VERSION");
    hmacKeyVer = getCurrentKeyVersion(c.env, "CURRENT_HMAC_KEY_VERSION");
    verifKeyHex = getVersionedKeyHex(c.env, "VERIF_TOKEN_ENC_KEY_V", verifKeyVer);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Encryption configuration unavailable.");
  }

  let effectiveHmac = bene.email_hmac;
  const stmts: D1PreparedStatement[] = [];
  if (bene.hmac_key_version < hmacKeyVer) {
    try {
      const origCt = normalizeBlob(bene.email_ciphertext);
      const origIv = normalizeBlob(bene.email_iv);
      const origTag = normalizeBlob(bene.email_tag);
      const emailKeyHex = getVersionedKeyHex(c.env, "EMAIL_ENCRYPTION_KEY_V", bene.email_key_version);
      const plain = await aesGcmDecrypt(
        emailKeyHex,
        origCt,
        origIv,
        origTag,
        emailAad("beneficiaries", bene.id, bene.email_key_version),
      );
      effectiveHmac = await computeEmailHmac(c.env, plain, hmacKeyVer);
      stmts.push(
        c.env.DB.prepare(
          `UPDATE beneficiaries SET email_hmac = ?1, hmac_key_version = ?2, updated_at = ?3
           WHERE id = ?4 AND email_hmac = ?5 AND email_ciphertext = ?6 AND email_iv = ?7 AND email_tag = ?8
             AND email_key_version = ?9 AND hmac_key_version = ?10`,
        ).bind(
          effectiveHmac,
          hmacKeyVer,
          now,
          bene.id,
          bene.email_hmac,
          origCt,
          origIv,
          origTag,
          bene.email_key_version,
          bene.hmac_key_version,
        ),
      );
    } catch {
      return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to upgrade beneficiary email digest.");
    }
  }

  const verifId = crypto.randomUUID();
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  let deliveryEnv: Awaited<ReturnType<typeof aesGcmEncrypt>>;
  try {
    deliveryEnv = await aesGcmEncrypt(
      verifKeyHex,
      rawToken,
      verifTokenAad("beneficiary_email_verifications", verifId, bene.id, verifKeyVer),
    );
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Encryption configuration unavailable.");
  }
  const jobId = crypto.randomUUID();

  stmts.push(
    c.env.DB.prepare(
      `UPDATE beneficiary_email_verifications
       SET invalidated_at = COALESCE(invalidated_at, ?1),
           delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL,
           delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
       WHERE beneficiary_id = ?2 AND consumed_at IS NULL AND invalidated_at IS NULL`,
    ).bind(now, bene.id),
    c.env.DB.prepare(
      `INSERT INTO beneficiary_email_verifications (
         id, beneficiary_id, vault_id, email_hmac, hmac_key_version, token_hash,
         delivery_token_ciphertext, delivery_token_iv, delivery_token_tag,
         delivery_token_enc_key_version, delivery_token_wiped_at,
         expires_at, created_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, ?11, ?12)`,
    ).bind(
      verifId,
      bene.id,
      bene.vault_id,
      effectiveHmac,
      hmacKeyVer,
      tokenHash,
      deliveryEnv.ciphertext,
      deliveryEnv.iv,
      deliveryEnv.tag,
      verifKeyVer,
      now + EMAIL_VERIF_TTL_SECONDS,
      now,
    ),
    c.env.DB.prepare(
      `INSERT INTO background_jobs (
         id, job_type, dedupe_key, payload_json, status,
         attempts, max_attempts, next_dispatch_at, next_run_at,
         created_at, updated_at
       ) VALUES (?1, 'email_dispatch', ?2, ?3, 'pending', 0, 5, ?4, ?4, ?4, ?4)`,
    ).bind(
      jobId,
      `bene_email_verif:${verifId}`,
      JSON.stringify({ table: "beneficiary_email_verifications", verificationId: verifId }),
      now,
    ),
  );

  try {
    await c.env.DB.batch(stmts);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to queue verification resend.");
  }

  try {
    await c.env.JOBS_QUEUE.send({ jobId });
  } catch {
    // Recoverable via Cron.
  }

  c.header("Cache-Control", "no-store");
  return c.json({ ok: true, verificationQueued: true }, 200);
});

// ---------------------------------------------------------------------------
// POST /api/v1/dev/local-verification-inbox (STRICTLY ENVIRONMENT === "local")
// Returns pending beneficiary verification tokens for local dev testing only.
// Never exposes keys, token hashes, consumed/expired/invalidated/wiped tokens,
// or other owners' records. Production & preview fail closed with 404.
// ---------------------------------------------------------------------------
emailRoutes.post("/api/v1/dev/local-verification-inbox", async (c) => {
  if (c.env.ENVIRONMENT !== "local") {
    return errorResponse(c, 404, "NOT_FOUND", "Route not found.");
  }

  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const now = nowSeconds();

  const rows = await c.env.DB.prepare(
    `SELECT bev.id AS verif_id, bev.beneficiary_id, bev.expires_at,
            bev.delivery_token_ciphertext, bev.delivery_token_iv, bev.delivery_token_tag,
            bev.delivery_token_enc_key_version,
            b.position, b.wallet_address,
            b.email_ciphertext, b.email_iv, b.email_tag, b.email_key_version
     FROM beneficiary_email_verifications bev
     INNER JOIN beneficiaries b ON b.id = bev.beneficiary_id AND b.vault_id = bev.vault_id
     INNER JOIN vaults v ON v.id = bev.vault_id
     WHERE v.owner_user_id = ?1
       AND b.is_active = 1
       AND bev.consumed_at IS NULL
       AND bev.invalidated_at IS NULL
       AND bev.expires_at > ?2
       AND bev.delivery_token_wiped_at IS NULL
       AND bev.delivery_token_ciphertext IS NOT NULL
       AND bev.delivery_token_iv IS NOT NULL
       AND bev.delivery_token_tag IS NOT NULL
       AND bev.email_hmac = b.email_hmac
       AND bev.hmac_key_version = b.hmac_key_version
     ORDER BY bev.created_at DESC`,
  )
    .bind(session.user_id, now)
    .all<{
      verif_id: string;
      beneficiary_id: string;
      expires_at: number;
      delivery_token_ciphertext: unknown;
      delivery_token_iv: unknown;
      delivery_token_tag: unknown;
      delivery_token_enc_key_version: number;
      position: number;
      wallet_address: string;
      email_ciphertext: unknown;
      email_iv: unknown;
      email_tag: unknown;
      email_key_version: number;
    }>();

  const items: Array<{
    beneficiaryId: string;
    position: number;
    walletAddress: string;
    emailMasked: string | null;
    expiresAt: number;
    token: string;
  }> = [];

  for (const r of rows.results) {
    try {
      const verifKeyHex = getVersionedKeyHex(c.env, "VERIF_TOKEN_ENC_KEY_V", r.delivery_token_enc_key_version);
      const token = await aesGcmDecrypt(
        verifKeyHex,
        normalizeBlob(r.delivery_token_ciphertext),
        normalizeBlob(r.delivery_token_iv),
        normalizeBlob(r.delivery_token_tag),
        verifTokenAad("beneficiary_email_verifications", r.verif_id, r.beneficiary_id, r.delivery_token_enc_key_version),
      );
      const emailMasked = await safeMaskStoredEmail(
        c.env,
        "beneficiaries",
        r.beneficiary_id,
        r.email_ciphertext,
        r.email_iv,
        r.email_tag,
        r.email_key_version,
      );
      items.push({
        beneficiaryId: r.beneficiary_id,
        position: r.position,
        walletAddress: r.wallet_address,
        emailMasked,
        expiresAt: r.expires_at,
        token,
      });
    } catch {
      // Skip undecryptable entries without exposing key or token details.
    }
  }

  c.header("Cache-Control", "no-store");
  return c.json({ items }, 200);
});
// Authorized ONLY by single-use scoped `challengeAuthToken` OR vault-owner session+Origin+CSRF
// ---------------------------------------------------------------------------
emailRoutes.post("/api/v1/beneficiaries/:id/wallet-challenge", async (c) => {
  const beneId = c.req.param("id");
  const limited = await checkStrictBucket(c, `bene_chal:create:${beneId}`, 3600, 5);
  if (limited) return limited;

  let body: Record<string, unknown> = {};
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    // Allow empty body if owner-session authorized.
  }

  const now = nowSeconds();
  let authorizedVaultId: string | null = null;
  let ownerUserId: string | null = null;

  const challengeAuthToken = typeof body.challengeAuthToken === "string" ? body.challengeAuthToken.trim() : "";
  if (challengeAuthToken.length > 0) {
    if (!/^[0-9a-f]{64}$/.test(challengeAuthToken)) {
      return errorResponse(c, 403, "FORBIDDEN", "Invalid challenge authorization token.");
    }
    const hash = await sha256Hex(challengeAuthToken);
    const consumed = await c.env.DB.prepare(
      `UPDATE beneficiary_email_verifications
       SET challenge_auth_consumed_at = ?1
       WHERE beneficiary_id = ?2
         AND challenge_auth_token_hash = ?3
         AND challenge_auth_consumed_at IS NULL
         AND challenge_auth_expires_at > ?1
         AND consumed_at IS NOT NULL
         AND invalidated_at IS NULL
       RETURNING vault_id`,
    )
      .bind(now, beneId, hash)
      .first<{ vault_id: string }>();

    if (!consumed) {
      return errorResponse(c, 403, "FORBIDDEN", "Challenge authorization token invalid, expired, or already used.");
    }
    authorizedVaultId = consumed.vault_id;
  } else {
    // Otherwise require authenticated vault-owner session + Origin + CSRF.
    const denied = await requireSessionAndCsrf(c, true);
    if (denied) return denied;
    const session = c.get("session");
    ownerUserId = session.user_id;
    const ownRow = await c.env.DB.prepare(
      `SELECT b.vault_id FROM beneficiaries b INNER JOIN vaults v ON v.id = b.vault_id
       WHERE b.id = ?1 AND v.owner_user_id = ?2 AND b.is_active = 1 LIMIT 1`,
    )
      .bind(beneId, session.user_id)
      .first<{ vault_id: string }>();
    if (!ownRow) {
      return errorResponse(c, 403, "FORBIDDEN", "Not authorized to issue challenge for this beneficiary.");
    }
    authorizedVaultId = ownRow.vault_id;
  }

  const bene = await c.env.DB.prepare(
    `SELECT id, vault_id, wallet_address, email_ciphertext, email_iv, email_tag,
            email_hmac, email_key_version, hmac_key_version, lifecycle_status
     FROM beneficiaries
     WHERE id = ?1 AND vault_id = ?2 AND is_active = 1
     LIMIT 1`,
  )
    .bind(beneId, authorizedVaultId)
    .first<{
      id: string;
      vault_id: string;
      wallet_address: string;
      email_ciphertext: unknown;
      email_iv: unknown;
      email_tag: unknown;
      email_hmac: string;
      email_key_version: number;
      hmac_key_version: number;
      lifecycle_status: string;
    }>();

  if (!bene || bene.lifecycle_status !== "email_verified") {
    return errorResponse(c, 409, "VALIDATION_ERROR", "Beneficiary email must be verified before binding wallet.");
  }

  let hmacKeyVer: number;
  try {
    hmacKeyVer = getCurrentKeyVersion(c.env, "CURRENT_HMAC_KEY_VERSION");
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Encryption configuration unavailable.");
  }

  let effectiveHmac = bene.email_hmac;
  const stmts: D1PreparedStatement[] = [];
  if (bene.hmac_key_version < hmacKeyVer) {
    try {
      const origCt = normalizeBlob(bene.email_ciphertext);
      const origIv = normalizeBlob(bene.email_iv);
      const origTag = normalizeBlob(bene.email_tag);
      const emailKeyHex = getVersionedKeyHex(c.env, "EMAIL_ENCRYPTION_KEY_V", bene.email_key_version);
      const plain = await aesGcmDecrypt(
        emailKeyHex,
        origCt,
        origIv,
        origTag,
        emailAad("beneficiaries", bene.id, bene.email_key_version),
      );
      effectiveHmac = await computeEmailHmac(c.env, plain, hmacKeyVer);
      stmts.push(
        c.env.DB.prepare(
          `UPDATE beneficiaries SET email_hmac = ?1, hmac_key_version = ?2, updated_at = ?3
           WHERE id = ?4 AND email_hmac = ?5 AND email_ciphertext = ?6 AND email_iv = ?7 AND email_tag = ?8
             AND email_key_version = ?9 AND hmac_key_version = ?10`,
        ).bind(
          effectiveHmac,
          hmacKeyVer,
          now,
          bene.id,
          bene.email_hmac,
          origCt,
          origIv,
          origTag,
          bene.email_key_version,
          bene.hmac_key_version,
        ),
      );
    } catch {
      return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to upgrade beneficiary email digest.");
    }
  }

  const challengeId = crypto.randomUUID();
  const nonce = randomHex(32);
  const reqUrl = new URL(c.req.url);
  const expiresAt = now + WALLET_CHALLENGE_TTL_SECONDS;
  const message = buildSiweMessage({
    domain: reqUrl.host,
    address: bene.wallet_address,
    uri: reqUrl.origin,
    chainId: EXPECTED_CHAIN_ID,
    nonce,
    issuedAt: new Date(now * 1000).toISOString(),
    expirationTime: new Date(expiresAt * 1000).toISOString(),
  });

  stmts.push(
    c.env.DB.prepare(
      `INSERT INTO beneficiary_wallet_challenges (
         id, beneficiary_id, vault_id, expected_wallet_address,
         email_hmac, hmac_key_version, chain_id, domain, nonce, message,
         expires_at, created_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 97, ?7, ?8, ?9, ?10, ?11)`,
    ).bind(
      challengeId,
      bene.id,
      bene.vault_id,
      bene.wallet_address,
      effectiveHmac,
      hmacKeyVer,
      reqUrl.host,
      nonce,
      message,
      expiresAt,
      now,
    ),
    c.env.DB.prepare(
      `INSERT INTO audit_events (id, user_id, vault_id, action, metadata_sanitized, created_at)
       VALUES (?1, ?2, ?3, 'beneficiary_wallet_challenge_created', ?4, ?5)`,
    ).bind(crypto.randomUUID(), ownerUserId, bene.vault_id, JSON.stringify({ beneficiaryId: bene.id }), now),
  );

  try {
    await c.env.DB.batch(stmts);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to create wallet challenge.");
  }

  c.header("Cache-Control", "no-store");
  return c.json({ challengeId, message, chainId: EXPECTED_CHAIN_ID, expiresAt }, 200);
});

// ---------------------------------------------------------------------------
// POST /api/v1/beneficiaries/:id/wallet-challenge/verify
// ---------------------------------------------------------------------------
emailRoutes.post("/api/v1/beneficiaries/:id/wallet-challenge/verify", async (c) => {
  const beneId = c.req.param("id");
  const limited = await checkStrictBucket(c, `bene_chal:verify:${beneId}`, 3600, 10);
  if (limited) return limited;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid JSON request body.");
  }

  const challengeId = typeof body.challengeId === "string" ? body.challengeId.trim() : "";
  const signature = typeof body.signature === "string" ? body.signature.trim() : "";
  if (!challengeId || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Valid challengeId and 65-byte signature required.");
  }

  const now = nowSeconds();
  const reqUrl = new URL(c.req.url);
  const chal = await c.env.DB.prepare(
    `SELECT id, beneficiary_id, vault_id, expected_wallet_address, email_hmac, hmac_key_version,
            chain_id, domain, message, expires_at, verified_at, invalidated_at
     FROM beneficiary_wallet_challenges
     WHERE id = ?1 AND beneficiary_id = ?2
     LIMIT 1`,
  )
    .bind(challengeId, beneId)
    .first<{
      id: string;
      beneficiary_id: string;
      vault_id: string;
      expected_wallet_address: string;
      email_hmac: string;
      hmac_key_version: number;
      chain_id: number;
      domain: string;
      message: string;
      expires_at: number;
      verified_at: number | null;
      invalidated_at: number | null;
    }>();

  if (
    !chal ||
    chal.chain_id !== EXPECTED_CHAIN_ID ||
    chal.domain !== reqUrl.host ||
    chal.verified_at !== null ||
    chal.invalidated_at !== null ||
    chal.expires_at <= now
  ) {
    return errorResponse(c, 401, "UNAUTHENTICATED", "Wallet challenge invalid, expired, or already used.");
  }

  const recovered = recoverPersonalSignAddress(chal.message, signature);
  if (!recovered || !constantTimeEqual(recovered, chal.expected_wallet_address)) {
    return errorResponse(c, 401, "UNAUTHENTICATED", "Wallet signature mismatch.");
  }

  const consumptionToken = randomHex(16);
  try {
    const res = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE beneficiary_wallet_challenges
         SET verified_at = ?1, consumption_token = ?2
         WHERE id = ?3
           AND beneficiary_id = ?4
           AND vault_id = ?5
           AND expected_wallet_address = ?6
           AND verified_at IS NULL
           AND invalidated_at IS NULL
           AND expires_at > ?1
           AND EXISTS (
             SELECT 1 FROM beneficiaries b
             WHERE b.id = ?4 AND b.vault_id = ?5 AND b.wallet_address = ?6
               AND b.is_active = 1 AND b.lifecycle_status = 'email_verified'
               AND b.email_hmac = beneficiary_wallet_challenges.email_hmac
               AND b.hmac_key_version = beneficiary_wallet_challenges.hmac_key_version
           )`,
      ).bind(now, consumptionToken, chal.id, chal.beneficiary_id, chal.vault_id, chal.expected_wallet_address),
      c.env.DB.prepare(
        `UPDATE beneficiaries
         SET wallet_bound_at = ?1, lifecycle_status = 'wallet_bound', updated_at = ?1
         WHERE id = ?2 AND vault_id = ?3 AND wallet_address = ?4
           AND is_active = 1 AND lifecycle_status = 'email_verified'
           AND EXISTS (
             SELECT 1 FROM beneficiary_wallet_challenges c
             WHERE c.id = ?5 AND c.consumption_token = ?6
               AND c.email_hmac = beneficiaries.email_hmac
               AND c.hmac_key_version = beneficiaries.hmac_key_version
           )`,
      ).bind(now, chal.beneficiary_id, chal.vault_id, chal.expected_wallet_address, chal.id, consumptionToken),
    ]);

    if ((res[0]?.meta?.changes ?? 0) !== 1 || (res[1]?.meta?.changes ?? 0) !== 1) {
      return errorResponse(c, 401, "UNAUTHENTICATED", "Wallet challenge could not be consumed.");
    }
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to verify wallet challenge.");
  }

  c.header("Cache-Control", "no-store");
  return c.json({ ok: true, beneficiaryId: chal.beneficiary_id, lifecycleStatus: "wallet_bound" }, 200);
});

// ---------------------------------------------------------------------------
// POST /api/v1/webhooks/resend (Svix raw-body verification + processing_token)
// ---------------------------------------------------------------------------
emailRoutes.post("/api/v1/webhooks/resend", async (c) => {
  const rawBody = await c.req.text();
  const svixId = c.req.header("svix-id");
  const svixTimestamp = c.req.header("svix-timestamp");
  const svixSignature = c.req.header("svix-signature");
  const now = nowSeconds();

  const valid = await verifySvixWebhook(
    c.env.RESEND_WEBHOOK_SECRET,
    rawBody,
    svixId,
    svixTimestamp,
    svixSignature,
    now,
  );
  if (!valid || !svixId || !svixTimestamp) {
    return errorResponse(c, 400, "WEBHOOK_INVALID", "Invalid webhook signature or timestamp.");
  }

  let event: { type?: unknown; data?: { email_id?: unknown } };
  try {
    event = JSON.parse(rawBody) as { type?: unknown; data?: { email_id?: unknown } };
  } catch {
    return errorResponse(c, 400, "WEBHOOK_INVALID", "Malformed webhook payload.");
  }

  const eventType = typeof event.type === "string" ? event.type : "unknown";
  const providerMessageId = typeof event.data?.email_id === "string" ? event.data.email_id : null;
  const processingToken = crypto.randomUUID();

  try {
    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `INSERT INTO webhook_receipts (svix_id, processing_token, event_type, provider_message_id, svix_timestamp, processed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(svix_id) DO NOTHING`,
      ).bind(svixId, processingToken, eventType, providerMessageId, Number(svixTimestamp), now),
    ];

    const guardSql = `EXISTS (
      SELECT 1 FROM webhook_receipts w
      WHERE w.svix_id = ?1 AND w.processing_token = ?2
    )`;

    if (providerMessageId) {
      if (eventType === "email.sent") {
        stmts.push(
          c.env.DB.prepare(
            `UPDATE notification_attempts
             SET status = 'sent', sent_at = COALESCE(sent_at, ?3)
             WHERE provider_message_id = ?4
               AND status IN ('queued','sending')
               AND ${guardSql}`,
          ).bind(svixId, processingToken, now, providerMessageId),
        );
      } else if (eventType === "email.delivery_delayed") {
        // Temporary delay is non-terminal: leave status unchanged so a later email.delivered succeeds.
        stmts.push(
          c.env.DB.prepare(
            `UPDATE notification_attempts
             SET last_error = 'email.delivery_delayed'
             WHERE provider_message_id = ?3
               AND status IN ('queued','sending','sent')
               AND ${guardSql}`,
          ).bind(svixId, processingToken, providerMessageId),
        );
      } else if (eventType === "email.delivered") {
        stmts.push(
          c.env.DB.prepare(
            `UPDATE notification_attempts
             SET status = 'delivered',
                 delivered_at = COALESCE(delivered_at, ?3),
                 last_error = NULL
             WHERE provider_message_id = ?4
               AND status IN ('queued','sending','sent')
               AND ${guardSql}`,
          ).bind(svixId, processingToken, now, providerMessageId),
        );
      } else if (eventType === "email.complained") {
        // Complaint confirms delivery occurred but must NOT set delivered_at to complaint time
        // and must NOT write complaint feedback into last_error. Preserved in webhook_receipts.
        stmts.push(
          c.env.DB.prepare(
            `UPDATE notification_attempts
             SET status = 'delivered'
             WHERE provider_message_id = ?3
               AND status IN ('queued','sending','sent')
               AND ${guardSql}`,
          ).bind(svixId, processingToken, providerMessageId),
        );
      } else if (eventType === "email.bounced" || eventType === "email.failed") {
        stmts.push(
          c.env.DB.prepare(
            `UPDATE notification_attempts
             SET status = 'failed', last_error = ?3
             WHERE provider_message_id = ?4
               AND status IN ('queued','sending','sent')
               AND ${guardSql}`,
          ).bind(svixId, processingToken, eventType, providerMessageId),
        );
      } else if (eventType === "email.suppressed") {
        stmts.push(
          c.env.DB.prepare(
            `UPDATE notification_attempts
             SET status = 'suppressed', last_error = 'email.suppressed'
             WHERE provider_message_id = ?3
               AND status IN ('queued','sending','sent')
               AND ${guardSql}`,
          ).bind(svixId, processingToken, providerMessageId),
        );
      }
    }

    await c.env.DB.batch(stmts);
  } catch {
    return errorResponse(c, 500, "INTERNAL_ERROR", "Webhook persistence failed.");
  }

  return c.json({ ok: true }, 200);
});

// Keep exported helper referenced so noUnusedLocals stays clean when needed in future milestones.
export { queueEmailJob };
