import { Hono } from "hono";
import { errorResponse, requireSessionAndCsrf, type AuthAppEnv } from "../auth/routes";
import { aesGcmEncrypt, getCurrentKeyVersion, getVersionedKeyHex } from "../crypto/envelope";
import { consumeRateLimitBucket } from "../db/rate-limit";
import {
  isValidCheckInExpiryWindow,
  MAX_CHECK_IN_SIG_LIFETIME_SECONDS,
  signedCheckInAad,
  verifyCheckInEip712Signature,
} from "./checkin";

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export const checkInRoutes = new Hono<AuthAppEnv>();

// ---------------------------------------------------------------------------
// POST /api/v1/vaults/mine/check-in/relay
// ---------------------------------------------------------------------------
checkInRoutes.post("/api/v1/vaults/mine/check-in/relay", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const vault = await c.env.DB.prepare(
    `SELECT id, vault_address, status, onchain_nonce FROM vaults WHERE owner_user_id = ?1 LIMIT 1`,
  )
    .bind(session.user_id)
    .first<{ id: string; vault_address: string; status: string; onchain_nonce: string }>();

  if (!vault) {
    return errorResponse(c, 404, "NOT_FOUND", "No vault registered for this account.");
  }
  if (vault.status !== "active") {
    return errorResponse(c, 409, "VAULT_NOT_ACTIVE", "Vault must be active for relayed check-in.");
  }

  const rl = await consumeRateLimitBucket(c.env.DB, `checkin:relay:${vault.id}`, nowSeconds(), 600, 3);
  if (!rl.allowed) {
    return rl.reason === "QUOTA_DEGRADED"
      ? errorResponse(c, 503, "QUOTA_DEGRADED", "Relayer throttled; direct MetaMask check-in remains available.")
      : errorResponse(c, 429, "RATE_LIMITED", "Relayed check-in rate limit exceeded; direct MetaMask check-in remains available.");
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid JSON request body.");
  }

  const expiry = typeof body.expiry === "number" ? body.expiry : Number(body.expiry);
  const nonceStr = body.nonce !== undefined ? String(body.nonce) : "";
  const signature = typeof body.signature === "string" ? body.signature.trim() : "";

  if (!/^\d+$/.test(nonceStr) || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Valid nonce, expiry, and 65-byte EIP-712 signature required.");
  }

  const now = nowSeconds();
  if (!isValidCheckInExpiryWindow(expiry, now)) {
    return errorResponse(
      c,
      400,
      "SIGNATURE_EXPIRED",
      `Check-in signature expiry must satisfy now < expiry <= now + ${MAX_CHECK_IN_SIG_LIFETIME_SECONDS}s.`,
    );
  }

  if (nonceStr !== vault.onchain_nonce) {
    return errorResponse(c, 409, "NONCE_MISMATCH", "Signed check-in nonce does not match vault onchain nonce.");
  }

  const validSig = verifyCheckInEip712Signature({
    owner: session.wallet_address,
    vault: vault.vault_address,
    nonce: nonceStr,
    expiry: BigInt(expiry),
    signature,
    chainId: 97,
  });
  if (!validSig) {
    return errorResponse(c, 401, "UNAUTHENTICATED", "Invalid EIP-712 CheckIn signature.");
  }

  let keyVer: number;
  let keyHex: string;
  try {
    keyVer = getCurrentKeyVersion(c.env, "CURRENT_CHECKIN_ENC_KEY_VERSION");
    keyHex = getVersionedKeyHex(c.env, "CHECKIN_ENC_KEY_V", keyVer);
  } catch {
    return errorResponse(c, 503, "RELAYER_UNAVAILABLE", "Check-in encryption configuration unavailable.");
  }

  const checkInId = crypto.randomUUID();
  const signedReqId = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  const sigCipher = await aesGcmEncrypt(
    keyHex,
    signature,
    signedCheckInAad(signedReqId, vault.id, nonceStr, keyVer),
  );

  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO background_jobs (
           id, job_type, dedupe_key, payload_json, status,
           attempts, max_attempts, next_dispatch_at, next_run_at,
           created_at, updated_at
         ) VALUES (?1, 'checkin_relay', ?2, ?3, 'pending', 0, 5, ?4, ?4, ?4, ?4)`,
      ).bind(
        jobId,
        `checkin_relay:${vault.id}:${nonceStr}`,
        JSON.stringify({ checkInRecordId: checkInId, vaultId: vault.id }),
        now,
      ),
      c.env.DB.prepare(
        `INSERT INTO check_in_records (
           id, vault_id, job_id, mode, vault_eip712_nonce, signature_expiry,
           status, created_at, updated_at
         ) VALUES (?1, ?2, ?3, 'relayed', ?4, ?5, 'pending', ?6, ?6)`,
      ).bind(checkInId, vault.id, jobId, nonceStr, expiry, now),
      c.env.DB.prepare(
        `INSERT INTO signed_checkin_requests (
           id, vault_id, check_in_record_id, vault_eip712_nonce, signature_expiry,
           sig_ciphertext, sig_iv, sig_tag, encryption_key_version,
           status, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'active', ?10, ?10)`,
      ).bind(
        signedReqId,
        vault.id,
        checkInId,
        nonceStr,
        expiry,
        sigCipher.ciphertext,
        sigCipher.iv,
        sigCipher.tag,
        keyVer,
        now,
      ),
    ]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("UNIQUE")) {
      return errorResponse(c, 409, "NONCE_MISMATCH", "A relayed check-in for this vault nonce is already queued or processed.");
    }
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to queue relayed check-in.");
  }

  // Enqueue strict { jobId } only (never raw signatures or encrypted blobs).
  try {
    await c.env.JOBS_QUEUE.send({ jobId });
  } catch {
    // Durable D1 background_jobs row remains recoverable by Cron dispatcher.
  }

  c.header("Cache-Control", "no-store");
  return c.json({ checkInId, status: "pending" }, 202);
});

// ---------------------------------------------------------------------------
// GET /api/v1/vaults/mine/check-in/history
// ---------------------------------------------------------------------------
checkInRoutes.get("/api/v1/vaults/mine/check-in/history", async (c) => {
  const denied = await requireSessionAndCsrf(c, false);
  if (denied) return denied;

  const session = c.get("session");
  const vault = await c.env.DB.prepare(`SELECT id FROM vaults WHERE owner_user_id = ?1 LIMIT 1`)
    .bind(session.user_id)
    .first<{ id: string }>();
  if (!vault) return c.json({ items: [], nextCursor: null }, 200);

  const rows = await c.env.DB.prepare(
    `SELECT id, mode, status, tx_hash, created_at
     FROM check_in_records
     WHERE vault_id = ?1
     ORDER BY created_at DESC
     LIMIT 50`,
  )
    .bind(vault.id)
    .all<{
      id: string;
      mode: string;
      status: string;
      tx_hash: string | null;
      created_at: number;
    }>();

  return c.json(
    {
      items: rows.results.map((r) => ({
        id: r.id,
        mode: r.mode,
        status: r.status,
        txHash: r.tx_hash,
        createdAt: r.created_at,
      })),
      nextCursor: null,
    },
    200,
  );
});
