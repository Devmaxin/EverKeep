# Everkeep — Stage 1.5C Independent On-Chain `VaultFactory` Deployment Verification

**Verification Date:** 2026-12-26  
**Network:** BNB Smart Chain Testnet  
**RPC Endpoint:** `https://bsc-testnet-dataseed.bnbchain.org`  
**Verified Chain ID:** `97` (latest block at check: `#150650320`)  
**Mode:** Strictly read-only (`eth_chainId`, `eth_getTransactionByHash`, `eth_getTransactionReceipt`, `eth_getBlockByNumber`, `eth_getCode`, `eth_call`). Zero transactions, signatures, or file modifications to artifacts/contracts.

---

## Final Verdict: **`PASS`**

Every on-chain check independently matches the approved local artifact (`artifacts/contracts/VaultFactory.sol/VaultFactory.json`), pinned build-info (`6a7a1f40add5adacfd444ce7beecceec.json`), and Stage 1.5C prepared unsigned deployment transaction **to the single byte**.

---

## 1. Deployment Transaction & Receipt Verification

| Check | Live On-Chain Value | Expected Value | Status |
|---|---|---|---|
| Chain ID | `97` | `97` | **PASS** |
| Transaction Hash | `0x19c87b9aeea96b2a491e926a68a2ab4d747a21fe3060c30c8b6b11c2cd78cc46` | Same | **PASS** |
| Exists | `true` | `true` | **PASS** |
| Sender (`from`) | `0x96079047dFA1378A8f36837f119fd23cD9173F48` | Same (nonce `3`) | **PASS** |
| Destination (`to`) | `null` (contract creation) | `null` | **PASS** |
| Value | `0` (`0 tBNB`) | `0` | **PASS** |
| Input Data Size | `19,603` bytes | `19,603` bytes | **PASS** |
| Input Data SHA-256 | `a7ba6fb6502a2f9ecb727ae2adcefab8330cd285ba3ca40d18ac95eefd380c5e` | Same | **PASS** |
| Receipt Status | `1` (Success) | `1` | **PASS** |
| Deployed Contract Address | `0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94` | Same | **PASS** |
| Block Number | `150650091` (`2026-12-26T02:51:52.000Z`) | `150650091` | **PASS** |
| Gas Used | `4,198,402` | ~`4,232,890` (est.) | **PASS** |
| Effective Gas Price | `1.0 gwei` (`1,000,000,000` wei) | Live network fee | **PASS** |
| Total Fee Paid | `0.004198402 tBNB` | — | **RECORDED** |
| Explorer Links | [Tx](https://testnet.bscscan.com/tx/0x19c87b9aeea96b2a491e926a68a2ab4d747a21fe3060c30c8b6b11c2cd78cc46) · [Contract](https://testnet.bscscan.com/address/0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94) | — | — |

---

## 2. Artifact & Runtime Bytecode Comparison

- **Artifact `bytecode` SHA-256 (initcode):** `339d7777aec548985c5cff0033e34951db3e3b819d2bfc91b8d92313dd9280fb` — **EXACT MATCH** to pinned value.
- **Runtime Bytecode Size:** Live = `19,182` bytes | Artifact = `19,182` bytes.
- **Raw Comparison (`artifact.deployedBytecode` vs `eth_getCode`):**
  - Artifact raw SHA-256: `adae16aa74bffe8ebc8a909c42f27a1603863f3d8d13c5d47ed470f562b191ed`
  - Live runtime SHA-256: `2b8fd3c6a2af982d99aa7ffec30ca59452eb30e3c75606226d01c7a65ebfeb8c`
  - Raw byte difference: `60` bytes — strictly the 3 × 20-byte non-zero address bytes of `address public immutable token` (stored at 32-byte immutable slots reported by `build-info.output...immutableReferences`, id `52977`, offsets `113`, `335`, `853`).
- **Normalized Comparison (patching `immutable token = 0xbD875FBC6048461f703691793049Da082CeF9e78` into offsets `113`, `335`, `853`):**
  - Patched artifact SHA-256: `2b8fd3c6a2af982d99aa7ffec30ca59452eb30e3c75606226d01c7a65ebfeb8c`
  - Live runtime SHA-256: `2b8fd3c6a2af982d99aa7ffec30ca59452eb30e3c75606226d01c7a65ebfeb8c`
  - **Result: `EXACT MATCH` (`19,182 / 19,182` bytes, including Solidity metadata).**

---

## 3. Factory Configuration & Access-Control Verification

- **`VaultFactory.token()`:** `0xbD875FBC6048461f703691793049Da082CeF9e78` — **EXACT MATCH**
- **`VaultFactory.vaultCount()`:** `0`
- **`VaultFactory.vaultOf(0x96079047dFA1378A8f36837f119fd23cD9173F48)`:** `0x0000000000000000000000000000000000000000`
- **Exposed ABI Functions (6 total):** `createDefaultVault`, `createVault`, `token`, `vaultAt`, `vaultCount`, `vaultOf`
- **Exposed ABI Events (1 total):** `VaultCreated`
- **Ownership / Admin Roles:** **None.** Zero `owner`, `admin`, `pause`, `rescue`, `sweep`, or `upgrade` functions exist.

---

## 4. Live `cUSDCMock` Consistency Check

- **Address:** `0xbD875FBC6048461f703691793049Da082CeF9e78` (`212`-byte ERC-1967 proxy)
- **`decimals()`:** `6`
- **`confidentialProtocolId()`:** `10001`
- **`supportsInterface(0x4958f2a4)` (ERC-7984):** `true`
- **`rate()`:** `1`
- **`underlying()`:** `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` (`USDCMock`)

---

## 5. Discrepancies, Limitations & Next Steps

- **Discrepancies:** **None.**
- **Note on Gas Price:** Estimated fee in Stage 1.5C used `0.1 gwei` (`eth_gasPrice` at check time); actual mined effective gas price was `1.0 gwei` (`0.004198402 tBNB`), well inside the deployer's balance.
- **Not Yet Verified (Out of Scope for This Report):** BscScan Testnet source verification upload (using `artifacts/build-info/6a7a1f40add5adacfd444ce7beecceec.json`), creating a live `FamilyVault`, and executing live validations `VAL-T01`–`VAL-T04`.
- **Stage 2 Status:** **Not started.** Awaiting explicit authorization.
