# Everkeep

Confidential family financial protection on **BNB Smart Chain Testnet (Chain ID `97` / `0x61`)** using **Zama Fully Homomorphic Encryption (FHE)**.

Everkeep lets a wallet owner deploy a dedicated, non-upgradeable `FamilyVault` smart contract, split confidential `cUSDCMock` deposits into encrypted **Protected** and **Available** buckets, assign up to five beneficiaries with encrypted share allocations, periodically check in, and enable permissionless atomic succession if check-ins and the grace period expire.

> **Testnet Notice:** Everkeep runs strictly on **BNB Smart Chain Testnet (Chain ID `97`)** with **mock tokens** (`cUSDCMock` / `USDCMock`). It is a hackathon prototype, not a legal will, not proof of death, not independently audited, and not intended for mainnet funds or real USDC.

<p align="center">
  <img src="docs/assets/screenshots/everkeep-landing.png" alt="Everkeep landing page on BNB Smart Chain Testnet" width="900" />
  <br />
  <em>Everkeep landing page showing the product navigation, hero and Family Vault preview.</em>
</p>

---

## Why Everkeep?

On-chain inheritance shouldn't require choosing between transparency and privacy. Everkeep combines confidential smart-contract infrastructure powered by Zama FHE with deterministic, inactivity-based succession rules enforced directly on BNB Smart Chain.

---

## Live Application Deployment

