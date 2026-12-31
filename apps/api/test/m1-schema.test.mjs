import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_PATH = path.resolve(__dirname, "..", "drizzle", "0000_initial_schema.sql");
const MIGRATION_SQL = fs.readFileSync(MIGRATION_PATH, "utf8");

function openFreshDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(MIGRATION_SQL);
  return db;
}

const NOW = 1_766_000_000;
const OWNER_ID = "u-owner-1";
const OWNER_WALLET = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const VAULT_ID = "v-1";
const VAULT_ADDR = "0x1111111111111111111111111111111111111111";
const FACTORY_ADDR = "0x5f4ae696ac5ba2456b3f5beac07cb83efa3d4b94";
const TOKEN_ADDR = "0xbd875fbc6048461f703691793049da082cef9e78";
const BENE_WALLET_1 = "0x2222222222222222222222222222222222222222";
const RELAYER_ADDR = "0x3333333333333333333333333333333333333333";

function seedUserAndVault(db) {
  db.prepare(
    "INSERT INTO users (id, wallet_address, created_at, updated_at) VALUES (?, ?, ?, ?)",
  ).run(OWNER_ID, OWNER_WALLET, NOW, NOW);
  db.prepare(
    `INSERT INTO vaults (
      id, chain_id, owner_user_id, vault_address, factory_address, token_address,
      status, reserve_bps, interval_seconds, grace_seconds, created_block, last_synced_block,
      created_at, updated_at
    ) VALUES (?, 97, ?, ?, ?, ?, 'created', 7000, 1209600, 604800, 150650091, 150650091, ?, ?)`,
  ).run(VAULT_ID, OWNER_ID, VAULT_ADDR, FACTORY_ADDR, TOKEN_ADDR, NOW, NOW);
}

test("applies full initial migration with PRAGMA foreign_keys = ON and creates all 26 tables", () => {
  const db = openFreshDb();
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all();
  const names = rows.map((r) => r.name);

  const expected = [
    "audit_events",
    "auth_nonces",
    "auth_sessions",
    "background_jobs",
    "beneficiaries",
    "beneficiary_email_verifications",
    "beneficiary_wallet_challenges",
    "blockchain_events",
    "blockchain_transactions",
    "check_in_records",
    "key_rotation_quarantine",
    "key_rotation_runs",
    "notification_attempts",
    "notification_preferences",
    "owner_email_verifications",
    "rate_limit_buckets",
    "relayer_nonce_locks",
    "relayer_transactions",
    "signed_checkin_requests",
    "sync_cursors",
    "usage_counters",
    "vault_config_snapshots",
    "vault_relay_locks",
    "vaults",
    "webhook_receipts",
    "users",
  ].sort();

  assert.deepEqual(names, expected);

  // Confirm zero forbidden plaintext financial/email columns exist anywhere.
  for (const table of names) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name.toLowerCase());
    for (const forbidden of ["allocation_bps", "email_plaintext", "balance", "amount", "raw_ip", "private_key"]) {
      assert.equal(
        cols.some((c) => c === forbidden),
        false,
        `Forbidden column "${forbidden}" found in table "${table}"`,
      );
    }
  }
});

