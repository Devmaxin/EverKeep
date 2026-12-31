# Everkeep — Stage 2: Security Architecture & Threat Controls (Cloudflare Workers Edition)

**Document Status:** Corrected Pre-M1 Design Proposal for Independent Review (**NOT implemented**).  
**KYC Policy:** **Zero KYC.** Identity is cryptographic wallet ownership (MetaMask).  
**Infrastructure Constraint:** **₦0 / $0 free-tier** — zero security controls weakened.

---

## 1. Core Security Controls Matrix

| Control | Implementation |
|---|---|
| **EIP-4361 Auth & Replay Protection** | Server-generated `auth_nonces.message` (`5`-min expiry, `chain_id = 97`); atomic consume before session creation (`results.length === 1`). |
| **Valid `__Host-` Cookie & Session Revocation** | `__Host-ek_session` (`HttpOnly; Secure; SameSite=Lax; Path=/`, no `Domain`) over same-origin Pages Function proxy; new login revokes all prior active sessions for `user_id`. |
| **Independent CSRF Token** | Separate `32`-byte CSPRNG value hashed in `auth_sessions.csrf_token_hash` (no plaintext persisted). `GET /api/v1/auth/csrf` rotates & updates hash and returns the new token (`Cache-Control: no-store`); held in JS memory only; validated constant-time with exact `Origin` match. |
| **Beneficiary Wallet Challenge & Activation Boundary** | Authorized solely by single-use scoped `challengeAuthToken` or authenticated vault owner (never beneficiary ID alone). Atomic consume uses CSPRNG `consumption_token`; `beneficiaries.lifecycle_status` distinguishes `designated`, `email_pending`, `email_verified`, `wallet_bound`, `onchain_confirmed`, `active`, `removed`, `invalidated`. **On-chain `FamilyVault.activate()` enforces only `onlyOwner`, `status == Created`, and `_beneficiaries.length >= 1`**; owner/beneficiary email verification, wallet challenge completion, and D1-to-on-chain matching are **application/backend-enforced** and can be bypassed via direct contract interaction. |
| **Strict Rate Limiting** | Trusted `CF-Connecting-IP` only (Pages Function strips untrusted forwarding headers; canonical IP normalized & HMAC-hashed with `RATE_LIMIT_IP_KEY`, zero raw IPs stored/logged). Edge `[[ratelimits]]` + authoritative D1 `rate_limit_buckets` rollover (`20 / 10m` IP hash + `10 / 10m` wallet on **both** `/api/v1/auth/nonce` and `/api/v1/auth/verify`; `429 RATE_LIMITED` vs `503 QUOTA_DEGRADED` fail-closed). |
| **Logical & Transactional Atomicity** | D1 `db.batch()` does not abort on `0`-row conditional updates; dependent writes always verify returned rows or use unique per-invocation tokens (`consumption_token`, `processing_token`, `worker_attempt_id`, `dispatch_claim_id`). |
| **Webhook Duplicate-Receipt Idempotency** | Svix raw-body verification (`svix-id`, `svix-timestamp` `±300s`, `svix-signature`, `whsec_...`). Ownership proved strictly by fresh per-invocation CSPRNG `webhook_receipts.processing_token` (**never** timestamp equality). |
| **Zero Plaintext Financial Data & Redaction** | Queue message strictly `{ "jobId": "<uuid>" }`; internal D1 `background_jobs.payload_json` holds non-secret IDs only; zero handles/amounts/BPS anywhere. |

---

## 2. AES-256-GCM Encryption-Key Rotation (Exact Schema SQL & Optimistic Concurrency)

**Never attempt to decrypt intentionally wiped rows (`*_ciphertext IS NULL`). Quarantine is scoped by `(key_class, table_name, record_id)` (`key_class IN ('email_enc','verif_token_enc','email_hmac','checkin_enc','relayer_tx_enc')`).**

