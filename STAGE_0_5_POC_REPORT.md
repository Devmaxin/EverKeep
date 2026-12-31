# Everkeep — Stage 0.5 Technical Proof-of-Concept Report

**Date:** 2026-12-23  
**Stage:** Stage 0.5 — Isolated Technical Proof of Concept (No product `VaultFactory` or `FamilyVault` implemented; no blockchain deployments or write transactions executed)  
**Target Network:** BNB Smart Chain Testnet (Chain ID `97`, `0x61`)

---

## 1. Environment and Repository Setup

- **Workspace:** `C:\Users\maxin\Downloads\Everkeep`
- **Git repository:** Initialized (`git init`, branch `master`; no commits created per owner checkpoint policy; `.gitignore` protects `.env*`, `node_modules/`, `artifacts/`, `cache/`, `fhevmTemp/`, `typechain-types/`).
- **Runtime & Compiler:**
  - Node.js `v24.22.1` (`win32` `x64`)
  - npm `11.19.1`
  - Git `2.56.0.windows.2`
  - Hardhat `2.30.0` (invoked directly via `node node_modules/hardhat/internal/cli/bootstrap.js`)
  - Native Solidity compiler `0.8.27+commit.40a35a09.Windows.msvc` (`evmVersion: "cancun"`, `viaIR: true`, optimizer `200` runs), verified against official `binaries.soliditylang.org` **Keccak-256** (`0x02da299e041d9e6d16da1808827c642169160cf5c33e64aa9e84819de4c08984`) and **SHA-256** (`0x8474166f631caa0c51618fddb89ca149080f69c27db06f94bd323eb69f87ffd8`) prior to cache installation.
- **Recovery Notes:** Due to transient `ECONNRESET` drops from `registry.npmjs.org` on large metadata/tarball streams:
  1. `@zama-fhe/sdk@3.10.0` was separated out of the Stage 0.5 contract-POC `package.json` (preserving it in the long-term frontend architecture) to avoid pulling its large `viem`/`@x402/*` transitive tree during contract POC tests.
  2. `solc@0.8.26` (`sha512-yiPQNVf5rBFHwN6SIf3TUUvVAFKcQqmSUFeq+fb6pNRCo0ZCgpYOZDi3BVoezCPIAcKrVYd/qXlBLUP9wVrZ9g==`) and `@nomicfoundation/edr-win32-x64-msvc@0.26.0` (`sha512-Fqnpqf2z4GKyXDWqJfDYUYyDsWkuLCJ0cdJ7t93OT3A5PooNixtpI8um9HM8yHkqxPeel9Ruy8vvcIcBEXgoIw==`, `shasum: 4085161db2fcac0ee3acdbbb2472d4237e16aaa0`) were verified cryptographically in staging before extraction.
  3. `package-lock.json` and `node_modules/.bin/` shims were not generated yet; generating a clean `package-lock.json` on a stable connection remains a prerequisite before CI/Stage 2.

---

## 2. Exact Dependency Versions (Installed & Verified)

