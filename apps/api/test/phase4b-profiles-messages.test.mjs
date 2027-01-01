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
const MIGRATION_0000 = path.resolve(__dirname, "..", "drizzle", "0000_initial_schema.sql");
const MIGRATION_0001 = path.resolve(__dirname, "..", "drizzle", "0001_notification_read_and_delivery.sql");
const MIGRATION_0002 = path.resolve(__dirname, "..", "drizzle", "0002_beneficiary_profiles_and_messages.sql");
const MIGRATION_SQL =
  fs.readFileSync(MIGRATION_0000, "utf8") +
  "\n" +
  fs.readFileSync(MIGRATION_0001, "utf8") +
  "\n" +
  fs.readFileSync(MIGRATION_0002, "utf8");

const OUT_DIR = path.resolve(__dirname, ".tmp-phase4b-bundle");
fs.mkdirSync(OUT_DIR, { recursive: true });
const ENTRY = path.join(OUT_DIR, "entry.ts");
fs.writeFileSync(
  ENTRY,
  `
export { app } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "index.ts"))};
export {
  encryptBeneficiaryName,
  decryptBeneficiaryName,
  encryptBeneficiaryMessage,
  decryptBeneficiaryMessage,
  beneficiaryNameAad,
  beneficiaryMessageAad,
  normalizeBeneficiaryName,
  normalizePersonalMessage,
  ProfileConfigError,
  ProfileDecryptError,
} from ${JSON.stringify(path.resolve(__dirname, "..", "src", "crypto", "messageEnvelope.ts"))};
export { normalizeBlob } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "crypto", "envelope.ts"))};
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

const {
  app,
  encryptBeneficiaryName,
  decryptBeneficiaryName,
  encryptBeneficiaryMessage,
  decryptBeneficiaryMessage,
  normalizeBeneficiaryName,
  normalizePersonalMessage,
  ProfileConfigError,
  ProfileDecryptError,
} = await import(`file://${BUNDLE_FILE.replaceAll("\\", "/")}`);

const ORIGIN = "http://127.0.0.1:5173";
const FACTORY = "0x30a904308e8bd903e236e93b4e09342b0a09d08f";
const CUSDC = "0xbd875fbc6048461f703691793049da082cef9e78";
const MSG_KEY_V1 = "aa".repeat(32);
const MSG_KEY_V2 = "bb".repeat(32);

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
    CURRENT_MESSAGE_KEY_VERSION: "1",
    EMAIL_ENCRYPTION_KEY_V1: "11".repeat(32),
    VERIF_TOKEN_ENC_KEY_V1: "22".repeat(32),
    EMAIL_HMAC_KEY_V1: "33".repeat(32),
    MESSAGE_ENCRYPTION_KEY_V1: MSG_KEY_V1,
    ...overrides,
  };
  return { env, sqliteDb };
}

function extractCookie(setCookie, name) {
  if (!setCookie) return null;
  const match = setCookie.match(new RegExp(`${name}=([^;]+)`));
  return match ? `${name}=${match[1]}` : null;
}

async function req(env, urlPath, init = {}) {
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, fInit) => {
    const bodyStr = String(fInit?.body ?? "");
    if (bodyStr.includes('"jsonrpc":"2.0"')) {
      const payload = JSON.parse(bodyStr);
      const result = payload.method === "eth_chainId" ? "0x61" : `0x${"1".padStart(64, "0")}`;
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return prev(url, fInit);
  };
  try {
    const r = new Request(`${ORIGIN}${urlPath}`, init);
    return await app.fetch(r, env, {});
  } finally {
    globalThis.fetch = prev;
  }
}

