import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { Wallet } from "ethers";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL =
  fs.readFileSync(path.resolve(__dirname, "..", "drizzle", "0000_initial_schema.sql"), "utf8") +
  "\n" +
  fs.readFileSync(path.resolve(__dirname, "..", "drizzle", "0001_notification_read_and_delivery.sql"), "utf8") +
  "\n" +
  fs.readFileSync(path.resolve(__dirname, "..", "drizzle", "0002_beneficiary_profiles_and_messages.sql"), "utf8");

const OUT_DIR = path.resolve(__dirname, ".tmp-b3-7-bundle");
fs.mkdirSync(OUT_DIR, { recursive: true });
const ENTRY = path.join(OUT_DIR, "entry.ts");
fs.writeFileSync(ENTRY, `export { app } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "index.ts"))};\n`);
const BUNDLE_FILE = path.join(OUT_DIR, "bundle.mjs");
await build({
  entryPoints: [ENTRY],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  outfile: BUNDLE_FILE,
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker", "browser", "import", "default"],
});

const { app } = await import(`file://${BUNDLE_FILE.replaceAll("\\", "/")}`);

const ORIGIN = "http://127.0.0.1:5173";
const FACTORY = "0x30a904308e8bd903e236e93b4e09342b0a09d08f";
const CUSDC = "0xbd875fbc6048461f703691793049da082cef9e78";

function makeD1(sqliteDb) {
  const wrapStmt = (sql, boundArgs = []) => ({
    sql,
    boundArgs,
    bind(...args) {
      return wrapStmt(sql, args);
    },
    async first() {
      return sqliteDb.prepare(sql).get(...boundArgs) ?? null;
    },
    async all() {
      return { success: true, results: sqliteDb.prepare(sql).all(...boundArgs) };
    },
    async run() {
      const res = sqliteDb.prepare(sql).run(...boundArgs);
      return { success: true, meta: { changes: Number(res.changes ?? 0) } };
    },
  });
  return {
    prepare: (sql) => wrapStmt(sql),
    async batch(stmts) {
      sqliteDb.exec("BEGIN IMMEDIATE;");
      try {
        const out = [];
        for (const s of stmts) {
          if (/^\s*SELECT/i.test(s.sql)) {
            out.push({ success: true, results: sqliteDb.prepare(s.sql).all(...s.boundArgs) });
          } else {
            const r = sqliteDb.prepare(s.sql).run(...s.boundArgs);
            out.push({ success: true, meta: { changes: Number(r.changes ?? 0) } });
          }
        }
        sqliteDb.exec("COMMIT;");
        return out;
      } catch (e) {
        sqliteDb.exec("ROLLBACK;");
        throw e;
      }
    },
  };
}

function makeEnv(environment) {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec("PRAGMA foreign_keys = ON;");
  sqliteDb.exec(MIGRATION_SQL);
  const env = {
    DB: makeD1(sqliteDb),
    JOBS_QUEUE: { async send() {}, async sendBatch() {} },
    DLQ: { async send() {}, async sendBatch() {} },
    EDGE_RATE_LIMITER: { async limit() { return { success: true }; } },
    ENVIRONMENT: environment,
    CHAIN_ID: "97",
    FACTORY_ADDRESS: FACTORY,
    CUSDC_MOCK_ADDRESS: CUSDC,
    USDC_MOCK_ADDRESS: "0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc",
    BSC_TESTNET_RPC_PRIMARY: "https://bsc-testnet-dataseed.bnbchain.org",
    BSC_TESTNET_RPC_FALLBACK: "https://bsc-testnet-rpc.publicnode.com",
    APP_ORIGIN: ORIGIN,
    MAX_CHECK_IN_SIG_LIFETIME_SECONDS: "900",
    QUEUE_OPS_SOFT_CAP_DAILY: "6000",
    D1_WRITES_SOFT_CAP_DAILY: "70000",
    RESEND_EMAILS_SOFT_CAP_DAILY: "80",
    RETENTION_NOTIFICATION_DAYS: "30",
    MAX_REORG_SEARCH_DEPTH: "100",
    RATE_LIMIT_IP_KEY: crypto.randomBytes(32).toString("hex"),
    CURRENT_EMAIL_KEY_VERSION: "1",
    CURRENT_VERIF_TOKEN_ENC_KEY_VERSION: "1",
    CURRENT_HMAC_KEY_VERSION: "1",
    EMAIL_ENCRYPTION_KEY_V1: crypto.randomBytes(32).toString("hex"),
    VERIF_TOKEN_ENC_KEY_V1: crypto.randomBytes(32).toString("hex"),
    EMAIL_HMAC_KEY_V1: crypto.randomBytes(32).toString("hex"),
  };
  return { env, sqliteDb };
}

