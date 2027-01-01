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
const MIGRATION_PATH = path.resolve(__dirname, "..", "drizzle", "0000_initial_schema.sql");
const MIGRATION_0001_PATH = path.resolve(__dirname, "..", "drizzle", "0001_notification_read_and_delivery.sql");
const MIGRATION_0002_PATH = path.resolve(__dirname, "..", "drizzle", "0002_beneficiary_profiles_and_messages.sql");
const MIGRATION_SQL =
  fs.readFileSync(MIGRATION_PATH, "utf8") +
  "\n" +
  fs.readFileSync(MIGRATION_0001_PATH, "utf8") +
  "\n" +
  fs.readFileSync(MIGRATION_0002_PATH, "utf8");

const OUT_DIR = path.resolve(__dirname, ".tmp-b1-bundle");
fs.mkdirSync(OUT_DIR, { recursive: true });
const ENTRY = path.join(OUT_DIR, "entry.ts");
fs.writeFileSync(
  ENTRY,
  `export { app } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "index.ts"))};\n`,
);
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
      const row = sqliteDb.prepare(sql).get(...boundArgs);
      return row ?? null;
    },
    async all() {
      const rows = sqliteDb.prepare(sql).all(...boundArgs);
      return { success: true, results: rows };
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
          const isSelect = /^\s*SELECT/i.test(s.sql);
          if (isSelect) {
            results.push({ success: true, results: sqliteDb.prepare(s.sql).all(...s.boundArgs) });
          } else {
            const r = sqliteDb.prepare(s.sql).run(...s.boundArgs);
            results.push({ success: true, meta: { changes: Number(r.changes ?? 0) } });
          }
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

function makeEnv(overrides = {}) {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec("PRAGMA foreign_keys = ON;");
  sqliteDb.exec(MIGRATION_SQL);

  const env = {
    DB: makeD1(sqliteDb),
    JOBS_QUEUE: { async send() {}, async sendBatch() {} },
    DLQ: { async send() {}, async sendBatch() {} },
    EDGE_RATE_LIMITER: { async limit() { return { success: true }; } },
    ENVIRONMENT: "local",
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
    ...overrides,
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
  const nonceRes = await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ walletAddress: addr }),
  });
  assert.equal(nonceRes.status, 200);
  const sig = await wallet.signMessage(nonceRes.json.message);
  const verifyRes = await req(env, "/api/v1/auth/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({
      walletAddress: addr,
      nonce: nonceRes.json.nonce,
      message: nonceRes.json.message,
      signature: sig,
    }),
  });
  assert.equal(verifyRes.status, 200);
  const rawCookie = verifyRes.headers.get("set-cookie") || "";
  const cookie = rawCookie.split(";")[0];
  return { userId: verifyRes.json.user.id, cookie, csrfToken: verifyRes.json.csrfToken };
}

function seedVault(sqliteDb, userId, vaultAddress = Wallet.createRandom().address.toLowerCase()) {
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  sqliteDb
    .prepare(
      `INSERT INTO vaults (id, chain_id, owner_user_id, vault_address, factory_address, token_address,
         status, reserve_bps, interval_seconds, grace_seconds, created_block, last_synced_block, created_at, updated_at)
       VALUES (?, 97, ?, ?, ?, ?, 'created', 7000, 1209600, 604800, 150955420, 150955420, ?, ?)`,
    )
    .run(id, userId, vaultAddress, FACTORY, CUSDC, now, now);
  return id;
}

test("B1.1 + B1.10 + B1.11: valid beneficiary creation encrypts email, wipes nothing prematurely, hashes token, sets TTL", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const bene = Wallet.createRandom();
  const auth = await login(env, owner);
  const vaultId = seedVault(sqliteDb, auth.userId);
  const plainEmail = "disposable.b1@example.com";

  const res = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: bene.address, email: plainEmail, position: 0 }),
  });
  assert.equal(res.status, 201);
  assert.equal(res.json.walletAddress, bene.address.toLowerCase());
  assert.equal(res.json.lifecycleStatus, "email_pending");
  assert.equal(res.json.emailVerified, false);
  assert.equal(res.json.confirmedOnchain, false);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.ok(!res.text.includes(plainEmail), "API response must never return plaintext email");

  const row = sqliteDb
    .prepare("SELECT * FROM beneficiaries WHERE vault_id = ?")
    .get(vaultId);
  assert.ok(row.email_ciphertext && row.email_ciphertext.length > 0);
  assert.equal(row.email_iv.length, 12);
  assert.equal(row.email_tag.length, 16);
  assert.match(row.email_hmac, /^[0-9a-f]{64}$/);
  assert.ok(!Buffer.from(row.email_ciphertext).toString("utf8").includes("disposable.b1"));

  const verif = sqliteDb
    .prepare("SELECT token_hash, expires_at, created_at, delivery_token_ciphertext, delivery_token_iv, delivery_token_tag, delivery_token_wiped_at FROM beneficiary_email_verifications WHERE beneficiary_id = ?")
    .get(row.id);
  assert.match(verif.token_hash, /^[0-9a-f]{64}$/);
  assert.equal(verif.expires_at - verif.created_at, 86400);
  assert.ok(verif.delivery_token_ciphertext && verif.delivery_token_iv.length === 12 && verif.delivery_token_tag.length === 16);
  assert.equal(verif.delivery_token_wiped_at, null);
});

