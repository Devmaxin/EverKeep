# Everkeep M7 — BscScan Testnet Source Verification Package

> **Status: `PREPARED / NOT SUBMITTED`**
> Do NOT modify `VaultFactory.standard-json-input.json` — it was extracted verbatim from `m7/factory-candidate/build-info/2974d71ebea524c31d85e1980763518a.json`.

---

## 1. Deployed Target
- **Network:** BNB Smart Chain Testnet (Chain ID `97`)
- **Contract Address:** `0x30a904308e8bd903E236E93B4E09342B0A09D08F`
- **Deployment Tx:** `0xf9b95bffdbf2259203543bcc5395e94045313703240d2eeb88f28add3f89806f`
- **Deployment Block:** `150871573`
- **Contract File / Name:** `contracts/VaultFactory.sol:VaultFactory`
- **Explorer URL:** `https://testnet.bscscan.com/verifyContract?a=0x30a904308e8bd903E236E93B4E09342B0A09D08F`

---

## 2. Exact BscScan Verification Settings
- **Compiler Type:** `Solidity (Standard-Json-Input)`
- **Compiler Version:** `v0.8.27+commit.40a35a09`
- **License Type:** `MIT License (MIT)`
- **EVM Version:** `cancun` (encoded inside Standard JSON Input)
- **viaIR:** `true` (encoded inside Standard JSON Input)
- **Optimizer:** enabled, `200` runs (encoded inside Standard JSON Input)
- **External Libraries:** None (`{}`)
- **Remappings:** None (`[]`)
- **Constructor Arguments ABI-encoded (no `0x` prefix):**
  `000000000000000000000000bd875fbc6048461f703691793049da082cef9e78`
  *(Encodes verified `cUSDCMock`: `0xbD875FBC6048461f703691793049Da082CeF9e78`)*

---

## 3. Package Files & Hashes
- `VaultFactory.standard-json-input.json` — `640,106` bytes
  - SHA-256: `5ce9e4a5c50e2657b018aae581f8cd21c29e9e4e611e31dc98e96dcd14dc6f61`
- `constructor-args.txt` — `000000000000000000000000bd875fbc6048461f703691793049da082cef9e78`
- `SOURCE_INVENTORY.json` — complete inventory of all `41` transitive Solidity sources.

---

## 4. Note on Embedded `FamilyVault` Bytecode
`FamilyVault.sol` (along with `EverkeepFhevmConfig.sol`, `IFamilyVault.sol`, `IVaultFactory.sol`, and all Zama/OpenZeppelin imports) is already included inside `VaultFactory.standard-json-input.json`. Because `VaultFactory` creates `FamilyVault` instances via `new FamilyVault(...)`, verifying `VaultFactory` verifies the **exact** embedded `FamilyVault` creation bytecode (`18,073` bytes) as well. No `FamilyVault` has been deployed on-chain yet.

---

## 5. Manual BscScan Steps (When You Choose to Submit)
1. Open `https://testnet.bscscan.com/verifyContract?a=0x30a904308e8bd903E236E93B4E09342B0A09D08F`.
2. Select **Compiler Type:** `Solidity (Standard-Json-Input)`.
3. Select **Compiler Version:** `v0.8.27+commit.40a35a09`.
4. Select **Open Source License Type:** `MIT License (MIT)`.
5. Click **Continue**, upload `m7/bscscan-verification/VaultFactory.standard-json-input.json`.
6. Paste `constructor-args.txt` (`000000000000000000000000bd875fbc6048461f703691793049da082cef9e78`) into **Constructor Arguments ABI-encoded**.
7. Leave library addresses blank.
8. Complete BscScan's CAPTCHA and click **Verify and Publish**.
