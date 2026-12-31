# Everkeep — Stage 2: Backend Architecture & Infrastructure Design (Zero-Cost Cloudflare Edition)

**Document Status:** Corrected Pre-M1 Architecture Proposal for Independent Review (**NOT implemented**; zero source code, zero contracts modified, zero databases/accounts created, zero deployments, zero wallet interactions).  
**Infrastructure Budget:** **₦0 / $0** (strict free-tier-only design; no paid VPS, no paid database, no paid RPC, no automatic billing, no pay-as-you-go, no automatic upgrades).  
**Target Network:** BNB Smart Chain Testnet — Chain ID `97` (mainnet strictly out of scope).

## Anchored Product & Contract Facts (Immutable)
- **VaultFactory:** `0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94` (deployment tx `0x19c87b9aeea96b2a491e926a68a2ab4d747a21fe3060c30c8b6b11c2cd78cc46`, block `#150650091`)
- **cUSDCMock (ERC-7984):** `0xbD875FBC6048461f703691793049Da082CeF9e78` (`decimals = 6`, `confidentialProtocolId = 10001`, `rate = 1`)
- **USDCMock (ERC-20 underlying):** `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`
- **Zama Relayer (testnet):** `https://relayer.testnet.zama.org`
- **Outstanding live gates:** BscScan source verification, live `FamilyVault` creation, and `VAL-T01`–`VAL-T04`.
- **Product rules:** One non-upgradeable dedicated `FamilyVault` per owner wallet; max `5` beneficiaries; reserve default `70%` (`10%`–`90%`, future deposits only); check-in interval default `14` days (`7`–`90` days); grace period default `7` days (`3`–`30` days); permissionless atomic succession when eligible and not paused; public beneficiary wallet addresses on-chain; encrypted off-chain beneficiary emails; owner & beneficiary email verification required before activation; separate owner-only pause flags (`deposits`, `withdrawals`, `succession`); paused vaults reject callback deposits.

---

## 1. Verified Cloudflare & Resend Free-Tier Limits

Verified against official documentation (`2026-12-26`). Free-tier limits carry no SLA and may change; zero paid upgrades are enabled.

| Component | Selected Service | Verified Free-Tier / Execution Limits | Architectural Implication |
|---|---|---|---|
| **Frontend** | **Cloudflare Pages Free** | Unlimited static bandwidth/requests on free plan (monthly build cap applies) | Hosts SPA + thin Pages Function `/api/*` Service Binding proxy |
| **HTTP API & Cron** | **Hono (TypeScript) on Workers Free** | `100,000` req/day · **`10 ms` CPU time/invocation** (HTTP & Cron) · `128 MB` memory · `50` subrequests/request · `5` Cron Triggers/account (max `3`/Worker) | Keep HTTP and Cron handlers small; Cron acts strictly as a lightweight dispatcher |
| **Queue Consumers** | **Cloudflare Queues Free** | `10,000` ops/day (writes + reads + deletes per `64 KB` chunk; retries add reads; DLQ adds writes) · **`24`-hour fixed retention** (`4`-day DLQ retention without consumer) · `128 KB` max msg · **`max_batch_size` up to `100` (default `10`)** · **`max_retries` up to `100` (default `3`)** · **Separate CPU allowance: default `30s` CPU, configurable up to `5 min` (`300,000 ms`), `15 min` wall-clock** | Move heavier async work into Queue consumers. *Verify actual Free-tier Queue consumer CPU allowance empirically in M1 before relying on >`10 ms` CPU.* |
| **Database** | **Cloudflare D1 Free** (Drizzle SQLite/D1) | **`1,000` SQL queries/Worker invocation** (`db.batch()` counts as **`1` query**) · `500 MB` max DB · `5 GB` total free account storage (`10` DBs) · `5,000,000` rows read/day · `100,000` rows written/day · **`7`-day Time Travel** | Authoritative durable state for users, vaults, events, jobs, leases, nonces, and strict quotas |
| **Edge Rate Limiter** | **Workers `[[ratelimits]]` binding** | Included on Workers Free (Wrangler `v4.36.0+`, `period`: `10`s or `60`s); **approximate and location-specific** | Early burst-protection layer only; **never** an authoritative strict quota |
| **Email** | **Resend Free** | `3,000` emails/month · `100` emails/day (midnight UTC reset; hard stop / `429`, zero overage billing) · `Idempotency-Key` (`<= 256` chars, `24`h retention) | Svix-signed webhooks verified on raw body |
| **Confidential SDK** | **`@zama-fhe/sdk@3.10.0` + `@fhevm/sdk@0.13.9`** | Browser-side only (`relayer.testnet.zama.org`) | Workers never run Zama WASM/FHE or hold KMS keys |