| `key_class` | Table | Actual Version Column | Ciphertext Columns | AAD |
|---|---|---|---|---|
| `email_enc` | `users` | `email_key_version` | `email_ciphertext`, `email_iv`, `email_tag` | `UTF8("users:${id}:${email_key_version}")` |
| `email_enc` | `beneficiaries` | `email_key_version` | `email_ciphertext`, `email_iv`, `email_tag` | `UTF8("beneficiaries:${id}:${email_key_version}")` |
| `verif_token_enc` | `owner_email_verifications` | `delivery_token_enc_key_version` | `delivery_token_ciphertext`, `delivery_token_iv`, `delivery_token_tag` | `UTF8("email_verif:owner_email_verifications:${id}:${user_id}:${delivery_token_enc_key_version}")` |
| `verif_token_enc` | `beneficiary_email_verifications` | `delivery_token_enc_key_version` | `delivery_token_ciphertext`, `delivery_token_iv`, `delivery_token_tag` | `UTF8("email_verif:beneficiary_email_verifications:${id}:${beneficiary_id}:${delivery_token_enc_key_version}")` |
| `checkin_enc` | `signed_checkin_requests` | `encryption_key_version` | `sig_ciphertext`, `sig_iv`, `sig_tag` | `UTF8("signed_checkin:${id}:${vault_id}:${vault_eip712_nonce}:${encryption_key_version}")` |
| `relayer_tx_enc` | `relayer_transactions` | `encryption_key_version` | `raw_tx_ciphertext`, `raw_tx_iv`, `raw_tx_tag` | `UTF8("relayer_tx:${id}:${relayer_address}:${eoa_nonce}:${encryption_key_version}")` |

### Verification-Token Delivery Retry & Terminal Wiping Policy (`verif_token_enc`)
- **Retry retention:** While an email verification row is unconsumed (`consumed_at IS NULL`), not invalidated (`invalidated_at IS NULL`), unexpired (`expires_at > now`), and Resend delivery has **not** yet been confirmed, `delivery_token_ciphertext`, `delivery_token_iv`, and `delivery_token_tag` remain intact for Queue delivery retries and are migrated to `VERIF_TOKEN_ENC_KEY_V<target>` by `rotate_encryption_keys`.
- **Terminal & post-delivery wiping:** Immediately upon confirmed Resend acceptance (`2xx` + `provider_message_id` persisted), token consumption (`POST /api/v1/email-verifications/confirm`), invalidation (email edit, resend, beneficiary removal/invalidation), or expiry (`expires_at <= now` swept by consumer, `cleanup_tick`, and pre-retirement rotation sweep), D1 atomically sets `delivery_token_ciphertext = NULL`, `delivery_token_iv = NULL`, `delivery_token_tag = NULL`, and `delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, now)`.