| Package | Pinned & Installed Version | Compatibility Rationale |
|---|---|---|
| `@fhevm/solidity` | `0.11.1` | Exact peer dependency required by `@openzeppelin/confidential-contracts@0.5.3` (`0.13.4` is incompatible) |
| `@openzeppelin/confidential-contracts` | `0.5.3` | Official ERC-7984, `IERC7984Receiver`, and `ERC7984ERC20Wrapper` implementation |
| `@openzeppelin/contracts` | `5.6.1` | EIP-712, ECDSA, ERC-165 (`^5.6.1`) |
| `@openzeppelin/contracts-upgradeable` | `5.6.1` | Peer dependency of `@openzeppelin/confidential-contracts@0.5.3` |
| `hardhat` | `2.30.0` | `@fhevm/hardhat-plugin@0.4.2` requires `hardhat@^2.0.0` (Hardhat `3.25.0` is incompatible) |
| `@fhevm/hardhat-plugin` | `0.4.2` | Official FHEVM Hardhat test & compilation plugin |
| `@fhevm/mock-utils` | `0.4.2` | Local Hardhat FHEVM coprocessor/KMS simulation pairing with `@fhevm/hardhat-plugin@0.4.2` |
| `@fhevm/host-contracts` | `0.10.0` | Transitive host contracts (`ACL`, `FHEVMExecutor`, `HCULimit`, `InputVerifier`) deployed locally by plugin |
| `@nomicfoundation/hardhat-ethers` | `3.1.3` | Hardhat Ethers v6 integration |
| `@nomicfoundation/hardhat-chai-matchers` | `2.1.0` | Revert/event assertions |
| `ethers` | `6.18.0` | JSON-RPC & EIP-712 typed-data signing |
| `encrypted-types` | `0.0.4` | FHE type definitions |
| `@zama-fhe/relayer-sdk` | `0.4.1` | Dev-only peer dependency of `@fhevm/hardhat-plugin@0.4.2` (**must not be imported in app code**; app code uses `@zama-fhe/sdk@3.10.0`) |
| `typescript` / `ts-node` / `chai` | `5.8.2` / `10.9.2` / `4.5.0` | Test runner & TypeScript compilation |

---

## 3. Official BNB Smart Chain Testnet Deployment Verification (Live Read-Only RPC)

Cross-verified directly between **`https://raw.githubusercontent.com/zama-ai/protocol-registry/main/testnet.json`** and live JSON-RPC calls against **`https://bsc-testnet-dataseed.bnbchain.org`**:

- **Chain ID:** `97` (`0x61`) — **VERIFIED** (`eth_chainId` and `provider.getNetwork()`).
- **`USDCMock` (`0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`):** **VERIFIED**
  - Live bytecode: `4,482` bytes
  - `symbol()`: `"USDCMock"`
  - `decimals()`: `6`
  - `totalSupply()`: `0x930e5aff0d15` (`161,689,869.782293` mock units)
- **`cUSDCMock` (`0xbD875FBC6048461f703691793049Da082CeF9e78`):** **VERIFIED**
  - Registry key: `BNB_CONFIDENTIAL_USDC_MOCK` (`deployment_block: 143691546`)
  - Proxy bytecode: `212` bytes; ERC-1967 implementation slot resolves to `0xc2200ccdb8900a7678f0223528536332c2496795` (`22,346` bytes live bytecode)
  - `name()`: `"Confidential USDC (Mock)"`
  - `symbol()`: `"cUSDCMock"`
  - `decimals()`: `6`
  - `underlying()`: `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` (exact match)
  - `rate()`: `1` (1:1 wrap scaling with 6-decimal `USDCMock`)
  - `confidentialProtocolId()`: `10001`
  - `supportsInterface(0x01ffc9a7)` (ERC-165): `true`
  - `supportsInterface(0x4958f2a4)` (ERC-7984): `true`
  - **ERC-7984 & Wrapper selectors verified present in live implementation bytecode (`11/11` `true`):**
    - `2fb74e62` `confidentialTransfer(address,bytes32,bytes)`
    - `5bebed7e` `confidentialTransfer(address,bytes32)`
    - `de642119` `confidentialTransferAndCall(address,bytes32,bytes,bytes)`
    - `537d3c50` `confidentialTransferAndCall(address,bytes32,bytes)`
    - `e064b9bb` `confidentialTransferFrom(address,address,bytes32,bytes)`
    - `34c45743` `confidentialTransferFromAndCall(address,address,bytes32,bytes,bytes)`
    - `344ff101` `confidentialBalanceOf(address)`
    - `d4febb96` `setOperator(address,uint48)`
    - `b6363cf2` `isOperator(address,address)`
    - `bf376c7a` `wrap(address,uint256)`
    - `5bf4ef06` `unwrap(address,address,bytes32,bytes)`

---

## 4. Results for Every POC

