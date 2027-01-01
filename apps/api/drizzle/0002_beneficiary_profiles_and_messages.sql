-- Everkeep Phase 4B — Beneficiary Profiles & Encrypted Personal Messages (Forward-Only Migration)
-- Additive only: preserves all existing beneficiary rows, foreign keys, indexes, and lifecycle states.
-- Privacy rule: Zero plaintext beneficiary names or personal messages anywhere in D1.
-- Encryption scheme: Worker-managed AES-256-GCM using dedicated MESSAGE_ENCRYPTION_KEY_V<n>.
-- Existing beneficiary records without names or messages remain valid (all-NULL name columns, no message row).

ALTER TABLE beneficiaries ADD COLUMN name_ciphertext BLOB;
ALTER TABLE beneficiaries ADD COLUMN name_iv BLOB;
ALTER TABLE beneficiaries ADD COLUMN name_tag BLOB;
ALTER TABLE beneficiaries ADD COLUMN name_key_version INTEGER;

CREATE TABLE IF NOT EXISTS beneficiary_messages (
  id TEXT PRIMARY KEY NOT NULL,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  beneficiary_id TEXT NOT NULL UNIQUE REFERENCES beneficiaries(id) ON DELETE CASCADE,
  message_ciphertext BLOB NOT NULL,
  message_iv BLOB NOT NULL,
  message_tag BLOB NOT NULL,
  message_key_version INTEGER NOT NULL DEFAULT 1 CHECK (message_key_version >= 1),
  encryption_scheme TEXT NOT NULL DEFAULT 'aes-256-gcm' CHECK (encryption_scheme = 'aes-256-gcm'),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bene_messages_vault ON beneficiary_messages(vault_id);
