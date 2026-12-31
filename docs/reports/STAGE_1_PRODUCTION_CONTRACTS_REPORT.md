# Everkeep — Stage 1 Production Smart Contract Report

**Report Date:** 2026-12-25  
**Target Network:** BNB Smart Chain Testnet (Chain ID `97`, currency `tBNB`)  
**Local Dev / Test Network:** Hardhat (`chainId = 31337`, FHEVM mock + real host contracts)  
**Mainnet Status:** Explicitly out of scope and blocked by `EverkeepFhevmConfigLib` and `VaultFactory`.  
**Deployment Status:** **NOT deployed.** No live blockchain transactions or wallet signatures were executed in Stage 1.  
**Git Status:** No commits or pushes performed. Phase A checkpoint `6981d70` and Phase B evidence remain completely intact.

> **Disclaimer:** These smart contracts have **not** undergone an independent third-party security audit. Do not represent them as audited or production-ready for real-value assets.

---

## 1. Implemented Production Contracts & Artifacts

| File | Responsibility |
|---|---|
| `contracts/config/EverkeepFhevmConfig.sol` | Dual-mode Zama FHEVM host configuration (`97` = verified BNB Testnet hosts + `protocolId = 10001`; `31337` = local mock via `ZamaConfig`; all other chains revert with `UnsupportedChainId`). |
| `contracts/interfaces/IFamilyVault.sol` | External interface, `VaultStatus { Created, Active, Executed }` enum, custom errors, and privacy-safe events. |
| `contracts/interfaces/IVaultFactory.sol` | External factory interface, custom errors, and `VaultCreated(owner, vault, vaultIndex)` event. |
| `contracts/FamilyVault.sol` | Non-upgradeable dedicated vault per owner with immutable `owner`, `factory`, `token`; `ReentrancyGuard`; `EIP712("EverkeepFamilyVault", "1")`; explicit lifecycle; encrypted reserve/available buckets; callback funding + payload validation; deficit-safe `reconcileDirectDeposits()`; 2-step KMS-verified encrypted beneficiary allocations; independent pause controls; direct + EIP-712 check-in; permissionless atomic succession sweeping real token balance. |
| `contracts/VaultFactory.sol` | Non-upgradeable one-vault-per-owner factory binding `owner = msg.sender`, verifying token bytecode, enforcing `BNB_TESTNET_CUSDC_MOCK` on Chain `97`, zero admin/custody/upgrade functions. |
| `contracts/test/MaliciousCallbackToken.sol` | Test-only adversarial mock attempting reentrant `onConfidentialTransferReceived` during `withdrawAvailable`. |
| `contracts/test/ProductionConfigProbe.sol` | Test-only probe directly importing and exercising production `EverkeepFhevmConfigLib` (Chain `97`, Chain `31337`, unsupported chains). |
| `scripts/deploy-bsc-testnet.ts` | Prepared Chain-`97` deployment script (**NOT executed**). Asserts `chainId === 97n`, bytecode at `cUSDCMock`, `confidentialProtocolId() === 10001n`, and `decimals() === 6`. |
| `test/production/VaultFactory.test.ts` | 6 tests covering factory creation, custom bounds, one-vault-per-owner, owner isolation, and direct `EverkeepFhevmConfigLib` verification via `ProductionConfigProbe`. |
| `test/production/FamilyVault.test.ts` | 16 tests covering lifecycle, access control, callback auth & payload validation, reentrancy guard, reserve splits, future-only updates, encrypted withdrawal clamping, direct-transfer reconciliation, pause quarantine, uninitialized zero-balance early return (no event), genuine `burnForTest` encrypted-deficit safety & deficit-withdrawal clamping, 2-step KMS beneficiary proofs, `uint16` wrap defense, EIP-712 check-ins, deadline boundary, pause independence, post-`Executed` freeze, 5-recipient HCU, 5th-recipient rollback, and ABI privacy/no-backdoor checks. |

---

## 2. Spec Deviations / Clarifications Resolved