---

## 2. Same-Origin Pages + Service Binding Architecture

No authenticated cross-origin API is exposed in local, preview, or production environments.

```mermaid
flowchart LR
  Browser["Owner / Beneficiary Browser + MetaMask"] -->|"1. HTTPS SPA"| Pages["Cloudflare Pages Free (Static SPA)"]
  Browser -->|"2. Same-Origin /api/v1/* + __Host-ek_session + X-CSRF-Token"| PagesFn["3. Pages Function (functions/api/[[path]].ts)"]
  PagesFn -->|"4. Cloudflare Service Binding (env.API.fetch)"| Worker["5. Backend API Worker (Hono + D1 + Queues + Cron)"]
  Browser -->|"Direct Tx & EIP-712 Signs"| Chain["BNB Smart Chain Testnet (Chain 97)"]
  Browser -->|"Client-Side FHE Encrypt/Decrypt"| Zama["Zama Testnet Relayer"]
  Worker -->|"SQL / db.batch()"| D1["Cloudflare D1 Free"]
  Worker -->|"Enqueue { jobId } only"| Queues["Cloudflare Queues Free (everkeep-jobs + DLQ)"]
  Cron["Cron Triggers (<=3, Dispatch Only)"] -->|"Claim & Dispatch"| Worker
  Queues -->|"Bounded Consumer"| Worker
  Worker -->|"Bounded RPC"| Chain
  Worker -->|"Check-In Only Relayer EOA"| Chain
  Worker -->|"Idempotent Emails + Svix Webhooks"| Resend["Resend Free"]
```

1. Browser loads the SPA from the environment's Cloudflare Pages origin.
2. Frontend sends same-origin `fetch('/api/v1/...')` requests with `credentials: 'same-origin'`.
3. Pages Function `functions/api/[[path]].ts` preserves only Cloudflare's trusted `CF-Connecting-IP` (discarding untrusted `X-Forwarded-For` / `X-Real-IP`) and forwards via Service Binding (`env.API.fetch(request)`).
4. Backend Worker handles routing, cookie/CSRF verification, rate limiting, D1 access, and Queue dispatch.
5. Separate `local`, `preview`, and `production` environments each have isolated Pages projects, Service Bindings, D1 databases, Queues (`everkeep-jobs-<env>` / `everkeep-jobs-dlq-<env>`), and Wrangler secrets. Zero cross-origin preview exceptions.

---

## 3. Execution Responsibilities by Invocation Type

| Invocation Type | Permitted Work | Strictly Excluded |
|---|---|---|
| **HTTP Request (`10 ms` CPU)** | Auth, session/CSRF check, validation, D1 CRUD (`db.batch()`), enqueue `{ jobId }`, bounded read-only sync (`13` required RPC calls, max `15` incl. optional reads; no Multicall assumed) | Indexing loops, reorg rebuilds, email sending, relayer broadcast, bulk cleanup, key rotation |
| **Cron Trigger (`10 ms` CPU, `3`/Worker)** | `*/5`: claim due/expired-dispatch `background_jobs` & call `sendBatch` (`{ jobId }` only), seed periodic tick jobs. `*/15`: seed `scan_deadlines_tick`. `0 *`: seed `cleanup_tick` & `health_check_tick`. | `eth_getLogs`, event decoding, email HTTP calls, raw tx signing/broadcast, multi-row deletion loops |
| **Queue Consumer (`30s` default CPU, `<= 15m` wall)** | `index_factory_tick`, `index_vaults_tick`, `reorg_rebuild`, `email_dispatch`, `checkin_relay`, `tx_receipt_monitor`, `cleanup_tick`, `rotate_encryption_keys`, `rotate_hmac_keys`, `health_check_tick` | Unbounded scans, trusting client-submitted tx status, processing unleased jobs |

---

## 4. Durable Background-Job Ledger, Race-Free Handoff & Retry Architecture

**D1 `background_jobs` is the single authoritative source of truth.**

