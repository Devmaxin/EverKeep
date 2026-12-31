# Data Model

## 1. Design rule

Store only what the backend needs to verify contacts, deliver notifications, index chain events and operate relayer/keeper services. Never store plaintext token balances or allocation percentages. Chain remains source of truth for contract state.

## 2. Suggested relational entities

### `owner_contacts`
- `id` UUID primary key
- `owner_wallet` normalized lowercase address, unique
- `email_ciphertext` encrypted bytes/text
- `email_key_version` key identifier/version
- `email_verified_at` nullable timestamp
- `email_verification_token_hash` nullable
- `verification_expires_at` nullable
- `created_at`, `updated_at`

### `beneficiary_contacts`
- `id` UUID primary key
- `vault_address` normalized address
- `beneficiary_wallet` normalized address
- `email_ciphertext`
- `email_key_version`
- `email_verified_at`
- `verification_token_hash` nullable
- `verification_expires_at` nullable
- `designation_notified_at` nullable
- `created_at`, `updated_at`
- Unique `(vault_address, beneficiary_wallet)`; ensure multiple beneficiary email policy is defined if wallet can recur across vaults.

### `vault_index`
- `vault_address` primary key
- `owner_wallet`
- `factory_address`
- `chain_id` fixed 97 for MVP
- `created_tx_hash`
- `created_block_number`
- `activation_seen_at` nullable
- `last_indexed_block`
- `created_at`, `updated_at`

This is a cache/index, not source of truth.

### `chain_events`
- `chain_id`, `tx_hash`, `log_index` composite unique key
- `block_number`, `block_hash`
- `contract_address`, `event_name`
- sanitized decoded public fields only
- `processed_at`

### `notification_jobs`
- `id` UUID
- `vault_address`
- `recipient_type` owner/beneficiary
- `recipient_ref` internal contact ID
- `notification_type`
- `deadline_snapshot`
- `scheduled_for`
- `status` queued/sent/failed/cancelled
- `idempotency_key` unique
- `provider_message_id` nullable
- `attempt_count`, `last_error_code`, timestamps

### `relayer_submissions`
- `id` UUID
- `vault_address`, `owner_wallet`, `nonce`
- `signature_hash` (not raw signature unless strictly needed)
- `signature_expiry`
- `tx_hash` nullable
- `status`, `created_at`, `updated_at`
- Unique `(vault_address, nonce)`

## 3. Data not to store

- User private keys or seed phrases.
- Plaintext confidential balances or amounts.
- Plaintext beneficiary allocations.
- Email verification tokens in plaintext.
- Raw decrypted FHE inputs.
- Wallet signatures in application logs.

## 4. Security and retention

- Encrypt emails with envelope encryption; keys managed outside database.
- Strict role-based DB access; backend services receive only required fields.
- Redact contact values in logs and traces.
- Delete expired verification token hashes promptly.
- Retain notification delivery records only as long as operationally and legally required; set explicit retention policy before public launch.
- Support data correction/deletion for offchain email records while explaining that public onchain wallet addresses/transactions cannot be erased.

## 5. Indexing correctness

- Process events idempotently by chain/tx/log index.
- Track block hash and handle reorg rollback.
- Reconcile indexed state with direct contract reads at activation, settings changes, check-in and succession.
- Never use backend DB as authority for deadlines, pause state or balance.
