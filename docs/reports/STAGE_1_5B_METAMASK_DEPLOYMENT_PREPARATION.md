# Everkeep — Stage 1.5B: MetaMask-Based `VaultFactory` Deployment Preparation

**Report Date:** 2026-12-25  
**Repository:** `C:\Users\maxin\Downloads\Everkeep`  
**Target Network:** BNB Smart Chain Testnet (Chain ID `97`, currency `tBNB`)  
**Signing Authority:** **MetaMask exclusively** (zero private keys, zero `.env` files, zero Hardhat signers).  
**Deployment Status:** **NOT executed.** No wallet connections, signatures, or blockchain transactions occurred.

---

## 1. Files Inspected & Created

### Inspected
- `hardhat.config.ts`, `scripts/deploy-bsc-testnet.ts`, `contracts/VaultFactory.sol`, `contracts/FamilyVault.sol`, `contracts/config/EverkeepFhevmConfig.sol`, `package.json`, `artifacts/build-info/`, `artifacts/contracts/VaultFactory.sol/VaultFactory.json`.

### Created (No Existing Production Files Modified)
| File | Purpose |
|---|---|
| [scripts/deploy-metamask/preflight.mjs](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-metamask/preflight.mjs) | Pure ES module implementing all 10 deployment preflight checks + `verifyArtifactIntegrity()`. |
| [scripts/deploy-metamask/server.mjs](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-metamask/server.mjs) | Read-only local HTTP server (`127.0.0.1:4175`, GET/HEAD only, strict allowlist, zero private keys). |
| [scripts/deploy-metamask/index.html](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-metamask/index.html) | Local-only 4-step MetaMask deployment UI (`Connect Wallet` → `Run Preflight Checks` → `Transaction Review` → `Deploy VaultFactory`). |
| [scripts/deploy-metamask/preflight.test.mjs](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-metamask/preflight.test.mjs) | 10 Node.js tests (`node --test`) verifying preflight checks, pinned raw build-info & bytecode SHA-256 hashes, fail-closed constructor args, and HTTP `/artifact.json` 200/500 responses without MetaMask or transactions. |

---

## 2. Fresh BNB Testnet Artifact Provenance & Build-Info Identity

Compiled cleanly with the documented two-token flag:
```powershell
node node_modules/hardhat/internal/cli/bootstrap.js compile --force --network bscTestnet
```
- **Compiler:** `solc 0.8.27+commit.40a35a09`
- **Settings:** `evmVersion: "cancun"`, `viaIR: true`, `optimizer: { enabled: true, runs: 200 }`
- **Fresh Build-Info (use for BscScan Testnet Standard-JSON verification):**  
  `artifacts/build-info/6a7a1f40add5adacfd444ce7beecceec.json` *(supersedes `213d7ffb...` and `691d87f8...`)*