- **Actual Cloudflare Queue message:** strictly **`{ "jobId": "<uuid>" }`** only. Queue messages **never** contain raw owner signatures, encrypted/plaintext signed requests, raw signed transactions, confidential handles, balances/amounts, or allocation BPS.
- **Internal D1 `background_jobs.payload_json`:** non-secret processing identifiers only (`checkInRecordId`, `vaultId`, block ranges, `notificationAttemptId`).

### Legal Job States & Transitions (Lowercase)
`pending` | `dispatching` | `dispatched` | `processing` | `retry` | `completed` | `dead`

### Race-Free Dispatcher ↔ Consumer Handoff (Fixes Early Delivery Race)
The consumer claim SQL **explicitly accepts `'dispatching'`**. If a Queue message arrives **before** the dispatcher finishes transitioning `'dispatching'` → `'dispatched'`, the consumer claims it atomically into `'processing'`, and the dispatcher's subsequent finalize update (guarded by `status = 'dispatching'`) safely affects `0` rows without overwriting `'processing'` or `'completed'`.

**Step 1 — Dispatcher Claim (Cron `*/5`):**
```sql
UPDATE background_jobs
SET status = 'dispatching',
    dispatch_claim_id = ?1,
    dispatch_lease_expires_at = ?2,
    dispatch_attempts = dispatch_attempts + 1,
    updated_at = ?3
WHERE id IN (
  SELECT id FROM background_jobs
  WHERE (
    (status IN ('pending', 'retry') AND next_run_at <= ?3 AND next_dispatch_at <= ?3)
    OR (status = 'dispatching' AND dispatch_lease_expires_at <= ?3)
    OR (status = 'dispatched' AND next_dispatch_at <= ?3)
    OR (status = 'processing' AND lease_expires_at <= ?3)
  )
  ORDER BY next_dispatch_at ASC
  LIMIT 20
)
RETURNING id;
```
**Step 2 — Dispatcher Finalize (only after `QUEUE.sendBatch()` succeeds):**
```sql
UPDATE background_jobs
SET status = 'dispatched',
    last_enqueued_at = ?1,
    next_dispatch_at = ?2,
    dispatch_claim_id = NULL,
    dispatch_lease_expires_at = NULL,
    updated_at = ?1
WHERE id = ?3 AND dispatch_claim_id = ?4 AND status = 'dispatching';
```
After `QUEUE.sendBatch()` succeeds, update matched rows (guarded by `dispatch_claim_id`) to `status = 'dispatched'`, `last_enqueued_at = now`, `next_dispatch_at = now + min(21600s, 120s * 2^(dispatch_attempts - 1))` (capped at max `10` automatic redispatches before ops alert, protecting the Free-tier `10,000` ops/day Queue budget). If `sendBatch()` throws, record redacted `last_dispatch_error` and set `status = 'pending'`, `next_dispatch_at = now + min(21600s, 120s * 2^(dispatch_attempts - 1))` guarded by `dispatch_claim_id`.

**Step 3 — Consumer Atomic Claim (Accepts `'dispatching'`!):**
```sql
UPDATE background_jobs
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
RETURNING *;
```
**Step 4 — Consumer Complete (guarded by lease owner):**
```sql
UPDATE background_jobs
SET status = 'completed',
    locked_at = NULL,
    lease_expires_at = NULL,
    worker_attempt_id = NULL,
    updated_at = ?1
WHERE id = ?2 AND worker_attempt_id = ?3 AND status = 'processing';
```

### Separate Retry Counters & Explicit DLQ Lifecycle
| Layer | Counter / Config | Responsibility |
|---|---|---|
| **Application Retries (D1)** | `background_jobs.attempts` (`max_attempts = 5`) | Tracks logical execution attempts across crashes, transient RPC/email errors, and Cron redispatches |
| **Queue Delivery Retries (Cloudflare)** | `max_retries = 3` (`wrangler.toml`) | Handles transport-level failures when D1 itself is unreachable and consumer cannot safely persist state |

