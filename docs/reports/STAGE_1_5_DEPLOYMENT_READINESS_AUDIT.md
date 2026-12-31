# Everkeep — Stage 1.5: BNB Testnet Deployment Readiness Audit

**Audit Date:** 2026-12-25  
**Repository:** `C:\Users\maxin\Downloads\Everkeep`  
**Target Network:** BNB Smart Chain Testnet (Chain ID `97`, currency `tBNB`, explorer `https://testnet.bscscan.com/`)  
**Audit Type:** Strictly read-only readiness audit. **No contracts deployed, no transactions initiated, no wallet connections or signatures, no files modified outside this report.**

---

## 1. Executive Summary & Deployment-Readiness Verdict

### **Verdict: `READY WITH CONDITIONS`**

The production smart contracts (`VaultFactory.sol`, `FamilyVault.sol`, `EverkeepFhevmConfig.sol`) compile cleanly with healthy EIP-170/EIP-3860 bytecode margins, pass **74/74** local Hardhat tests, have zero external library link dependencies, enforce Chain ID `97` on deployment, and block mainnet.

However, **deployment cannot succeed as-is** until **1 configuration blocker** (`hardhat.config.ts` does not pass `accounts` for `bscTestnet`) and **2 minor operational conditions** (pre-flight signer/balance guard + source verification plan) are resolved with explicit project-owner approval.

---

## 2. Repository & Configuration Findings

