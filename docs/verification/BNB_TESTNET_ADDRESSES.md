# BNB Smart Chain Testnet — Verified Contract Addresses

**Verification Date:** 2026-12-22  
**Authoritative Registry Source:** `https://raw.githubusercontent.com/zama-ai/protocol-registry/main/testnet.json` (`schema_version: 1`)  
**RPC Used for Verification:** `https://bsc-testnet-dataseed.bnbchain.org`  
**Verified Chain ID:** `97` (`0x61`)  
**Latest Block at Check:** `150029122` (`0x8f14342`)  
**Explorer:** `https://testnet.bscscan.com`  
**LayerZero Endpoint (v2):** `0x6EDCE65403992e310A62460808c4b910D972f10f` (Endpoint ID `40102`)

> **Testnet only.** All contracts below are mock/testnet deployments on BNB Smart Chain Testnet (Chain ID 97). Never use mainnet or real-value assets.

## Primary Application Tokens

| Contract | Address | Registry Key | Bytecode Bytes | Verified Details | Status |
|---|---|---|---|---|---|
| **USDCMock** (ERC-20 / BEP-20) | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | Referenced as `underlying_token` of `BNB_CONFIDENTIAL_USDC_MOCK` | `4482` | `symbol()` = `USDCMock`, `decimals()` = `6`, `totalSupply()` = `0x930e5aff0d15` (`161,689,869.782293` mock USDC) | **VERIFIED** |
| **cUSDCMock** (ERC-7984 Proxy) | `0xbD875FBC6048461f703691793049Da082CeF9e78` | `BNB_CONFIDENTIAL_USDC_MOCK` | `212` (proxy) | `symbol()` = `cUSDCMock`, `decimals()` = `6`, `deployment_block` = `143691546`, `underlying()` = `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`, `supportsInterface(ERC165 0x01ffc9a7)` = `true`, `supportsInterface(ERC7984 0x4958f2a4)` = `true` | **VERIFIED** |
| **cUSDCMock Implementation** (ERC-1967 slot) | `0xc2200ccdb8900a7678f0223528536332c2496795` | ERC-1967 impl slot of `cUSDCMock` | `22346` | Non-empty implementation contract behind proxy | **VERIFIED** |
| **Confidential Token Wrapper Registry** | `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` | `BNB_TOKEN_WRAPPER_REGISTRY` | `176` | Owner: `BNB_TESTNET_DAO` (`0xE3c1b892FfC56d7653c7F9c76Bc2D91AEe768d17`) | **VERIFIED** |

## Zama FHEVM Host Protocol Contracts (BSC Testnet)

| Registry Key | Address | Type | Source Verified (Registry) | Live Bytecode Bytes |
|---|---|---|---|---|
| `BNB_ACL_HOST` | `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` | `fhevm_acl` | `true` | `170` |
| `BNB_FHEVM_EXECUTOR` | `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08` | `fhevm_executor` | `true` | `170` |
| `BNB_HCU_LIMIT` | `0x7bDfa66E82659de3e47C6bc69E97B82f7142441E` | `fhevm_hcu_limit` | `true` | `170` |
| `BNB_INPUT_VERIFIER` | `0xDd378841F0125656b97818d9d371e1027Df4c424` | `fhevm_verifier` | `true` | Not separately queried |
| `BNB_KMS_VERIFIER` | `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB` | `fhevm_kms_verifier` | `true` | Not separately queried |
| `BNB_PROTOCOL_CONFIG` | `0xC320dd3d4e15D8E4c20dff42fE09Aa936A88b3ED` | `fhevm_protocol_config` | `true` | Not separately queried |
| `BNB_HANDLE_ALLOWER` | `0x623BaB595de4493e0d3C9E5b18a16dD6C74A95aF` | `handle_allower` | N/A | Not separately queried |
| `BNB_PAUSER_SET_HOST` | `0x50BE8E5f57bd7A8A22fEfd0340Bbe8b425A4a1A3` | `pauser_set` | `true` | Not separately queried |
| `BNB_CONFIDENTIAL_BRIDGE` | `0x09564bb4558A45422e467050f7a5939468542FcD` | `fhevm_confidential_bridge` | `true` | Not separately queried |
| `BNB_TESTNET_DAO` | `0xE3c1b892FfC56d7653c7F9c76Bc2D91AEe768d17` | `aragon_dao` | N/A | Governance owner of `BNB_ACL_HOST` & `cUSDCMock` |

## Discrepancy Check
- **Registry vs. Live RPC:** **MATCH.** Chain ID (`97`), `cUSDCMock` address, `underlying()` mapping, decimals (`6`), and ERC-7984 interface support all agree between the official registry and live BSC Testnet RPC.
- **Note on proxy architecture:** `cUSDCMock` is deployed behind an ERC-1967 proxy (`212` bytes pointing to a `22,346`-byte implementation). Because the owner is `BNB_TESTNET_DAO`, the implementation is upgradeable by governance; Everkeep must treat token behavior as an external dependency.