**Exact Consumer Ack / Retry / DLQ Matrix:**
1. **Success:** D1 marked `completed` → call **`msg.ack()`**.
2. **Duplicate / already claimed / already `completed` or `dead`:** Consumer claim returns `0` rows → call **`msg.ack()`** safely (no side effects).
3. **Transient application error (`attempts < max_attempts`):** D1 updated to `status = 'retry'`, `next_run_at = now + min(3600s, 30s * 2^attempts)` → call **`msg.ack()`**. *(Cron re-dispatches when `next_run_at <= now` so D1 controls backoff cleanly without hot-looping Queue retries.)*
4. **Permanent failure or exhausted application retries (`attempts >= max_attempts`):** Inside D1, atomically set `status = 'dead'`, **`dlq_status = 'pending'`**, `dlq_next_attempt_at = now` (guarded by `worker_attempt_id`). Then attempt `env.DLQ.send({ jobId })`:
   - If `env.DLQ.send` **succeeds**: set `dlq_status = 'delivered'`, `dlq_delivered_at = now`, `dlq_attempts = dlq_attempts + 1`, then call **`msg.ack()`**.
   - If `env.DLQ.send` **fails** (or Worker crashes before marking `'delivered'`): record `dlq_last_error`, increment `dlq_attempts`, set `dlq_next_attempt_at = now + backoff`, leave `dlq_status = 'pending'`, and **do NOT prematurely ack** (Cron `*/5` also sweeps `WHERE status = 'dead' AND dlq_status = 'pending' AND dlq_next_attempt_at <= now` to retry `env.DLQ.send({ jobId })`). Duplicate DLQ deliveries are handled idempotently by `{ jobId }`.
5. **D1 unreachable / failed to persist claim or terminal state:** Do **NOT** ack — call **`msg.retry()`**. After Cloudflare's `max_retries = 3` transport retries fail, Cloudflare's configured `dead_letter_queue` routes the message to `everkeep-jobs-dlq`.

- **Queue message expiry (`24`h) durable recovery sequence:** (1) Job exists in D1; (2) its Queue message expires or becomes unavailable; (3) the D1 job remains recoverable (`status = 'dispatched'`, never marked `completed`); (4) Cron `*/5` identifies the eligible job where `next_dispatch_at <= now` and atomically claims it (`'dispatching'`); (5) a fresh `{ "jobId": "<uuid>" }` message is dispatched; (6) a consumer claims the job using lease/ownership rules (`worker_attempt_id`); (7) any duplicate or delayed original message returns `0` rows on atomic claim and is harmlessly `msg.ack()`ed without duplicate side effects; (8) the job reaches a valid terminal state (`completed` or `dead`). Redispatch alone does **not** prove recovery.

---

## 5. Check-In Relayer, Crash-Safe Ciphertext Lifecycle & Transaction Replacement

### Crash-Safe Signed Check-In Ciphertext Lifecycle (8 Exact Steps)
Queue consumption **never** authorizes wiping the encrypted signed request.

1. Queue message `{ "jobId": "<uuid>" }` is received.
2. Consumer **atomically claims** the D1 `background_jobs` row with a lease (`worker_attempt_id`, `lease_expires_at`).
3. Consumer retrieves `signed_checkin_requests` (`status = 'active'`, `sig_ciphertext IS NOT NULL`).
4. Consumer decrypts (`CHECKIN_ENC_KEY_V<n>` + AAD) and revalidates: EIP-712 signature validity, domain/chain `97`, vault/owner association, **`block.timestamp < signature_expiry <= block.timestamp + 900` (`MAX_CHECK_IN_SIG_LIFETIME = 900s`, enforced both in backend and in updated `FamilyVault.sol` source)**, `status === 'active'`, `onchain_nonce === vault_eip712_nonce`, no direct check-in, and acquires `vault_relay_locks` + `relayer_nonce_locks`. *(Note: the already-deployed `VaultFactory` at `0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94` predates the `FamilyVault.sol` source-level expiry fix and remains untouched pending separate deployment approval.)*
5. Consumer constructs and signs the relayer transaction using `RELAYER_PRIVATE_KEY` (never owner key).
6. **Inside one `db.batch()`**, consumer persists encrypted `relayer_transactions` (`status = 'signed'`, `raw_tx_ciphertext/iv/tag`, `eoa_nonce`, `tx_hash`) and updates `check_in_records` (`status = 'signed'`, `tx_hash`).
7. **ONLY AFTER Step 6 succeeds**, consumer wipes the original signed-request ciphertext (`sig_ciphertext = NULL, sig_iv = NULL, sig_tag = NULL, status = 'consumed', wiped_at = now`).
8. If processing fails **before Step 6**, `signed_checkin_requests` remains encrypted and `status = 'active'` for safe retry (subject to expiry and on-chain validity).

