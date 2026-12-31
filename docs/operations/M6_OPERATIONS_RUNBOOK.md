# Everkeep M6 — Operations, Reliability & Recovery Runbook

Target network: **BNB Smart Chain Testnet (Chain ID 97)** · Budget: **₦0 / $0 (Cloudflare Free Tier)**

---

## 1. Free-Tier Quotas & Soft Caps (`usage_counters`)

Authoritative daily soft caps are enforced atomically in D1 `usage_counters` (never in-memory counters):

| Metric | Env Var | Default Daily Soft Cap | Behaviour When Reached |
|---|---|---|---|
| Queue operations | `QUEUE_OPS_SOFT_CAP_DAILY` | `6,000` (vs 10,000 Free limit) | Cron defers batch; durable `background_jobs` stay pending |
| D1 writes | `D1_WRITES_SOFT_CAP_DAILY` | `70,000` (vs 100,000 Free limit) | Operational quota guard |
| Resend emails | `RESEND_EMAILS_SOFT_CAP_DAILY` | `80` (vs 100 Free limit) | `notification_attempts` marked `quota_deferred`; retried later |

If D1 cannot be verified, `consumeDailyQuota()` fails closed with `QUOTA_DEGRADED`.

Existing M1/M2 authentication rate limits (`rate_limit_buckets`) are unchanged and not duplicated.

---

## 2. Privacy-Safe Structured Logging

All Worker log entries go through `logEvent()` in `apps/api/src/ops/logger.ts`. Prohibited keys (`email`, `to`, `privateKey`, `relayerPrivateKey`, `signature`, `rawTx`, `rawTxHex`, `ciphertext`, `token`, `authorization`, `cookie`, `balance`, `handle`, `secret`) are automatically redacted to `[REDACTED]`.

Key events to monitor:
- `queue_dispatch_sent` / `queue_dispatch_quota_deferred` / `queue_dispatch_failed`
- `queue_stale_completion_skipped` — stale worker skipped `msg.ack()` after losing its lease
- `queue_job_failed` — includes `jobId`, `jobType`, `errorCode`, `permanent`, `attempt`
- `cron_reminders_scanned` — `remindersQueued`, `eligibleForDisplay`
- `cron_tick_hourly` — retention cleanup counts

---

## 3. Recovery Procedures

### Stuck Jobs
1. Query `SELECT id, job_type, status, attempts, lease_expires_at, last_error FROM background_jobs WHERE status = 'processing' AND lease_expires_at <= unixepoch();`
2. The `*/5` Cron dispatcher automatically reclaims expired `processing` leases via `claimDueJobsForDispatch()`.

### DLQ Growth & Safe Replay
1. Inspect dead jobs: `SELECT id, job_type, last_error, dlq_status, dlq_attempts FROM background_jobs WHERE status = 'dead' ORDER BY updated_at DESC LIMIT 50;`
2. Verify root cause is resolved before replaying. **Never blindly replay `UNSUPPORTED_JOB_TYPE` or `INVALID_PAYLOAD`.**
3. Replay only safe transient/fixed jobs by resetting `status = 'pending', attempts = 0, next_run_at = unixepoch(), next_dispatch_at = unixepoch(), dlq_status = 'none'` for the specific `id`.

### Failed / Deferred Notifications
1. Query `SELECT id, vault_id, template, status, attempts, last_error FROM notification_attempts WHERE status IN ('failed','quota_deferred') ORDER BY scheduled_for DESC LIMIT 50;`
2. `quota_deferred` rows automatically retry via `background_jobs` backoff once the UTC daily Resend cap resets.

### Relayer Transaction Investigation & Mempool Visibility Limitation
1. Query `SELECT id, eoa_nonce, tx_hash, status, status_reason, replaced_by_tx_hash, wiped_at, created_at FROM relayer_transactions WHERE status IN ('signed','broadcasting','submitted') ORDER BY created_at ASC;`
2. **Mempool Visibility Limitation:** Elapsed time alone (e.g., > 600s) is **NOT** definitive proof that a transaction has dropped from the BSC testnet mempool. `reconcileRelayerTransaction()` keeps status `'pending'` and preserves `raw_tx_ciphertext` until an on-chain receipt confirms/reverts, the relayer EOA nonce advances (`replaced`), or an explicit `replacedByTxHash` is recorded.
3. Never overwrite or delete `raw_tx_ciphertext` while status is `'signed'`, `'broadcasting'`, or `'submitted'`.

---

## 4. Retention Policies (`apps/api/src/jobs/retention.ts`)

Executed safely on the hourly Cron trigger:
- Terminal `notification_attempts`: `stale_cancelled` deleted after `7` days; `sent` / `failed` / `suppressed` deleted after `RETENTION_NOTIFICATION_DAYS` (`30` days default).
- Terminal `background_jobs`: `completed` deleted after `14` days; `dead` (with `dlq_status = 'delivered'`) deleted after `30` days.
- **Never deleted:** non-terminal jobs, `dlq_status = 'pending'` dead jobs, queued/sending/quota_deferred notifications, any job linked to an active `relayer_transactions` row, `relayer_transactions`, `check_in_records`, `blockchain_events`, or `audit_events`.

---

## 5. Local Backup & Restore vs Cloudflare Production D1

Use `scripts/ops/backup-verify-local-d1.mjs` to export a consistent local SQLite snapshot via `VACUUM INTO`, verify its SHA-256 checksum and `PRAGMA integrity_check`, restore it into a separate disposable local DB, verify all 26 tables and row counts, and confirm the original DB SHA-256 is unchanged.

**Production Cloudflare D1 Difference:** Local SQLite file export (`VACUUM INTO`) only verifies local development databases. In Cloudflare production (once provisioned and approved), use `wrangler d1 export <db> --remote --output=...` and Cloudflare D1 Time Travel (available on Free tier with 7-day window; verify current Cloudflare plan limits before relying on it).