async function signInOwnerAndSeedVault(env, sqliteDb, wallet, vaultAddress, status = "created") {
  const addr = wallet.address.toLowerCase();
  const nonceRes = await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ walletAddress: addr }),
  });
  assert.equal(nonceRes.status, 200);
  const { nonce, message } = await nonceRes.json();
  const signature = await wallet.signMessage(message);

  const verifyRes = await req(env, "/api/v1/auth/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ walletAddress: addr, nonce, message, signature }),
  });
  assert.equal(verifyRes.status, 200);
  const cookie = (verifyRes.headers.get("set-cookie") || "").split(";")[0];
  const { csrfToken, user } = await verifyRes.json();
  const userId = user.id;
  const now = Math.floor(Date.now() / 1000);
  const vaultId = crypto.randomUUID();
  sqliteDb
    .prepare(
      `INSERT INTO vaults (
         id, chain_id, owner_user_id, vault_address, factory_address, token_address,
         status, reserve_bps, interval_seconds, grace_seconds, created_block, last_synced_block,
         created_at, updated_at
       ) VALUES (?, 97, ?, ?, ?, ?, ?, 7000, 1209600, 604800, 100, 100, ?, ?)`,
    )
    .run(vaultId, userId, vaultAddress.toLowerCase(), FACTORY, CUSDC, status, now, now);

  return { cookie, csrfToken, userId, vaultId };
}

test("crypto: AES-256-GCM name/message encryption uses fresh IVs and binds AAD", async () => {
  const { env } = makeEnv();
  const e1 = await encryptBeneficiaryName(env, "bene-1", "Amara Okafor");
  const e2 = await encryptBeneficiaryName(env, "bene-1", "Amara Okafor");
  assert.notDeepEqual(e1.iv, e2.iv);
  assert.notDeepEqual(e1.ciphertext, e2.ciphertext);
  assert.equal(await decryptBeneficiaryName(env, "bene-1", e1.ciphertext, e1.iv, e1.tag, e1.keyVersion), "Amara Okafor");

  // Swapping beneficiary ID fails AAD check.
  await assert.rejects(
    () => decryptBeneficiaryName(env, "bene-2", e1.ciphertext, e1.iv, e1.tag, e1.keyVersion),
    ProfileDecryptError,
  );

  // Tampered ciphertext fails authentication.
  const tampered = new Uint8Array(e1.ciphertext);
  tampered[0] ^= 0xff;
  await assert.rejects(
    () => decryptBeneficiaryName(env, "bene-1", tampered, e1.iv, e1.tag, e1.keyVersion),
    ProfileDecryptError,
  );

  // Personal message binds BOTH vault ID and beneficiary ID and key version.
  const m1 = await encryptBeneficiaryMessage(env, "vault-1", "bene-1", "Private note for later");
  assert.equal(m1.scheme, "aes-256-gcm");
  assert.equal(
    await decryptBeneficiaryMessage(env, "vault-1", "bene-1", m1.ciphertext, m1.iv, m1.tag, m1.keyVersion),
    "Private note for later",
  );
  // Swap vault ID
  await assert.rejects(
    () => decryptBeneficiaryMessage(env, "vault-2", "bene-1", m1.ciphertext, m1.iv, m1.tag, m1.keyVersion),
    ProfileDecryptError,
  );
  // Swap beneficiary ID
  await assert.rejects(
    () => decryptBeneficiaryMessage(env, "vault-1", "bene-2", m1.ciphertext, m1.iv, m1.tag, m1.keyVersion),
    ProfileDecryptError,
  );
});

