# Everkeep — Stage 2: Backend API Specification (Cloudflare Workers / Hono)

**Document Status:** Corrected Pre-M1 Design Proposal for Independent Review (**NOT implemented**).  
**Hosting / Origin:** **Same-origin only** via Cloudflare Pages Function (`functions/api/[[path]].ts`) forwarding `/api/v1/*` over a Cloudflare Service Binding (`env.API.fetch(request)`). **No authenticated cross-origin preview exception exists.**  
**Privacy Rule:** API **never** accepts, stores, decrypts, logs, or returns plaintext token amounts, balances, confidential handles, or allocation BPS.  
**Status Normalization:** All API status strings are lowercase, matching `STAGE_2_DATABASE_SCHEMA.md`.

---

## 1. Valid `__Host-` Session Cookie & CSRF Lifecycle
- **Production / Preview Cookie:** `Set-Cookie: __Host-ek_session=<64-hex-token>; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400` (`Secure`, `Path=/`, **no `Domain`**). Local `http://127.0.0.1` uses `ek_session`.
- **Session Rotation:** `POST /api/v1/auth/verify` atomically revokes all prior active sessions for `user_id` before inserting the new session.
- **Independent CSRF Token (Rotation on `GET /api/v1/auth/csrf`):** Separate `32`-byte CSPRNG value hashed in `auth_sessions.csrf_token_hash` (never stored in plaintext). Delivered in JSON by `POST /api/v1/auth/verify` and **`GET /api/v1/auth/csrf`**, which **generates a fresh CSPRNG token, atomically updates `auth_sessions.csrf_token_hash`, and returns the new plaintext token** (`Cache-Control: no-store`). Concurrent requests: latest rotation wins; on `403 CSRF_INVALID`, frontend may fetch `GET /api/v1/auth/csrf` once and retry only idempotent/explicitly confirmed requests. Invalidated on `POST /api/v1/auth/logout` or session expiry (`401`); D1 failure returns `503`.

---

## 2. Two-Layer Rate Limiting & Trusted Client IP
- **Trusted IP:** `CF-Connecting-IP` only (Pages Function strips `X-Forwarded-For` / `X-Real-IP`). Canonical normalized IP (trimmed lowercase IPv4 / canonical RFC 5952 IPv6) and lowercase wallet are hashed with `HMAC-SHA256` (`RATE_LIMIT_IP_KEY`); raw IPs are **never** stored or logged.
- **Layer 1:** Edge `[[ratelimits]]` binding (approximate early drop only — **never** treated as the authoritative security control).
- **Layer 2:** Authoritative D1 `rate_limit_buckets` with atomic window rollover (`STAGE_2_DATABASE_SCHEMA.md`). On public auth endpoints (`/api/v1/auth/nonce` and `/api/v1/auth/verify`), the IP-hash bucket is evaluated **first** so an attacker rotating claimed wallet addresses cannot bypass rate limiting or flood wallet buckets.
- **Status Codes:** **`429 RATE_LIMITED`** (quota exhausted) vs. **`503 QUOTA_DEGRADED`** (D1 error — fail closed, never bypass).

| Route | Edge Binding (approx.) | Strict D1 Limit (`rate_limit_buckets`) | Error Behavior |
|---|---|---|---|
| `POST /api/v1/auth/nonce` | `10 / 60s` IP | `20 / 10m` IP hash, `10 / 10m` wallet | Fail closed (`429`/`503`) |
| `POST /api/v1/auth/verify` | `10 / 60s` IP | `20 / 10m` IP hash, `10 / 10m` wallet | Fail closed (`429`/`503`) |
| `POST /api/v1/email-verifications/confirm` | `10 / 60s` IP | `15 / 10m` IP hash | Fail closed (`429`/`503`) |
| `POST /api/v1/email-verifications/resend` | `5 / 60s` IP | `3 / 1h` subject, `5 / day` vault | Fail closed (`429`/`503`) |
| `POST /api/v1/beneficiaries/:id/wallet-challenge` | `10 / 60s` IP | `5 / 1h` beneficiary | Fail closed (`429`/`503`) |
| `POST /api/v1/beneficiaries/:id/wallet-challenge/verify` | `10 / 60s` IP | `10 / 1h` beneficiary | Fail closed (`429`/`503`) |
| `POST /api/v1/vaults/mine/check-in/relay` | `5 / 60s` IP | `3 / 10m` vault | Fail closed (`429`/`503` + fallback hint) |
| `POST /api/v1/vaults/mine/sync` | `5 / 60s` IP | `6 / 10m` vault | Fail closed (`429`/`503`) |