1. **Testing Toolchain (`Hardhat` instead of `Foundry`):** `SMART_CONTRACT_SPEC.md` §12 mentions Foundry, but Stage 0.5 pinned Hardhat `2.30.0` + `@fhevm/hardhat-plugin@0.4.2` for FHEVM mock and HCU computation. All tests run on Hardhat.
2. **Explicit `VaultStatus { Created, Active, Executed }` Lifecycle:** Added `activate()` gated on `beneficiaries.length >= 1` (`Created` → `Active` → `Executed`), fixing the gap in the POC harness where vaults began active immediately.
3. **All Owner Mutators Frozen After `Executed`:** Fixed the POC harness gap where pause setters lacked `notExecuted`; production `FamilyVault` reverts with `AlreadyExecuted()` on **every** state-changing owner action post-succession.
4. **Callback Payload Versioning & Reentrancy:** Added `CALLBACK_VERSION = 0x01` (accepts empty `0x` or `0x01`; rejects malformed data with `InvalidCallbackData`) and OpenZeppelin `ReentrancyGuard` (`nonReentrant`) on `onConfidentialTransferReceived`, `reconcileDirectDeposits`, `withdrawAvailable`, and `executeSuccession`.
5. **No Silent Plaintext Downgrade:** Individual beneficiary allocations remain `euint16` ciphertext handles with `owner` ACL only; only the 1-bit `allNonZero && sum == 10000` validity handle is publicly decrypted via KMS proof (`FHE.checkSignatures` against storage-only handle).
6. **Public `ReserveUpdated.newReserveBps` Event:** `reserveBps` (10%–90%) is a public vault setting (distinct from confidential deposit amounts and confidential beneficiary allocations).

---

## 3. Locally Tested Results & Measured HCU Budget

- **Full Hardhat Test Suite (`node node_modules/hardhat/internal/cli/bootstrap.js test`, `task-898`):**
  - **74 passing, 0 failing (`21s`, exit code `0`):** `52` Phase A/0.5 POC tests + `22` production contract tests (`6` `VaultFactory` + `16` `FamilyVault`).
  - **Compiler:** Solidity `0.8.27` (`viaIR: true`, `evmVersion: cancun`, optimizer `runs: 200`).
- **Measured Production `FamilyVault` Worst-Case HCU (`fhevm.computeTransactionHCU`):**
  - Transaction: `executeSuccession()` with **5 beneficiaries**, all 5 recipient balances pre-initialized, odd total `100_000_003` verifying remainder routing.
  - **Global HCU:** `15,222,512 / 20,000,000` (**`76.1%`**, headroom `4,777,488` / **`23.9%`**)
  - **Sequential Depth:** `4,148,064 / 5,000,000` (**`83.0%`**, headroom `851,936` / **`17.0%`**)
  - **Gas Used:** `1,692,768` (`+2,935` gas vs minimal POC harness due to `ReentrancyGuard`, `VaultStatus`, and privacy-safe events).

### Resolved Design Decision — `reconcileDirectDeposits()` Zero-Surplus Branching (**Option A Approved**)
Because `actual` (`token.confidentialBalanceOf(address(this))`) and `accounted` (`_protected + _available`) are **encrypted `euint64` ciphertexts**, Solidity cannot branch in plaintext on `actual <= accounted` without revealing that 1-bit comparison.
- **Project-owner decision:** **Approved Option A** — preserve the single-transaction encrypted `FHE.select(hasSurplus, FHE.sub(actual, accounted), FHE.asEuint64(0))` accounting and deficit protections with zero KMS decryption or 1-bit leak.
- **Adjustment applied:** Removed `emit DirectDepositsReconciled(block.timestamp);` from `FamilyVault.reconcileDirectDeposits()` so the contract never emits an event implying a positive reconciliation when the encrypted comparison cannot establish that fact.
- **Already implemented:** Early return with no `_credit(0)` when `!FHE.isInitialized(actual)`.
- **Post-edit verification (`task-912`):** `Compiled 2 Solidity files successfully (evm target: cancun).` | **`74 passing (25s), 0 failing`** | Production `FamilyVault` worst-case 5-recipient HCU unchanged: **`global=15222512 (76.1% of 20M) depth=4148064 (83.0% of 5M) gas=1692768`**.

---

## 4. Security Review Matrix (Stage 1)