- **`VaultFactory.json` Artifact Identity:**
  - **Bytecode SHA-256:** `339d7777aec548985c5cff0033e34951db3e3b819d2bfc91b8d92313dd9280fb`
  - **Initcode bytes:** `19,571` (`39.8%` of EIP-3860 `49,152` cap)
  - **Runtime bytes:** `19,182` (`78.1%` of EIP-170 `24,576` cap)
  - **Unresolved `linkReferences`:** `0`
  - **Constructor signature:** `constructor(address token_)`
  - **Constructor arg:** `0xbD875FBC6048461f703691793049Da082CeF9e78` (`cUSDCMock`)
  - **Un-remapped `ZamaConfig.sol` verified:** `hasLocalMockKms (0x901F8942...b030) == true` (confirming `@fhevm/hardhat-plugin` was **not** active and did **not** remap the `31337` branch to Sepolia's `KMSVerifier`). *(Note: `ZamaConfig.sol` naturally contains `0xbE0E...311a` inside its own `block.chainid == 11155111` branch; both the `31337` and `11155111` branches are strictly unreachable on Chain ID `97`.)*

---

## 3. Deployment Architecture & How MetaMask Signing Works

1. `server.mjs` binds strictly to `127.0.0.1:4175`, serving only `/`, `/preflight.mjs`, `/artifact.json` (freshly loaded `VaultFactory.json` + SHA-256 + build-info metadata), and `/vendor/ethers.min.js`.
2. Opening the page performs **zero** wallet connection calls.
3. Clicking **Connect Wallet** invokes `window.ethereum.request({ method: "eth_requestAccounts" })`, displays the public address and network, and blocks any Chain ID other than `97`.
4. Clicking **Run Preflight Checks** executes all 10 read-only checks (wallet, Chain ID `97`, `>= 0.015 tBNB`, exact `cUSDCMock` address, deployed bytecode, `decimals == 6`, `confidentialProtocolId == 10001`, `supportsInterface(0x4958f2a4) == true`, artifact integrity, constructor arg) and estimates gas via `eth_estimateGas` without signing.
5. **Deploy VaultFactory** stays strictly `disabled` until all 10 checks pass **and** gas estimation succeeds. Only clicking that button invokes `ethers.ContractFactory.deploy(VERIFIED_CUSDC_MOCK)` via the MetaMask `BrowserProvider` signer. MetaMask displays the transaction for final user signature.
6. Success is reported **only** after `tx.wait()` returns `receipt.status === 1` **and** `provider.getCode(deployedAddress) !== "0x"`.

---

## 4. Preflight & Server Test Results

### Tested Locally (Zero MetaMask / Zero Transactions)
- **`node --test scripts/deploy-metamask/preflight.test.mjs`:** **`10 pass, 0 fail`** covering:
  1. Valid BNB Testnet artifact & pinned bytecode SHA-256 (all 10 checks pass).
  2. Tampered bytecode rejection (pinned SHA-256 mismatch).
  3. Wrong contract (`FamilyVault`), unresolved `linkReferences`, and plugin-remapped bytecode rejection.
  4. Exact approved build-info raw SHA-256 hash & server loader verification.
  5. 1-byte modified build-info raw bytes & modified file under original approved filename rejection.
  6. Missing or wrong build-info filename rejection (no alphabetical fallback).
  7. Incorrect compiler version, EVM version, `viaIR`, optimizer, remappings, or mismatched bytecode output rejection.
  8. Fail-closed `constructorArgs` validation (missing, `null`, non-array, empty, extra, or wrong address).
  9. Disconnected wallet, wrong network (`1`, `56`, `137`, `11155111`, `31337`), insufficient `tBNB`, wrong token address, missing bytecode, wrong decimals, wrong protocol ID, and unsupported ERC-7984 rejections.
  10. Automated HTTP `GET /artifact.json` test confirming HTTP `200` on approved fixture and sanitized HTTP `500` (no absolute paths, no artifact/build-info contents) on tampered or missing build-info fixtures.
- **HTTP server probe (`127.0.0.1:4176`):**
  - `/` (`200`), `/preflight.mjs` (`200`), `/artifact.json` (`200`, `contractName: VaultFactory`, `buildInfo: 6a7a1f40add5adacfd444ce7beecceec.json`), `/vendor/ethers.min.js` (`200`), `/package.json` (`404` blocked).

### Untested (Intentionally Not Executed in Preparation)
- Interactive MetaMask popup connection, gas estimation against live Chain `97`, transaction signing, live `VaultFactory` deployment, receipt verification, BscScan verification, and `VAL-T01`–`VAL-T04`.

---

## 5. Security Considerations & Remaining Blockers

- **Zero private keys:** No `.env` file, no private key input, no Hardhat signer.
- **Zero auto-connect / auto-sign:** Both connection and deployment require explicit user clicks.
- **Chain `97` re-verified before signing:** Account or chain switches reset preflight state and disable deployment.
- **Local-only binding:** Server binds exclusively to `127.0.0.1`, GET/HEAD only, strict 4-path allowlist.
- **Remaining operational note:** If you later run local Hardhat FHEVM tests (`Chain 31337`), run `node node_modules/hardhat/internal/cli/bootstrap.js compile --force` first to restore `@fhevm/hardhat-plugin`'s local mock artifacts (and re-run `--force --network bscTestnet` before any live deployment).
- **Remaining blockers before live deployment:** **None** — only your explicit review and authorization.

---

## 6. Exact Local Launch Command

```powershell
node scripts/deploy-metamask/server.mjs
```

Then open `http://127.0.0.1:4175` in your MetaMask browser (account `0x96079047dFA1378A8f36837f119fd23cD9173F48` on **BNB Smart Chain Testnet, Chain ID `97`**). Press `Ctrl+C` to stop the server when finished.

---

## 7. Final Artifact Integrity Corrections Applied (2026-12-26)

Three narrow corrections identified during independent review were implemented and verified without modifying any production Solidity contracts or changing the deployment architecture:

1. **Pinned `VaultFactory` Bytecode SHA-256 (`preflight.mjs` & `index.html`):**
   - Pinned `APPROVED_BYTECODE_SHA256 = "339d7777aec548985c5cff0033e34951db3e3b819d2bfc91b8d92313dd9280fb"`.
   - `verifyArtifactIntegrity()` computes the live SHA-256 of `artifact.bytecode` via Web Crypto API (`crypto.subtle.digest("SHA-256", ...)`, native in both browsers and Node.js 24+), rejects any mismatch, and reports both actual and expected hashes in diagnostics.
   - `index.html` runs `verifyArtifactIntegrity()` immediately upon loading `/artifact.json` and again inside `runPreflight()`, blocking deployment if the hash does not match.
2. **Deterministic Build-Info Verification (`preflight.mjs` & `server.mjs`):**
   - Pinned `APPROVED_BUILD_INFO_FILE = "6a7a1f40add5adacfd444ce7beecceec.json"`; removed directory scanning and alphabetical fallback.
   - `verifyBuildInfo()` enforces `solcLongVersion === "0.8.27+commit.40a35a09"`, `evmVersion === "cancun"`, `viaIR === true`, `optimizer === { enabled: true, runs: 200 }`, zero remappings (no `fhevmTemp`), presence of un-remapped local KMS `0x901F...b030` in `ZamaConfig.sol`, and exact bytecode match between `build-info` output and `VaultFactory.json`.
   - `server.mjs` refuses to serve `/artifact.json` (HTTP `500`) if either `verifyArtifactIntegrity()` or `verifyBuildInfo()` fails.
3. **Fail-Closed Constructor Argument Validation (`preflight.mjs`):**
   - Removed the silent default fallback for missing `constructorArgs`. Missing (`undefined`), `null`, non-array, empty `[]`, extra-element, or wrong-address `constructorArgs` all fail preflight with `constructorArgs = null`.

### Files Changed in This Update
- [scripts/deploy-metamask/preflight.mjs](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-metamask/preflight.mjs)
- [scripts/deploy-metamask/server.mjs](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-metamask/server.mjs)
- [scripts/deploy-metamask/index.html](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-metamask/index.html)
- [scripts/deploy-metamask/preflight.test.mjs](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-metamask/preflight.test.mjs)
- [docs/reports/STAGE_1_5B_METAMASK_DEPLOYMENT_PREPARATION.md](file:///c:/Users/maxin/Downloads/Everkeep/docs/reports/STAGE_1_5B_METAMASK_DEPLOYMENT_PREPARATION.md)

### Updated Verification Results
- **Raw Build-Info SHA-256 Pinning (`2026-12-26`):**
  - Pinned `APPROVED_BUILD_INFO_SHA256 = "093b0dfc11deeec738503302f623122265c105245f2fb84806bd27495658c04a"` for the raw `16,660,397`-byte `artifacts/build-info/6a7a1f40add5adacfd444ce7beecceec.json` file.
  - Added `sha256BytesHex()` and `verifyBuildInfoRawHash()` in `preflight.mjs` (hashes raw bytes directly without JSON reserialization; reports both actual and expected hashes on mismatch).
  - Updated `server.mjs` to read the approved build-info file as raw bytes and verify `verifyBuildInfoRawHash()` **before** `JSON.parse()` or serving `/artifact.json` (refuses with HTTP `500` on mismatch; zero fallback).
- **`node --test scripts/deploy-metamask/preflight.test.mjs`:** **`10 pass, 0 fail`** (`2.06s`, exit code `0`) including automated HTTP-level `GET /artifact.json` verification (`200 OK` on approved fixture; sanitized HTTP `500` with zero filesystem paths and zero artifact/build-info contents on 1-byte tampered or missing build-info fixtures; full temp-dir cleanup).
- **Review Remediation (`2026-12-26`):** Added explicit `res.ok` check on retry-fetch in `index.html`, sanitized HTTP `500` responses in `server.mjs` (full diagnostics logged to local `stderr` only), added automated HTTP `200`/`500` tests in `preflight.test.mjs`, and synchronized all test-count references in this report.
- **Remaining Limitations:** Interactive MetaMask connection, live Chain `97` gas estimation, signing, deployment, receipt check, and BscScan verification remain untested until authorized live deployment. Zero deployments, signatures, transactions, `.env` files, or Git commits occurred.
