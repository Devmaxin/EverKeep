# Everkeep — Stage 0.75 Architectural Findings (BNB Testnet Integration)

**Date:** 2026-12-23  
**Scope:** Stage 0.75 Read-Only Investigation & Architectural Resolution before Stage 1  
**Target Chain:** BNB Smart Chain Testnet (`chainId = 97`, `0x61`)  
**Installed Contract Toolchain:** Hardhat `2.30.0`, Solidity `0.8.27`, `@fhevm/solidity@0.11.1`, `@fhevm/hardhat-plugin@0.4.2`, `@fhevm/host-contracts@0.10.0`, `@openzeppelin/confidential-contracts@0.5.3`, `ethers@6.18.0`

### Classification Legend
- **Verified:** Proven directly via live Chain-97 JSON-RPC queries, local Hardhat execution, or installed package source inspection.
- **Likely:** Strongly supported by bytecode/ABI selector matching and official documentation, awaiting live Chain-97 write-transaction confirmation.
- **Untested:** Not yet exercised by an automated test or live transaction.
- **Blocked:** Cannot execute live state-changing testnet validation until an external prerequisite (user-funded testnet wallet / stable npm network) is provided.

---

## 1. Custom BNB FHEVM Configuration

### Finding 1.1 — `ZamaEthereumConfig` Reverts on BNB Testnet (`Verified`)
- **Source Reference:** `node_modules/@fhevm/solidity/config/ZamaConfig.sol:17-27`.
- **Evidence:** `ZamaConfig.getEthereumCoprocessorConfig()` branches exclusively on `block.chainid == 1`, `11155111` (Sepolia), and `31337` (Hardhat), reverting with `ZamaProtocolUnsupported()` on `block.chainid == 97`.
- **Requirement:** Everkeep contracts must **not** inherit `ZamaEthereumConfig`.

### Finding 1.2 — Live BNB Testnet Host Contracts Cross-Verified Beyond Registry (`Verified`)
Rather than trusting `zama-ai/protocol-registry/main/testnet.json` alone, each live proxy on Chain ID `97` (`https://bsc-testnet-dataseed.bnbchain.org`) was interrogated for ERC-1967 implementation bytecode, `getVersion()`, internal cross-references, pause state, signer sets, and `@fhevm/solidity@0.11.1` (`Impl.sol` / `FHE.sol`) ABI selectors:

| Host Component | Proxy Address (Chain 97) | Live ERC-1967 Impl (Bytes) | Live `getVersion()` | Cross-References & State Verified via Live RPC | `@fhevm/solidity@0.11.1` Selector Match | Status |
|---|---|---|---|---|---|---|
| **ACL Host** (`BNB_ACL_HOST`) | `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` | `0x6F0148BFe0c2591cbA9B2A4629CB478821Ee9165` (`10,601` B) | `ACL v0.5.0` | `paused() == false`; `owner() == 0xE3c1b892FfC56d7653c7F9c76Bc2D91AEe768d17` (`BNB_TESTNET_DAO`); `getFHEVMExecutorAddress() == 0x24f6bBCd...`; `getPauserSetAddress() == 0x50BE8E5f...` | **9 / 9** `IACL` selectors present (`allow`, `allowTransient`, `allowForDecryption`, `isAllowed`, `isAllowedForDecryption`, `persistAllowed`, `isAccountDenied`, `cleanTransientStorage`, `multicall`) | **Verified** |
| **FHEVM Executor** (`BNB_FHEVM_EXECUTOR`) | `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08` | `0xe2A3b0d4B711972AF0bDf7C922843c6Bb85Ac784` (`22,363` B) | `FHEVMExecutor v0.6.0` | `getACLAddress() == 0x9Adac873...`; `getHCULimitAddress() == 0x7bDfa66E...`; `getInputVerifierAddress() == 0xDd378841...` | **18 / 18** `IFHEVMExecutor` selectors present (`fheAdd`, `fheSub`, `fheMul`, `fheDiv`, `fheRem`, `fheBitAnd`, `fheEq`, `fheGt`, `fheGe`, `fheLe`, `fheLt`, `fheMin`, `fheMax`, `fheIfThenElse`, `verifyInput`, `cast`, `trivialEncrypt`, `getInputVerifierAddress`) | **Verified** |
| **KMS Verifier** (`BNB_KMS_VERIFIER`) | `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB` | `0x9Ed4bEec34db589892AE7198C1fdE313d48D27cE` (`9,962` B) | `KMSVerifier v0.4.0` | **13 active KMS signers**, `getThreshold() == 7` (7-of-13); `eip712Domain() == ("Decryption", "1", chainId = 10901, verifyingContract = 0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478)` | **5 / 5** selectors present (`verifyDecryptionEIP712KMSSignatures(bytes32[],bytes,bytes)`, `eip712Domain()`, `getThreshold()`, `getKmsSigners()`, `isSigner(address)`) | **Verified** |
| **Input Verifier** (`BNB_INPUT_VERIFIER`) | `0xDd378841F0125656b97818d9d371e1027Df4c424` | `0x321335ff1EEB81D718D52CBC26708ec9eE29E211` (`11,242` B) | `InputVerifier v0.2.0` | **5 active Coprocessor signers**, `getThreshold() == 3` (3-of-5); `eip712Domain() == ("InputVerification", "1", chainId = 10901, verifyingContract = 0x483b9dE06E4E4C7D35CCf5837A1668487406D955)` | Called internally by `BNB_FHEVM_EXECUTOR` | **Verified** |
| **HCU Limit** (`BNB_HCU_LIMIT`) | `0x7bDfa66E82659de3e47C6bc69E97B82f7142441E` | `0x420e8C868e8B304807e3aee3c78b08c07acf0d58` (`23,326` B) | `HCULimit v0.5.0` | `getFHEVMExecutorAddress() == 0x24f6bBCd...`; `getMaxHCUPerTx() == 20,000,000`; `getMaxHCUDepthPerTx() == 5,000,000` | Called internally by `BNB_FHEVM_EXECUTOR` | **Verified** |
| **Confidential Protocol ID** | `cUSDCMock` (`0xbD875FBC...`) | `0xc2200ccd...` (`22,346` B) | ERC-7984 Wrapper | `cUSDCMock.confidentialProtocolId() == 10001` | Matches `uint256(10001)` | **Verified** |

