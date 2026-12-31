# Everkeep M7 — MetaMask Deployment Interface Preparation

> **Deployment Status: `NOT AUTHORIZED / NOT DEPLOYED`**
> This document records preparation of the local MetaMask-exclusive deployment interface for the approved M7 `VaultFactory` candidate. No wallet connection, signing, live RPC call, transaction, or deployment has been performed.

---

## 1. Approved M7 Candidate Artifacts & Independently Verified SHA-256 Hashes

| Artifact | Size / Byte Length | Raw / Decoded-Byte SHA-256 | UTF-8 Hex-String SHA-256 |
|---|---|---|---|
| `m7/factory-candidate/build-info/2974d71ebea524c31d85e1980763518a.json` | `16,667,104` bytes | `2ab5f341822922db08b1b122acaa8cce0822ae61937dac09dde17e75270665ec` | — |
| `m7/factory-candidate/VaultFactory.creation.hex` | `19,644` bytes | `ed25a9df7dda80efa524f637ce09efb4686ccc25db82ad24a2574d36c8666898` | `11a5158ac4b216803d3556d9cef4d437c7c67af039e8e9140291adfab0060dc2` |
| `m7/factory-candidate/VaultFactory.runtime.hex` | `19,255` bytes | `36e916a9c41e362b790c9156735a70b7876208696b2ef84896cd42d9363f51e1` | `d6a461e565acbf64eb0216b08f39594394aab0b74e74baac883453a211fe58a3` |
| `m7/factory-candidate/FamilyVault.creation.hex` | `18,073` bytes | `278393f39ddbab2036d3df998d65188cf4a668a2d317e0d5798b4017b415b1c8` | `f8a1d4398a55a112c40b616ad7d65681a298ad449b4d4742527a087279323532` |
| `m7/factory-candidate/VaultFactory.json` | `82,163` bytes | `3777eb51ecf2c0da9eb2dc0bf49d32e49b28ea6bd34447829359d107e85c3830` | — |
| `m7/factory-candidate/VaultFactory.abi.json` | `3,721` bytes | `59f08ce93aefe8c9537c8e6f67ad8aae9cf33fb03f92d7a8f661ee032c9680d7` | — |

**Hashing Methodology:**
- Build-info JSON is read as raw bytes (`fs.readFileSync`) and hashed directly with SHA-256 without JSON parsing or reserialization.
- Creation and runtime bytecode hex files are validated as even-length hex, optional `0x` prefix removed, decoded into binary `Uint8Array`/`Buffer` bytes, and hashed with SHA-256. UTF-8 hex-string SHA-256 values are cross-referenced against M7 Task 2.

---

## 2. Compiler & Constructor Specification
- **Contract:** `VaultFactory` (`contracts/VaultFactory.sol`)
- **Solidity:** `0.8.27+commit.40a35a09`
- **EVM version:** `cancun`
- **viaIR:** `true`
- **Optimizer:** enabled, `200` runs
- **Constructor:** `constructor(address token_)`
- **Approved `token_`:** `0xbD875FBC6048461f703691793049Da082CeF9e78` *(the typo address ending in `cefe9e78` is explicitly rejected)*
- **ABI-Encoded Constructor Arg (32 bytes):** `000000000000000000000000bd875fbc6048461f703691793049da082cef9e78`
- **Full Deployment Init-Code Size:** `19,644 + 32 = 19,676` bytes

---

## 3. MetaMask-Only Deployment Transaction Construction
- `to`: `null` (contract creation)
- `value`: `0` tBNB
- `chainId`: `97` (BNB Smart Chain Testnet ONLY)
- `data`: `VaultFactory.bytecode` + `000000000000000000000000bd875fbc6048461f703691793049da082cef9e78`
- `gasLimit`: live `eth_estimateGas` × `1.20` (+20% safety buffer, rounded up)
- Signing authority: **MetaMask ONLY** (explicit user click + manual signature approval; zero private keys).

---

## 4. Historical Canonical Artifacts (Preserved Untouched)
- `artifacts/contracts/VaultFactory.sol/VaultFactory.json`: `90e2c30607fac7420a0a9163d3ca37ba293dc4bbcbf059ba64bece0fa3db5020` (`81,871` bytes)
- `artifacts/build-info/6a7a1f40add5adacfd444ce7beecceec.json`: `093b0dfc11deeec738503302f623122265c105245f2fb84806bd27495658c04a` (`16,660,397` bytes)
- Historical deployed Factory: `0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94`

The M7 deployment server explicitly refuses any legacy canonical artifact path and never falls back.

---

## 5. Verification Status
- **Local automated tests:** Executed via `node --test scripts/deploy-metamask/preflight.test.mjs` (see Task 6 final report for exact pass/fail counts).
- **Live Chain `97` RPC & gas estimation:** **NOT VERIFIED** (deferred to a separate read-only preflight stage).
- **Deployment status:** **NOT AUTHORIZED / NOT DEPLOYED.**
