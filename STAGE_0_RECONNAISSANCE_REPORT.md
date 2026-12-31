# Everkeep — Stage 0 Technical Reconnaissance Report

**Date:** 2026-12-22  
**Scope:** Stage 0 — Read-only reconnaissance, environment audit, compatibility research, risk analysis, and Stage 1 POC planning.  
**Status:** Reconnaissance complete. **NOT authorized to proceed to Stage 1.** No code was written, no dependencies were installed, and no existing files were modified.

### Evidence Classification Legend
- **VERIFIED**: Supported by direct local inspection or command output in this session.
- **DOCUMENTED**: Supported by official documentation/repositories, not independently runtime-tested.
- **UNVERIFIED**: Requires live RPC, bytecode inspection, or an isolated POC experiment.
- **BLOCKED**: Cannot proceed without resolving an environment, tooling, or decision gate.

---

## 1. Executive Summary

Everkeep is a greenfield, testnet-only confidential family financial-protection vault targeting **BNB Smart Chain Testnet (Chain ID 97)** using **Zama FHEVM** and **ERC-7984** (`cUSDCMock` wrapping `USDCMock`).

- **Workspace status (VERIFIED):** Only `docs/specifications/` (13 specification files) exists. There is no source code, `package.json`, `.env`, contract directory, or initialized `.git` repository.
- **Tooling readiness (VERIFIED / BLOCKED):** Node.js `v24.22.1`, npm `11.19.1`, pnpm `10.8.1`, and Git `2.56.0.windows.2` are installed. **Foundry (`forge`, `cast`, `anvil`) and `solc` are missing**, and `python` is unavailable/inaccessible via the Windows Store alias.
- **Stack viability (DOCUMENTED):** Zama's current unified stack (`@zama-fhe/sdk`, `@zama-fhe/react-sdk`, `@fhevm/solidity`, `@fhevm/hardhat-plugin`, `forge-fhevm`) supports BSC Testnet (`bscTestnet`, Chain ID 97), and OpenZeppelin's ERC-7984 supports `confidentialTransferAndCall` and `IERC7984Receiver`. The deprecated `@zama-fhe/relayer-sdk` must not be used.
- **Core unknowns (UNVERIFIED):** Candidate BSC Testnet token addresses were surfaced only via secondary sources and could not be checked against live RPC or the raw `protocol-registry` file from this session. Runtime behavior of `cUSDCMock` callbacks/refunds, `euint128` division/overflow handling, HCU limits for 5-recipient atomic payouts, and encrypted allocation validation all require isolated Stage 1 POCs.
- **Readiness verdict:** **Not ready for full implementation (Stage 2).** Ready for **Stage 1 POC preparation** once the tooling gaps (Git init, Foundry and/or Hardhat decision) and live address/bytecode verification are completed.

---

## 2. Repository and Environment Assessment

### 2.1 Workspace Contents (VERIFIED)
- **Path:** `C:\Users\maxin\Downloads\Everkeep`
- **Existing code:** None (empty except for `docs/specifications/`).
- **Git repository:** Not initialized (`git status` returned `fatal: not a git repository`).
- **Package manifests / lockfiles / env files:** None present (`package.json`, `pnpm-lock.yaml`, `foundry.toml`, `hardhat.config.*`, `.env*` absent).
- **Specification files present (13):**
  `AGENT_BUILD_HANDOFF.md`, `CHECKIN_AND_SUCCESSION_SPEC.md`, `DATA_MODEL.md`, `DECISION_REGISTER.json`, `PRIVACY_MODEL.md`, `PRODUCT_ARCHITECTURE.md`, `PRODUCT_REQUIREMENTS.md`, `README.md`, `SECURITY_REQUIREMENTS.md`, `SMART_CONTRACT_SPEC.md`, `TECHNICAL_PROOF_OF_CONCEPT_REPORT.md`, `TOKEN_AND_FUNDING_SPEC.md`, `USER_JOURNEYS.md`.