---

## 3. Authentication, CSRF & Email Verification

| Method & Path | Auth | Request / Behavior |
|---|---|---|
| `POST /api/v1/auth/nonce` | Public (rate-limited) | Lowercase wallet → stores server-generated EIP-4361 `message` (`5`-min expiry, `chain_id = 97`). |
| `POST /api/v1/auth/verify` | Public (rate-limited: `20 / 10m` IP hash + `10 / 10m` wallet) | Enforces authoritative D1 IP-hash bucket (`CF-Connecting-IP` + `RATE_LIMIT_IP_KEY`, checked first) and lowercase wallet bucket (`429` on exhaustion, `503` on D1 failure). Recovers signer against exact `auth_nonces.message`. **Step 1:** `UPDATE auth_nonces SET consumed_at=? WHERE nonce=? AND wallet_address=? AND consumed_at IS NULL AND expires_at>? RETURNING nonce;`. **Step 2 (only if 1 row returned — handles first-time users safely):** inside `db.batch()`, `INSERT INTO users (...) ON CONFLICT(wallet_address) DO NOTHING`, revoke all prior active sessions for that wallet's `user_id`, insert rotated session + fresh CSRF hash, set `__Host-ek_session`, return `{ "user", "csrfToken" }`. Concurrent first logins converge on the single unique `users` row. Zero nonce rows → `401`; D1 error → `503`. |
| `GET /api/v1/auth/csrf` | Session (`Cache-Control: no-store`) | **Rotates CSRF token:** generates fresh `32`-byte CSPRNG token, updates `auth_sessions.csrf_token_hash`, returns `{ "csrfToken" }`. |
| `POST /api/v1/auth/logout` | Session + CSRF + Origin | Revokes session, clears `__Host-ek_session`. |
| `GET /api/v1/me` | Session | `{ "walletAddress", "emailMasked", "emailVerified", "vaultAddress" \| null }` |
| `PUT /api/v1/me/email` | Session + CSRF + Origin | Encrypts (`EMAIL_ENCRYPTION_KEY_V<CURRENT>` + AAD), computes `email_hmac` using **`CURRENT_HMAC_KEY_VERSION`**, resets `email_verified_at`, invalidates prior unused `owner_email_verifications` (**wiping `delivery_token_ciphertext/iv/tag = NULL` and setting `delivery_token_wiped_at`**), inserts new hashed + delivery-encrypted token (`CURRENT_HMAC_KEY_VERSION`, `VERIF_TOKEN_ENC_KEY_V<CURRENT>`, `24`-h expiry), enqueues `{ "jobId": "<uuid>" }`. |
| `POST /api/v1/email-verifications/confirm` | Public (token-gated, rate-limited) | `{ "token": "<64-hex>" }` → hashes token (SHA-256) and generates CSPRNG `consumption_token`. Inside **one atomic `db.batch()`**: (1) consumes verification row and wipes `delivery_token_ciphertext/iv/tag = NULL` (`delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, now)`) **only if** unconsumed, unexpired, not invalidated, **and** `EXISTS` parent `users`/`beneficiaries` row matching `(email_hmac, hmac_key_version)` (open verification snapshots migrate atomically with their parent during `rotate_hmac_keys`); (2) updates parent `email_verified_at` (and for beneficiaries, sets `lifecycle_status = 'email_verified'` from `'email_pending'` and issues a single-use `30`-min `challengeAuthToken` scoped strictly to `(beneficiary_id, vault_id)`) gated by `consumption_token`. |
| `POST /api/v1/email-verifications/resend` | Session + CSRF + Origin (rate-limited) | If parent `hmac_key_version < CURRENT_HMAC_KEY_VERSION`, decrypts parent email and upgrades parent (+ open dependents) to `CURRENT_HMAC_KEY_VERSION` with optimistic concurrency inside the same `db.batch()`; invalidates prior unused token (+ wipes delivery ciphertext/IV/tag & sets `delivery_token_wiped_at`), inserts new hashed + delivery-encrypted token (`CURRENT_HMAC_KEY_VERSION`), enqueues `{ "jobId": "<uuid>" }`. |

