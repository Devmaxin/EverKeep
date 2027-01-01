import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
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

const OUT_DIR = path.resolve(__dirname, ".tmp-m3-bundle");
fs.mkdirSync(OUT_DIR, { recursive: true });
const ENTRY = path.join(OUT_DIR, "entry.ts");
fs.writeFileSync(
  ENTRY,
  `
export { app } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "index.ts"))};
export {
  aesGcmEncrypt, aesGcmDecrypt, emailAad, verifTokenAad, computeEmailHmac
} from ${JSON.stringify(path.resolve(__dirname, "..", "src", "crypto", "envelope.ts"))};
export {
  rotateEmailEncBatch, rotateVerifTokenEncBatch, rotateEmailHmacBatch,
  sweepExpiredVerificationTokens, checkKeyRetirementReady
} from ${JSON.stringify(path.resolve(__dirname, "..", "src", "crypto", "rotation.ts"))};
export { deliverVerificationTokenEmail } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "notifications", "resend.ts"))};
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

const mod = await import(`file://${BUNDLE_FILE.replaceAll("\\", "/")}`);
const {
  app,
  aesGcmEncrypt,
  aesGcmDecrypt,
  emailAad,
  verifTokenAad,
  rotateEmailEncBatch,
  rotateVerifTokenEncBatch,
  rotateEmailHmacBatch,
  sweepExpiredVerificationTokens,
  checkKeyRetirementReady,
  deliverVerificationTokenEmail,
} = mod;

const ORIGIN = "https://everkeep.pages.dev";
const K_EMAIL_V1 = "11".repeat(32);
const K_EMAIL_V2 = "22".repeat(32);
const K_VERIF_V1 = "33".repeat(32);
const K_VERIF_V2 = "44".repeat(32);
const K_HMAC_V1 = "55".repeat(32);
const K_HMAC_V2 = "66".repeat(32);
const SVIX_SECRET_B64 = Buffer.from("super-secret-svix-key-32-bytes!!").toString("base64");
const SVIX_SECRET = `whsec_${SVIX_SECRET_B64}`;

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

function makeEnv(overrides = {}) {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec("PRAGMA foreign_keys = ON;");
  sqliteDb.exec(MIGRATION_SQL);
  const queued = [];

  const env = {
    DB: makeD1(sqliteDb),
    JOBS_QUEUE: { async send(msg) { queued.push(msg); } },
    DLQ: { async send() {} },
    EDGE_RATE_LIMITER: { async limit() { return { success: true }; } },
    ENVIRONMENT: "preview",
    CHAIN_ID: "97",
    FACTORY_ADDRESS: "0x5f4ae696ac5ba2456b3f5beac07cb83efa3d4b94",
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
    RATE_LIMIT_IP_KEY: "test-rate-limit-hmac-secret-32-bytes-ok",
    CURRENT_EMAIL_KEY_VERSION: "1",
    CURRENT_VERIF_TOKEN_ENC_KEY_VERSION: "1",
    CURRENT_HMAC_KEY_VERSION: "1",
    EMAIL_ENCRYPTION_KEY_V1: K_EMAIL_V1,
    EMAIL_ENCRYPTION_KEY_V2: K_EMAIL_V2,
    VERIF_TOKEN_ENC_KEY_V1: K_VERIF_V1,
    VERIF_TOKEN_ENC_KEY_V2: K_VERIF_V2,
    EMAIL_HMAC_KEY_V1: K_HMAC_V1,
    EMAIL_HMAC_KEY_V2: K_HMAC_V2,
    RESEND_API_KEY: "re_test_key",
    RESEND_FROM_EMAIL: "Everkeep <no-reply@everkeep.local>",
    RESEND_WEBHOOK_SECRET: SVIX_SECRET,
    ...overrides,
  };

  return { sqliteDb, env, queued };
}

async function req(env, urlPath, init = {}) {
  const headers = new Headers(init.headers || {});
  if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", "203.0.113.9");
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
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
  try {
    return await app.fetch(new Request(`${ORIGIN}${urlPath}`, { ...init, headers }), env);
  } finally {
    globalThis.fetch = prev;
  }
}

async function login(env, wallet) {
  const n = await (await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    body: JSON.stringify({ walletAddress: wallet.address }),
  })).json();
  const sig = await wallet.signMessage(n.message);
  const v = await req(env, "/api/v1/auth/verify", {
    method: "POST",
    body: JSON.stringify({ walletAddress: wallet.address, nonce: n.nonce, signature: sig }),
  });
  const cookie = v.headers.get("set-cookie").match(/__Host-ek_session=([^;]+)/)[1];
  const { user, csrfToken } = await v.json();
  return { cookie: `__Host-ek_session=${cookie}`, csrfToken, userId: user.id };
}