### 2.2 Local Runtime & Tools (VERIFIED)

| Tool | Status | Observed Version / Detail |
|---|---|---|
| Node.js | Installed | `v24.22.1` |
| npm | Installed | `11.19.1` |
| pnpm | Installed | `10.8.1` |
| yarn | Missing | Not found on `PATH` |
| bun | Missing | Not found on `PATH` |
| Git | Installed | `git version 2.56.0.windows.2` |
| Foundry (`forge`, `cast`, `anvil`) | **Missing** | Not found on `PATH` |
| `solc` | **Missing** | Not found on `PATH` |
| Python | Unavailable | `python.exe` inaccessible (`ResourceUnavailable`) |

*Suitability note:* Node.js `v24.22.1` + `pnpm 10.8.1` are suitable for TypeScript/React/Hardhat tooling. However, local smart contract compilation and testing are currently **BLOCKED** until Foundry is installed (or Hardhat is selected and installed in Stage 1).

### 2.3 Documentation Conflicts & Gaps Identified (VERIFIED)
1. **Stage 0 deliverable filenames:** `AGENT_BUILD_HANDOFF.md` (§3) expects `REPO_BASELINE.md` and `BNB_TESTNET_ADDRESSES.md` (and `TOKEN_AND_FUNDING_SPEC.md` §2 references `docs/verification/BNB_TESTNET_ADDRESSES.md`). The Stage 0 assignment prompt restricts output to a single new file: `STAGE_0_RECONNAISSANCE_REPORT.md`. **Resolution needed:** Confirm whether those separate files should be created at the start of Stage 1 or if this single report supersedes them.
2. **Smart contract toolchain:** `PRODUCT_ARCHITECTURE.md` (§4) and `SMART_CONTRACT_SPEC.md` (§12) assume **Foundry** (`/contracts`), while `forge`/`cast`/`anvil` are not installed locally. Meanwhile, Zama's `forge-fhevm` only supports local in-memory mock testing, not live testnet execution (which requires Hardhat or cast/scripts).
3. **Git baseline expectation:** `AGENT_BUILD_HANDOFF.md` requires recording git status/commit hashes, which cannot be satisfied until `git init` is authorized.

---

## 3. Recommended Technology Stack

Keep the stack minimal, affordable, and aligned with the approved architecture:

| Layer | Recommendation | Rationale |
|---|---|---|
| Package Manager | **pnpm** (`10.8.1` already installed) | Single lockfile, clean workspace/monorepo support, fast installs. |
| Smart Contracts | **Solidity** + `@fhevm/solidity` + `@openzeppelin/confidential-contracts` | Official Zama FHEVM and ERC-7984 libraries. Pin exact versions after Stage 1 compatibility check. |
| Contract Tooling | **Hybrid: Hardhat (`@fhevm/hardhat-plugin`)** primary for deployment & live BSC Testnet POCs; optional **Foundry (`forge-fhevm`)** for fast local fuzz/invariant tests | `forge-fhevm` excels at local unit/fuzz/invariant testing against mock host contracts, but cannot execute FHE tests directly on live testnets. Hardhat integrates cleanly with TypeScript and `@zama-fhe/sdk`. |
| Frontend | **React + TypeScript + Vite** (or Next.js if SSR/API routes desired) + **TanStack Query** + **Tailwind CSS** | Minimal, mobile-first, compatible with `@zama-fhe/react-sdk` (which requires `@tanstack/react-query`). Vite avoids Next.js complexity if API/worker live separately. |
| Chain Client | **viem** (single primary library; avoid dual `viem` + `ethers` stacks) | Lightweight, strongly typed, well supported alongside `@zama-fhe/sdk` and wallet guards. |
| Backend & DB | **Node.js + TypeScript** API service + **PostgreSQL** (free tier such as Neon/Supabase) | Stores encrypted emails, verification token hashes, event index cursors, notification jobs, and relayer nonce records. No plaintext balances/allocations. |
| Email | **Resend** | Approved in project requirements; generous free tier for testnet MVP; amount-free notifications only. |
| Relayer & Keeper | Lightweight Node.js/TypeScript worker process using separate, dedicated wallets | Relayer submits only owner-signed EIP-712 `checkInBySig`; keeper calls permissionless `executeSuccession` after deadline. |