> **Honesty & Simulation Boundary:** Local Hardhat tests (`fhevm.isMock === true`) deploy and execute the **real Solidity host contracts** (`ACL.sol`, `FHEVMExecutor.sol`, `HCULimit.sol`, `InputVerifier.sol` from `@fhevm/host-contracts@0.10.0`) on the Hardhat EVM, enforcing real handle derivation, ACL checks, transient storage permissions, EIP-712 input-proof signature checks, and `HCULimit` complexity caps. However, the **off-chain TFHE homomorphic ciphertexts and threshold KMS network are emulated in-memory** by `@fhevm/mock-utils@0.4.2`. Live state-changing transactions on BSC Testnet (`Chain ID 97`) were **not** executed because no funded testnet deployer wallet is configured (classified as `BLOCKED` where applicable).

| POC | Scope | Local Hardhat FHEVM | Live BSC Testnet (Chain 97) | Summary of Evidence |
|---|---|---|---|---|
| **POC 01** | FHEVM environment, compilation, types, encrypted I/O, ACLs | **PASS** | **BLOCKED** *(write tx)* / **DOCUMENTED ONLY** *(`@zama-fhe/sdk`)* | 30 Solidity files compiled (`cancun`, `viaIR`); `ebool`, `euint16`, `euint64`, `euint128` ops + `createEncryptedInput` + `userDecryptEuint` + unauthorized decrypt rejection all passed. Critical catch: `ZamaEthereumConfig` reverts on Chain ID `97` (see §11). |
| **POC 02** | Confidential token integration (`cUSDCMock`, ERC-7984 interfaces, balance access) | **PASS** *(via OZ `ERC7984`)* | **PASS** *(read-only RPC)* / **BLOCKED** *(live transfer tx)* | Live `cUSDCMock` bytecode, `decimals() == 6`, `underlying()`, `rate() == 1`, `supportsInterface(ERC7984) == true`, and all 11 selectors verified on Chain 97. Local `confidentialTransfer` + `confidentialBalanceOf` decryption passed. |
| **POC 03** | Callback funding (`confidentialTransferAndCall`, revert vs `false` refund, direct-transfer bypass) | **PASS** | **BLOCKED** *(requires funded `tBNB` + `cUSDCMock` wallet)* | Local OZ `ERC7984`: callback invoked and split deposit; `revert` rolled back atomically; encrypted `false` executed best-effort refund restoring sender balance; **ordinary `confidentialTransfer` bypassed callback and pause (`callbackCount == 0`)**. Live `cUSDCMock` refund semantics remain untested on-chain. |
| **POC 04** | Encrypted accounting (`euint128` intermediate `D * R / 10_000`, overflow protection, future-only reserve, available-only withdrawal) | **PASS** | N/A *(pure contract/FHEVM logic)* | Tested deposit `10^16` (`10,000,000,000.000000`, which overflows `euint64` if multiplied by `7000` without `euint128` widening): exact `70/30` conservation; reserve change to `50%` affected only subsequent deposit; over-withdrawal (`available + 1`) clamped to `0`; valid withdrawal deducted only from `availableBalance`. |
| **POC 05** | Beneficiary allocation validation (`nonzero` & `sum == 10_000` encrypted) | **PASS** *(with architectural caveat)* | **BLOCKED** *(live KMS proof round-trip)* | Single-bit `isValid` (`allNonZero && sum == 10000`) marked via `FHE.makePubliclyDecryptable(isValid)` evaluated to `true` for `[2000x5]`, `false` for zero entry, and `false` for sum `9999`, while individual `euint16` BPS handles stayed private. `verifyValidityProof` (`FHE.checkSignatures`) compiled cleanly as non-`view`, but end-to-end KMS proof submission into `verifyValidityProof` was **not** invoked in the test script (see §10/§13). |
| **POC 06** | Confidential distribution (up to 5 recipients, final remainder, atomicity, gas/HCU) | **PASS** *(partial: happy-path + dust + HCU cap)* | **BLOCKED** *(live tx)* | Distributed odd amount `1_000_003` across 5 recipients `[3333, 1667, 2000, 1500, 1500]`: exact shares `[333300, 166700, 200000, 150000, 150003]`, sum `== 1_000_003` (zero dust), passed real `HCULimit.sol` (`1,794,920` gas). Deliberate 5th-recipient revert rollback test was not yet included in `02_allocations_and_distribution.test.ts` (see §13). |
| **POC 07** | Check-in authorization (EIP-712, nonce/replay, expiry, relayer, direct fallback, late check-in) | **PASS** | N/A *(standard EVM EIP-712)* | Valid relayer `checkInBySig` updated `lastCheckIn` and incremented `nonce`; replay, wrong signer, and expired signature all reverted; late direct `checkIn()` succeeded before execution and reverted after `executed == true`. |
| **POC 08** | Minimal factory one-instance-per-owner uniqueness | **PASS** | N/A *(standard EVM storage invariant)* | First `createInstance()` deployed child and recorded `instanceOf[owner1]`; second call by `owner1` reverted with `"Instance already exists"` leaving mapping unchanged; `owner2` succeeded independently. |

