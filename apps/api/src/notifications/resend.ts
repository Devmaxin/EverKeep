import { constantTimeEqual } from "../auth/crypto";
import { aesGcmDecrypt, getVersionedKeyHex, normalizeBlob, verifTokenAad } from "../crypto/envelope";
import type { Env } from "../env";

const encoder = new TextEncoder();
const RESEND_ENDPOINT = "https://api.resend.com/emails";
const SVIX_MAX_AGE_SECONDS = 300;

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  idempotencyKey: string;
}

export type SendEmailResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; rateLimited: boolean; errorCode: string };

export async function sendResendEmail(
  env: Env,
  input: SendEmailInput,
  fetcher: typeof fetch = fetch,
): Promise<SendEmailResult> {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.RESEND_FROM_EMAIL?.trim() || "Everkeep <no-reply@everkeep.local>";
  if (!apiKey) {
    return { ok: false, rateLimited: false, errorCode: "RESEND_API_KEY_MISSING" };
  }

  try {
    const resp = await fetcher(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": input.idempotencyKey,
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: input.subject,
        text: input.text,
      }),
    });

    if (resp.status === 429) {
      return { ok: false, rateLimited: true, errorCode: "RESEND_RATE_LIMITED" };
    }
    if (!resp.ok) {
      return { ok: false, rateLimited: false, errorCode: `RESEND_HTTP_${resp.status}` };
    }

    const data = (await resp.json()) as { id?: unknown };
    if (typeof data.id !== "string" || data.id.length === 0) {
      return { ok: false, rateLimited: false, errorCode: "RESEND_MISSING_MESSAGE_ID" };
    }
    return { ok: true, providerMessageId: data.id };
  } catch {
    return { ok: false, rateLimited: false, errorCode: "RESEND_NETWORK_ERROR" };
  }
}

/**
 * Decrypts the temporary verification delivery token using `VERIF_TOKEN_ENC_KEY_V<n>`,
 * sends via Resend with `Idempotency-Key`, and ONLY AFTER confirmed 2xx acceptance wipes
 * `delivery_token_ciphertext/iv/tag` to NULL and populates `delivery_token_wiped_at`.
 * Transient failures keep the ciphertext intact for safe retry.
 */
export async function deliverVerificationTokenEmail(
  db: D1Database,
  env: Env,
  opts: {
    table: "owner_email_verifications" | "beneficiary_email_verifications";
    verificationId: string;
    toEmail: string;
    verifyBaseUrl: string;
    idempotencyKey: string;
    nowSec: number;
    notificationAttemptId?: string;
    fetcher?: typeof fetch;
  },
): Promise<{ status: "sent" | "retry" | "quota_deferred" | "skipped"; providerMessageId?: string; errorCode?: string }> {
  const subjectCol = opts.table === "owner_email_verifications" ? "user_id" : "beneficiary_id";
  const row = await db
    .prepare(
      `SELECT id, ${subjectCol} AS subject_id,
              delivery_token_ciphertext, delivery_token_iv, delivery_token_tag,
              delivery_token_enc_key_version, delivery_token_wiped_at,
              consumed_at, invalidated_at, expires_at
       FROM ${opts.table}
       WHERE id = ?1 LIMIT 1`,
    )
    .bind(opts.verificationId)
    .first<{
      id: string;
      subject_id: string;
      delivery_token_ciphertext: unknown;
      delivery_token_iv: unknown;
      delivery_token_tag: unknown;
      delivery_token_enc_key_version: number;
      delivery_token_wiped_at: number | null;
      consumed_at: number | null;
      invalidated_at: number | null;
      expires_at: number;
    }>();

  if (!row || row.consumed_at !== null || row.invalidated_at !== null || row.expires_at <= opts.nowSec) {
    if (row && row.delivery_token_wiped_at === null) {
      await db
        .prepare(
          `UPDATE ${opts.table}
           SET delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL,
               delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
           WHERE id = ?2`,
        )
        .bind(opts.nowSec, row.id)
        .run();
    }
    return { status: "skipped" };
  }

  if (row.delivery_token_wiped_at !== null || row.delivery_token_ciphertext === null) {
    // Already delivered and wiped — do not resend duplicate.
    return { status: "skipped" };
  }

  const keyHex = getVersionedKeyHex(env, "VERIF_TOKEN_ENC_KEY_V", row.delivery_token_enc_key_version);
  const token = await aesGcmDecrypt(
    keyHex,
    normalizeBlob(row.delivery_token_ciphertext),
    normalizeBlob(row.delivery_token_iv),
    normalizeBlob(row.delivery_token_tag),
    verifTokenAad(opts.table, row.id, row.subject_id, row.delivery_token_enc_key_version),
  );

  const verifyUrl = `${opts.verifyBaseUrl}?token=${encodeURIComponent(token)}`;
  const sendRes = await sendResendEmail(
    env,
    {
      to: opts.toEmail,
      subject: "Verify your email for Everkeep",
      text: `Confirm your email address for Everkeep by opening this link (expires in 24 hours): ${verifyUrl}`,
      idempotencyKey: opts.idempotencyKey,
    },
    opts.fetcher,
  );

  if (!sendRes.ok) {
    if (opts.notificationAttemptId) {
      await db
        .prepare(
          `UPDATE notification_attempts
           SET status = ?1, attempts = attempts + 1, last_error = ?2
           WHERE id = ?3`,
        )
        .bind(sendRes.rateLimited ? "quota_deferred" : "queued", sendRes.errorCode, opts.notificationAttemptId)
        .run();
    }
    return {
      status: sendRes.rateLimited ? "quota_deferred" : "retry",
      errorCode: sendRes.errorCode,
    };
  }

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE ${opts.table}
         SET delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL,
             delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
         WHERE id = ?2`,
      )
      .bind(opts.nowSec, row.id),
  ];
  if (opts.notificationAttemptId) {
    stmts.push(
      db
        .prepare(
          `UPDATE notification_attempts
           SET status = 'sent', provider_message_id = ?1, sent_at = ?2, attempts = attempts + 1
           WHERE id = ?3`,
        )
        .bind(sendRes.providerMessageId, opts.nowSec, opts.notificationAttemptId),
    );
  }
  await db.batch(stmts);
  return { status: "sent", providerMessageId: sendRes.providerMessageId };
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Verifies a Svix-signed Resend webhook using raw body bytes and timestamp tolerance (±300s).
 */
export async function verifySvixWebhook(
  secret: string | undefined,
  rawBody: string,
  svixId: string | undefined,
  svixTimestamp: string | undefined,
  svixSignature: string | undefined,
  nowSec: number,
): Promise<boolean> {
  if (!secret || !svixId || !svixTimestamp || !svixSignature) return false;
  if (!/^\d+$/.test(svixTimestamp)) return false;

  const ts = Number(svixTimestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > SVIX_MAX_AGE_SECONDS) {
    return false;
  }

  try {
    const cleanSecret = secret.startsWith("whsec_") ? secret.slice(6) : secret;
    const keyBytes = base64ToBytes(cleanSecret);
    const key = await crypto.subtle.importKey(
      "raw",
      keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength) as ArrayBuffer,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
    const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(signedContent));
    const expectedB64 = bytesToBase64(new Uint8Array(sigBuf));

    const candidates = svixSignature.split(" ").map((s) => s.trim()).filter(Boolean);
    for (const candidate of candidates) {
      if (!candidate.startsWith("v1,")) continue;
      const providedB64 = candidate.slice(3);
      if (constantTimeEqual(providedB64, expectedB64)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}