function seedVault(sqliteDb, ownerUserId) {
  const vaultId = "vault-1";
  const now = Math.floor(Date.now() / 1000);
  sqliteDb.prepare(
    `INSERT INTO vaults (
      id, chain_id, owner_user_id, vault_address, factory_address, token_address,
      status, reserve_bps, interval_seconds, grace_seconds, created_block, last_synced_block,
      created_at, updated_at
    ) VALUES (?, 97, ?, '0x1111111111111111111111111111111111111111',
              '0x5f4ae696ac5ba2456b3f5beac07cb83efa3d4b94',
              '0xbd875fbc6048461f703691793049da082cef9e78',
              'created', 7000, 1209600, 604800, 150650091, 150650091, ?, ?)`,
  ).run(vaultId, ownerUserId, now, now);
  return vaultId;
}

async function signSvix(secretB64, svixId, ts, rawBody) {
  const keyBytes = Buffer.from(secretB64, "base64");
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${svixId}.${ts}.${rawBody}`));
  return `v1,${Buffer.from(sig).toString("base64")}`;
}

test("AES-256-GCM envelope encrypt/decrypt, wrong key, wrong AAD, and tamper rejection", async () => {
  const aad = emailAad("users", "u1", 1);
  const env = await aesGcmEncrypt(K_EMAIL_V1, "owner@example.com", aad);
  assert.equal(await aesGcmDecrypt(K_EMAIL_V1, env.ciphertext, env.iv, env.tag, aad), "owner@example.com");

  await assert.rejects(() => aesGcmDecrypt(K_EMAIL_V2, env.ciphertext, env.iv, env.tag, aad));
  await assert.rejects(() => aesGcmDecrypt(K_EMAIL_V1, env.ciphertext, env.iv, env.tag, emailAad("users", "u2", 1)));

  const tampered = new Uint8Array(env.ciphertext);
  tampered[0] ^= 0xff;
  await assert.rejects(() => aesGcmDecrypt(K_EMAIL_V1, tampered, env.iv, env.tag, aad));
});

test("owner email registration, zero plaintext in D1, queue { jobId } only, Resend retry/wipe, confirm & replay rejection", async () => {
  const { env, sqliteDb, queued } = makeEnv();
  const owner = Wallet.createRandom();
  const auth = await login(env, owner);

  const put = await req(env, "/api/v1/me/email", {
    method: "PUT",
    headers: { cookie: auth.cookie, origin: ORIGIN, "x-csrf-token": auth.csrfToken },
    body: JSON.stringify({ email: "Owner@Example.com" }),
  });
  assert.equal(put.status, 200);
  const putBody = await put.json();
  assert.equal(putBody.emailVerified, false);
  assert.ok(!putBody.emailMasked.includes("owner@example.com"));

  // Queue message MUST be strictly { jobId }
  assert.equal(queued.length, 1);
  assert.deepEqual(Object.keys(queued[0]), ["jobId"]);

  // Verify NO plaintext email anywhere in users or owner_email_verifications
  const uRow = sqliteDb.prepare("SELECT * FROM users WHERE id = ?").get(auth.userId);
  assert.ok(!JSON.stringify(uRow).toLowerCase().includes("owner@example.com"));
  const vRow = sqliteDb.prepare("SELECT * FROM owner_email_verifications LIMIT 1").get();
  assert.equal(vRow.delivery_token_wiped_at, null);
  assert.ok(vRow.delivery_token_ciphertext !== null);

  // Decrypt token to simulate Resend link & verify delivery retry/wipe lifecycle
  const plainToken = await aesGcmDecrypt(
    K_VERIF_V1,
    vRow.delivery_token_ciphertext,
    vRow.delivery_token_iv,
    vRow.delivery_token_tag,
    verifTokenAad("owner_email_verifications", vRow.id, auth.userId, 1),
  );
  const now = Math.floor(Date.now() / 1000);

  // Transient Resend failure (500) keeps ciphertext intact for retry
  const retryRes = await deliverVerificationTokenEmail(env.DB, env, {
    table: "owner_email_verifications",
    verificationId: vRow.id,
    toEmail: "owner@example.com",
    verifyBaseUrl: `${ORIGIN}/verify-email`,
    idempotencyKey: "idem-owner-1",
    nowSec: now,
    fetcher: async () => new Response("err", { status: 500 }),
  });
  assert.equal(retryRes.status, "retry");
  assert.equal(
    sqliteDb.prepare("SELECT delivery_token_wiped_at FROM owner_email_verifications WHERE id = ?").get(vRow.id)
      .delivery_token_wiped_at,
    null,
  );

  // Resend 429 sets quota_deferred and keeps ciphertext intact
  const deferRes = await deliverVerificationTokenEmail(env.DB, env, {
    table: "owner_email_verifications",
    verificationId: vRow.id,
    toEmail: "owner@example.com",
    verifyBaseUrl: `${ORIGIN}/verify-email`,
    idempotencyKey: "idem-owner-1",
    nowSec: now,
    fetcher: async () => new Response("rate limited", { status: 429 }),
  });
  assert.equal(deferRes.status, "quota_deferred");

  // Confirmed Resend 2xx wipes delivery ciphertext/iv/tag & populates delivery_token_wiped_at
  const sentRes = await deliverVerificationTokenEmail(env.DB, env, {
    table: "owner_email_verifications",
    verificationId: vRow.id,
    toEmail: "owner@example.com",
    verifyBaseUrl: `${ORIGIN}/verify-email`,
    idempotencyKey: "idem-owner-1",
    nowSec: now,
    fetcher: async () => new Response(JSON.stringify({ id: "re_msg_1" }), { status: 200 }),
  });
  assert.equal(sentRes.status, "sent");
  const wipedRow = sqliteDb.prepare("SELECT * FROM owner_email_verifications WHERE id = ?").get(vRow.id);
  assert.equal(wipedRow.delivery_token_ciphertext, null);
  assert.equal(wipedRow.delivery_token_iv, null);
  assert.equal(wipedRow.delivery_token_tag, null);
  assert.ok(wipedRow.delivery_token_wiped_at !== null);

  // Duplicate send attempt after wipe is skipped (no duplicate email)
  const dupRes = await deliverVerificationTokenEmail(env.DB, env, {
    table: "owner_email_verifications",
    verificationId: vRow.id,
    toEmail: "owner@example.com",
    verifyBaseUrl: `${ORIGIN}/verify-email`,
    idempotencyKey: "idem-owner-1",
    nowSec: now,
    fetcher: async () => { throw new Error("must not call Resend again"); },
  });
  assert.equal(dupRes.status, "skipped");

  // Confirm email succeeds & updates /api/v1/me
  const confirm = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    body: JSON.stringify({ token: plainToken }),
  });
  assert.equal(confirm.status, 200);
  const me = await (await req(env, "/api/v1/me", { headers: { cookie: auth.cookie } })).json();
  assert.equal(me.emailVerified, true);
  assert.ok(me.emailMasked !== null);

  // Replay rejected
  const replay = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    body: JSON.stringify({ token: plainToken }),
  });
  assert.equal(replay.status, 400);
});

test("beneficiary email verification, cross-beneficiary token substitution rejection, and wallet binding", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const beneW1 = Wallet.createRandom();
  const beneW2 = Wallet.createRandom();
  const auth = await login(env, owner);
  seedVault(sqliteDb, auth.userId);

  const b1 = await (await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { cookie: auth.cookie, origin: ORIGIN, "x-csrf-token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: beneW1.address, email: "b1@example.com", position: 0 }),
  })).json();
  const b2 = await (await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { cookie: auth.cookie, origin: ORIGIN, "x-csrf-token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: beneW2.address, email: "b2@example.com", position: 1 }),
  })).json();
  assert.equal(b1.lifecycleStatus, "email_pending");

  // Knowing beneficiary ID alone grants ZERO access to wallet-challenge (401 with valid Origin, 403 without)
  const unauthChal = await req(env, `/api/v1/beneficiaries/${b1.id}/wallet-challenge`, {
    method: "POST",
    headers: { origin: ORIGIN },
    body: JSON.stringify({}),
  });
  assert.equal(unauthChal.status, 401);

  // Decrypt b1's verification token and confirm it
  const v1 = sqliteDb.prepare("SELECT * FROM beneficiary_email_verifications WHERE beneficiary_id = ?").get(b1.id);
  const tok1 = await aesGcmDecrypt(
    K_VERIF_V1,
    v1.delivery_token_ciphertext,
    v1.delivery_token_iv,
    v1.delivery_token_tag,
    verifTokenAad("beneficiary_email_verifications", v1.id, b1.id, 1),
  );
  const confirm1 = await (await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    body: JSON.stringify({ token: tok1 }),
  })).json();
  assert.equal(confirm1.kind, "beneficiary");
  assert.equal(confirm1.beneficiaryId, b1.id);

  // Cross-beneficiary challengeAuthToken substitution MUST fail
  const cross = await req(env, `/api/v1/beneficiaries/${b2.id}/wallet-challenge`, {
    method: "POST",
    body: JSON.stringify({ challengeAuthToken: confirm1.challengeAuthToken }),
  });
  assert.equal(cross.status, 403);

  // Valid challenge creation for b1 using its scoped token
  const chal = await (await req(env, `/api/v1/beneficiaries/${b1.id}/wallet-challenge`, {
    method: "POST",
    body: JSON.stringify({ challengeAuthToken: confirm1.challengeAuthToken }),
  })).json();
  assert.equal(chal.chainId, 97);

  // Reusing challengeAuthToken fails
  const reuse = await req(env, `/api/v1/beneficiaries/${b1.id}/wallet-challenge`, {
    method: "POST",
    body: JSON.stringify({ challengeAuthToken: confirm1.challengeAuthToken }),
  });
  assert.equal(reuse.status, 403);

  // Wrong wallet signature rejected
  const wrongSig = await beneW2.signMessage(chal.message);
  assert.equal(
    (await req(env, `/api/v1/beneficiaries/${b1.id}/wallet-challenge/verify`, {
      method: "POST",
      body: JSON.stringify({ challengeId: chal.challengeId, signature: wrongSig }),
    })).status,
    401,
  );

  // Valid wallet signature binds beneficiary
  const goodSig = await beneW1.signMessage(chal.message);
  const bindRes = await req(env, `/api/v1/beneficiaries/${b1.id}/wallet-challenge/verify`, {
    method: "POST",
    body: JSON.stringify({ challengeId: chal.challengeId, signature: goodSig }),
  });
  assert.equal(bindRes.status, 200);
  assert.equal((await bindRes.json()).lifecycleStatus, "wallet_bound");

  // Wallet challenge replay rejected
  assert.equal(
    (await req(env, `/api/v1/beneficiaries/${b1.id}/wallet-challenge/verify`, {
      method: "POST",
      body: JSON.stringify({ challengeId: chal.challengeId, signature: goodSig }),
    })).status,
    401,
  );

  // DELETE beneficiary wipes open tokens and updates beneficiary_count
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body ?? "{}"));
    const result = payload.method === "eth_chainId" ? "0x61" : `0x${"0".repeat(64)}`;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  let del;
  try {
    del = await req(env, `/api/v1/vaults/mine/beneficiaries/${b2.id}`, {
      method: "DELETE",
      headers: { cookie: auth.cookie, origin: ORIGIN, "x-csrf-token": auth.csrfToken },
    });
  } finally {
    globalThis.fetch = prevFetch;
  }
  assert.equal(del.status, 200);
  assert.equal(sqliteDb.prepare("SELECT beneficiary_count FROM vaults").get().beneficiary_count, 1);
  assert.equal(
    sqliteDb.prepare("SELECT delivery_token_ciphertext FROM beneficiary_email_verifications WHERE beneficiary_id = ?").get(b2.id)
      .delivery_token_ciphertext,
    null,
  );
});

test("AES email/verif_token rotation, quarantine, terminal wipe, and atomic parent+dependent HMAC rotation", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const beneW = Wallet.createRandom();
  const auth = await login(env, owner);
  seedVault(sqliteDb, auth.userId);

  // Register owner email (pending verification)
  await req(env, "/api/v1/me/email", {
    method: "PUT",
    headers: { cookie: auth.cookie, origin: ORIGIN, "x-csrf-token": auth.csrfToken },
    body: JSON.stringify({ email: "rotate-owner@example.com" }),
  });
  const ownerVerif = sqliteDb.prepare("SELECT * FROM owner_email_verifications LIMIT 1").get();
  const ownerTok = await aesGcmDecrypt(
    K_VERIF_V1,
    ownerVerif.delivery_token_ciphertext,
    ownerVerif.delivery_token_iv,
    ownerVerif.delivery_token_tag,
    verifTokenAad("owner_email_verifications", ownerVerif.id, auth.userId, 1),
  );

  // Register beneficiary (pending verification)
  const b = await (await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { cookie: auth.cookie, origin: ORIGIN, "x-csrf-token": auth.csrfToken },
    body: JSON.stringify({ walletAddress: beneW.address, email: "rotate-bene@example.com", position: 0 }),
  })).json();
  const bVerif = sqliteDb.prepare("SELECT * FROM beneficiary_email_verifications WHERE beneficiary_id = ?").get(b.id);
  const beneTok = await aesGcmDecrypt(
    K_VERIF_V1,
    bVerif.delivery_token_ciphertext,
    bVerif.delivery_token_iv,
    bVerif.delivery_token_tag,
    verifTokenAad("beneficiary_email_verifications", bVerif.id, b.id, 1),
  );

  const now = Math.floor(Date.now() / 1000);

  // Old keys NOT ready for retirement before rotation
  assert.equal((await checkKeyRetirementReady(env.DB, "email_enc", 2, now)).ready, false);
  assert.equal((await checkKeyRetirementReady(env.DB, "verif_token_enc", 2, now)).ready, false);
  assert.equal((await checkKeyRetirementReady(env.DB, "email_hmac", 2, now)).ready, false);

  // Rotate email_enc -> V2
  assert.equal((await rotateEmailEncBatch(env.DB, env, "users", 2, now)).migrated, 1);
  assert.equal((await rotateEmailEncBatch(env.DB, env, "beneficiaries", 2, now)).migrated, 1);
  assert.equal((await checkKeyRetirementReady(env.DB, "email_enc", 2, now)).ready, true);

  // Rotate verif_token_enc -> V2
  assert.equal((await rotateVerifTokenEncBatch(env.DB, env, "owner_email_verifications", 2, now)).migrated, 1);
  assert.equal((await rotateVerifTokenEncBatch(env.DB, env, "beneficiary_email_verifications", 2, now)).migrated, 1);
  await sweepExpiredVerificationTokens(env.DB, now);
  assert.equal((await checkKeyRetirementReady(env.DB, "verif_token_enc", 2, now)).ready, true);

  // Rotate email_hmac -> V2 (atomically migrates parent + pending owner/beneficiary verification snapshots!)
  assert.equal((await rotateEmailHmacBatch(env.DB, env, "users", 2, now)).migrated, 1);
  assert.equal((await rotateEmailHmacBatch(env.DB, env, "beneficiaries", 2, now)).migrated, 1);
  assert.equal((await checkKeyRetirementReady(env.DB, "email_hmac", 2, now)).ready, true);

  // BOTH pending verification tokens STILL confirm cleanly after HMAC + verif_token_enc rotation!
  assert.equal(
    (await req(env, "/api/v1/email-verifications/confirm", {
      method: "POST",
      body: JSON.stringify({ token: ownerTok }),
    })).status,
    200,
  );
  const bc = await req(env, "/api/v1/email-verifications/confirm", {
    method: "POST",
    body: JSON.stringify({ token: beneTok }),
  });
  assert.equal(bc.status, 200);

  // Corrupt ciphertext is quarantined and blocks retirement
  sqliteDb.prepare("UPDATE users SET email_key_version = 1, email_tag = ? WHERE id = ?").run(
    new Uint8Array(16).fill(0xaa),
    auth.userId,
  );
  const qRes = await rotateEmailEncBatch(env.DB, env, "users", 2, now);
  assert.equal(qRes.quarantined, 1);
  assert.equal((await checkKeyRetirementReady(env.DB, "email_enc", 2, now)).ready, false);
});

test("Svix webhook verifies raw body signature, rejects stale timestamp, and deduplicates via processing_token", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const auth = await login(env, owner);
  const vaultId = seedVault(sqliteDb, auth.userId);
  const now = Math.floor(Date.now() / 1000);

  sqliteDb.prepare(
    `INSERT INTO notification_attempts (id, vault_id, idempotency_key, template, recipient_hmac, provider_message_id, status, scheduled_for)
     VALUES ('na1', ?, 'ik1', 'verify_email', 'h1', 're_msg_99', 'sending', ?)`,
  ).run(vaultId, now);

  const payload = JSON.stringify({ type: "email.delivered", data: { email_id: "re_msg_99" } });
  const goodSig = await signSvix(SVIX_SECRET_B64, "svix-abc", String(now), payload);

  // Invalid signature rejected
  assert.equal(
    (await req(env, "/api/v1/webhooks/resend", {
      method: "POST",
      headers: { "svix-id": "svix-abc", "svix-timestamp": String(now), "svix-signature": "v1,bad" },
      body: payload,
    })).status,
    400,
  );

  // Stale timestamp rejected
  assert.equal(
    (await req(env, "/api/v1/webhooks/resend", {
      method: "POST",
      headers: { "svix-id": "svix-abc", "svix-timestamp": String(now - 999), "svix-signature": goodSig },
      body: payload,
    })).status,
    400,
  );

  // Valid webhook updates status to 'delivered'
  assert.equal(
    (await req(env, "/api/v1/webhooks/resend", {
      method: "POST",
      headers: { "svix-id": "svix-abc", "svix-timestamp": String(now), "svix-signature": goodSig },
      body: payload,
    })).status,
    200,
  );
  assert.equal(sqliteDb.prepare("SELECT status FROM notification_attempts WHERE id = 'na1'").get().status, "delivered");

  // Duplicate webhook with same svix-id trying to bounce at identical timestamp is strict no-op
  const bouncePayload = JSON.stringify({ type: "email.bounced", data: { email_id: "re_msg_99" } });
  const bounceSig = await signSvix(SVIX_SECRET_B64, "svix-abc", String(now), bouncePayload);
  assert.equal(
    (await req(env, "/api/v1/webhooks/resend", {
      method: "POST",
      headers: { "svix-id": "svix-abc", "svix-timestamp": String(now), "svix-signature": bounceSig },
      body: bouncePayload,
    })).status,
    200,
  );
  assert.equal(sqliteDb.prepare("SELECT status FROM notification_attempts WHERE id = 'na1'").get().status, "delivered");
});
