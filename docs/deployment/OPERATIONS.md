# Everkeep Production Operations & Runbook

Target network: **BNB Smart Chain Testnet (Chain ID `97`)** · Hosting: **Cloudflare Free Tier**

> Never print, log, commit, or store secret values, private keys, or production database exports in Git.

---

## 1. Deployed Infrastructure

| Component | Name / URL | Configuration Source |
|---|---|---|
| **Frontend (Pages)** | Project `everkeep` · `https://everkeep-63b.pages.dev` (branch `main`, `uses_functions: true`) | `apps/web/dist` + `functions/api/[[path]].ts` |
| **API Proxy** | Same-origin `/api/*` via Cloudflare Pages Function Service Binding | `functions/api/[[path]].ts` |
| **Backend API Worker** | `everkeep-api-production` · `https://everkeep-api-production.emaximuse90.workers.dev` | `apps/api/wrangler.toml` (`[env.production]`) |
| **Production D1 Database** | Binding `DB` · `everkeep-db-production` (`0c5cbec6-7fd5-437b-8e4f-6ab37e2677bf`) | `apps/api/drizzle/` (`0000`–`0002`) |
| **Queues** | `JOBS_QUEUE` (`everkeep-jobs-production`) · `DLQ` (`everkeep-jobs-dlq-production`) | `apps/api/wrangler.toml` |
| **Edge Rate Limiter** | `EDGE_RATE_LIMITER` (`namespace_id = "1003"`) | `apps/api/wrangler.toml` |
| **Cron Triggers** | `*/5 * * * *` (dispatch/DLQ), `*/15 * * * *` (reminders), `0 * * * *` (retention) | `apps/api/wrangler.toml` |

---

## 2. Environment Variables & Secrets (Names Only)

**Non-secret vars (`[env.production.vars]`):**
- `ENVIRONMENT = "production"`, `CHAIN_ID = "97"`
- `BSC_TESTNET_RPC_PRIMARY`, `BSC_TESTNET_RPC_FALLBACK`
- `FACTORY_ADDRESS`, `CUSDC_MOCK_ADDRESS`, `USDC_MOCK_ADDRESS`
- `MAX_CHECK_IN_SIG_LIFETIME_SECONDS`, `QUEUE_OPS_SOFT_CAP_DAILY`, `D1_WRITES_SOFT_CAP_DAILY`, `RESEND_EMAILS_SOFT_CAP_DAILY`, `RETENTION_NOTIFICATION_DAYS`, `MAX_REORG_SEARCH_DEPTH`
- `CURRENT_EMAIL_KEY_VERSION`, `CURRENT_VERIF_TOKEN_ENC_KEY_VERSION`, `CURRENT_HMAC_KEY_VERSION`
- **Deployment caveat — `APP_ORIGIN`:** `APP_ORIGIN = "https://everkeep-63b.pages.dev"` is configured on the **live** Worker but is **not** currently listed in `apps/api/wrangler.toml`. Always deploy with **`--keep-vars`** until `APP_ORIGIN` (and optionally `CURRENT_MESSAGE_KEY_VERSION = "1"`) are added to `[env.production.vars]`.

**Production Worker secret names (`secret_text` — values never stored in repo):**
- `EMAIL_ENCRYPTION_KEY_V1`
- `EMAIL_HMAC_KEY_V1`
- `VERIF_TOKEN_ENC_KEY_V1`
- `RATE_LIMIT_IP_KEY`
- **`MESSAGE_ENCRYPTION_KEY_V1`** — dedicated 32-byte (64 hex char) AES-256-GCM key for beneficiary names and personal messages. Required for all Phase 4B profile/message writes; never reuse email keys.

**Deferred (not provisioned):** `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `RESEND_WEBHOOK_SECRET`. Outbound email delivery is not configured or operational.

---

## 3. Health Checks

Verify both direct Worker and Pages Service Binding proxy after any deployment:

```text
GET https://everkeep-api-production.emaximuse90.workers.dev/api/v1/health
  -> 200 {"status":"ok","chainId":97}

GET https://everkeep-63b.pages.dev/api/v1/health
  -> 200 {"status":"ok","chainId":97}

GET https://everkeep-63b.pages.dev/api/v1/vaults/mine/beneficiaries
  -> 401 UNAUTHENTICATED (confirms auth guard is active)

GET https://everkeep-63b.pages.dev/api/v1/vaults/mine/beneficiaries/smoke-check/profile
  -> 401 UNAUTHENTICATED (confirms Phase 4B route is live & guarded)