| Component | URL |
| :--- | :--- |
| **Web Application** | [https://everkeep-63b.pages.dev](https://everkeep-63b.pages.dev) |
| **API Worker** | [https://everkeep-api-production.emaximuse90.workers.dev](https://everkeep-api-production.emaximuse90.workers.dev) |
| **Network** | BNB Smart Chain Testnet (`tBNB`, Chain ID `97`, hex `0x61`) |
| **Explorer** | [BNB Testnet BscScan](https://testnet.bscscan.com/) |
| **GitHub Repository** | [github.com/Devmaxin/EverKeep](https://github.com/Devmaxin/EverKeep) |

The application is served through Cloudflare Pages, with same-origin `/api/*` routing through a Pages Function Service Binding to the backend Worker.

No custom production domain is configured.

---

## Problem and Solution

### Problem

Families holding digital assets need a way to coordinate inheritance without exposing sensitive balances, shares or private contact details on a public ledger, and without handing custody to a centralized administrator.

### Solution

- **Confidential allocations and balances:** Deposit splits, reserve amounts, withdrawals and per-beneficiary basis-point shares are handled as FHE-encrypted values (`euint16`, `euint64`, `euint128`) using `@zama-fhe/sdk@3.10.0` (protocol ID `10001`).
- **Beneficiary management:** Vault owners can register 1–5 unique beneficiary wallets and configure encrypted share allocations. Optional off-chain email verification and optional wallet ownership binding are supported.
- **Inactivity-based succession:** Owners periodically check in using `checkIn()`. If the check-in interval and grace period expire, and succession is not paused, anyone can execute atomic confidential distribution to confirmed beneficiary wallets.
- **Authorized client-side decryption:** Vault balances and spendable `cUSDCMock` balances are decrypted in the user's browser through authorized client-side FHE operations. Plaintext financial values are not sent to or stored by the backend.

---

## Deployed Testnet Contracts

- **Network:** BNB Smart Chain Testnet
- **Chain ID:** `97`
- **Owner Wallet (Demo Vault):** [`0x96079047dfa1378a8f36837f119fd23cd9173f48`](https://testnet.bscscan.com/address/0x96079047dfa1378a8f36837f119fd23cd9173f48)

| Contract | Address | Status |
| :--- | :--- | :--- |
| **M7 `VaultFactory` (Current)** | [`0x30a904308e8bd903E236E93B4E09342B0A09D08F`](https://testnet.bscscan.com/address/0x30a904308e8bd903E236E93B4E09342B0A09D08F) | Deployed at block `150871573`. Enforces a `900s` `checkInBySig` expiry cap. **Source verified on BscScan:** [`#code`](https://testnet.bscscan.com/address/0x30a904308e8bd903E236E93B4E09342B0A09D08F#code). |
| **Demo `FamilyVault` (Live)** | [`0xb29d2b4b77795516a849da94a5fcdb1396ad18d4`](https://testnet.bscscan.com/address/0xb29d2b4b77795516a849da94a5fcdb1396ad18d4) | `Active`. `70%` reserve / `30%` available, `14d` interval, `7d` grace, and two confirmed on-chain beneficiary slots. Succession has **not** been executed on this live vault. |
| **`cUSDCMock` (ERC-7984 Proxy)** | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) | Verified on Chain `97`, six decimals, Zama protocol ID `10001`. Mock test token only. |
| **`USDCMock` (Underlying BEP-20)** | [`0xF468c93b4f9c5fc72698d0674b7c5C61CeD124DC`](https://testnet.bscscan.com/address/0xF468c93b4f9c5fc72698d0674b7c5C61CeD124DC) | Underlying mock token wrapped into `cUSDCMock`. |
| **Legacy `VaultFactory` (Obsolete)** | [`0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94`](https://testnet.bscscan.com/address/0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94) | Historical reference only. Do not use; it lacks the `900s` `checkInBySig` expiry cap. |

<p align="center">
  <img src="docs/assets/screenshots/everkeep-factory-verified.png" alt="M7 VaultFactory source verified on BNB Testnet BscScan" width="900" />
  <br />
  <em>M7 VaultFactory source verification on BscScan Testnet. Exact Match, Solidity <code>v0.8.27+commit.40a35a09</code>, Cancun EVM, optimizer enabled with <code>200</code> runs, Standard JSON input, MIT.</em>
</p>

---

## Live BNB Testnet Transaction Evidence

The following transactions demonstrate the deployed testnet lifecycle.

| Lifecycle Step | Transaction |
| :--- | :--- |
| M7 `VaultFactory` deployment | [`0xf9b95bffdbf2259203543bcc5395e94045313703240d2eeb88f28add3f89806f`](https://testnet.bscscan.com/tx/0xf9b95bffdbf2259203543bcc5395e94045313703240d2eeb88f28add3f89806f) |
| Vault creation (`createDefaultVault()`) | [`0xe5cdf564aa0978f241b4504b80dd82d8539c52bad09a3b8a1e462eaa6cf14fb3`](https://testnet.bscscan.com/tx/0xe5cdf564aa0978f241b4504b80dd82d8539c52bad09a3b8a1e462eaa6cf14fb3) |
| Beneficiary confirmation (`proposalId = 1`, `count = 2`) | [`0x962c0d06162412162a95dac7dbbe2abbeca98ce4b3515a105b847500a109c13e`](https://testnet.bscscan.com/tx/0x962c0d06162412162a95dac7dbbe2abbeca98ce4b3515a105b847500a109c13e) |
| Vault activation (`activate()`) | [`0x6f6b44982e5657b58061c0272efebb3af22e938ca69c221d43f9161e0a7b8cc0`](https://testnet.bscscan.com/tx/0x6f6b44982e5657b58061c0272efebb3af22e938ca69c221d43f9161e0a7b8cc0) |
| Confidential deposit (`100 cUSDCMock`) | [`0x445c06cfbfc37cd85ef5264a390ac9efe79ba84fc87a7248d0e59e68eb2a8784`](https://testnet.bscscan.com/tx/0x445c06cfbfc37cd85ef5264a390ac9efe79ba84fc87a7248d0e59e68eb2a8784) (`70` Protected / `30` Available) |
| Confidential withdrawal (`10 cUSDCMock`) | [`0x99df097d306a50279948876aab0bd81ff67e3aabb41d68e94d896f5e20efa899`](https://testnet.bscscan.com/tx/0x99df097d306a50279948876aab0bd81ff67e3aabb41d68e94d896f5e20efa899) (`70` Protected untouched / `20` Available remaining) |
| Direct owner check-in (`checkIn()`) | [`0x2d6f4d55d99e3e7391141ee429bf493fda05d2ea00ee41e5d08a4059d8f524c6`](https://testnet.bscscan.com/tx/0x2d6f4d55d99e3e7391141ee429bf493fda05d2ea00ee41e5d08a4059d8f524c6) (block `151133547`, gas used `34,489`) |
| Succession execution | Local Hardhat Chain `31337` FHEVM mock only. No succession has been executed on the live demo vault. |

### Confidential Deposit Evidence

![Everkeep confidential deposit transaction on BscScan Testnet](docs/assets/screenshots/everkeep-deposit-transaction.png)
*Successful `confidentialTransferAndCall` deposit of `100 cUSDCMock` on BNB Smart Chain Testnet, Chain ID `97`. Mock test token only. [View transaction on BscScan](https://testnet.bscscan.com/tx/0x445c06cfbfc37cd85ef5264a390ac9efe79ba84fc87a7248d0e59e68eb2a8784).*

### Confidential Withdrawal Evidence

![Everkeep confidential withdrawal transaction on BscScan Testnet](docs/assets/screenshots/everkeep-withdrawal-transaction.png)
*Successful `withdrawAvailable` withdrawal of `10 cUSDCMock` on BNB Smart Chain Testnet, Chain ID `97`. [View transaction on BscScan](https://testnet.bscscan.com/tx/0x99df097d306a50279948876aab0bd81ff67e3aabb41d68e94d896f5e20efa899).*

---

## Implemented Features

- **Wallet connection and SIWE authentication:** Supports injected MetaMask and WalletConnect (`@walletconnect/ethereum-provider@2.26.2`), pinned to Chain ID `97`, with QR modal support on desktop and deep links on mobile.
- **Wallet provider and session lifecycle:** Supports explicit provider selection, session restoration, backend logout and wallet disconnection as separate operations, and cancellation of pending authentication attempts during account changes, disconnects or logout.
- **Dedicated `FamilyVault` creation:** One non-upgradeable vault per owner through `VaultFactory.createDefaultVault()`, with backend registration and bounded Chain `97` state synchronization.
- **Beneficiary management:** Supports up to five unique beneficiary wallets with encrypted `euint16` basis-point shares and on-chain KMS validity proof (`> 0` and sum `== 10,000` BPS).
- **Confidential deposits and withdrawals:** ERC-7984 `confidentialTransferAndCall` deposits with encrypted reserve splitting. `withdrawAvailable(externalEuint64, bytes)` uses encrypted clamping to prevent withdrawals from the Protected bucket.
- **Client-side FHE balance decryption:** Owner `cUSDCMock` balance, Protected reserve and Available balance are decrypted client-side using `@zama-fhe/sdk@3.10.0`.
- **Owner check-in and pause controls:** Direct `checkIn()` resets the last check-in and deadline. Independent controls support pausing deposits, withdrawals and succession.
- **Permissionless succession:** Once `block.timestamp >= deadline()` and succession is not paused, any wallet can invoke `executeSuccession()`. Distribution is atomic.
- **Public beneficiary inspection (`/beneficiary`):** Account-free route that reads live Chain `97` state. It is read-only before succession; after execution, matched beneficiaries can decrypt only their own inherited `cUSDCMock` balance.
- **Backend API and background jobs:** Hono API on Cloudflare Workers, `HttpOnly` cookie sessions, CSRF and Origin enforcement, edge rate limiting, D1 storage, AES-256-GCM envelope encryption for email data and verification tokens, Cloudflare Queues, dead-letter queue and scheduled Cron jobs.

### Authenticated Dashboard

![Everkeep authenticated dashboard showing active FamilyVault](docs/assets/screenshots/everkeep-dashboard.png)
*Authenticated dashboard on BNB Smart Chain Testnet showing the active `FamilyVault`, reserve ratio, encrypted balance display and current check-in configuration.*

### Confidential Vault Balances (Zama FHE Client-Side Decryption)

![Everkeep decrypted confidential vault balances via Zama FHE](docs/assets/screenshots/everkeep-confidential-balances.png)
*Live client-side Zama FHE decryption on BNB Smart Chain Testnet showing `70.00 cUSDC` Protected, `20.00 cUSDC` Available and `90.00 cUSDC` total after the test deposit and withdrawal. Plaintext balances are decrypted in the browser and are not sent to the backend.*

### Beneficiary Management

![Everkeep beneficiary management showing two confirmed on-chain slots](docs/assets/screenshots/everkeep-beneficiaries.png)
*Beneficiary workspace showing two confirmed on-chain beneficiary slots out of five available slots. Email verification remains pending in the live demonstration because outbound email delivery is not configured.*

---

## Architecture

```text
Browser (React + Vite + Tailwind + Zama FHE SDK + WalletConnect)
   |
   |-- Wallet RPC / Signing --> MetaMask or WalletConnect (BNB Smart Chain Testnet, 97)
   |-- FHE Encrypt / Decrypt -> Zama FHEVM Relayer / KMS (client-side operations)
   |-- Same-origin /api/* ----> Cloudflare Pages Function
                                  |  Service Binding
                                  v
                               Hono API Worker
                                  |-- Cloudflare D1
                                  |-- Cloudflare Queues + DLQ
                                  |-- Scheduled Cron Triggers
                                  |-- BNB Testnet RPC
```

### Technology Stack

- **Smart Contracts:** Solidity `0.8.27`, Hardhat, Zama FHEVM host contracts, OpenZeppelin confidential contracts (ERC-7984).
- **Frontend:** React `19.1`, Vite `6`, TypeScript `5.8`, Tailwind CSS `4.1`, `ethers` `6.18`, `@zama-fhe/sdk` `3.10.0`, `@walletconnect/ethereum-provider` `2.26.2`, `lucide-react`.
- **Backend:** Cloudflare Workers, Hono `4.9.8`, Drizzle ORM `0.44.5`, Cloudflare D1, Queues, Cron Triggers, TypeScript `5.8`, Wrangler `4.37.1`.

---

## Security and Privacy Design

| Data | On-chain / Backend Storage |
| :--- | :--- |
| Protected and Available vault balances | Encrypted `euint64` handles with owner-authorized decryption |
| Individual beneficiary shares | Encrypted `euint16` handles with KMS validity proof |
| Deposit, withdrawal and payout amounts | Not emitted in Solidity events or stored in D1 |
| Beneficiary inherited balance | Decrypted client-side through recipient ACL authorization |
| Owner and beneficiary email addresses | Encrypted at rest using AES-256-GCM |
| Verification tokens | SHA-256 hashes; raw tokens encrypted at rest |
| Addresses, transaction hashes, timestamps, gas and pause flags | Public on BNB Smart Chain |

Everkeep is designed so that financial values and beneficiary allocations remain confidential while necessary transaction metadata remains publicly observable on-chain.

---

## Local Development

### Prerequisites

- Node.js (LTS recommended)
- `npm`
- MetaMask or a WalletConnect-compatible wallet configured for BNB Smart Chain Testnet (Chain ID `97`)

### Repository Structure

```text
apps/
  api/        Cloudflare Workers + Hono backend, D1 migrations, Queue jobs and tests
  web/        React + Vite + TypeScript + Tailwind frontend and tests
contracts/    VaultFactory.sol, FamilyVault.sol, interfaces and FHEVM configuration
docs/         Specifications, operations runbook, verification records and reports
functions/    Cloudflare Pages Function proxy
m7/           M7 VaultFactory artifacts and BscScan verification package
scripts/      Deployment preparation and read-only check scripts
test/         Hardhat production and proof-of-concept smart contract tests
```

### Install Dependencies

```bash
npm install
npm --prefix apps/api install
npm --prefix apps/web install
```

### Environment Variables

Never commit real secrets or private keys.

**Root `.env`** (use `.env.example` as a template):
- `BSC_TESTNET_RPC_URL`
- `BSC_TESTNET_CHAIN_ID`
- `BSC_TESTNET_PRIVATE_KEY` (optional, local disposable testnet key only)
- `BSC_TESTNET_PUBLIC_ADDRESS`
- `ZAMA_RELAYER_URL`
- `ZAMA_CHAIN_PRESET`
- `EXPLORER_BASE_URL`
- `USDC_MOCK_ADDRESS`
- `CUSDC_MOCK_ADDRESS`

**Frontend `apps/web/.env.local`:**
- `VITE_WALLETCONNECT_PROJECT_ID` (optional; WalletConnect disables gracefully if unset)

Never put private keys or API secrets in frontend `VITE_*` variables.

Backend Worker local configuration uses `apps/api/.dev.vars`. Production Worker secrets are configured separately through Cloudflare Worker secrets.

### Run Locally

Backend API Worker using local D1:

```bash
npm --prefix apps/api run d1:migrate:local
npm --prefix apps/api run dev:local
```

Frontend development server:

```bash
npm --prefix apps/web run dev
```

### Build and Typecheck

```bash
npm --prefix apps/api run typecheck
npm --prefix apps/web run typecheck
npm --prefix apps/web run build
```

---

## Testing and Verified Results

Automated tests provide evidence of implementation behavior but do not constitute an independent third-party security audit.

| Suite | Command | Environment | Result |
| :--- | :--- | :--- | :--- |
| **Frontend** | `node --test apps/web/test/*.test.mjs` | Node.js test runner | **`158 / 158` passed** |
| **Backend** | `node --test apps/api/test/*.test.mjs` | Node.js test runner + in-memory D1 SQLite | **`69 / 69` passed** |
| **Smart Contracts** | `npx hardhat test test/production/FamilyVault.test.ts test/production/VaultFactory.test.ts` | Local Hardhat Chain `31337`, Zama FHEVM mock | **`24 / 24` passed** |

Contract tests cover grace periods, deadline enforcement, permissionless succession, atomic distribution rollback and beneficiary ACL behavior.

### Frontend and Backend Test Commands

```bash
npm --prefix apps/api test
npm --prefix apps/web test
```

*Hardhat testing note:* The committed `hardhat.config.ts` loads `@fhevm/hardhat-plugin` automatically on the default local `hardhat` network (Chain ID `31337`). If you previously compiled for `bscTestnet` (Chain ID `97`), run `npx hardhat clean` before executing local contract tests — do not pass `--no-compile` against stale Chain `97` artifacts.

---

## Limitations and Disclosures

- **Testnet only:** Everkeep is deployed on BNB Smart Chain Testnet (Chain ID `97`). No mainnet deployment is available.
- **Mock assets:** `cUSDCMock` and `USDCMock` are test tokens with no real monetary value.
- **Not a legal will or death verification:** Succession is triggered by missed on-chain check-ins and expiration of the configured grace period. It does not establish or verify death.
- **No independent security audit:** Automated tests and local FHEVM simulations do not replace an independent security audit.
- **Email delivery:** Live outbound email delivery is not configured. Beneficiary email verification remains pending in the current live demonstration.
- **Succession demonstration:** No succession has been executed on the live demonstration vault. Succession behavior is covered by local Hardhat tests using the Zama FHEVM mock environment.
- **Public metadata:** Wallet addresses, transaction hashes, timestamps, gas usage and pause states remain publicly observable on BNB Smart Chain.
- **No custom domain:** The application currently uses Cloudflare Pages and Workers subdomains.

---

## Project Status

Everkeep has a deployed BNB Smart Chain Testnet implementation, a BscScan-verified M7 `VaultFactory`, an active demonstration `FamilyVault`, confidential deposit and withdrawal evidence, client-side Zama FHE balance decryption, beneficiary management, WalletConnect integration and a Cloudflare-hosted application and backend.

Remaining activities include final demo video recording and hackathon submission.

---

## License

MIT
