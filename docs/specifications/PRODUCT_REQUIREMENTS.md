# Product Requirements

## 1. Product definition

A mobile-first confidential family financial-protection vault prototype. An owner creates one vault for their wallet, designates up to five beneficiaries, configures a reserve split and a recurring check-in schedule, then funds the vault with the approved confidential test token. If the owner does not successfully check in before the configured deadline, and succession is not paused, anyone may trigger the contract's succession execution. The vault distributes its remaining balance according to the beneficiary allocations in one atomic transaction.

The system addresses prolonged unavailability, including illness or incapacity. It does **not** establish death, legal incapacity, inheritance entitlement, or compliance with succession law. Do not market it as a will, probate replacement, estate plan, custody service, or proof-of-death system.

## 2. MVP boundaries

- Network: BNB Smart Chain testnet only (chain ID 97; verify against official chain configuration at implementation time).
- Asset: cUSDCMock only. USDCMock is only the underlying mock asset used in the shield/wrap flow. No normal USDC, mainnet asset, other chain, or real-value asset.
- Wallet: MetaMask is the primary supported wallet. Other wallets are not supported until individually tested.
- One vault per owner wallet, deployed by a factory as a dedicated vault contract.
- Maximum five beneficiaries; each requires a wallet address and email.
- Non-upgradeable vault contracts for MVP.
- No custom faucet. Guide users to the official test-token acquisition and wrapping route available for the testnet.
- No admin custody, arbitrary owner override, hidden withdrawal, or backend power to move funds.
- No wallet recovery feature in MVP. Restricted recovery/migration policy must not create an admin custody backdoor.

## 3. Actors

- **Owner:** creates and configures vault; funds; checks in; may withdraw only from available bucket; manages pauses and beneficiary/settings changes before execution.
- **Beneficiary:** receives distribution to the configured wallet. No platform account is required. Email is used for notifications only.
- **Relayer:** submits owner-authorized check-in transactions; cannot alter configuration, pause state, or move funds.
- **Keeper/caller:** may submit succession execution once eligible and not paused; has no discretion over recipients or amounts.
- **Platform backend:** stores verified contact information and operational metadata, sends notifications, monitors chain events. It is not a custodian and is not the source of truth for contract state.

## 4. Functional requirements

### 4.1 Vault creation and activation
- A connected MetaMask wallet can create at most one vault.
- Factory deployment creates a dedicated vault contract and records owner-to-vault mapping.
- Activation requires at least one beneficiary, all required beneficiary emails verified, owner email verified, every beneficiary wallet explicitly confirmed by owner, valid allocations totaling exactly 10,000 bps, and valid timing/reserve settings.
- A vault is not considered active until the onchain activation transaction succeeds and the backend has confirmed the required offchain verification state.
- No platform account is required for owner beyond wallet connection and verified contact email.

### 4.2 Beneficiaries
- Maximum 5; minimum 1.
- Wallet address and email required for each.
- Wallet address is public onchain and must be explicitly confirmed in the UI.
- Email is offchain, encrypted at rest, access-controlled, and never placed in contract calldata/events.
- Each allocation is nonzero, supports two decimal percentage precision, and is represented as basis points. All allocations sum to exactly 10,000.
- Owner can add, remove, edit and reorder beneficiaries after activation until succession executes.
- Allocation percentages should remain encrypted if technically feasible. This is a requirement subject to POC. Do not silently downgrade to public allocations; stop and report options if privacy-preserving validation is not viable.
- Once succession executes, beneficiary configuration is frozen permanently.

### 4.3 Reserve accounting
- Default reserve percentage: 70%.
- Allowed range: 10%–90%.
- Each accepted deposit is split: protected addition = floor(deposit × reserveBps / 10,000); available addition = deposit − protected addition.
- Reserve changes apply only to future deposits. Never recalculate prior deposits.
- Owner may withdraw only from available balance. Protected balance is not owner-withdrawable.
- Succession distributes all remaining protected + available funds.
- Arithmetic must avoid overflow and define token precision/rounding from verified token decimals. The split must conserve the entire deposit exactly.

