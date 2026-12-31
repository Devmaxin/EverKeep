# Everkeep — Phase B Environment & Testnet Funding Preparation Guide

**Status:** Environment preparation only. **No live blockchain transactions, minting, approvals, wrapping, or deployments are executed in this stage.**  
**Authorized Target Network:** BNB Smart Chain Testnet **exclusively** (`Chain ID = 97`, currency `tBNB`, explorer `https://testnet.bscscan.com/`). Mainnet is out of scope.

---

## 1. Disposable MetaMask Test Wallet Preparation (User-Executed)

> **Security Rule:** Create and fund this wallet yourself in MetaMask. **Never** share your Secret Recovery Phrase or private key in Antigravity, chat, Git commits, logs, or frontend `VITE_*` / `NEXT_PUBLIC_*` environment variables.

1. **Create an isolated MetaMask account:**
   - Open MetaMask → Account selector → **Add account or hardware wallet** → **Add a new Ethereum account** (e.g., `Everkeep BSC Testnet`).
   - Confirm this account holds **zero mainnet or real-value funds** on any chain.
2. **Add / select BNB Smart Chain Testnet in MetaMask:**
   - **Network Name:** `BNB Smart Chain Testnet`
   - **RPC URL:** `https://bsc-testnet-dataseed.bnbchain.org`
   - **Chain ID:** `97` (`0x61`)
   - **Currency Symbol:** `tBNB`
   - **Block Explorer URL:** `https://testnet.bscscan.com/`
3. **Optional read-only check (public address only):**
   - You may place the public `0x...` address in local `.env` as `BSC_TESTNET_PUBLIC_ADDRESS=0x...` and run `node scripts/check-bsc-testnet-readonly.mjs` to check `tBNB`, `USDCMock`, and `cUSDCMock` handle initialization without using a private key.
4. **Local CLI `.env` setup (only when Phase B write transactions are explicitly authorized later):**
   - Copy `.env.example` to `.env` locally (gitignored by `.gitignore`).
   - Populate `BSC_TESTNET_PRIVATE_KEY` locally on your machine only when ready to run an authorized Phase B script.

---

## 2. Verified Testnet Token Contracts (Chain ID `97`)

- **Underlying Mock ERC-20 (`USDCMock`):** `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`
  - `name()`: `"USD Coin (Mock)"`, `symbol()`: `"USDCMock"`, `decimals()`: `6`
- **Confidential ERC-7984 Wrapper (`cUSDCMock`):** `0xbD875FBC6048461f703691793049Da082CeF9e78`
  - ERC-1967 Proxy → Implementation `0xc2200ccdb8900a7678f0223528536332c2496795`
  - `name()`: `"Confidential USDC (Mock)"`, `symbol()`: `"cUSDCMock"`, `decimals()`: `6`
  - `underlying()`: `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`
  - `rate()`: `1` (exact 1:1 base-unit conversion with `USDCMock`)
  - `confidentialProtocolId()`: `10001`
  - Do **not** substitute ordinary USDC or any other token for `cUSDCMock`.

---

## 3. Five-Step Testnet Funding & Wrapping Procedure (Documented Only — Not Executed)

| Step | Action | Target Contract & Exact Function | Prerequisites | Requires User Wallet Approval? |
|---:|---|---|---|---|
| **1** | **Acquire `tBNB` for gas** | Official BNB Chain Testnet Faucet (external web faucet sending native `tBNB` to your disposable `0x...` address) | MetaMask switched to Chain ID `97`; target balance **`>= 0.05 tBNB`** | **No** (faucet push; user completes faucet request in browser) |
| **2** | **Mint test `USDCMock`** | `USDCMock` (`0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`)<br>`mint(address to, uint256 amount)` *(selector `0x40c10f19`)* | Caller holds `tBNB` for gas; `amount` in 6-decimal base units, **capped at `<= 1,000,000 * 10^6` (`1000000000000`) per call** (e.g., `10_000_000` = `10.000000` `USDCMock`) | **Yes** — on-chain write transaction signed by user wallet |
| **3** | **Approve `cUSDCMock` wrapper** | `USDCMock` (`0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`)<br>`approve(address spender, uint256 value)` where `spender = 0xbD875FBC6048461f703691793049Da082CeF9e78` | `USDCMock.balanceOf(wallet) >= value`; `tBNB` for gas | **Yes** — ERC-20 allowance transaction signed by user wallet |
| **4** | **Wrap `USDCMock` into `cUSDCMock`** | `cUSDCMock` (`0xbD875FBC6048461f703691793049Da082CeF9e78`)<br>`wrap(address to, uint256 amount)` *(selector `0xbf376c7a`)* | `USDCMock.allowance(wallet, cUSDCMock) >= amount`; `rate() == 1` mints `euint64(amount)` `cUSDCMock` to `to` and grants `FHE.allow(balanceHandle, to)` | **Yes** — on-chain wrap transaction signed by user wallet |
| **5** | **Verify confidential `cUSDCMock` balance** | 1. Read-only handle check: `cUSDCMock.confidentialBalanceOf(address account)` *(selector `0x344ff101`)* returns non-zero `bytes32` ciphertext handle.<br>2. Authorized cleartext check: Zama SDK (`@zama-fhe/sdk@3.10.0`, `bscTestnet` preset + `https://relayer.testnet.zama.org`) generates an ephemeral keypair, requests an EIP-712 user-decryption signature, and decrypts the handle client-side. | Step 4 confirmed on Chain `97`; `FHE.isAllowed(balanceHandle, wallet) == true` | **Handle existence check: No** (pure `eth_call`).<br>**Cleartext decryption: Yes** — off-chain EIP-712 typed-data signature in MetaMask (zero gas) |

---

## 4. Read-Only Connectivity Verification Command

Run at any time without a private key or wallet funds:

```powershell
node scripts/check-bsc-testnet-readonly.mjs
```
