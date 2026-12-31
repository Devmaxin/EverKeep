import { aesGcmDecrypt, emailAad, getVersionedKeyHex, normalizeBlob } from "../crypto/envelope";
import type { Env } from "../env";
import { BscTestnetRpcClient } from "../indexer/rpc";
import { indexFactoryLogBatch, indexVaultLogBatch, syncVaultFromChain } from "../indexer/sync";
import { deliverVerificationTokenEmail, sendResendEmail } from "../notifications/resend";
import { consumeDailyQuota, resolveVerifyBaseUrl } from "../ops/quotas";
import {
  executeCheckInRelayJob,
  JobExecutionError,
  reconcileRelayerTransaction,
  type RelayerExecutionDeps,
} from "../relayer/executor";
import type { BackgroundJobRow } from "./ledger";

export const SUPPORTED_JOB_TYPES = Object.freeze([
  "checkin_relay",
  "relayer_receipt_poll",
  "email_dispatch",
  "notification_email",
  "vault_sync",
  "factory_scan",
] as const);

export type SupportedJobType = (typeof SUPPORTED_JOB_TYPES)[number];

export interface JobDispatchDeps extends RelayerExecutionDeps {
  fetcher?: typeof fetch;
  verifyBaseUrl?: string;
}

function parsePayload(job: BackgroundJobRow): Record<string, unknown> {
  try {
    const parsed = JSON.parse(job.payload_json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new JobExecutionError("INVALID_PAYLOAD", `Malformed payload_json for job_type=${job.job_type}`, true);
  }
}

function getRpc(env: Env, deps?: JobDispatchDeps): BscTestnetRpcClient {
  if (deps?.rpc) return deps.rpc;
  return new BscTestnetRpcClient({
    primaryUrl: env.BSC_TESTNET_RPC_PRIMARY,
    fallbackUrl: env.BSC_TESTNET_RPC_FALLBACK,
    maxCalls: 20,
  });
}

function renderNotificationContent(template: string, deadlineAt: number | null): { subject: string; text: string } {
  switch (template) {
    case "checkin_reminder": {
      const dl = deadlineAt ? new Date(deadlineAt * 1000).toISOString() : "soon";
      return {
        subject: "Everkeep check-in reminder",
        text: `Your Everkeep vault check-in deadline is approaching (${dl}). Sign in to check in and keep your vault active.`,
      };
    }
    case "vault_activated":
      return {
        subject: "Everkeep vault activated",
        text: "Your Everkeep confidential family protection vault is now active on BNB Smart Chain Testnet.",
      };
    case "checkin_confirmed":
      return {
        subject: "Everkeep check-in confirmed",
        text: "Your recent Everkeep vault check-in was confirmed on-chain.",
      };
    case "succession_executed":
      return {
        subject: "Everkeep succession executed",
        text: "Succession has been executed on-chain for your Everkeep vault on BNB Smart Chain Testnet.",
      };
    default:
      throw new JobExecutionError("UNSUPPORTED_TEMPLATE", `Unsupported notification template: ${template}`, true);
  }
}

async function handleEmailDispatch(
  db: D1Database,
  env: Env,
  job: BackgroundJobRow,
  nowSec: number,
  deps?: JobDispatchDeps,
): Promise<{ status: string; providerMessageId?: string }> {
  const payload = parsePayload(job);
  const table =
    payload.table === "owner_email_verifications" || payload.table === "beneficiary_email_verifications"
      ? payload.table
      : payload.scope === "beneficiary"
        ? "beneficiary_email_verifications"
        : payload.scope === "owner"
          ? "owner_email_verifications"
          : null;
  const verificationId = typeof payload.verificationId === "string" ? payload.verificationId : "";
  const notificationAttemptId =
    typeof payload.notificationAttemptId === "string" ? payload.notificationAttemptId : undefined;

  if (!table || !verificationId) {
    throw new JobExecutionError("INVALID_PAYLOAD", "email_dispatch requires verification table/scope and verificationId", true);
  }

  let baseUrl: string;
  try {
    baseUrl = resolveVerifyBaseUrl(env, deps?.verifyBaseUrl);
  } catch (err) {
    throw new JobExecutionError(
      "APP_ORIGIN_INVALID",
      err instanceof Error ? err.message : "APP_ORIGIN validation failed",
      true,
    );
  }

  const quota = await consumeDailyQuota(db, env, "resend_emails", nowSec, 1);
  if (!quota.allowed) {
    throw new JobExecutionError(
      quota.reason ?? "QUOTA_EXCEEDED",
      "Daily Resend email soft cap reached or unavailable; deferring delivery.",
      false,
    );
  }

  let toEmail: string;
  if (table === "owner_email_verifications") {
    const row = await db
      .prepare(
        `SELECT u.id, u.email_ciphertext, u.email_iv, u.email_tag, u.email_key_version
         FROM owner_email_verifications v
         JOIN users u ON u.id = v.user_id
         WHERE v.id = ?1 LIMIT 1`,
      )
      .bind(verificationId)
      .first<{
        id: string;
        email_ciphertext: unknown;
        email_iv: unknown;
        email_tag: unknown;
        email_key_version: number;
      }>();
    if (!row || row.email_ciphertext === null) {
      return { status: "skipped" };
    }
    const keyHex = getVersionedKeyHex(env, "EMAIL_ENCRYPTION_KEY_V", row.email_key_version);
    toEmail = await aesGcmDecrypt(
      keyHex,
      normalizeBlob(row.email_ciphertext),
      normalizeBlob(row.email_iv),
      normalizeBlob(row.email_tag),
      emailAad("users", row.id, row.email_key_version),
    );
  } else {
    const row = await db
      .prepare(
        `SELECT b.id, b.email_ciphertext, b.email_iv, b.email_tag, b.email_key_version
         FROM beneficiary_email_verifications v
         JOIN beneficiaries b ON b.id = v.beneficiary_id
         WHERE v.id = ?1 LIMIT 1`,
      )
      .bind(verificationId)
      .first<{
        id: string;
        email_ciphertext: unknown;
        email_iv: unknown;
        email_tag: unknown;
        email_key_version: number;
      }>();
    if (!row || row.email_ciphertext === null) {
      return { status: "skipped" };
    }
    const keyHex = getVersionedKeyHex(env, "EMAIL_ENCRYPTION_KEY_V", row.email_key_version);
    toEmail = await aesGcmDecrypt(
      keyHex,
      normalizeBlob(row.email_ciphertext),
      normalizeBlob(row.email_iv),
      normalizeBlob(row.email_tag),
      emailAad("beneficiaries", row.id, row.email_key_version),
    );
  }

  const res = await deliverVerificationTokenEmail(db, env, {
    table,
    verificationId,
    toEmail,
    verifyBaseUrl: baseUrl,
    idempotencyKey: job.dedupe_key,
    nowSec,
    notificationAttemptId,
    fetcher: deps?.fetcher,
  });

  if (res.status === "retry" || res.status === "quota_deferred") {
    throw new JobExecutionError(res.errorCode ?? "EMAIL_DELIVERY_RETRY", "Email delivery deferred for retry", false);
  }

  return { status: res.status, providerMessageId: res.providerMessageId };
}

async function handleNotificationEmail(
  db: D1Database,
  env: Env,
  job: BackgroundJobRow,
  nowSec: number,
  deps?: JobDispatchDeps,
): Promise<{ status: string; providerMessageId?: string }> {
  const payload = parsePayload(job);
  const notificationAttemptId = typeof payload.notificationAttemptId === "string" ? payload.notificationAttemptId : "";
  const vaultId = typeof payload.vaultId === "string" ? payload.vaultId : "";
  const recipientScope = payload.recipientScope === "beneficiary" ? "beneficiary" : payload.recipientScope === "owner" ? "owner" : null;
  const recipientId = typeof payload.recipientId === "string" ? payload.recipientId : "";
  const template = typeof payload.template === "string" ? payload.template : "";

  if (!notificationAttemptId || !vaultId || !recipientScope || !recipientId || !template) {
    throw new JobExecutionError("INVALID_PAYLOAD", "Invalid notification_email payload", true);
  }

  const attempt = await db
    .prepare(
      `SELECT id, idempotency_key, expected_vault_nonce, status, provider_message_id
       FROM notification_attempts WHERE id = ?1 LIMIT 1`,
    )
    .bind(notificationAttemptId)
    .first<{
      id: string;
      idempotency_key: string;
      expected_vault_nonce: string | null;
      status: string;
      provider_message_id: string | null;
    }>();

  if (!attempt) {
    throw new JobExecutionError("NOT_FOUND", `notification_attempts row ${notificationAttemptId} missing`, true);
  }

  // Idempotency guard: never re-send already sent/delivered/suppressed/cancelled notifications.
  if (
    attempt.status === "sent" ||
    attempt.status === "delivered" ||
    attempt.status === "suppressed" ||
    attempt.status === "stale_cancelled"
  ) {
    return { status: attempt.status, providerMessageId: attempt.provider_message_id ?? undefined };
  }

  const vault = await db
    .prepare(
      `SELECT v.status, v.onchain_nonce, v.deadline_at, v.succession_paused,
              COALESCE(p.reminders_enabled, 1) AS reminders_enabled,
              COALESCE(p.lifecycle_emails_enabled, 1) AS lifecycle_emails_enabled
       FROM vaults v
       LEFT JOIN notification_preferences p ON p.vault_id = v.id
       WHERE v.id = ?1 LIMIT 1`,
    )
    .bind(vaultId)
    .first<{
      status: string;
      onchain_nonce: string;
      deadline_at: number | null;
      succession_paused: number;
      reminders_enabled: number;
      lifecycle_emails_enabled: number;
    }>();

  if (!vault) {
    await db
      .prepare(`UPDATE notification_attempts SET status = 'stale_cancelled', last_error = 'VAULT_NOT_FOUND' WHERE id = ?1`)
      .bind(attempt.id)
      .run();
    return { status: "stale_cancelled" };
  }

  // Strict eligibility gates for reminders: skip executed, paused, stale-nonce, overdue, or opted-out vaults.
  if (template === "checkin_reminder") {
    if (vault.reminders_enabled !== 1) {
      await db
        .prepare(`UPDATE notification_attempts SET status = 'suppressed', last_error = 'REMINDERS_DISABLED' WHERE id = ?1`)
        .bind(attempt.id)
        .run();
      return { status: "suppressed" };
    }
    if (
      vault.status !== "active" ||
      vault.succession_paused !== 0 ||
      (attempt.expected_vault_nonce !== null && attempt.expected_vault_nonce !== vault.onchain_nonce) ||
      vault.deadline_at === null ||
      vault.deadline_at <= nowSec
    ) {
      await db
        .prepare(`UPDATE notification_attempts SET status = 'stale_cancelled', last_error = 'VAULT_INELIGIBLE' WHERE id = ?1`)
        .bind(attempt.id)
        .run();
      return { status: "stale_cancelled" };
    }
  } else if (vault.lifecycle_emails_enabled !== 1) {
    await db
      .prepare(`UPDATE notification_attempts SET status = 'suppressed', last_error = 'LIFECYCLE_DISABLED' WHERE id = ?1`)
      .bind(attempt.id)
      .run();
    return { status: "suppressed" };
  }

  // Daily Resend soft cap enforcement (fail-closed / quota-deferred).
  const quota = await consumeDailyQuota(db, env, "resend_emails", nowSec, 1);
  if (!quota.allowed) {
    await db
      .prepare(`UPDATE notification_attempts SET status = 'quota_deferred', last_error = ?1 WHERE id = ?2`)
      .bind(quota.reason ?? "QUOTA_EXCEEDED", attempt.id)
      .run();
    throw new JobExecutionError(quota.reason ?? "QUOTA_EXCEEDED", "Daily Resend email quota reached; deferred.", false);
  }

  let toEmail: string;
  if (recipientScope === "owner") {
    const u = await db
      .prepare(
        `SELECT id, email_ciphertext, email_iv, email_tag, email_key_version, email_verified_at
         FROM users WHERE id = ?1 LIMIT 1`,
      )
      .bind(recipientId)
      .first<{
        id: string;
        email_ciphertext: unknown;
        email_iv: unknown;
        email_tag: unknown;
        email_key_version: number;
        email_verified_at: number | null;
      }>();
    if (!u || !u.email_ciphertext || u.email_verified_at === null) {
      await db
        .prepare(`UPDATE notification_attempts SET status = 'suppressed', last_error = 'EMAIL_UNVERIFIED' WHERE id = ?1`)
        .bind(attempt.id)
        .run();
      return { status: "suppressed" };
    }
    const keyHex = getVersionedKeyHex(env, "EMAIL_ENCRYPTION_KEY_V", u.email_key_version);
    toEmail = await aesGcmDecrypt(
      keyHex,
      normalizeBlob(u.email_ciphertext),
      normalizeBlob(u.email_iv),
      normalizeBlob(u.email_tag),
      emailAad("users", u.id, u.email_key_version),
    );
  } else {
    const b = await db
      .prepare(
        `SELECT id, email_ciphertext, email_iv, email_tag, email_key_version, email_verified_at, is_active
         FROM beneficiaries WHERE id = ?1 AND vault_id = ?2 LIMIT 1`,
      )
      .bind(recipientId, vaultId)
      .first<{
        id: string;
        email_ciphertext: unknown;
        email_iv: unknown;
        email_tag: unknown;
        email_key_version: number;
        email_verified_at: number | null;
        is_active: number;
      }>();
    if (!b || b.is_active !== 1 || !b.email_ciphertext || b.email_verified_at === null) {
      await db
        .prepare(`UPDATE notification_attempts SET status = 'suppressed', last_error = 'BENEFICIARY_INELIGIBLE' WHERE id = ?1`)
        .bind(attempt.id)
        .run();
      return { status: "suppressed" };
    }
    const keyHex = getVersionedKeyHex(env, "EMAIL_ENCRYPTION_KEY_V", b.email_key_version);
    toEmail = await aesGcmDecrypt(
      keyHex,
      normalizeBlob(b.email_ciphertext),
      normalizeBlob(b.email_iv),
      normalizeBlob(b.email_tag),
      emailAad("beneficiaries", b.id, b.email_key_version),
    );
  }

  const content = renderNotificationContent(template, vault.deadline_at);
  await db
    .prepare(`UPDATE notification_attempts SET status = 'sending', attempts = attempts + 1 WHERE id = ?1`)
    .bind(attempt.id)
    .run();

  const sendRes = await sendResendEmail(
    env,
    {
      to: toEmail,
      subject: content.subject,
      text: content.text,
      idempotencyKey: attempt.idempotency_key,
    },
    deps?.fetcher,
  );

  if (!sendRes.ok) {
    const nextStatus = sendRes.rateLimited ? "quota_deferred" : "failed";
    await db
      .prepare(`UPDATE notification_attempts SET status = ?1, last_error = ?2 WHERE id = ?3`)
      .bind(nextStatus, sendRes.errorCode, attempt.id)
      .run();
    throw new JobExecutionError(sendRes.errorCode, "Resend delivery failed; scheduled for retry.", false);
  }

  await db
    .prepare(
      `UPDATE notification_attempts
       SET status = 'sent', provider_message_id = ?1, sent_at = ?2, last_error = NULL
       WHERE id = ?3`,
    )
    .bind(sendRes.providerMessageId, nowSec, attempt.id)
    .run();

  return { status: "sent", providerMessageId: sendRes.providerMessageId };
}

async function handleVaultSync(
  db: D1Database,
  env: Env,
  job: BackgroundJobRow,
  nowSec: number,
  deps?: JobDispatchDeps,
): Promise<{ blockNumber: number; eventsIndexed: number }> {
  const payload = parsePayload(job);
  const vaultId = typeof payload.vaultId === "string" ? payload.vaultId : "";
  if (!vaultId) {
    throw new JobExecutionError("INVALID_PAYLOAD", "vault_sync requires vaultId", true);
  }
  const vault = await db
    .prepare(`SELECT id, vault_address, owner_user_id, created_block FROM vaults WHERE id = ?1 LIMIT 1`)
    .bind(vaultId)
    .first<{ id: string; vault_address: string; owner_user_id: string; created_block: number }>();
  if (!vault) {
    throw new JobExecutionError("VAULT_NOT_FOUND", `Vault ${vaultId} not found`, true);
  }

  const rpc = getRpc(env, deps);
  const syncRes = await syncVaultFromChain(db, rpc, vault, nowSec);
  const logRes = await indexVaultLogBatch(db, rpc, vault, nowSec);
  return { blockNumber: syncRes.blockNumber, eventsIndexed: logRes.eventsIndexed };
}

async function handleFactoryScan(
  db: D1Database,
  env: Env,
  nowSec: number,
  deps?: JobDispatchDeps,
): Promise<{ eventsIndexed: number; vaultsDiscovered: number }> {
  const rpc = getRpc(env, deps);
  const res = await indexFactoryLogBatch(db, rpc, env.FACTORY_ADDRESS, env.CUSDC_MOCK_ADDRESS, nowSec);
  return { eventsIndexed: res.eventsIndexed, vaultsDiscovered: res.vaultsDiscovered };
}

async function handleRelayerReceiptPoll(
  db: D1Database,
  env: Env,
  job: BackgroundJobRow,
  nowSec: number,
  deps?: JobDispatchDeps,
): Promise<{ status: string; txHash: string }> {
  const payload = parsePayload(job);
  const relayerTxId = typeof payload.relayerTxId === "string" ? payload.relayerTxId : "";
  if (!relayerTxId) {
    throw new JobExecutionError("INVALID_PAYLOAD", "relayer_receipt_poll requires relayerTxId", true);
  }
  const rpc = getRpc(env, deps);
  const replacedByTxHash =
    typeof payload.replacedByTxHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(payload.replacedByTxHash)
      ? payload.replacedByTxHash
      : undefined;
  return reconcileRelayerTransaction(db, rpc, relayerTxId, nowSec, { replacedByTxHash });
}

/**
 * Authoritative Queue consumer job router.
 * Executes the real handler for every supported `job_type`.
 * Unsupported job types fail PERMANENTLY (`UNSUPPORTED_JOB_TYPE`) and are dead-lettered —
 * never silently acknowledged.
 */
export async function dispatchBackgroundJob(
  db: D1Database,
  env: Env,
  job: BackgroundJobRow,
  nowSec: number,
  deps?: JobDispatchDeps,
): Promise<{ jobType: SupportedJobType; result: unknown }> {
  switch (job.job_type) {
    case "checkin_relay": {
      const result = await executeCheckInRelayJob(db, env, job, nowSec, deps);
      return { jobType: "checkin_relay", result };
    }
    case "relayer_receipt_poll": {
      const result = await handleRelayerReceiptPoll(db, env, job, nowSec, deps);
      return { jobType: "relayer_receipt_poll", result };
    }
    case "email_dispatch": {
      const result = await handleEmailDispatch(db, env, job, nowSec, deps);
      return { jobType: "email_dispatch", result };
    }
    case "notification_email": {
      const result = await handleNotificationEmail(db, env, job, nowSec, deps);
      return { jobType: "notification_email", result };
    }
    case "vault_sync": {
      const result = await handleVaultSync(db, env, job, nowSec, deps);
      return { jobType: "vault_sync", result };
    }
    case "factory_scan": {
      const result = await handleFactoryScan(db, env, nowSec, deps);
      return { jobType: "factory_scan", result };
    }
    default:
      throw new JobExecutionError("UNSUPPORTED_JOB_TYPE", `Unsupported job_type: ${job.job_type}`, true);
  }
}