---

## 4. Vault Discovery, Sync & Readiness

| Method & Path | Auth | Request / Response |
|---|---|---|
| `GET /api/v1/vaults/mine` | Session | Cached state (`status`: `'created'\|'active'\|'executed'`, `reserveBps`, `intervalSeconds`, `graceSeconds`, `deadlineAt`, `onchainNonce`, pause flags, derived `beneficiaryCount` from `vaults.beneficiary_count`) + callback-only deposit pause disclosure. |
| `POST /api/v1/vaults/register` | Session + CSRF + Origin | Independently reads `VaultFactory.vaultOf(session.wallet)` on Chain `97` (`1` separate factory RPC call); rejects foreign vaults; seeds `sync_cursors`. |
| `POST /api/v1/vaults/mine/sync` | Session + CSRF + Origin (rate-limited) | Explicit bounded refresh on Chain `97` (**no Multicall assumed**): **`13` required RPC calls** (`eth_blockNumber`, `eth_getBlockByNumber`, plus `11` concrete **`FamilyVault` ABI** calls: `status()`, `getBeneficiaries()` — length gives count without calling `beneficiaryCount()`, `proposalId()`, `reserveBps()`, `intervalSeconds()`, `graceSeconds()`, `lastCheckIn()`, `nonce()`, `depositsPaused()`, `withdrawalsPaused()`, `successionPaused()`), max **`15`** including `2` optional reads (`deadline()`, `pendingExists()`). Uses `>= 6`-confirmed canonical height, reconciles active `beneficiaries.confirmed_onchain` & `lifecycle_status` against `getBeneficiaries()` & canonical `BeneficiariesConfirmed(proposalId, count, wallets)` events inside `db.batch()`; fails closed (`503`) without setting `confirmed_onchain = 1` if RPC verification fails. |
| `GET /api/v1/vaults/mine/readiness` | Session | `{ "ownerEmailVerified", "beneficiariesCount", "allBeneficiaryEmailsVerified", "allBeneficiaryWalletsBound", "allBeneficiariesConfirmedOnchain", "readyToActivate" }` (`beneficiariesCount` is a **derived** count, not a raw event field). **`readyToActivate` is `true` ONLY when owner email is verified, `beneficiariesCount >= 1`, verified on-chain `FamilyVault.getBeneficiaries()` length equals `beneficiariesCount`, and every active D1 beneficiary (`is_active = 1`) matches `lower(onchainWallets[position])` with `email_verified_at IS NOT NULL`, `wallet_bound_at IS NOT NULL`, `confirmed_onchain = 1`, AND `lifecycle_status IN ('onchain_confirmed','active')`** (fails closed `false` if unverified). **Boundary note:** `FamilyVault.activate()` enforces only `onlyOwner`, `status == Created`, and `_beneficiaries.length >= 1` on-chain; email verification, wallet-binding, and D1-matching checks are **application/backend-enforced** and can be bypassed via direct contract calls. |
| `GET /api/v1/vaults/mine/preferences` / `PUT /api/v1/vaults/mine/preferences` | Session (+ CSRF/Origin on PUT) | Reads/updates notification preferences. |

