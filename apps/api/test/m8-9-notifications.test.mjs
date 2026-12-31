import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { Wallet } from "ethers";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const M0_SQL = fs.readFileSync(path.resolve(__dirname, "..", "drizzle", "0000_initial_schema.sql"), "utf8");
const M1_SQL = fs.readFileSync(
  path.resolve(__dirname, "..", "drizzle", "0001_notification_read_and_delivery.sql"),
  "utf8",
);

const OUT_DIR = path.resolve(__dirname, ".tmp-m89-bundle");
fs.mkdirSync(OUT_DIR, { recursive: true });
const BUNDLE_FILE = path.join(OUT_DIR, "worker.mjs");

await build({
  entryPoints: [path.resolve(__dirname, "..", "src", "index.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  outfile: BUNDLE_FILE,
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker", "browser", "import", "default"],
});

const { app } = await import(`file://${BUNDLE_FILE.replaceAll("\\", "/")}`);

test.after(() => {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
});

const ORIGIN = "https://everkeep.pages.dev";
const TEST_IP_KEY = "test-rate-limit-hmac-secret-32-bytes-ok";
const NOW = 1_766_000_000;
const OWNER_1 = "u-1";
const OWNER_2 = "u-2";
const VAULT_1 = "v-1";
const VAULT_2 = "v-2";

function makeD1(sqliteDb) {
  const wrapStmt = (sql, boundArgs = []) => ({
    sql,
    boundArgs,
    bind(...args) {
      return wrapStmt(sql, args);
    },
    async first() {
      const row = sqliteDb.prepare(sql).get(...boundArgs);
      return row ?? null;
    },
    async all() {
      const results = sqliteDb.prepare(sql).all(...boundArgs);
      return { success: true, results };
    },
    async run() {
      const res = sqliteDb.prepare(sql).run(...boundArgs);
      return { success: true, meta: { changes: Number(res.changes ?? 0) } };
    },
  });

  return {
    prepare(sql) {
      return wrapStmt(sql);
    },
    async batch(statements) {
      sqliteDb.exec("BEGIN IMMEDIATE;");
      try {
        const results = [];
        for (const s of statements) {
          const res = sqliteDb.prepare(s.sql).run(...s.boundArgs);
          results.push({ success: true, meta: { changes: Number(res.changes ?? 0) } });
        }
        sqliteDb.exec("COMMIT;");
        return results;
      } catch (err) {
        sqliteDb.exec("ROLLBACK;");
        throw err;
      }
    },
  };
}

function makeEnv(withMigration0001 = true) {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec("PRAGMA foreign_keys = ON;");
  sqliteDb.exec(M0_SQL);
  if (withMigration0001) {
    sqliteDb.exec(M1_SQL);
  }

  const env = {
    DB: makeD1(sqliteDb),
    JOBS_QUEUE: { async send() {} },
    DLQ: { async send() {} },
    EDGE_RATE_LIMITER: { async limit() { return { success: true }; } },
    ENVIRONMENT: "preview",
    CHAIN_ID: "97",
    FACTORY_ADDRESS: "0x30a904308e8bd903e236e93b4e09342b0a09d08f",
    CUSDC_MOCK_ADDRESS: "0xbd875fbc6048461f703691793049da082cef9e78",
    USDC_MOCK_ADDRESS: "0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc",
    BSC_TESTNET_RPC_PRIMARY: "https://bsc-testnet-dataseed.bnbchain.org",
    BSC_TESTNET_RPC_FALLBACK: "https://bsc-testnet-rpc.publicnode.com",
    MAX_CHECK_IN_SIG_LIFETIME_SECONDS: "900",
    QUEUE_OPS_SOFT_CAP_DAILY: "6000",
    D1_WRITES_SOFT_CAP_DAILY: "70000",
    RESEND_EMAILS_SOFT_CAP_DAILY: "80",
    RETENTION_NOTIFICATION_DAYS: "30",
    MAX_REORG_SEARCH_DEPTH: "100",
    RATE_LIMIT_IP_KEY: TEST_IP_KEY,
  };

  return { sqliteDb, env };
}

async function req(env, urlPath, init = {}) {
  const headers = new Headers(init.headers || {});
  if (!headers.has("cf-connecting-ip")) {
    headers.set("cf-connecting-ip", "203.0.113.55");
  }
  if (init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const url = urlPath.startsWith("http") ? urlPath : `${ORIGIN}${urlPath}`;
  return app.fetch(new Request(url, { ...init, headers }), env);
}

function extractCookieValue(setCookieHeader, name) {
  assert.ok(setCookieHeader, "Missing Set-Cookie header");
  const match = setCookieHeader.match(new RegExp(`${name}=([^;]+)`));
  assert.ok(match, `Cookie ${name} not found in ${setCookieHeader}`);
  return match[1];
}

async function signInWallet(env, wallet, ip) {
  const nonceResp = await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    headers: { "cf-connecting-ip": ip },
    body: JSON.stringify({ walletAddress: wallet.address, chainId: 97 }),
  });
  assert.equal(nonceResp.status, 200);
  const { nonce, message } = await nonceResp.json();
  const signature = await wallet.signMessage(message);

  const verifyResp = await req(env, "/api/v1/auth/verify", {
    method: "POST",
    headers: { "cf-connecting-ip": ip },
    body: JSON.stringify({ walletAddress: wallet.address, nonce, signature, chainId: 97 }),
  });
  assert.equal(verifyResp.status, 200);
  const sessionToken = extractCookieValue(verifyResp.headers.get("set-cookie"), "__Host-ek_session");
  const verifyBody = await verifyResp.json();
  return {
    userId: verifyBody.user.id,
    walletAddress: verifyBody.user.walletAddress,
    cookie: `__Host-ek_session=${sessionToken}`,
    csrfToken: verifyBody.csrfToken,
  };
}

function seedVault(sqliteDb, vaultId, ownerUserId, vaultAddress) {
  sqliteDb
    .prepare(
      `INSERT INTO vaults (
        id, chain_id, owner_user_id, vault_address, factory_address, token_address,
        status, reserve_bps, interval_seconds, grace_seconds, created_block, last_synced_block,
        created_at, updated_at
      ) VALUES (?, 97, ?, ?, ?, ?, 'active', 7000, 1209600, 604800, 150871573, 150871580, ?, ?)`,
    )
    .run(
      vaultId,
      ownerUserId,
      vaultAddress,
      "0x30a904308e8bd903e236e93b4e09342b0a09d08f",
      "0xbd875fbc6048461f703691793049da082cef9e78",
      NOW,
      NOW,
    );
}

function seedNotification(sqliteDb, {
  id,
  vaultId,
  template = "check_in_reminder",
  status = "sent",
  scheduledFor = NOW,
  sentAt = NOW - 10,
  deliveredAt = null,
  readAt = null,
  providerMessageId = `msg-${id}`,
  lastError = "internal-secret-err",
}) {
  sqliteDb
    .prepare(
      `INSERT INTO notification_attempts (
        id, vault_id, job_id, idempotency_key, template, recipient_hmac,
        hmac_key_version, provider_message_id, status, attempts, last_error,
        scheduled_for, sent_at, delivered_at, read_at
      ) VALUES (?, ?, NULL, ?, ?, ?, 1, ?, ?, 1, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      vaultId,
      `idem-${id}`,
      template,
      `secret-hmac-${id}`,
      providerMessageId,
      status,
      lastError,
      scheduledFor,
      sentAt,
      deliveredAt,
      readAt,
    );
}

function openAndSeedPreMigrationDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(M0_SQL);

  db.prepare("INSERT INTO users (id, wallet_address, created_at, updated_at) VALUES (?, ?, ?, ?)").run(
    OWNER_1,
    "0x1111111111111111111111111111111111111111",
    NOW,
    NOW,
  );
  db.prepare("INSERT INTO users (id, wallet_address, created_at, updated_at) VALUES (?, ?, ?, ?)").run(
    OWNER_2,
    "0x2222222222222222222222222222222222222222",
    NOW,
    NOW,
  );
  seedVault(db, VAULT_1, OWNER_1, "0xaaaa111111111111111111111111111111111111");
  seedVault(db, VAULT_2, OWNER_2, "0xbbbb222222222222222222222222222222222222");

  db.prepare(
    `INSERT INTO notification_attempts (
      id, vault_id, job_id, idempotency_key, template, recipient_hmac,
      hmac_key_version, provider_message_id, status, attempts, last_error, scheduled_for, sent_at
    ) VALUES (?, ?, NULL, ?, ?, ?, 1, ?, 'sent', 1, NULL, ?, ?)`,
  ).run("n-existing", VAULT_1, "idem-existing", "check_in_reminder", "hmac-1", "msg-existing", NOW - 100, NOW - 90);

  return db;
}

// ---------------------------------------------------------------------------
// Migration & Schema Integrity Tests
// ---------------------------------------------------------------------------

test("M8.9 migration preserves existing rows, foreign keys, unique constraints, indexes, and validates delivered CHECK", () => {
  const db = openAndSeedPreMigrationDb();
  try {
    db.exec(M1_SQL);

    const row = db.prepare("SELECT * FROM notification_attempts WHERE id = ?").get("n-existing");
    assert.equal(row.vault_id, VAULT_1);
    assert.equal(row.status, "sent");
    assert.equal(row.sent_at, NOW - 90);
    assert.equal(row.delivered_at, null);
    assert.equal(row.read_at, null);

    const fkErrors = db.prepare("PRAGMA foreign_key_check(notification_attempts)").all();
    assert.deepEqual(fkErrors, []);

    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'notification_attempts'")
      .all()
      .map((r) => r.name);
    assert.ok(indexes.includes("idx_notif_provider_msg"));
    assert.ok(indexes.includes("idx_notif_vault_sched"));

    db.prepare(
      `INSERT INTO notification_attempts (
        id, vault_id, idempotency_key, template, recipient_hmac, status, scheduled_for, delivered_at
      ) VALUES ('n-delivered', ?, 'idem-deliv', 'vault_activated', 'hmac-2', 'delivered', ?, ?)`,
    ).run(VAULT_1, NOW, NOW + 5);

    assert.throws(() =>
      db
        .prepare(
          `INSERT INTO notification_attempts (
            id, vault_id, idempotency_key, template, recipient_hmac, status, scheduled_for
          ) VALUES ('n-bad', ?, 'idem-bad', 'vault_activated', 'hmac-3', 'unknown_status', ?)`,
        )
        .run(VAULT_1, NOW),
    );

    assert.throws(() =>
      db
        .prepare(
          `INSERT INTO notification_attempts (
            id, vault_id, idempotency_key, template, recipient_hmac, status, scheduled_for
          ) VALUES ('n-dup', ?, 'idem-existing', 'vault_activated', 'hmac-4', 'queued', ?)`,
        )
        .run(VAULT_1, NOW),
    );

    assert.throws(() =>
      db
        .prepare(
          `INSERT INTO notification_attempts (
            id, vault_id, idempotency_key, template, recipient_hmac, status, scheduled_for
          ) VALUES ('n-fk', 'nonexistent-vault', 'idem-fk', 'vault_activated', 'hmac-5', 'queued', ?)`,
        )
        .run(NOW),
    );
  } finally {
    db.close();
  }
});

test("Resend email.complained sets delivered WITHOUT setting delivered_at or last_error", () => {
  const db = openAndSeedPreMigrationDb();
  try {
    db.exec(M1_SQL);

    db.prepare(
      `INSERT INTO webhook_receipts (svix_id, processing_token, event_type, provider_message_id, svix_timestamp, processed_at)
       VALUES ('svix-1', 'tok-1', 'email.complained', 'msg-existing', ?, ?)`,
    ).run(NOW, NOW);
    db.prepare(
      `UPDATE notification_attempts
       SET status = 'delivered'
       WHERE provider_message_id = 'msg-existing'
         AND status IN ('queued','sending','sent')
         AND EXISTS (SELECT 1 FROM webhook_receipts w WHERE w.svix_id = 'svix-1' AND w.processing_token = 'tok-1')`,
    ).run();

    const afterComplaint = db
      .prepare("SELECT status, delivered_at, last_error FROM notification_attempts WHERE id = 'n-existing'")
      .get();
    assert.equal(afterComplaint.status, "delivered");
    assert.equal(afterComplaint.delivered_at, null);
    assert.equal(afterComplaint.last_error, null);
  } finally {
    db.close();
  }
});

// ---------------------------------------------------------------------------
// Hono HTTP Integration Tests — GET /api/v1/notifications
// ---------------------------------------------------------------------------

test("HTTP GET /api/v1/notifications enforces auth, isolates owners, strips private fields, and distinguishes sent vs delivered", async () => {
  const { env, sqliteDb } = makeEnv();
  try {
    const unauth = await req(env, "/api/v1/notifications");
    assert.equal(unauth.status, 401);

    const w1 = Wallet.createRandom();
    const w2 = Wallet.createRandom();
    const s1 = await signInWallet(env, w1, "198.51.100.1");
    const s2 = await signInWallet(env, w2, "198.51.100.2");

    seedVault(sqliteDb, "vault-owner-1", s1.userId, "0xaaaa000000000000000000000000000000000001");
    seedVault(sqliteDb, "vault-owner-2", s2.userId, "0xbbbb000000000000000000000000000000000002");

    seedNotification(sqliteDb, {
      id: "n-1",
      vaultId: "vault-owner-1",
      template: "check_in_reminder",
      status: "sent",
      scheduledFor: NOW + 100,
      deliveredAt: null,
      readAt: null,
    });
    seedNotification(sqliteDb, {
      id: "n-2",
      vaultId: "vault-owner-1",
      template: "vault_activated",
      status: "delivered",
      scheduledFor: NOW + 200,
      deliveredAt: NOW + 210,
      readAt: NOW + 250,
    });
    seedNotification(sqliteDb, {
      id: "n-other",
      vaultId: "vault-owner-2",
      template: "beneficiary_verified",
      status: "delivered",
      scheduledFor: NOW + 300,
      deliveredAt: NOW + 310,
      readAt: null,
    });

    // Safe GET requires session cookie (CSRF/Origin are NOT required on safe GET reads per requireSessionAndCsrf(c, false))
    const resp = await req(env, "/api/v1/notifications", {
      headers: { cookie: s1.cookie },
    });
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get("cache-control"), "no-store");
    const body = await resp.json();

    assert.equal(body.total, 2);
    assert.equal(body.unreadCount, 1);
    assert.equal(body.limit, 25);
    assert.equal(body.offset, 0);
    assert.equal(body.hasMore, false);
    assert.deepEqual(body.items.map((i) => i.id), ["n-2", "n-1"]);

    // Status distinction: delivered vs sent
    assert.equal(body.items[0].status, "delivered");
    assert.equal(body.items[0].deliveredAt, NOW + 210);
    assert.equal(body.items[0].isRead, true);
    assert.equal(body.items[1].status, "sent");
    assert.equal(body.items[1].deliveredAt, null);
    assert.equal(body.items[1].isRead, false);

    // Privacy check: no private fields leaked
    for (const item of body.items) {
      assert.equal("recipientHmac" in item, false);
      assert.equal("recipient_hmac" in item, false);
      assert.equal("providerMessageId" in item, false);
      assert.equal("provider_message_id" in item, false);
      assert.equal("lastError" in item, false);
      assert.equal("last_error" in item, false);
      assert.equal("email" in item, false);
    }
    const serialized = JSON.stringify(body);
    assert.doesNotMatch(serialized, /secret-hmac|internal-secret-err|msg-n-|n-other/);
  } finally {
    sqliteDb.close();
  }
});

test("HTTP GET /api/v1/notifications handles pagination and clamps invalid limit/offset safely", async () => {
  const { env, sqliteDb } = makeEnv();
  try {
    const w1 = Wallet.createRandom();
    const s1 = await signInWallet(env, w1, "198.51.100.10");
    seedVault(sqliteDb, "vault-p1", s1.userId, "0xcccc000000000000000000000000000000000001");

    for (let i = 1; i <= 3; i++) {
      seedNotification(sqliteDb, {
        id: `p-${i}`,
        vaultId: "vault-p1",
        scheduledFor: NOW + i * 10,
        readAt: i === 3 ? NOW + 50 : null,
      });
    }

    // Explicit limit=2, offset=0
    const p1 = await (await req(env, "/api/v1/notifications?limit=2&offset=0", {
      headers: { cookie: s1.cookie },
    })).json();
    assert.equal(p1.total, 3);
    assert.equal(p1.unreadCount, 2);
    assert.equal(p1.limit, 2);
    assert.equal(p1.offset, 0);
    assert.equal(p1.hasMore, true);
    assert.deepEqual(p1.items.map((x) => x.id), ["p-3", "p-2"]);

    // Second page: limit=2, offset=2
    const p2 = await (await req(env, "/api/v1/notifications?limit=2&offset=2", {
      headers: { cookie: s1.cookie },
    })).json();
    assert.equal(p2.hasMore, false);
    assert.deepEqual(p2.items.map((x) => x.id), ["p-1"]);

    // Out-of-bounds limit (<1, >50) and negative/non-integer offset fall back to defaults (25, 0)
    const badLow = await (await req(env, "/api/v1/notifications?limit=0&offset=-5", {
      headers: { cookie: s1.cookie },
    })).json();
    assert.equal(badLow.limit, 25);
    assert.equal(badLow.offset, 0);

    const badHigh = await (await req(env, "/api/v1/notifications?limit=500&offset=abc", {
      headers: { cookie: s1.cookie },
    })).json();
    assert.equal(badHigh.limit, 25);
    assert.equal(badHigh.offset, 0);
  } finally {
    sqliteDb.close();
  }
});

// ---------------------------------------------------------------------------
// Hono HTTP Integration Tests — POST /api/v1/notifications/:id/read
// ---------------------------------------------------------------------------

test("HTTP POST /api/v1/notifications/:id/read enforces auth, Origin, CSRF, isolation, 404, and idempotency", async () => {
  const { env, sqliteDb } = makeEnv();
  try {
    const w1 = Wallet.createRandom();
    const w2 = Wallet.createRandom();
    const s1 = await signInWallet(env, w1, "198.51.100.21");
    const s2 = await signInWallet(env, w2, "198.51.100.22");

    seedVault(sqliteDb, "vault-r1", s1.userId, "0xdddd000000000000000000000000000000000001");
    seedVault(sqliteDb, "vault-r2", s2.userId, "0xeeee000000000000000000000000000000000002");

    seedNotification(sqliteDb, { id: "r-own", vaultId: "vault-r1", readAt: null });
    seedNotification(sqliteDb, { id: "r-other", vaultId: "vault-r2", readAt: null });

    // 1. Unauthenticated rejected (403 Origin check if missing, 401 if Origin valid)
    const noAuth = await req(env, "/api/v1/notifications/r-own/read", {
      method: "POST",
      headers: { origin: ORIGIN },
    });
    assert.equal(noAuth.status, 401);

    // 2. Invalid Origin rejected (403)
    const badOrigin = await req(env, "/api/v1/notifications/r-own/read", {
      method: "POST",
      headers: { cookie: s1.cookie, origin: "https://evil.example", "x-csrf-token": s1.csrfToken },
    });
    assert.equal(badOrigin.status, 403);

    // 3. Missing CSRF rejected (403)
    const noCsrf = await req(env, "/api/v1/notifications/r-own/read", {
      method: "POST",
      headers: { cookie: s1.cookie, origin: ORIGIN },
    });
    assert.equal(noCsrf.status, 403);

    // 4. Invalid CSRF rejected (403)
    const badCsrf = await req(env, "/api/v1/notifications/r-own/read", {
      method: "POST",
      headers: { cookie: s1.cookie, origin: ORIGIN, "x-csrf-token": "00".repeat(32) },
    });
    assert.equal(badCsrf.status, 403);

    // 5. Cross-wallet attempt returns 404 and leaves other owner's row unread
    const cross = await req(env, "/api/v1/notifications/r-other/read", {
      method: "POST",
      headers: { cookie: s1.cookie, origin: ORIGIN, "x-csrf-token": s1.csrfToken },
    });
    assert.equal(cross.status, 404);
    assert.equal(sqliteDb.prepare("SELECT read_at FROM notification_attempts WHERE id = 'r-other'").get().read_at, null);

    // 6. Nonexistent ID returns 404
    const missing = await req(env, "/api/v1/notifications/does-not-exist/read", {
      method: "POST",
      headers: { cookie: s1.cookie, origin: ORIGIN, "x-csrf-token": s1.csrfToken },
    });
    assert.equal(missing.status, 404);

    // 7. Malformed ID handled safely (404, no crash)
    const malformed = await req(env, "/api/v1/notifications/'%20OR%201=1--/read", {
      method: "POST",
      headers: { cookie: s1.cookie, origin: ORIGIN, "x-csrf-token": s1.csrfToken },
    });
    assert.equal(malformed.status, 404);

    // 8. Valid mark-read succeeds and persists read_at
    const ok1 = await req(env, "/api/v1/notifications/r-own/read", {
      method: "POST",
      headers: { cookie: s1.cookie, origin: ORIGIN, "x-csrf-token": s1.csrfToken },
    });
    assert.equal(ok1.status, 200);
    const body1 = await ok1.json();
    assert.equal(body1.id, "r-own");
    assert.equal(body1.isRead, true);
    assert.equal(typeof body1.readAt, "number");

    // 9. Repeated request is idempotent and does NOT overwrite read_at
    const ok2 = await req(env, "/api/v1/notifications/r-own/read", {
      method: "POST",
      headers: { cookie: s1.cookie, origin: ORIGIN, "x-csrf-token": s1.csrfToken },
    });
    assert.equal(ok2.status, 200);
    const body2 = await ok2.json();
    assert.equal(body2.readAt, body1.readAt);
    assert.equal(
      sqliteDb.prepare("SELECT read_at FROM notification_attempts WHERE id = 'r-own'").get().read_at,
      body1.readAt,
    );
  } finally {
    sqliteDb.close();
  }
});

// ---------------------------------------------------------------------------
// Hono HTTP Integration Tests — POST /api/v1/notifications/read-all
// ---------------------------------------------------------------------------

test("HTTP POST /api/v1/notifications/read-all enforces auth, Origin, CSRF, owner isolation, and idempotency", async () => {
  const { env, sqliteDb } = makeEnv();
  try {
    const w1 = Wallet.createRandom();
    const w2 = Wallet.createRandom();
    const s1 = await signInWallet(env, w1, "198.51.100.31");
    const s2 = await signInWallet(env, w2, "198.51.100.32");

    seedVault(sqliteDb, "vault-a1", s1.userId, "0x1111aaaa00000000000000000000000000000001");
    seedVault(sqliteDb, "vault-a2", s2.userId, "0x2222bbbb00000000000000000000000000000002");

    seedNotification(sqliteDb, { id: "a-1", vaultId: "vault-a1", readAt: null });
    seedNotification(sqliteDb, { id: "a-2", vaultId: "vault-a1", readAt: null });
    seedNotification(sqliteDb, { id: "a-3", vaultId: "vault-a1", readAt: NOW - 50 });
    seedNotification(sqliteDb, { id: "b-1", vaultId: "vault-a2", readAt: null });

    // Unauthenticated
    assert.equal(
      (await req(env, "/api/v1/notifications/read-all", { method: "POST", headers: { origin: ORIGIN } })).status,
      401,
    );

    // Invalid Origin
    assert.equal(
      (
        await req(env, "/api/v1/notifications/read-all", {
          method: "POST",
          headers: { cookie: s1.cookie, origin: "https://attacker.example", "x-csrf-token": s1.csrfToken },
        })
      ).status,
      403,
    );

    // Missing CSRF
    assert.equal(
      (
        await req(env, "/api/v1/notifications/read-all", {
          method: "POST",
          headers: { cookie: s1.cookie, origin: ORIGIN },
        })
      ).status,
      403,
    );

    // Valid read-all updates only owner 1's 2 unread notifications
    const ok1 = await req(env, "/api/v1/notifications/read-all", {
      method: "POST",
      headers: { cookie: s1.cookie, origin: ORIGIN, "x-csrf-token": s1.csrfToken },
    });
    assert.equal(ok1.status, 200);
    const body1 = await ok1.json();
    assert.deepEqual(body1, { ok: true, updatedCount: 2 });

    // Owner 2's row remains unread; owner 1's previously-read row keeps original timestamp
    assert.equal(sqliteDb.prepare("SELECT read_at FROM notification_attempts WHERE id = 'b-1'").get().read_at, null);
    assert.equal(
      sqliteDb.prepare("SELECT read_at FROM notification_attempts WHERE id = 'a-3'").get().read_at,
      NOW - 50,
    );

    // Second call is idempotent (0 updated)
    const ok2 = await req(env, "/api/v1/notifications/read-all", {
      method: "POST",
      headers: { cookie: s1.cookie, origin: ORIGIN, "x-csrf-token": s1.csrfToken },
    });
    assert.equal(ok2.status, 200);
    assert.deepEqual(await ok2.json(), { ok: true, updatedCount: 0 });
  } finally {
    sqliteDb.close();
  }
});
