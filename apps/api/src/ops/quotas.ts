import type { Env } from "../env";

export type QuotaMetric = "queue_ops" | "d1_writes" | "resend_emails";

export const DEFAULT_DAILY_SOFT_CAPS: Record<QuotaMetric, number> = {
  queue_ops: 6_000,
  d1_writes: 70_000,
  resend_emails: 80,
};

export function resolveDailySoftCap(env: Env, metric: QuotaMetric): number {
  const raw =
    metric === "queue_ops"
      ? env.QUEUE_OPS_SOFT_CAP_DAILY
      : metric === "d1_writes"
        ? env.D1_WRITES_SOFT_CAP_DAILY
        : env.RESEND_EMAILS_SOFT_CAP_DAILY;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed > 0) return parsed;
  return DEFAULT_DAILY_SOFT_CAPS[metric];
}

export function utcDayKey(nowSec: number): string {
  return new Date(nowSec * 1000).toISOString().slice(0, 10);
}

/**
 * Validates `APP_ORIGIN` and builds the email verification base URL.
 * Fails closed if unset or malformed (requires HTTPS, except localhost/127.0.0.1 in `local`).
 * Never falls back to a hardcoded `https://everkeep.local` placeholder.
 */
export function resolveVerifyBaseUrl(env: Env, override?: string): string {
  const candidate = (override ?? env.APP_ORIGIN ?? "").trim();
  if (!candidate) {
    throw new Error("APP_ORIGIN is not configured");
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("APP_ORIGIN is not a valid URL");
  }
  const isLocalHost = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  const allowHttp = env.ENVIRONMENT === "local" && isLocalHost;
  if (parsed.protocol !== "https:" && !(allowHttp && parsed.protocol === "http:")) {
    throw new Error("APP_ORIGIN must use HTTPS (HTTP allowed only for localhost in local environment)");
  }
  const cleanOrigin = `${parsed.protocol}//${parsed.host}`;
  return `${cleanOrigin}/verify-email`;
}

export interface QuotaOutcome {
  allowed: boolean;
  count: number;
  limit: number;
  reason?: "QUOTA_EXCEEDED" | "QUOTA_DEGRADED";
}

/**
 * Atomic D1 daily soft-cap enforcement backed by `usage_counters`.
 * Never uses in-memory counters as authoritative state.
 * Fails closed (`reason: "QUOTA_DEGRADED"`) whenever D1 cannot be verified.
 */
export async function consumeDailyQuota(
  db: D1Database,
  env: Env,
  metric: QuotaMetric,
  nowSec: number,
  amount = 1,
): Promise<QuotaOutcome> {
  const limit = resolveDailySoftCap(env, metric);
  const delta = Math.max(1, Math.trunc(amount));
  const bucketKey = `${metric}:${utcDayKey(nowSec)}`;

  try {
    const row = await db
      .prepare(
        `INSERT INTO usage_counters (bucket_key, count, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT (bucket_key) DO UPDATE SET
           count = usage_counters.count + ?2,
           updated_at = ?3
         WHERE usage_counters.count + ?2 <= ?4
         RETURNING count`,
      )
      .bind(bucketKey, delta, nowSec, limit)
      .first<{ count: number }>();

    if (!row) {
      const existing = await db
        .prepare(`SELECT count FROM usage_counters WHERE bucket_key = ?1 LIMIT 1`)
        .bind(bucketKey)
        .first<{ count: number }>();
      return {
        allowed: false,
        count: Number(existing?.count ?? limit),
        limit,
        reason: "QUOTA_EXCEEDED",
      };
    }

    return { allowed: true, count: Number(row.count), limit };
  } catch {
    return { allowed: false, count: 0, limit, reason: "QUOTA_DEGRADED" };
  }
}