test("crypto: missing or invalid MESSAGE_ENCRYPTION_KEY fails closed and never falls back to email key", async () => {
  const { env: missingEnv } = makeEnv({ MESSAGE_ENCRYPTION_KEY_V1: undefined });
  await assert.rejects(
    () => encryptBeneficiaryName(missingEnv, "b1", "Test"),
    ProfileConfigError,
  );
  await assert.rejects(
    () => encryptBeneficiaryMessage(missingEnv, "v1", "b1", "Hello"),
    ProfileConfigError,
  );

  const { env: shortEnv } = makeEnv({ MESSAGE_ENCRYPTION_KEY_V1: "abcd" });
  await assert.rejects(
    () => encryptBeneficiaryName(shortEnv, "b1", "Test"),
    ProfileConfigError,
  );

  const { env: v2Env } = makeEnv({ CURRENT_MESSAGE_KEY_VERSION: "2", MESSAGE_ENCRYPTION_KEY_V2: MSG_KEY_V2 });
  const encryptedV2 = await encryptBeneficiaryMessage(v2Env, "v1", "b1", "Rotated secret");
  assert.equal(encryptedV2.keyVersion, 2);
  assert.equal(
    await decryptBeneficiaryMessage(v2Env, "v1", "b1", encryptedV2.ciphertext, encryptedV2.iv, encryptedV2.tag, 2),
    "Rotated secret",
  );
  // Version 1 key cannot decrypt version 2 ciphertext.
  const { env: v1OnlyEnv } = makeEnv({ MESSAGE_ENCRYPTION_KEY_V2: undefined });
  await assert.rejects(
    () => decryptBeneficiaryMessage(v1OnlyEnv, "v1", "b1", encryptedV2.ciphertext, encryptedV2.iv, encryptedV2.tag, 2),
    ProfileConfigError,
  );
});

test("validation: name (1..80) and message (0..2000) reject invalid input", () => {
  assert.equal(normalizeBeneficiaryName(""), null);
  assert.equal(normalizeBeneficiaryName("   "), null);
  assert.equal(normalizeBeneficiaryName("A".repeat(81)), null);
  assert.equal(normalizeBeneficiaryName("Line\nBreak"), null);
  assert.equal(normalizeBeneficiaryName("  Ada Lovelace  "), "Ada Lovelace");

  assert.equal(normalizePersonalMessage(""), "");
  assert.equal(normalizePersonalMessage("A".repeat(2000))?.length, 2000);
  assert.equal(normalizePersonalMessage("A".repeat(2001)), null);
  assert.equal(normalizePersonalMessage("Bad\0byte"), null);
  assert.equal(normalizePersonalMessage("Line 1\r\nLine 2"), "Line 1\nLine 2");
});

async function reqWithMockRpc(env, urlPath, init = {}) {
  const r = new Request(`${ORIGIN}${urlPath}`, init);
  return app.fetch(r, env, {});
}