---

## 4. Verified SDK and Dependency Recommendations

| Package | Status | Notes |
|---|---|---|
| `@zama-fhe/sdk` | **DOCUMENTED** | Current core TypeScript SDK. Exports chain configs including `bscTestnet` via `@zama-fhe/sdk/chains` (Chain ID `97`). Exact latest version to be verified via `npm view` before Stage 1 install. |
| `@zama-fhe/react-sdk` | **DOCUMENTED** | Current React bindings pairing with `@zama-fhe/sdk`. Requires `@tanstack/react-query`. Exact version **UNVERIFIED**. |
| `@zama-fhe/relayer-sdk` | **DEPRECATED** | Officially deprecated (v0.4.x). Do **not** install or reference in new code. |
| `@fhevm/solidity` | **DOCUMENTED** | Official Solidity library for FHE types (`ebool`, `euint8`–`euint256`, `eaddress`), `FHE.*` ops, and ACL helpers. Search indicates `0.13.x+`; verify exact compatibility with BSC Testnet host contracts before pinning. |
| `@fhevm/hardhat-plugin` | **DOCUMENTED** | Official Hardhat plugin exposing `hre.fhevm` for encrypted inputs, proofs, and testing. Exact version **UNVERIFIED**. |
| `forge-fhevm` | **DOCUMENTED** | Official Foundry testing library deploying mock host contracts (`FHEVMExecutor`, `ACL`, `InputVerifier`, `KMSVerifier`) locally. Local-only (not live testnet). |
| `@openzeppelin/confidential-contracts` | **DOCUMENTED** | Official ERC-7984, `IERC7984Receiver`, and `ERC7984ERC20Wrapper` implementation. Exact version **UNVERIFIED**. |

---

## 5. BNB Smart Chain Testnet Configuration Findings

| Parameter | Value | Status |
|---|---|---|
| Network Name | BNB Smart Chain Testnet | **DOCUMENTED** |
| Chain ID | `97` (`0x61`) | **DOCUMENTED** |
| Native Gas Token | `tBNB` | **DOCUMENTED** |
| Block Explorer | `https://testnet.bscscan.com` | **DOCUMENTED** |
| Official RPC Endpoints | `https://bsc-testnet-dataseed.bnbchain.org`<br>`https://bsc-testnet.bnbchain.org`<br>`https://bsc-prebsc-dataseed.bnbchain.org` | **DOCUMENTED** |
| Zama SDK Chain Import | `import { bscTestnet } from "@zama-fhe/sdk/chains";` | **DOCUMENTED** |
| Zama Protocol Registry URL | `https://raw.githubusercontent.com/zama-ai/protocol-registry/main/testnet.json` | **DOCUMENTED** |

*Note:* Direct RPC connectivity and live fetching of `testnet.json` were not performed in this sandboxed session. Both must be executed and recorded in Stage 1 (POC-01).

---

## 6. USDCMock and cUSDCMock Verification Findings

The following addresses surfaced across multiple public BNB Testnet / Zama Protocol references:

| Contract | Candidate Address | Status | Source Quality |
|---|---|---|---|
| `USDCMock` (ERC-20/BEP-20, 6 decimals reported) | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | **UNVERIFIED** | Secondary sources (BscScan snippet, HackQuest projects) |
| `cUSDCMock` (ERC-7984 wrapper) | `0xbD875FBC6048461f703691793049Da082CeF9e78` | **UNVERIFIED** | Secondary sources (HackQuest projects, video) |
| Confidential Token Registry | `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` | **UNVERIFIED** | Secondary source |

