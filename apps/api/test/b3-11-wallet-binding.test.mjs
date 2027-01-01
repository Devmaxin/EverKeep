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

const OUT_DIR = path.resolve(__dirname, ".tmp-b3-11-bundle");
fs.mkdirSync(OUT_DIR, { recursive: true });
const ENTRY = path.join(OUT_DIR, "entry.ts");
fs.writeFileSync(
  ENTRY,
  `
export { app } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "index.ts"))};
export { buildBeneficiaryConfirmationStatements } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "indexer", "sync.ts"))};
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

const { app, buildBeneficiaryConfirmationStatements } = await import(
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

async function seedVerifiedBene(env, sqliteDb, auth, wallet, email, position) {
  const created = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: wallet.address, email, position }),
  });
  assert.equal(created.status, 201);
  const id = created.json.id;

  const inbox = await req(env, "/api/v1/dev/local-verification-inbox", {
    method: "POST",
    headers: { Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
  });
  const item = inbox.json.items.find((i) => i.beneficiaryId === id);
  const c = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": `10.9.0.${position + 1}` },
    body: JSON.stringify({ token: item.token }),
  });
  assert.equal(c.status, 200);
  return id;
}

test("B3.11: rejects owner impersonation, wrong wallet, cross-beneficiary misuse, expiry, and replay; advances to onchain_confirmed on sync", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const bene0 = Wallet.createRandom();
  const bene1 = Wallet.createRandom();
  const attacker = Wallet.createRandom();
  const auth = await login(env, owner);
  const now = Math.floor(Date.now() / 1000);
  const vaultId = crypto.randomUUID();
  sqliteDb
    .prepare(
      `INSERT INTO vaults (id, chain_id, owner_user_id, vault_address, factory_address, token_address,
         status, reserve_bps, interval_seconds, grace_seconds, created_block, last_synced_block, created_at, updated_at)
       VALUES (?, 97, ?, ?, ?, ?, 'created', 7000, 1209600, 604800, 150955420, 150955420, ?, ?)`,
    )
    .run(vaultId, auth.userId, Wallet.createRandom().address.toLowerCase(), FACTORY, CUSDC, now, now);

  const id0 = await seedVerifiedBene(env, sqliteDb, auth, bene0, "b0.bind@example.com", 0);
  const id1 = await seedVerifiedBene(env, sqliteDb, auth, bene1, "b1.bind@example.com", 1);

  // Create challenge for bene0
  const chalRes = await req(env, `/api/v1/beneficiaries/${id0}/wallet-challenge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: auth.cookie, "X-CSRF-Token": auth.csrfToken },
    body: "{}",
  });
  assert.equal(chalRes.status, 200);
  const { challengeId, message } = chalRes.json;

  // Owner impersonation rejected
  const ownerSig = await owner.signMessage(message);
  assert.equal(
    (await req(env, `/api/v1/beneficiaries/${id0}/wallet-challenge/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId, signature: ownerSig }),
    })).status,
    401,
  );

  // Wrong wallet rejected
  const attackerSig = await attacker.signMessage(message);
  assert.equal(
    (await req(env, `/api/v1/beneficiaries/${id0}/wallet-challenge/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId, signature: attackerSig }),
    })).status,
    401,
  );

  // Cross-beneficiary challenge misuse rejected
  const bene0Sig = await bene0.signMessage(message);
  assert.equal(
    (await req(env, `/api/v1/beneficiaries/${id1}/wallet-challenge/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId, signature: bene0Sig }),
    })).status,
    401,
  );

  // Expired challenge rejected
  sqliteDb.prepare("UPDATE beneficiary_wallet_challenges SET expires_at = ? WHERE id = ?").run(now - 10, challengeId);
  assert.equal(
    (await req(env, `/api/v1/beneficiaries/${id0}/wallet-challenge/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId, signature: bene0Sig }),
    })).status,
    401,
  );

  // Restore expiry -> valid signature succeeds
  sqliteDb.prepare("UPDATE beneficiary_wallet_challenges SET expires_at = ? WHERE id = ?").run(now + 600, challengeId);
  const ok = await req(env, `/api/v1/beneficiaries/${id0}/wallet-challenge/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ challengeId, signature: bene0Sig }),
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.lifecycleStatus, "wallet_bound");

  // Replay rejected
  assert.equal(
    (await req(env, `/api/v1/beneficiaries/${id0}/wallet-challenge/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId, signature: bene0Sig }),
    })).status,
    401,
  );

  // Sync after binding advances on-chain-matched beneficiary to onchain_confirmed
  const activeRows = sqliteDb
    .prepare("SELECT id, wallet_address, position, email_verified_at, wallet_bound_at, lifecycle_status FROM beneficiaries WHERE vault_id = ? AND is_active = 1")
    .all(vaultId);
  await env.DB.batch(
    buildBeneficiaryConfirmationStatements(
      env.DB,
      vaultId,
      "created",
      true,
      [bene0.address.toLowerCase(), bene1.address.toLowerCase()],
      activeRows,
      now,
    ),
  );
  assert.equal(sqliteDb.prepare("SELECT lifecycle_status FROM beneficiaries WHERE id = ?").get(id0).lifecycle_status, "onchain_confirmed");
  assert.equal(sqliteDb.prepare("SELECT lifecycle_status FROM beneficiaries WHERE id = ?").get(id1).lifecycle_status, "onchain_confirmed");
});
