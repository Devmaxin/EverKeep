# Security Requirements

## 1. Threat model

Protect owner funds from unauthorized withdrawal, backend compromise, relayer compromise, malicious beneficiaries, replayed signatures, callback spoofing, accidental direct transfers, FHE ACL mistakes, reentrancy, token failure and operational outages. Confidentiality and liveness are separate goals: a service outage must not grant anyone authority to move funds.

## 2. Non-negotiable controls

- Owner is immutable and only owner can edit settings, beneficiaries and pause flags.
- No admin key can withdraw, redirect, seize or upgrade vault assets.
- Relayer accepts only owner-signed EIP-712 check-in actions.
- Keeper can only call public succession execution; contract enforces all preconditions.
- Immutable cUSDCMock token address, verified at deployment.
- Callback caller authentication; reject any non-token caller.
- Reentrancy protection around callback, withdrawal and succession.
- Atomic payout; revert all if any payout fails.
- EIP-712 domain includes chain ID and vault address; nonce and expiry enforced.
- Backend secrets outside source control; least privilege.
- Email encryption at rest and verification token hashing.
- No sensitive values in logs, events, analytics or email.

## 3. Recovery and migration policy

Approved direction: restricted recovery/migration strategy without arbitrary admin custody. MVP must not include a privileged rescue function that allows a platform operator to sweep funds. Since contracts are non-upgradeable, a critical vulnerability may require a new vault version and a user-authorized migration only if the old contract can safely and voluntarily transfer assets under its own rules. If no safe migration path exists, disclose that assets in a vulnerable/unsupported vault may be stuck. Do not invent emergency powers after deployment.

Accidental direct token transfer recovery remains an unresolved POC/design item. Do not ship a rescue mechanism without an explicit threat analysis and user approval.

## 4. Smart contract testing

- Unit tests for every require/invariant.
- Fuzz tests for reserve splits, allocations, timestamp boundaries and encrypted arithmetic.
- Invariant tests: no protected withdrawal; total accounting conservation; one vault per owner; no state mutation after execution; no partial payout.
- Adversarial tests: callback from wrong token, callback reentrancy, malformed payload, failed refund, malicious recipient contract, transfer revert, stale ciphertext/ACL.
- Signature tests: replay, expiry, wrong domain, wrong chain, wrong vault, wrong owner, nonce mismatch.
- Gas/FHE cost test for five beneficiaries and maximum supported amounts.

## 5. Backend security

- Wallet-signature authentication for owner API operations; never trust client-supplied owner address alone.
- Email verification tokens random, hashed at rest, single-use, expiring and rate-limited.
- Relayer/keeper keys isolated; separate keys and permissions.
- Request validation, CSRF protections where cookie sessions are used, CORS allowlist, rate limits, abuse monitoring.
- Database encryption, backups and least privilege.
- Idempotent queue processing and retry limits.
- Reorg-aware chain indexing.

## 6. Frontend security

- No private keys, API secrets or email encryption keys in browser bundle.
- Validate chain ID and contract addresses before signing.
- Display exact recipient vault address and token for funding.
- Never silently submit a transaction after changing chain/account.
- Use current audited wallet libraries and pin dependencies.
- No arbitrary HTML injection; sanitize external text.

## 7. Release blockers

Do not deploy a user-facing demo with funding/succession enabled until:
1. Token address/code/interface verified.
2. Callback funding and pause rejection tested.
3. Encrypted accounting and withdrawal cap proven.
4. Beneficiary allocation privacy/validation solved.
5. Five-recipient atomic payouts proven.
6. Check-in signatures and fallback tested.
7. FHE ACL and privacy review passed.
8. Critical invariants/fuzz tests pass.
9. Deployment scripts assert testnet only.
10. No unresolved critical/high severity findings remain.