async function withMockRpc(statusOrThrow, fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body ?? "{}"));
    if (statusOrThrow instanceof Error) throw statusOrThrow;
    if (payload.method === "eth_chainId") {
      const chainHex = typeof statusOrThrow === "object" && statusOrThrow?.chainHex ? statusOrThrow.chainHex : "0x61";
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result: chainHex }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (payload.method === "eth_call") {
      const val = typeof statusOrThrow === "object" ? statusOrThrow.statusWord : statusOrThrow;
      const word = BigInt(val).toString(16).padStart(64, "0");
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result: `0x${word}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`Unexpected RPC method: ${payload.method}`);
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = prev;
  }
}

test("API: owner CRUD, no plaintext in D1, overwrite uniqueness, legacy compatibility, and IDOR/CSRF isolation", async () => {
  const { env, sqliteDb } = makeEnv();
  const ownerA = Wallet.createRandom();
  const ownerB = Wallet.createRandom();
  const beneWallet = Wallet.createRandom();
  const legacyWallet = Wallet.createRandom();

  const sessA = await signInOwnerAndSeedVault(env, sqliteDb, ownerA, Wallet.createRandom().address, "active");
  const sessB = await signInOwnerAndSeedVault(env, sqliteDb, ownerB, Wallet.createRandom().address, "active");

  // Unauthenticated read fails 401
  const unauthRes = await req(env, "/api/v1/vaults/mine/beneficiaries/nonexistent/profile", { method: "GET" });
  assert.equal(unauthRes.status, 401);

  // Create beneficiary WITH name and message
  const secretMsg = "My private inheritance note — never plaintext in DB!";
  const createRes = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      Cookie: sessA.cookie,
      "X-CSRF-Token": sessA.csrfToken,
    },
    body: JSON.stringify({
      walletAddress: beneWallet.address,
      email: "amara@example.com",
      position: 0,
      fullName: "Amara Okafor",
      personalMessage: secretMsg,
    }),
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.fullName, "Amara Okafor");
  assert.equal(created.hasName, true);
  assert.equal(created.hasMessage, true);

  // Create legacy beneficiary WITHOUT name or message
  const legacyRes = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      Cookie: sessA.cookie,
      "X-CSRF-Token": sessA.csrfToken,
    },
    body: JSON.stringify({
      walletAddress: legacyWallet.address,
      email: "legacy@example.com",
      position: 1,
    }),
  });
  assert.equal(legacyRes.status, 201);
  const legacy = await legacyRes.json();
  assert.equal(legacy.hasName, false);
  assert.equal(legacy.hasMessage, false);

  // Verify ZERO plaintext name or message in raw D1 rows.
  const beneRow = sqliteDb.prepare("SELECT * FROM beneficiaries WHERE id = ?").get(created.id);
  const msgRow1 = sqliteDb.prepare("SELECT * FROM beneficiary_messages WHERE beneficiary_id = ?").get(created.id);
  assert.ok(beneRow.name_ciphertext);
  assert.ok(msgRow1.message_ciphertext);
  assert.equal(JSON.stringify(beneRow).includes("Amara Okafor"), false);
  assert.equal(JSON.stringify(msgRow1).includes(secretMsg), false);
  assert.equal(Buffer.from(msgRow1.message_ciphertext).toString("utf8").includes("private inheritance"), false);

  // CSRF missing fails 403
  const noCsrfRes = await req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}/message`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sessA.cookie },
    body: JSON.stringify({ message: "tamper" }),
  });
  assert.equal(noCsrfRes.status, 403);

  // IDOR: Owner B cannot read/update/delete Owner A's profile or message
  const idorRead = await req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}/profile`, {
    method: "GET",
    headers: { Cookie: sessB.cookie },
  });
  assert.equal(idorRead.status, 404);
  const idorMsg = await req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}/message`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      Cookie: sessB.cookie,
      "X-CSRF-Token": sessB.csrfToken,
    },
    body: JSON.stringify({ message: "IDOR attempt" }),
  });
  assert.equal(idorMsg.status, 404);
  const idorDel = await req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}/message`, {
    method: "DELETE",
    headers: { Origin: ORIGIN, Cookie: sessB.cookie, "X-CSRF-Token": sessB.csrfToken },
  });
  assert.equal(idorDel.status, 404);

  // Owner A reads profile
  const profRes = await req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}/profile`, {
    method: "GET",
    headers: { Cookie: sessA.cookie },
  });
  assert.equal(profRes.status, 200);
  const prof = await profRes.json();
  assert.equal(prof.fullName, "Amara Okafor");
  assert.equal(prof.message, secretMsg);
  assert.equal(prof.editingLocked, false);
  // Ensure ciphertext fields are never returned to the frontend.
  assert.equal("message_ciphertext" in prof, false);
  assert.equal("name_ciphertext" in prof, false);

  // Overwrite message keeps exactly 1 row and uses a fresh IV.
  const updatedMsg = "Updated private message for Amara.";
  const updRes = await withMockRpc(1, () =>
    req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}/message`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: sessA.cookie,
        "X-CSRF-Token": sessA.csrfToken,
      },
      body: JSON.stringify({ message: updatedMsg }),
    }),
  );
  assert.equal(updRes.status, 200);
  const msgCount = sqliteDb
    .prepare("SELECT COUNT(*) AS c FROM beneficiary_messages WHERE beneficiary_id = ?")
    .get(created.id);
  assert.equal(Number(msgCount.c), 1);
  const msgRow2 = sqliteDb.prepare("SELECT * FROM beneficiary_messages WHERE beneficiary_id = ?").get(created.id);
  assert.notDeepEqual(msgRow1.message_iv, msgRow2.message_iv);

  // Post-execution lock: executed vaults lock edits/deletes (409) while keeping read-only access
  sqliteDb.prepare("UPDATE vaults SET status = 'executed' WHERE id = ?").run(sessA.vaultId);
  const lockName = await req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}/name`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      Cookie: sessA.cookie,
      "X-CSRF-Token": sessA.csrfToken,
    },
    body: JSON.stringify({ name: "Locked Name" }),
  });
  assert.equal(lockName.status, 409);
  const lockMsg = await req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}/message`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      Cookie: sessA.cookie,
      "X-CSRF-Token": sessA.csrfToken,
    },
    body: JSON.stringify({ message: "Locked edit" }),
  });
  assert.equal(lockMsg.status, 409);
  const lockDel = await req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}/message`, {
    method: "DELETE",
    headers: { Origin: ORIGIN, Cookie: sessA.cookie, "X-CSRF-Token": sessA.csrfToken },
  });
  assert.equal(lockDel.status, 409);
  const readExecuted = await req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}/profile`, {
    method: "GET",
    headers: { Cookie: sessA.cookie },
  });
  assert.equal(readExecuted.status, 200);
  const executedProf = await readExecuted.json();
  assert.equal(executedProf.editingLocked, true);
  assert.equal(executedProf.message, updatedMsg);

  // Restore active & remove beneficiary -> atomically deletes saved message from live D1.
  sqliteDb.prepare("UPDATE vaults SET status = 'active' WHERE id = ?").run(sessA.vaultId);
  const delBene = await withMockRpc(1, () =>
    req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: sessA.cookie, "X-CSRF-Token": sessA.csrfToken },
    }),
  );
  assert.equal(delBene.status, 200);
  const afterDelCount = sqliteDb
    .prepare("SELECT COUNT(*) AS c FROM beneficiary_messages WHERE beneficiary_id = ?")
    .get(created.id);
  assert.equal(Number(afterDelCount.c), 0);

  // Retry deleting removed beneficiary returns 404 and leaves zero messages.
  const retryDel = await withMockRpc(1, () =>
    req(env, `/api/v1/vaults/mine/beneficiaries/${created.id}`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: sessA.cookie, "X-CSRF-Token": sessA.csrfToken },
    }),
  );
  assert.equal(retryDel.status, 404);
});

test("security: stale D1 active + on-chain executed blocks all mutations with 409; RPC failure fails closed with 503", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const beneWallet = Wallet.createRandom();
  const sess = await signInOwnerAndSeedVault(env, sqliteDb, owner, Wallet.createRandom().address, "active");

  const createRes = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      Cookie: sess.cookie,
      "X-CSRF-Token": sess.csrfToken,
    },
    body: JSON.stringify({
      walletAddress: beneWallet.address,
      email: "guard@example.com",
      position: 0,
      fullName: "Guard Target",
      personalMessage: "Protected message",
    }),
  });
  assert.equal(createRes.status, 201);
  const { id: beneId } = await createRes.json();

  // D1 still says 'active', but chain reports executed (2) -> all 6 mutations rejected with 409.
  await withMockRpc(2, async () => {
    const rPost = await reqWithMockRpc(env, "/api/v1/vaults/mine/beneficiaries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
      body: JSON.stringify({
        walletAddress: Wallet.createRandom().address,
        email: "blocked-post@example.com",
        position: 1,
      }),
    });
    assert.equal(rPost.status, 409);

    const rPutEmail = await reqWithMockRpc(env, `/api/v1/vaults/mine/beneficiaries/${beneId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
      body: JSON.stringify({ email: "blocked-put@example.com" }),
    });
    assert.equal(rPutEmail.status, 409);

    const rName = await reqWithMockRpc(env, `/api/v1/vaults/mine/beneficiaries/${beneId}/name`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
      body: JSON.stringify({ name: "Should Block" }),
    });
    assert.equal(rName.status, 409);

    const rMsg = await reqWithMockRpc(env, `/api/v1/vaults/mine/beneficiaries/${beneId}/message`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
      body: JSON.stringify({ message: "Should Block" }),
    });
    assert.equal(rMsg.status, 409);

    const rDelMsg = await reqWithMockRpc(env, `/api/v1/vaults/mine/beneficiaries/${beneId}/message`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
    });
    assert.equal(rDelMsg.status, 409);

    const rDelBene = await reqWithMockRpc(env, `/api/v1/vaults/mine/beneficiaries/${beneId}`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
    });
    assert.equal(rDelBene.status, 409);
  });

  // RPC unavailable, wrong chain, and invalid enum all fail closed with 503.
  for (const badRpc of [new Error("RPC down"), { chainHex: "0x38", statusWord: 1 }, 99]) {
    await withMockRpc(badRpc, async () => {
      const p = await reqWithMockRpc(env, "/api/v1/vaults/mine/beneficiaries", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
        body: JSON.stringify({
          walletAddress: Wallet.createRandom().address,
          email: "rpc-fail-post@example.com",
          position: 1,
        }),
      });
      assert.equal(p.status, 503);
      const u = await reqWithMockRpc(env, `/api/v1/vaults/mine/beneficiaries/${beneId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
        body: JSON.stringify({ email: "rpc-fail-put@example.com" }),
      });
      assert.equal(u.status, 503);
      const r = await reqWithMockRpc(env, `/api/v1/vaults/mine/beneficiaries/${beneId}/message`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
        body: JSON.stringify({ message: "Should Fail Closed" }),
      });
      assert.equal(r.status, 503);
      const d = await reqWithMockRpc(env, `/api/v1/vaults/mine/beneficiaries/${beneId}`, {
        method: "DELETE",
        headers: { Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
      });
      assert.equal(d.status, 503);
    });
  }

  // Normal pre-execution (active=1) succeeds on POST and PUT and preserves email verification rows.
  await withMockRpc(1, async () => {
    const okPost = await reqWithMockRpc(env, "/api/v1/vaults/mine/beneficiaries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
      body: JSON.stringify({
        walletAddress: Wallet.createRandom().address,
        email: "ok-post@example.com",
        position: 1,
      }),
    });
    assert.equal(okPost.status, 201);
    const okPut = await reqWithMockRpc(env, `/api/v1/vaults/mine/beneficiaries/${beneId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
      body: JSON.stringify({ email: "ok-put@example.com" }),
    });
    assert.equal(okPut.status, 200);
    assert.equal((await okPut.json()).lifecycleStatus, "email_pending");
  });

  // Row and message remain intact after all blocked calls.
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM beneficiary_messages WHERE beneficiary_id = ?").get(beneId).c, 1);
  assert.equal(sqliteDb.prepare("SELECT is_active FROM beneficiaries WHERE id = ?").get(beneId).is_active, 1);
});

