export const RATE_LIMIT_UPSERT_SQL = `
INSERT INTO rate_limit_buckets (bucket_key, window_start, count, expires_at)
VALUES (?1, ?2, 1, ?3)
ON CONFLICT(bucket_key) DO UPDATE SET
  count        = CASE WHEN rate_limit_buckets.expires_at <= ?2 THEN 1 ELSE rate_limit_buckets.count + 1 END,
  window_start = CASE WHEN rate_limit_buckets.expires_at <= ?2 THEN ?2 ELSE rate_limit_buckets.window_start END,
  expires_at   = CASE WHEN rate_limit_buckets.expires_at <= ?2 THEN ?3 ELSE rate_limit_buckets.expires_at END
WHERE rate_limit_buckets.expires_at <= ?2 OR rate_limit_buckets.count < ?4
RETURNING count, window_start, expires_at;
`.trim();

export type RateLimitOutcome =
  | { allowed: true; count: number; windowStart: number; expiresAt: number }
  | { allowed: false; reason: "RATE_LIMITED" | "QUOTA_DEGRADED" };

/**
 * Authoritative D1 rate-limit check using atomic window rollover.
 * Fails closed (`QUOTA_DEGRADED`) on D1 errors; never bypasses.
 */
export async function consumeRateLimitBucket(
  db: D1Database,
  bucketKey: string,
  nowSec: number,
  windowSec: number,
  limit: number,
): Promise<RateLimitOutcome> {
  try {
    const expiresAt = nowSec + windowSec;
    const row = await db
      .prepare(RATE_LIMIT_UPSERT_SQL)
      .bind(bucketKey, nowSec, expiresAt, limit)
      .first<{ count: number; window_start: number; expires_at: number }>();

    if (!row) {
      return { allowed: false, reason: "RATE_LIMITED" };
    }
    return {
      allowed: true,
      count: Number(row.count),
      windowStart: Number(row.window_start),
      expiresAt: Number(row.expires_at),
    };
  } catch {
    return { allowed: false, reason: "QUOTA_DEGRADED" };
  }
}