- **Runtime Compatibility Verdict:** `@fhevm/solidity@0.11.1` on-chain call compatibility with live BSC Testnet host contracts (`ACL v0.5.0`, `FHEVMExecutor v0.6.0`, `KMSVerifier v0.4.0`) is **`Likely`** (32/32 selectors and cross-references **`Verified`**; actual state-changing call on Chain `97` remains **`Untested`** / **`Blocked`** without a funded wallet).

### Finding 1.3 — `@fhevm/hardhat-plugin@0.4.2` Rejects Chain ID `97` in `hre.fhevm` (`Verified`)
- **Source Reference:** `node_modules/@fhevm/hardhat-plugin/_cjs/internal/FhevmEnvironment.js:476-480, 573-575` and `fhevmTemp/@fhevm/solidity/config/ZamaConfig.sol:79-86`.
- **Two Critical Behaviors Discovered:**
  1. **Local Compilation Remapping (`chainId == 31337`):** During `hardhat compile`, `@fhevm/hardhat-plugin@0.4.2` generates `fhevmTemp/@fhevm/solidity/config/ZamaConfig.sol` to override `_getLocalConfig()`'s `KMSVerifierAddress` (`0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A`). Therefore, our custom Solidity base contract **must** call `ZamaConfig.getEthereumCoprocessorConfig()` and `ZamaConfig.getConfidentialProtocolId()` when `block.chainid == 31337` so local Hardhat FHEVM tests continue to work seamlessly.
  2. **Live Chain-97 Rejection in `hre.fhevm`:** Calling any `hre.fhevm.*` helper on `--network bscTestnet` (`chainId: 97`) throws `HardhatFhevmError: The current version of the fhevm hardhat plugin only supports the 'hardhat' network, 'localhost' hardhat node, anvil, sepolia or mainnet.`
     - **Required Separation:** Use Hardhat `ethers` (`--network bscTestnet`) **only** for contract compilation and standard EVM deployment/transactions, and use **`@zama-fhe/sdk@3.10.0` (`bscTestnet` preset from `@zama-fhe/sdk/chains`)** for all Chain-97 ciphertext encryption, input-proof generation, `userDecrypt`, and `publicDecrypt` calls.