**Crash & Edge-Case Handling:**
- **Job or signature expired before Step 6:** Transition `signed_checkin_requests` to `'expired'` + wipe ciphertext; `check_in_records` → `'failed'` (`SIGNATURE_EXPIRED`); job → `'completed'`.
- **Authorization invalid (bad sig / wrong nonce / direct check-in mined):** Transition `signed_checkin_requests` to `'invalidated'` or `'superseded'` + wipe ciphertext; job → `'completed'`.
- **Crash after Step 5 (signed) before Step 6 (persisted):** Nothing was persisted or broadcast. On retry, consumer safely retrieves the intact signed request from Step 3 and re-executes Steps 4–6 under the vault & EOA locks without conflicting EOA nonce reuse.
- **Crash after Step 6 (persisted) before Step 7 (wiped):** On retry, consumer sees `relayer_transactions` already exists for `check_in_record_id` in `status IN ('signed','broadcasting','submitted','confirmed')`. It **skips re-signing**, wipes the leftover `signed_checkin_requests` ciphertext immediately, and proceeds directly to broadcast/reconciliation of the persisted raw tx.
- **Two distinct nonces:** `vault_eip712_nonce` (contract check-in replay protection) vs. `relayer_eoa_nonce` (relayer EOA tx counter).

### Broadcast, Replacement History & Mining-Race Reconciliation
- Broadcast the persisted `raw_tx_ciphertext` (`eth_sendRawTransaction`). Record `'broadcasting'` → `'submitted'`.
- **Configurable RBF policy:** After pending timeout (e.g., `> 120s`) with receipt null, reassess current network fees from RPC/network. **`+15%` is a configurable starting policy, NOT a guaranteed acceptance rule.** Replacement **MUST** reuse the same `eoa_nonce`, preserve the original check-in payload & owner authorization, insert a **new** `relayer_transactions` row, link prior row `status = 'replaced', replaced_by_tx_hash = <newHash>, status_reason = 'rbf_replaced'`, and persist encrypted raw bytes before broadcast.
- **Mining race during replacement preparation:** Reconcile receipts across the **original hash AND every replacement hash**. If the original mines while an unbroadcast replacement exists, mark that replacement **`status = 'superseded'`, `status_reason = 'original_mined'`, wipe its ciphertext (never broadcast!)**, and confirm the mined original hash.
- **Confirmation / failure:** On `status = 1` + `6` confirmations on any hash in the chain, mark confirmed and wipe all remaining raw-tx ciphertexts. On `'replaced'`, `'superseded'`, `'confirmed'`, or `'failed'`, `raw_tx_ciphertext`, `raw_tx_iv`, and `raw_tx_tag` **must** be wiped (`NULL`, `wiped_at` set) inside the status-transition `db.batch()`. Only `'signed'`, `'broadcasting'`, and `'submitted'` retain recoverable raw-tx ciphertext. Never reassign an unresolved `eoa_nonce` to a different logical job.

---

## 6. Blockchain Event Indexing, Reorg Recovery & D1 Atomicity