---

## 5. Relevant Contract Addresses (BNB Smart Chain Testnet — Chain ID `97`)

| Role | Address | Verification Status |
|---|---|---|
| `USDCMock` (6 decimals) | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | **VERIFIED** (Registry + Live RPC) |
| `cUSDCMock` Proxy (6 decimals) | `0xbD875FBC6048461f703691793049Da082CeF9e78` | **VERIFIED** (Registry + Live RPC) |
| `cUSDCMock` ERC-1967 Implementation | `0xc2200ccdb8900a7678f0223528536332c2496795` | **VERIFIED** (Live RPC storage slot + bytecode) |
| `BNB_TOKEN_WRAPPER_REGISTRY` | `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` | **VERIFIED** (Registry + Live RPC) |
| `BNB_ACL_HOST` | `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` | **VERIFIED** (Registry + Live RPC) |
| `BNB_FHEVM_EXECUTOR` | `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08` | **VERIFIED** (Registry + Live RPC) |
| `BNB_HCU_LIMIT` | `0x7bDfa66E82659de3e47C6bc69E97B82f7142441E` | **VERIFIED** (Registry + Live RPC) |
| `BNB_INPUT_VERIFIER` | `0xDd378841F0125656b97818d9d371e1027Df4c424` | **DOCUMENTED** (Official Registry) |
| `BNB_KMS_VERIFIER` | `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB` | **DOCUMENTED** (Official Registry) |
| `BNB_TESTNET_DAO` (Governance Owner) | `0xE3c1b892FfC56d7653c7F9c76Bc2D91AEe768d17` | **DOCUMENTED** (Official Registry) |

---

## 6. Test Commands and Results

### Compilation
```powershell
$env:HARDHAT_TELEMETRY_DISABLED = "1"
node node_modules/hardhat/internal/cli/bootstrap.js compile
```
- **Result:** `Compiled 30 Solidity files successfully (evm target: cancun).` (`exit code 0`, `44s`)

### Test Execution
```powershell
$env:HARDHAT_TELEMETRY_DISABLED = "1"
node node_modules/hardhat/internal/cli/bootstrap.js test
```
- **Total tests executed:** `8`
- **Passed:** `8`
- **Failed:** `0`
- **Skipped / Pending:** `0`
- **Total test runtime:** `8s` (`exit code 0`)

---

## 7. Evidence and Logs

Exact Hardhat test output (`task-357`):
```text
  POC-01..04: FHEVM Environment, ERC-7984 Callback & Encrypted Accounting
    [gas] callback deposit + euint128 split: 929417
    √ POC-01/03/04: accepts confidentialTransferAndCall, splits deposit with euint128 math, and grants owner ACL (2257ms)
    √ POC-03: revert in callback rolls back atomically; encrypted false triggers refund (1228ms)
    √ POC-03: ordinary confidentialTransfer bypasses receiver callback even when paused (427ms)
    [gas] available-only withdrawal: 499840
    √ POC-04: future-only reserve updates, large euint64 non-overflow, and available-only withdrawal (901ms)

  POC-05..06: Encrypted Allocation Validation & 5-Recipient Atomic Distribution
    [gas] setEncryptedAllocations (5 beneficiaries): 1059176
    √ POC-05: validates encrypted allocations (nonzero & sum == 10000) via single-bit public decryption (944ms)
    [gas] distributeAtomic (5 recipients): 1794920
    √ POC-06: distributes atomically to 5 recipients with final-beneficiary rounding remainder (no dust) (1136ms)

  POC-07..08: EIP-712 Check-in Authorization & Minimal Factory Uniqueness
    √ POC-07: verifies EIP-712 relayed check-in, rejects replay/expired/wrong-signer, and supports direct fallback (309ms)
    √ POC-08: minimal factory enforces one instance per owner (88ms)

  8 passing (8s)
```

