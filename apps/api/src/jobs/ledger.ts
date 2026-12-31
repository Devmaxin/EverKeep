import type { JobQueueMessage } from "../env";

export const DISPATCH_LEASE_SECONDS = 60;
export const WORKER_LEASE_SECONDS = 120;
export const MAX_AUTO_REDISPATCHES = 10;

export type JobStatus =
  | "pending"
  | "dispatching"
  | "dispatched"
  | "processing"
  | "retry"
  | "completed"
  | "dead";

export interface BackgroundJobRow {
  id: string;
  job_type: string;
  dedupe_key: string;
  payload_json: string;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  dispatch_attempts: number;
  worker_attempt_id: string | null;
  dlq_status: "none" | "pending" | "delivered";
}

export function redispatchBackoffSeconds(dispatchAttempts: number): number {
  const exp = Math.max(0, dispatchAttempts - 1);
  return Math.min(21_600, 120 * Math.pow(2, exp));
}

export function retryBackoffSeconds(attempts: number): number {
  const exp = Math.max(0, attempts);
  return Math.min(3_600, 30 * Math.pow(2, exp));
}

/**
 * Step 1 — Dispatcher Claim (Cron `* /5`).
 * Atomically moves due jobs into `'dispatching'` under a unique `dispatch_claim_id`.
 * Never selects jobs that have exceeded MAX_AUTO_REDISPATCHES.
 */
export async function claimDueJobsForDispatch(
  db: D1Database,
  nowSec: number,
  limit = 20,
): Promise<{ claimId: string; jobIds: string[] }> {
  const claimId = crypto.randomUUID();
  const leaseExpiresAt = nowSec + DISPATCH_LEASE_SECONDS;

  const res = await db
    .prepare(
      `UPDATE background_jobs
       SET status = 'dispatching',
           dispatch_claim_id = ?1,
           dispatch_lease_expires_at = ?2,
           dispatch_attempts = dispatch_attempts + 1,
           updated_at = ?3
       WHERE id IN (
         SELECT id FROM background_jobs
         WHERE dispatch_attempts < ?4
           AND (
             (status IN ('pending', 'retry') AND next_run_at <= ?3 AND next_dispatch_at <= ?3)
             OR (status = 'dispatching' AND dispatch_lease_expires_at <= ?3)
             OR (status = 'dispatched' AND next_dispatch_at <= ?3)
             OR (status = 'processing' AND lease_expires_at <= ?3)
           )
         ORDER BY next_dispatch_at ASC
         LIMIT ?5
       )
       RETURNING id`,
    )
    .bind(claimId, leaseExpiresAt, nowSec, MAX_AUTO_REDISPATCHES, limit)
    .all<{ id: string }>();

  return { claimId, jobIds: res.results.map((r) => r.id) };
}

/**
 * Step 2 — Dispatcher Finalize (only after `JOBS_QUEUE.sendBatch()` succeeds).
 * Guarded by `status = 'dispatching' AND dispatch_claim_id = ?`, so if a Queue consumer
 * already claimed an early-delivered message into `'processing'` or `'completed'`, this
 * update safely affects 0 rows without overwriting consumer state.
 */
