# Everkeep

Confidential family financial protection on **BNB Smart Chain Testnet (Chain ID `97`)**, powered by **Zama Fully Homomorphic Encryption (FHE)**.

Everkeep lets a wallet owner deploy a dedicated, non-upgradeable `FamilyVault` smart contract, split confidential `cUSDCMock` deposits into encrypted **Protected** and **Available** balances, assign up to five beneficiaries with encrypted share percentages and private personal messages, check in on a regular schedule, and enable permissionless atomic succession if check-ins and the grace period expire.

> **Testnet Notice**
> - Everkeep runs strictly on **BNB Smart Chain Testnet (Chain ID `97` / `0x61`)**.
> - `USDCMock` and `cUSDCMock` are **mock test assets with no real monetary value**.
> - Everkeep is **not a legally recognised will** and does **not verify death**.
> - **No independent third-party security audit** has been completed. Do not use Everkeep for mainnet funds or real USDC.

<p align="center">
  <img src="docs/assets/screenshots/everkeep-landing.png" alt="Everkeep landing page on BNB Smart Chain Testnet" width="900" />
  <br />
  <em>Everkeep landing page on BNB Smart Chain Testnet.</em>
</p>

---

## Problem and Solution

### Problem
Families holding digital assets often have to choose between privacy and continuity. On a standard public blockchain, balances, inheritance shares, and family records are exposed to anyone inspecting the ledger, while centralized custody introduces single points of failure.

### Solution
Everkeep separates plain-language family planning from confidential on-chain enforcement:
- **Confidential balances and shares:** Deposits, reserve splits, withdrawals, and per-beneficiary allocations are encrypted using Zama FHE (`euint16`, `euint64`, `euint128`) so financial values are not emitted in events or stored in plaintext by the backend.
- **Simple, non-custodial ownership:** Each owner deploys their own non-upgradeable `FamilyVault` with zero admin, rescue, or sweep keys.
- **Deterministic inactivity rules:** Owners check in periodically. If the check-in interval and grace period expire without a check-in (and succession is not paused), anyone can trigger atomic confidential distribution to confirmed beneficiary wallets.
- **Private personal messages:** Vault owners can store encrypted beneficiary names and personal messages alongside each beneficiary record for future succession stages.

---

## Live Deployment