### Authoritative Selection Queries (Skips Wiped, Terminal, Expired & Quarantined Rows)
```sql
-- 1. users (email_enc)
SELECT id, email_ciphertext, email_iv, email_tag, email_key_version
FROM users
WHERE email_ciphertext IS NOT NULL
  AND email_key_version < ?1
  AND NOT EXISTS (
    SELECT 1 FROM key_rotation_quarantine q
    WHERE q.key_class = 'email_enc' AND q.table_name = 'users'
      AND q.record_id = users.id AND q.resolved_at IS NULL
  )
ORDER BY id LIMIT 50;

-- 2. beneficiaries (email_enc)
SELECT id, email_ciphertext, email_iv, email_tag, email_key_version
FROM beneficiaries
WHERE email_ciphertext IS NOT NULL
  AND email_key_version < ?1
  AND NOT EXISTS (
    SELECT 1 FROM key_rotation_quarantine q
    WHERE q.key_class = 'email_enc' AND q.table_name = 'beneficiaries'
      AND q.record_id = beneficiaries.id AND q.resolved_at IS NULL
  )
ORDER BY id LIMIT 50;

-- 3. owner_email_verifications (verif_token_enc; ?1 = target_version, ?2 = now_unix)
SELECT id, user_id, delivery_token_ciphertext, delivery_token_iv, delivery_token_tag, delivery_token_enc_key_version
FROM owner_email_verifications
WHERE delivery_token_ciphertext IS NOT NULL
  AND delivery_token_wiped_at IS NULL
  AND consumed_at IS NULL
  AND invalidated_at IS NULL
  AND expires_at > ?2
  AND delivery_token_enc_key_version < ?1
  AND NOT EXISTS (
    SELECT 1 FROM key_rotation_quarantine q
    WHERE q.key_class = 'verif_token_enc' AND q.table_name = 'owner_email_verifications'
      AND q.record_id = owner_email_verifications.id AND q.resolved_at IS NULL
  )
ORDER BY id LIMIT 50;

-- 4. beneficiary_email_verifications (verif_token_enc; ?1 = target_version, ?2 = now_unix)
SELECT id, beneficiary_id, delivery_token_ciphertext, delivery_token_iv, delivery_token_tag, delivery_token_enc_key_version
FROM beneficiary_email_verifications
WHERE delivery_token_ciphertext IS NOT NULL
  AND delivery_token_wiped_at IS NULL
  AND consumed_at IS NULL
  AND invalidated_at IS NULL
  AND expires_at > ?2
  AND delivery_token_enc_key_version < ?1
  AND NOT EXISTS (
    SELECT 1 FROM key_rotation_quarantine q
    WHERE q.key_class = 'verif_token_enc' AND q.table_name = 'beneficiary_email_verifications'
      AND q.record_id = beneficiary_email_verifications.id AND q.resolved_at IS NULL
  )
ORDER BY id LIMIT 50;

-- 5. signed_checkin_requests (checkin_enc)
SELECT id, vault_id, vault_eip712_nonce, sig_ciphertext, sig_iv, sig_tag, encryption_key_version
FROM signed_checkin_requests
WHERE sig_ciphertext IS NOT NULL
  AND wiped_at IS NULL
  AND status = 'active'
  AND encryption_key_version < ?1
  AND NOT EXISTS (
    SELECT 1 FROM key_rotation_quarantine q
    WHERE q.key_class = 'checkin_enc' AND q.table_name = 'signed_checkin_requests'
      AND q.record_id = signed_checkin_requests.id AND q.resolved_at IS NULL
  )
ORDER BY id LIMIT 50;

-- 6. relayer_transactions (relayer_tx_enc)
SELECT id, relayer_address, eoa_nonce, raw_tx_ciphertext, raw_tx_iv, raw_tx_tag, encryption_key_version
FROM relayer_transactions
WHERE raw_tx_ciphertext IS NOT NULL
  AND wiped_at IS NULL
  AND status IN ('signed', 'broadcasting', 'submitted')
  AND encryption_key_version < ?1
  AND NOT EXISTS (
    SELECT 1 FROM key_rotation_quarantine q
    WHERE q.key_class = 'relayer_tx_enc' AND q.table_name = 'relayer_transactions'
      AND q.record_id = relayer_transactions.id AND q.resolved_at IS NULL
  )
ORDER BY id LIMIT 50;
```

### Optimistic-Concurrency Conditional Updates (Prevents Stale-Snapshot Overwrites)
Checking `id` and key version alone is **insufficient** if encrypted contents change while the key-version column remains unchanged (e.g., an email edit before `CURRENT` version switches), or if a concurrent worker wipes ciphertext, transitions transaction status, or rotates the row first. Every conditional update compares the **exact original ciphertext bytes, original IV, original authentication tag, original key version, and active status/unwiped conditions**:
- **Zero-row rule (`meta.changes === 0`):** A stale snapshot **affects `0` rows**. It is **never** treated as a decryption error (never quarantined) and **must never trigger a blind retry using stale in-memory data**; the worker discards the stale snapshot and **rereads current database state** on the next selection pass.