| Threat / Risk | Mitigation Implemented | Residual Risk / Note |
|---|---|---|
| Reentrancy | `ReentrancyGuard` (`nonReentrant`) on callback, reconcile, withdraw, succession + CEI ordering | Tested against `ReentrantCallbackToken`; live `cUSDCMock` token behavior still awaits `VAL-T01`. |
| Unauthorized access | Immutable `owner`; `onlyOwner` on settings/pause/reconcile/withdraw/beneficiaries/checkIn | None identified in local review. |
| Callback spoofing | `msg.sender == address(token)` + `CALLBACK_VERSION` payload check | External `cUSDCMock` is an upgradeable ERC-1967 proxy governed by `BNB_TESTNET_DAO`. |
| Replay / cross-chain EIP-712 | `EIP712("EverkeepFamilyVault", "1")` binds chain ID + vault address; monotonic `nonce`; `expiry`; `ACTION_CHECK_IN` | Relayer rate-limiting & short expiry enforcement belong to Stage 2/3 backend. |
| Duplicate / double-counted deposits | Callback credits once; `reconcileDirectDeposits` computes `max(0, actual - accounted)` | Direct transfers cannot be blocked at token level; quarantined while `depositsPaused == true`. |
| Overflow / underflow / wrap | `euint128` for reserve split & share math; `euint32` accumulator in `proposeBeneficiaries` blocks `uint16` wrap | Verified locally; live `euint128` HCU costs await `VAL-T02` / `VAL-T04`. |
| Rounding dust | `available = amount - protected`; final beneficiary receives `total - sum(nonFinal)` | Zero dust conserved across all `n = 1..5`. |
| Premature / double succession | `onlyActive`, `!successionPaused`, `block.timestamp >= deadline()`, `status = Executed` before transfers | Transaction ordering decides race between late check-in and succession. |
| Malicious / failing 5th recipient | `confidentialTransfer` (no hook to recipient); EVM reverts entire tx on any failure | Verified locally via `PocBlockedReceiver`; ACL-denied live recipient awaits Stage 2 testnet testing. |
| Admin / rescue backdoor | None — static ABI test confirms zero `rescue`/`sweep`/`admin`/`upgrade`/`emergency` functions | Voluntary migration is future work if ever needed without custody powers. |
| Privacy leakage | No amounts/allocations/emails in events or getters; individual BPS handles not publicly decryptable | Public metadata remains observable (wallets, timestamps, tx count, beneficiary count/order, `reserveBps`). |
| FHE ACL mistakes | `allowThis` + `allow(..., owner)` on buckets & BPS; `allowTransient` to `token` on callback return & transfers | Verified locally via mock ACL; live Chain `97` ACL checks await `VAL-T01`–`VAL-T04`. |
| Tooling quirk | `@fhevm/hardhat-plugin@0.4.2` asserts on reverted `eth_sendTransaction` calls on `hardhat` network | Affects test harness only; production contracts unaffected. |

---

## 5. Mock-Only vs. Outstanding Live Testnet Validations

### Mock-Only Validations (Passed Locally on Chain ID `31337`)
- All 52 Phase A/0.5 POC tests + 21 production `VaultFactory` / `FamilyVault` tests ran against `@fhevm/host-contracts@0.10.0` with in-memory `@fhevm/mock-utils@0.4.2` TFHE/KMS emulation.
- Reentrancy mock (`ReentrantCallbackToken`) and 5th-recipient rollback (`PocMockToken.setBlockedReceiver`) are local mocks.

### Outstanding Live BNB Smart Chain Testnet Validations (Chain ID `97` — NOT YET RUN)
- **`VAL-T01`:** Live testnet `cUSDCMock.confidentialTransferAndCall` callback invocation, `ebool` return ACL, malformed payload revert, and paused-deposit rollback into a deployed `FamilyVault`.
- **`VAL-T02`:** Live confidential reserve/available accounting (`euint128` split) and owner user-decryption of vault buckets via `@zama-fhe/sdk@3.10.0`.
- **`VAL-T03`:** Live direct `confidentialTransfer` bypass, `reconcileDirectDeposits()` surplus split, pause quarantine, and withdrawal enforcement against actual `cUSDCMock`.
- **`VAL-T04`:** Live encrypted 5-beneficiary KMS public decryption proof (`FHE.checkSignatures` with 7-of-13 Chain `97` KMS signers) and live atomic `executeSuccession()` HCU consumption against `BNB_HCU_LIMIT v0.5.0` (`20M` / `5M`).

---

## 6. Recommended Next Steps (Pending Project-Owner Approval)

1. Review and approve this Stage 1 evidence report.
2. Explicitly authorize deployment of `VaultFactory` to BNB Smart Chain Testnet (Chain ID `97`) using `scripts/deploy-bsc-testnet.ts` and a disposable testnet wallet in local `.env`.
3. Execute live validations `VAL-T01`–`VAL-T04` on Chain `97` using MetaMask / `@zama-fhe/sdk@3.10.0` to close the remaining mock-only gaps.
4. Decide whether to clean up the temporary Phase B verifier (`scripts/temp-verify-balance/`) and whether to create a Stage 1 Git checkpoint commit.
5. Only after live validation approval, proceed to backend/frontend stages.