### Required Solidity Implementation (`EverkeepBnbFhevmConfig.sol` — for Stage 1/2)
```solidity
abstract contract EverkeepBnbFhevmConfig {
    error UnsupportedChainId(uint256 chainId);

    address internal constant BNB_TESTNET_ACL = 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36;
    address internal constant BNB_TESTNET_EXECUTOR = 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08;
    address internal constant BNB_TESTNET_KMS_VERIFIER = 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB;
    uint256 internal constant BNB_TESTNET_PROTOCOL_ID = 10001;

    constructor() {
        if (block.chainid == 97) {
            FHE.setCoprocessor(
                CoprocessorConfig({
                    ACLAddress: BNB_TESTNET_ACL,
                    CoprocessorAddress: BNB_TESTNET_EXECUTOR,
                    KMSVerifierAddress: BNB_TESTNET_KMS_VERIFIER
                })
            );
        } else if (block.chainid == 31337) {
            // Preserves @fhevm/hardhat-plugin fhevmTemp local KMSVerifier injection
            FHE.setCoprocessor(ZamaConfig.getEthereumCoprocessorConfig());
        } else {
            revert UnsupportedChainId(block.chainid);
        }
    }

    function confidentialProtocolId() public view returns (uint256) {
        if (block.chainid == 97) return BNB_TESTNET_PROTOCOL_ID;
        if (block.chainid == 31337) return ZamaConfig.getConfidentialProtocolId();
        revert UnsupportedChainId(block.chainid);
    }
}
```

---

## 2. Real Confidential Funding (`USDCMock` → `cUSDCMock` → Vault)

### Finding 2.1 — `USDCMock` Has Permissionless Public `mint(address,uint256)` Capped at 1M Tokens/Call (`Verified`)
- **Contract:** `USDCMock` (`0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`), `name() == "USD Coin (Mock)"`, `decimals() == 6`.
- **Evidence:** Bytecode selector scan confirmed `mint(address,uint256)` (`0x40c10f19`) is present and `owner()` (`0x8da5cb5b`) is absent. Read-only `eth_call` static simulation from an unprivileged address (`0x1111111111111111111111111111111111111111`) **succeeded** for `1,000,000` (`1` USDCMock) and `1,000,000,000,000` (`1,000,000` USDCMock), and reverted with custom error `0x3a91f045` at `10,000,000,000,000` (`10,000,000` USDCMock).
- **Impact:** Users and validation scripts can mint test `USDCMock` directly from `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` without a custom faucet.

### Finding 2.2 — Exact End-to-End Real Funding Sequence & Input-Proof Context Binding (`Verified` locally / `Likely` on Chain 97 / `Blocked` pending wallet)
- **Source Reference:** `@openzeppelin/confidential-contracts@0.5.3` `ERC7984ERC20Wrapper.sol:82-91` & `ERC7984.sol:149-156, 268-284`.
- **Exact 4-Step Flow on Chain ID `97`:**
  1. **Mint underlying:** `USDCMock.mint(ownerEOA, amount)` (`amount <= 1_000_000 * 10^6`).
  2. **Approve wrapper:** `USDCMock.approve(cUSDCMock, amount)`.
  3. **Wrap 1:1 (`rate() == 1` verified live):** `cUSDCMock.wrap(ownerEOA, amount)` → mints `euint64(amount)` `cUSDCMock` and grants persistent `FHE.allow(balanceHandle, ownerEOA)`.
  4. **Encrypt & Callback-Transfer:**
     - **CRITICAL Proof Context Rule (`Verified`):** Encrypted `uint64` input proof **must** bind `(contractAddress = cUSDCMock [0xbD875FBC6048461f703691793049Da082CeF9e78], userAddress = ownerEOA)` — **not** `vaultAddress` — because `cUSDCMock` is the contract calling `FHE.fromExternal(encryptedAmount, inputProof)` (`Impl.sol:672` passes `address(this)` and `msg.sender` to `FHEVMExecutor.verifyInput`). Binding to `vaultAddress` will revert in `InputVerifier`!
     - Submit `cUSDCMock["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](vaultAddress, handle, inputProof, data)`.
- **Exact Requirements for Live Execution (`Blocked`):**
  - **Wallet:** Dedicated testnet-only EOA configured via local untracked `.env` (never pasted into chat).
  - **Gas:** **`~0.05 tBNB`** on Chain ID `97` (sufficient for minimal receiver deploy + mint + approve + wrap + accepted callback + paused-revert callback).
  - **SDK & Relayer:** `@zama-fhe/sdk@3.10.0` installed on a stable network connection, communicating with Zama's shared hosted Testnet Relayer (`https://relayer.testnet.zama.org` via `bscTestnet` chain preset; no API key required on testnet — live relayer round-trip currently **`Untested`**).

