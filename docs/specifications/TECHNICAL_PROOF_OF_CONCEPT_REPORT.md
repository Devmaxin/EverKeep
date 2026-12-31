# Technical Proof-of-Concept Report

**Report status:** Specification and research baseline prepared. No live contract deployment or transaction test has been performed as part of preparing this handoff. All POC items below are **NOT RUN** until the coding agent records reproducible evidence.

## 1. Confirmed from current documentation research

- OpenZeppelin ERC-7984 documentation describes confidential balances/transfers and callback-enabled transfer functions. `confidentialTransferAndCall` invokes `IERC7984Receiver.onConfidentialTransferReceived`; callback returns encrypted boolean. If false, the token attempts a refund. The deployed BNB testnet token must still be tested because documentation for a standard/reference implementation does not prove identical behaviour in a specific deployment. (OpenZeppelin ERC-7984 docs and API.)
- Current Zama SDK direction is `@zama-fhe/sdk` for core TypeScript and `@zama-fhe/react-sdk` for React integration, with `@tanstack/react-query` where required. Legacy `@zama-fhe/relayer-sdk` is deprecated according to current Zama SDK migration notice. Verify package versions and BNB chain support during Stage 0.
- Zama's recent BNB Chain materials direct developers to use BNB Smart Chain testnet for the hackathon and provide chain-specific token/protocol registry information. The exact BNB testnet token addresses must be taken from the BNB testnet registry, not an Ethereum Sepolia registry.

## 2. Not verified / mandatory experiments

| ID | Experiment | Status | Evidence required |
|---|---|---|---|
| POC-01 | Verify BNB testnet chain config and token addresses | NOT RUN | Official registry URL/commit, chain ID, address, bytecode hash, decimals, interface IDs |
| POC-02 | Verify USDCMock acquisition and wrapping | NOT RUN | Reproducible wallet transaction and resulting cUSDCMock balance handle/receipt |
| POC-03 | Verify cUSDCMock callback support | NOT RUN | Interface check and receiver callback trace |
| POC-04 | Verify callback false/revert refund semantics | NOT RUN | Sender/vault before-after state and transaction trace |
| POC-05 | Verify paused callback deposit rejection | NOT RUN | Callback rejected; no vault accounting/balance change; sender outcome recorded |
| POC-06 | Verify direct confidential transfer bypass behaviour | NOT RUN | Direct transfer test and exact resulting vault/token state |
| POC-07 | Verify callback encrypted amount usable for accounting | NOT RUN | ACL trace and tests for deposit split |
| POC-08 | Verify encrypted reserve split/conservation | NOT RUN | Unit/fuzz vectors, rounding and overflow analysis |
| POC-09 | Verify encrypted available-only withdrawal | NOT RUN | Underflow/cap tests and ACL evidence |
| POC-10 | Verify encrypted allocation validation | NOT RUN | Proof that nonzero and sum=10,000 checks are enforced without plaintext disclosure |
| POC-11 | Verify up to five confidential payouts | NOT RUN | End-to-end trace and gas/FHE metrics |
| POC-12 | Verify atomic payout rollback | NOT RUN | Deliberately failing recipient; no partial transfer or state mutation |
| POC-13 | Verify final beneficiary rounding remainder | NOT RUN | Test vectors with no residual dust |
| POC-14 | Verify EIP-712 relayed check-in | NOT RUN | Valid signature transaction and invalid/replay/domain tests |
| POC-15 | Verify direct check-in fallback | NOT RUN | Owner wallet transaction updates deadline |
| POC-16 | Verify deadline, late check-in and pause semantics | NOT RUN | Boundary tests around deadline and execution ordering |
| POC-17 | Verify FHE ACL/privacy | NOT RUN | Authorized/unauthorized decrypt tests and public-state inspection |
| POC-18 | Verify factory uniqueness | NOT RUN | Second create attempt rejected and mapping unchanged |

## 3. Decision gates

- **Funding architecture:** choose callback-driven accounting only after POC-03 through POC-08 pass. Otherwise stop and produce alternatives.
- **Allocation privacy:** if POC-10 cannot pass, do not expose plaintext allocation values. Escalate with options and trade-offs for product-owner approval.
- **Payout architecture:** do not implement succession until POC-11 through POC-13 prove atomicity and max-five feasibility.
- **Pause claim:** do not claim all transfers are blocked during deposit pause unless POC-05 and POC-06 establish it. Callback rejection alone may not prevent direct confidential transfers.
- **Recovery:** do not implement rescue/withdrawal admin powers to compensate for unsupported direct transfers.

## 4. Evidence format

For every POC record:
- exact repo commit;
- chain ID and RPC endpoint class (do not publish API secrets);
- contract address and bytecode hash;
- package/compiler versions;
- test command and output;
- transaction hashes;
- expected vs actual state;
- gas/FHE metrics;
- conclusion: PASS / FAIL / BLOCKED;
- follow-up issue if not PASS.

No item may be marked PASS from documentation alone when the requirement is runtime behaviour.