**Why these are NOT yet VERIFIED:**
- They have **not** been confirmed directly from `zama-ai/protocol-registry/main/testnet.json`.
- No live `eth_getCode`, bytecode hash, `decimals()`, `underlying()`, or `supportsInterface()` call has been run against Chain ID 97.
- Per `TOKEN_AND_FUNDING_SPEC.md`, **do not hardcode** these addresses until POC-01 verifies them against the official registry and live BSC Testnet RPC.

---

## 7. ERC-7984 Callback Compatibility Findings

- **Standard interface (DOCUMENTED):** `IERC7984Receiver` requires:
  ```solidity
  function onConfidentialTransferReceived(
      address operator,
      address from,
      euint64 amount,
      bytes calldata data
  ) external returns (ebool);
  ```
- **Callback & refund semantics (DOCUMENTED):**
  - Calling `confidentialTransferAndCall` updates balances and then invokes `onConfidentialTransferReceived`.
  - If the receiver **reverts**, the entire transaction reverts atomically.
  - If the receiver returns an encrypted `false`, OpenZeppelin's ERC-7984 attempts a **best-effort refund** back to the sender.
  - **Caveat:** If a receiver transfers or depletes its balance during the callback before returning `false`, the refund may fail or send zero. Contracts must **never** manually refund and also return `false` (risk of double refund).
- **Decimals (DOCUMENTED):** ERC-7984 recommends 6 decimals; `ERC7984ERC20Wrapper` scales from the underlying ERC-20 if decimals differ. Exact `cUSDCMock` decimals and `underlying()` mapping remain **UNVERIFIED**.
- **Direct transfer bypass (DOCUMENTED / UNVERIFIED on live token):** Ordinary `confidentialTransfer` does **not** invoke `onConfidentialTransferReceived`, meaning vault-level deposit pause cannot block direct sends unless the deployed token itself restricts recipients.
- **Viability assessment:** Architecturally viable per OpenZeppelin docs, **provided** the actual deployed `cUSDCMock` implements standard `confidentialTransferAndCall` and ACL propagation cleanly (POC-03 to POC-07).

---

## 8. FHEVM Technical Compatibility Findings

- **Encrypted types (DOCUMENTED):** `ebool`, `euint8`–`euint256` (including `euint64`, `euint128`), `eaddress`, represented as `bytes32` handles.
- **Arithmetic & division constraint (DOCUMENTED):**
  - `FHE.add`, `FHE.sub`, `FHE.mul` accept encrypted operands.
  - **`FHE.div` and `FHE.rem` ONLY accept plaintext divisors.** This works for `floor(D * R / 10_000)` and `floor(total * allocBps / 10_000)` because `10_000` is plaintext.
  - **Overflow risk:** Multiplying `euint64` deposit `D` by `R` (up to `9000`) or `allocBps` (up to `10000`) overflows `euint64` for large values. Intermediate `euint128` casting is required; `euint128` division support and HCU cost on BSC Testnet are **UNVERIFIED**.
- **Control flow (DOCUMENTED):** Encrypted `ebool` cannot be used in Solidity `if` / `require`. Conditional logic must use `FHE.select(cond, a, b)`.
- **ACL permissions (DOCUMENTED):** Every newly computed ciphertext handle needs explicit permissions:
  - `FHE.allowThis(handle)` for persistent contract reuse.
  - `FHE.allow(handle, addr)` for persistent user/token decryption or access.
  - `FHE.allowTransient(handle, addr)` for single-transaction cross-contract calls (e.g., passing encrypted amounts to `cUSDCMock`).
