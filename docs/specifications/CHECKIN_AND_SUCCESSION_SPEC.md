# Check-in and Succession Specification

## 1. Time model

- Default interval: 14 days.
- Allowed interval: 7–90 days.
- Default grace: 7 days.
- Allowed grace: 3–30 days.
- `deadline = lastSuccessfulCheckIn + interval + gracePeriod`.
- Timestamp and deadline are public chain metadata.
- Deadline is not proof of death; it represents a configured period without successful check-in.

## 2. Check-in behaviour

- Direct `checkIn()` by owner is always available as fallback while Active.
- Relayer path uses EIP-712 typed signature.
- Late check-in is accepted after deadline until an execution transaction succeeds.
- Once Executed, all check-in calls revert.
- Check-in updates `lastSuccessfulCheckIn` and recalculates deadline from current configured interval/grace.
- Changing interval or grace recalculates deadline from the last successful check-in.

## 3. EIP-712 requirements

Typed payload should include at minimum:
- owner
- vault address
- nonce
- signature expiry
- action discriminator (`CHECK_IN`)

Domain binds:
- application name and version
- chain ID
- verifying contract (vault)

Security requirements:
- Verify signer is immutable owner.
- Reject wrong chain, wrong vault, wrong owner, wrong action, expired signature, stale nonce, and reused signature.
- Increment nonce only on successful check-in.
- Do not allow relayer to change settings or pause flags through signatures.
- Signature should have short bounded expiry.
- Relayer private key is backend-only and cannot authorize owner actions.

## 4. Relayer behaviour

- Authenticated API accepts a wallet-signed check-in payload.
- Validate signature, vault state, nonce and expiry before submission; contract repeats all security checks.
- Apply per-wallet rate limits and replay protection.
- Submit transaction, track receipt and report pending/confirmed/failed state.
- If unavailable, frontend offers direct wallet transaction.
- Relayer may pay gas but cannot move assets or change vault configuration.

## 5. Reminder schedule

Calculate reminders against current onchain deadline:
- 7 days before deadline
- 1 day before deadline
- on deadline date
- daily during grace period

Use idempotency keys per vault/deadline/reminder type. If owner changes timing or checks in, cancel/suppress reminders tied to old deadline and schedule new ones. Handle time zones explicitly in UI; store canonical UTC timestamps.

## 6. Succession semantics

- Permissionless execution: any caller may invoke after deadline.
- Requires Active, not executed, succession not paused, and `block.timestamp >= deadline`.
- Deadline continues to advance while succession is paused. Once unpaused, an overdue vault is immediately executable.
- If check-in and succession race, transaction ordering decides. A successful check-in mined first resets deadline; execution mined first freezes the vault. Explain this race in terms users can understand.
- A successful execution is atomic and final.
- Any failed beneficiary payout reverts all payouts and leaves lifecycle Active, allowing retry after the underlying cause is corrected (only through owner-editable pre-execution configuration where applicable).

## 7. Beneficiary notifications

- Notify each beneficiary when designated (after owner saves designation; do not expose allocation or financial values).
- Notify beneficiaries after succession transaction confirms.
- Do not promise payout completion before chain confirmation.
- Include vault reference and public transaction link where available; no amount or allocation details.

## 8. Operational edge cases

- Relayer offline: direct owner check-in.
- Email provider offline: contract remains fully functional; queue retries.
- RPC outage: mark status unknown/pending, do not claim deadline or execution result from stale cache.
- Reorg: wait configured confirmations for notifications; reconcile state.
- Owner checks in late: if execution has not succeeded, contract accepts check-in.
- Succession paused: no execution; deadline keeps advancing.
- Owner unpauses overdue vault: permissionless execution becomes eligible immediately.
- Owner changes beneficiary list after deadline but before execution: allowed while not executed; ensure no race/transaction ordering ambiguity.
