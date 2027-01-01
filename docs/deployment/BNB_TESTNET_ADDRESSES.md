# BNB Smart Chain Testnet — Verified Contract Addresses

**Network:** BNB Smart Chain Testnet (`tBNB`)  
**Chain ID:** `97` (`0x61`)  
**Explorer:** `https://testnet.bscscan.com`  
**Primary RPC:** `https://bsc-testnet-dataseed.bnbchain.org`  
**Fallback RPC:** `https://bsc-testnet-rpc.publicnode.com`  
**Host Registry Source:** `https://raw.githubusercontent.com/zama-ai/protocol-registry/main/testnet.json` (`schema_version: 1`)

> **Testnet only.** All contracts listed below are mock/testnet deployments on BNB Smart Chain Testnet (Chain ID `97`). Never use mainnet or real-value assets.

---

## 1. Current Everkeep Application Deployments

| Contract | Address | Status | Details |
|---|---|---|---|
| **M7 `VaultFactory` (Current)** | `0x30a904308e8bd903E236E93B4E09342B0A09D08F` | **Active / Verified** | Deployed at block `150871573`. Enforces `900s` `checkInBySig` expiry cap. Exact-match source verified on BscScan (`Solidity v0.8.27+commit.40a35a09`, Cancun EVM, optimizer `200` runs, MIT). Verification package in `m7/`. |
| **Demo `FamilyVault` (Live)** | `0xb29d2b4b77795516a849da94a5fcdb1396ad18d4` | **Active** | `70%` protected reserve / `30%` available, `14d` interval, `7d` grace, two confirmed on-chain beneficiary slots. Succession has **not** been executed on this vault. |

### Historical / Deprecated Everkeep Deployment

| Contract | Address | Status | Notes |
|---|---|---|---|
| **Legacy `VaultFactory`** | `0x5f4AE696aC5ba2456B3F5BEAC07CB83eFa3d4B94` | **Obsolete — Do Not Use** | Lacks the `900s` `checkInBySig` expiry cap. Historical reference only. |

---

## 2. Primary Testnet Tokens

| Contract | Address | Registry Key | Verified Details | Status |
|---|---|---|---|---|
| **`USDCMock` (BEP-20 / ERC-20)** | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | `underlying_token` of `BNB_CONFIDENTIAL_USDC_MOCK` | `symbol()` = `USDCMock`, `decimals()` = `6`. Mock test token with no real value. | **Verified** |
| **`cUSDCMock` (ERC-7984 Proxy)** | `0xbD875FBC6048461f703691793049Da082CeF9e78` | `BNB_CONFIDENTIAL_USDC_MOCK` | `symbol()` = `cUSDCMock`, `decimals()` = `6`, `deployment_block` = `143691546`, `underlying()` = `USDCMock`, ERC-165 (`0x01ffc9a7`) & ERC-7984 (`0x4958f2a4`) supported. | **Verified** |
| **`cUSDCMock` Implementation (ERC-1967)** | `0xc2200ccdb8900a7678f0223528536332c2496795` | ERC-1967 impl slot | Implementation contract behind the `cUSDCMock` proxy (owner: `BNB_TESTNET_DAO`). | **Verified** |
| **Confidential Token Wrapper Registry** | `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` | `BNB_TOKEN_WRAPPER_REGISTRY` | Owner: `BNB_TESTNET_DAO`. | **Verified** |

---

## 3. Zama FHEVM Host Protocol Contracts (BSC Testnet)

Verified against the Zama protocol registry (`2026-12-22`, block `150029122`; LayerZero Endpoint v2 `0x6EDCE65403992e310A62460808c4b910D972f10f`, EID `40102`):

| Registry Key | Address | Type |
|---|---|---|
| `BNB_ACL_HOST` | `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` | `fhevm_acl` |
| `BNB_FHEVM_EXECUTOR` | `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08` | `fhevm_executor` |
| `BNB_HCU_LIMIT` | `0x7bDfa66E82659de3e47C6bc69E97B82f7142441E` | `fhevm_hcu_limit` |
| `BNB_INPUT_VERIFIER` | `0xDd378841F0125656b97818d9d371e1027Df4c424` | `fhevm_verifier` |
| `BNB_KMS_VERIFIER` | `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB` | `fhevm_kms_verifier` |
| `BNB_PROTOCOL_CONFIG` | `0xC320dd3d4e15D8E4c20dff42fE09Aa936A88b3ED` | `fhevm_protocol_config` |
| `BNB_HANDLE_ALLOWER` | `0x623BaB595de4493e0d3C9E5b18a16dD6C74A95aF` | `handle_allower` |
| `BNB_PAUSER_SET_HOST` | `0x50BE8E5f57bd7A8A22fEfd0340Bbe8b425A4a1A3` | `pauser_set` |
| `BNB_CONFIDENTIAL_BRIDGE` | `0x09564bb4558A45422e467050f7a5939468542FcD` | `fhevm_confidential_bridge` |
| `BNB_TESTNET_DAO` | `0xE3c1b892FfC56d7653c7F9c76Bc2D91AEe768d17` | `aragon_dao` |

> **Proxy note:** `cUSDCMock` is upgradeable by `BNB_TESTNET_DAO`. Everkeep treats external token implementation behavior as an external dependency.