| Item | File Inspected | Finding | Status |
|---|---|---|---|
| Chain ID (`97`) | [hardhat.config.ts](file:///c:/Users/maxin/Downloads/Everkeep/hardhat.config.ts#L28-L31) | `bscTestnet.chainId = 97`, `url = "https://bsc-testnet-dataseed.bnbchain.org"`. No mainnet network configured. | **PASS** |
| **Signer `accounts` config** | [hardhat.config.ts](file:///c:/Users/maxin/Downloads/Everkeep/hardhat.config.ts#L28-L31) | **`bscTestnet.accounts` is missing, and no `.env` loader is invoked.** Running `deploy-bsc-testnet.ts --network bscTestnet` today yields `deployer === undefined` and throws at line 42. | **BLOCKER** |
| Compiler & EVM target | [hardhat.config.ts](file:///c:/Users/maxin/Downloads/Everkeep/hardhat.config.ts#L7-L16) | Solidity `0.8.27`, `evmVersion: "cancun"`, `viaIR: true`, optimizer enabled (`runs: 200`). Required for Zama `@fhevm/solidity@0.11.1` transient storage (`TSTORE`/`TLOAD`). | **PASS** *(confirm live on Chain 97)* |
| Deployment script guards | [deploy-bsc-testnet.ts](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-bsc-testnet.ts#L13-L39) | Strictly checks `chainId === 97n`, non-empty bytecode at `cUSDCMock`, `confidentialProtocolId() === 10001n`, `decimals() === 6`. Cannot target mainnet. | **PASS** |
| Deployment script logging | [deploy-bsc-testnet.ts](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-bsc-testnet.ts#L41-L51) | Does not check `deployer !== undefined` or deployer `tBNB` balance; does not log deployment `txHash` or `blockNumber`. | **MINOR CONDITION** |
| `.env` & secrets hygiene | [.env.example](file:///c:/Users/maxin/Downloads/Everkeep/.env.example), [.gitignore](file:///c:/Users/maxin/Downloads/Everkeep/.gitignore) | `.env` and `.env.*` are gitignored (`!.env.example`). No private keys hardcoded or logged. No `.env` file currently exists in repo. | **PASS** |
| FHEVM Chain `97` host config | [EverkeepFhevmConfig.sol](file:///c:/Users/maxin/Downloads/Everkeep/contracts/config/EverkeepFhevmConfig.sol#L18-L25) | Matches verified registry & Phase B live checks: ACL `0x9Adac8...ac36`, Executor `0x24f6bB...ce08`, KMS Verifier `0x1F7CAD...cdcB`, Protocol ID `10001`, `cUSDCMock` `0xbD875F...9e78`. | **PASS** |
| Factory safety | [VaultFactory.sol](file:///c:/Users/maxin/Downloads/Everkeep/contracts/VaultFactory.sol#L20-L33) | Checks non-zero token address, non-empty token bytecode, exact `BNB_TESTNET_CUSDC_MOCK` match on Chain `97`, and supported chain ID (`97` or `31337`). `msg.sender` is always immutable owner. | **PASS** |
| Vault safety | [FamilyVault.sol](file:///c:/Users/maxin/Downloads/Everkeep/contracts/FamilyVault.sol) | Non-upgradeable, zero admin/rescue/sweep functions, `ReentrancyGuard`, CEI ordering, explicit `Created -> Active -> Executed` lifecycle, Option A encrypted reconciliation with no misleading event. | **PASS** |
| Explorer verification | [package.json](file:///c:/Users/maxin/Downloads/Everkeep/package.json) | `@nomicfoundation/hardhat-verify` is **not** installed. Source verification requires either adding a plugin (with approval) or uploading standard-JSON input from `artifacts/build-info/` manually on BscScan Testnet. | **CONDITION** |

---

## 3. Contract Bytecode Sizes & Deployment Dependency Map

Measured directly from compiled artifacts (`artifacts/contracts/`):

| Contract | Initcode Bytes (EIP-3860 Cap: `49,152`) | Runtime Bytes (EIP-170 Cap: `24,576`) | Headroom | Library Links |
|---|---:|---:|---:|---|
| **`VaultFactory`** | `19,571` (`39.8%`) | `19,182` (`78.1%`) | `5,394` B | `none` |
| **`FamilyVault`** | `18,000` (`36.6%`) | `15,113` (`61.5%`) | `9,463` B | `none` |

### Deployment Dependency Map
```text
External Verified Dependencies (Chain ID 97 — Already Deployed)
├── cUSDCMock (ERC-1967 Proxy) : 0xbD875FBC6048461f703691793049Da082CeF9e78 (Impl: 0xc2200ccd...6795)
├── USDCMock (Underlying)      : 0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC
├── BNB_ACL_HOST               : 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36
├── BNB_FHEVM_EXECUTOR         : 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08
├── BNB_KMS_VERIFIER           : 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB
├── BNB_INPUT_VERIFIER         : 0xDd378841F0125656b97818d9d371e1027Df4c424
├── BNB_PROTOCOL_CONFIG        : 0xC320dd3d4e15D8E4c20dff42fE09Aa936A88b3ED
└── Decryption Verifier (GW)   : 0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478 (GW Chain 10901)

Step 1 (Deploy Once)
└── VaultFactory(0xbD875FBC6048461f703691793049Da082CeF9e78)  -->  <DEPLOYED_FACTORY_ADDRESS>

Step 2 (Per Owner — Creates Dedicated Non-Upgradeable Vault)
└── VaultFactory.createDefaultVault()  OR  VaultFactory.createVault(reserveBps, intervalDays, graceDays)
    └── Deploys FamilyVault(cUSDCMock, msg.sender, factory, reserveBps, intervalDays, graceDays)
        --> <DEPLOYED_FAMILY_VAULT_ADDRESS>
```

---

## 4. Contract Deployment Checklist

- [ ] Project owner approves adding `accounts` loading in `hardhat.config.ts` (using Node 24 native `--env-file=.env` — zero new packages needed).
- [ ] Project owner creates local untracked `.env` from `.env.example` with `BSC_TESTNET_PRIVATE_KEY` for a disposable testnet-only wallet.
- [ ] Optional: add `deployer` existence/balance check + `txHash`/`blockNumber` logging + `supportsInterface(0x4958f2a4)` check to `scripts/deploy-bsc-testnet.ts`.
- [ ] Confirm MetaMask / deployer wallet is on **Chain ID `97`** (never mainnet).
- [ ] Confirm `0.0995 tBNB` (or ≥ `0.05 tBNB`) balance prior to deployment.
- [ ] Deploy **`VaultFactory`** only (constructor arg: `0xbD875FBC6048461f703691793049Da082CeF9e78`).
- [ ] Record deployed `VaultFactory` address, deployment `txHash`, block number, and gas used.
- [ ] Verify `VaultFactory.token() == 0xbD875FBC6048461f703691793049Da082CeF9e78` and `VaultFactory.vaultCount() == 0`.
- [ ] Independently verify source code on `https://testnet.bscscan.com/` using standard-JSON input from `artifacts/build-info/` (or approved verification plugin).

---

## 5. Wallet & Funding Requirements

- **MetaMask Network:**
  - Network Name: `BNB Smart Chain Testnet`
  - RPC URL: `https://bsc-testnet-dataseed.bnbchain.org`
  - Chain ID: `97` (`0x61`)
  - Currency Symbol: `tBNB`
  - Explorer: `https://testnet.bscscan.com/`
- **Current Known Disposable Wallet State (from Phase B report, block `#150547972`):**
  - Address: `0x96079047dFA1378A8f36837f119fd23cD9173F48`
  - `tBNB`: **`0.099525572 tBNB`**
  - `cUSDCMock`: **`100.000000 cUSDCMock`** (already wrapped and decrypted)
  - `USDCMock`: `0`
- **Rough Gas & `tBNB` Estimate (at observed Phase B live gas price of `1 gwei`):**

| Step | Estimated Gas (Rough) | Est. Cost @ `1 gwei` | Basis |
|---|---:|---:|---|
| Deploy `VaultFactory` | `~4,200,000–4,800,000` | `~0.0045 tBNB` | Estimate from `19,571` B initcode + immutable/constructor FHE checks |
| `createDefaultVault()` (deploys `FamilyVault`) | `~4,000,000–4,600,000` | `~0.0043 tBNB` | Estimate from `18,000` B initcode + 2 × `FHE.asEuint64(0)` + ACL grants |
| `proposeBeneficiaries` + `confirmBeneficiaries` + `activate` | `~1,500,000–2,000,000` | `~0.0018 tBNB` | Scaled from local Hardhat POC gas (`~1.06M` propose) |
| `VAL-T01`–`VAL-T04` live calls | `~4,500,000–6,000,000` | `~0.0055 tBNB` | Callback (`~910k`), withdraw (`~520k`), reconcile (`~294k`), succession (`~1.69M`) + retries |
| **Total Estimated (with buffer)** | **`~15M–20M` gas** | **`~0.016–0.025 tBNB`** | Well within `0.0995 tBNB` balance (recommend ≥ `0.05 tBNB` buffer) |

*(Gas estimates above are pre-deployment estimates; actual Chain `97` gas may vary based on live FHEVM host contract versions and gas price fluctuations.)*

---

## 6. Live Validation Plans (`VAL-T01` – `VAL-T04`)

> **Important:** `<FACTORY>` and `<VAULT>` below are placeholders for contracts that have **not yet been deployed**. Never invent addresses. All encryption input proofs for `cUSDCMock` transfers must bind `(contractAddress = cUSDCMock, userAddress = owner)`.

### `VAL-T01` — Live `cUSDCMock` Callback Funding, `ebool` ACL, Malformed Payload & Pause Rollback
1. **Valid Deposit (`data = "0x01"`):**
   - Target: `cUSDCMock` (`0xbD875FBC6048461f703691793049Da082CeF9e78`)
   - Function: `confidentialTransferAndCall(address,bytes32,bytes,bytes)`
   - Args: `(<VAULT>, encHandle, inputProof, "0x01")` (e.g., `10_000_000` = `10 cUSDCMock`)
   - Expected: `status = 1`, `DepositAccepted(owner)` emitted, `cUSDCMock` balance moves from `owner` to `<VAULT>`, `ebool` return ACL accepted by `cUSDCMock`. Consumes `tBNB`.
   - Verify: Read-only receipt + `ACL.isAllowed(protectedHandle, owner) == true` & `ACL.isAllowed(availableHandle, owner) == true`.
2. **Malformed Payload Rejection (`data = "0x02"`):**
   - Same call with `data = "0x02"`.
   - Expected: Reverts with `InvalidCallbackData()` (or `eth_call` simulation reverts before spending gas); zero balance change.
3. **Paused Deposit Rollback:**
   - Call `<VAULT>.setDepositsPaused(true)` (owner wallet, consumes `tBNB`) → verify `depositsPaused() == true`.
   - Attempt `confidentialTransferAndCall(..., "0x")`.
   - Expected: Reverts with `DepositsPaused()`; sender and vault balances unchanged.
   - Restore `<VAULT>.setDepositsPaused(false)`.

### `VAL-T02` — Live Confidential Reserve/Available Accounting & Owner Decryption
1. Read `<VAULT>.protectedHandle()` and `<VAULT>.availableHandle()` (read-only, **no `tBNB`**).
2. Confirm `ACL.isAllowed(handle, owner) == true` for both handles on `BNB_ACL_HOST`.
3. Use `@zama-fhe/sdk@3.10.0` / `@fhevm/sdk@0.13.9` + MetaMask off-chain EIP-712 `UserDecryptRequestVerification` signature (**no `tBNB`**, zero transaction) via `https://relayer.testnet.zama.org`.
4. Expected for `10.000000 cUSDCMock` deposit at `70%` (`7000` bps) reserve:
   - `protectedBalance == 7000000` (`7.000000 cUSDCMock`)
   - `availableBalance == 3000000` (`3.000000 cUSDCMock`)
5. Failure condition: Any mismatch in split, `ACL == false`, or relayer/KMS decryption error.

### `VAL-T03` — Direct `confidentialTransfer` Bypass, Reconciliation, Pause Quarantine & Withdrawal
1. **Direct transfer bypass:** Call `cUSDCMock.confidentialTransfer(address,bytes32,bytes)(<VAULT>, encHandle, inputProof)` (e.g., `10_000_000` = `10 cUSDCMock`, consumes `tBNB`).
   - Expected: Succeeds even if `depositsPaused == true`; `DepositAccepted` NOT emitted; vault bucket handles unchanged.
2. **Pause quarantine:** While `depositsPaused == true`, call `<VAULT>.reconcileDirectDeposits()` → must revert with `DepositsPaused()`.
3. **Reconciliation (Option A):** Set `depositsPaused(false)` → call `<VAULT>.reconcileDirectDeposits()` (consumes `tBNB`).
   - Expected: **No `DirectDepositsReconciled` event emitted** (Option A). Re-decrypt buckets: `protected` increases by `7M`, `available` increases by `3M`.
4. **Withdrawal enforcement:** Call `<VAULT>.withdrawAvailable(encAmount, inputProof)` (input proof bound to `(<VAULT>, owner)`!) for an amount `<= available` (succeeds, consumes `tBNB`) and an amount `> available` (encrypted clamp sends `0`, protected bucket untouched).

### `VAL-T04` — Five-Beneficiary KMS Proof, Atomic Succession & Live HCU Consumption
1. **Propose 5 beneficiaries:** Call `<VAULT>.proposeBeneficiaries([b0..b4], [encBps0..4], inputProof)` (owner wallet, input proof bound to `(<VAULT>, owner)`, sum = `10000`, all `> 0`, consumes `tBNB`).
   - Expected: `BeneficiariesProposed(proposalId, 5)` emitted; active set unchanged until confirmed.
2. **Fetch live 7-of-13 KMS public decryption proof:** Call `publicDecrypt([pendingValidityHandle])` via Zama testnet relayer (off-chain, **no `tBNB`**).
3. **Confirm beneficiaries:** Call `<VAULT>.confirmBeneficiaries(proposalId, abiEncodedCleartexts, decryptionProof)` (owner wallet, consumes `tBNB`).
   - Expected: `FHE.checkSignatures` passes against live `BNB_KMS_VERIFIER v0.4.0`; `BeneficiariesConfirmed(proposalId, 5, [b0..b4])` emitted; individual `allocationHandle(i)` remain non-public.
4. **Live atomic succession:** Once `block.timestamp >= deadline()` and `!successionPaused`, call `<VAULT>.executeSuccession()` from an unprivileged wallet (permissionless, consumes `tBNB`).
   - Expected: `status() == Executed`, `SuccessionExecuted(5, timestamp, caller)` emitted, all 5 recipients receive exact encrypted shares (remainder to `b4`), vault balance `0`, gas & live HCU within `BNB_HCU_LIMIT v0.5.0` (`20M` global / `5M` sequential depth).
   - *Note:* Use a short test schedule (`7d` interval + `3d` grace = `10d` minimum) or plan a dedicated live-timing test vault if testing real-time expiry.

---

## 7. Security & Operational Risks

| Risk | Severity | Notes |
|---|---|---|
| Live `cUSDCMock` ERC-1967 proxy is governance-upgradeable | Medium | Owned by `BNB_TESTNET_DAO`. Re-verify callback/interface before production milestones. |
| `cancun` / `TSTORE` live execution untested on Chain `97` | Medium | Proven locally on Hardhat `cancun`; live confirmation occurs during `VaultFactory` deploy & `VAL-T01`. |
| Live `HCULimit v0.5.0` weights vs local `v0.1.0` mock | Low–Medium | Local worst-case `15.22M / 20M` global & `4.15M / 5M` depth; live `v0.5.0` appears cheaper (`Likely`), must verify in `VAL-T04`. |
| 10-day minimum schedule (`7d + 3d`) for live `VAL-T04` | Operational | Because `MIN_INTERVAL_DAYS = 7` and `MIN_GRACE_DAYS = 3`, a live unmodified `FamilyVault` cannot reach `deadline()` for 10 real-world days unless a separate short-schedule test vault is used strictly for `VAL-T04`. |
| Irreversible `Executed` state & no admin rescue | Design | Intentional non-custodial invariant. Never send real-value funds; testnet mock tokens only. |
| Shared Zama Testnet Relayer liveness | Operational | Relayer availability affects encryption/decryption; does not grant relayer custody over assets. |
| Contracts are **unaudited** | Notice | Local review and 74 tests passed, but no third-party audit has occurred. |

---

## 8. Blockers & Recommended Resolutions

| # | Type | Issue | Recommended Resolution (Requires Approval) |
|---:|---|---|---|
| 1 | **BLOCKER** | `hardhat.config.ts` lacks `bscTestnet.accounts` & `.env` loading | Update `hardhat.config.ts` to read `process.env.BSC_TESTNET_PRIVATE_KEY` into `bscTestnet.accounts` (when present) and run with Node 24's built-in `--env-file=.env` (zero new dependencies). |
| 2 | **Condition** | `scripts/deploy-bsc-testnet.ts` lacks `deployer` balance check & `txHash` output | Add explicit `deployer` assertion, `tBNB` balance log, `supportsInterface(0x4958f2a4)` check, and print `deploymentTransaction().hash` + `blockNumber`. |
| 3 | **Condition** | No explorer verification plugin configured | Use manual standard-JSON upload from `artifacts/build-info/` on BscScan Testnet, or approve installing `@nomicfoundation/hardhat-verify`. |
| 4 | **Planning** | Live `VAL-T04` requires 10 real days on unmodified `FamilyVault` | Decide whether to wait 10 days for a real `VAL-T04` test vault, or authorize a separate short-schedule **validation-only** contract run (without weakening production `FamilyVault` constants). |

---

## 9. Explicit Verdict Confirmation

**Verdict: `READY WITH CONDITIONS`**

No deployment, transaction, wallet signature, or contract modification occurred during this Stage 1.5 audit. Awaiting project-owner approval to resolve Blocker #1 and proceed when ready.