async function req(env, urlPath, opts = {}) {
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, fInit) => {
    const bodyStr = String(fInit?.body ?? "");
    if (bodyStr.includes('"jsonrpc":"2.0"')) {
      const payload = JSON.parse(bodyStr);
      const result = payload.method === "eth_chainId" ? "0x61" : `0x${"0".repeat(64)}`;
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return prev(url, fInit);
  };
  let res;
  try {
    res = await app.fetch(new Request(`${ORIGIN}${urlPath}`, opts), env, {
      waitUntil() {},
      passThroughOnException() {},
    });
  } finally {
    globalThis.fetch = prev;
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

async function login(env, wallet) {
  const addr = wallet.address.toLowerCase();
  const n = await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ walletAddress: addr }),
  });
  const sig = await wallet.signMessage(n.json.message);
  const v = await req(env, "/api/v1/auth/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ walletAddress: addr, nonce: n.json.nonce, message: n.json.message, signature: sig }),
  });
  return {
    userId: v.json.user.id,
    cookie: (v.headers.get("set-cookie") || "").split(";")[0],
    csrfToken: v.json.csrfToken,
  };
}

function seedVault(sqliteDb, userId) {
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  sqliteDb
    .prepare(
      `INSERT INTO vaults (id, chain_id, owner_user_id, vault_address, factory_address, token_address,
         status, reserve_bps, interval_seconds, grace_seconds, created_block, last_synced_block, created_at, updated_at)
       VALUES (?, 97, ?, ?, ?, ?, 'created', 7000, 1209600, 604800, 150955420, 150955420, ?, ?)`,
    )
    .run(id, userId, Wallet.createRandom().address.toLowerCase(), FACTORY, CUSDC, now, now);
  return id;
}

test("B3.7 env isolation: local allowed; preview, production, and missing ENVIRONMENT return 404", async () => {
  for (const envName of ["preview", "production", "", undefined]) {
    const { env } = makeEnv(envName);
    const r = await req(env, "/api/v1/dev/local-verification-inbox", {
      method: "POST",
      headers: { Origin: ORIGIN },
    });
    assert.equal(r.status, 404, `Expected 404 for ENVIRONMENT=${String(envName)}`);
  }
});

