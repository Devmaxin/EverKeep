# User Journeys and UX Requirements

## 1. Landing and trust

Explain the product as a configurable safety mechanism for prolonged unavailability, not proof of death or a legal will. Explain the three-step lifecycle: create vault, check in, distribute if the configured deadline passes. Explain privacy boundaries and testnet-only/mock token status before wallet connection.

## 2. Connect and environment guard

- User connects MetaMask.
- App shows connected address and BNB testnet status.
- Wrong chain: offer switch; block all write actions until chain 97.
- Unsupported wallet: clear message that MetaMask is the only supported wallet in MVP.
- Show persistent “Testnet prototype — mock tokens only; no real monetary value” disclosure.

## 3. Create vault

- Explain one vault per wallet.
- User creates vault through factory.
- Show pending/confirmed/failure state and resulting vault address.
- If factory says a vault already exists, route to existing vault; do not attempt second deployment.

## 4. Configure beneficiaries

- Add 1–5 beneficiaries.
- Collect wallet and email.
- Display full wallet address and require explicit confirmation (including checksum/copy affordance).
- Send verification email to owner and each beneficiary.
- Do not activate until all required emails are verified and wallet addresses confirmed.
- Enter allocations to two decimal percentage precision; show total equals 100.00%. This UI must not imply the allocations are private until encrypted allocation POC passes.
- If encrypted allocation support is not feasible, halt implementation for product decision rather than exposing allocations by default.

## 5. Configure vault rules

- Reserve default 70%, range 10–90%; label that changes apply only to future deposits.
- Check-in interval default 14 days, range 7–90.
- Grace period default 7 days, range 3–30.
- Show calculated next deadline and timezone.
- Three separate pause switches with plain-language explanations.
- Explain succession pause: deadline continues; if already overdue, resuming makes execution eligible immediately.

## 6. Activate

- Summary screen lists beneficiaries, wallet confirmations, verification status, reserve and schedule.
- User confirms onchain activation.
- Show activation receipt and current vault status.
- No email or beneficiary data should be in transaction calldata/events.

## 7. Fund

- Explain USDCMock → cUSDCMock flow and test-only status.
- Guide to official acquisition route and Zama-supported wrapping/shielding.
- Use in-app callback-enabled transfer only.
- Show amount input in a way that does not leak confidential data into analytics or logs.
- Show transaction status; after success show a generic “Funding submitted/confirmed” status, not a public plaintext balance.
- Warn against direct wallet transfers to the vault; unsupported sends may not be accounted for and may be unrecoverable.

## 8. Dashboard

Show: vault status, next check-in deadline, interval/grace, pause states, beneficiaries (wallets public), reserve setting, recent activity, funding/check-in actions. Balance display must use authorized confidential decryption only; if not available, show an appropriate protected/unknown state, not fabricated data. Never show confidential amounts to backend staff.

## 9. Check-in

- Primary CTA is clear and prominent.
- Attempt relayer-sponsored signed check-in.
- If relayer fails/unavailable, offer direct MetaMask transaction.
- Confirm success only after chain receipt/state confirmation.
- Show updated next deadline.

## 10. Succession and notification

- During grace period, show urgency without claiming proof of death.
- Beneficiary receives designation email without allocations/amounts.
- After confirmed execution, beneficiaries receive notification with transaction reference; no amount.
- Owner receives lifecycle notifications as specified.

## 11. Error states

Cover wallet rejection, wrong network, RPC outage, relayer outage, token wrapping failure, callback rejection, paused deposits/withdrawals/succession, invalid allocation, unverified email, duplicate vault, expired signature, stale nonce, failed payout, reorg, and unknown transaction status. Every failure message should state whether funds/configuration changed and what safe next step exists.