---

## 3. Encrypted Beneficiary Validation (Two-Step Proposal & Confirmation)

### Finding 3.1 — Cryptographic Proof Lifecycle & Attack Mitigations (`Verified` in Solidity source; KMS round-trip `Untested`)
- **Source Reference:** `@fhevm/solidity@0.11.1/lib/FHE.sol:9495-9719`, `@fhevm/host-contracts@0.10.0/contracts/KMSVerifier.sol:57-124`, `@zama-fhe/relayer-sdk/lib/node.d.ts` (`PublicDecryptResults`).

| Question | Verified Mechanism & Required Contract Guard | Status |
|---|---|---|
| **How is the KMS proof generated?** | 1. `proposeBeneficiaries(...)` computes `ebool isValid = allNonZero && (sum == 10_000)` over encrypted `euint16` BPS handles and calls `FHE.makePubliclyDecryptable(isValid)` (`ACL.allowForDecryption([handle])`).<br>2. Off-chain client calls `publicDecrypt([validityHandle])` on `@zama-fhe/sdk` (or `fhevm.publicDecrypt([validityHandle])` in Hardhat mock).<br>3. On Chain `97`, at least **7 of 13** registered KMS signers sign EIP-712 `PublicDecryptVerification(bytes32[] ctHandles, bytes decryptedResult, bytes extraData)` under domain `("Decryption", "1", chainId = 10901, verifyingContract = 0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478)`. | **Verified** (on-chain domain & threshold) / **Untested** (live proof call) |
| **How is the proof submitted?** | Caller submits `confirmBeneficiaries(uint64 expectedProposalId, bytes calldata abiEncodedCleartexts, bytes calldata decryptionProof)` where `abiEncodedCleartexts` is `32`-byte `abi.encode(bool)` and `decryptionProof` is `uint8(numSigners) \|\| (65B * numSigners) \|\| extraData` (`1 + 65*7 + extraData >= 456` bytes on Chain `97`). | **Verified** |
| **How does `FHE.checkSignatures` validate it?** | `FHE.checkSignatures(handlesList, abiEncodedCleartexts, decryptionProof)` calls `IKMSVerifier(KMSVerifierAddress).verifyDecryptionEIP712KMSSignatures(...)`, caches verification in transient storage (`TSTORE`), and emits `PublicDecryptionVerified(handlesList, abiEncodedCleartexts)` (making it non-`view`). | **Verified** |
| **How are outdated or replayed proposals rejected?** | 1. Store monotonic `uint64 public proposalId` incremented on every `proposeBeneficiaries` call.<br>2. Require `_pendingProposal.exists && expectedProposalId == proposalId` (`StaleProposal`).<br>3. **Construct `handlesList[0] = ebool.unwrap(_pendingProposal.validityHandle)` strictly from contract storage — NEVER from calldata.** Because KMS signatures sign `keccak256(abi.encodePacked(ctHandles))`, a proof generated for an older proposal's handle will cryptographically fail `FHE.checkSignatures` against the current `_pendingProposal.validityHandle`.<br>4. Set `_pendingProposal.exists = false` immediately on confirmation (single-use).<br>5. Freeze all proposal/confirmation functions once `lifecycle == Executed`. | **Verified** (design invariant) / **Untested** (test required) |
| **How are invalid proofs & invalid allocations rejected?** | - **Forged / corrupted / insufficient signatures:** `BNB_KMS_VERIFIER` reverts with `EmptyDecryptionProof`, `DeserializingDecryptionProofFail`, `KMSZeroSignature`, `KMSSignatureThresholdNotReached`, `KMSInvalidSigner`, or `InvalidKMSSignatures`.<br>- **Valid KMS proof of an INVALID allocation (`isValid == false`, e.g., zero BPS or `sum != 10,000`):** `FHE.checkSignatures` succeeds (proving the boolean really is `false`), so `confirmBeneficiaries` **must** assert `require(abiEncodedCleartexts.length == 32 && abi.decode(abiEncodedCleartexts, (bool)), InvalidAllocations())` (reverting so active beneficiaries remain unchanged!). | **Verified** (source logic) / **Untested** (end-to-end proof test required) |

---

## 4. Five-Beneficiary HCU Limit & Fifth-Recipient Failure

