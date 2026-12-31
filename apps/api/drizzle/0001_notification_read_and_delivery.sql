-- Everkeep Stage 2 M8.9 — Notification Read/Unread & Verified Delivery Migration (Forward-Only)
-- Recreates leaf table notification_attempts (zero incoming foreign keys, zero triggers).
-- Preserves all 14 original columns, types, defaults, NOT NULL, UNIQUE idempotency_key,
-- outgoing foreign keys (vault_id -> vaults ON DELETE CASCADE, job_id -> background_jobs ON DELETE SET NULL),
-- and recreates idx_notif_provider_msg.
-- Adds nullable delivered_at, nullable read_at, 'delivered' status CHECK value, and idx_notif_vault_sched.

CREATE TABLE notification_attempts_new (
  id TEXT PRIMARY KEY NOT NULL,
  vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES background_jobs(id) ON DELETE SET NULL,
  idempotency_key TEXT UNIQUE NOT NULL,
  template TEXT NOT NULL,
  recipient_hmac TEXT NOT NULL,
  hmac_key_version INTEGER NOT NULL DEFAULT 1,
  expected_vault_nonce TEXT,
  provider_message_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued','sending','sent','delivered','failed','suppressed','quota_deferred','stale_cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  scheduled_for INTEGER NOT NULL,
  sent_at INTEGER,
  delivered_at INTEGER,
  read_at INTEGER
);

INSERT INTO notification_attempts_new (
  id,
  vault_id,
  job_id,
  idempotency_key,
  template,
  recipient_hmac,
  hmac_key_version,
  expected_vault_nonce,
  provider_message_id,
  status,
  attempts,
  last_error,
  scheduled_for,
  sent_at,
  delivered_at,
  read_at
)
SELECT
  id,
  vault_id,
  job_id,
  idempotency_key,
  template,
  recipient_hmac,
  hmac_key_version,
  expected_vault_nonce,
  provider_message_id,
  status,
  attempts,
  last_error,
  scheduled_for,
  sent_at,
  NULL,
  NULL
FROM notification_attempts;

DROP TABLE notification_attempts;
ALTER TABLE notification_attempts_new RENAME TO notification_attempts;

CREATE INDEX IF NOT EXISTS idx_notif_provider_msg ON notification_attempts(provider_message_id);
CREATE INDEX IF NOT EXISTS idx_notif_vault_sched ON notification_attempts(vault_id, scheduled_for DESC);
