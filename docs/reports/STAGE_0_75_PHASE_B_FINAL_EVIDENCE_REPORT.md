# Everkeep — Stage 0.75 Phase B Final Evidence Report

**Report Date:** 2026-12-25  
**Target Network:** BNB Smart Chain Testnet (Chain ID `97`, currency `tBNB`)  
**Scope:** Live testnet integration validation of `USDCMock` → `cUSDCMock` funding, Zama FHEVM host/ACL configuration, Zama testnet relayer connectivity, and client-side EIP-712 authorized confidential balance decryption.  
**Mainnet Status:** Out of scope — no mainnet interactions or configuration were performed.  
**Stage 1 Status:** **Not started** (evidence documentation only).

---

## A. Executive Summary

- **Phase B Objective:** Verify end-to-end live integration on BNB Smart Chain Testnet (Chain ID `97`) using a disposable MetaMask wallet, the official Zama-deployed `USDCMock` and `cUSDCMock` (ERC-7984) contracts, the verified Chain `97` FHEVM host contracts (protocol ID `10001`), the Zama testnet relayer (`https://relayer.testnet.zama.org`), and the installed `@zama-fhe/sdk@3.10.0` / `@fhevm/sdk@0.13.9` decryption stack.
- **Overall Result:** **PASS (Phase B Integration Scope)** — all three MetaMask-controlled testnet transactions succeeded on Chain `97`, the resulting ciphertext balance handle and ACL permissions were independently verified on-chain via read-only RPC, and the user-reported browser decryption verified the exact wrapped balance of **`100.000000 cUSDCMock`** (`100000000` raw `uint64` base units).
- **What Was Verified:**
  1. Live Chain `97` RPC connectivity, contract deployments, decimals, `rate = 1`, and `confidentialProtocolId = 10001`.
  2. Live MetaMask-signed `mint`, `approve`, and `wrap` transactions for `100` mock USDC (all receipts recovered and matched to wallet nonce `3` and exact `tBNB` fee deduction).
  3. On-chain `USDCMock` plaintext balance reduced to `0`, `cUSDCMock` ciphertext handle created, and `ACL.isAllowed` returned `true` for both the wallet and `cUSDCMock`.
  4. Zama testnet relayer reachability and browser CORS compatibility (`GET /v2/keyurl` and `OPTIONS /v2/user-decrypt` returned `HTTP 200`).
  5. Off-chain V1 EIP-712 decryption permit construction and user-authorized confidential balance decryption via `@fhevm/sdk@0.13.9` (TKMS WASM `v0.13.20-0`).
- **What Was NOT Verified:** Everkeep production vault or factory contracts, vault deposits/callbacks (`confidentialTransferAndCall`), encrypted reserve/available accounting on live Chain `97`, beneficiary allocation proposals/KMS proofs, 5-recipient live succession, EIP-712 check-in relaying, backend services, production frontend, or end-to-end application security.

---

## B. Network and Environment

| Parameter | Verified Value |
|---|---|
| Network Name | BNB Smart Chain Testnet |
| Chain ID | `97` (`0x61`) |
| Native Currency | `tBNB` |
| Explorer | `https://testnet.bscscan.com/` |
| Primary RPC (Read-Only Checks) | `https://bsc-testnet-dataseed.bnbchain.org` |
| Secondary RPC (Recent Event Log Recovery) | `https://bsc-testnet-rpc.publicnode.com` |
| Latest Verified Block (at report generation) | `#150547972` |
| Node.js | `v24.22.1` |
| npm | `11.19.1` |
| Hardhat (`package.json`) | `2.30.0` (local testing on Chain ID `31337`; 52 Phase A/0.5 tests passing) |
| `@zama-fhe/sdk` | `3.10.0` (pinned exact; provides `bscTestnet` chain preset) |
| `@fhevm/sdk` | `0.13.9` (dependency of `@zama-fhe/sdk@3.10.0`; provides `ethers` adapter, V1 permits, and TKMS WASM) |
| `@fhevm/solidity` | `0.11.1` |
| `@openzeppelin/confidential-contracts` | `0.5.3` |
| `ethers` | `6.18.0` |
| TKMS WASM Version | `v0.13.20-0` (bundled inside `@fhevm/sdk/_esm/wasm/tkms/v0.13.20-0/kms_lib_bg.wasm`) |
| Zama Relayer Endpoint | `https://relayer.testnet.zama.org` (`GET /v2/keyurl` → `HTTP 200`, `OPTIONS /v2/user-decrypt` → `HTTP 200` with CORS header for `http://127.0.0.1:4173`) |
| Protocol ID (`confidentialProtocolId`) | `10001` |
| Local Git Checkpoint (Phase A baseline) | `6981d70` (`Complete Stage 0.75 Phase A local validation`) |

