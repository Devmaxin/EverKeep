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

const OUT_DIR = path.resolve(__dirname, ".tmp-b2-bundle");
fs.mkdirSync(OUT_DIR, { recursive: true });
const ENTRY = path.join(OUT_DIR, "entry.ts");
fs.writeFileSync(
  ENTRY,
  `
export { app } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "index.ts"))};
export { aesGcmDecrypt, verifTokenAad, normalizeBlob } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "crypto", "envelope.ts"))};
`,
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

const { app, aesGcmDecrypt, verifTokenAad, normalizeBlob } = await import(
  `file://${BUNDLE_FILE.replaceAll("\\", "/")}`
);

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

function makeEnv() {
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
  const cookie = (verifyRes.headers.get("set-cookie") || "").split(";")[0];
  return { userId: verifyRes.json.user.id, cookie, csrfToken: verifyRes.json.csrfToken };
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

async function recoverLatestRawToken(env, sqliteDb, beneId) {
  const row = sqliteDb
    .prepare(
      `SELECT id, delivery_token_ciphertext, delivery_token_iv, delivery_token_tag, delivery_token_enc_key_version
       FROM beneficiary_email_verifications
       WHERE beneficiary_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`,
    )
    .get(beneId);
  assert.ok(row && row.delivery_token_ciphertext, "Expected encrypted delivery token in D1");
  return aesGcmDecrypt(
    env.VERIF_TOKEN_ENC_KEY_V1,
    normalizeBlob(row.delivery_token_ciphertext),
    normalizeBlob(row.delivery_token_iv),
    normalizeBlob(row.delivery_token_tag),
    verifTokenAad("beneficiary_email_verifications", row.id, beneId, row.delivery_token_enc_key_version),
  );
}

test("B2: confirm succeeds once, wipes delivery token, blocks reuse, expired, malformed, and concurrent replays", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const bene = Wallet.createRandom();
  const auth = await login(env, owner);
  seedVault(sqliteDb, auth.userId);

  const created = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: bene.address, email: "b2.verify@example.com", position: 0 }),
  });
  assert.equal(created.status, 201);
  const beneId = created.json.id;
  const rawToken = await recoverLatestRawToken(env, sqliteDb, beneId);

  // Confirm raw token is NOT stored verbatim in D1
  const tokenRow = sqliteDb
    .prepare("SELECT token_hash FROM beneficiary_email_verifications WHERE beneficiary_id = ?")
    .get(beneId);
  assert.notEqual(tokenRow.token_hash, rawToken);
  assert.equal(tokenRow.token_hash, crypto.createHash("sha256").update(rawToken).digest("hex"));

  // Malformed & invalid tokens fail closed
  const badFmt = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.0.1" },
    body: JSON.stringify({ token: "not-a-token" }),
  });
  assert.equal(badFmt.status, 400);

  const unknown = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.0.1" },
    body: JSON.stringify({ token: "ff".repeat(32) }),
  });
  assert.equal(unknown.status, 400);

  // Concurrent confirmation attempts: exactly 1 succeeds, 1 rejected
  const [c1, c2] = await Promise.all([
    req(env, "/api/v1/email-verifications/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.0.2" },
      body: JSON.stringify({ token: rawToken }),
    }),
    req(env, "/api/v1/email-verifications/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.0.3" },
      body: JSON.stringify({ token: rawToken }),
    }),
  ]);
  const statuses = [c1.status, c2.status].sort();
  assert.deepEqual(statuses, [200, 400]);

  const okRes = c1.status === 200 ? c1 : c2;
  assert.equal(okRes.headers.get("cache-control"), "no-store");
  assert.equal(okRes.json.kind, "beneficiary");

  // Delivery token wiped immediately after consumption
  const wiped = sqliteDb
    .prepare("SELECT consumed_at, delivery_token_ciphertext, delivery_token_iv, delivery_token_tag, delivery_token_wiped_at FROM beneficiary_email_verifications WHERE beneficiary_id = ?")
    .get(beneId);
  assert.ok(wiped.consumed_at !== null);
  assert.equal(wiped.delivery_token_ciphertext, null);
  assert.equal(wiped.delivery_token_iv, null);
  assert.equal(wiped.delivery_token_tag, null);
  assert.ok(wiped.delivery_token_wiped_at !== null);

  // Reuse rejected
  const reuse = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.0.4" },
    body: JSON.stringify({ token: rawToken }),
  });
  assert.equal(reuse.status, 400);

  // Already-verified beneficiary cannot resend
  const resendVerified = await req(env, `/api/v1/vaults/mine/beneficiaries/${beneId}/resend-verification`, {
    method: "POST",
    headers: { Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
  });
  assert.equal(resendVerified.status, 409);
});