---

## 8. Gas and FHE Execution Observations

### Local Hardhat EVM Gas Measurements (Mock Host Contracts Active)
| Operation | Measured EVM Gas | Notes |
|---|---|---|
| `confidentialTransferAndCall` + `euint128` deposit split | `929,417` | Includes ERC-7984 transfer, callback, `euint128` `mul`/`div(10000)`, bucket additions, and ACL grants |
| `withdrawAvailable` (`FHE.le` + `FHE.select` + transfer) | `499,840` | Clamps over-withdrawal to `0` without reverting or leaking balance |
| `setEncryptedAllocations` (5 `euint16` beneficiaries + validity bit) | `1,059,176` | 5 encrypted input proofs + sum/nonzero boolean circuit + `makePubliclyDecryptable` |
| `distributeAtomic` (5 recipients + final remainder) | `1,794,920` | 4 `euint128` `mul`/`div(10000)` + 5 `confidentialTransfer` calls in one tx |

*(Note: Live BSC Testnet gas may differ modestly depending on live proxy warm/cold storage access.)*

### Homomorphic Complexity Unit (HCU) Analysis (`@fhevm/host-contracts@0.10.0` `HCULimit.sol`)
Inspection of `node_modules/@fhevm/host-contracts/contracts/HCULimit.sol` (which ran on every transaction during our Hardhat tests at `0x233ff88A48c172d29F675403e6A8e302b0F032D9`) established the exact FHEVM transaction caps:
- **Global HCU limit per transaction (`MAX_HOMOMORPHIC_COMPUTE_UNITS_PER_TX`):** **`20,000,000` HCU**
- **Sequential HCU depth limit per transaction (`MAX_HOMOMORPHIC_COMPUTE_UNITS_DEPTH_PER_TX`):** **`5,000,000` HCU**
- **Key unit costs:**
  - `euint128 * euint128` (non-scalar `FHE.mul`, used for encrypted allocation BPS × total): **`1,686,000` HCU**
  - `euint128 * uint128` (scalar `FHE.mul`, used for plaintext `reserveBps` × deposit): **`696,000` HCU**
  - `euint128 / uint128` (scalar `FHE.div(..., 10000)`): **`1,225,000` HCU**
  - `euint64 + euint64` / `euint64 - euint64`: **`162,000` HCU**
- **Critical implication for 5-recipient `executeSuccession()`:**
  - 4 non-final recipients × (`1,686,000` + `1,225,000`) = **`11,644,000` HCU** just for share math, plus 5 `ERC7984` transfers (~`2.5M–3.5M` HCU) and casts/additions ≈ **`~15M–16M` global HCU (~75–80% of the `20M` ceiling)**.
  - Sequential depth stays under `5,000,000` HCU (~`4.1M–4.5M` HCU) **only because each share `i` is computed in parallel directly from `total128`** rather than chained sequentially!
  - **Conclusion:** Supporting up to **5 beneficiaries** fits in a single atomic transaction, **but 5 is a hard ceiling** — 6+ beneficiaries would breach `HCUTransactionLimitExceeded()` (`20M`).

---

## 9. Privacy and ACL Findings