export async function finalizeJobDispatched(
  db: D1Database,
  jobId: string,
  claimId: string,
  dispatchAttempts: number,
  nowSec: number,
): Promise<boolean> {
  const nextDispatchAt = nowSec + redispatchBackoffSeconds(dispatchAttempts);
  const res = await db
    .prepare(
      `UPDATE background_jobs
       SET status = 'dispatched',
           last_enqueued_at = ?1,
           next_dispatch_at = ?2,
           dispatch_claim_id = NULL,
           dispatch_lease_expires_at = NULL,
           updated_at = ?1
       WHERE id = ?3 AND dispatch_claim_id = ?4 AND status = 'dispatching'`,
    )
    .bind(nowSec, nextDispatchAt, jobId, claimId)
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

export async function markJobDispatchFailed(
  db: D1Database,
  jobId: string,
  claimId: string,
  dispatchAttempts: number,
  errorCode: string,
  nowSec: number,
): Promise<void> {
  const nextDispatchAt = nowSec + redispatchBackoffSeconds(dispatchAttempts);
  await db
    .prepare(
      `UPDATE background_jobs
       SET status = 'pending',
           last_dispatch_error = ?1,
           next_dispatch_at = ?2,
           dispatch_claim_id = NULL,
           dispatch_lease_expires_at = NULL,
           updated_at = ?3
       WHERE id = ?4 AND dispatch_claim_id = ?5 AND status = 'dispatching'`,
    )
    .bind(errorCode, nextDispatchAt, nowSec, jobId, claimId)
    .run();
}

/**
 * Step 3 — Consumer Atomic Claim.
 * Explicitly accepts `'dispatching'` to handle early Queue delivery race cleanly.
 */
export async function claimJobForConsumer(
  db: D1Database,
  jobId: string,
  nowSec: number,
): Promise<{ job: BackgroundJobRow; attemptId: string } | null> {
  const attemptId = crypto.randomUUID();
  const leaseExpiresAt = nowSec + WORKER_LEASE_SECONDS;

  const row = await db
    .prepare(
      `UPDATE background_jobs
       SET status = 'processing',
           worker_attempt_id = ?1,
           locked_at = ?2,
           lease_expires_at = ?3,
           last_attempt_at = ?2,
           attempts = attempts + 1,
           dispatch_claim_id = NULL,
           dispatch_lease_expires_at = NULL,
           updated_at = ?2
       WHERE id = ?4
         AND (
           (status IN ('pending', 'dispatching', 'dispatched', 'retry') AND next_run_at <= ?2)
           OR (status = 'processing' AND lease_expires_at <= ?2)
         )
       RETURNING id, job_type, dedupe_key, payload_json, status, attempts, max_attempts,
                 dispatch_attempts, worker_attempt_id, dlq_status`,
    )
    .bind(attemptId, nowSec, leaseExpiresAt, jobId)
    .first<BackgroundJobRow>();

  return row ? { job: row, attemptId } : null;
}

/**
 * Step 4 — Consumer Complete (guarded by lease owner `worker_attempt_id`).
 */
export async function completeJob(
  db: D1Database,
  jobId: string,
  attemptId: string,
  nowSec: number,
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE background_jobs
       SET status = 'completed',
           locked_at = NULL,
           lease_expires_at = NULL,
           worker_attempt_id = NULL,
           updated_at = ?1
       WHERE id = ?2 AND worker_attempt_id = ?3 AND status = 'processing'`,
    )
    .bind(nowSec, jobId, attemptId)
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

/**
 * Application-layer failure handler:
 * - Transient (`attempts < max_attempts` and not permanent): sets `'retry'` with backoff -> caller `msg.ack()`s.
 * - Permanent or exhausted: atomically sets `'dead'` + `dlq_status = 'pending'`, then attempts `dlq.send({ jobId })`.
 *   Returns `{ ack: true }` ONLY if D1 persisted the state AND (for dead jobs) DLQ delivery succeeded.
 */
export async function failJobAttempt(
  db: D1Database,
  dlq: { send(msg: JobQueueMessage): Promise<void> },
  job: BackgroundJobRow,
  attemptId: string,
  errorCode: string,
  nowSec: number,
  opts: { permanent?: boolean } = {},
): Promise<{ terminal: boolean; dlqDelivered: boolean; ack: boolean }> {
  const exhausted = opts.permanent === true || job.attempts >= job.max_attempts;

  if (!exhausted) {
    const nextRunAt = nowSec + retryBackoffSeconds(job.attempts);
    await db
      .prepare(
        `UPDATE background_jobs
         SET status = 'retry',
             last_error = ?1,
             next_run_at = ?2,
             next_dispatch_at = ?2,
             locked_at = NULL,
             lease_expires_at = NULL,
             worker_attempt_id = NULL,
             updated_at = ?3
         WHERE id = ?4 AND worker_attempt_id = ?5 AND status = 'processing'`,
      )
      .bind(errorCode, nextRunAt, nowSec, job.id, attemptId)
      .run();
    return { terminal: false, dlqDelivered: false, ack: true };
  }

  // Mark dead with durable DLQ outbox pending.
  await db
    .prepare(
      `UPDATE background_jobs
       SET status = 'dead',
           last_error = ?1,
           dlq_status = 'pending',
           dlq_next_attempt_at = ?2,
           locked_at = NULL,
           lease_expires_at = NULL,
           worker_attempt_id = NULL,
           updated_at = ?2
       WHERE id = ?3 AND worker_attempt_id = ?4 AND status = 'processing'`,
    )
    .bind(errorCode, nowSec, job.id, attemptId)
    .run();

  try {
    await dlq.send({ jobId: job.id });
    await db
      .prepare(
        `UPDATE background_jobs
         SET dlq_status = 'delivered', dlq_delivered_at = ?1, dlq_attempts = dlq_attempts + 1, updated_at = ?1
         WHERE id = ?2 AND status = 'dead'`,
      )
      .bind(nowSec, job.id)
      .run();
    return { terminal: true, dlqDelivered: true, ack: true };
  } catch {
    await db
      .prepare(
        `UPDATE background_jobs
         SET dlq_last_error = 'DLQ_SEND_FAILED',
             dlq_attempts = dlq_attempts + 1,
             dlq_next_attempt_at = ?1,
             updated_at = ?2
         WHERE id = ?3 AND status = 'dead' AND dlq_status = 'pending'`,
      )
      .bind(nowSec + 120, nowSec, job.id)
      .run();
    // Do NOT prematurely ack when DLQ delivery failed — Cron sweep also retries.
    return { terminal: true, dlqDelivered: false, ack: false };
  }
}

/**
 * Cron recovery sweep for dead jobs whose `env.DLQ.send({ jobId })` previously failed.
 */
export async function sweepPendingDlqDeliveries(
  db: D1Database,
  dlq: { send(msg: JobQueueMessage): Promise<void> },
  nowSec: number,
  limit = 10,
): Promise<{ delivered: number; failed: number }> {
  const rows = await db
    .prepare(
      `SELECT id FROM background_jobs
       WHERE status = 'dead' AND dlq_status = 'pending' AND dlq_next_attempt_at <= ?1
       ORDER BY dlq_next_attempt_at ASC LIMIT ?2`,
    )
    .bind(nowSec, limit)
    .all<{ id: string }>();

  let delivered = 0;
  let failed = 0;
  for (const row of rows.results) {
    try {
      await dlq.send({ jobId: row.id });
      await db
        .prepare(
          `UPDATE background_jobs
           SET dlq_status = 'delivered', dlq_delivered_at = ?1, dlq_attempts = dlq_attempts + 1, updated_at = ?1
           WHERE id = ?2 AND status = 'dead' AND dlq_status = 'pending'`,
        )
        .bind(nowSec, row.id)
        .run();
      delivered += 1;
    } catch {
      await db
        .prepare(
          `UPDATE background_jobs
           SET dlq_last_error = 'DLQ_SEND_FAILED', dlq_attempts = dlq_attempts + 1, dlq_next_attempt_at = ?1, updated_at = ?2
           WHERE id = ?3 AND status = 'dead' AND dlq_status = 'pending'`,
        )
        .bind(nowSec + 300, nowSec, row.id)
        .run();
      failed += 1;
    }
  }
  return { delivered, failed };
}