test("B1.2 + B1.3: missing or malformed encryption keys fail closed with 503 QUOTA_DEGRADED", async () => {
  const owner = Wallet.createRandom();
  const bene = Wallet.createRandom();

  for (const badOverride of [
    { EMAIL_ENCRYPTION_KEY_V1: undefined },
    { VERIF_TOKEN_ENC_KEY_V1: undefined },
    { EMAIL_ENCRYPTION_KEY_V1: "not-hex-at-all" },
    { EMAIL_ENCRYPTION_KEY_V1: "aa".repeat(16) }, // wrong length (16 bytes instead of 32)
    { VERIF_TOKEN_ENC_KEY_V1: "bb".repeat(12) }, // wrong length
  ]) {
    const { env, sqliteDb } = makeEnv(badOverride);
    const auth = await login(env, owner);
    seedVault(sqliteDb, auth.userId);

    const res = await req(env, "/api/v1/vaults/mine/beneficiaries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
      body: JSON.stringify({ walletAddress: bene.address, email: "test.fail@example.com", position: 0 }),
    });
    assert.equal(res.status, 503);
    assert.equal(res.json.error.code, "QUOTA_DEGRADED");
    assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM beneficiaries").get().c, 0);
  }
});

test("B1.4 + B1.5: owner wallet cannot be added as beneficiary regardless of casing", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const auth = await login(env, owner);
  seedVault(sqliteDb, auth.userId);

  const variants = [
    owner.address, // EIP-55 mixed case
    owner.address.toLowerCase(),
    owner.address.toUpperCase().replace("0X", "0x"),
  ];
  for (const addrVariant of variants) {
    const res = await req(env, "/api/v1/vaults/mine/beneficiaries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
      body: JSON.stringify({ walletAddress: addrVariant, email: "self@example.com", position: 0 }),
    });
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, "VALIDATION_ERROR");
  }
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM beneficiaries").get().c, 0);
});

test("B1.6 + B1.7 + B1.8: duplicate wallet, duplicate active email, and 5-beneficiary cap enforced", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const auth = await login(env, owner);
  seedVault(sqliteDb, auth.userId);

  const benes = Array.from({ length: 6 }, () => Wallet.createRandom());

  // Add first beneficiary
  const r0 = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: benes[0].address, email: "b0@example.com", position: 0 }),
  });
  assert.equal(r0.status, 201);

  // Duplicate wallet rejected
  const dupWallet = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: benes[0].address.toLowerCase(), email: "other@example.com", position: 1 }),
  });
  assert.equal(dupWallet.status, 409);

  // Duplicate active email (case-insensitive) rejected
  const dupEmail = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: benes[1].address, email: "B0@EXAMPLE.COM", position: 1 }),
  });
  assert.equal(dupEmail.status, 409);

  // Fill slots 1..4
  for (let i = 1; i <= 4; i++) {
    const ri = await req(env, "/api/v1/vaults/mine/beneficiaries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
      body: JSON.stringify({ walletAddress: benes[i].address, email: `b${i}@example.com`, position: i }),
    });
    assert.equal(ri.status, 201);
  }

  // 6th beneficiary rejected by 5-beneficiary cap
  const r6 = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: benes[5].address, email: "b5@example.com", position: 4 }),
  });
  assert.equal(r6.status, 409);
});

test("B1.9 + B1.12: owner isolation across vaults and PUT cannot change walletAddress to owner", async () => {
  const { env, sqliteDb } = makeEnv();
  const ownerA = Wallet.createRandom();
  const ownerB = Wallet.createRandom();
  const beneA = Wallet.createRandom();

  const authA = await login(env, ownerA);
  const authB = await login(env, ownerB);
  seedVault(sqliteDb, authA.userId);
  seedVault(sqliteDb, authB.userId);

  const created = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: authA.cookie, "X-CSRF-Token": authA.csrfToken },
    body: JSON.stringify({ walletAddress: beneA.address, email: "alice@example.com", position: 0 }),
  });
  assert.equal(created.status, 201);
  const beneId = created.json.id;

  // Owner B cannot view, update, or delete Owner A's beneficiary
  const listB = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    headers: { Cookie: authB.cookie },
  });
  assert.equal(listB.status, 200);
  assert.equal(listB.json.items.length, 0);

  const putB = await req(env, `/api/v1/vaults/mine/beneficiaries/${beneId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: authB.cookie, "X-CSRF-Token": authB.csrfToken },
    body: JSON.stringify({ email: "hijack@example.com" }),
  });
  assert.equal(putB.status, 404);

  const delB = await req(env, `/api/v1/vaults/mine/beneficiaries/${beneId}`, {
    method: "DELETE",
    headers: { Origin: ORIGIN, Cookie: authB.cookie, "X-CSRF-Token": authB.csrfToken },
  });
  assert.equal(delB.status, 404);

  // PUT ignores any walletAddress field so owner cannot swap beneficiary wallet to self
  const putA = await req(env, `/api/v1/vaults/mine/beneficiaries/${beneId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: authA.cookie, "X-CSRF-Token": authA.csrfToken },
    body: JSON.stringify({ email: "alice.updated@example.com", walletAddress: ownerA.address }),
  });
  assert.equal(putA.status, 200);
  const row = sqliteDb.prepare("SELECT wallet_address, lifecycle_status FROM beneficiaries WHERE id = ?").get(beneId);
  assert.equal(row.wallet_address, beneA.address.toLowerCase());
  assert.equal(row.lifecycle_status, "email_pending");
});
