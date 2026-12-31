# Everkeep — Stage 0.75 BNB Testnet Integration Validation Plan

**Date:** 2026-12-23  
**Purpose:** Smallest technically sound set of local and live Chain-97 experiments required to close all remaining `Untested` and `Blocked` items before authorizing Stage 1 / Stage 2 production contract implementation.  
**Scope Rule:** Validation harness only — no production `FamilyVault`, `VaultFactory`, backend, or frontend build.

---

## 1. Current Gate Status Overview

| Gate ID | Validation Target | Current Label | Execution Venue | Blocking Dependency |
|---|---|---|---|---|
| **VAL-L01** | `EverkeepBnbFhevmConfig` (`chainId == 97` & `31337` dual-mode) + exact HCU metering via `fhevm.computeTransactionHCU(receipt)` | **PASS** *(local)* | Local Hardhat (`31337`) | Complete (`04_val_l01_config_hcu.test.ts`) |
| **VAL-L02** | Two-step encrypted allocation proposal/confirmation with `FHE.checkSignatures`, stale-proposal rejection, tampered-proof rejection, and `isValid == false` rejection | **PASS** *(local)* | Local Hardhat (`31337`) | Complete (`05_val_l02_proposals.test.ts`) |
| **VAL-L03** | 5-beneficiary binary-tree HCU measurement + 5th-recipient revert atomic rollback proof | **PASS** *(local)* | Local Hardhat (`31337`) | Complete (`06_val_l03_distribution.test.ts`) |
| **VAL-L04** | Unsolicited direct `confidentialTransfer` reconciliation (`reconcileDirectDeposits` + pause quarantine + deficit safety + `executeSuccession` total-balance sweep) | **PASS** *(local)* | Local Hardhat (`31337`) | Complete (`07_val_l04_direct_transfers.test.ts`) |
| **VAL-L05** | Complete Check-in & Succession matrix (cross-vault/chain EIP-712, schedule update from `lastCheckIn`, `successionPaused` overdue-unpause, late check-in vs succession race) | **PASS** *(local)* | Local Hardhat (`31337`) | Complete (`08_val_l05_checkin_succession.test.ts`) |
| **VAL-E01** | `@zama-fhe/sdk@3.10.0` (`bscTestnet`) install + `package-lock.json` generation + Zama Testnet Relayer (`https://relayer.testnet.zama.org`) health check | **Blocked** | Host Node.js (read-only network) | Stable `registry.npmjs.org` connection + owner approval |
| **VAL-T01** | Live Chain-97 `USDCMock.mint` → `approve` → `cUSDCMock.wrap` → `userDecrypt` balance verification | **Blocked** | Live BSC Testnet (`97`) | User-funded testnet wallet (`~0.05 tBNB`) in local `.env` + owner approval |
| **VAL-T02** | Live Chain-97 minimal receiver deploy (`EverkeepBnbFhevmConfig`) + `cUSDCMock.confidentialTransferAndCall` (accept + paused revert) + direct `confidentialTransfer` reconciliation check | **Blocked** | Live BSC Testnet (`97`) | `VAL-E01` + `VAL-T01` |
| **VAL-T03** | Live Chain-97 KMS `publicDecrypt` (7-of-13 threshold) → on-chain `FHE.checkSignatures` round-trip | **Blocked** | Live BSC Testnet (`97`) | `VAL-T02` |
| **VAL-T04** | Live Chain-97 5-recipient atomic `cUSDCMock` distribution against live `BNB_HCU_LIMIT v0.5.0` (`20M` global / `5M` depth) | **Blocked** | Live BSC Testnet (`97`) | `VAL-T02` |

---

## 2. Phase A — Local Hardhat FHEVM Validation Suite (Zero Network, Zero Funds)

Can be executed immediately upon owner approval using the already-recovered Hardhat `2.30.0` + Solidity `0.8.27` + `@fhevm/hardhat-plugin@0.4.2` environment.