```sql
-- 1. users (email_enc)
UPDATE users
SET email_ciphertext = ?1, email_iv = ?2, email_tag = ?3, email_key_version = ?4, updated_at = ?5
WHERE id = ?6
  AND email_ciphertext = ?7
  AND email_iv = ?8
  AND email_tag = ?9
  AND email_key_version = ?10;

-- 2. beneficiaries (email_enc)
UPDATE beneficiaries
SET email_ciphertext = ?1, email_iv = ?2, email_tag = ?3, email_key_version = ?4, updated_at = ?5
WHERE id = ?6
  AND email_ciphertext = ?7
  AND email_iv = ?8
  AND email_tag = ?9
  AND email_key_version = ?10;

-- 3. owner_email_verifications (verif_token_enc)
UPDATE owner_email_verifications
SET delivery_token_ciphertext = ?1, delivery_token_iv = ?2, delivery_token_tag = ?3, delivery_token_enc_key_version = ?4
WHERE id = ?5
  AND delivery_token_ciphertext = ?6
  AND delivery_token_iv = ?7
  AND delivery_token_tag = ?8
  AND delivery_token_enc_key_version = ?9
  AND delivery_token_wiped_at IS NULL
  AND consumed_at IS NULL
  AND invalidated_at IS NULL
  AND expires_at > ?10;

-- 4. beneficiary_email_verifications (verif_token_enc)
UPDATE beneficiary_email_verifications
SET delivery_token_ciphertext = ?1, delivery_token_iv = ?2, delivery_token_tag = ?3, delivery_token_enc_key_version = ?4
WHERE id = ?5
  AND delivery_token_ciphertext = ?6
  AND delivery_token_iv = ?7
  AND delivery_token_tag = ?8
  AND delivery_token_enc_key_version = ?9
  AND delivery_token_wiped_at IS NULL
  AND consumed_at IS NULL
  AND invalidated_at IS NULL
  AND expires_at > ?10;

-- 5. signed_checkin_requests (checkin_enc)
UPDATE signed_checkin_requests
SET sig_ciphertext = ?1, sig_iv = ?2, sig_tag = ?3, encryption_key_version = ?4, updated_at = ?5
WHERE id = ?6
  AND sig_ciphertext = ?7
  AND sig_iv = ?8
  AND sig_tag = ?9
  AND encryption_key_version = ?10
  AND status = 'active'
  AND wiped_at IS NULL;

-- 6. relayer_transactions (relayer_tx_enc)
UPDATE relayer_transactions
SET raw_tx_ciphertext = ?1, raw_tx_iv = ?2, raw_tx_tag = ?3, encryption_key_version = ?4, updated_at = ?5
WHERE id = ?6
  AND raw_tx_ciphertext = ?7
  AND raw_tx_iv = ?8
  AND raw_tx_tag = ?9
  AND encryption_key_version = ?10
  AND status IN ('signed', 'broadcasting', 'submitted')
  AND wiped_at IS NULL;
```