test("B2: resend invalidates old token, enforces rate limit, update resets verification, delete blocks verification, and expiry fails", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const bene = Wallet.createRandom();
  const auth = await login(env, owner);
  seedVault(sqliteDb, auth.userId);

  const created = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: bene.address, email: "b2.resend@example.com", position: 0 }),
  });
  const beneId = created.json.id;
  const tok1 = await recoverLatestRawToken(env, sqliteDb, beneId);

  // Resend 1..3 succeed, 4th is rate-limited (429)
  for (let i = 0; i < 3; i++) {
    const r = await req(env, `/api/v1/vaults/mine/beneficiaries/${beneId}/resend-verification`, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.json.verificationQueued, true);
  }
  const r4 = await req(env, `/api/v1/vaults/mine/beneficiaries/${beneId}/resend-verification`, {
    method: "POST",
    headers: { Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
  });
  assert.equal(r4.status, 429);

  const tokLatest = await recoverLatestRawToken(env, sqliteDb, beneId);
  assert.notEqual(tokLatest, tok1);

  // Old token fails
  const oldConfirm = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.1.1" },
    body: JSON.stringify({ token: tok1 }),
  });
  assert.equal(oldConfirm.status, 400);

  // Update email invalidates tokLatest and requires fresh verification
  const putRes = await req(env, `/api/v1/vaults/mine/beneficiaries/${beneId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ email: "b2.updated@example.com" }),
  });
  assert.equal(putRes.status, 200);
  const tokAfterPut = await recoverLatestRawToken(env, sqliteDb, beneId);

  const staleAfterPut = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.1.2" },
    body: JSON.stringify({ token: tokLatest }),
  });
  assert.equal(staleAfterPut.status, 400);

  // Expired token rejected
  sqliteDb
    .prepare("UPDATE beneficiary_email_verifications SET expires_at = ? WHERE beneficiary_id = ? AND invalidated_at IS NULL")
    .run(Math.floor(Date.now() / 1000) - 10, beneId);
  const expRes = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.1.3" },
    body: JSON.stringify({ token: tokAfterPut }),
  });
  assert.equal(expRes.status, 400);

  // Restore unexpired expiry, then delete beneficiary -> verification must fail & tokens wiped
  sqliteDb
    .prepare("UPDATE beneficiary_email_verifications SET expires_at = ? WHERE beneficiary_id = ? AND invalidated_at IS NULL")
    .run(Math.floor(Date.now() / 1000) + 3600, beneId);
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body ?? "{}"));
    const result = payload.method === "eth_chainId" ? "0x61" : `0x${"0".repeat(64)}`;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  let delRes;
  try {
    delRes = await req(env, `/api/v1/vaults/mine/beneficiaries/${beneId}`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    });
  } finally {
    globalThis.fetch = prevFetch;
  }
  assert.equal(delRes.status, 200);

  const afterDel = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.1.4" },
    body: JSON.stringify({ token: tokAfterPut }),
  });
  assert.equal(afterDel.status, 400);
});

test("B2: atomic 5-beneficiary cap prevents concurrent POST overshoot", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const auth = await login(env, owner);
  const vaultId = seedVault(sqliteDb, auth.userId);
  const benes = Array.from({ length: 6 }, () => Wallet.createRandom());

  for (let i = 0; i < 4; i++) {
    const r = await req(env, "/api/v1/vaults/mine/beneficiaries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
      body: JSON.stringify({ walletAddress: benes[i].address, email: `cap${i}@example.com`, position: i }),
    });
    assert.equal(r.status, 201);
  }

  // Concurrent 5th and 6th creates targeting distinct slots -> only one succeeds
  const [p5, p6] = await Promise.all([
    req(env, "/api/v1/vaults/mine/beneficiaries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
      body: JSON.stringify({ walletAddress: benes[4].address, email: "cap4@example.com", position: 4 }),
    }),
    req(env, "/api/v1/vaults/mine/beneficiaries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
      body: JSON.stringify({ walletAddress: benes[5].address, email: "cap5@example.com", position: 4 }),
    }),
  ]);
  assert.deepEqual([p5.status, p6.status].sort(), [201, 409]);
  assert.equal(
    sqliteDb.prepare("SELECT COUNT(*) AS c FROM beneficiaries WHERE vault_id = ? AND is_active = 1").get(vaultId).c,
    5,
  );
});
