# Everkeep Security & Privacy Model

Everkeep runs strictly on **BNB Smart Chain Testnet (Chain ID `97`)** with mock assets (`USDCMock` / `cUSDCMock`). This document describes the actual implemented security controls, encryption boundaries, and limitations.

> **Important disclosures**
> - **No independent security audit** has been completed.
> - **Not a legal will or death-verification service.** Succession follows missed on-chain check-ins and grace-period expiry; it does not verify legal death.
> - **Mock testnet assets only.** `USDCMock` and `cUSDCMock` have no real monetary value.
> - **Personal messages are encrypted at rest by the Worker, NOT end-to-end encrypted.**

---

## 1. On-Chain Confidentiality vs Public Metadata

| Data | Visibility | Storage / Mechanism |
|---|---|---|
| Protected & Available vault balances | **Confidential** | Encrypted `euint64` handles; owner ACL client-side decryption via Zama FHEVM. |
| Beneficiary share allocations (BPS) | **Confidential** | Encrypted `euint16` handles validated via KMS proof (`> 0`, sum `== 10,000`). |
| Deposit, withdrawal & payout amounts | **Not emitted / not stored in D1** | Encrypted on-chain; Solidity events omit plaintext amounts. |
| Beneficiary inherited balance (post-execution) | **Confidential** | Recipient ACL allows matched beneficiary wallet to decrypt only its own `cUSDCMock` balance. |
| Wallet addresses, tx hashes, timestamps, gas, pause flags | **Public** | Inherently observable on BNB Smart Chain Testnet. |
| Vault status (`created`, `active`, `executed`), `lastCheckIn`, `deadline` | **Public** | Readable on-chain. |

---

## 2. Off-Chain Encryption (Worker-Managed AES-256-GCM)

All sensitive off-chain profile and contact fields are encrypted server-side in the Cloudflare Worker using Web Crypto **AES-256-GCM** (12-byte random CSPRNG IV per encryption, 16-byte authentication tag):

| Field | Secret Binding | AAD Binding | Purpose |
|---|---|---|---|
| Owner / beneficiary email | `EMAIL_ENCRYPTION_KEY_V<n>` | `<table>:<id>:<keyVersion>` | Off-chain contact storage (masked on read). |
| Email lookup digest | `EMAIL_HMAC_KEY_V<n>` | HMAC-SHA256 | Duplicate-email detection without plaintext scans. |
| Verification delivery token | `VERIF_TOKEN_ENC_KEY_V<n>` | `email_verif:<table>:<id>:<subjectId>:<keyVersion>` | Temporary encrypted token storage (wiped after confirm/expiry). |
| Beneficiary full name (`1..80` chars) | `MESSAGE_ENCRYPTION_KEY_V<n>` | `bene_name:<beneficiaryId>:<keyVersion>` | Encrypted profile display name. |
| Beneficiary personal message (`0..2,000` chars) | `MESSAGE_ENCRYPTION_KEY_V<n>` | `bene_msg:<vaultId>:<beneficiaryId>:<keyVersion>` | Encrypted private message for future release. |

### Key Isolation & Failure Semantics
- **`MESSAGE_ENCRYPTION_KEY_V1`** is dedicated strictly to beneficiary names and personal messages. There is **no fallback** to email encryption keys.
- All encryption keys must be exact 32-byte (64-hex-char) values. Missing or malformed keys **fail closed** (`503 QUOTA_DEGRADED`).
- Plaintext names, messages, keys, IVs, tags, and ciphertexts are never logged or returned unnecessarily to clients. Profile endpoints send `Cache-Control: no-store`.
- **Trust boundary:** Because the Worker holds `MESSAGE_ENCRYPTION_KEY_V<n>` to decrypt authorized requests, this is **encryption at rest**, not end-to-end encryption. It protects against raw D1 exposure, not against a compromised Worker runtime or Cloudflare secret store.
- **Rotation limitation:** Schema and crypto code enforce versioned keys (`V<n>`), and unreadable rows return `nameUnavailable: true` / `messageUnavailable: true` (never empty string `""`). A batch re-encryption runner for `MESSAGE_ENCRYPTION_KEY_V<n>` is not yet implemented.

---

## 3. Access Control & Succession Lifecycle Restrictions

- **Authentication:** Wallet ownership verified via Chain 97 SIWE nonces (`auth_nonces`, single-use, 5-minute TTL). Sessions use hashed `HttpOnly` `__Host-` cookies (`auth_sessions`) with rotated CSRF tokens (`X-CSRF-Token`) and `Origin` validation on mutations.
- **Owner isolation (IDOR prevention):** All beneficiary profile and message endpoints join `vaults` on `v.owner_user_id = session.user_id` and `b.is_active = 1`. Cross-owner requests return `404`.
- **Executed-vault lock:** All six beneficiary mutation routes (`POST` create, `PUT` email, `DELETE` beneficiary, `PUT` name, `PUT` message, `DELETE` message) call `requireVaultNotExecutedOnchain()`:
  - Rejects with `409` if D1 already marks the vault `executed` **or** if live Chain 97 `FamilyVault.status()` returns `2` (`executed`).
  - Fails closed with `503` if Chain 97 RPC verification fails, times out, returns a mismatched chain ID, or returns an invalid status enum.
  - Repeats `v.status != 'executed'` SQL `EXISTS` predicates inside every mutating statement / `db.batch([...])`.
- **Residual cross-system race:** BSC Testnet and Cloudflare D1 do not share atomic consensus. A `SuccessionExecuted` transaction mined between the `eth_call` check and the D1 write commit can create a narrow TOCTOU window.
- **Unavailable-ciphertext protection:** If a saved message cannot be decrypted under the active key configuration, empty/whitespace saves are rejected with `409` (cannot silently wipe ciphertext), and non-empty replacements require explicit `confirmOverwrite: true`. Explicit deletion uses `DELETE .../message` with its own confirmation dialog.
- **Beneficiary removal & deletion retention:** Removing a beneficiary atomically deactivates the row and deletes its `beneficiary_messages` row from **live D1**. Historical snapshots in Cloudflare D1 Time Travel or manual backups expire according to retention policy and are not immediately purged by a row delete.
- **Owner-only access today:** Before succession executes, the owner can view, edit, overwrite, and delete their messages. After execution, owner edits are locked while read-only viewing remains available. **Beneficiary-facing message retrieval/release (Phase 4C) is not implemented yet.**

---

## 4. Client-Side Privacy Controls

- Confidential balances decrypted via `@zama-fhe/sdk@3.10.0` use fresh in-memory `MemoryStorage` instances and clear plaintext on Hide, logout, disconnect, account switch, or error.
- Personal messages are never written to `localStorage`, `sessionStorage`, or `IndexedDB`, and never rendered in dashboard summaries, activity feeds, or notifications.
- `BeneficiaryProfileEditor.tsx` uses generation and mount refs (`loadGenRef`, `mountedRef`) to discard stale async profile responses after close, unmount, beneficiary change, or account switch.

---

## 5. Deferred & External Dependencies

- **Outbound email / Resend:** Not configured or operational. No email notifications or verification links are currently delivered.
- **Beneficiary message release:** Not implemented yet (Phase 4C).
- **Proxy dependency:** `cUSDCMock` is deployed behind an ERC-1967 proxy governed by `BNB_TESTNET_DAO`. Everkeep treats external token contract behavior as an external dependency.
- **Rate limiting & quotas:** Authoritative D1 `rate_limit_buckets` and `usage_counters` fail closed (`QUOTA_DEGRADED`) if D1 is unreachable.