### Finding 4.1 — Exact Worst-Case HCU & Sequential-Depth Budget for 5 Beneficiaries (`Verified` locally / `Likely` on Chain 97)
- **Live Chain-97 Caps (`Verified` via `BNB_HCU_LIMIT` `0x7bDfa66E82659de3e47C6bc69E97B82f7142441E`):**
  - `getMaxHCUPerTx() == 20,000,000` HCU
  - `getMaxHCUDepthPerTx() == 5,000,000` HCU
- **Worst-Case Operation Breakdown (5 beneficiaries, all recipient balances already initialized, `total = token.confidentialBalanceOf(address(this))` with initial depth `0`):**

| Step | Count | Per-Step Global HCU (`v0.1.0` table) | Total Global HCU | Critical-Path Sequential Depth (`D`) |
|---|---:|---:|---:|---:|
| `total128 = asEuint128(total)` (`Cast`) | 1 | `32` | `32` | `32` |
| Non-final shares `i = 0..3`: `asEuint128(bps)` (`32`) + `FHE.mul(total128, bps128)` (`1,686,000`) + `FHE.div(..., 10000)` (`1,225,000`) + `asEuint64` (`32`) | 4 | `2,911,064` | `11,644,256` | `2,911,064` *(all 4 run in parallel off `total128`!)* |
| Sum of 4 shares (linear: 4 `add64`; **binary tree `(s0+s1)+(s2+s3)`: 3 `add64`, depth 2**) | 3 | `162,000` | `486,000` | `3,235,064` *(binary tree; vs `3,559,064` linear)* |
| Final remainder `share_4 = FHE.sub(total, sum4)` | 1 | `162,000` | `162,000` | `3,397,064` *(binary tree; vs `3,721,064` linear)* |
| 5 × `ERC7984._update(vault, b_i, share_i)`: `ge64` (`152,000`) + `sub64` (`162,000`) + `select64` (`55,000`) [chains `vaultBal` `+217,000`/transfer] + `asEuint64(0)` (`32`) + `select64` (`55,000`) + `add64` (`162,000`) [`+369,000` on final recipient] | 5 | `586,032` | `2,930,160` | `vaultBal_4 = 2,911,064 + 4*217,000 = 3,779,064`<br>`recipBal'_4 = max(3,779,064, 3,397,064) + 369,000 =` **`4,148,064`** |
| Zero vault buckets (`2 × TrivialEncrypt(0)`) | 2 | `32` | `64` | `32` |
| **TOTAL (5 Beneficiaries)** | — | — | **`15,222,512` / `20,000,000` (`76.1%`)** | **`4,148,064` / `5,000,000` (`83.0%`)** |

- **Safety Margin Assessment:**
  - **Global HCU headroom:** **`4,777,488` HCU (`23.9%`)** (`Verified` against `@fhevm/host-contracts@0.10.0` weights).
  - **Sequential-depth headroom:** **`851,936` HCU (`17.0%`)** (`Verified` locally). Moreover, opcode constant inspection of live `HCULimit v0.5.0` (`0x420e8C868e8B304807e3aee3c78b08c07acf0d58`) indicates non-scalar `Uint128` `FheMul` dropped from `1,686,000` to `1,311,000` (`Likely`, saving an additional `1,500,000` global HCU and `375,000` sequential depth on Chain `97`, awaiting live tx confirmation).
  - **Hard Design Constraints Derived from This Margin:**
    1. **5 beneficiaries is the strict single-transaction ceiling** (a 6th beneficiary would add `~3.5M` global HCU and `+217,000` depth, dangerously eroding safety margin).
    2. **`executeSuccession()` MUST NOT perform `euint128` reserve-split reconciliation inline** (doing so would add `+2,911,000` sequential depth on `total`, pushing total depth above `7.0M > 5.0M` and reverting with `HCUTransactionDepthLimitExceeded()`!).
    3. **Use `total = token.confidentialBalanceOf(address(this))` (`D = 0`) and binary-tree share summation `(s0 + s1) + (s2 + s3)`** to preserve maximum depth margin.