---

## 5. Beneficiaries & Wallet-Binding Challenges

| Method & Path | Auth | Request / Behavior |
|---|---|---|
| `GET /api/v1/vaults/mine/beneficiaries` | Session | Lists `{ "id", "walletAddress", "position", "emailMasked", "emailVerified", "walletBound", "confirmedOnchain", "lifecycleStatus", "isActive" }` *(zero allocations!)* |
| `POST /api/v1/vaults/mine/beneficiaries` | Session + CSRF + Origin | Checks active slot count (`is_active = 1`) `< 5`, unique lowercase wallet, unique `position` (`0..4`). Inserts with `is_active = 1`, `lifecycle_status = 'designated'` (transitions to `'email_pending'` when verification email job enqueued), increments `vaults.beneficiary_count` inside `db.batch()`. |
| `POST /api/v1/beneficiaries/:id/wallet-challenge` | **Authorized (rate-limited + audited)** | **Knowing a beneficiary ID alone grants ZERO access.** Requires **either** (a) single-use, unexpired `challengeAuthToken` scoped to `(beneficiary_id, vault_id)` (atomically consumed via `challenge_auth_consumed_at IS NULL AND challenge_auth_expires_at > ?`), **or** (b) authenticated vault-owner session (with CSRF + Origin). If `beneficiaries.hmac_key_version < CURRENT_HMAC_KEY_VERSION`, opportunistically upgrades `beneficiaries` (+ open dependents) to `CURRENT_HMAC_KEY_VERSION` inside the same `db.batch()`, generates `beneficiary_wallet_challenges` row using **`CURRENT_HMAC_KEY_VERSION`** (`10`-min expiry), logs audit event. |
| `POST /api/v1/beneficiaries/:id/wallet-challenge/verify` | Public (rate-limited, signature-gated) | Recovers signer against stored `message`; checks `signer === expected_wallet_address`, `beneficiary_id`, `vault_id`, `chain_id === 97`, `domain`. Inside `db.batch()` with unique CSPRNG `consumption_token`: consumes challenge (requiring in-batch match of `(email_hmac, hmac_key_version)` & `wallet_address` against active `beneficiaries`, compatible with atomic parent+challenge HMAC rotation) AND updates `beneficiaries.wallet_bound_at`, `lifecycle_status = 'wallet_bound'` **only if `EXISTS`** challenge with that exact `consumption_token`. |
| `PUT /api/v1/vaults/mine/beneficiaries/:id` | Session + CSRF + Origin | Updates email (re-encrypts with `CURRENT` AES key, computes `email_hmac` with **`CURRENT_HMAC_KEY_VERSION`**, resets `email_verified_at = NULL`, `wallet_bound_at = NULL`, `confirmed_onchain = 0`, sets `lifecycle_status = 'email_pending'`, invalidates open verifications & wallet challenges while wiping `delivery_token_ciphertext/iv/tag = NULL` + `delivery_token_wiped_at`) or compacts/updates `position` (`0..4`). |
| `DELETE /api/v1/vaults/mine/beneficiaries/:id` | Session + CSRF + Origin | Sets `is_active = 0`, `confirmed_onchain = 0`, `lifecycle_status = 'removed'`, invalidates open verifications/challenges (wiping any un-wiped `delivery_token_ciphertext/iv/tag = NULL` + `delivery_token_wiped_at`), compacts remaining active positions `0..n-1`, and decrements `vaults.beneficiary_count` inside one `db.batch()`. |

---

## 6. Check-In Relayer & Independently Verified Transaction Tracking