---

## C. Verified Contract Configuration (Chain ID `97`)

Source: `docs/verification/BNB_TESTNET_ADDRESSES.md`, `@zama-fhe/sdk/chains` (`bscTestnet`), and live read-only RPC verification.

| Role | Address | Notes |
|---|---|---|
| `USDCMock` (ERC-20 / BEP-20) | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | `6` decimals, permissionless `mint(address,uint256)` (`0x40c10f19`), `maxMintAmount() = 1000000000000` (`1,000,000` tokens/call), bytecode `4,482` bytes |
| `cUSDCMock` (ERC-7984 Proxy) | `0xbD875FBC6048461f703691793049Da082CeF9e78` | `6` decimals, `rate() = 1`, `confidentialProtocolId() = 10001`, ERC-1967 proxy (`212` bytes), `ERC165 = true`, `ERC7984 = true` |
| `cUSDCMock` Implementation | `0xc2200ccdB8900a7678F0223528536332c2496795` | ERC-1967 implementation slot behind `cUSDCMock` (`22,346` bytes) |
| ACL Host (`BNB_ACL_HOST`) | `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` | Confirmed `isAllowed(handle, wallet) == true` and `isAllowed(handle, cUSDCMock) == true` |
| FHEVM Executor (`BNB_FHEVM_EXECUTOR`) | `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08` | Verified in official Zama testnet registry and `EverkeepBnbFhevmConfig` |
| KMS Verifier Host (`BNB_KMS_VERIFIER`) | `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB` | Queried successfully during V1 EIP-712 permit generation |
| Input Verifier (`BNB_INPUT_VERIFIER`) | `0xDd378841F0125656b97818d9d371e1027Df4c424` | Verified in official Zama testnet registry and `bscTestnet` preset |
| Protocol ID | `10001` | Confirmed live via `cUSDCMock.confidentialProtocolId()` |
| Decryption Verifier (`verifyingContractAddressDecryption`) | `0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478` | Used as EIP-712 domain `verifyingContract` (gateway chain ID `10901`, host domain chain ID `97`) |
| Protocol Config Host (`BNB_PROTOCOL_CONFIG`) | `0xC320dd3d4e15D8E4c20dff42fE09Aa936A88b3ED` | Verified in Zama testnet registry and supplied to `defineFhevmChain` in verifier |

*(Note: `cUSDCMock` is deployed behind a governance-upgradeable ERC-1967 proxy owned by `BNB_TESTNET_DAO`. Everkeep treats external token implementations as external dependencies.)*

---

## D. Wallet and Funding Verification

- **Disposable Test Wallet:** `0x96079047dFA1378A8f36837f119fd23cD9173F48`
- **Starting `tBNB` Balance (Phase B prerequisite check, block `#150262010`):** `0.100000000 tBNB`
- **Current `tBNB` Balance (post-wrap check, block `#150547972`):** `0.099525572 tBNB` (`99525572000000000` wei)
- **Current Wallet Nonce:** `3` (matches exactly 3 transactions executed)
- **Total Gas Fees Paid:** `0.000474428 tBNB` (`0.000052575 + 0.000046892 + 0.000374961` — exact match to the wei)

All three MetaMask-controlled transactions were recovered directly from BNB Smart Chain Testnet event logs and receipts via `https://bsc-testnet-rpc.publicnode.com`:

| # | Operation | Nonce | Transaction Hash | Block | Timestamp (UTC) | Target Contract | Selector | Status | Gas Used | Fee (`tBNB`) | Logs |
|---:|---|---:|---|---:|---|---|---|---:|---:|---:|---:|
| 1 | Mint `100 USDCMock` | `0` | `0x35d9f0dfa4ae9eef7f94e010e0e73910c0fdb69414ab67c9bf2a0b411e9591c9` | `150542691` | `2026-12-25T13:24:54.000Z` | `USDCMock` (`0xF468...24DC`) | `0x40c10f19` (`mint(address,uint256)`) | `1` (Success) | `52,575` | `0.000052575` | `1` |
| 2 | Approve `cUSDCMock` (`100 USDCMock`) | `1` | `0xaa55f8c257ded216f4a3e4d19d580286f40aa7852e9ef183496f921fb6d573f0` | `150543283` | `2026-12-25T13:29:21.000Z` | `USDCMock` (`0xF468...24DC`) | `0x095ea7b3` (`approve(address,uint256)`) | `1` (Success) | `46,892` | `0.000046892` | `1` |
| 3 | Wrap `100 USDCMock` → `cUSDCMock` | `2` | `0x83a7f1a3d5f10b40b4c077a28c0b7104b0eded60eec4331cc4c9a7ffe0aa552f` | `150544060` | `2026-12-25T13:35:12.000Z` | `cUSDCMock` (`0xbD87...9e78`) | `0xbf376c7a` (`wrap(address,uint256)`) | `1` (Success) | `374,961` | `0.000374961` | `16` |