test("security: unavailable key returns *Unavailable flags, blocks empty-save wipe, requires confirmOverwrite, and allows explicit delete", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const beneWallet = Wallet.createRandom();
  const sess = await signInOwnerAndSeedVault(env, sqliteDb, owner, Wallet.createRandom().address, "active");

  const createRes = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
    body: JSON.stringify({
      walletAddress: beneWallet.address,
      email: "unavail@example.com",
      position: 0,
      fullName: "Name Under V1",
      personalMessage: "Message Under V1",
    }),
  });
  assert.equal(createRes.status, 201);
  const { id: beneId } = await createRes.json();

  // Simulate rotation where V2 is active and V1 is temporarily missing.
  const rotatedEnv = {
    ...env,
    CURRENT_MESSAGE_KEY_VERSION: "2",
    MESSAGE_ENCRYPTION_KEY_V1: undefined,
    MESSAGE_ENCRYPTION_KEY_V2: MSG_KEY_V2,
  };

  // Profile read MUST report unavailable (never empty string "").
  const readRes = await req(rotatedEnv, `/api/v1/vaults/mine/beneficiaries/${beneId}/profile`, {
    method: "GET",
    headers: { Cookie: sess.cookie },
  });
  assert.equal(readRes.status, 200);
  const prof = await readRes.json();
  assert.equal(prof.hasName, true);
  assert.equal(prof.fullName, null);
  assert.equal(prof.nameUnavailable, true);
  assert.equal(prof.hasMessage, true);
  assert.equal(prof.message, null);
  assert.equal(prof.messageUnavailable, true);

  // Empty/whitespace save MUST NOT wipe unreadable ciphertext.
  await withMockRpc(1, async () => {
    const emptySave = await req(rotatedEnv, `/api/v1/vaults/mine/beneficiaries/${beneId}/message`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
      body: JSON.stringify({ message: "   " }),
    });
    assert.equal(emptySave.status, 409);

    // Non-empty overwrite without confirmOverwrite: true MUST be rejected.
    const unconfirmed = await req(rotatedEnv, `/api/v1/vaults/mine/beneficiaries/${beneId}/message`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
      body: JSON.stringify({ message: "Replacement under V2" }),
    });
    assert.equal(unconfirmed.status, 409);

    // Non-empty overwrite WITH confirmOverwrite: true succeeds.
    const confirmed = await req(rotatedEnv, `/api/v1/vaults/mine/beneficiaries/${beneId}/message`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
      body: JSON.stringify({ message: "Replacement under V2", confirmOverwrite: true }),
    });
    assert.equal(confirmed.status, 200);

    // Explicit DELETE .../message before execution succeeds and removes row.
    const delMsg = await req(rotatedEnv, `/api/v1/vaults/mine/beneficiaries/${beneId}/message`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
    });
    assert.equal(delMsg.status, 200);
    assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM beneficiary_messages WHERE beneficiary_id = ?").get(beneId).c, 0);
  });
});

