# Smart Contract Specification

## 1. Contract set

### `VaultFactory`
Responsibilities:
- Deploy one dedicated vault contract per owner.
- Enforce `vaultOf[owner] == address(0)` before creation.
- Store owner-to-vault mapping and emit `VaultCreated(owner, vault)`.
- Expose read-only lookup and possibly deterministic deployment if justified.
- No owner/admin function to replace vault logic or redirect assets.

### `FamilyVault`
Immutable configuration:
- `owner`
- `factory`
- approved `IERC7984` token address (`cUSDCMock`)
- chain/environment assumptions encoded by deployment config and checked offchain

Mutable state:
- lifecycle state: `Created`, `Active`, `Executed` (do not allow transitions backwards from Executed)
- pause flags: deposits, withdrawals, succession
- check-in interval, grace period, last successful check-in, computed deadline
- reserve BPS for future deposits
- beneficiary wallet array/order and encrypted allocations if feasible
- encrypted protected and available accounting buckets
- nonce for signed check-ins

## 2. State invariants

1. Owner is immutable.
2. Token is immutable and must be the verified cUSDCMock address for BNB testnet deployment.
3. One vault per owner enforced by factory.
4. Beneficiary count is 1–5 after activation; each wallet is nonzero and unique.
5. Every allocation is nonzero and total is exactly 10,000 BPS. Encrypted validation method must be proven before implementation.
6. Reserve BPS is 1,000–9,000 inclusive.
7. Interval is 7–90 days; grace is 3–30 days.
8. `deadline = lastCheckIn + interval + grace`.
9. Owner withdrawal cannot reduce protected bucket.
10. A successful check-in updates lastCheckIn and deadline.
11. Late check-in is valid while lifecycle is not Executed.
12. Succession requires `block.timestamp >= deadline`, `!successionPaused`, and lifecycle Active.
13. Successful succession is irreversible and freezes all owner configuration actions.
14. Payout failure reverts the whole execution transaction.
15. No backend/relayer/keeper can change owner-only settings or pause flags.

## 3. Callback deposit interface

Implement `IERC7984Receiver.onConfidentialTransferReceived(operator, from, amount, data)` only after confirming the deployed token supports it.
- Require `msg.sender == immutable cUSDCMock`.
- Require vault lifecycle Active and deposits not paused.
- Validate callback payload/version and reject malformed payload.
- Apply deposit reserve split exactly once.
- Grant required FHE ACL permissions for subsequent operations.
- Return encrypted boolean success according to the interface.
- Do not manually refund and also return false; OpenZeppelin docs warn against double refund. Verify deployed implementation's actual behaviour.

**Critical limitation:** ordinary confidential transfers may bypass the receiver callback. A callback-level pause only rejects the callback funding path. Unless the token itself enforces receiver restrictions, the product cannot claim all direct transfers are blocked. Document accidental direct transfers as unsupported and do not invent a privileged rescue path.

## 4. Encrypted accounting

State:
- `euint64 protectedBalance`
- `euint64 availableBalance`

For each accepted deposit `D` and reserve `R`:
- `P = floor(D * R / 10_000)`
- `A = D - P`
- protected += P
- available += A

Implementation requirements:
- Determine exact token decimals and numeric range from verified deployment.
- Prove multiplication width and overflow bounds; do not assume euint64 is sufficient for intermediate multiplication without a safe scaling strategy.
- Prove rounding and conservation using test vectors.
- Do not convert ciphertext to plaintext for convenience.
- Reserve change affects only subsequent deposits.
- If callback amount is an encrypted value, prove callback can safely use it and grant ACL correctly.

**POC decision:** callback-driven accounting is preferred if the callback is real and the amount is usable. Balance-delta reconciliation is an alternative only if confidential balance reads, comparison, and accounting permissions are proven. Do not combine two accounting paths in a way that can double-count.

## 5. Withdrawal

- Owner-only.
- Reject if lifecycle not Active or withdrawals paused.
- Amount must be positive.
- Prove encrypted comparison `requested <= availableBalance` and subtraction using FHE operations.
- Decrement only available bucket and call confidential token transfer to owner.
- Token transfer and accounting update must be atomic; revert on failure.
- No protected-bucket withdrawal path exists.
- Do not disclose requested/remaining balance in events or backend logs.

## 6. Beneficiary management

- Owner-only and only before execution.
- Add/edit/remove/reorder up to five unique nonzero wallet addresses.
- Wallet confirmation is a frontend activation gate; contract cannot independently prove human confirmation.
- Emails remain offchain.
- Allocation privacy is a hard product requirement subject to feasibility. Need a design that validates nonzero and total sum without revealing values. FHE encrypted comparisons alone may not be usable in Solidity `require`; use a proven encrypted boolean validation flow or another cryptographic proof mechanism. If not possible, halt and submit options for owner decision.
- Any configuration change must be atomic and preserve all invariants.

## 7. Check-in interface

Suggested entrypoints:
- `checkIn()` — direct owner transaction fallback.
- `checkInBySig(signature, deadline, nonce)` — relayer path.

EIP-712 domain must bind name/version, chain ID, verifying vault address. Typed data must bind owner, vault, nonce, signature expiry, action type. Contract verifies owner signature, expiry, nonce and state; increments nonce exactly once. Replay across vaults/chains must fail.

Check-in may be called after deadline but before successful succession execution. It must fail after Executed.

## 8. Pause controls

Owner-only functions to set depositsPaused, withdrawalsPaused, successionPaused independently. Emit non-sensitive pause state events. No admin emergency override. Pausing succession does not freeze deadline; resuming an overdue vault makes execution immediately eligible.

## 9. Succession execution

- Permissionless external function.
- Require Active, `block.timestamp >= deadline`, and succession not paused.
- Set a reentrancy guard / execution-in-progress protection before external token calls.
- Calculate total = protected + available in ciphertext.
- Calculate encrypted payout amounts according to allocations; final beneficiary receives remaining amount after prior payouts to eliminate rounding dust.
- Execute confidential transfers to all beneficiaries in one transaction.
- Any transfer failure reverts entire transaction, including lifecycle state and prior transfers.
- Set Executed only if all transfers succeed.
- Emit execution event without sensitive amounts or allocation values.
- No retry state should leave partially paid balances. On revert, state is unchanged.

**POC REQUIRED:** prove token transfers can be performed from the vault, FHE permissions permit encrypted payout calculations, the final remainder works, up to five transfers fit gas/FHE limits, and one failing transfer reverts all earlier transfers.

## 10. Reentrancy and external-call safety

- Apply checks-effects-interactions and a reentrancy guard where compatible with FHE/token calls.
- Callback must not permit recursive callback accounting or replay.
- Do not assume external confidential token behaves like ERC-20; inspect exact code/interface and test adversarial cases.

## 11. Events

Events may include vault creation, activation, beneficiary wallet changes (wallets are public by design), reserve/timing/pause changes, check-in timestamp, and succession execution. Never emit email, encrypted amount plaintext, or allocation plaintext. Avoid publishing ciphertext handles unless the design requires it and privacy review approves.

## 12. Contract test suite

Foundry unit, fuzz and invariant tests: factory uniqueness; invalid beneficiaries; allocation totals; reserve bounds; deposit conservation; future-only reserve changes; withdrawal cap; pause independence; EIP-712 replay/domain/expiry; late check-in race; deadline semantics; permissionless execution; atomic payout rollback; max-five gas; rounding; reentrancy; unexpected transfer handling; FHE ACL access control.