- **Post-wrap `USDCMock` allowance to `cUSDCMock`:** `0` (confirmed consumed by `wrap`).
- **Transaction `value` (native `tBNB` sent):** `0` for all three transactions.
- **Evidence note:** All transaction hashes, blocks, timestamps, gas figures, selectors, and statuses above were independently recovered via live Chain `97` RPC. Raw decoded calldata arguments for transactions 2 and 3 were not separately dumped in this report, though the resulting state (`USDCMock = 0`, `allowance = 0`, non-zero `cUSDCMock` handle, and decrypted balance `100.000000 cUSDCMock`) confirms the 100-token wrap end-to-end.

---

## E. Confidential Balance Verification

| Check | Result | Verification Basis |
|---|---|---|
| `USDCMock.balanceOf(wallet)` after wrap | `0` | Independently verified via live Chain `97` RPC (blocks `#150544918` and `#150547972`) |
| `cUSDCMock.decimals()` | `6` | Independently verified via live Chain `97` RPC |
| `cUSDCMock.rate()` | `1` | Independently verified via live Chain `97` RPC |
| `cUSDCMock.confidentialProtocolId()` | `10001` | Independently verified via live Chain `97` RPC |
| `cUSDCMock.confidentialBalanceOf(wallet)` | `0x5b68386e0034288dbde39eb4108252159fc2457e49ff00000000000000610500` | Independently verified via live Chain `97` RPC |
| `ACL.isAllowed(handle, wallet)` | `true` | Independently verified via live Chain `97` RPC |
| `ACL.isAllowed(handle, cUSDCMock)` | `true` | Independently verified via live Chain `97` RPC |
| Decrypted FHE Type | `uint64` | User-reported result from temporary browser verifier (`scripts/temp-verify-balance/`) |
| Raw Decrypted Value | `100000000` | User-reported result from temporary browser verifier |
| Human-Readable Verified Balance | `100.000000 cUSDCMock` | User-reported result from temporary browser verifier |

*(Evidence transparency note: Because user decryption is intentionally client-side and requires an off-chain MetaMask signature, the cleartext decryption result is not stored on-chain and cannot be re-queried via public RPC without another wallet signature.)*

---

## F. EIP-712 Decryption Authorization