| Component | URL |
| :--- | :--- |
| **Web Application** | [https://everkeep-63b.pages.dev](https://everkeep-63b.pages.dev) |
| **API Worker** | [https://everkeep-api-production.emaximuse90.workers.dev](https://everkeep-api-production.emaximuse90.workers.dev) |
| **Network** | BNB Smart Chain Testnet (`tBNB`, Chain ID `97`) |
| **Block Explorer** | [testnet.bscscan.com](https://testnet.bscscan.com/) |

Verified contract addresses (including the current `VaultFactory`, live demo `FamilyVault`, `USDCMock`, `cUSDCMock`, and Zama host contracts) are maintained in [docs/deployment/BNB_TESTNET_ADDRESSES.md](docs/deployment/BNB_TESTNET_ADDRESSES.md).

---

## Implemented Product Features

- **Simplified Home dashboard and navigation:** Five primary sections — **Home**, **Beneficiaries**, **Funds**, **Activity**, and **Settings** — plus secondary access to **Check-in**, **Notifications**, **Security**, and **Help**. The dashboard surfaces vault status, a next-step guidance banner, protected balance, check-in countdown, beneficiary overview, and recent activity.
- **Two-step guided vault creation:**
  1. Choose your **Protected** reserve percentage (default `70%` protected / `30%` withdrawable).
  2. Set your **check-in interval** (default `14` days) and **grace period** (default `7` days).
- **Beneficiary management and percentage allocations:** Register 1–5 unique beneficiary wallets with intuitive percentage inputs, a **Split evenly** helper, exact integer conversion to `10,000` basis points (BPS), and encrypted two-step on-chain proposal and confirmation.
- **Beneficiary profiles and personal messages:** Save each beneficiary's full name (1–80 characters) and an optional personal message (up to 2,000 characters). See full security and lifecycle details in the section below.
- **Confidential deposits, balances, and withdrawals:** Unified **Funds** view (**Add money** and **Withdraw** tabs). Incoming `cUSDCMock` deposits split automatically into encrypted **Protected** and **Available** buckets. Withdrawals are encrypted and clamped to the **Available** bucket. Balances are decrypted client-side in the browser and never sent to or stored by the backend.
- **Check-in countdown and succession workflow:** Plain-language countdown derived from the authoritative contract formula (`deadline = lastCheckIn + intervalSeconds + graceSeconds`), direct owner `checkIn()`, independent pause controls for deposits/withdrawals/succession, and emergency succession execution kept separate behind a collapsed disclosure.
- **Wallet connection and authentication:** MetaMask and WalletConnect pinned to Chain ID `97`, with Sign-In with Ethereum (SIWE) sessions (`HttpOnly` `__Host-` cookies, Origin checks, and CSRF rotation).
- **Account-free beneficiary inspection (`/beneficiary`):** Public read-only route to inspect live Chain `97` vault status. After succession executes, matched beneficiaries can decrypt only their own inherited `cUSDCMock` balance.

### Authenticated Dashboard

![Everkeep Authenticated Dashboard](docs/assets/screenshots/everkeep-dashboard.png)

### Beneficiary Management

![Everkeep Beneficiary Management](docs/assets/screenshots/everkeep-beneficiaries.png)

---

## Beneficiary Personal Messages

Beneficiary full-name and personal-message management is **implemented** and deployed.

- **What is implemented:**
  - Owners can create, view, edit, overwrite (with explicit confirmation), and delete a beneficiary's full name (`1–80` characters) and optional personal message (`0–2,000` characters).
  - Names and personal messages are stored encrypted off-chain in Cloudflare D1 using **Worker-managed AES-256-GCM encryption at rest** with a dedicated encryption key (`MESSAGE_ENCRYPTION_KEY_V1`), separate from email encryption keys, and authenticated additional data bound to the vault ID, beneficiary ID, and key version.
  - All profile and message endpoints enforce authenticated owner sessions, vault ownership checks, Origin/CSRF validation, and `Cache-Control: no-store`.
  - Editing is allowed before succession executes and **locked after execution** (verified against both D1 and live Chain `97` `FamilyVault.status()`).
  - Removing a beneficiary atomically deletes their saved personal message from live D1 storage. (Historical D1 backups expire according to retention policy.)
  - When an encryption key or ciphertext cannot be decrypted, unreadable messages are flagged as unavailable rather than treated as empty, and accidental empty-save wipes are blocked.
- **Important disclosures:**
  - **Not end-to-end encryption:** Because the Cloudflare Worker holds the decryption key to serve authorized requests, this is encryption at rest rather than end-to-end encryption.
  - **Beneficiary-facing message retrieval/release is not yet implemented.** Beneficiaries cannot currently view or retrieve released personal messages.
  - **Outbound email delivery is not configured or operational.** Outbound email integration (such as Resend) is deferred; beneficiaries do not currently receive email notifications or verification emails. Email verification is not required for beneficiary allocation or vault activation.

---

## How Everkeep Works

```mermaid
flowchart LR
  User["Owner / Beneficiary Browser<br/>(React + Vite + Zama FHE SDK)"]
  Wallet["MetaMask / WalletConnect<br/>(Chain ID 97)"]
  Zama["Zama FHEVM Relayer & KMS<br/>(Client-side encrypt / decrypt)"]
  Pages["Cloudflare Pages Function<br/>(Same-origin /api/* proxy)"]
  Worker["Hono API Worker<br/>(Cloudflare Workers)"]
  D1["Cloudflare D1<br/>(Encrypted metadata & messages)"]
  Queues["Cloudflare Queues + DLQ<br/>& Cron Triggers"]
  BSC["BNB Smart Chain Testnet<br/>(VaultFactory & FamilyVault)"]

  User -->|"Sign & submit tx"| Wallet
  Wallet --> BSC
  User -->|"Encrypt / decrypt handles"| Zama
  User -->|"/api/*"| Pages
  Pages -->|"Service Binding"| Worker
  Worker --> D1
  Worker --> Queues
  Worker -->|"Read-only RPC & sync"| BSC
```

- **`VaultFactory` and `FamilyVault`:** `VaultFactory.createDefaultVault()` deploys one dedicated, non-upgradeable `FamilyVault` per owner. The vault tracks its lifecycle (`Created`, `Active`, `Executed`), enforces beneficiary confirmation before activation, splits deposits using encrypted arithmetic, and executes atomic permissionless succession once `block.timestamp >= deadline()` (when unpaused).
- **Zama FHE integration:** Financial values (`euint64` balances and `euint16` beneficiary basis-point shares) are encrypted and decrypted client-side using `@zama-fhe/sdk@3.10.0`.
- **Cloudflare backend:** The Hono API Worker runs behind a same-origin Cloudflare Pages Function proxy, managing SIWE authentication, Chain `97` state synchronization, encrypted contact/profile storage in D1, rate limiting, queues, and scheduled jobs.

---

## Technology Stack

- **Smart Contracts:** Solidity `0.8.27`, Hardhat `2.30`, `@fhevm/solidity` `0.11.1`, `@openzeppelin/confidential-contracts` `0.5.3` (ERC-7984)
- **Frontend:** React `19.1`, Vite `6`, TypeScript `5.8`, Tailwind CSS `4.1`, `ethers` `6.18`, `@zama-fhe/sdk` `3.10.0`, `@walletconnect/ethereum-provider` `2.26.2`, `lucide-react`
- **Backend & Hosting:** Cloudflare Pages, Cloudflare Workers, Hono `4.9.8`, Drizzle ORM `0.44.5`, Cloudflare D1, Queues, Cron Triggers, TypeScript `5.8`, Wrangler `4.37.1`

---

## Repository Structure

```text
Everkeep/
├── apps/
│   ├── api/          Cloudflare Workers + Hono API, D1 migrations (0000–0002), tests
│   └── web/          React + Vite + TypeScript + Tailwind frontend and tests
├── contracts/        VaultFactory.sol, FamilyVault.sol, interfaces, and FHEVM config
├── docs/
│   ├── architecture/ Current system architecture documentation
│   ├── deployment/   Verified BSC Testnet addresses and production operations runbook
│   ├── security/     Security, encryption, and privacy model
│   └── assets/       Current application and explorer screenshots
├── functions/        Cloudflare Pages Function same-origin /api/* proxy
├── m7/               BscScan verification package for the deployed VaultFactory
├── scripts/          Read-only checks and deployment preparation scripts
└── test/             Hardhat smart-contract tests (production & PoC)
```

---

## Local Development

### Prerequisites
- Node.js (LTS recommended) and `npm`
- MetaMask or a WalletConnect-compatible wallet configured for **BNB Smart Chain Testnet (Chain ID `97`)**

### Install Dependencies

```bash
npm install
npm --prefix apps/api install
npm --prefix apps/web install
```

### Environment Configuration
Never commit secrets, private keys, or database exports.

- **Root `.env`:** Copy `.env.example` to `.env` for local Hardhat/RPC scripts (`BSC_TESTNET_RPC_URL`, `BSC_TESTNET_CHAIN_ID`, optional disposable `BSC_TESTNET_PRIVATE_KEY`, `ZAMA_RELAYER_URL`, contract references).
- **Frontend `apps/web/.env.local`:** Optional `VITE_WALLETCONNECT_PROJECT_ID` (WalletConnect disables gracefully when unset). Never place private keys or API secrets in `VITE_*` variables.
- **Backend local secrets:** Configure `apps/api/.dev.vars` locally (gitignored). Production Worker secret **names** and deployment caveats (including `MESSAGE_ENCRYPTION_KEY_V1` and `APP_ORIGIN`) are documented in [docs/deployment/OPERATIONS.md](docs/deployment/OPERATIONS.md).

### Run Locally

```bash
# 1. Apply local D1 migrations and start the API Worker
npm --prefix apps/api run d1:migrate:local
npm --prefix apps/api run dev:local

# 2. Start the frontend dev server
npm --prefix apps/web run dev
```

### Typecheck and Build

```bash
npm --prefix apps/api run typecheck
npm --prefix apps/web run typecheck
npm --prefix apps/web run build
npm run compile
```

---

## Testing

The results below are the **latest verified test runs** on the current working tree, not a permanent guarantee or independent security audit.

| Suite | Command | Latest Verified Result |
| :--- | :--- | :--- |
| **Backend API** | `npm --prefix apps/api test` | **77 / 77 passed** (0 failed, 0 skipped) |
| **Frontend** | `npm --prefix apps/web test` | **209 / 209 passed** (0 failed, 0 skipped) |
| **Smart Contracts** | `npx hardhat test test/production/FamilyVault.test.ts test/production/VaultFactory.test.ts` | **24 / 24 passed** (0 failed, 0 skipped — local Hardhat Chain `31337`, Zama FHEVM mock) |

*Note:* On the live testnet demo vault, succession has **not** been executed; succession execution and rollback behaviour are verified in the local Hardhat FHEVM test suite above.

---

## Security and Limitations

- **Testnet only:** Mock tokens (`USDCMock` / `cUSDCMock`) have zero real monetary value.
- **Not a legal will / no death verification:** Succession is triggered solely by missed on-chain check-ins and grace-period expiry.
- **No independent audit:** Automated tests and simulations do not replace a third-party security audit.
- **Message encryption boundary:** Beneficiary names and personal messages use **Worker-managed AES-256-GCM encryption at rest**, not end-to-end encryption.
- **Deferred integrations:** Beneficiary-facing message retrieval/release and outbound email delivery (Resend) are not yet operational.
- **Public blockchain metadata:** Wallet addresses, transaction hashes, timestamps, gas usage, vault statuses, and pause flags remain publicly observable on BNB Smart Chain.
- **External token dependency:** `cUSDCMock` operates behind an upgradeable ERC-1967 proxy governed by the testnet DAO.

---

## Documentation

- [Architecture Overview](docs/architecture/ARCHITECTURE.md) — Frontend, API, D1 migrations, Zama FHE, and contract responsibilities.
- [Security & Privacy Model](docs/security/SECURITY_MODEL.md) — On-chain confidentiality, Worker-managed AES-256-GCM, access control, and disclosures.
- [BSC Testnet Contract Addresses](docs/deployment/BNB_TESTNET_ADDRESSES.md) — Verified current and deprecated contract deployments.
- [Production Operations Runbook](docs/deployment/OPERATIONS.md) — Deployment procedures, secret names, health checks, quotas, and recovery.

---

## License

No root `LICENSE` file is currently present in this repository. The repository's license has not yet been formally established.
