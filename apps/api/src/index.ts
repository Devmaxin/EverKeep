import { Hono } from "hono";
import { authRoutes } from "./auth/routes";
import { beneficiaryProfileRoutes } from "./beneficiaries/profileRoutes";
import { emailRoutes } from "./email/routes";
import { vaultRoutes } from "./indexer/routes";
import { checkInRoutes } from "./relayer/routes";
import { notificationRoutes } from "./notifications/routes";
import { dispatchBackgroundJob } from "./jobs/dispatcher";
import {
  claimDueJobsForDispatch,
  claimJobForConsumer,
  completeJob,
  failJobAttempt,
  finalizeJobDispatched,
  markJobDispatchFailed,
  sweepPendingDlqDeliveries,
} from "./jobs/ledger";
import { scanDeadlinesForReminders } from "./jobs/reminders";
import { runSafeRetentionCleanup } from "./jobs/retention";
import { logEvent } from "./ops/logger";
import { consumeDailyQuota } from "./ops/quotas";
import { JobExecutionError } from "./relayer/executor";
import { assertChain97, isValidJobQueueMessage, type Env, type JobQueueMessage } from "./env";

export const app = new Hono<{ Bindings: Env }>();

function errorEnvelope(code: string, message: string, requestId: string) {
  return { error: { code, message, requestId } };
}

// Fail-closed Chain 97 guard on every HTTP invocation.
app.use("*", async (c, next) => {
  try {
    assertChain97(c.env.CHAIN_ID);
  } catch {
    const requestId = crypto.randomUUID();
    return c.json(
      errorEnvelope("VALIDATION_ERROR", "Backend misconfigured: Chain ID 97 required.", requestId),
      500,
    );
  }
  await next();
});

// M1 baseline health endpoint (public, zero secrets exposed).
app.get("/api/v1/health", (c) => {
  const chainId = assertChain97(c.env.CHAIN_ID);
  return c.json({ status: "ok", chainId });
});

// M2 authentication, session, CSRF, and identity routes.
app.route("/", authRoutes);

// M3 encrypted email, beneficiary verification, wallet-challenge, and webhook routes.
app.route("/", emailRoutes);

// Phase 4B owner-scoped beneficiary profile and encrypted personal-message routes.
app.route("/", beneficiaryProfileRoutes);

// M4 vault discovery, concrete-ABI sync, readiness, and independent tx tracking routes.
app.route("/", vaultRoutes);

// M5 check-in relayer and history routes.
app.route("/", checkInRoutes);

// M8.9 owner-scoped notification centre routes.
app.route("/", notificationRoutes);

app.notFound((c) => {
  const requestId = crypto.randomUUID();
  return c.json(errorEnvelope("NOT_FOUND", "Route not found.", requestId), 404);
});

app.onError((_err, c) => {
  const requestId = crypto.randomUUID();
  // Never leak stack traces, internal paths, or secrets in HTTP responses.
  return c.json(errorEnvelope("INTERNAL_ERROR", "Unexpected server error.", requestId), 500);
});

/**
 * Everkeep Worker entrypoint: HTTP API, Cron dispatcher (<= 3 triggers, dispatch-only),
 * and Queue consumer (validates strict `{ jobId }` payload shape and dispatches claimed
 * jobs to authoritative D1 job handlers with retry/DLQ lifecycle).
 */