- **Async public decryption (DOCUMENTED):** `FHE.makePubliclyDecryptable(handle)` + offchain SDK `publicDecrypt()` + onchain `FHE.checkSignatures(handlesList, abiEncodedCleartexts, decryptionProof)` can verify an encrypted boolean result onchain via KMS signatures (candidate path for encrypted allocation validation).
- **HCU limits (DOCUMENTED):** `HCULimit` enforces both a **per-transaction global HCU limit** and a **sequential depth limit**. Exceeding either reverts the transaction. Exact current limits on BSC Testnet are **UNVERIFIED**.

---

## 9. Critical Risks and Unresolved Questions

| # | Question | Documented | Uncertain | How to Test / Success Evidence | Fallback if Proposed Approach Fails |
|---|---|---|---|---|---|
| 1 | Can deployed `cUSDCMock` execute `confidentialTransferAndCall`? | Standard OZ ERC-7984 supports it. | Exact deployed bytecode/overloads on Chain ID 97. | POC-03: Call `confidentialTransferAndCall` to minimal `IERC7984Receiver`; verify callback trace with expected `operator`, `from`, `amount`, `data`. | Alternative: Two-step `confidentialTransferFrom` deposit function pulled by the vault. |
| 2 | Does a rejected callback revert or refund safely? | `revert` rolls back atomically; encrypted `false` triggers best-effort refund. | Deployed `cUSDCMock` exact refund & double-refund behavior. | POC-04/05: Test both `revert` and `return FHE.asEbool(false)` on Chain ID 97; compare sender/vault handles pre/post. | Prefer explicit `revert` for paused/invalid deposits instead of returning `false`. |
| 3 | Can the vault reliably account for confidential deposits? | Callback passes `euint64 amount`. | Whether callback ACL allows vault to compute on `amount` directly; direct transfers bypass callback. | POC-06/07: Verify `FHE.allowThis` / `FHE.mul` / `FHE.div` on callback `amount` and test direct transfer bypass. | Pull-based `deposit(encryptedAmount, inputProof)` calling `confidentialTransferFrom`, explicitly blocking unapproved callback paths. |
| 4 | Can encrypted reserve accounting & withdrawal limits be implemented safely? | `FHE.select`, `FHE.le`, `FHE.div` (plaintext divisor) exist. | `euint128` overflow avoidance, rounding conservation, HCU cost, silent-zero vs revert on over-withdrawal. | POC-08/09: Unit/fuzz vectors including max values and `requested > available`; verify `protectedBalance` never changes. | Cap max single deposit or use plaintext scaling; clamp over-withdrawal to `0` via `FHE.select`. |
| 5 | Can encrypted beneficiary allocations be validated (nonzero, sum=10,000)? | `ebool` cannot be used in `require`; `makePubliclyDecryptable` + `checkSignatures` exists. | Whether two-step async validation (or ZK proof) is viable UX/gas on BSC Testnet. | POC-10: Compute `allNonZero && sum == 10000` in ciphertext; decrypt only the single validity `ebool` via KMS proof, keeping individual BPS encrypted. | **STOP and escalate to owner.** Do not silently downgrade to plaintext allocations. Present: (a) async single-bit KMS validation, (b) client ZK proof, (c) explicit owner approval for plaintext BPS. |
| 6 | Can up to 5 confidential payouts execute atomically? | Standard EVM reverts whole tx on revert. | BSC Testnet HCU global/depth limits for 5 encrypted calc + 5 `confidentialTransfer` calls. | POC-11/12/13: Execute 5-recipient payout (last recipient = remainder) and 1 deliberately reverting recipient; record HCU/gas and zero partial payouts. | If HCU limit is hit: compute payout shares in a preparation step (separate tx) or propose chunked/claim-based succession (requires owner approval). |
| 7 | Can FHE permissions avoid exposing confidential balances? | `allowThis`, `allow`, `allowTransient` control handle access. | Exact ACL propagation into/out of `cUSDCMock`; accidental handle exposure via events. | POC-17: Attempt `userDecrypt` as owner, beneficiary, relayer, and random wallet; confirm only authorized parties decrypt. | Tighten ACL calls to `allowTransient` for token transfers and revoke/avoid exposing handles in events. |
| 8 | Can EIP-712 check-ins be gas-sponsored safely? | Standard EIP-712 with chain ID, verifying vault, nonce, expiry. | Gas cost / tBNB funding of relayer wallet; race with succession tx. | POC-14/15/16: Valid relay, replay, wrong-chain, wrong-vault, expired sig, stale nonce, and direct `checkIn()` fallback tests. | Direct owner-wallet `checkIn()` fallback is already approved and remains permanently available. |
| 9 | What are the practical FHE and gas limits? | `HCULimit` enforces global & sequential depth caps. | Exact numeric limits and gas price/cost on BSC Testnet. | Measure gas + HCU for deposit split, withdrawal, allocation validation, and 5-recipient payout on live Chain ID 97. | Optimize sequential depth (compute shares in parallel off `total` before subtracting) or split heavy steps. |
| 10 | Can the factory enforce one vault per owner? | Standard `mapping(address => address) vaultOf` check. | Edge case: owner creates vault via contract wallet / re-deployment. | POC-18: Unit test second `createVault()` call reverts and mapping remains immutable. | None needed; standard EVM invariant is sufficient. |