### VAL-L01: `EverkeepBnbFhevmConfig` & Exact HCU Metering
- **Test Procedure:**
  1. Implement minimal `EverkeepBnbFhevmConfig` (`97` → verified `BNB_ACL_HOST`, `BNB_FHEVM_EXECUTOR`, `BNB_KMS_VERIFIER`, `protocolId = 10001`; `31337` → `ZamaConfig.getEthereumCoprocessorConfig()`; other chains → `revert UnsupportedChainId`).
  2. Verify `confidentialProtocolId()` and `FHE` operations succeed on Hardhat (`31337`), and verify `UnsupportedChainId` reverts when tested against an unsupported chain ID fork/config.
  3. Call `fhevm.computeTransactionHCU(receipt)` (`@fhevm/hardhat-plugin` built-in HCU profiler) on deposit, reconciliation, withdrawal, allocation proposal, and 5-recipient distribution receipts to record exact `globalHCU` and `maxHCUDepth`.
- **Acceptance Criteria:** Compilation and tests pass; `globalHCU < 20,000,000` (target `<= 16,000,000`) and `maxHCUDepth < 5,000,000` (target `<= 4,200,000`).

### VAL-L02: Two-Step Encrypted Beneficiary Proposal & KMS Proof Validation
- **Test Procedure:**
  1. Submit `proposeBeneficiaries` for 5 valid allocations `[2000, 2000, 2000, 2000, 2000]`; assert active allocations have **not** changed yet.
  2. Call `const res = await fhevm.publicDecrypt([pendingValidityHandle])` to obtain real mock KMS signatures (`res.abiEncodedClearValues`, `res.decryptionProof`).
  3. Assert tampered `decryptionProof` and tampered `abiEncodedClearValues` (`false` flipped to `true` or corrupted bytes) **revert** inside `FHE.checkSignatures`.
  4. Submit a second `proposeBeneficiaries` (`proposalId = 2`) and assert submitting `proposalId = 1` or `proposalId = 1`'s proof to `confirmBeneficiaries` **reverts** (`StaleProposal` / `InvalidKMSSignatures`).
  5. Submit invalid encrypted allocations (`0` BPS entry and `sum == 9999`), obtain genuine KMS proof showing `isValid == false`, and assert `confirmBeneficiaries` **reverts** (`InvalidAllocations`) without overwriting active beneficiaries.
  6. Confirm valid `proposalId` + valid KMS proof commits the 5 beneficiaries atomically and marks the proposal consumed (replay of same `confirmBeneficiaries` call reverts).
- **Acceptance Criteria:** All 6 sub-assertions pass; individual `euint16` allocation handles remain non-public (`FHE.isPubliclyDecryptable(bps[i]) == false`) and unreadable by unauthorized accounts.

### VAL-L03: Five-Beneficiary Binary-Tree Distribution & 5th-Recipient Atomic Rollback
- **Test Procedure:**
  1. Pre-initialize all 5 recipient `MockERC7984Token` balances (`> 0`) so `ERC7984._update` exercises worst-case `FHE.add` on every recipient.
  2. Execute 5-recipient distribution (`total = token.confidentialBalanceOf(address(this))`, binary-tree sum `(s0+s1)+(s2+s3)`, final remainder `total - sum4`); record `fhevm.computeTransactionHCU(receipt)` (`globalHCU` and `maxHCUDepth`) and verify exact conservation (`sum(received) == total`, zero dust).
  3. **5th-recipient failure rollback test:** In the validation harness, configure recipient #5 as `address(0)` (triggering `ERC7984InvalidReceiver(address(0))` inside transfer #5 after transfers #1–#4 have executed in the loop). Assert the entire transaction reverts, `distributed == false`, vault balance equals `total`, and recipients #1–#4 decrypted balances are completely unchanged.
- **Acceptance Criteria:** Exact zero-dust conservation; `maxHCUDepth <= 4,200,000`; zero partial state or balance mutation upon 5th-recipient revert.

