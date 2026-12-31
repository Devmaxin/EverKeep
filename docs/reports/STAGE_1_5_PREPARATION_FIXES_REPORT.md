# Everkeep — Stage 1.5: Approved Deployment Preparation Fixes Report

**Report Date:** 2026-12-25  
**Repository:** `C:\Users\maxin\Downloads\Everkeep`  
**Target Network:** BNB Smart Chain Testnet (Chain ID `97`, currency `tBNB`)  
**Status:** Preparation fixes complete and verified locally. **No contracts deployed, no transactions initiated, no wallet connected, no signatures requested, no `.env` created, no dependencies installed, and no Git commits/pushes performed.**

---

## 1. Changes Made & Exact Files Modified

Only the authorized configuration and deployment script files were modified (plus this report):

1. **[hardhat.config.ts](file:///c:/Users/maxin/Downloads/Everkeep/hardhat.config.ts)**
   - Reads `process.env.BSC_TESTNET_PRIVATE_KEY` exclusively (trimmed, optional `0x` prefix normalized in memory; never hardcoded, never logged).
   - Sets `bscTestnet.accounts` to `[]` when `BSC_TESTNET_PRIVATE_KEY` is absent/empty (never falls back to another account or default mnemonic).
   - Reads optional `process.env.BSC_TESTNET_RPC_URL` with fallback to `https://bsc-testnet-dataseed.bnbchain.org`. Chain ID remains strictly `97`. No mainnet network configured.
   - **Critical runtime discovery fixed:** Conditionally skips loading `@fhevm/hardhat-plugin@0.4.2` **only** when `--network bscTestnet` is explicitly passed on the CLI, because that plugin throws at startup on Chain ID `97` even before a script executes. Local Chain `31337` compilation and FHEVM mock tests load `@fhevm/hardhat-plugin` normally.

2. **[scripts/deploy-bsc-testnet.ts](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-bsc-testnet.ts)**
   - Strengthened preflight checks executed **before** any deployment transaction:
     1. Network `chainId === 97n`.
     2. Deployer signer exists (`signers.length > 0`).
     3. Deployer address is valid and non-zero.
     4. Deployer `tBNB` balance `>= 0.015 tBNB`.
     5. `cUSDCMock` (`0xbD875FBC6048461f703691793049Da082CeF9e78`) has deployed bytecode.
     6. `cUSDCMock.confidentialProtocolId() === 10001n`.
     7. `cUSDCMock.decimals() === 6`.
     8. `cUSDCMock.supportsInterface("0x4958f2a4") === true` (ERC-7984).
   - Improved post-deployment reporting: network name/chain ID, deployer public address, deployer `tBNB` balance, constructor token address, factory address, deployment transaction hash, block number, gas used, and BscScan Testnet explorer link. Never prints private keys, recovery phrases, or secret env vars.

3. **Unchanged:**
   - All production contracts (`FamilyVault.sol`, `VaultFactory.sol`, `EverkeepFhevmConfig.sol`, interfaces) are **100% unmodified**.
   - `package.json`, `package-lock.json`, `.env.example`, `.gitignore`, Phase A checkpoint `6981d70`, Phase B evidence, and `scripts/temp-verify-balance/` are **100% unmodified**.

---

## 2. Exact Future Deployment Invocation (Node 24 Native `--env-file`)

No new dependency (such as `dotenv`) was installed. When the project owner explicitly authorizes deployment and populates local untracked `.env`:

```powershell
node --env-file=.env node_modules/hardhat/internal/cli/bootstrap.js run scripts/deploy-bsc-testnet.ts --network bscTestnet
```

> **Operational Caveat Discovered:** Running `--network bscTestnet` skips `@fhevm/hardhat-plugin`'s `fhevmTemp` local `KMSVerifier` remap during compilation. If running local Chain `31337` tests afterward, always run `node node_modules/hardhat/internal/cli/bootstrap.js compile --force` first so local mock artifacts are restored.

---

## 3. Commands Executed & Verification Results

| # | Command | Result |
|---:|---|---|
| 1 | `node node_modules/typescript/bin/tsc --noEmit` | **0 errors** in `hardhat.config.ts` and `scripts/deploy-bsc-testnet.ts` *(pre-existing untyped `BaseContract` notices remain in older test files; Hardhat runs tests via `ts-node`)* |
| 2 | `node node_modules/hardhat/internal/cli/bootstrap.js run scripts/deploy-bsc-testnet.ts --network hardhat` (`task-940`) | **PASS (safe failure):** `exit code 1` — `Preflight failed: expected Chain ID 97 (BNB Smart Chain Testnet), got 31337.` |
| 3 | `node node_modules/hardhat/internal/cli/bootstrap.js run scripts/deploy-bsc-testnet.ts --network bscTestnet` (`task-941`, pre-fix) | **Caught blocker:** `@fhevm/hardhat-plugin` threw on Chain ID `97` before script start. Fixed by conditional plugin load in `hardhat.config.ts`. |
| 4 | `node node_modules/hardhat/internal/cli/bootstrap.js run scripts/deploy-bsc-testnet.ts --network bscTestnet` (`task-952`, post-fix, no `.env`) | **PASS (safe failure):** `Compiled 12 Solidity files successfully` → `exit code 1` — `Preflight failed: no deployer signer configured. Set BSC_TESTNET_PRIVATE_KEY in local .env and invoke with \`node --env-file=.env\`.` |
| 5 | `node node_modules/hardhat/internal/cli/bootstrap.js compile --force` + `test` (`task-961`) | **PASS:** `Compiled 41 Solidity files successfully (evm target: cancun).` \| **`74 passing (28s), 0 failing`** (`52` POC + `16` `FamilyVault` + `6` `VaultFactory`) \| Production `FamilyVault` HCU unchanged: `global=15222512 (76.1% of 20M) depth=4148064 (83.0% of 5M) gas=1692768`. |
| 6 | Read-only `artifacts/build-info/` + constructor ABI encoding inspection (`task-939`) | Confirmed `solcLongVersion: 0.8.27+commit.40a35a09` and ABI-encoded `VaultFactory` constructor arg. |

---

## 4. Manual BscScan Testnet Contract Verification Procedure (No Plugin Installed)

1. Open `https://testnet.bscscan.com/verifyContract` and enter the deployed contract address (`VaultFactory` or `FamilyVault`).
2. Select:
   - **Compiler Type:** `Solidity (Standard-Json-Input)`
   - **Compiler Version:** `v0.8.27+commit.40a35a09`
   - **Open Source License Type:** `MIT License (MIT)`
3. Upload the Standard-JSON input object (`bi.input` extracted as JSON) from `artifacts/build-info/213d7ffb8c6aa5475d89bb70dde52395.json` *(or latest build-info containing `contracts/VaultFactory.sol`)* — matches:
   - **Optimizer:** Enabled, `runs: 200`
   - **EVM Version:** `cancun`
   - **viaIR:** `true`
4. **Constructor Arguments (ABI-encoded, no `0x` prefix):**
   - For **`VaultFactory(address token_)`** with `cUSDCMock = 0xbD875FBC6048461f703691793049Da082CeF9e78`:
     ```text
     000000000000000000000000bd875fbc6048461f703691793049da082cef9e78
     ```
   - For **`FamilyVault(address token_, address owner_, address factory_, uint16 reserveBps_, uint256 intervalDays_, uint256 graceDays_)`** (deployed via `VaultFactory`): ABI-encode those exact 6 arguments with `ethers.AbiCoder.defaultAbiCoder().encode(["address","address","address","uint16","uint256","uint256"], [...]).slice(2)`.
5. **Confirm Bytecode Match:** After submission, verify BscScan displays the green **"Contract Source Code Verified (Exact Match)"** checkmark and confirms the on-chain constructor arguments match the deployed values.

*(Note: Generate Standard-JSON from a `--network bscTestnet` compile so `ZamaConfig.sol` is un-remapped, matching the exact bytecode deployed on Chain `97`.)*

---

## 5. `VAL-T04` Timing Investigation & Safe Testing Recommendation

- **Constraint:** Production `FamilyVault` enforces `MIN_INTERVAL_DAYS = 7` and `MIN_GRACE_DAYS = 3` (`10` real-world days minimum before `deadline()` is reached on BNB Smart Chain Testnet).
- **Recommended Safe Approach (Zero Production Weakening):**
  1. **Keep production `VaultFactory` & `FamilyVault` constants strictly unchanged** (`7–90d` interval, `3–30d` grace, zero bypasses).
  2. **Phase 1 (Immediate after deployment):** Run `VAL-T01` (callback), `VAL-T02` (reserve/available decryption), `VAL-T03` (direct transfer reconciliation & withdrawal), and the **first half of `VAL-T04`** (`proposeBeneficiaries` + live 7-of-13 KMS `publicDecrypt` + `confirmBeneficiaries` `FHE.checkSignatures`) directly against the **real production `FamilyVault`** (using `intervalDays = 7, graceDays = 3`).
  3. **Phase 2 (Live Atomic Succession Execution):** Choose one:
     - **Option 2A (Preferred for realism):** Wait the real `10` days for the production test vault to reach `deadline()`, then execute `executeSuccession()` permissionlessly on the real vault and record live `BNB_HCU_LIMIT v0.5.0` consumption.
     - **Option 2B (Fast live smoke check, if authorized later):** Deploy a **separate, clearly labeled validation-only harness contract** (`scripts/` or `contracts/test/`, never registered in `VaultFactory` and never represented as production) with a 1-minute schedule solely to verify live 5-recipient `executeSuccession()` + HCU before the 10-day production vault matures. Do **not** claim production `VAL-T04` complete until executed against an unmodified `FamilyVault`.

---

## 6. Remaining Blockers & Confirmation

- **Remaining technical blockers before deployment:** **None.**
- **Required from project owner to deploy:**
  1. Create local untracked `.env` with `BSC_TESTNET_PRIVATE_KEY` for a disposable testnet-only wallet.
  2. Explicitly authorize running `scripts/deploy-bsc-testnet.ts --network bscTestnet` to deploy `VaultFactory`.
- **Explicit Confirmation:** Zero contracts deployed, zero transactions sent, zero wallet connections/signatures made, zero `.env` files created, zero private keys accessed, zero production contracts modified, and zero Git commits/pushes performed.