- **Bounds:** `<= 500` blocks/batch (`factory:97` starting `#150650091`, per-vault `vault:<addr>`). `4,000 ms` RPC timeout with fallback (`bsc-testnet-dataseed.bnbchain.org` → `bsc-testnet-rpc.publicnode.com`).
- **Emitted Events:** `VaultFactory.VaultCreated` + `10` emitted `FamilyVault` events (`VaultActivated`, `DepositAccepted`, `AvailableWithdrawn`, `ReserveUpdated`, `ScheduleUpdated`, `PauseFlagUpdated`, `CheckedIn`, `BeneficiariesProposed`, `BeneficiariesConfirmed`, `SuccessionExecuted`). `DirectDepositsReconciled` is **never** indexed (Option A).
- **Exact Allowlisted Fields in `blockchain_events.payload_sanitized`:**
  - `VaultFactory.VaultCreated`: `{ eventName, owner, vault, vaultIndex }`
  - `FamilyVault.VaultActivated`: `{ eventName, vault, timestamp }`
  - `FamilyVault.DepositAccepted`: `{ eventName, vault, sender, timestamp }` *(NO amounts, NO handles!)*
  - `FamilyVault.AvailableWithdrawn`: `{ eventName, vault, recipient, timestamp }` *(NO amounts, NO handles!)*
  - `FamilyVault.ReserveUpdated`: `{ eventName, vault, reserveBps }`
  - `FamilyVault.ScheduleUpdated`: `{ eventName, vault, intervalSeconds, graceSeconds, deadlineAt }`
  - `FamilyVault.PauseFlagUpdated`: `{ eventName, vault, flagName, paused }`
  - `FamilyVault.CheckedIn`: `{ eventName, vault, nonce, deadlineAt, mode }`
  - `FamilyVault.BeneficiariesProposed`: `{ eventName, vault, proposalId, count }` *(NO allocation BPS, NO encrypted payloads!)*
  - `FamilyVault.BeneficiariesConfirmed`: canonical raw decoded event matching `IFamilyVault.sol`:
    ```json
    {
      "eventName": "BeneficiariesConfirmed",
      "vault": "0x...",
      "proposalId": "1",
      "count": 2,
      "wallets": ["0x...", "0x..."]
    }
    ```
    *(Lowercase public beneficiary wallet addresses only — NO allocation BPS, NO handles! Any API/projection field named `beneficiaryCount` is a **derived field** computed from the array/DB, not a raw event field.)*
  - `FamilyVault.SuccessionExecuted`: `{ eventName, vault, executor, recipientCount, timestamp }` *(NO payout amounts, NO handles!)*
  - **Strictly prohibited in `payload_sanitized`:** plaintext token amounts, balances, allocation BPS, confidential handles, decrypted confidential values, and raw confidential SDK payloads.
- **Concrete `FamilyVault` ABI Requirement & Individual Beneficiary On-Chain Confirmation:**
  1. **Exact contract interface & ABI source (`contracts/interfaces/IFamilyVault.sol`, `contracts/FamilyVault.sol`):**
     - Declared in `IFamilyVault.sol`: `event BeneficiariesConfirmed(uint64 indexed proposalId, uint256 count, address[] wallets)` (`IFamilyVault.sol:54`, `FamilyVault.sol:392`), plus read-only views `status()`, `owner()`, `factory()`, `deadline()`, `beneficiaryCount()`, `getBeneficiaries()`, `pendingExists()`, `pendingValidityHandle()`, `allocationHandle(uint256)`, `protectedHandle()`, and `availableHandle()`.
     - Generated from public state variables in `FamilyVault.sol` (**NOT** declared in `IFamilyVault.sol`): `proposalId()`, `intervalSeconds()`, `graceSeconds()`, `reserveBps()`, `lastCheckIn()`, `nonce()`, `depositsPaused()`, `withdrawalsPaused()`, `successionPaused()`, and `MAX_CHECK_IN_SIG_LIFETIME()`.
     - The backend **MUST** load the compiled concrete **`FamilyVault` ABI** whenever reading getters not declared in `IFamilyVault.sol`.
     - Note: `proposeBeneficiaries` writes exclusively to `_pending` and never mutates `_beneficiaries` until `confirmBeneficiaries` verifies the KMS proof and replaces `_beneficiaries` atomically. There is no per-beneficiary on-chain mapping; confirmation is derived strictly from the confirmed `wallets` array.
  2. **Independent Chain `97` read-only verification:** A `BeneficiariesConfirmed` log is only projected into `beneficiaries` after reaching **`>= 6` confirmations**. Before updating D1 (both in `index_vaults_tick` / `reorg_rebuild` and `POST /api/v1/vaults/mine/sync`), the Worker calls `FamilyVault.getBeneficiaries()` (using `getBeneficiaries().length` rather than calling `beneficiaryCount()` redundantly), `proposalId()`, and `status()` on Chain `97` and verifies that `getBeneficiaries().length` is in `1..5` and that the lowercase `getBeneficiaries()` array equals the latest canonical confirmed `BeneficiariesConfirmed.wallets` array in exact index order `0..n-1`.
  3. **Vault-scoped row matching:** Normalized lowercase `onchainWallets[i]` (`i = 0..n-1`) are matched exclusively against active D1 `beneficiaries` rows (`vault_id = ? AND is_active = 1`) by `wallet_address = lower(onchainWallets[i])` and `position = i`.
  4. **Safe `confirmed_onchain` & `lifecycle_status` updates:** Inside the same atomic `db.batch()` as `blockchain_events` and `sync_cursors`:
     - Matched active rows with completed off-chain prerequisites (`email_verified_at IS NOT NULL AND wallet_bound_at IS NOT NULL`) set `confirmed_onchain = 1` and transition `lifecycle_status` to `'active'` (if `vaults.status = 'active'` and owner `users.email_verified_at IS NOT NULL`) or `'onchain_confirmed'` (while vault is `'created'`).
     - Matched rows lacking `email_verified_at` or `wallet_bound_at` (or with mismatched `position`) keep `confirmed_onchain = 0` so `readyToActivate` remains strictly `false`.
     - Any active D1 `beneficiaries` row for `vault_id` **not** present in the verified `onchainWallets` array has `confirmed_onchain` cleared to `0` and reverts from `'onchain_confirmed'`/`'active'` to its satisfied off-chain state (`'wallet_bound'`/`'email_verified'`/`'email_pending'`).
  5. **Fail-closed on unverified read-only state:** If `BeneficiariesConfirmed` is observed in logs, **but** read-only RPC verification (`getBeneficiaries()` / `< 6` confirmations / RPC error or mismatch) fails, the Worker does **not** set `confirmed_onchain = 1`, does **not** advance `lifecycle_status` or finalize `sync_cursors` past that event, keeps `readyToActivate = false`, and schedules a job retry (or returns `503` on `POST /api/v1/vaults/mine/sync`).
  6. **Beneficiary activation security boundary:**
     - **On-chain enforcement (`FamilyVault.activate()`):** verifies only that `msg.sender == owner`, `status == Created` (not `Active` or `Executed`), and `_beneficiaries.length >= 1`.
     - **Application/backend enforcement:** owner email verification, beneficiary email verification, wallet ownership challenge completion, and matching verified D1 records to confirmed on-chain `getBeneficiaries()` addresses. Direct contract interaction can bypass application-level onboarding checks; these off-chain checks are **not** smart-contract-enforced guarantees.
  7. **Reorg rollback & rebuild:** When blocks roll back above the common ancestor, `reorg_rebuild` marks rolled-back `BeneficiariesConfirmed` / `VaultActivated` events `reorged = 1, confirmed = 0`, resets affected vault beneficiaries (`is_active = 1`) to `confirmed_onchain = 0` and their highest satisfied off-chain `lifecycle_status` (`'wallet_bound'`/`'email_verified'`/`'email_pending'`/`'designated'`), re-queries canonical `FamilyVault.getBeneficiaries()` & `status()` on Chain `97`, and replays remaining canonical confirmed (`reorged = 0 AND confirmed = 1`) events to rebuild exact post-reorg confirmation state.