### VAL-L04: Unsolicited Direct `confidentialTransfer` Reconciliation
- **Test Procedure:**
  1. Deposit `1,000,000` via `confidentialTransferAndCall` at `reserveBps = 7000` (`protected = 700,000`, `available = 300,000`).
  2. Send `500,000` via ordinary `confidentialTransfer` while `depositsPaused == true`.
  3. Assert `reconcileDirectDeposits()` **reverts** while `depositsPaused == true`, and `withdrawAvailable(400,000)` clamps to `0` (proving paused direct transfers are quarantined and cannot be withdrawn!).
  4. Unpause deposits, call `reconcileDirectDeposits()`, and assert `protected == 700,000 + 350,000 = 1,050,000` and `available == 300,000 + 150,000 = 450,000` (proving direct transfers cannot evade `reserveBps`).
  5. Send another `200,000` via ordinary `confidentialTransfer` and **do not** call `reconcileDirectDeposits()`; advance past deadline and execute succession; assert `100%` of `1,700,000` (`1,500,000` accounted + `200,000` unreconciled) is distributed across beneficiaries with `0` remaining in the vault.
- **Acceptance Criteria:** All 5 sub-assertions pass; zero admin rescue function exists.

### VAL-L05: Complete Check-In & Succession Edge-Case Matrix
- **Test Procedure:**
  1. Cross-vault (`Vault A` sig → `Vault B`) and cross-chain (`chainId = 11155111` sig → `31337`) EIP-712 signatures revert.
  2. Wrong `action` hash reverts.
  3. Updating `interval`/`grace` recalculates `deadline = lastCheckIn + newInterval + newGrace` (does **not** reset `lastCheckIn` to `block.timestamp`).
  4. Boundary test: `executeSuccession()` reverts at `deadline - 1` and succeeds at `deadline`.
  5. `successionPaused == true` blocks `executeSuccession()` past `deadline`; calling `setSuccessionPaused(false)` while still overdue makes `executeSuccession()` immediately executable by an unprivileged keeper EOA.
  6. Pause independence: `depositsPaused` and `withdrawalsPaused` do not block `checkIn` or `executeSuccession`; `successionPaused` does not block deposits, `withdrawAvailable`, or `checkIn`.
  7. Ordering race: late `checkInBySig` mined first blocks subsequent `executeSuccession()`; `executeSuccession()` mined first permanently blocks subsequent `checkIn()` and `checkInBySig()`.
- **Acceptance Criteria:** 100% pass across all 7 timing/authorization invariants.

---

## 3. Phase B — Live BNB Smart Chain Testnet Validation (Minimal Single-Harness Spike)

> **STOP GATE — DO NOT EXECUTE WITHOUT EXPLICIT OWNER AUTHORIZATION AND LOCAL WALLET SETUP.**  
> Per `AGENT_BUILD_HANDOFF.md` and security rules: **never paste private keys into Antigravity or chat, never commit `.env`, and never use mainnet or real funds.**

### Prerequisites Required Before Phase B Can Run
1. **Network & SDK (`VAL-E01`):** On a stable internet connection, install `@zama-fhe/sdk@3.10.0` (in an isolated script/package or root dev setup) and generate `package-lock.json`. Run a read-only Node smoke check confirming `@zama-fhe/sdk/chains` `bscTestnet` initializes against `https://relayer.testnet.zama.org` and Chain ID `97`.
2. **Funded Testnet Wallet:** User creates a dedicated, disposable **testnet-only wallet** locally in `.env` (`DEPLOYER_PRIVATE_KEY=...`, verified gitignored) funded with **`~0.05 tBNB`** on BNB Smart Chain Testnet (Chain ID `97`). No `USDCMock` pre-funding is needed because `USDCMock.mint(address,uint256)` is publicly callable up to `1,000,000` tokens/tx (`Verified`).

### Minimal Live Testnet Script (`scripts/validate-bsc-testnet.ts` — 6 Transactions Total)
To minimize gas, latency, and testnet footprint, combine `VAL-T01` through `VAL-T04` into **one minimal disposable validation contract** (`BnbTestnetValidationHarness` inheriting `EverkeepBnbFhevmConfig`, `IERC7984Receiver`):