The temporary read-only verifier ([scripts/temp-verify-balance/index.html](file:///c:/Users/maxin/Downloads/Everkeep/scripts/temp-verify-balance/index.html) served by [scripts/temp-verify-balance/server.mjs](file:///c:/Users/maxin/Downloads/Everkeep/scripts/temp-verify-balance/server.mjs)) executed the official V1 user-decryption workflow implemented in `@fhevm/sdk@0.13.9`:

- **Authorization Type:** Off-chain EIP-712 typed-data signature (`eth_signTypedData_v4`). **No blockchain transaction was sent, no gas was spent, and no token approval or transfer was authorized.**
- **Primary Type:** `UserDecryptRequestVerification`
- **EIP-712 Domain:**
  - `name`: `Decryption`
  - `version`: `1`
  - `chainId`: `97` (BNB Smart Chain Testnet)
  - `verifyingContract`: `0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478`
- **Authorized Contract Scope:** `["0xbD875FBC6048461f703691793049Da082CeF9e78"]` (`cUSDCMock` only)
- **Permit Duration:** `1` day (`86400` seconds)
- **TKMS WASM Version:** `v0.13.20-0` (loaded locally from `node_modules/@fhevm/sdk/_esm/wasm/tkms/v0.13.20-0/kms_lib_bg.wasm`)
- **SDK Versions:** `@zama-fhe/sdk@3.10.0` (`bscTestnet` chain preset) and `@fhevm/sdk@0.13.9` (`ethers` adapter, `createUnsignedLegacyDecryptionPermitEip712`, `parseSignedDecryptionPermit`, `decryptValue`)
- **Relayer Endpoint:** `POST https://relayer.testnet.zama.org/v2/user-decrypt`
- **Security Redaction:** The actual EIP-712 signature, ephemeral transport private key, and runtime cryptographic material are intentionally omitted from this report.

---

## G. Test Results Summary

| Verification Item | Expected Result | Actual Result | Status |
|---|---|---|---|
| Chain ID & RPC connectivity | Chain ID `97`, live block readable | Chain ID `97`, block `#150547972` | **PASS** (RPC verified) |
| Funded test wallet (`tBNB`) | Sufficient `tBNB` for Phase B gas | Started `0.1 tBNB`; ended `0.099525572 tBNB` | **PASS** (RPC verified) |
| Mint `100 USDCMock` | Receipt `status = 1`, `mint` selector | Block `#150542691`, `52,575` gas, `status = 1` | **PASS** (RPC verified) |
| Approve `cUSDCMock` | Receipt `status = 1`, `approve` selector | Block `#150543283`, `46,892` gas, `status = 1` | **PASS** (RPC verified) |
| Wrap `100 USDCMock` → `cUSDCMock` | Receipt `status = 1`, `wrap` selector, `USDCMock = 0` | Block `#150544060`, `374,961` gas, `status = 1`, `USDCMock = 0` | **PASS** (RPC verified) |
| Confidential handle & ACL check | Non-zero handle, wallet & token allowed | `0x5b68...0500`, both `isAllowed = true` | **PASS** (RPC verified) |
| Zama relayer availability & CORS | HTTP `200` for keyurl & user-decrypt preflight | Both returned HTTP `200` with CORS header for `127.0.0.1:4173` | **PASS** (HTTP verified) |
| Temporary verifier asset serving | All 11 ESM/WASM paths HTTP `200`, non-allowlisted `404` | All 11 returned `200 OK`; `/package.json` returned `404` | **PASS** (HTTP verified) |
| V1 EIP-712 permit construction | Live `extraData` fetched, domain `chainId = 97` | Valid V1 permit generated (`extraData = 0x0107...0001`) | **PASS** (SDK verified) |
| Confidential balance decryption | `uint64` cleartext `100000000` (`100.000000 cUSDCMock`) | `uint64`, raw `100000000`, `100.000000 cUSDCMock` | **PASS** (user-reported interactive browser output) |
| Local Hardhat regression suite | `52 passing, 0 failing` on Chain ID `31337` | `52 passing, 0 failing` (`24s`) | **PASS** (local test run prior to report) |

---

## H. Limitations and Outstanding Work

Phase B verified **only** the live BNB Smart Chain Testnet token, FHEVM host, ACL, relayer, and client-side user-decryption stack. It did **NOT** verify:

1. Everkeep production `FamilyVault` or `VaultFactory` smart contracts (not yet implemented).
2. `VaultFactory` deployment on Chain `97` or single-vault-per-owner enforcement on live testnet.
3. Confidential deposits into an Everkeep vault via `cUSDCMock.confidentialTransferAndCall(...)` on live Chain `97` (callback invocation, callback revert, and refund semantics remain verified only in local Hardhat mock tests).
4. Live encrypted reserve/available accounting, direct-transfer reconciliation, or withdrawal limit enforcement on Chain `97`.
5. Live encrypted beneficiary allocation proposals, KMS public decryption proofs (`FHE.checkSignatures`), or 5-recipient atomic succession on Chain `97` (including live HCU consumption against the `20M` global / `5M` sequential caps).
6. Live check-in, grace-period, EIP-712 relayed check-in, or permissionless succession execution on Chain `97`.
7. Backend relayer, keeper service, database persistence, or Resend email notification integrations.
8. Production React frontend integration (note: the temporary verifier uses `@fhevm/sdk/ethers` directly via a native ES import map rather than a bundled frontend app).
9. End-to-end application security review or smart-contract audit.

---

## I. Final Phase B Assessment

- **Phase B Technical Integration Objective:** **PASSED.**
  - BNB Smart Chain Testnet (Chain ID `97`), `USDCMock`, `cUSDCMock`, Zama FHEVM host contracts (`protocolId = 10001`), Zama testnet relayer (`https://relayer.testnet.zama.org`), and `@zama-fhe/sdk@3.10.0` / `@fhevm/sdk@0.13.9` user decryption all work together cleanly with zero protocol or configuration blockers.
- **Remaining Work Before Starting Stage 1:**
  1. Formal user review and sign-off on this Phase B evidence report.
  2. Decision on whether to run any additional live Chain `97` POC deployment (`confidentialTransferAndCall` / callback revert on real `cUSDCMock`) **before** Stage 1, or proceed directly into Stage 1 production contract development with `VAL-T01`–`VAL-T04` folded into Stage 1 testnet integration testing.
  3. Cleanup decision for the temporary browser verifier (`scripts/temp-verify-balance/`) once no longer needed.
  4. Explicit authorization to begin Stage 1 (no Stage 1 work has been started).