### 4.4 Check-in
- Default interval 14 days; allowed 7–90 days.
- Default grace period 7 days; allowed 3–30 days.
- Deadline = last successful check-in timestamp + interval + grace period.
- Owner can change interval/grace after activation. A change recalculates deadline from the last successful check-in, not from the time of the settings transaction.
- Late check-in is accepted after the deadline if succession execution has not yet succeeded.
- Once execution succeeds, vault is permanently executed/frozen.
- Relayer-sponsored EIP-712 check-in is the primary path. Direct owner-wallet check-in is the fallback if relayer unavailable.

### 4.5 Pause controls
- Three independent owner-controlled switches: deposits, withdrawals, succession.
- Relayer/backend/keeper cannot change these switches.
- Deposit pause must reject the supported callback funding route. Whether all direct token transfers can be rejected is a POC question; do not promise that unless token-level enforcement is proven.
- Withdrawal pause blocks owner withdrawal.
- Succession pause blocks execution indefinitely until owner resumes it.
- Recommended and specified MVP semantic: the deadline continues to advance while succession is paused; when resumed, if overdue, execution becomes immediately eligible. UI must communicate this.
- Pause changes do not alter balances or deadline timestamps.

### 4.6 Succession
- Permissionless: any account may call execute after deadline, if not paused and not already executed.
- All beneficiary transfers occur in one transaction. Any failed payout reverts the entire execution.
- Up to five beneficiaries supported.
- Payout calculations use encrypted amounts where supported; final beneficiary receives the remainder to avoid rounding dust.
- Execution is irreversible after success.
- No admin can change recipients or redirect funds after execution.

### 4.7 Notifications
- Owner email required and verified before activation. Owner may change it after activation with wallet confirmation and new email verification.
- Beneficiary email required and verified before activation.
- Owner reminders: 7 days before deadline, 1 day before, on due date, then daily during grace period.
- Owner lifecycle messages: successful check-in; reliably detected funding confirmation; beneficiary changes; timing/reserve/pause changes; succession execution; security/account events.
- Beneficiaries are notified when designated and when succession executes.
- Emails must not include confidential balances, deposit amounts, allocations, or other sensitive financial details.
- Backend notifications are best-effort and must never gate contract execution or change contract state.

## 5. Non-functional requirements

- Mobile-first responsive interface, accessible form labels, clear transaction states and recovery from rejected wallet prompts.
- Clear light theme and dark theme; premium fintech visual system; avoid generic neon/glass Web3 styling.
- No secrets in client bundle, repository, logs, analytics or error reporting.
- Server-side validation plus contract-level enforcement for all financial/security rules.
- Backend is non-custodial. It must not hold owner private keys or token balances.
- All chain reads used to render critical status must be verifiable against chain state.
- Use pinned dependencies and lockfile; document exact versions and supported runtime.
- Testnet-only warning visible in onboarding, funding, dashboard and confirmation screens.

## 6. Product language and claims

Allowed: “confidential test-token vault”, “configured check-in schedule”, “distribution after the configured deadline”, “wallet addresses and transaction metadata may remain public”.

Prohibited: “anonymous”, “completely private”, “proof of death”, “guaranteed inheritance”, “legally binding will”, “real USDC”, “production-ready security”, “audited” unless an independent audit actually occurred.

## 7. Acceptance criteria (product)

- Owner cannot create a second vault from the same wallet.
- Owner cannot activate without verified emails and confirmed beneficiary wallets.
- Invalid allocations (zero, sum below/above 10,000, >5 beneficiaries) are rejected.
- Reserve updates affect future deposits only.
- Owner withdrawal cannot consume protected funds.
- Late check-in succeeds before execution; fails after execution.
- Each pause affects only its corresponding operation.
- Permissionless execution works only when eligible and not paused.
- A failed beneficiary transfer leaves the entire vault unexecuted and balances unchanged.
- Emails contain no confidential financial values.
- Every screen consistently identifies the environment as testnet/mock assets.