test("validation: PUT name and message reject invalid lengths and control chars with 400", async () => {
  const { env, sqliteDb } = makeEnv();
  const owner = Wallet.createRandom();
  const beneWallet = Wallet.createRandom();
  const sess = await signInOwnerAndSeedVault(env, sqliteDb, owner, Wallet.createRandom().address, "active");

  const createRes = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
    body: JSON.stringify({ walletAddress: beneWallet.address, email: "val@example.com", position: 0 }),
  });
  const { id: beneId } = await createRes.json();

  await withMockRpc(1, async () => {
    for (const badName of ["", "   ", "A".repeat(81), "Bad\nName"]) {
      const r = await req(env, `/api/v1/vaults/mine/beneficiaries/${beneId}/name`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
        body: JSON.stringify({ name: badName }),
      });
      assert.equal(r.status, 400);
    }

    for (const badMsg of ["A".repeat(2001), "Null\0byte"]) {
      const r = await req(env, `/api/v1/vaults/mine/beneficiaries/${beneId}/message`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: sess.cookie, "X-CSRF-Token": sess.csrfToken },
        body: JSON.stringify({ message: badMsg }),
      });
      assert.equal(r.status, 400);
    }
  });
});

test("API: fail-closed 503 when saving name/message without MESSAGE_ENCRYPTION_KEY_V1", async () => {
  const { env, sqliteDb } = makeEnv({ MESSAGE_ENCRYPTION_KEY_V1: undefined });
  const owner = Wallet.createRandom();
  const beneWallet = Wallet.createRandom();
  const sess = await signInOwnerAndSeedVault(env, sqliteDb, owner, Wallet.createRandom().address, "created");

  const res = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      Cookie: sess.cookie,
      "X-CSRF-Token": sess.csrfToken,
    },
    body: JSON.stringify({
      walletAddress: beneWallet.address,
      email: "nokey@example.com",
      position: 0,
      fullName: "Should Fail",
    }),
  });
  assert.equal(res.status, 503);

  // Creating without profile fields still succeeds (backward compatible).
  const okRes = await req(env, "/api/v1/vaults/mine/beneficiaries", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      Cookie: sess.cookie,
      "X-CSRF-Token": sess.csrfToken,
    },
    body: JSON.stringify({
      walletAddress: beneWallet.address,
      email: "legacy-ok@example.com",
      position: 0,
    }),
  });
  assert.equal(okRes.status, 201);
});