---

## 10. Proposed Proof-of-Concept Experiments (Stage 1 Order)

Execute in strict dependency order in an isolated harness:

1. **POC-01 (Blocker):** Fetch `zama-ai/protocol-registry/main/testnet.json`, verify `USDCMock` & `cUSDCMock` addresses, bytecode hashes, `decimals()`, `underlying()`, and `supportsInterface()` on Chain ID 97. Save `docs/verification/BNB_TESTNET_ADDRESSES.md`.
2. **POC-02:** Confirm `USDCMock` acquisition path and `USDCMock → cUSDCMock` wrapping using `@zama-fhe/sdk`.
3. **POC-03 & POC-04:** Deploy minimal `IERC7984Receiver` on BSC Testnet; verify `confidentialTransferAndCall` callback arguments, `revert` rollback, and `return false` refund behavior.
4. **POC-05 & POC-06:** Verify paused callback rejection and direct `confidentialTransfer` bypass behavior.
5. **POC-07 & POC-08:** Verify callback `amount` ACL usability and `euint128`-widened reserve split `floor(D * R / 10_000)` + conservation.
6. **POC-09:** Verify encrypted `requested <= availableBalance` withdrawal cap and zero leakage.
7. **POC-10 (Privacy Gate):** Prototype single-boolean async KMS validation (`FHE.makePubliclyDecryptable` + `FHE.checkSignatures`) for encrypted allocations (`nonzero` and `sum == 10_000`).
8. **POC-11, POC-12, POC-13 (Succession Gate):** Test 5-recipient atomic confidential payout with final-recipient remainder, deliberately failing recipient rollback, and gas/HCU measurement.
9. **POC-17:** Verify ACL isolation across owner, beneficiary, relayer, and unauthorized accounts.
10. **POC-14, POC-15, POC-16, POC-18:** Validate EIP-712 replay/domain/expiry, direct check-in fallback, deadline/pause boundaries, and factory uniqueness (can run locally via Hardhat / `forge-fhevm`).

---

## 11. Recommended Implementation Sequence

Follow `AGENT_BUILD_HANDOFF.md` strictly with owner sign-off between stages:
1. **Stage 0 (Current):** Reconnaissance report approved by owner.
2. **Stage 1:** Initialize Git, install chosen toolchain (Hardhat + optional Foundry), verify live BSC Testnet registry/addresses, execute POC-01 through POC-18 in isolated harness, resolve allocation/funding/payout architecture gates.
3. **Stage 2:** Implement `VaultFactory` and `FamilyVault` with full unit, fuzz, invariant, and adversarial test suites.
4. **Stage 3:** Backend foundation (encrypted contact DB, verification tokens, Resend notifications, reorg-aware indexer, EIP-712 check-in relayer, permissionless keeper).
5. **Stage 4:** Design system and mobile-first UX prototype approval.
6. **Stage 5:** Frontend implementation and `@zama-fhe/react-sdk` / `viem` integration.
7. **Stage 6:** End-to-end security review, gas/FHE measurement, release blocker clearance.
8. **Stage 7:** Demo script and real testnet flow capture.