### Final Verification Queries (All Must Return `0` Before Retiring Old Key)
- **Ciphertext retention & pre-retirement expired-token wipe:** Before running retirement verification, sweep any newly expired verification rows (`expires_at <= now_unix` with any non-null `delivery_token_ciphertext/iv/tag` or null `delivery_token_wiped_at`) to set `delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL, delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, now_unix)`. Only active unconsumed/unexpired `owner_email_verifications` & `beneficiary_email_verifications` awaiting delivery, `signed_checkin_requests` with `status = 'active'`, and `relayer_transactions` with `status IN ('signed','broadcasting','submitted')` may retain non-null ephemeral ciphertext.
```sql
-- Pre-retirement expired verification-token wipe sweep (?1 = now_unix):
UPDATE owner_email_verifications
SET delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL, delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
WHERE expires_at <= ?1 AND (delivery_token_ciphertext IS NOT NULL OR delivery_token_iv IS NOT NULL OR delivery_token_tag IS NOT NULL OR delivery_token_wiped_at IS NULL);

UPDATE beneficiary_email_verifications
SET delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL, delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
WHERE expires_at <= ?1 AND (delivery_token_ciphertext IS NOT NULL OR delivery_token_iv IS NOT NULL OR delivery_token_tag IS NOT NULL OR delivery_token_wiped_at IS NULL);

-- Active/recoverable ciphertext still on an old key version (?1 = target_version, ?2 = now_unix; must all be 0):
SELECT COUNT(*) FROM users WHERE email_ciphertext IS NOT NULL AND email_key_version < ?1;
SELECT COUNT(*) FROM beneficiaries WHERE email_ciphertext IS NOT NULL AND email_key_version < ?1;
SELECT COUNT(*) FROM owner_email_verifications WHERE delivery_token_ciphertext IS NOT NULL AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > ?2 AND delivery_token_enc_key_version < ?1;
SELECT COUNT(*) FROM beneficiary_email_verifications WHERE delivery_token_ciphertext IS NOT NULL AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > ?2 AND delivery_token_enc_key_version < ?1;
SELECT COUNT(*) FROM signed_checkin_requests WHERE sig_ciphertext IS NOT NULL AND status = 'active' AND encryption_key_version < ?1;
SELECT COUNT(*) FROM relayer_transactions WHERE raw_tx_ciphertext IS NOT NULL AND status IN ('signed','broadcasting','submitted') AND encryption_key_version < ?1;

-- Terminal/historical/expired rows that unexpectedly still contain un-wiped ciphertext/IV/tag or missing wiped timestamp (must all be 0; never silently excluded!):
SELECT COUNT(*) FROM signed_checkin_requests WHERE (sig_ciphertext IS NOT NULL OR sig_iv IS NOT NULL OR sig_tag IS NOT NULL OR wiped_at IS NULL) AND status IN ('consumed','expired','superseded','invalidated');
SELECT COUNT(*) FROM relayer_transactions WHERE (raw_tx_ciphertext IS NOT NULL OR raw_tx_iv IS NOT NULL OR raw_tx_tag IS NOT NULL OR wiped_at IS NULL) AND status IN ('confirmed','failed','replaced','superseded');
SELECT COUNT(*) FROM owner_email_verifications WHERE (delivery_token_ciphertext IS NOT NULL OR delivery_token_iv IS NOT NULL OR delivery_token_tag IS NOT NULL OR delivery_token_wiped_at IS NULL) AND (consumed_at IS NOT NULL OR invalidated_at IS NOT NULL OR expires_at <= ?2);
SELECT COUNT(*) FROM beneficiary_email_verifications WHERE (delivery_token_ciphertext IS NOT NULL OR delivery_token_iv IS NOT NULL OR delivery_token_tag IS NOT NULL OR delivery_token_wiped_at IS NULL) AND (consumed_at IS NOT NULL OR invalidated_at IS NOT NULL OR expires_at <= ?2);

-- Anomaly & unresolved quarantine checks (must all be 0 before retiring any old key in that key_class!):
SELECT COUNT(*) FROM users WHERE email_hmac IS NOT NULL AND email_ciphertext IS NULL;
SELECT COUNT(*) FROM beneficiaries WHERE email_hmac IS NOT NULL AND email_ciphertext IS NULL;
SELECT COUNT(*) FROM key_rotation_quarantine WHERE key_class = ?3 AND key_version < ?1 AND resolved_at IS NULL;
```
On decryption/auth failure or HMAC/ciphertext mismatch anomaly, insert into `key_rotation_quarantine (id, key_class, table_name, record_id, key_version, error_code, created_at) VALUES (...) ON CONFLICT (key_class, table_name, record_id) DO NOTHING`. An old key (including `VERIF_TOKEN_ENC_KEY_V<old>`) is retired **only** when every active, terminal/wiped, anomaly, and unresolved-quarantine `COUNT(*)` query for its `key_class` returns `0`. `key_rotation_runs.last_processed_id` is telemetry only.

