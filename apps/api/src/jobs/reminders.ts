/**
 * Reminder & deadline eligibility scanner + lifecycle notification enqueuer.
 * Strictly observational: NEVER executes succession automatically based on an off-chain timer.
 * On-chain contract state remains authoritative.
 */

export type LifecycleTemplate = "vault_activated" | "checkin_confirmed" | "succession_executed";

export interface ReminderScanResult {
  remindersQueued: number;
  eligibleForDisplay: number;
  jobIds: string[];
}

export async function scanDeadlinesForReminders(
  db: D1Database,
  nowSec: number,
  reminderWindowSeconds = 86_400 * 3,
): Promise<ReminderScanResult> {
  const rows = await db
    .prepare(
      `SELECT v.id AS vault_id, v.onchain_nonce, v.deadline_at, v.succession_paused,
              u.id AS user_id, u.email_hmac, u.hmac_key_version,
              COALESCE(p.reminders_enabled, 1) AS reminders_enabled
       FROM vaults v
       INNER JOIN users u ON u.id = v.owner_user_id
       LEFT JOIN notification_preferences p ON p.vault_id = v.id
       WHERE v.status = 'active'
         AND v.deadline_at IS NOT NULL
         AND u.email_hmac IS NOT NULL
         AND u.email_verified_at IS NOT NULL`,
    )
    .all<{
      vault_id: string;
      onchain_nonce: string;
      deadline_at: number;
      succession_paused: number;
      user_id: string;
      email_hmac: string;
      hmac_key_version: number;
      reminders_enabled: number;
    }>();

  let remindersQueued = 0;
  let eligibleForDisplay = 0;
  const jobIds: string[] = [];

  for (const row of rows.results) {
    const remaining = row.deadline_at - nowSec;
    if (remaining <= 0 && row.succession_paused === 0) {
      eligibleForDisplay += 1;
    }
    // Never send reminders for paused, opted-out, overdue, or out-of-window vaults.
    if (row.succession_paused !== 0) continue;
    if (row.reminders_enabled !== 1) continue;
    if (remaining <= 0 || remaining > reminderWindowSeconds) continue;

    const idempotencyKey = `reminder:${row.vault_id}:nonce:${row.onchain_nonce}:dl:${row.deadline_at}`;
    const existing = await db
      .prepare(`SELECT id FROM notification_attempts WHERE idempotency_key = ?1 LIMIT 1`)
      .bind(idempotencyKey)
      .first<{ id: string }>();
    if (existing) continue;

    const attemptId = crypto.randomUUID();
    const jobId = crypto.randomUUID();
    const payload = JSON.stringify({
      notificationAttemptId: attemptId,
      vaultId: row.vault_id,
      recipientScope: "owner",
      recipientId: row.user_id,
      template: "checkin_reminder",
    });

    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO background_jobs (
               id, job_type, dedupe_key, payload_json, status,
               attempts, max_attempts, next_dispatch_at, next_run_at,
               created_at, updated_at
             ) VALUES (?1, 'notification_email', ?2, ?3, 'pending', 0, 5, ?4, ?4, ?4, ?4)`,
          )
          .bind(jobId, `notif:${idempotencyKey}`, payload, nowSec),
        db
          .prepare(
            `INSERT INTO notification_attempts (
               id, vault_id, job_id, idempotency_key, template, recipient_hmac, hmac_key_version,
               expected_vault_nonce, status, attempts, scheduled_for
             ) VALUES (?1, ?2, ?3, ?4, 'checkin_reminder', ?5, ?6, ?7, 'queued', 0, ?8)`,
          )
          .bind(
            attemptId,
            row.vault_id,
            jobId,
            idempotencyKey,
            row.email_hmac,
            row.hmac_key_version,
            row.onchain_nonce,
            nowSec,
          ),
      ]);
      remindersQueued += 1;
      jobIds.push(jobId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (!msg.includes("UNIQUE")) throw err;
    }
  }

  return { remindersQueued, eligibleForDisplay, jobIds };
}

export interface LifecycleNotificationInput {
  vaultId: string;
  recipientScope: "owner" | "beneficiary";
  recipientId: string;
  recipientHmac: string;
  hmacKeyVersion: number;
  template: LifecycleTemplate;
  eventRef: string;
  expectedVaultNonce?: string | null;
  nowSec: number;
}

export function buildLifecycleNotificationStatements(
  db: D1Database,
  opts: LifecycleNotificationInput,
  ids?: { jobId?: string; notificationAttemptId?: string },
): { idempotencyKey: string; jobId: string; notificationAttemptId: string; statements: D1PreparedStatement[] } {
  const idempotencyKey = `lifecycle:${opts.template}:${opts.vaultId}:${opts.recipientScope}:${opts.recipientId}:${opts.eventRef}`;
  const attemptId = ids?.notificationAttemptId ?? crypto.randomUUID();
  const jobId = ids?.jobId ?? crypto.randomUUID();
  const payload = JSON.stringify({
    notificationAttemptId: attemptId,
    vaultId: opts.vaultId,
    recipientScope: opts.recipientScope,
    recipientId: opts.recipientId,
    template: opts.template,
  });

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO background_jobs (
           id, job_type, dedupe_key, payload_json, status,
           attempts, max_attempts, next_dispatch_at, next_run_at,
           created_at, updated_at
         ) VALUES (?1, 'notification_email', ?2, ?3, 'pending', 0, 5, ?4, ?4, ?4, ?4)
         ON CONFLICT (dedupe_key) DO NOTHING`,
      )
      .bind(jobId, `notif:${idempotencyKey}`, payload, opts.nowSec),
    db
      .prepare(
        `INSERT INTO notification_attempts (
           id, vault_id, job_id, idempotency_key, template, recipient_hmac, hmac_key_version,
           expected_vault_nonce, status, attempts, scheduled_for
         )
         SELECT ?1, ?2, j.id, ?3, ?4, ?5, ?6, ?7, 'queued', 0, ?8
         FROM background_jobs j
         WHERE j.dedupe_key = ?9
         ON CONFLICT (idempotency_key) DO NOTHING`,
      )
      .bind(
        attemptId,
        opts.vaultId,
        idempotencyKey,
        opts.template,
        opts.recipientHmac,
        opts.hmacKeyVersion,
        opts.expectedVaultNonce ?? null,
        opts.nowSec,
        `notif:${idempotencyKey}`,
      ),
  ];

  return { idempotencyKey, jobId, notificationAttemptId: attemptId, statements };
}

/**
 * Atomically queues a lifecycle email (`vault_activated`, `checkin_confirmed`, `succession_executed`)
 * for the owner or a verified beneficiary, respecting `lifecycle_emails_enabled` and idempotency.
 */
export async function queueLifecycleNotification(
  db: D1Database,
  opts: LifecycleNotificationInput,
): Promise<{ queued: boolean; jobId?: string; notificationAttemptId?: string }> {
  const pref = await db
    .prepare(`SELECT lifecycle_emails_enabled FROM notification_preferences WHERE vault_id = ?1 LIMIT 1`)
    .bind(opts.vaultId)
    .first<{ lifecycle_emails_enabled: number }>();
  if (pref && pref.lifecycle_emails_enabled === 0) {
    return { queued: false };
  }

  const built = buildLifecycleNotificationStatements(db, opts);
  const res = await db.batch(built.statements);
  const insertedAttempt = (res[1]?.meta?.changes ?? 0) === 1;
  if (!insertedAttempt) return { queued: false };
  return { queued: true, jobId: built.jobId, notificationAttemptId: built.notificationAttemptId };
}