### Finding 4.2 — Fifth-Recipient Failure & Atomic Rollback Semantics (`Verified` in OZ source / `Untested` in POC suite)
- **Source Reference:** `ERC7984.sol:121-124, 243-247, 290-320`.
- **Important Security Property (`Verified`):** Because `executeSuccession()` calls `token.confidentialTransfer(recipient, share)` (and **not** `confidentialTransferAndCall`), `ERC7984` executes **zero external calls to `recipient`**. A malicious contract beneficiary **cannot** revert or re-enter `executeSuccession()` to DoS payouts for other beneficiaries!
- **Remaining Failure Vectors on the 5th Transfer:**
  1. `recipient == address(0)` → reverts with `ERC7984InvalidReceiver(address(0))` (blocked by `proposeBeneficiaries` validation; ideal trigger for testing 5th-transfer rollback in unit tests).
  2. `ACL.isAccountDenied(recipient)` (`SenderDenied`) if an address is blocklisted on `BNB_ACL_HOST`, or `BNB_ACL_HOST` is paused (`EnforcedPause`), or HCU cap exceeded.
  3. On any revert during transfer #5, EVM atomicity rolls back transfers #1–#4, all `ACL` storage changes, and `FamilyVault.lifecycle = Executed`, leaving the vault `Active`. An explicit 5th-recipient revert test (`VAL-L03`) is required before Stage 1 sign-off.

---

## 5. Direct Confidential Transfer and Accounting

### Finding 5.1 — `ERC7984` Grants Persistent Balance ACL on Direct Transfers (`Verified` in OZ `0.5.3` / `Likely` on Live `cUSDCMock`)
- **Source Reference:** `node_modules/@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol:313-317`:
  ```solidity
  ptr = FHE.add(_balances[to], transferred);
  FHE.allowThis(ptr);
  FHE.allow(ptr, to);
  _balances[to] = ptr;
  ```
- **Evidence:** Even when a sender calls ordinary `confidentialTransfer(vault, encAmt, proof)` (bypassing `onConfidentialTransferReceived` and `depositsPaused`, as proven in `POC-03`), `ERC7984._update` grants `vault` (`to`) persistent FHE ACL permission on `_balances[vault]`. Consequently, `FamilyVault` can read and compute on `token.confidentialBalanceOf(address(this))` at any time without external ACL assistance.

### Finding 5.2 — Recommended Non-Custodial Two-Mechanism Reconciliation Architecture
We reject three flawed alternatives:
- *Rejected A (Ignore direct transfers):* Permanently locks unsolicited/accidental direct sends inside the contract after `Executed`.
- *Rejected B (Owner/admin "rescue unaccounted tokens" function):* Creates a custody/reserve-bypass loophole — an owner could deliberately use direct `confidentialTransfer` + rescue to withdraw `100%` and evade the `10%–90%` protected-reserve rule.
- *Rejected C (Inline reserve split inside `executeSuccession`):* Breaches the `5,000,000` sequential HCU depth limit (`HCUTransactionDepthLimitExceeded()`).

**Recommended Defensible Architecture:**
1. **Explicit `reconcileDirectDeposits()` (owner-only, requires `lifecycle == Active && !depositsPaused`):**
   - Reads `euint64 actual = token.confidentialBalanceOf(address(this))` (no-op if `!FHE.isInitialized(actual)`).
   - Computes `euint64 accounted = FHE.add(_protectedBalance, _availableBalance)`.
   - Safely computes encrypted surplus via `FHESafeMath.tryDecrease(actual, accounted)` → `euint64 surplus = FHE.select(hasSurplus, diff, FHE.asEuint64(0))` (never underflows).
   - Applies the **exact active `reserveBps` split** (`P_add = floor(surplus * reserveBps / 10_000)` via `euint128`, `A_add = surplus - P_add`), adds them to `_protectedBalance` and `_availableBalance`, grants `allowThis` + `allow(..., owner)`, and emits `DirectDepositsReconciled()` (no amounts).
2. **Total-Balance Sweep in `executeSuccession()`:**
   - Reads **`euint64 total = token.confidentialBalanceOf(address(this))`** directly (`D(total) == 0`) rather than `_protectedBalance + _availableBalance`, zeroes both accounting buckets, and distributes `100%` of `total` atomically across the `1..5` beneficiaries.