test("enforces users lowercase wallet and all-or-none encrypted email CHECK constraints", () => {
  const db = openFreshDb();

  // Reject uppercase wallet
  assert.throws(() => {
    db.prepare("INSERT INTO users (id, wallet_address, created_at, updated_at) VALUES (?, ?, ?, ?)").run(
      "u1",
      OWNER_WALLET.toUpperCase(),
      NOW,
      NOW,
    );
  }, /CHECK constraint failed/);

  // Reject partial email fields (HMAC set without ciphertext)
  assert.throws(() => {
    db.prepare(
      "INSERT INTO users (id, wallet_address, email_hmac, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("u2", OWNER_WALLET, "abc", NOW, NOW);
  }, /CHECK constraint failed/);

  // Allow all-NULL email fields
  db.prepare("INSERT INTO users (id, wallet_address, created_at, updated_at) VALUES (?, ?, ?, ?)").run(
    "u-null",
    OWNER_WALLET,
    NOW,
    NOW,
  );

  // Allow all-populated email fields
  db.prepare(
    `INSERT INTO users (
      id, wallet_address, email_ciphertext, email_iv, email_tag, email_hmac, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run("u-full", BENE_WALLET_1, new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3]), "h1", NOW, NOW);
});

test("enforces Chain ID 97, range checks, and real foreign keys on vaults and audit_events", () => {
  const db = openFreshDb();
  seedUserAndVault(db);

  // Reject mainnet chain_id = 56
  assert.throws(() => {
    db.prepare(
      "INSERT INTO auth_nonces (nonce, wallet_address, domain, uri, chain_id, message, expires_at) VALUES (?, ?, ?, ?, 56, ?, ?)",
    ).run("n1", OWNER_WALLET, "everkeep.local", "https://everkeep.local", "msg", NOW + 300);
  }, /CHECK constraint failed/);

  // Reject foreign key violation on auth_sessions
  assert.throws(() => {
    db.prepare(
      "INSERT INTO auth_sessions (id, user_id, token_hash, csrf_token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("s1", "non-existent-user", "th1", "ch1", NOW + 3600, NOW);
  }, /FOREIGN KEY constraint failed/);

  // Reject reserve_bps outside 1000..9000
  assert.throws(() => {
    db.prepare("UPDATE vaults SET reserve_bps = 9500 WHERE id = ?").run(VAULT_ID);
  }, /CHECK constraint failed/);

  // Reject interval_seconds outside 7..90 days
  assert.throws(() => {
    db.prepare("UPDATE vaults SET interval_seconds = 100 WHERE id = ?").run(VAULT_ID);
  }, /CHECK constraint failed/);

  // Reject grace_seconds outside 3..30 days
  assert.throws(() => {
    db.prepare("UPDATE vaults SET grace_seconds = 100 WHERE id = ?").run(VAULT_ID);
  }, /CHECK constraint failed/);

  // audit_events uses genuine FKs with ON DELETE SET NULL
  const tempUserId = "u-temp";
  db.prepare("INSERT INTO users (id, wallet_address, created_at, updated_at) VALUES (?, ?, ?, ?)").run(
    tempUserId,
    BENE_WALLET_1,
    NOW,
    NOW,
  );
  db.prepare(
    "INSERT INTO audit_events (id, user_id, vault_id, action, metadata_sanitized, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run("a1", tempUserId, VAULT_ID, "test_action", "{}", NOW);
  db.prepare("DELETE FROM users WHERE id = ?").run(tempUserId);
  const auditRow = db.prepare("SELECT user_id, vault_id FROM audit_events WHERE id = 'a1'").get();
  assert.equal(auditRow.user_id, null);
  assert.equal(auditRow.vault_id, VAULT_ID);
});

test("enforces beneficiaries lifecycle_status / is_active consistency and partial unique slot indexes", () => {
  const db = openFreshDb();
  seedUserAndVault(db);

  // Reject is_active = 1 with lifecycle_status = 'removed'
  assert.throws(() => {
    db.prepare(
      `INSERT INTO beneficiaries (
        id, vault_id, wallet_address, position, email_ciphertext, email_iv, email_tag, email_hmac,
        lifecycle_status, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, 'removed', 1, ?, ?)`,
    ).run("b-bad", VAULT_ID, BENE_WALLET_1, new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3]), "h", NOW, NOW);
  }, /CHECK constraint failed/);

  // Insert active beneficiary at slot 0
  db.prepare(
    `INSERT INTO beneficiaries (
      id, vault_id, wallet_address, position, email_ciphertext, email_iv, email_tag, email_hmac,
      lifecycle_status, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, 'designated', 1, ?, ?)`,
  ).run("b1", VAULT_ID, BENE_WALLET_1, new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3]), "h", NOW, NOW);

  // Duplicate active wallet rejected
  assert.throws(() => {
    db.prepare(
      `INSERT INTO beneficiaries (
        id, vault_id, wallet_address, position, email_ciphertext, email_iv, email_tag, email_hmac,
        lifecycle_status, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, 'designated', 1, ?, ?)`,
    ).run("b2", VAULT_ID, BENE_WALLET_1, new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3]), "h", NOW, NOW);
  }, /UNIQUE constraint failed/);

  // Remove b1, then reusing same wallet & slot 0 succeeds cleanly
  db.prepare("UPDATE beneficiaries SET lifecycle_status = 'removed', is_active = 0 WHERE id = 'b1'").run();
  db.prepare(
    `INSERT INTO beneficiaries (
      id, vault_id, wallet_address, position, email_ciphertext, email_iv, email_tag, email_hmac,
      lifecycle_status, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, 'email_pending', 1, ?, ?)`,
  ).run("b3", VAULT_ID, BENE_WALLET_1, new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3]), "h", NOW, NOW);
});

test("enforces verification-token all-or-none wipe CHECK and verif_token_enc key_class CHECK", () => {
  const db = openFreshDb();
  seedUserAndVault(db);

  // Reject unwiped ciphertext with wiped_at set
  assert.throws(() => {
    db.prepare(
      `INSERT INTO owner_email_verifications (
        id, user_id, email_hmac, token_hash,
        delivery_token_ciphertext, delivery_token_iv, delivery_token_tag, delivery_token_wiped_at,
        expires_at, created_at
      ) VALUES (?, ?, 'h', 'th-bad', ?, ?, ?, ?, ?, ?)`,
    ).run("ov-bad", OWNER_ID, new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3]), NOW, NOW + 86400, NOW);
  }, /CHECK constraint failed/);

  // Accept active encrypted delivery token with wiped_at NULL
  db.prepare(
    `INSERT INTO owner_email_verifications (
      id, user_id, email_hmac, token_hash,
      delivery_token_ciphertext, delivery_token_iv, delivery_token_tag, delivery_token_wiped_at,
      expires_at, created_at
    ) VALUES (?, ?, 'h', 'th-ok', ?, ?, ?, NULL, ?, ?)`,
  ).run("ov-ok", OWNER_ID, new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3]), NOW + 86400, NOW);

  // Accept wiped state (all three NULL + wiped_at NOT NULL)
  db.prepare(
    `UPDATE owner_email_verifications
     SET delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL, delivery_token_wiped_at = ?
     WHERE id = 'ov-ok'`,
  ).run(NOW + 5);

  // Accept 'verif_token_enc' in key_rotation_runs and key_rotation_quarantine; reject unknown key_class
  db.prepare(
    "INSERT INTO key_rotation_runs (id, key_class, from_version, to_version, status, updated_at) VALUES ('kr1', 'verif_token_enc', 1, 2, 'running', ?)",
  ).run(NOW);
  db.prepare(
    "INSERT INTO key_rotation_quarantine (id, key_class, table_name, record_id, key_version, error_code, created_at) VALUES ('kq1', 'verif_token_enc', 'owner_email_verifications', 'ov-ok', 1, 'DECRYPT_FAIL', ?)",
  ).run(NOW);

  assert.throws(() => {
    db.prepare(
      "INSERT INTO key_rotation_runs (id, key_class, from_version, to_version, status, updated_at) VALUES ('kr-bad', 'unknown_class', 1, 2, 'running', ?)",
    ).run(NOW);
  }, /CHECK constraint failed/);

  // Composite UNIQUE (key_class, table_name, record_id) enforced
  assert.throws(() => {
    db.prepare(
      "INSERT INTO key_rotation_quarantine (id, key_class, table_name, record_id, key_version, error_code, created_at) VALUES ('kq2', 'verif_token_enc', 'owner_email_verifications', 'ov-ok', 1, 'DECRYPT_FAIL', ?)",
    ).run(NOW);
  }, /UNIQUE constraint failed/);
});

test("allows multiple replaced/superseded relayer_transactions per EOA nonce while enforcing single active row", () => {
  const db = openFreshDb();
  seedUserAndVault(db);

  db.prepare(
    "INSERT INTO check_in_records (id, vault_id, mode, vault_eip712_nonce, status, created_at, updated_at) VALUES ('ci1', ?, 'relayed', '0', 'signed', ?, ?)",
  ).run(VAULT_ID, NOW, NOW);
  db.prepare(
    "INSERT INTO relayer_nonce_locks (relayer_address, chain_id, next_nonce, updated_at) VALUES (?, 97, 1, ?)",
  ).run(RELAYER_ADDR, NOW);

  // Two 'replaced' rows + one 'superseded' row + one active 'submitted' row for EOA nonce 0
  const insertTx = db.prepare(
    `INSERT INTO relayer_transactions (
      id, chain_id, relayer_address, check_in_record_id, eoa_nonce, tx_hash, gas_price_wei, status, created_at, updated_at
    ) VALUES (?, 97, ?, 'ci1', 0, ?, '1000000000', ?, ?, ?)`,
  );
  insertTx.run("tx1", RELAYER_ADDR, "0xaaa", "replaced", NOW, NOW);
  insertTx.run("tx2", RELAYER_ADDR, "0xbbb", "replaced", NOW, NOW);
  insertTx.run("tx3", RELAYER_ADDR, "0xccc", "superseded", NOW, NOW);
  insertTx.run("tx4", RELAYER_ADDR, "0xddd", "submitted", NOW, NOW);

  // A second active row for the same EOA nonce must be rejected
  assert.throws(() => {
    insertTx.run("tx5", RELAYER_ADDR, "0xeee", "signed", NOW, NOW);
  }, /UNIQUE constraint failed/);
});

test("enforces atomic webhook processing_token idempotency and rate_limit_buckets window rollover", () => {
  const db = openFreshDb();
  seedUserAndVault(db);

  // Notification attempt in 'sending'
  db.prepare(
    `INSERT INTO notification_attempts (
      id, vault_id, idempotency_key, template, recipient_hmac, status, scheduled_for
    ) VALUES ('n1', ?, 'idem-1', 'verify_email', 'h1', 'sending', ?)`,
  ).run(VAULT_ID, NOW);
  db.prepare("UPDATE notification_attempts SET provider_message_id = 'msg-123' WHERE id = 'n1'").run();

  const insertReceipt = db.prepare(
    "INSERT INTO webhook_receipts (svix_id, processing_token, event_type, provider_message_id, svix_timestamp, processed_at) VALUES (?, ?, 'email.delivered', 'msg-123', ?, ?) ON CONFLICT(svix_id) DO NOTHING",
  );
  const updateNotif = db.prepare(
    `UPDATE notification_attempts SET status = ?
     WHERE provider_message_id = 'msg-123'
       AND EXISTS (SELECT 1 FROM webhook_receipts w WHERE w.svix_id = ? AND w.processing_token = ?)`,
  );

  // First webhook with token-A succeeds
  insertReceipt.run("svix-1", "token-A", NOW, NOW);
  const r1 = updateNotif.run("sent", "svix-1", "token-A");
  assert.equal(r1.changes, 1);

  // Duplicate webhook at the exact same timestamp with fresh token-B is a guaranteed no-op
  insertReceipt.run("svix-1", "token-B", NOW, NOW);
  const r2 = updateNotif.run("failed", "svix-1", "token-B");
  assert.equal(r2.changes, 0);
  assert.equal(db.prepare("SELECT status FROM notification_attempts WHERE id = 'n1'").get().status, "sent");

  // Rate limit bucket rollover test (limit = 2, window = 600s)
  const upsertLimit = db.prepare(`
    INSERT INTO rate_limit_buckets (bucket_key, window_start, count, expires_at)
    VALUES (?1, ?2, 1, ?3)
    ON CONFLICT(bucket_key) DO UPDATE SET
      count        = CASE WHEN rate_limit_buckets.expires_at <= ?2 THEN 1 ELSE rate_limit_buckets.count + 1 END,
      window_start = CASE WHEN rate_limit_buckets.expires_at <= ?2 THEN ?2 ELSE rate_limit_buckets.window_start END,
      expires_at   = CASE WHEN rate_limit_buckets.expires_at <= ?2 THEN ?3 ELSE rate_limit_buckets.expires_at END
    WHERE rate_limit_buckets.expires_at <= ?2 OR rate_limit_buckets.count < ?4
    RETURNING count, window_start, expires_at;
  `);

  assert.equal(upsertLimit.get("ip:abc", NOW, NOW + 600, 2).count, 1);
  assert.equal(upsertLimit.get("ip:abc", NOW + 10, NOW + 610, 2).count, 2);
  // 3rd request within window is rejected (no row returned)
  assert.equal(upsertLimit.get("ip:abc", NOW + 20, NOW + 620, 2), undefined);
  // Request after window expiry resets cleanly to 1
  assert.equal(upsertLimit.get("ip:abc", NOW + 600, NOW + 1200, 2).count, 1);
});