---

## 3. HMAC-SHA256 Rotation, Concurrency Safety, Dependent Snapshots & Historical V1 Retirement

**An existing HMAC-SHA256 digest cannot be converted into a new HMAC without recovering the original normalized email.**

### Active Write Version, Dual-Version Lookup & Consistent Dependent-Snapshot Policy
- **All new writes** across `users`, `beneficiaries`, `owner_email_verifications`, `beneficiary_email_verifications`, `beneficiary_wallet_challenges`, and `notification_attempts` **MUST** use `CURRENT_HMAC_KEY_VERSION`. If `POST /api/v1/email-verifications/resend` or `POST /api/v1/beneficiaries/:id/wallet-challenge` executes against a parent `users` or `beneficiaries` row still on `hmac_key_version < CURRENT_HMAC_KEY_VERSION`, the handler decrypts the parent's `email_ciphertext` and atomically upgrades the parent + any open dependent rows to `CURRENT_HMAC_KEY_VERSION` inside the same `db.batch()` that inserts the new verification/challenge row.
- **Selected Dependent-Snapshot Policy — Atomic Parent + Open Dependent Migration (Zero Broken Links):** Whenever `rotate_hmac_keys` migrates a parent `users` or `beneficiaries` row from `(old_hmac, old_ver)` to `(new_hmac, new_ver)`, it **atomically migrates all open, unconsumed, uninvalidated, unexpired dependent HMAC snapshots in the exact same `db.batch()`** (`owner_email_verifications` for `users`; `beneficiary_email_verifications` and `beneficiary_wallet_challenges` for `beneficiaries`), logically gated on the parent conditional `UPDATE` having succeeded (`EXISTS` check matching the parent's new `(email_hmac, hmac_key_version)` and unchanged `email_ciphertext`). Valid pending email verifications and outstanding wallet challenges **never** break during HMAC rotation.
- **Dual-version lookup:** Compute HMAC with `CURRENT_HMAC_KEY_VERSION` (`V2`) first; fall back to supported older versions (`V1`) while any non-null record with `hmac_key_version < CURRENT_HMAC_KEY_VERSION` remains across the 6 tables.

### Concurrency-Safe Live Email + Dependent Snapshot HMAC Migration SQL
Checking `hmac_key_version = 1` alone is **insufficient** against a concurrent email change. Each rotation `db.batch()` uses **optimistic concurrency** verifying the parent's original HMAC, original ciphertext/IV/tag, original `email_key_version`, and original `hmac_key_version`. If the parent update affects `0` rows (stale snapshot), the `EXISTS` guard ensures dependent updates also affect `0` rows; the worker skips the stale snapshot and rereads current state on the next pass.
```sql
-- Authoritative selection (users & beneficiaries; excludes quarantined rows):
SELECT id, email_ciphertext, email_iv, email_tag, email_hmac, email_key_version, hmac_key_version
FROM users
WHERE email_hmac IS NOT NULL AND email_ciphertext IS NOT NULL AND hmac_key_version < ?1
  AND NOT EXISTS (
    SELECT 1 FROM key_rotation_quarantine q
    WHERE q.key_class = 'email_hmac' AND q.table_name = 'users' AND q.record_id = users.id AND q.resolved_at IS NULL
  )
ORDER BY id LIMIT 50;

SELECT id, email_ciphertext, email_iv, email_tag, email_hmac, email_key_version, hmac_key_version
FROM beneficiaries
WHERE email_hmac IS NOT NULL AND email_ciphertext IS NOT NULL AND hmac_key_version < ?1
  AND NOT EXISTS (
    SELECT 1 FROM key_rotation_quarantine q
    WHERE q.key_class = 'email_hmac' AND q.table_name = 'beneficiaries' AND q.record_id = beneficiaries.id AND q.resolved_at IS NULL
  )
ORDER BY id LIMIT 50;

-- Atomic db.batch() for users + open owner_email_verifications:
-- Statement 1:
UPDATE users
SET email_hmac = ?1, hmac_key_version = ?2, updated_at = ?3
WHERE id = ?4
  AND email_hmac = ?5
  AND email_ciphertext = ?6
  AND email_iv = ?7
  AND email_tag = ?8
  AND email_key_version = ?9
  AND hmac_key_version = ?10;
-- Statement 2 (logically gated on Statement 1 succeeding without concurrent email replacement):
UPDATE owner_email_verifications
SET email_hmac = ?1, hmac_key_version = ?2
WHERE user_id = ?4
  AND email_hmac = ?5
  AND hmac_key_version = ?10
  AND consumed_at IS NULL
  AND invalidated_at IS NULL
  AND expires_at > ?3
  AND EXISTS (
    SELECT 1 FROM users u
    WHERE u.id = ?4 AND u.email_hmac = ?1 AND u.hmac_key_version = ?2 AND u.email_ciphertext = ?6
  );

-- Atomic db.batch() for beneficiaries + open beneficiary_email_verifications + open beneficiary_wallet_challenges:
-- Statement 1:
UPDATE beneficiaries
SET email_hmac = ?1, hmac_key_version = ?2, updated_at = ?3
WHERE id = ?4
  AND email_hmac = ?5
  AND email_ciphertext = ?6
  AND email_iv = ?7
  AND email_tag = ?8
  AND email_key_version = ?9
  AND hmac_key_version = ?10;
-- Statement 2:
UPDATE beneficiary_email_verifications
SET email_hmac = ?1, hmac_key_version = ?2
WHERE beneficiary_id = ?4
  AND email_hmac = ?5
  AND hmac_key_version = ?10
  AND consumed_at IS NULL
  AND invalidated_at IS NULL
  AND expires_at > ?3
  AND EXISTS (
    SELECT 1 FROM beneficiaries b
    WHERE b.id = ?4 AND b.email_hmac = ?1 AND b.hmac_key_version = ?2 AND b.email_ciphertext = ?6
  );
-- Statement 3:
UPDATE beneficiary_wallet_challenges
SET email_hmac = ?1, hmac_key_version = ?2
WHERE beneficiary_id = ?4
  AND email_hmac = ?5
  AND hmac_key_version = ?10
  AND verified_at IS NULL
  AND invalidated_at IS NULL
  AND expires_at > ?3
  AND EXISTS (
    SELECT 1 FROM beneficiaries b
    WHERE b.id = ?4 AND b.email_hmac = ?1 AND b.hmac_key_version = ?2 AND b.email_ciphertext = ?6
  );
```

### Six-Table Retention & Retirement Matrix
| Table | Actual HMAC Column | Nullable? | Migration / Retention Rule |
|---|---|---|---|
| `users` | `email_hmac` | **Yes** | Null rows have no HMAC to migrate (ignored by retirement gate). Non-null rows decrypted → normalized → re-HMAC'd with `CURRENT_HMAC_KEY_VERSION` |
| `beneficiaries` | `email_hmac` | No | Decrypt → normalize → re-HMAC with `CURRENT_HMAC_KEY_VERSION` |
| `owner_email_verifications` | `email_hmac` | No | **Open** rows (`consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > now`) migrate atomically in `db.batch()` with `users`. **Terminal/expired** rows retain historical `V1` until purged (`<= 24`h post-expiry) |
| `beneficiary_email_verifications` | `email_hmac` | No | **Open** rows migrate atomically in `db.batch()` with `beneficiaries`. **Terminal/expired** rows retain historical `V1` until purged (`<= 24`h post-expiry, `30`-min `challengeAuthToken`) |
| `beneficiary_wallet_challenges` | `email_hmac` | No | **Open** rows (`verified_at IS NULL AND invalidated_at IS NULL AND expires_at > now`) migrate atomically in `db.batch()` with `beneficiaries`. **Terminal/expired** rows retain historical `V1` until purged (`<= 24`h post-expiry) |
| `notification_attempts` | `recipient_hmac` | No | Default configurable retention: **`RETENTION_NOTIFICATION_DAYS = 30`** (`stale_cancelled`: `7`d). Never deleted while `status IN ('queued','sending','quota_deferred')` |

### Final Old-HMAC-Key Retirement Verification Queries (All 7 Must Return `0`)
```sql
SELECT COUNT(*) FROM users WHERE email_hmac IS NOT NULL AND hmac_key_version < ?1;
SELECT COUNT(*) FROM beneficiaries WHERE email_hmac IS NOT NULL AND hmac_key_version < ?1;
SELECT COUNT(*) FROM owner_email_verifications WHERE email_hmac IS NOT NULL AND hmac_key_version < ?1;
SELECT COUNT(*) FROM beneficiary_email_verifications WHERE email_hmac IS NOT NULL AND hmac_key_version < ?1;
SELECT COUNT(*) FROM beneficiary_wallet_challenges WHERE email_hmac IS NOT NULL AND hmac_key_version < ?1;
SELECT COUNT(*) FROM notification_attempts WHERE recipient_hmac IS NOT NULL AND hmac_key_version < ?1;
SELECT COUNT(*) FROM key_rotation_quarantine WHERE key_class = 'email_hmac' AND key_version < ?1 AND resolved_at IS NULL;
```
Delete an old `EMAIL_HMAC_KEY_V<old>` (`< ?1`, e.g., `?1 = 2` when retiring `V1`) **only** when all seven queries return `0`. Null `users.email_hmac` rows (users who have never set an email) never block retirement.

---

## 4. Relayer Threat Model & Nonce Safety
- **Owner Authority:** MetaMask only. Owner private key never stored in Worker secrets or `.env`.
- **EIP-712 Check-In Expiry Window:** Both backend validation (`POST /api/v1/vaults/mine/check-in/relay` + Queue consumer) and updated `FamilyVault.sol` source (`MAX_CHECK_IN_SIG_LIFETIME = 900`) enforce `block.timestamp < expiry <= block.timestamp + 900`, reverting with `SignatureExpired()` when `expiry <= block.timestamp` and `SignatureExpiryTooFar()` when `expiry > block.timestamp + 900`. *(The already-deployed `VaultFactory` remains untouched pending separate deployment approval.)*
- **Relayer Compromise Impact:** Cannot forge signatures, steal funds, alter settings, pause vaults, or redirect payouts. Can drain tiny disposable `tBNB` float (`<= 0.05 tBNB`) **or submit a valid unexpired owner-signed check-in early** (availability/liveness risk: consumes `vault_eip712_nonce` and extends deadline).
- **Ciphertext & Nonce Guarantees:** Signed request wiped **only after** `relayer_transactions` persists (8-step lifecycle in Architecture Section 5). Replacement history retained (no `UNIQUE(..., status)` blocking multiple `'replaced'` rows); `'superseded'` state explicitly permitted by CHECK constraint and unbroadcastable.

---

## 5. Secrets Separation, Backups & Restoration
- Separate Wrangler secrets per environment (`local`, `preview`, `production`): `EMAIL_ENCRYPTION_KEY_V<n>`, `VERIF_TOKEN_ENC_KEY_V<n>`, `EMAIL_HMAC_KEY_V<n>`, `CHECKIN_ENC_KEY_V<n>`, `RELAYER_TX_ENC_KEY_V<n>`, `RELAYER_PRIVATE_KEY`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `OPS_DIAGNOSTICS_TOKEN`, `RATE_LIMIT_IP_KEY`.
- `wrangler d1 export` = full DB backup (paired with offline manifest of active key versions). Selective pruning uses filtered `SELECT` exports first. RPO: `7`-day D1 Time Travel / weekly offline full export; on-chain state rebuilds from block `#150650091`.