const worker: ExportedHandler<Env, JobQueueMessage> = {
  fetch(request, env, ctx) {
    return app.fetch(request, env, ctx);
  },

  async scheduled(controller, env, _ctx) {
    assertChain97(env.CHAIN_ID);
    const nowSec = Math.floor(Date.now() / 1000);

    // Cron triggers are lightweight dispatchers ONLY (10 ms CPU budget).
    if (controller.cron === "*/5 * * * *") {
      await sweepPendingDlqDeliveries(env.DB, env.DLQ, nowSec, 10);
      const { claimId, jobIds } = await claimDueJobsForDispatch(env.DB, nowSec, 20);
      if (jobIds.length > 0) {
        const quota = await consumeDailyQuota(env.DB, env, "queue_ops", nowSec, jobIds.length);
        if (!quota.allowed) {
          for (const jobId of jobIds) {
            await markJobDispatchFailed(env.DB, jobId, claimId, 1, quota.reason ?? "QUEUE_QUOTA_DEFERRED", nowSec);
          }
          logEvent("warn", "queue_dispatch_quota_deferred", { reason: quota.reason, count: jobIds.length });
          return;
        }
        try {
          await env.JOBS_QUEUE.sendBatch(jobIds.map((jobId) => ({ body: { jobId } })));
          for (const jobId of jobIds) {
            await finalizeJobDispatched(env.DB, jobId, claimId, 1, nowSec);
          }
          logEvent("info", "queue_dispatch_sent", { count: jobIds.length });
        } catch {
          for (const jobId of jobIds) {
            await markJobDispatchFailed(env.DB, jobId, claimId, 1, "QUEUE_SEND_FAILED", nowSec);
          }
          logEvent("error", "queue_dispatch_failed", { count: jobIds.length });
        }
      }
      return;
    }

    if (controller.cron === "*/15 * * * *") {
      const scan = await scanDeadlinesForReminders(env.DB, nowSec);
      if (scan.jobIds.length > 0) {
        const quota = await consumeDailyQuota(env.DB, env, "queue_ops", nowSec, scan.jobIds.length);
        if (quota.allowed) {
          try {
            await env.JOBS_QUEUE.sendBatch(scan.jobIds.map((jobId) => ({ body: { jobId } })));
          } catch {
            // Durable background_jobs rows remain recoverable by the */5 dispatcher.
          }
        }
      }
      logEvent("info", "cron_reminders_scanned", {
        remindersQueued: scan.remindersQueued,
        eligibleForDisplay: scan.eligibleForDisplay,
      });
      return;
    }

    const notifDays = Number(env.RETENTION_NOTIFICATION_DAYS) || 30;
    const cleanup = await runSafeRetentionCleanup(env.DB, nowSec, { notificationRetentionDays: notifDays });
    logEvent("info", "cron_tick_hourly", { cron: controller.cron, ...cleanup });
  },

  async queue(batch, env, _ctx) {
    assertChain97(env.CHAIN_ID);
    const nowSec = Math.floor(Date.now() / 1000);

    for (const msg of batch.messages) {
      if (!isValidJobQueueMessage(msg.body)) {
        // Drop malformed/non-allowlisted Queue payloads safely.
        msg.ack();
        console.warn(JSON.stringify({ event: "queue_invalid_payload_dropped", id: msg.id }));
        continue;
      }

      let claimed;
      try {
        claimed = await claimJobForConsumer(env.DB, msg.body.jobId, nowSec);
      } catch {
        // D1 unreachable: do NOT ack — let Cloudflare transport retry / DLQ handle it.
        msg.retry();
        continue;
      }

      if (!claimed) {
        // Duplicate, already claimed, or already terminal -> safe no-op ack.
        msg.ack();
        continue;
      }

      try {
        await dispatchBackgroundJob(env.DB, env, claimed.job, nowSec);
        const completed = await completeJob(env.DB, claimed.job.id, claimed.attemptId, nowSec);
        if (!completed) {
          // Stale worker whose lease was reclaimed by another worker MUST NOT acknowledge the job.
          logEvent("warn", "queue_stale_completion_skipped", {
            jobId: claimed.job.id,
            jobType: claimed.job.job_type,
          });
          continue;
        }
        msg.ack();
      } catch (err) {
        const errorCode = err instanceof JobExecutionError ? err.code : "HANDLER_ERROR";
        const permanent = err instanceof JobExecutionError ? err.permanent : false;
        logEvent(permanent ? "error" : "warn", "queue_job_failed", {
          jobId: claimed.job.id,
          jobType: claimed.job.job_type,
          errorCode,
          permanent,
          attempt: claimed.job.attempts,
        });
        const res = await failJobAttempt(env.DB, env.DLQ, claimed.job, claimed.attemptId, errorCode, nowSec, {
          permanent,
        });
        if (res.ack) msg.ack();
        else msg.retry();
      }
    }
  },
};

export default worker;
