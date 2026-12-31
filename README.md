# Everkeep

Confidential family financial protection on **BNB Smart Chain Testnet (Chain ID `97` / `0x61`)** using **Zama Fully Homomorphic Encryption (FHE)**.

Everkeep lets a wallet owner deploy a dedicated, non-upgradeable `FamilyVault` smart contract, split confidential `cUSDCMock` deposits into encrypted **Protected** and **Available** buckets, assign up to five beneficiaries with encrypted share allocations, periodically check in, and enable permissionless atomic succession if check-ins and the grace period expire.

> **Testnet Notice:** Everkeep runs strictly on **BNB Smart Chain Testnet (Chain ID `97`)** with **mock tokens** (`cUSDCMock` / `USDCMock`). It is a hackathon prototype — not a legal will, not proof of death, not audited by an independent third party, and not intended for mainnet funds or real USDC.

<p align="center">
  <img src="docs/assets/screenshots/everkeep-landing.png" alt="Everkeep production landing page on BNB Smart Chain Testnet" width="900" />
  <br />
  <em>Live production landing page (<a href="https://everkeep-63b.pages.dev">everkeep-63b.pages.dev</a>) showing navigation, hero, and illustrative Family Vault preview.</em>
</p>

---

## Production Deployment

| Component | URL |
| :--- | :--- |
| **Web Application (Cloudflare Pages)** | [https://everkeep-63b.pages.dev](https://everkeep-63b.pages.dev) |
| **API Worker (Cloudflare Workers)** | [https://everkeep-api-production.emaximuse90.workers.dev](https://everkeep-api-production.emaximuse90.workers.dev) |
| **Network** | BNB Smart Chain Testnet (`tBNB`, Chain ID `97`, hex `0x61`) |
| **Explorer** | [https://testnet.bscscan.com/](https://testnet.bscscan.com/) |

No custom production domain is configured; the application is served from the Cloudflare Pages `*.pages.dev` domain with same-origin `/api/*` routing over a Pages Function Service Binding.

---

## Problem and Solution

**Problem:** Families holding digital assets need a way to coordinate inheritance without exposing sensitive balances, shares, or private contact details on a public ledger — and without handing custody to a centralized administrator.

**Solution:**
- **Confidential allocations & balances:** Deposit splits, reserve amounts, withdrawals, and per-beneficiary basis-point shares are handled as FHE-encrypted values (`euint16`, `euint64`, `euint128`) using `@zama-fhe/sdk@3.10.0` (protocol ID `10001`).
- **Beneficiary management:** Vault owners register 1–5 unique beneficiary wallets (with optional off-chain email verification and optional wallet binding) and confirm encrypted shares via a 2-step KMS validity proof.
- **Inactivity-based succession:** Owners periodically check in (`checkIn()`). If both the check-in interval and grace period expire and succession is not paused, anyone can execute atomic confidential distribution to the confirmed beneficiary wallets.
- **Authorized client-side decryption:** Vault balances and spendable `cUSDCMock` balances are decrypted only in the user's browser via EIP-712 authorization — plaintext financial values are never sent to or stored by the backend.

---

## Deployed Testnet Contracts (Chain ID `97`)

**Owner Wallet (Demo Vault):** [`0x96079047dfa1378a8f36837f119fd23cd9173f48`](https://testnet.bscscan.com/address/0x96079047dfa1378a8f36837f119fd23cd9173f48)

| Contract | Address | Status |
| :--- | :--- | :--- |
| **M7 `VaultFactory` (Current)** | [`0x30a904308e8bd903E236E93B4E09342B0A09D08F`](https://testnet.bscscan.com/address/0x30a904308e8bd903E236E93B4E09342B0A09D08F) | Deployed at block `150871573` (enforces `900s` `checkInBySig` expiry cap). **Source verified on BscScan:** [`#code`](https://testnet.bscscan.com/address/0x30a904308e8bd903E236E93B4E09342B0A09D08F#code) (package in `m7/bscscan-verification/`). |
| **Demo `FamilyVault` (Live)** | [`0xb29d2b4b77795516a849da94a5fcdb1396ad18d4`](https://testnet.bscscan.com/address/0xb29d2b4b77795516a849da94a5fcdb1396ad18d4) | `Active` (`70%` reserve / `30%` available, `14d` interval, `7d` grace, `2` confirmed beneficiaries). Succession has **not** been executed on this live vault. |
| **`cUSDCMock` (ERC-7984 Proxy)** | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) | Verified on Chain `97` (`6` decimals, Zama protocol ID `10001`). Mock test token only. |
| **`USDCMock` (Underlying BEP-20)** | [`0xF468c93b4f9c5fc72698d0674b7c5C61CeD124DC`](https://testnet.bscscan.com/address/0xF468c93b4f9c5fc72698d0674b7c5C61CeD124DC) | Verified underlying mock token wrapped into `cUSDCMock`. |
| **Legacy `VaultFactory` (Obsolete)** | [`0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94`](https://testnet.bscscan.com/address/0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94) | Historical reference only — **do not use** (lacks `900s` `checkInBySig` expiry cap). |

<p align="center">
  <img src="docs/assets/screenshots/everkeep-factory-verified.png" alt="M7 VaultFactory verified on BscScan Testnet" width="900" />
  <br />
  <em>M7 <code>VaultFactory</code> source verification on BscScan Testnet (Exact Match, Solidity <code>v0.8.27+commit.40a35a09</code>, <code>cancun</code>, optimizer enabled with <code>200</code> runs, Standard JSON input, MIT).</em>
</p>

### Live BNB Testnet Transaction Evidence

| Lifecycle Step | Transaction |
| :--- | :--- |
| M7 `VaultFactory` deployment | [`0xf9b95bffdbf2259203543bcc5395e94045313703240d2eeb88f28add3f89806f`](https://testnet.bscscan.com/tx/0xf9b95bffdbf2259203543bcc5395e94045313703240d2eeb88f28add3f89806f) |
| Vault creation (`createDefaultVault()`, `0x193a3022`) | [`0xe5cdf564aa0978f241b4504b80dd82d8539c52bad09a3b8a1e462eaa6cf14fb3`](https://testnet.bscscan.com/tx/0xe5cdf564aa0978f241b4504b80dd82d8539c52bad09a3b8a1e462eaa6cf14fb3) |
| Beneficiary confirmation (`proposalId = 1`, `count = 2`) | [`0x962c0d06162412162a95dac7dbbe2abbeca98ce4b3515a105b847500a109c13e`](https://testnet.bscscan.com/tx/0x962c0d06162412162a95dac7dbbe2abbeca98ce4b3515a105b847500a109c13e) |
| Vault activation (`activate()`, `0x0f15f4c0`) | [`0x6f6b44982e5657b58061c0272efebb3af22e938ca69c221d43f9161e0a7b8cc0`](https://testnet.bscscan.com/tx/0x6f6b44982e5657b58061c0272efebb3af22e938ca69c221d43f9161e0a7b8cc0) |
| Confidential deposit (`100 cUSDCMock`) | [`0x445c06cfbfc37cd85ef5264a390ac9efe79ba84fc87a7248d0e59e68eb2a8784`](https://testnet.bscscan.com/tx/0x445c06cfbfc37cd85ef5264a390ac9efe79ba84fc87a7248d0e59e68eb2a8784) (`70` Protected / `30` Available) |
| Confidential withdrawal (`10 cUSDCMock`) | [`0x99df097d306a50279948876aab0bd81ff67e3aabb41d68e94d896f5e20efa899`](https://testnet.bscscan.com/tx/0x99df097d306a50279948876aab0bd81ff67e3aabb41d68e94d896f5e20efa899) (`70` Protected untouched / `20` Available remaining) |
| Direct owner check-in (`checkIn()`, `0x183ff085`) | [`0x2d6f4d55d99e3e7391141ee429bf493fda05d2ea00ee41e5d08a4059d8f524c6`](https://testnet.bscscan.com/tx/0x2d6f4d55d99e3e7391141ee429bf493fda05d2ea00ee41e5d08a4059d8f524c6) (block `151133547`, `lastCheckIn = 1798471494`, `deadline = 1800285894`, `gasUsed = 34,489`) |
| Succession execution (`executeSuccession()`) | **Local Hardhat Chain `31337` FHEVM mock only** (`test/production/FamilyVault.test.ts`). Not executed on live demo vault. |

#### Confidential Deposit Evidence (BNB Smart Chain Testnet)
![Everkeep confidential deposit transaction on BscScan Testnet](docs/assets/screenshots/everkeep-deposit-transaction.png)
*`confidentialTransferAndCall` deposit of `100 cUSDCMock` (mock test token) on Chain ID `97` — tx [`0x445c06cf...2a8784`](https://testnet.bscscan.com/tx/0x445c06cfbfc37cd85ef5264a390ac9efe79ba84fc87a7248d0e59e68eb2a8784) (`Status: Success`, block `151113634`, `0 BNB`).*

#### Confidential Withdrawal Evidence (BNB Smart Chain Testnet)
![Everkeep confidential withdrawal transaction on BscScan Testnet](docs/assets/screenshots/everkeep-withdrawal-transaction.png)
*`withdrawAvailable` (`0x613cecb4`) withdrawal of `10 cUSDCMock` (mock test token) on Chain ID `97` — tx [`0x99df097d...efa899`](https://testnet.bscscan.com/tx/0x99df097d306a50279948876aab0bd81ff67e3aabb41d68e94d896f5e20efa899) (`Status: Success`, block `151114992`, `24` logs).*

---

## Implemented Features

- **Wallet connection & SIWE authentication:** Supports injected **MetaMask** and **WalletConnect** (`@walletconnect/ethereum-provider@2.26.2`, pinned to Chain ID `97`, QR modal on desktop and deep links on mobile). SIWE messages are encoded as `0x`-prefixed UTF-8 hex bytes (`[hexMessage, normalizedAddress]`) for `personal_sign`.
- **Deterministic provider & session lifecycle:** Prefers injected MetaMask over a passive WalletConnect session; preserves explicit WalletConnect selection across refresh; separates backend `logout()` from wallet disconnect; cancels in-flight authentication attempts on account change, disconnect, manual cancel, or logout; displays mobile pending-signature guidance during WalletConnect signing. *(Note: end-to-end physical-device WalletConnect lifecycle testing across all mobile browsers remains separate from automated unit tests.)*
- **Dedicated `FamilyVault` creation & registration:** Strictly one non-upgradeable vault per owner (`VaultFactory.createDefaultVault()`), with idempotent backend registration (`POST /api/v1/vaults/register`) and bounded Chain `97` state sync (`POST /api/v1/vaults/mine/sync`).
- **Beneficiary management & confirmation:** Up to `5` unique wallets with encrypted `euint16` basis-point shares validated on-chain via KMS 1-bit validity proof (`> 0` and sum `== 10,000` BPS). Optional wallet ownership verification UI; email verification is decoupled from activation for testnet demos.
- **Confidential deposits & withdrawals:** ERC-7984 `confidentialTransferAndCall` deposits with encrypted reserve split; `withdrawAvailable(externalEuint64, bytes)` uses encrypted clamping so the Protected bucket cannot be withdrawn.
- **Client-side FHE balance decryption:** Owner `cUSDCMock` balance, Protected reserve, and Available balance are decrypted strictly client-side via `@zama-fhe/sdk@3.10.0`. The FHE client invalidates automatically on account, chain, or provider changes.
- **Owner check-in & pause controls:** Direct `checkIn()` (`0x183ff085`) resets `lastCheckIn` and `deadline()`. Independent `setDepositsPaused`, `setWithdrawalsPaused`, and `setSuccessionPaused` toggles are verified through explicit transaction review and receipt validation.
- **Permissionless succession:** Once `block.timestamp >= deadline()` and `!successionPaused`, any wallet can invoke `executeSuccession()` (`0x64cf5878`). Transfers execute atomically and zero `_protected`/`_available` handles on success.
- **Public beneficiary inspection (`/beneficiary`):** Account-free route requiring no login or wallet binding. Reads live Chain `97` state and remains read-only before succession; after execution (`status === Executed`), matched beneficiaries can decrypt only their own `cUSDCMock` balance.
- **Backend API, rate limiting & background jobs:** Hono Worker on Cloudflare Workers with `HttpOnly` cookie sessions, CSRF + Origin enforcement, edge rate limiting (`EDGE_RATE_LIMITER`) plus D1 buckets, AES-256-GCM envelope encryption for emails and verification tokens, Cloudflare Queues + DLQ, three scheduled Cron triggers (`*/5 * * * *`, `*/15 * * * *`, `0 * * * *`), and reorg-aware event indexing.

### Authenticated Dashboard Overview
![Everkeep authenticated dashboard showing active FamilyVault](docs/assets/screenshots/everkeep-dashboard.png)
*Authenticated Overview dashboard on BNB Smart Chain Testnet (Chain ID `97`) showing the active `FamilyVault` (`70%` reserve ratio), masked encrypted balance card (`Reveal` requires client-side EIP-712 authorization), and current check-in status (`14d` interval, `7d` grace).*

### Confidential Vault Balances (Zama FHE Client-Side Decryption)
![Everkeep decrypted confidential vault balances via Zama FHE](docs/assets/screenshots/everkeep-confidential-balances.png)
*Live client-side Zama FHE balance decryption on BNB Smart Chain Testnet (Chain ID `97`, mock `cUSDCMock` token only) showing **`70.00 cUSDC` Protected (70%)**, **`20.00 cUSDC` Available (30%)**, and **`90.00 cUSDC` total** following the `100 cUSDCMock` deposit and `10 cUSDCMock` withdrawal. Plaintext balances are decrypted strictly inside the browser and never sent to the backend.*

### Beneficiary Management
![Everkeep beneficiary management showing two confirmed on-chain slots](docs/assets/screenshots/everkeep-beneficiaries.png)
*Beneficiaries workspace displaying both confirmed on-chain slots (`2/5` active, `On-chain slot: Confirmed`, `Activation: Ready`). Beneficiary email verification remains `Verification pending` because live outbound email delivery (Resend) is not yet configured, and wallet ownership binding is optional.*

---

## Architecture

```text
Browser (React 19 + Vite 6 + Tailwind v4 + @zama-fhe/sdk + WalletConnect)
   │
   ├── Wallet RPC / Signing ──▶ MetaMask or WalletConnect (BNB Smart Chain Testnet, 97)
   ├── FHE Encrypt / Decrypt ─▶ Zama FHEVM Relayer / KMS (client-side only)
   └── Same-origin /api/* ────▶ Cloudflare Pages Function (functions/api/[[path]].ts)
                                  │  strips untrusted forwarding headers
                                  ▼  Service Binding (env.API)
                               Hono API Worker (everkeep-api-production)
                                  ├── D1 Database (everkeep-db-production)
                                  ├── Cloudflare Queues (everkeep-jobs-production + DLQ)
                                  ├── Cron Triggers (*/5, */15, 0 *)
                                  └── BSC Testnet RPC (read-only verification & indexing)
```

### Technology Stack

- **Smart Contracts:** Solidity `0.8.27` (`evmVersion: cancun`, `viaIR: true`, optimizer `200` runs), Hardhat, Zama FHEVM host contracts, OpenZeppelin confidential contracts (ERC-7984)
- **Frontend:** React `19.1`, Vite `6.3`, TypeScript `5.8`, Tailwind CSS `4.1`, `ethers` `6.18`, `@zama-fhe/sdk` `3.10.0`, `@walletconnect/ethereum-provider` `2.26.2`, `lucide-react`
- **Backend:** Cloudflare Workers, Hono `4.9.8`, Drizzle ORM `0.44.5`, Cloudflare D1, Queues, Cron Triggers, TypeScript `5.8`, Wrangler `4.37.1`

---

## Security and Privacy Design

| Data | On-Chain / Backend Storage |
| :--- | :--- |
| Protected & Available vault balances | Encrypted `euint64` handles (owner-only ACL decryption) |
| Individual beneficiary shares | Encrypted `euint16` handles (1-bit KMS validity proof only) |
| Deposit, withdrawal & payout amounts | Never emitted in Solidity events; never sent to or stored in D1 |
| Beneficiary inherited balance | Decrypted strictly client-side via ERC-7984 recipient ACL |
| Owner & beneficiary email addresses | Encrypted at rest with AES-256-GCM (versioned keys) |
| Verification tokens | CSPRNG tokens stored as SHA-256 hashes (raw tokens encrypted at rest) |
| Addresses, tx hashes, timestamps, gas, pause flags | Public on BNB Smart Chain |

Additional controls:
- `functions/api/[[path]].ts` strips untrusted forwarding headers (`x-forwarded-for`, `x-real-ip`, `x-client-ip`, `true-client-ip`, `forwarded`, `cf-connecting-ipv6`, `x-cluster-client-ip`) before invoking the API Worker via Service Binding.
- Session tokens use `HttpOnly` cookies (never stored in `localStorage` or `sessionStorage`); CSRF tokens are held strictly in memory.
- Authentication attempts use monotonically increasing attempt IDs (`authCancellation.ts`); cancellation, account changes, disconnects, and `logout()` immediately invalidate pending attempts so late `personal_sign`, `/auth/verify`, or `/api/v1/me` responses cannot restore a session or CSRF token.
- Relayer and email encryption keys are configured as Worker secrets, never exposed to frontend `VITE_*` variables.

---

## Local Development

### Prerequisites
- Node.js (LTS recommended) and `npm`
- MetaMask (or a WalletConnect-compatible wallet) configured for BNB Smart Chain Testnet (Chain ID `97`)

### Repository Structure
```text
apps/
  api/        Cloudflare Workers + Hono backend, D1 schema/migrations, Queue jobs, tests
  web/        React 19 + Vite 6 + TypeScript + Tailwind v4 frontend & tests
contracts/    VaultFactory.sol, FamilyVault.sol, interfaces, FHEVM config
docs/         Specifications, operations runbook, verification records, stage reports
functions/    Cloudflare Pages Function proxy (functions/api/[[path]].ts)
m7/           M7 VaultFactory candidate artifacts & BscScan verification package
scripts/      Deployment preparation & read-only check scripts
test/         Hardhat production & POC smart-contract tests
```

### Install Dependencies
```bash
npm install
npm --prefix apps/api install
npm --prefix apps/web install
```

### Environment Variables (Names Only — Never Commit Real Secrets)
- **Root (`.env`, template in `.env.example`):** `BSC_TESTNET_RPC_URL`, `BSC_TESTNET_CHAIN_ID`, `BSC_TESTNET_PRIVATE_KEY` *(local disposable testnet key only, optional)*, `BSC_TESTNET_PUBLIC_ADDRESS`, `ZAMA_RELAYER_URL`, `ZAMA_CHAIN_PRESET`, `EXPLORER_BASE_URL`, `USDC_MOCK_ADDRESS`, `CUSDC_MOCK_ADDRESS`.
- **Frontend (`apps/web/.env.local`, gitignored):** `VITE_WALLETCONNECT_PROJECT_ID` *(optional; WalletConnect disables gracefully if unset)*. Never put private keys or API secrets in `VITE_*` variables.
- **Backend Worker (`apps/api/.dev.vars` locally; Cloudflare Worker secrets in production):**
  - Secrets: `RATE_LIMIT_IP_KEY`, `EMAIL_ENCRYPTION_KEY_V1`, `VERIF_TOKEN_ENC_KEY_V1`, `EMAIL_HMAC_KEY_V1`
  - Non-secret vars (`apps/api/wrangler.toml`): `ENVIRONMENT`, `CHAIN_ID`, `FACTORY_ADDRESS`, `CUSDC_MOCK_ADDRESS`, `USDC_MOCK_ADDRESS`, `BSC_TESTNET_RPC_PRIMARY`, `BSC_TESTNET_RPC_FALLBACK`, `MAX_CHECK_IN_SIG_LIFETIME_SECONDS`, `QUEUE_OPS_SOFT_CAP_DAILY`, `D1_WRITES_SOFT_CAP_DAILY`, `RESEND_EMAILS_SOFT_CAP_DAILY`, `RETENTION_NOTIFICATION_DAYS`, `MAX_REORG_SEARCH_DEPTH`, `CURRENT_EMAIL_KEY_VERSION`, `CURRENT_VERIF_TOKEN_ENC_KEY_VERSION`, `CURRENT_HMAC_KEY_VERSION` (`APP_ORIGIN` is configured on the live Worker for `https://everkeep-63b.pages.dev`).

### Run Locally
```bash
# Backend API Worker (local D1 only)
npm --prefix apps/api run d1:migrate:local
npm --prefix apps/api run dev:local

# Frontend dev server (http://127.0.0.1:5173)
npm --prefix apps/web run dev
```

### Build & Typecheck
```bash
npm --prefix apps/api run typecheck
npm --prefix apps/web run typecheck
npm --prefix apps/web run build
```

---

## Testing & Verified Results

Results are reported separately by layer. Automated tests do **not** constitute an independent third-party security audit.

| Suite | Command | Environment | Result |
| :--- | :--- | :--- | :--- |
| **Frontend** | `node --test apps/web/test/*.test.mjs` | Node.js test runner | **`152 / 152` passed** (`0` failed, exit `0`) |
| **Backend** | `node --test apps/api/test/*.test.mjs` | Node.js test runner + in-memory D1 SQLite | **`69 / 69` passed** (prior recorded run) |
| **Smart Contracts** | `npx hardhat test --config hardhat.isolated.config.ts test/production/FamilyVault.test.ts test/production/VaultFactory.test.ts` | Local Hardhat Chain `31337` (Zama FHEVM mock) | **`24 / 24` passed** (prior recorded run; includes grace period, exact `deadline()`, permissionless succession, atomic 5-recipient rollback, beneficiary ACL checks) |

### Frontend / Backend Checks
```bash
npm --prefix apps/api test
npm --prefix apps/web test
```

*Note on local Hardhat tests:* Do not run `npx hardhat test --no-compile` against stale Chain `97` artifacts; use an isolated Hardhat config targeting `chainId: 31337` so `fhevmTemp` mock remappings compile cleanly.

---

## Limitations and Disclosures

- **Testnet only:** Deployed strictly on BNB Smart Chain Testnet (Chain ID `97`). There is no mainnet deployment.
- **Mock tokens:** `cUSDCMock` and `USDCMock` are testnet mock assets with no real value.
- **Not a legal will or death verification:** Succession is triggered solely by missed on-chain check-ins and an expired grace period.
- **Public metadata:** Addresses, transaction hashes, timestamps, gas, and pause flags remain publicly observable on BNB Smart Chain.
- **No third-party audit:** Everkeep has not completed an independent paid security audit.
- **Email delivery deferred:** Resend is not configured for live outbound email delivery (local development uses a strictly local-only verification inbox gated on `ENVIRONMENT === "local"`).
- **Live demo vault protected:** Succession has **not** been executed on `0xb29d2b4b77795516a849da94a5fcdb1396ad18d4`; succession behavior is demonstrated through local Hardhat Chain `31337` tests.
- **Beneficiary inspection:** Read-only prior to succession; inherited balance decryption is available only after `status === Executed`.
- **Relayed check-in UI deferred:** The `checkInBySig` contract path (`900s` expiry cap) and backend relayer exist, while the owner UI uses direct `checkIn()`.
- **No custom domain:** Hosted on Cloudflare's `*.pages.dev` and `*.workers.dev` URLs.

---

## Project Status

Core smart contracts (including BscScan-verified M7 `VaultFactory`), Cloudflare backend/indexer, React/Zama FHE frontend, WalletConnect integration, authentication cancellation/logout race protections, and production Cloudflare deployment are complete. Remaining submission activities are final demo capture and hackathon portal submission.

---

## License

MIT