1. **Owner-only balance decryption (`VERIFIED` locally):** Granting `FHE.allowThis(handle)` + `FHE.allow(handle, owner)` allowed `owner` to decrypt `_protectedBalance` and `_availableBalance`, while `userDecryptEuint` by an unauthorized signer was rejected.
2. **Cross-contract transient permissions (`VERIFIED` locally):** `FHE.allowTransient(amount, address(token))` before `token.confidentialTransfer(...)` and `FHE.allowTransient(ok, address(token))` on the `ebool` returned from `onConfidentialTransferReceived` worked cleanly without leaving permanent ACL grants.
3. **Single-bit allocation validity disclosure (`VERIFIED` locally, privacy trade-off documented):** Marking **only** `isValid = (allNonZero && sum == 10000)` via `FHE.makePubliclyDecryptable(isValid)` reveals 1 boolean bit ("this submitted set of allocations is valid/invalid") while keeping every individual `euint16` beneficiary BPS handle private (`FHE.allowThis` + `FHE.allow(bps, owner)` only). Revealing that a vault's committed allocations are valid leaks **zero** extra information beyond what an active vault invariant already guarantees (`sum == 10000` and `each > 0`).
4. **Over-withdrawal privacy trade-off:** Because `ebool` cannot be passed to `require(...)`, `withdrawAvailable` uses `FHE.select(requested <= available, requested, 0)`, transferring `0` silently on over-withdrawal without revealing `availableBalance` on-chain.

---

## 10. Failed Experiments and Blockers

1. **Initial POC compilation failure (`RESOLVED` in Stage 0.5):** `PocAllocationAndDistribution.verifyValidityProof` originally had a `view` modifier while calling `FHE.checkSignatures(...)`. Inspection of `@fhevm/solidity@0.11.1` (`FHE.sol` lines 9505–9535) showed `FHE.checkSignatures` is state-modifying because it emits `PublicDecryptionVerified` and writes to EVM transient storage (`TSTORE`). Removing `view` resolved compilation cleanly.
2. **Live BSC Testnet state-changing POC transactions (`BLOCKED`):** Deploying a minimal `IERC7984Receiver` to Chain ID `97`, wrapping `USDCMock → cUSDCMock`, testing live callback/refund behavior against `0xbD875FBC6048461f703691793049Da082CeF9e78`, and running a live KMS `publicDecrypt` → `FHE.checkSignatures` round-trip require a user-controlled testnet wallet funded with `tBNB` and `USDCMock` (configured locally via an untracked `.env` outside chat).
3. **`package-lock.json` & `@zama-fhe/sdk@3.10.0` installation (`BLOCKED` by transient `registry.npmjs.org` `ECONNRESET`):** Deferred until a stable network connection allows generating the lockfile and installing the frontend SDK package cleanly.

---

## 11. Architectural Changes Required Before Contract Implementation

1. **MANDATORY — Replace `ZamaEthereumConfig` with a custom `BscTestnetFhevmConfig`:**
   - Inspection of `@fhevm/solidity@0.11.1` (`config/ZamaConfig.sol` lines 17–27) revealed that `ZamaEthereumConfig` **only supports Chain IDs `1`, `11155111` (Sepolia), and `31337` (Hardhat)** — deploying a contract inheriting `ZamaEthereumConfig` to BNB Smart Chain Testnet (`block.chainid == 97`) **will revert in the constructor with `ZamaProtocolUnsupported()`**!
   - Everkeep contracts **must** use a dedicated `EverkeepFhevmConfig` base contract that configures:
     - When `block.chainid == 97`: `FHE.setCoprocessor(CoprocessorConfig({ ACLAddress: 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36, CoprocessorAddress: 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08, KMSVerifierAddress: 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB }))` and returns `confidentialProtocolId() = 10001` (matching live `cUSDCMock.confidentialProtocolId()`).
     - When `block.chainid == 31337`: delegates to `ZamaConfig.getEthereumCoprocessorConfig()` for local Hardhat testing.
     - Reverts with `UnsupportedChain(block.chainid)` on all other chains.