- **Sync RPC Call Budget (`POST /api/v1/vaults/mine/sync`, No Multicall Assumed):**
  - **Required reads (`13` RPC calls total):** `eth_blockNumber` (1), `eth_getBlockByNumber` (1), plus `11` concrete `FamilyVault` reads: `status()`, `getBeneficiaries()` *(replaces redundant `beneficiaryCount()`)*, `proposalId()`, `reserveBps()`, `intervalSeconds()`, `graceSeconds()`, `lastCheckIn()`, `nonce()`, `depositsPaused()`, `withdrawalsPaused()`, `successionPaused()`.
  - **Optional reads (max `2` additional = `15` max total):** `deadline()` *(derivable off-chain as `lastCheckIn + intervalSeconds + graceSeconds`)* and `pendingExists()` *(UI badge)*.
  - **Separate endpoint read:** `VaultFactory.vaultOf(owner)` runs on `POST /api/v1/vaults/register` only (not repeated on every sync). All totals stay well within the Workers Free `50` subrequests/request limit.
- **Cursor Atomicity:** `sync_cursors` updates inside the exact same `db.batch()` as `blockchain_events`, `vault_config_snapshots`, and `vaults` projections.
- **Reorg Recovery (`6`-conf threshold + Deep Reorg Common-Ancestor Search):**
  1. On cursor `block_hash` mismatch, fast path rolls back `15` blocks and checks hash continuity.
  2. If mismatch persists beyond `15` blocks, run a bounded backward **common-ancestor search** up to configurable **`MAX_REORG_SEARCH_DEPTH = 100`** blocks. Roll back to the actual common ancestor, mark all events/snapshots above it `reorged = 1` & `confirmed = 0`, and rebuild via `reorg_rebuild`.
  3. **If no common ancestor is found within `MAX_REORG_SEARCH_DEPTH`:** **halt** indexing for that cursor (`sync_cursors.halted = 1`, `halt_reason = 'deep_reorg_no_ancestor'`), report `degraded` on `/api/v1/ops/diagnostics`, prevent stale projections from being treated as canonical, and trigger a controlled operator-reviewed resync from `#150650091` (factory) or `vault.created_block`.
  4. Re-included txs update block metadata via `UNIQUE (chain_id, tx_hash, log_index)`.