**Evaluation Across Required Dimensions:**
- **Protected balances:** Strictly protected; reconciling direct transfers locks `reserveBps` into `_protectedBalance`, closing any reserve-evasion loophole.
- **Available balances:** Only receives `(100% - reserveBps)` of reconciled direct transfers when `Active && !depositsPaused`; `withdrawAvailable` remains strictly capped by `_availableBalance`.
- **Reserve calculations:** Exact conservation (`P_add + A_add == surplus`) with `euint128` overflow safety. *Documented nuance:* Because direct transfers do not invoke the vault at send time, `reconcileDirectDeposits()` applies `reserveBps` as of reconciliation time (already-accounted prior deposits are never recalculated).
- **Deposit pause:** Callback deposits revert atomically when `depositsPaused == true`. Unsolicited direct transfers cannot be blocked in `cUSDCMock`, **but** `reconcileDirectDeposits()` reverts while `depositsPaused == true`, keeping unsolicited transfers **quarantined and non-withdrawable** until deposits are unpaused.
- **Succession:** Sweeps `100%` of `token.confidentialBalanceOf(address(this))` (including any unreconciled or paused direct transfers) to beneficiaries with zero stranded funds and `162,000` **lower** sequential HCU depth.
- **Recovery of unsolicited funds:** Zero admin/operator custody. Accidental **owner** self-transfers are safely absorbed into the vault's normal `(protected, available)` rules via `reconcileDirectDeposits()` (and `100%` goes to the owner's designated beneficiaries upon succession). Arbitrary **third-party** unsolicited sends are non-refundable by design (preventing unauthenticated withdrawal backdoors) and must be disclosed in UI/docs.

---

## 7. Stage 0.75 Phase A Execution Update (Local Hardhat — `52/52` Tests)

> **Scope note:** All Phase A tests ran on local Hardhat (`chainId == 31337`) with real `@fhevm/host-contracts@0.10.0` (`ACL`, `FHEVMExecutor`, `HCULimit`, `InputVerifier`) and in-memory `@fhevm/mock-utils@0.4.2` TFHE/KMS emulation. **Live BSC Testnet (`chainId == 97`) write transactions remain `Blocked` pending Phase B approval and a user-funded testnet wallet.** Mainnet is out of scope for the hackathon.

### Actual Measured HCU Profile (`fhevm.computeTransactionHCU(receipt)`)

| Operation | Global HCU (`20,000,000` cap) | Global Margin | Sequential Depth (`5,000,000` cap) | Depth Margin | Gas Used |
|---|---:|---:|---:|---:|---:|
| `callback deposit (euint128 split)` | `3,796,224` (`19.0%`) | `81.0%` | `2,452,064` (`49.0%`) | `51.0%` | `909,010` |
| `direct confidentialTransfer (token only)` | `586,032` (`2.9%`) | `97.1%` | `369,000` (`7.4%`) | `92.6%` | `386,888` |
| `reconcileDirectDeposits` | `2,938,096` (`14.7%`) | `85.3%` | `2,624,064` (`52.5%`) | `47.5%` | `294,052` |
| `withdrawAvailable` | `952,064` (`4.8%`) | `95.2%` | `573,000` (`11.5%`) | `88.5%` | `520,250` |
| `executeSuccession` (`n=1`) | `748,192` (`3.7%`) | `96.3%` | `531,032` (`10.6%`) | `89.4%` | `436,944` |
| `executeSuccession` (`n=2`) | `4,245,288` (`21.2%`) | `78.8%` | `3,497,064` (`69.9%`) | `30.1%` | `765,117` |
| `executeSuccession` (`n=3`) | `7,904,416` (`39.5%`) | `60.5%` | `3,714,064` (`74.3%`) | `25.7%` | `1,110,612` |
| `executeSuccession` (`n=4`) | `11,563,544` (`57.8%`) | `42.2%` | `3,931,064` (`78.6%`) | `21.4%` | `1,456,361` |
| `executeSuccession` (`n=5`, uninit balances) | `15,222,672` (`76.1%`) | `23.9%` | `4,148,064` (`83.0%`) | `17.0%` | `1,801,443` |
| **`executeSuccession` (`n=5`, worst-case pre-init, `~1.8e16`)** | **`15,222,512` (`76.1%`)** | **`4,777,488` (`23.9%`)** | **`4,148,064` (`83.0%`)** | **`851,936` (`17.0%`)** | **`1,689,833`** |

The measured `n=5` figures (`15,222,512` global / `4,148,064` depth) match our theoretical DAG calculation to the exact HCU.