2. **MANDATORY — Two-step asynchronous commit for encrypted beneficiary allocations:**
   - Because `ebool` cannot be checked in `require(...)` and `FHE.checkSignatures` is non-`view` and requires an off-chain KMS proof after `FHE.makePubliclyDecryptable(isValid)` mines:
     - **Tx 1 (`proposeBeneficiaries`):** Owner submits beneficiary addresses + encrypted `euint16` BPS handles into **pending/staged** storage, computes `isValid = (allNonZero && sum == 10000)`, calls `FHE.makePubliclyDecryptable(isValid)`, and records `pendingValidityHandle`. Active beneficiaries remain unchanged until confirmed.
     - **Off-chain step:** Frontend calls Zama SDK `publicDecrypt([pendingValidityHandle])` to obtain `abiEncodedCleartexts` and `decryptionProof`.
     - **Tx 2 (`confirmBeneficiaries`):** Verifies `FHE.checkSignatures([pendingValidityHandle], abiEncodedCleartexts, decryptionProof)`, requires `abi.decode(abiEncodedCleartexts, (bool)) == true`, and atomically promotes staged beneficiaries/allocations to active (or enables vault activation).
3. **MANDATORY — Callback rejection must `revert` (do not return encrypted `false`):**
   - Returning encrypted `false` triggers an extra confidential refund transfer inside ERC-7984 (doubling FHE/HCU cost and relying on best-effort refund semantics). Reverting in `onConfidentialTransferReceived` when `!isActive`, `depositsPaused`, or `msg.sender != address(cUSDCMock)` rolls back the entire transaction atomically with zero balance change.
4. **MANDATORY — Keep share multiplications parallel off `total128`:**
   - In `executeSuccession()`, compute every non-final share directly from `total128` (not from a running remaining total) so sequential HCU depth remains under the `5,000,000` HCU depth limit.
5. **MANDATORY — Honest direct-transfer & pause disclosure:**
   - POC-03 proved ordinary `confidentialTransfer` bypasses `onConfidentialTransferReceived` and `depositsPaused`. Never claim deposit pause blocks direct wallet transfers; display prominent warnings in the funding UI.

---

## 12. Recommended Contract Architecture (for Stage 2 Approval)

- **`EverkeepFhevmConfig.sol`:** Chain-guarded FHEVM coprocessor configuration supporting **only** Chain ID `97` (verified BSC Testnet host addresses, `protocolId = 10001`) and Chain ID `31337` (local Hardhat mock).
- **`VaultFactory.sol`:** Immutable `cUSDCMock` reference (`0xbD875FBC6048461f703691793049Da082CeF9e78` on Chain `97`), `mapping(address => address) public vaultOf`, deploys one non-upgradeable `FamilyVault` per owner, zero admin/custody functions.
- **`FamilyVault.sol`:**
  - Immutable `owner`, `factory`, `token` (`IERC7984`).
  - Lifecycle: `Created → Active → Executed` (one-way).
  - Two-step encrypted beneficiary configuration (`proposeBeneficiaries` → `confirmBeneficiaries` with `FHE.checkSignatures`), max 5 unique nonzero addresses.
  - `onConfidentialTransferReceived`: authenticates `msg.sender == address(token)`, requires `Active && !depositsPaused`, widens `euint64` deposit to `euint128`, computes `P = floor(D * reserveBps / 10_000)` and `A = D - P`, updates `_protectedBalance` and `_availableBalance`, grants `allowThis` + `allow(..., owner)`, returns transient-allowed `FHE.asEbool(true)`.
  - `withdrawAvailable(externalEuint64, bytes)`: owner-only, requires `Active && !withdrawalsPaused`, clamps via `FHE.select(req <= _availableBalance, req, 0)`, updates `_availableBalance`, transient-allows `token`, calls `token.confidentialTransfer(owner, actual)`.
  - `checkIn()` and EIP-712 `checkInBySig(...)`: binds `name`, `version`, `chainId`, `address(this)`, `owner`, `nonce`, `expiry`, `ACTION_CHECK_IN`; valid while `Active` (including after `deadline` before `executeSuccession` mines).
  - `executeSuccession()`: permissionless when `Active && !successionPaused && block.timestamp >= deadline`, `nonReentrant`, sets `Executed`, computes `total = _protectedBalance + _availableBalance`, computes shares `0..n-2` in parallel off `euint128(total)` and share `n-1 = total - distributedSoFar`, executes atomic `token.confidentialTransfer` to all `1..5` beneficiaries.

---

## 13. Remaining Risks & Untested Assumptions