test("B3.7 auth, origin, CSRF, cross-owner isolation, lifecycle filters, and single-use confirm", async () => {
  const { env, sqliteDb } = makeEnv("local");
  const ownerA = Wallet.createRandom();
  const ownerB = Wallet.createRandom();
  const beneA = Wallet.createRandom();
  const authA = await login(env, ownerA);
  const authB = await login(env, ownerB);
  seedVault(sqliteDb, authA.userId);
  seedVault(sqliteDb, authB.userId);

  // Unauthenticated rejected
  assert.equal((await req(env, "/api/v1/dev/local-verification-inbox", { method: "POST", headers: { Origin: ORIGIN } })).status, 401);
  // Invalid Origin rejected
  assert.equal(
    (await req(env, "/api/v1/dev/local-verification-inbox", {
      method: "POST",
      headers: { Origin: "https://evil.example", Cookie: authA.cookie, "X-CSRF-Token": authA.csrfToken },
    })).status,
    403,
  );
  // Missing CSRF rejected
  assert.equal(
    (await req(env, "/api/v1/dev/local-verification-inbox", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: authA.cookie },
    })).status,
    403,
  );

  // Create beneficiary for Owner A
  const created = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: authA.cookie, "X-CSRF-Token": authA.csrfToken },
    body: JSON.stringify({ walletAddress: beneA.address, email: "inbox.test@example.com", position: 0 }),
  });
  assert.equal(created.status, 201);
  const beneId = created.json.id;

  // Cross-owner B sees zero items
  const inboxB = await req(env, "/api/v1/dev/local-verification-inbox", {
    method: "POST",
    headers: { Origin: ORIGIN, Cookie: authB.cookie, "X-CSRF-Token": authB.csrfToken },
  });
  assert.equal(inboxB.status, 200);
  assert.equal(inboxB.json.items.length, 0);

  // Owner A sees 1 pending item with no-store, masked email, no hash, no plaintext email
  const inboxA = await req(env, "/api/v1/dev/local-verification-inbox", {
    method: "POST",
    headers: { Origin: ORIGIN, Cookie: authA.cookie, "X-CSRF-Token": authA.csrfToken },
  });
  assert.equal(inboxA.status, 200);
  assert.equal(inboxA.headers.get("cache-control"), "no-store");
  assert.equal(inboxA.json.items.length, 1);
  const item = inboxA.json.items[0];
  assert.equal(item.beneficiaryId, beneId);
  assert.match(item.token, /^[0-9a-f]{64}$/);
  assert.ok(!inboxA.text.includes("inbox.test@example.com"));
  assert.equal("tokenHash" in item, false);

  // D1 never contains raw token
  const dbRow = sqliteDb
    .prepare("SELECT token_hash FROM beneficiary_email_verifications WHERE beneficiary_id = ?")
    .get(beneId);
  assert.notEqual(dbRow.token_hash, item.token);

  // Confirm succeeds exactly once using the real confirmation endpoint
  const okConfirm = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.2.1" },
    body: JSON.stringify({ token: item.token }),
  });
  assert.equal(okConfirm.status, 200);

  // Reuse fails
  assert.equal(
    (await req(env, "/api/v1/email-verifications/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.2.2" },
      body: JSON.stringify({ token: item.token }),
    })).status,
    400,
  );

  // Consumed / wiped token no longer returned by local inbox
  const inboxAfterConfirm = await req(env, "/api/v1/dev/local-verification-inbox", {
    method: "POST",
    headers: { Origin: ORIGIN, Cookie: authA.cookie, "X-CSRF-Token": authA.csrfToken },
  });
  assert.equal(inboxAfterConfirm.json.items.length, 0);
});

test("B3.7 excludes expired, invalidated, wiped, and inactive beneficiary tokens", async () => {
  const { env, sqliteDb } = makeEnv("local");
  const owner = Wallet.createRandom();
  const auth = await login(env, owner);
  seedVault(sqliteDb, auth.userId);
  const now = Math.floor(Date.now() / 1000);

  const b1 = Wallet.createRandom();
  const c1 = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: b1.address, email: "exp@example.com", position: 0 }),
  });
  const id1 = c1.json.id;

  // Expired
  sqliteDb.prepare("UPDATE beneficiary_email_verifications SET expires_at = ? WHERE beneficiary_id = ?").run(now - 5, id1);
  assert.equal(
    (await req(env, "/api/v1/dev/local-verification-inbox", { method: "POST", headers: { Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken } })).json.items.length,
    0,
  );

  // Restore expiry, wipe delivery token
  sqliteDb.prepare("UPDATE beneficiary_email_verifications SET expires_at = ?, delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL, delivery_token_wiped_at = ? WHERE beneficiary_id = ?").run(now + 3600, now, id1);
  assert.equal(
    (await req(env, "/api/v1/dev/local-verification-inbox", { method: "POST", headers: { Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken } })).json.items.length,
    0,
  );

  // Fresh beneficiary, invalidate via email update -> only new token returned; delete -> zero items
  const b2 = Wallet.createRandom();
  const c2 = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: b2.address, email: "inv@example.com", position: 1 }),
  });
  const id2 = c2.json.id;
  await req(env, `/api/v1/vaults/mine/beneficiaries/${id2}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ email: "inv2@example.com" }),
  });
  const afterPut = await req(env, "/api/v1/dev/local-verification-inbox", {
    method: "POST",
    headers: { Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
  });
  assert.equal(afterPut.json.items.length, 1);

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body ?? "{}"));
    const result = payload.method === "eth_chainId" ? "0x61" : `0x${"0".repeat(64)}`;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await req(env, `/api/v1/vaults/mine/beneficiaries/${id2}`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    });
  } finally {
    globalThis.fetch = prevFetch;
  }
  const afterDel = await req(env, "/api/v1/dev/local-verification-inbox", {
    method: "POST",
    headers: { Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
  });
  assert.equal(afterDel.json.items.length, 0);
});