### Additional Key Phase A Verifications & Mocked Boundaries
- **`VAL-L01` (`Verified` locally):** `EverkeepBnbFhevmConfig` resolves Chain `97` to the verified BNB Testnet hosts + `protocolId = 10001`, Chain `31337` to local Zama config, and reverts with `UnsupportedChainId` on `0, 1, 56, 11155111, 31338, 9999999`.
- **`VAL-L02` (`Verified` locally with mock KMS):** All two-step proposal checks passed — valid confirmation, corrupted/empty/forged proofs, forging `true` on invalid allocation, stale `proposalId`, cross-proposal proof reuse, consumed proposal replay, `sum=9999`, `sum=10001`, zero BPS, **`uint16` wrap attack (`sum = 10000 + 65536`)** caught by `euint32` accumulator, `>5`/zero/duplicate addresses, owner-only guards, and non-public individual BPS handles.
- **`VAL-L03` (`Verified` locally):** Exact zero-dust conservation for `n=1..5`, worst-case `~1.8e16` `euint128` widening, and deliberate 5th-recipient token-level revert rolling back transfers #1–#4 and vault state cleanly (with clean retry once unblocked). *Note:* Contract-recipient payout behavior remains `Untested` dynamically (source-verified no hook in `ERC7984._transfer`).
- **`VAL-L04` (`Verified` locally):** Direct transfer bypass, `reconcileDirectDeposits` reserve split & idempotency, pause quarantine, **encrypted deficit safety** (`actual < accounted` never wraps/corrupts accounting; subsequent surplus nets cleanly), **withdrawal during deficit debits only `sent` returned by token**, succession sweeping unreconciled direct sends, reserve-evasion resistance, and ABI static check (only `withdrawAvailable` and `executeSuccession` move tokens out).
- **`VAL-L05` (`Verified` locally):** Direct + EIP-712 relayed check-ins, wrong signer/action/vault/chain/nonce/expiry rejections, late check-in during grace & post-deadline, exact `deadline-1` vs `deadline` boundary, `successionPaused` overdue-unpause immediacy, Race A & Race B ordering, pause independence, and schedule recalculation from `lastCheckIn`.
- **Tooling note:** `@fhevm/hardhat-plugin@0.4.2` has an error-formatting assertion bug (`FhevmProviderExtender._handleEthSendTransaction:114`) on reverted `eth_sendTransaction` calls on the `hardhat` network; those two `NotOwner` assertions use `.staticCall`.
- **Log:** Complete raw test output saved in `docs/verification/PHASE_A_TEST_LOG.txt`.


| Capability / Edge Case | Spec Reference | Current POC Status | Action Needed |
|---|---|---|---|
| Relayer EIP-712 `checkInBySig`, nonce increment, replay, wrong signer, expired sig | `CHECKIN_AND_SUCCESSION_SPEC.md` §2–§4 | **Verified** (`03_checkin_and_factory.test.ts`) | Carry into production test suite |
| Direct `checkIn()` fallback, late check-in before execution, post-`Executed` revert | `CHECKIN_AND_SUCCESSION_SPEC.md` §2 | **Verified** (`03_checkin_and_factory.test.ts`) | Also assert `checkInBySig` reverts post-`Executed` & pre-`Active` |
| Cross-vault (`verifyingContract`) & cross-chain (`chainId`) EIP-712 signature replay rejection | `SMART_CONTRACT_SPEC.md` §7 | **Untested** | Add `VAL-L05` local test |
| Wrong `action` discriminator signature rejection | `CHECKIN_AND_SUCCESSION_SPEC.md` §3 | **Untested** | Add `VAL-L05` local test |
| Interval/grace update recalculates `deadline` from `lastCheckIn` (not `block.timestamp`) | `PRODUCT_REQUIREMENTS.md` §4.4 | **Untested** | Add `VAL-L05` local test |
| Exact `deadline - 1` revert vs `block.timestamp == deadline` eligibility | `SMART_CONTRACT_SPEC.md` §2 Inv. 12 | **Untested** | Add `VAL-L05` local test |
| `successionPaused` blocks execution while deadline advances; unpausing overdue vault makes execution immediately eligible | `PRODUCT_REQUIREMENTS.md` §4.5 | **Untested** | Add `VAL-L05` local test |
| Independence of `depositsPaused`, `withdrawalsPaused`, and `successionPaused` | `PRODUCT_REQUIREMENTS.md` §7 | **Untested** | Add `VAL-L05` local test |
| Race ordering: late check-in mined first blocks succession vs succession mined first freezes late check-in | `CHECKIN_AND_SUCCESSION_SPEC.md` §6 | **Untested** | Add `VAL-L05` local test |
| Integrated unprivileged keeper calling `executeSuccession()` → 5 confidential `cUSDCMock` payouts | `SMART_CONTRACT_SPEC.md` §9 | **Untested** (tested separately in `POC-06` & `POC-07`) | Add `VAL-L05` local + `VAL-T04` live testnet test |