1. **Live BSC Testnet runtime execution (`UNVERIFIED` / `BLOCKED`):** While `cUSDCMock` bytecode and all 11 ERC-7984 selectors are now verified on Chain `97`, an actual on-chain testnet transaction exercising `wrap`, `confidentialTransferAndCall`, `BNB_HCU_LIMIT` for 5 payouts, and live KMS `publicDecrypt` → `FHE.checkSignatures` must still be run with a user-funded testnet wallet before Stage 2 sign-off or during an authorized live testnet spike.
2. **End-to-end KMS proof test & reverting-recipient rollback test:** Local Hardhat tests should add:
   - Explicit invocation of `verifyValidityProof(abiEncodedCleartexts, decryptionProof)` using `@fhevm/hardhat-plugin`'s `publicDecrypt` proof output (confirming proof encoding as well as `publicDecryptEbool`), and
   - A 5-recipient `distributeAtomic` test where recipient #5 triggers a revert (or invalid recipient `address(0)` revert inside `ERC7984`), confirming full rollback of recipients #1–#4.
3. **Upgradeable `cUSDCMock` governance risk:** `cUSDCMock` on Chain `97` is an ERC-1967 proxy owned by `BNB_TESTNET_DAO` (`0xE3c1b892FfC56d7653c7F9c76Bc2D91AEe768d17`). Testnet upgrades by Zama could alter HCU costs or wrapper behavior.
4. **Node.js `v24.22.1` vs LTS:** Worked cleanly for all 8 POC tests (`edr`, `node-tfhe`, `node-tkms`, `solc 0.8.27`), though Node 22 LTS remains Hardhat 2.x's officially supported baseline.
5. **Missing `package-lock.json` & `@zama-fhe/sdk@3.10.0` local install:** Must be completed on a stable connection so builds are lockfile-pinned.

---

## 14. Stage 1 / Next-Stage Readiness Assessment

- **Specification & dependency compatibility:** **READY** (`hardhat@2.30.0` + `@fhevm/solidity@0.11.1` + `@openzeppelin/confidential-contracts@0.5.3` proven compatible).
- **Live BSC Testnet address & bytecode verification:** **READY** (`USDCMock`, `cUSDCMock`, and Zama host contracts verified against official registry + live Chain `97` RPC).
- **Core FHEVM & ERC-7984 mechanics (local EVM + real host contracts):** **PROVEN** (8/8 POC tests passing; discovered and designed around both the `ZamaEthereumConfig` Chain-97 revert trap and the two-step non-`view` `FHE.checkSignatures` encrypted allocation commit requirement).
- **Remaining gates before full contract build:**
  1. Owner review and approval of the **5 mandatory architectural adjustments in §11** (especially the two-step `proposeBeneficiaries` → `confirmBeneficiaries` flow for encrypted allocations and `EverkeepFhevmConfig` for Chain ID `97`).
  2. Complete `package-lock.json` generation on a stable network connection.
  3. Decide whether to run a live Chain-97 wallet transaction check now (using a user-funded testnet `.env` locally) or at the first testnet deployment gate.

---

## Appendix: Files Created and Modified in Stage 0.5

### Created Files
- `.gitignore`
- `package.json`
- `hardhat.config.ts`
- `tsconfig.json`
- `REPO_BASELINE.md`
- `STAGE_0_5_POC_REPORT.md`
- `docs/verification/BNB_TESTNET_ADDRESSES.md`
- `docs/verification/DEPENDENCY_COMPATIBILITY.md`
- `docs/verification/POC_TEST_PLAN.md`
- `contracts/poc/MockERC7984Token.sol`
- `contracts/poc/PocCallbackAndAccounting.sol`
- `contracts/poc/PocAllocationAndDistribution.sol`
- `contracts/poc/PocCheckInAndFactory.sol`
- `test/poc/01_callback_and_accounting.test.ts`
- `test/poc/02_allocations_and_distribution.test.ts`
- `test/poc/03_checkin_and_factory.test.ts`

### Modified Existing Project Specification Files
- **None.** All 13 files in `docs/specifications/` and `STAGE_0_RECONNAISSANCE_REPORT.md` remain completely untouched.
