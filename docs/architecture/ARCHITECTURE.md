# Everkeep Architecture

Everkeep is a confidential family financial-protection and inactivity-based succession application deployed on **BNB Smart Chain Testnet (Chain ID `97`)** using **Zama Fully Homomorphic Encryption (FHE)**.

> **Testnet only.** Everkeep uses mock assets (`USDCMock` / `cUSDCMock`) with no real monetary value. It is not a legal will, does not verify death, and has not undergone an independent security audit.

---

## System Overview

```text
Browser (React 19 + Vite 6 + TypeScript + Tailwind 4)
  ├── Wallet RPC & signing  ──► MetaMask or WalletConnect (Chain ID 97)
  ├── FHE encrypt / decrypt ──► Zama FHEVM Relayer / KMS (client-side via @zama-fhe/sdk@3.10.0)
  └── Same-origin /api/*    ──► Cloudflare Pages Function (functions/api/[[path]].ts)
                                     │ Service Binding
                                     ▼
                              Hono API Worker (everkeep-api-production)
                                ├── Cloudflare D1 (everkeep-db-production)
                                ├── Cloudflare Queues + DLQ
                                ├── Scheduled Cron Triggers (3 triggers)
                                └── BSC Testnet JSON-RPC (primary + fallback)
```

---

## Components & Responsibilities

### 1. Frontend (`apps/web/`)
- **Framework:** React `19.1`, Vite `6`, TypeScript `5.8`, Tailwind CSS `4.1`, `ethers` `6.18`, `@zama-fhe/sdk` `3.10.0`, `@walletconnect/ethereum-provider` `2.26.2`, `lucide-react`.
- **Primary navigation (5 sections):** `Home` (`/app/dashboard`), `Beneficiaries` (`/app/beneficiaries`), `Funds` (unified `Add money` / `Withdraw` tabs over `/app/deposit` & `/app/withdraw`), `Activity` (`/app/activity`), `Settings` (`/app/settings`).
- **Secondary navigation & deep links:** `Check-in` (`/app/check-in`), `Setup` (`/app/setup`), `Notifications` (`/app/notifications`), `Security` (`/app/security`), `Help` (`/app/help`), and public account-free beneficiary inspection (`/beneficiary`).
- **Key responsibilities:**
  - Wallet connection and SIWE authentication (`__Host-` `HttpOnly` cookie sessions + CSRF rotation).
  - Guided 2-step vault setup (`70%` protected reserve / `14d` check-in interval / `7d` grace period defaults).
  - Client-side FHE encryption for beneficiary share proposals (`euint16` BPS summing to `10,000`), deposits, and withdrawals (`euint64`).
  - Client-side FHE decryption for owner balances (`Protected`, `Available`, and wallet `cUSDCMock`) with fresh `MemoryStorage` instances and zero browser-storage plaintext caching.
  - Owner-only beneficiary profile and encrypted personal-message editor (`BeneficiaryProfileEditor.tsx`).
  - Plain-language check-in countdown derived from the authoritative contract deadline (`deadline = lastCheckIn + intervalSeconds + graceSeconds`), with emergency succession execution kept separate behind a collapsed disclosure.

### 2. Backend API (`apps/api/`)
- **Runtime:** Cloudflare Workers (`everkeep-api-production`), Hono `4.9.8`, Drizzle ORM `0.44.5`, TypeScript `5.8`, Wrangler `4.37.1`.
- **Same-origin proxy:** Cloudflare Pages Function (`functions/api/[[path]].ts`) forwards `/api/*` requests to the API Worker via a Service Binding, stripping untrusted forwarding headers and preserving `CF-Connecting-IP`.
- **Core route groups:**
  - Auth & sessions (`/api/v1/auth/*`, `/api/v1/me/*`) — Chain 97 SIWE nonces, single-use verification, `HttpOnly` session cookies, Origin + CSRF checks, D1 rate limiting.
  - Vault discovery, sync & readiness (`/api/v1/vaults/*`) — bounded Chain 97 RPC reads (`13` required calls, max `15`), `FamilyVault` registration, transaction tracking, and readiness computation.
  - Beneficiaries & encrypted emails (`/api/v1/vaults/mine/beneficiaries*`, `/api/v1/beneficiaries/:id/wallet-challenge*`).
  - Beneficiary profiles & encrypted personal messages (`/api/v1/vaults/mine/beneficiaries/:id/profile`, `.../name`, `.../message`) — Worker-managed AES-256-GCM using dedicated `MESSAGE_ENCRYPTION_KEY_V<n>`.
  - Notifications (`/api/v1/notifications*`) — owner-scoped notification records and read state.
  - Health (`/api/v1/health`) — public Chain 97 liveness endpoint.
