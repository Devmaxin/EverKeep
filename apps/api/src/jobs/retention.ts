export const DEFAULT_COMPLETED_JOB_RETENTION_DAYS = 14;
export const DEFAULT_DEAD_JOB_RETENTION_DAYS = 30;
export const DEFAULT_NOTIFICATION_RETENTION_DAYS = 30;
export const DEFAULT_STALE_CANCELLED_RETENTION_DAYS = 7;

export interface RetentionCleanupResult {
  completedJobsDeleted: number;
  deadJobsDeleted: number;
  notificationsDeleted: number;
  staleCancelledDeleted: number;
}

/**
 * Safe retention cleanup for terminal `background_jobs` and `notification_attempts`.
 * Preserves:
 * - Any non-terminal job (`pending`, `dispatching`, `dispatched`, `processing`, `retry`).
 * - Any dead job whose DLQ delivery is still pending (`dlq_status = 'pending'`).
 * - Any notification still in `queued`, `sending`, or `quota_deferred`.
 * - ALL `relayer_transactions`, `check_in_records`, `blockchain_events`, and `audit_events`.
 */
export async function runSafeRetentionCleanup(
  db: D1Database,
  nowSec: number,
  opts: {
    notificationRetentionDays?: number;
    completedJobRetentionDays?: number;
    deadJobRetentionDays?: number;
  } = {},
): Promise<RetentionCleanupResult> {
  const notifDays = Math.max(1, opts.notificationRetentionDays ?? DEFAULT_NOTIFICATION_RETENTION_DAYS);
  const completedDays = Math.max(1, opts.completedJobRetentionDays ?? DEFAULT_COMPLETED_JOB_RETENTION_DAYS);
  const deadDays = Math.max(1, opts.deadJobRetentionDays ?? DEFAULT_DEAD_JOB_RETENTION_DAYS);

  const completedCutoff = nowSec - completedDays * 86_400;
  const deadCutoff = nowSec - deadDays * 86_400;
  const notifCutoff = nowSec - notifDays * 86_400;
  const staleCutoff = nowSec - DEFAULT_STALE_CANCELLED_RETENTION_DAYS * 86_400;

  const staleRes = await db
    .prepare(
      `DELETE FROM notification_attempts
       WHERE status = 'stale_cancelled' AND scheduled_for <= ?1`,
    )
    .bind(staleCutoff)
    .run();

  const notifRes = await db
    .prepare(
      `DELETE FROM notification_attempts
       WHERE status IN ('sent','delivered','failed','suppressed') AND scheduled_for <= ?1`,
    )
    .bind(notifCutoff)
    .run();

  const completedRes = await db
    .prepare(
      `DELETE FROM background_jobs
       WHERE status = 'completed'
         AND updated_at <= ?1
         AND NOT EXISTS (
           SELECT 1 FROM relayer_transactions rt
           WHERE rt.job_id = background_jobs.id AND rt.status IN ('signed','broadcasting','submitted')
         )`,
    )
    .bind(completedCutoff)
    .run();

  const deadRes = await db
    .prepare(
      `DELETE FROM background_jobs
       WHERE status = 'dead'
         AND dlq_status = 'delivered'
         AND updated_at <= ?1
         AND NOT EXISTS (
           SELECT 1 FROM relayer_transactions rt
           WHERE rt.job_id = background_jobs.id AND rt.status IN ('signed','broadcasting','submitted')
         )`,
    )
    .bind(deadCutoff)
    .run();

  return {
    completedJobsDeleted: completedRes.meta?.changes ?? 0,
    deadJobsDeleted: deadRes.meta?.changes ?? 0,
    notificationsDeleted: notifRes.meta?.changes ?? 0,
    staleCancelledDeleted: staleRes.meta?.changes ?? 0,
  };
}
