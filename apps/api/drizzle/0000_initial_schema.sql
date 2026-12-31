-- Everkeep Stage 2 M1 — Initial D1/SQLite Schema (Forward-Only Migration)
-- Target network: BNB Smart Chain Testnet ONLY (Chain ID 97)
-- Privacy rule: Zero plaintext emails, token amounts, balances, confidential handles,
--               raw owner signatures, or allocation BPS anywhere in D1.
-- Normalization: All status strings lowercase; all wallet addresses lowercase; booleans 0/1.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Identity, Auth & Sessions
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  wallet_address TEXT UNIQUE NOT NULL CHECK (wallet_address = lower(wallet_address)),
  email_ciphertext BLOB,
  email_iv BLOB,
  email_tag BLOB,
  email_hmac TEXT,
  email_key_version INTEGER NOT NULL DEFAULT 1,
  hmac_key_version INTEGER NOT NULL DEFAULT 1,
  email_verified_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (
    (email_ciphertext IS NULL AND email_iv IS NULL AND email_tag IS NULL AND email_hmac IS NULL)
    OR (email_ciphertext IS NOT NULL AND email_iv IS NOT NULL AND email_tag IS NOT NULL AND email_hmac IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS auth_nonces (
  nonce TEXT PRIMARY KEY NOT NULL,
  wallet_address TEXT NOT NULL CHECK (wallet_address = lower(wallet_address)),
  domain TEXT NOT NULL,
  uri TEXT NOT NULL,
  chain_id INTEGER NOT NULL DEFAULT 97 CHECK (chain_id = 97),
  message TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_auth_nonces_wallet_expires ON auth_nonces(wallet_address, expires_at);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  csrf_token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id, expires_at);

-- ---------------------------------------------------------------------------
-- Vaults & Beneficiaries (Explicit Lifecycle State Machine)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS vaults (
  id TEXT PRIMARY KEY NOT NULL,
  chain_id INTEGER NOT NULL DEFAULT 97 CHECK (chain_id = 97),
  owner_user_id TEXT UNIQUE NOT NULL REFERENCES users(id),
  vault_address TEXT UNIQUE NOT NULL CHECK (vault_address = lower(vault_address)),
  factory_address TEXT NOT NULL CHECK (factory_address = lower(factory_address)),
  token_address TEXT NOT NULL CHECK (token_address = lower(token_address)),
  status TEXT NOT NULL CHECK (status IN ('created','active','executed')),
  reserve_bps INTEGER NOT NULL CHECK (reserve_bps BETWEEN 1000 AND 9000),
  interval_seconds INTEGER NOT NULL CHECK (interval_seconds BETWEEN 604800 AND 7776000),
  grace_seconds INTEGER NOT NULL CHECK (grace_seconds BETWEEN 259200 AND 2592000),
  last_check_in_at INTEGER,
  deadline_at INTEGER,
  onchain_nonce TEXT NOT NULL DEFAULT '0',
  deposits_paused INTEGER NOT NULL DEFAULT 0 CHECK (deposits_paused IN (0,1)),
  withdrawals_paused INTEGER NOT NULL DEFAULT 0 CHECK (withdrawals_paused IN (0,1)),
  succession_paused INTEGER NOT NULL DEFAULT 0 CHECK (succession_paused IN (0,1)),
  beneficiary_count INTEGER NOT NULL DEFAULT 0 CHECK (beneficiary_count BETWEEN 0 AND 5),
  created_block INTEGER NOT NULL,
  last_synced_block INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS beneficiaries (
  id TEXT PRIMARY KEY NOT NULL,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  wallet_address TEXT NOT NULL CHECK (wallet_address = lower(wallet_address)),
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 4),
  email_ciphertext BLOB NOT NULL,
  email_iv BLOB NOT NULL,
  email_tag BLOB NOT NULL,
  email_hmac TEXT NOT NULL,
  email_key_version INTEGER NOT NULL DEFAULT 1,
  hmac_key_version INTEGER NOT NULL DEFAULT 1,
  email_verified_at INTEGER,
  wallet_bound_at INTEGER,
  lifecycle_status TEXT NOT NULL DEFAULT 'designated' CHECK (
    lifecycle_status IN (
      'designated','email_pending','email_verified','wallet_bound',
      'onchain_confirmed','active','removed','invalidated'
    )
  ),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  confirmed_onchain INTEGER NOT NULL DEFAULT 0 CHECK (confirmed_onchain IN (0,1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (
    (is_active = 1 AND lifecycle_status NOT IN ('removed','invalidated'))
    OR (is_active = 0 AND lifecycle_status IN ('removed','invalidated'))
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_active_bene_wallet ON beneficiaries(vault_id, wallet_address) WHERE is_active = 1;
CREATE UNIQUE INDEX IF NOT EXISTS idx_active_bene_pos ON beneficiaries(vault_id, position) WHERE is_active = 1;
CREATE INDEX IF NOT EXISTS idx_bene_vault_lifecycle ON beneficiaries(vault_id, is_active, lifecycle_status);

-- ---------------------------------------------------------------------------
-- Separate Verification & Wallet-Challenge Tables (Genuine Foreign Keys)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS owner_email_verifications (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email_hmac TEXT NOT NULL,
  hmac_key_version INTEGER NOT NULL DEFAULT 1,
  token_hash TEXT UNIQUE NOT NULL,
  consumption_token TEXT UNIQUE,
  delivery_token_ciphertext BLOB,
  delivery_token_iv BLOB,
  delivery_token_tag BLOB,
  delivery_token_enc_key_version INTEGER NOT NULL DEFAULT 1,
  delivery_token_wiped_at INTEGER,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  invalidated_at INTEGER,
  created_at INTEGER NOT NULL,
  CHECK (
    (delivery_token_ciphertext IS NULL AND delivery_token_iv IS NULL AND delivery_token_tag IS NULL AND delivery_token_wiped_at IS NOT NULL)
    OR (delivery_token_ciphertext IS NOT NULL AND delivery_token_iv IS NOT NULL AND delivery_token_tag IS NOT NULL AND delivery_token_wiped_at IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_owner_email_verif_user ON owner_email_verifications(user_id, expires_at);

CREATE TABLE IF NOT EXISTS beneficiary_email_verifications (
  id TEXT PRIMARY KEY NOT NULL,
  beneficiary_id TEXT NOT NULL REFERENCES beneficiaries(id) ON DELETE CASCADE,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  email_hmac TEXT NOT NULL,
  hmac_key_version INTEGER NOT NULL DEFAULT 1,
  token_hash TEXT UNIQUE NOT NULL,
  consumption_token TEXT UNIQUE,
  delivery_token_ciphertext BLOB,
  delivery_token_iv BLOB,
  delivery_token_tag BLOB,
  delivery_token_enc_key_version INTEGER NOT NULL DEFAULT 1,
  delivery_token_wiped_at INTEGER,
  challenge_auth_token_hash TEXT UNIQUE,
  challenge_auth_expires_at INTEGER,
  challenge_auth_consumed_at INTEGER,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  invalidated_at INTEGER,
  created_at INTEGER NOT NULL,
  CHECK (
    (delivery_token_ciphertext IS NULL AND delivery_token_iv IS NULL AND delivery_token_tag IS NULL AND delivery_token_wiped_at IS NOT NULL)
    OR (delivery_token_ciphertext IS NOT NULL AND delivery_token_iv IS NOT NULL AND delivery_token_tag IS NOT NULL AND delivery_token_wiped_at IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_bene_email_verif_bene ON beneficiary_email_verifications(beneficiary_id, expires_at);

CREATE TABLE IF NOT EXISTS beneficiary_wallet_challenges (
  id TEXT PRIMARY KEY NOT NULL,
  beneficiary_id TEXT NOT NULL REFERENCES beneficiaries(id) ON DELETE CASCADE,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  expected_wallet_address TEXT NOT NULL CHECK (expected_wallet_address = lower(expected_wallet_address)),
  email_hmac TEXT NOT NULL,
  hmac_key_version INTEGER NOT NULL DEFAULT 1,
  chain_id INTEGER NOT NULL DEFAULT 97 CHECK (chain_id = 97),
  domain TEXT NOT NULL,
  nonce TEXT UNIQUE NOT NULL,
  message TEXT NOT NULL,
  consumption_token TEXT UNIQUE,
  expires_at INTEGER NOT NULL,
  verified_at INTEGER,
  invalidated_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bene_wallet_chal_bene ON beneficiary_wallet_challenges(beneficiary_id, expires_at);

-- ---------------------------------------------------------------------------
-- Background Jobs, Check-In Relayer, Nonce Locks & Replacement History
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS background_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  job_type TEXT NOT NULL,
  dedupe_key TEXT UNIQUE NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','dispatching','dispatched','processing','retry','completed','dead')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  last_enqueued_at INTEGER,
  next_dispatch_at INTEGER NOT NULL,
  dispatch_attempts INTEGER NOT NULL DEFAULT 0,
  dispatch_claim_id TEXT,
  dispatch_lease_expires_at INTEGER,
  last_dispatch_error TEXT,
  queue_expiry_recoveries INTEGER NOT NULL DEFAULT 0,
  locked_at INTEGER,
  lease_expires_at INTEGER,
  worker_attempt_id TEXT,
  last_attempt_at INTEGER,
  next_run_at INTEGER NOT NULL,
  last_error TEXT,
  dlq_status TEXT NOT NULL DEFAULT 'none' CHECK (dlq_status IN ('none','pending','delivered')),
  dlq_attempts INTEGER NOT NULL DEFAULT 0,
  dlq_last_error TEXT,
  dlq_next_attempt_at INTEGER,
  dlq_delivered_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_dispatch ON background_jobs(status, next_dispatch_at);
CREATE INDEX IF NOT EXISTS idx_jobs_dlq ON background_jobs(status, dlq_status, dlq_next_attempt_at);

CREATE TABLE IF NOT EXISTS vault_relay_locks (
  vault_id TEXT PRIMARY KEY NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  locked_by_job_id TEXT REFERENCES background_jobs(id) ON DELETE SET NULL,
  lease_expires_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS check_in_records (
  id TEXT PRIMARY KEY NOT NULL,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES background_jobs(id) ON DELETE SET NULL,
  mode TEXT NOT NULL CHECK (mode IN ('relayed','direct')),
  vault_eip712_nonce TEXT,
  signature_expiry INTEGER,
  tx_hash TEXT UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('pending','signed','broadcasting','submitted','confirmed','failed','superseded')),
  error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_relayed_eip712_nonce
  ON check_in_records(vault_id, vault_eip712_nonce)
  WHERE mode = 'relayed' AND status IN ('pending','signed','broadcasting','submitted','confirmed');

CREATE TABLE IF NOT EXISTS signed_checkin_requests (
  id TEXT PRIMARY KEY NOT NULL,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  check_in_record_id TEXT UNIQUE NOT NULL REFERENCES check_in_records(id) ON DELETE CASCADE,
  vault_eip712_nonce TEXT NOT NULL,
  signature_expiry INTEGER NOT NULL,
  sig_ciphertext BLOB,
  sig_iv BLOB,
  sig_tag BLOB,
  encryption_key_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('active','consumed','expired','superseded','invalidated')),
  wiped_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS relayer_nonce_locks (
  relayer_address TEXT PRIMARY KEY NOT NULL CHECK (relayer_address = lower(relayer_address)),
  chain_id INTEGER NOT NULL DEFAULT 97 CHECK (chain_id = 97),
  next_nonce INTEGER NOT NULL,
  locked_by_job_id TEXT REFERENCES background_jobs(id) ON DELETE SET NULL,
  lease_expires_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS relayer_transactions (
  id TEXT PRIMARY KEY NOT NULL,
  chain_id INTEGER NOT NULL DEFAULT 97 CHECK (chain_id = 97),
  relayer_address TEXT NOT NULL REFERENCES relayer_nonce_locks(relayer_address),
  check_in_record_id TEXT NOT NULL REFERENCES check_in_records(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES background_jobs(id) ON DELETE SET NULL,
  eoa_nonce INTEGER NOT NULL,
  tx_hash TEXT UNIQUE NOT NULL,
  raw_tx_ciphertext BLOB,
  raw_tx_iv BLOB,
  raw_tx_tag BLOB,
  encryption_key_version INTEGER NOT NULL DEFAULT 1,
  gas_price_wei TEXT NOT NULL,
  replaced_by_tx_hash TEXT,
  status_reason TEXT,
  status TEXT NOT NULL CHECK (status IN ('signed','broadcasting','submitted','confirmed','failed','replaced','superseded')),
  wiped_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
-- Partial unique index: at most ONE active/confirmed row per EOA nonce; multiple 'replaced'/'superseded'/'failed' allowed.
CREATE UNIQUE INDEX IF NOT EXISTS idx_active_eoa_nonce
  ON relayer_transactions(chain_id, relayer_address, eoa_nonce)
  WHERE status IN ('signed','broadcasting','submitted','confirmed');
CREATE INDEX IF NOT EXISTS idx_relayer_tx_history
  ON relayer_transactions(chain_id, relayer_address, eoa_nonce, created_at);

-- ---------------------------------------------------------------------------
-- Indexing, Events, Notifications, Webhooks, Quotas, Rotation & Audit
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS blockchain_transactions (
  id TEXT PRIMARY KEY NOT NULL,
  chain_id INTEGER NOT NULL DEFAULT 97 CHECK (chain_id = 97),
  tx_hash TEXT UNIQUE NOT NULL,
  vault_id TEXT REFERENCES vaults(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  from_address TEXT NOT NULL CHECK (from_address = lower(from_address)),
  to_address TEXT NOT NULL CHECK (to_address = lower(to_address)),
  block_number INTEGER,
  block_hash TEXT,
  block_timestamp INTEGER,
  confirmations INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','failed','reorged')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS blockchain_events (
  id TEXT PRIMARY KEY NOT NULL,
  chain_id INTEGER NOT NULL DEFAULT 97 CHECK (chain_id = 97),
  vault_id TEXT REFERENCES vaults(id) ON DELETE SET NULL,
  contract_address TEXT NOT NULL CHECK (contract_address = lower(contract_address)),
  event_name TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  log_index INTEGER NOT NULL,
  block_number INTEGER NOT NULL,
  block_hash TEXT NOT NULL,
  block_timestamp INTEGER NOT NULL,
  confirmations INTEGER NOT NULL DEFAULT 0,
  payload_sanitized TEXT NOT NULL,
  confirmed INTEGER NOT NULL DEFAULT 0 CHECK (confirmed IN (0,1)),
  reorged INTEGER NOT NULL DEFAULT 0 CHECK (reorged IN (0,1)),
  indexed_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (chain_id, tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS idx_events_vault_block ON blockchain_events(vault_id, block_number, log_index);

CREATE TABLE IF NOT EXISTS vault_config_snapshots (
  id TEXT PRIMARY KEY NOT NULL,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  block_number INTEGER NOT NULL,
  block_hash TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  status TEXT CHECK (status IN ('created','active','executed')),
  reserve_bps INTEGER CHECK (reserve_bps BETWEEN 1000 AND 9000),
  interval_seconds INTEGER CHECK (interval_seconds BETWEEN 604800 AND 7776000),
  grace_seconds INTEGER CHECK (grace_seconds BETWEEN 259200 AND 2592000),
  deadline_at INTEGER,
  deposits_paused INTEGER CHECK (deposits_paused IN (0,1)),
  withdrawals_paused INTEGER CHECK (withdrawals_paused IN (0,1)),
  succession_paused INTEGER CHECK (succession_paused IN (0,1)),
  reorged INTEGER NOT NULL DEFAULT 0 CHECK (reorged IN (0,1)),
  recorded_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_cursors (
  cursor_key TEXT PRIMARY KEY NOT NULL,
  chain_id INTEGER NOT NULL DEFAULT 97 CHECK (chain_id = 97),
  last_block_number INTEGER NOT NULL,
  last_block_hash TEXT NOT NULL,
  last_block_timestamp INTEGER NOT NULL,
  rebuild_cursor_event_id TEXT,
  halted INTEGER NOT NULL DEFAULT 0 CHECK (halted IN (0,1)),
  halt_reason TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_preferences (
  vault_id TEXT PRIMARY KEY NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  reminders_enabled INTEGER NOT NULL DEFAULT 1 CHECK (reminders_enabled IN (0,1)),
  security_alerts_enabled INTEGER NOT NULL DEFAULT 1 CHECK (security_alerts_enabled IN (0,1)),
  lifecycle_emails_enabled INTEGER NOT NULL DEFAULT 1 CHECK (lifecycle_emails_enabled IN (0,1)),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_attempts (
  id TEXT PRIMARY KEY NOT NULL,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES background_jobs(id) ON DELETE SET NULL,
  idempotency_key TEXT UNIQUE NOT NULL,
  template TEXT NOT NULL,
  recipient_hmac TEXT NOT NULL,
  hmac_key_version INTEGER NOT NULL DEFAULT 1,
  expected_vault_nonce TEXT,
  provider_message_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued','sending','sent','failed','suppressed','quota_deferred','stale_cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  scheduled_for INTEGER NOT NULL,
  sent_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_notif_provider_msg ON notification_attempts(provider_message_id);

CREATE TABLE IF NOT EXISTS webhook_receipts (
  svix_id TEXT PRIMARY KEY NOT NULL,
  processing_token TEXT UNIQUE NOT NULL,
  event_type TEXT NOT NULL,
  provider_message_id TEXT,
  svix_timestamp INTEGER NOT NULL,
  processed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_counters (
  bucket_key TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS key_rotation_runs (
  id TEXT PRIMARY KEY NOT NULL,
  key_class TEXT NOT NULL CHECK (key_class IN ('email_enc','verif_token_enc','email_hmac','checkin_enc','relayer_tx_enc')),
  from_version INTEGER NOT NULL,
  to_version INTEGER NOT NULL,
  last_processed_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('running','completed','failed')),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS key_rotation_quarantine (
  id TEXT PRIMARY KEY NOT NULL,
  key_class TEXT NOT NULL CHECK (key_class IN ('email_enc','verif_token_enc','email_hmac','checkin_enc','relayer_tx_enc')),
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  key_version INTEGER NOT NULL,
  error_code TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  UNIQUE (key_class, table_name, record_id)
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  vault_id TEXT REFERENCES vaults(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  ip_hash TEXT,
  metadata_sanitized TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_vault_created ON audit_events(vault_id, created_at);