- **Background jobs & crons:**
  - `*/5 * * * *`: Queue dispatcher and DLQ sweep (`JOBS_QUEUE` / `DLQ`).
  - `*/15 * * * *`: Check-in reminder and eligibility scanner (never executes succession automatically).
  - `0 * * * *`: Safe retention cleanup for terminal records.
- **Execution guard:** All six beneficiary mutation routes (`POST`, `PUT` email, `DELETE` beneficiary, `PUT` name, `PUT` message, `DELETE` message) call `requireVaultNotExecutedOnchain()` to verify both D1 state and live Chain 97 `FamilyVault.status()` before mutating D1 (`409` if executed, `503` if RPC cannot be verified).

### 3. Smart Contracts (`contracts/`)
- **Compiler / framework:** Solidity `0.8.27`, Hardhat `2.30.0`, `@fhevm/solidity` `0.11.1`, `@openzeppelin/confidential-contracts` `0.5.3`.
- **`VaultFactory.sol`:** Deploys dedicated, non-upgradeable `FamilyVault` contracts (strictly one per owner). The current M7 factory enforces a `900s` expiry cap on `checkInBySig`.
- **`FamilyVault.sol`:**
  - Lifecycle enum: `0 = Created`, `1 = Active`, `2 = Executed`.
  - Requires at least one confirmed beneficiary slot before `activate()`.
  - Splits incoming ERC-7984 `confidentialTransferAndCall` `cUSDCMock` deposits into encrypted `Protected` and `Available` `euint64` buckets using `euint128` arithmetic.
  - `withdrawAvailable(externalEuint64, bytes)` clamps withdrawals to the encrypted `Available` bucket.
  - Stores `1–5` unique beneficiary wallets with encrypted `euint16` basis-point shares validated by KMS proof (`> 0`, sum `== 10,000`).
  - `deadline() = lastCheckIn + intervalSeconds + graceSeconds`.
  - Permissionless atomic `executeSuccession()` distributes confidential balances once `block.timestamp >= deadline()` and succession is not paused.
  - Zero admin/rescue/sweep/upgrade functions; no plaintext financial amounts or emails emitted in events.
- **Verification package:** `m7/` retains the compiled artifacts and BscScan Standard JSON verification files for the deployed M7 `VaultFactory`.

### 4. Database Schema & Migrations (`apps/api/drizzle/`)
Cloudflare D1 (SQLite) forward-only migrations:

| Migration | Purpose |
|---|---|
| `0000_initial_schema.sql` | Core schema (26 tables): users, auth nonces/sessions, vaults, beneficiaries, email verification & wallet-challenge tables, background jobs, relayer/check-in records, blockchain events/transactions, notifications, quotas, rotation state, audit events. |
| `0001_notification_read_and_delivery.sql` | Adds nullable `delivered_at` and `read_at` columns, `'delivered'` status check value, and `idx_notif_vault_sched` index on `notification_attempts`. |
| `0002_beneficiary_profiles_and_messages.sql` | Additive Phase 4B migration: adds nullable encrypted `name_ciphertext`, `name_iv`, `name_tag`, and `name_key_version` columns to `beneficiaries`, and creates `beneficiary_messages` (`UNIQUE(beneficiary_id)`, `ON DELETE CASCADE`, `encryption_scheme = 'aes-256-gcm'`). Zero plaintext name or message columns. |

---

## Feature Implementation Status

| Area | Status | Notes |
|---|---|---|
| Vault creation, activation & lifecycle | **Implemented** | Deployed on BSC Testnet (Chain ID `97`). |
| Confidential deposits & withdrawals | **Implemented** | `cUSDCMock` (ERC-7984), client-side FHE encrypt/decrypt. |
| Beneficiaries & encrypted share allocations | **Implemented** | 1–5 slots, `%` UI with `Split evenly`, exact integer BPS (`10,000`). |
| Beneficiary names & personal messages (Phase 4B) | **Implemented** | Owner-only management before execution; Worker-managed AES-256-GCM at rest; locked after execution; message deleted on beneficiary removal. |
| Beneficiary-facing message release / retrieval (Phase 4C) | **Not implemented** | Deferred. Beneficiaries cannot retrieve released messages yet. |
| Outbound email delivery / Resend (Phase 4D) | **Not configured / Deferred** | No email provider is configured; email verification remains optional for allocation and activation. |
| Check-in & succession execution | **Implemented** | Direct owner `checkIn()` live on testnet. Succession execution verified on local Hardhat FHEVM mock (`24/24` tests); not executed on the live demo vault. |
| Relayed check-in UI | **Removed from normal UI** | Deferred from ordinary check-in experience; contract keeps `checkInBySig`. |
