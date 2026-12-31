# Privacy Model

## 1. Privacy objective

Hide token amounts and, where technically feasible, beneficiary allocation percentages while preserving enforceable contract rules. This is **confidentiality, not anonymity**. Public chain metadata remains observable.

## 2. Data classification

| Data | Visibility | Storage / handling |
|---|---|---|
| Owner wallet | Public | Onchain |
| Vault address | Public | Onchain |
| Beneficiary wallet addresses | Public | Onchain |
| Token contract and network | Public | Onchain |
| Transaction hashes/timestamps | Public | Chain/indexer |
| Check-in timestamp | Public | Onchain |
| Deadline and pause flags | Public | Onchain |
| Deposit/withdrawal/payout amounts | Encrypted where ERC-7984/FHE path supports it | Ciphertext handles and ACL |
| Vault accounting buckets | Encrypted | FHE ciphertext |
| Beneficiary allocations | Encrypted if feasible | FHE ciphertext; POC required |
| Owner/beneficiary emails | Private offchain | Encrypted at rest; access limited |
| Email verification state | Offchain private operational data | DB; do not publish email |
| Relayer/keeper operational metadata | Private | Minimal logs, retention controlled |

## 3. Explicit leakage

Even with encrypted amounts, observers may infer relationships from:
- owner and beneficiary wallet identities;
- vault creation and funding timing;
- check-in frequency and missed deadlines;
- token transfer graph and public recipient addresses;
- transaction success/failure and gas patterns;
- number/order of beneficiaries if exposed by public events or arrays;
- contract code, function calls, and event structure.

Do not promise that amounts, timing, relationships, or identities are all hidden. Avoid unnecessary public events containing sensitive configuration. Wallet addresses are explicitly public by approved design.

## 4. FHE access control requirements

- Use the current Zama SDK and FHEVM ACL model as documented for the target chain.
- Every ciphertext handle must have correct permissions for the contract, token, and intended authorized decryptor(s).
- Do not assume `private` Solidity variables are confidential.
- Do not allow a backend operator to decrypt balances or allocations unless the product specification explicitly authorizes that role (it currently does not).
- Ensure ciphertext handles are not accidentally exposed to unauthorized decryption paths.
- Test read permissions, re-encryption/reencryption authorization, stale handles and ACL propagation.
- Treat FHE relayer/protocol availability as a liveness dependency; it must not give the relayer unilateral asset control.

## 5. Email/contact security

- Encrypt email addresses at rest using a managed encryption key or envelope encryption.
- Keep encryption keys outside the database and outside source control.
- Verification token: cryptographically random, single-use, short TTL, store only hash, rate-limit requests.
- Do not place email addresses in contract calldata, events, URLs, analytics, or public error messages.
- Email provider necessarily receives recipient and content at delivery time. State this in privacy disclosures.
- Messages must not include balances, allocation percentages, or transaction amounts.

## 6. Privacy threat scenarios

- Database breach: attacker obtains ciphertext email records; encryption key separation and least privilege limit exposure.
- Backend compromise: attacker may send deceptive messages or access operational metadata; cannot move vault assets or change onchain settings without owner signature.
- Relayer compromise: attacker can submit only valid owner-signed check-ins; cannot alter settings or withdraw.
- Keeper compromise: attacker can attempt execution, but contract enforces deadline, pause and fixed recipients.
- Malicious beneficiary: receives only configured payout; cannot change allocations or query owner email.
- Public chain observer: can correlate public wallet addresses and timing; amount confidentiality does not hide metadata.
- Malicious/buggy token: may violate callback/refund assumptions; exact deployed token code and behaviour must be verified.

## 7. Required user-facing privacy disclosure

Explain in plain language that token amounts and internal balances are protected using confidential-token/FHE mechanisms where supported, while wallet addresses, vault address, transactions and timestamps can remain public. Emails are stored offchain and are visible to the email delivery provider when messages are sent. The MVP uses test tokens with no real monetary value.

## 8. Privacy acceptance tests

- Inspect all emitted events and public storage for unintended email/amount/allocation leakage.
- Confirm allocations remain ciphertext if this capability passes POC.
- Confirm backend database and logs contain no plaintext balances or allocations.
- Confirm frontend analytics/error telemetry does not capture confidential inputs.
- Confirm unauthorized accounts cannot decrypt protected values through SDK or contract ACL.
- Confirm email messages omit confidential financial amounts.