- **Verification-Token Email Delivery & Rotation (`key_class = 'verif_token_enc'`, No Plaintext Tokens in Jobs/Queues):** Queue message is strictly `{ "jobId": "<uuid>" }`. Consumer retrieves `delivery_token_ciphertext` from `owner_email_verifications` / `beneficiary_email_verifications`, decrypts using `VERIF_TOKEN_ENC_KEY_V<delivery_token_enc_key_version>`, sends verification URL via Resend (`Idempotency-Key`), and **only after confirmed Resend acceptance** atomically sets `delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL, delivery_token_wiped_at = now`. Transient failures before confirmed send retain decryptable ciphertext for retry (migrated safely during `rotate_encryption_keys` under `key_class = 'verif_token_enc'`), whereas token consumption, invalidation, or expiry (`expires_at <= now`) wipes ciphertext/IV/tag to `NULL` and populates `delivery_token_wiped_at`.
- **Independent Tx Tracking:** Never trust client-submitted tx status; independently verify Chain `97`, receipt status, target, sender, event, block number/hash, `6`-conf depth, and reorg status.
- **Transactional vs. Logical Atomicity:** D1 does **NOT** roll back a `db.batch()` when a conditional `UPDATE` affects `0` rows. Every dependent write uses explicit row-count checks or non-timestamp ownership tokens (see `STAGE_2_DATABASE_SCHEMA.md` Section 1).

---

## 7. Queue Budget Accounting, Trusted IP & Free-Tier Degradation

- **Queue Ops Budget (`10,000`/day free):** Account for writes, reads, deletes, retries (`+1` read each), DLQ writes (`+1` write), recovery redispatches (`+3` ops), duplicate deliveries (`+1` read), and failed consumer attempts (`+1` read). Soft cap: **`6,000` estimated ops/day** (`4,000` headroom).
- **Trusted Client IP & Authoritative Auth Quotas:** Use Cloudflare's `CF-Connecting-IP` exclusively (Pages Function strips untrusted forwarding headers). Canonicalize IP (trimmed lowercase IPv4 / canonical RFC 5952 IPv6) and wallet (lowercase) before HMAC-SHA256 hashing with `RATE_LIMIT_IP_KEY`. Never store or log raw IPs. Both `POST /api/v1/auth/nonce` and `POST /api/v1/auth/verify` enforce authoritative D1 `rate_limit_buckets` quotas on **IP hash (`20 / 10m`, evaluated first)** and **wallet hash (`10 / 10m`)** so rotating claimed wallet addresses cannot bypass `/api/v1/auth/verify` rate limiting.
- **Status Codes:** `429 RATE_LIMITED` (authoritative limiter exhausted quota) vs. `503 QUOTA_DEGRADED` (D1 failure — fail closed, never bypass).
- **Other Caps:** Resend soft cap `80`/day (`429` → `quota_deferred`); D1 soft cap `70,000` writes/day. Direct MetaMask vault operations remain 100% functional on-chain.

---

## 8. Official References

- Cloudflare Workers Limits: https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare Queues Limits: https://developers.cloudflare.com/queues/platform/limits/
- Cloudflare Queues Pricing: https://developers.cloudflare.com/queues/platform/pricing/
- Cloudflare D1 Limits: https://developers.cloudflare.com/d1/platform/limits/
- Cloudflare Cron Triggers: https://developers.cloudflare.com/workers/configuration/cron-triggers/
- Cloudflare Pages Functions Service Bindings: https://developers.cloudflare.com/pages/functions/bindings/
- Cloudflare Workers Rate Limiting Binding: https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- Resend Idempotency Keys: https://resend.com/docs/api-reference/emails/send-email
- Resend Webhooks (Svix): https://resend.com/changelog/managing-webhooks-via-api