---

## 12. Explicit Blockers Before Stage 1

1. **Missing contract toolchain:** Neither Foundry (`forge`, `cast`, `anvil`) nor `solc` is installed locally. Decide whether to install Foundry alongside Hardhat.
2. **No Git repository:** Authorize `git init` before installing packages or creating Stage 1 files.
3. **Unverified live addresses & registry:** Must verify `USDCMock`, `cUSDCMock`, and Confidential Token Registry directly against `zama-ai/protocol-registry/main/testnet.json` and live BSC Testnet RPC (Chain ID 97).
4. **Unverified package versions:** Exact current semver pins for `@zama-fhe/sdk`, `@zama-fhe/react-sdk`, `@fhevm/solidity`, `@fhevm/hardhat-plugin`, and `@openzeppelin/confidential-contracts` must be fetched from npm before installing.
5. **Stage 0 doc-name confirmation:** Confirm whether `REPO_BASELINE.md` and `docs/verification/BNB_TESTNET_ADDRESSES.md` should be generated in Stage 1 or consolidated into this report.
6. **Owner authorization required:** Stage 1 requires explicit permission to install dependencies and run testnet POC transactions (which require `tBNB` and a dedicated testnet deployer wallet).

---

## 13. Official Source Links

- Zama SDK Repository: https://github.com/zama-ai/sdk
- Zama Protocol SDK Docs: https://docs.zama.org/protocol/sdk
- Zama Legacy Relayer SDK (deprecated): https://github.com/zama-ai/relayer-sdk
- Zama Protocol Registry: https://github.com/zama-ai/protocol-registry
- Zama Protocol Registry (`testnet.json`): https://raw.githubusercontent.com/zama-ai/protocol-registry/main/testnet.json
- Zama Solidity Guides (`@fhevm/solidity`): https://docs.zama.org/protocol/solidity-guides
- Zama Hardhat Template: https://github.com/zama-ai/fhevm-hardhat-template
- Zama Foundry Template (`forge-fhevm`): https://github.com/zama-ai/fhevm-foundry-template
- OpenZeppelin Confidential Contracts (ERC-7984): https://docs.openzeppelin.com/confidential-contracts/token
- OpenZeppelin ERC-7984 API: https://docs.openzeppelin.com/confidential-contracts/api/token
- OpenZeppelin `IERC7984Receiver`: https://docs.openzeppelin.com/confidential-contracts/api/interfaces
- BNB Chain Official Docs (Testnet RPC/Explorer): https://docs.bnbchain.org/
- BscScan Testnet Explorer: https://testnet.bscscan.com

---

## 14. Final Readiness Assessment

| Gate | Status |
|---|---|
| Specifications reviewed & conflicts flagged | **PASS** |
| Local workspace & tool versions verified | **PASS** |
| Stack & dependency direction verified from official docs | **DOCUMENTED** |
| Local Solidity/Foundry toolchain ready | **BLOCKED** (not installed) |
| Live BSC Testnet token addresses & bytecode verified | **UNVERIFIED** (secondary sources only) |
| ERC-7984 callback/refund & FHEVM runtime gates tested | **UNVERIFIED** (Stage 1 POCs pending) |
| **Ready to begin Stage 2 (full build)?** | **NO** |
| **Ready to authorize Stage 1 (isolated POCs)?** | **YES, once Blockers 1–6 above are approved/resolved** |

*End of Stage 0 reconnaissance. Awaiting owner review and explicit authorization before starting Stage 1.*