| Method & Path | Auth | Request / Behavior |
|---|---|---|
| `POST /api/v1/vaults/mine/check-in/relay` | Session + CSRF + Origin (rate-limited) | Validates EIP-712 `CheckIn` sig (`EverkeepFamilyVault` v`1`, Chain `97`, `ACTION_CHECK_IN`), **`block.timestamp < signature_expiry <= block.timestamp + 900` (`MAX_CHECK_IN_SIG_LIFETIME = 900s`, matched in updated `FamilyVault.sol` source)** (repeated in consumer!), `vault_eip712_nonce === onchain_nonce`, `status === 'active'`. Inside `db.batch()`: inserts `check_in_records` (`'pending'`), encrypted `signed_checkin_requests` (`status = 'active'`, `CHECKIN_ENC_KEY_V<n>` + AAD), and `background_jobs` (`'pending'`, internal D1 `payload_json = { checkInRecordId, vaultId }`). Actual Queue message dispatched later is strictly **`{ "jobId": "<uuid>" }`**. Signed-request ciphertext is **NOT** wiped until `relayer_transactions` persists (see Architecture Section 5). Returns `202` `{ "checkInId", "status": "pending" }`. |
| `GET /api/v1/vaults/mine/check-in/history` | Session | Cursor-paginated `{ "items": [{ "id", "mode", "status", "txHash", "createdAt" }], "nextCursor" }` |
| `POST /api/v1/vaults/mine/transactions/track` | Session + CSRF + Origin | `{ "txHash", "kind" }` as lookup hint only. Independently verifies Chain `97`, receipt, target, sender, event, block number/hash, `6`-conf depth, reorg status. |
| `GET /api/v1/vaults/mine/transactions` | Session | Cursor-paginated `{ "items": [{ "txHash", "kind", "status": "pending\|confirmed\|failed\|reorged", "blockNumber", "blockHash", "confirmations", "createdAt" }], "nextCursor" }` |

---

## 7. Health, Diagnostics & Resend (Svix) Webhooks

| Method & Path | Auth | Behavior |
|---|---|---|
| `GET /api/v1/health` | Public | `{ "status": "ok" \| "degraded", "chainId": 97 }` |
| `GET /api/v1/ops/diagnostics` | `Authorization: Bearer <OPS_DIAGNOSTICS_TOKEN>` | `{ "syncLagBlocks", "relayerReady", "queueDepth", "estimatedQuotas", "lastCronAt" }` |
| `POST /api/v1/webhooks/resend` | **Svix Raw-Body Verification** | Reads raw body (`req.text()`), verifies `svix-id`, `svix-timestamp` (`±300s`), `svix-signature` with `RESEND_WEBHOOK_SECRET` (`whsec_...`). Generates fresh CSPRNG **`processing_token`** for this invocation. Inside `db.batch()`: (1) `INSERT INTO webhook_receipts (..., processing_token, ...) ON CONFLICT(svix_id) DO NOTHING`; (2) `UPDATE notification_attempts ... WHERE provider_message_id = ? AND status IN (<allowed>) AND EXISTS (SELECT 1 FROM webhook_receipts w WHERE w.svix_id = ? AND w.processing_token = ?)`. Pre-existing receipts never match `processing_token`, guaranteeing duplicate delivery is a strict no-op. DB errors roll back both statements and return `500`. |

---

## 8. Standard Error Envelope
```json
{ "error": { "code": "QUOTA_DEGRADED", "message": "Service temporarily throttled; direct MetaMask check-in remains available.", "requestId": "uuid" } }
```
Codes: `UNAUTHENTICATED` (`401`), `ORIGIN_REJECTED` (`403`), `CSRF_INVALID` (`403`), `FORBIDDEN` (`403`), `NOT_FOUND` (`404`), `RATE_LIMITED` (`429`), `VALIDATION_ERROR` (`400`), `VAULT_NOT_ACTIVE` (`409`), `NONCE_MISMATCH` (`409`), `SIGNATURE_EXPIRED` (`400`), `WEBHOOK_INVALID` (`400`), `RELAYER_UNAVAILABLE` (`503`), `QUOTA_DEGRADED` (`503`).