```

---

## 4. Backup, Migration & Deployment Procedures

*(Run only when explicitly authorized and authenticated to the production Cloudflare account.)*

1. **Back up production D1 (keep file local and gitignored):**
   ```powershell
   apps\api\node_modules\.bin\wrangler.cmd d1 export everkeep-db-production --remote --output=everkeep-prod-backup.sql --config apps\api\wrangler.toml
   ```
   *(Files matching `/everkeep-prod-*.sql` are gitignored.)*
2. **Apply pending forward-only D1 migrations (`apps/api/drizzle/`):**
   ```powershell
   apps\api\node_modules\.bin\wrangler.cmd d1 migrations apply DB --remote --env production --config apps\api\wrangler.toml
   ```
   Current applied migrations: `0000_initial_schema.sql`, `0001_notification_read_and_delivery.sql`, `0002_beneficiary_profiles_and_messages.sql`.
3. **Provision or rotate `MESSAGE_ENCRYPTION_KEY_V<n>` (never echo or commit):**
   ```powershell
   apps\api\node_modules\.bin\wrangler.cmd secret put MESSAGE_ENCRYPTION_KEY_V1 --env production --config apps\api\wrangler.toml
   ```
   Key rotation requires keeping older `MESSAGE_ENCRYPTION_KEY_V<n>` secrets active until all rows referencing that version are re-encrypted. (A batch re-encryption runner is not yet implemented.)
4. **Deploy API Worker (preserving live `APP_ORIGIN`):**
   ```powershell
   apps\api\node_modules\.bin\wrangler.cmd deploy --env production --keep-vars --config apps\api\wrangler.toml
   ```
5. **Build and deploy frontend to Cloudflare Pages:**
   ```powershell
   npm --prefix apps/web run build
   apps\api\node_modules\.bin\wrangler.cmd pages deploy apps\web\dist --project-name everkeep --branch main
   ```

---

## 5. Free-Tier Quotas, Logging & Recovery

### Daily Soft Caps (`usage_counters`)
| Metric | Env Var | Default Soft Cap | Behaviour When Reached |
|---|---|---|---|
| Queue operations | `QUEUE_OPS_SOFT_CAP_DAILY` | `6,000` | Cron defers batch; durable `background_jobs` remain pending. |
| D1 writes | `D1_WRITES_SOFT_CAP_DAILY` | `70,000` | Operational quota guard. |
| Resend emails | `RESEND_EMAILS_SOFT_CAP_DAILY` | `80` | `notification_attempts` marked `quota_deferred` (email currently not configured). |

If D1 cannot be verified, `consumeDailyQuota()` fails closed (`QUOTA_DEGRADED`).

### Privacy-Safe Structured Logging
`logEvent()` in `apps/api/src/ops/logger.ts` automatically redacts prohibited keys (`email`, `to`, `privateKey`, `relayerPrivateKey`, `signature`, `rawTx`, `rawTxHex`, `ciphertext`, `token`, `authorization`, `cookie`, `balance`, `handle`, `secret`).

### Queue / DLQ Recovery
- Expired `processing` leases are reclaimed automatically by the `*/5` Cron dispatcher.
- Inspect dead jobs: `SELECT id, job_type, last_error, dlq_status, dlq_attempts FROM background_jobs WHERE status = 'dead' ORDER BY updated_at DESC LIMIT 50;`
- **Never** blindly replay `UNSUPPORTED_JOB_TYPE` or `INVALID_PAYLOAD`.

### Retention Cleanup (`apps/api/src/jobs/retention.ts`)
Hourly Cron removes only eligible terminal records (`stale_cancelled` notifications after `7` days; `sent`/`failed`/`suppressed` after `RETENTION_NOTIFICATION_DAYS`; `completed` jobs after `14` days; DLQ-delivered `dead` jobs after `30` days). Active jobs, pending DLQ jobs, `relayer_transactions`, `check_in_records`, `blockchain_events`, and `audit_events` are never deleted.

### Local D1 Backup Verification
For local SQLite development snapshots only, run `node scripts/ops/backup-verify-local-d1.mjs`. Production Cloudflare D1 backups use `wrangler d1 export --remote` and Cloudflare D1 Time Travel (check current plan retention window).

### Operational Caveat: Live RPC Dependency
All six beneficiary mutation endpoints verify live Chain 97 `FamilyVault.status()` and **fail closed with `503`** if both primary and fallback BSC Testnet RPC endpoints are unavailable.