1. **Tx 1 (`VAL-T01a`):** `USDCMock.mint(tester, 10_000_000)` (`10.000000` `USDCMock`) + `USDCMock.approve(cUSDCMock, 10_000_000)`.
2. **Tx 2 (`VAL-T01b`):** `cUSDCMock.wrap(tester, 10_000_000)` → verify non-zero `cUSDCMock.confidentialBalanceOf(tester)` handle and decrypt `10_000_000` via `@zama-fhe/sdk` `userDecrypt`.
3. **Tx 3 (`VAL-T02a`):** Deploy `BnbTestnetValidationHarness(cUSDCMock, tester, 7000)` asserting `block.chainid == 97` in script and constructor (`confidentialProtocolId() == 10001`).
4. **Tx 4 (`VAL-T02b`):** Encrypt `6_000_000` bound to `(cUSDCMock, tester)` via `@zama-fhe/sdk` (`bscTestnet`) and call `cUSDCMock.confidentialTransferAndCall(harness, handle, proof, "0x")`. Verify receipt succeeds, decrypt `protected == 4_200_000` and `available == 1_800_000`, and verify a static call (`eth_call`) with `depositsPaused == true` reverts cleanly (0 extra gas spent testing revert!). Also send `1_000_000` via direct `confidentialTransfer` so total token balance is `7_000_000` (`6M` callback + `1M` direct).
5. **Tx 5 (`VAL-T03`):** Call `proposeBeneficiaries` with 5 distinct testnet addresses and encrypted `[3333, 1667, 2000, 1500, 1500]`; call `@zama-fhe/sdk` `publicDecrypt([validityHandle])` (verifying live 7-of-13 KMS proof retrieval from `https://relayer.testnet.zama.org`); submit `confirmBeneficiaries(1, abiEncodedCleartexts, decryptionProof)` and verify `PublicDecryptionVerified` event on `BNB_KMS_VERIFIER` (`0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`).
6. **Tx 6 (`VAL-T04`):** Call `distributeAtomic()` (sweeping all `7_000_000` `cUSDCMock`, including the `1_000_000` direct transfer, across all 5 recipients in one atomic transaction). Record live BSC Testnet transaction hash, gas used, and confirm zero `HCUTransactionLimitExceeded` / `HCUTransactionDepthLimitExceeded` revert against live `BNB_HCU_LIMIT v0.5.0` (`0x7bDfa66E82659de3e47C6bc69E97B82f7142441E`).

### Live Validation Acceptance Criteria
- All 6 transactions confirm on Chain ID `97` (`https://testnet.bscscan.com`).
- Transaction hashes, block numbers, gas used, and decrypted before/after balances recorded in `docs/verification/`.
- Zero private keys, mnemonics, or `.env` values printed or committed.
- If any live step fails (e.g., Zama Testnet Relayer outage or HCU limit difference), stop immediately and escalate before starting Stage 1 / Stage 2.

---

## 4. Readiness Recommendation for Entering Stage 1

**Verdict: NOT YET READY for production contract implementation (`FamilyVault` / `VaultFactory`), READY to execute Stage 0.75 Phase A (local validation tests `VAL-L01..L05`) immediately and Phase B (6-tx live Chain-97 spike `VAL-T01..T04`) once a funded testnet `.env` and `@zama-fhe/sdk@3.10.0` install are authorized.**

### Why This Sequence Is Optimal
1. **Zero architectural blockers remain unresolved at the design level:** Every Stage 0.5 unknown — Chain-97 `EverkeepBnbFhevmConfig` (`ACL v0.5.0`, `FHEVMExecutor v0.6.0`, `KMSVerifier v0.4.0` 7-of-13, `protocolId = 10001`), `@fhevm/hardhat-plugin@0.4.2` vs `@zama-fhe/sdk@3.10.0` network boundary, permissionless `USDCMock.mint` (`<= 1M`), two-step KMS-verified encrypted allocations, 5-beneficiary HCU budget (`15.22M / 20M` global, `4.15M / 5M` depth), and non-custodial direct-transfer reconciliation (`reconcileDirectDeposits` + `confidentialBalanceOf` succession sweep) — now has a verified, concrete design.
2. **Phase A (`VAL-L01..L05`) requires zero network and zero wallet funds** and proves every remaining local gap (`FHE.checkSignatures` proof verification, stale/invalid proposal rejection, 5th-recipient revert rollback, direct-transfer reconciliation, and check-in/succession races) in minutes.
3. **Phase B (`VAL-T01..T04`, 6 transactions, `~0.05 tBNB`)** retires the final live Chain-97 runtime risk (live Zama Testnet Relayer + live `cUSDCMock` + live `BNB_HCU_LIMIT v0.5.0`) before writing a single line of production `FamilyVault` code.
