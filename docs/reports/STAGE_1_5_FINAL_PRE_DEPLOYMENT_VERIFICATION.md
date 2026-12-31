# Everkeep — Stage 1.5 Final Pre-Deployment Verification

**Verification Date:** 2026-12-25  
**Repository:** `C:\Users\maxin\Downloads\Everkeep`  
**Mode:** Strictly read-only. **No production files modified, no deployments, no MetaMask connections, no `.env` created, no transactions, no signatures, no Git commits/pushes.**

---

## Final Verdict: **`READY FOR DEPLOYMENT APPROVAL`**

*(With one mandatory verification note: upload the **fresh** `artifacts/build-info/*.json` produced by the `--network bscTestnet` run to BscScan Testnet — do **not** use the superseded `213d7ffb...` or the local-mock `691d87f8...` file.)*

---

## 1. Exact Files Inspected & Commands Executed

- **Files inspected:**
  - [hardhat.config.ts](file:///c:/Users/maxin/Downloads/Everkeep/hardhat.config.ts)
  - [scripts/deploy-bsc-testnet.ts](file:///c:/Users/maxin/Downloads/Everkeep/scripts/deploy-bsc-testnet.ts)
  - [contracts/config/EverkeepFhevmConfig.sol](file:///c:/Users/maxin/Downloads/Everkeep/contracts/config/EverkeepFhevmConfig.sol)
  - `artifacts/build-info/691d87f883e4bfb6a8f5716142a0a331.json` *(sole build-info currently on disk)*
  - `artifacts/contracts/VaultFactory.sol/VaultFactory.json`
  - `artifacts/contracts/FamilyVault.sol/FamilyVault.json`
- **Command executed (`task-972`, read-only):** Node.js inspection script enumerating `artifacts/build-info/*.json`, checking `ZamaConfig.sol` source content and remappings, checking `linkReferences`, and scanning `VaultFactory` / `FamilyVault` `bytecode` and `deployedBytecode` for Chain `97` vs. `31337` address constants.

---

## 2. Conditional Hardhat Plugin-Loading Analysis (`hardhat.config.ts`)

```ts
const netIdx = process.argv.indexOf("--network");
const targetNetwork = netIdx !== -1 ? process.argv[netIdx + 1] : undefined;
if (targetNetwork !== "bscTestnet") {
  require("@fhevm/hardhat-plugin");
}
```

- **Does skipping `@fhevm/hardhat-plugin` on `bscTestnet` change Solidity source resolution?** **Yes — intentionally and correctly.** When loaded, `@fhevm/hardhat-plugin@0.4.2` injects `fhevmTemp/@fhevm/solidity/config/ZamaConfig.sol` replacing local mock `KMSVerifier` with Sepolia's `0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A`. Skipping it on `--network bscTestnet` causes `ZamaConfig.sol` to resolve directly to the unmodified package source.
- **Does `EverkeepFhevmConfig` resolve to the real Chain `97` config?** **Yes.** On `block.chainid == 97`, `EverkeepFhevmConfigLib` uses hardcoded verified BNB Smart Chain Testnet constants (`BNB_TESTNET_ACL`, `BNB_TESTNET_EXECUTOR`, `BNB_TESTNET_KMS_VERIFIER`, `BNB_TESTNET_PROTOCOL_ID = 10001`) and **never** calls `ZamaConfig.sol`.
- **Do production contracts compile cleanly without local mock remapping?** **Yes** — proven directly in `task-952` (`Compiled 12 Solidity files successfully (evm target: cancun).`).
- **Does the deployment script load the correct compiled artifacts?** **Yes** — Hardhat automatically recompiles with the active plugin configuration when running `--network bscTestnet`, then loads `ethers.getContractFactory("VaultFactory")` from the resulting `artifacts/`.
- **Can the conditional logic accidentally affect other networks?** **No** for standard Hardhat invocations (`hardhat`, `localhost`, etc.), where `@fhevm/hardhat-plugin` loads normally. *(Minor note: `--network=bscTestnet` single-token syntax or `HARDHAT_NETWORK=bscTestnet` would not match `process.argv.indexOf("--network")`; always use `--network bscTestnet` as documented.)*

---

## 3. Production Artifact Integrity Findings

Distinguishing **source-level evidence** from **raw bytecode evidence**:

| Check | `VaultFactory` | `FamilyVault` | Notes |
|---|---|---|---|
| Unresolved `linkReferences` | **`0`** | **`0`** | Fully self-contained bytecode |
| `BNB_ACL` (`0x9Adac8...ac36`) | init: `true`, runtime: `true` | init: `true`, runtime: `false` | `VaultFactory` embeds `FamilyVault` creation bytecode; `FamilyVault` calls `FHE.setCoprocessor` in constructor only |
| `BNB_EXECUTOR` (`0x24f6bB...ce08`) | init: `true`, runtime: `true` | init: `true`, runtime: `false` | Same as above |
| `BNB_KMS` (`0x1F7CAD...cdcB`) | init: `true`, runtime: `true` | init: `true`, runtime: `false` | Same as above |
| `BNB_CUSDC` (`0xbD875F...9e78`) | init: `true`, runtime: `false` | init: `false`, runtime: `false` | `VaultFactory` constructor enforces Chain `97` token match; `FamilyVault` stores `token` as an immutable constructor arg |
| `LOCAL_MOCK_ACL_31337` (`0x50157c...555d`) | init: `true`, runtime: `true` | init: `true`, runtime: `false` | **Source-level explanation:** present solely inside the `if (chainId == 31337)` branch of `EverkeepFhevmConfigLib`; **unreachable on Chain `97`** |
| `LOCAL_MOCK_KMS_31337` (`0x901F89...b030`) | `false` | `false` | Not present in the current local-plugin-compiled artifact (replaced by plugin remap below) |
| `SEPOLIA_KMS_PLUGIN_REMAP` (`0xbE0E38...311a`) | init: `true`, runtime: `true` | init: `true`, runtime: `false` | **Source-level explanation:** injected by `@fhevm/hardhat-plugin` into the unreachable `if (chainId == 31337)` branch during the last local `compile --force` (`task-961`); **absent** when compiled under `--network bscTestnet` |

*(Raw bytecode search confirms expected literals are embedded and zero library links exist, but source-level inspection is what proves the `31337` branch is strictly unreachable when `block.chainid == 97`.)*

---

## 4. Standard-JSON Build-Info Verification

- **`artifacts/build-info/213d7ffb8c6aa5475d89bb70dde52395.json`:** **NO LONGER EXISTS** — replaced when `task-961` ran `hardhat compile --force`.
- **Current sole build-info file:** `artifacts/build-info/691d87f883e4bfb6a8f5716142a0a331.json` (`41` sources, `solc: 0.8.27+commit.40a35a09`, `evmVersion: cancun`, `viaIR: true`, `optimizer: { enabled: true, runs: 200 }`, `remappingsCount: 0`, `hasFhevmTemp: false`).
- **Does `691d87f8...` match the BNB Testnet deployment compilation?** **NO** — because `task-961` ran with `@fhevm/hardhat-plugin` enabled, `ZamaConfig.sol` inside `691d87f8...` contains `hasSepoliaKms: true` (`0xbE0E38...311a`).
- **Action required at deployment time:** When the owner executes `node --env-file=.env node_modules/hardhat/internal/cli/bootstrap.js run scripts/deploy-bsc-testnet.ts --network bscTestnet`, Hardhat will generate the **real un-remapped** `artifacts/build-info/*.json` for Chain `97`. Use **that** newly generated build-info file for BscScan Testnet Standard-JSON verification. *(Do not regenerate artifacts inside this read-only task.)*

---

## 5. Deployment Script Safety Assessment (`scripts/deploy-bsc-testnet.ts`)

| Safety Property | Result |
|---|---|
| All 8 preflight checks run **before** `Factory.deploy(...)` | **PASS** (lines `24–87` strictly precede line `96`) |
| Only Chain ID `97` is accepted | **PASS** (`if (network.chainId !== 97n) throw`) |
| No silent fallback account or local mock config | **PASS** (`bscTestnet.accounts` is `[]` when `BSC_TESTNET_PRIVATE_KEY` is unset; script throws on `signers.length === 0`) |
| Uses intended production artifact (`VaultFactory`) | **PASS** (`ethers.getContractFactory("VaultFactory")`) |
| Constructor argument is exact verified `cUSDCMock` | **PASS** (`0xbD875FBC6048461f703691793049Da082CeF9e78`) |
| Safe to inspect/import without signing or broadcasting | **PASS** (never writes outside `main()`, never prints secrets; previously confirmed `exit code 1` with no key in `task-952`) |

---

## 6. Remaining Risks

1. **Build-info mismatch if someone uploads the old file:** Always upload the build-info generated **during** the `--network bscTestnet` deployment run (not `691d87f8...` or `213d7ffb...`).
2. **CLI network flag form:** Conditional plugin skip matches `--network bscTestnet` (two tokens), not `--network=bscTestnet` or `HARDHAT_NETWORK=bscTestnet`.
3. **Live Chain `97` `cancun` / `TSTORE`, `cUSDCMock` callback, and `HCULimit v0.5.0` behavior:** Remain unverified until live deployment and `VAL-T01`–`VAL-T04`.
4. **Unaudited code:** Contracts have not received an independent third-party audit.

---

**Final Verdict: `READY FOR DEPLOYMENT APPROVAL`**

Stopping here. No files modified outside this report, no deployment initiated, no transactions or signatures performed.
