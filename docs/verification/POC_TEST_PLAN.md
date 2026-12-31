# Everkeep — Technical POC Test Plan (Stage 0.5)

**Scope:** Isolated technical proofs only. No production `FamilyVault` or `VaultFactory` implementation is authorized in Stage 0.5.

## Execution Environment Strategy

- **Live read-only verification:** Direct JSON-RPC calls against BNB Smart Chain Testnet (Chain ID `97`) to verify registry contract addresses, bytecode existence, decimals, `underlying()`, and ERC-165/ERC-7984 interface support.
- **Local FHEVM unit/integration harness:** Hardhat + `@fhevm/hardhat-plugin` + `@fhevm/solidity` + `@openzeppelin/confidential-contracts` executing against Hardhat's FHEVM mock environment for reproducible, deterministic verification of FHE arithmetic, ACLs, callback flows, allocation validation, multi-recipient distribution, EIP-712 check-in authorization, and factory uniqueness.
- **Live testnet write-transaction tests:** Require a dedicated, user-funded testnet-only wallet (`tBNB` + `USDCMock` wrapped to `cUSDCMock`). No private keys may be pasted into chat or committed to Git. Live write tests not executed in this session must be explicitly marked `BLOCKED` (awaiting funded testnet wallet) rather than `PASS`.

## POC Matrix

| POC ID | Objective | Environment | Key Assertions |
|---|---|---|---|
| **POC-01** | FHEVM Environment | Hardhat + `@fhevm/hardhat-plugin` | Compile succeeds; `ebool`, `euint64`, `euint128` ops work; encrypted input/proof ingestion works; `FHE.allowThis`/`FHE.allow`/`FHE.allowTransient` enforce ACL boundaries. |
| **POC-02** | Confidential Token Integration | Live BSC Testnet RPC + Local ERC-7984 Harness | Registry matches live Chain ID `97` bytecode for `USDCMock`, `cUSDCMock`, and Zama host contracts; decimals = 6; `underlying()` matches; `confidentialTransfer` and encrypted balance handle access work. |
| **POC-03** | Callback Funding | Local ERC-7984 Harness (Live Testnet `BLOCKED` without wallet) | `confidentialTransferAndCall` invokes `onConfidentialTransferReceived`; accepts when active; `revert` rolls back atomically; encrypted `false` triggers best-effort refund; ordinary `confidentialTransfer` bypasses callback. |
| **POC-04** | Encrypted Accounting | Local Hardhat FHEVM | `P = floor(D * R / 10_000)` and `A = D - P` using `euint128` intermediate arithmetic; overflow avoided for large `euint64` values; conservation `P + A == D`; reserve changes apply to future deposits only; withdrawal capped to `availableBalance` without touching `protectedBalance`. |
| **POC-05** | Beneficiary Allocation Validation | Local Hardhat FHEVM | Encrypted `euint16`/`euint64` BPS allocations; check `allNonZero && sum == 10_000` in ciphertext; evaluate async single-bit `FHE.makePubliclyDecryptable` + KMS signature check (or local decrypt verification) without exposing individual allocations. |
| **POC-06** | Confidential Distribution | Local Hardhat FHEVM | Up to 5 recipients in one atomic tx; final recipient gets remainder (no dust); failing recipient reverts all prior transfers and state changes; measure gas and check HCU complexity observations. |
| **POC-07** | Check-in Authorization | Local Hardhat | EIP-712 domain binds name/version/chainId/verifyingContract; valid relayer `checkInBySig` updates deadline & increments nonce; rejects replay, wrong chain/vault/signer, expired sig, stale nonce; direct `checkIn()` fallback works; late check-in accepted before execution, rejected after. |
| **POC-08** | Factory & Ownership | Local Hardhat | Minimal factory deploys one contract per owner, records `vaultOf[owner]`, reverts second deployment attempt, and leaves mapping unchanged. |

## Classification Rules

- **PASS:** Demonstrated by reproducible command/test output or live RPC response.
- **FAIL:** Executed and did not meet the requirement.
- **BLOCKED:** Cannot execute due to missing funded wallet, network, or external dependency.
- **DOCUMENTED ONLY:** Supported by official docs, not yet runtime-tested.
