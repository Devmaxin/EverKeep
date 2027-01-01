import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(apiRoot, "..", "..");
const migrationSql = fs.readFileSync(path.join(apiRoot, "drizzle", "0000_initial_schema.sql"), "utf8");

const outDir = path.join(apiRoot, "test", ".tmp-m6-corr-bundle");
fs.mkdirSync(outDir, { recursive: true });
await esbuild.build({
  entryPoints: [
    path.join(apiRoot, "src", "indexer", "sync.ts"),
    path.join(apiRoot, "src", "indexer", "events.ts"),
    path.join(apiRoot, "src", "indexer", "rpc.ts"),
    path.join(apiRoot, "src", "crypto", "envelope.ts"),
    path.join(apiRoot, "src", "auth", "crypto.ts"),
    path.join(apiRoot, "src", "index.ts"),
  ],
  bundle: true,
  format: "esm",
  platform: "node",
  outdir: outDir,
  target: "es2022",
  nodePaths: [path.join(repoRoot, "node_modules")],
  loader: { ".ts": "ts" },
});

const { indexVaultLogBatch, rollbackAndFindCommonAncestor } = await import(
  new URL(`file:///${path.join(outDir, "indexer", "sync.js").replace(/\\/g, "/")}`)
);
const { TOPICS } = await import(new URL(`file:///${path.join(outDir, "indexer", "events.js").replace(/\\/g, "/")}`));
const { BscTestnetRpcClient } = await import(new URL(`file:///${path.join(outDir, "indexer", "rpc.js").replace(/\\/g, "/")}`));
const { aesGcmEncrypt, computeEmailHmac, emailAad } = await import(
  new URL(`file:///${path.join(outDir, "crypto", "envelope.js").replace(/\\/g, "/")}`)
);
const { sha256Hex } = await import(new URL(`file:///${path.join(outDir, "auth", "crypto.js").replace(/\\/g, "/")}`));
const { app } = await import(new URL(`file:///${path.join(outDir, "index.js").replace(/\\/g, "/")}`));

const pad32 = (v) => BigInt(v).toString(16).padStart(64, "0");
const addrTopic = (addr) => "0x" + addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const VAULT_ADDR = "0x" + "aa".repeat(20);
const VAULT_2_ADDR = "0x" + "bb".repeat(20);
const FACTORY_ADDR = "0x5f4ae696ac5ba2456b3f5beac07cb83efa3d4b94";
const CUSDC_ADDR = "0xbd875fbc6048461f703691793049da082cef9e78";
const OWNER_1 = "0x" + "11".repeat(20);
const OWNER_2 = "0x" + "22".repeat(20);
const BENE_1_WALLET = "0x" + "31".repeat(20);
const BENE_2_WALLET = "0x" + "32".repeat(20);
const BENE_3_WALLET = "0x" + "33".repeat(20);
const ORIGIN = "https://everkeep.example";

function createD1Adapter(sqliteDb) {
  function bindStmt(sql, params = []) {
    return {
      bind(...args) {
        return bindStmt(sql, args);
      },
      async first() {
        return sqliteDb.prepare(sql).get(...params) ?? null;
      },
      async all() {
        return { results: sqliteDb.prepare(sql).all(...params) };
      },
      async run() {
        const info = sqliteDb.prepare(sql).run(...params);
        return { meta: { changes: Number(info.changes ?? 0) } };
      },
      _exec() {
        const info = sqliteDb.prepare(sql).run(...params);
        return { meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }
  return {
    prepare(sql) {
      return bindStmt(sql);
    },
    async batch(stmts) {
      sqliteDb.exec("BEGIN IMMEDIATE");
      try {
        const out = stmts.map((s) => s._exec());
        sqliteDb.exec("COMMIT");
        return out;
      } catch (err) {
        sqliteDb.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

function makeEnv(overrides = {}) {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec(migrationSql);
  const env = {
    ENVIRONMENT: "local",
    CHAIN_ID: "97",
    APP_ORIGIN: ORIGIN,
    FACTORY_ADDRESS: FACTORY_ADDR,
    CUSDC_MOCK_ADDRESS: CUSDC_ADDR,
    USDC_MOCK_ADDRESS: "0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc",
    BSC_TESTNET_RPC_PRIMARY: "https://mock-rpc.local",
    BSC_TESTNET_RPC_FALLBACK: "https://mock-rpc-fallback.local",
    QUEUE_OPS_SOFT_CAP_DAILY: "6000",
    D1_WRITES_SOFT_CAP_DAILY: "70000",
    RESEND_EMAILS_SOFT_CAP_DAILY: "80",
    RETENTION_NOTIFICATION_DAYS: "30",
    MAX_REORG_SEARCH_DEPTH: "100",
    CURRENT_EMAIL_KEY_VERSION: "1",
    CURRENT_VERIF_TOKEN_ENC_KEY_VERSION: "1",
    CURRENT_HMAC_KEY_VERSION: "2",
    EMAIL_ENCRYPTION_KEY_V1: "a1".repeat(32),
    VERIF_TOKEN_ENC_KEY_V1: "b1".repeat(32),
    EMAIL_HMAC_KEY_V1: "e1".repeat(32),
    EMAIL_HMAC_KEY_V2: "e2".repeat(32),
    DB: createD1Adapter(sqliteDb),
    DLQ: { async send() {} },
    JOBS_QUEUE: { async send() {}, async sendBatch() {} },
    ...overrides,
  };
  return { sqliteDb, env };
}

function makeMockRpc(handler) {
  return new BscTestnetRpcClient({
    primaryUrl: "https://mock-rpc.local",
    maxCalls: 50,
    fetcher: async (_url, init) => {
      const req = JSON.parse(init.body);
      const res = await handler(req.method, req.params, req.id);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: res }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
}

test("confirmed VaultActivated, CheckedIn, and SuccessionExecuted enqueue lifecycle notifications idempotently, respect prefs, skip unconfirmed, and cancel on reorg", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = 1_766_000_000;

  const ownerEnc = await aesGcmEncrypt(env.EMAIL_ENCRYPTION_KEY_V1, "owner@example.com", emailAad("users", "u1", 1));
  const ownerHmac = await computeEmailHmac(env, "owner@example.com", 2);
  const b1Enc = await aesGcmEncrypt(env.EMAIL_ENCRYPTION_KEY_V1, "b1@example.com", emailAad("beneficiaries", "b1", 1));
  const b1Hmac = await computeEmailHmac(env, "b1@example.com", 2);
  const b2Enc = await aesGcmEncrypt(env.EMAIL_ENCRYPTION_KEY_V1, "b2@example.com", emailAad("beneficiaries", "b2", 1));
  const b2Hmac = await computeEmailHmac(env, "b2@example.com", 2);

  sqliteDb
    .prepare(
      `INSERT INTO users (id, wallet_address, email_ciphertext, email_iv, email_tag, email_hmac, email_key_version, hmac_key_version, email_verified_at, created_at, updated_at)
       VALUES ('u1', ?, ?, ?, ?, ?, 1, 2, ?, ?, ?)`,
    )
    .run(OWNER_1, ownerEnc.ciphertext, ownerEnc.iv, ownerEnc.tag, ownerHmac, now, now, now);
  sqliteDb
    .prepare(
      `INSERT INTO vaults (id, chain_id, owner_user_id, vault_address, factory_address, token_address, status, reserve_bps, interval_seconds, grace_seconds, onchain_nonce, created_block, last_synced_block, created_at, updated_at)
       VALUES ('v1', 97, 'u1', ?, ?, ?, 'active', 7000, 1209600, 604800, '0', 100, 100, ?, ?)`,
    )
    .run(VAULT_ADDR, FACTORY_ADDR, CUSDC_ADDR, now, now);
  // Verified active beneficiary (SHOULD receive succession_executed)
  sqliteDb
    .prepare(
      `INSERT INTO beneficiaries (id, vault_id, wallet_address, position, email_ciphertext, email_iv, email_tag, email_hmac, email_key_version, hmac_key_version, email_verified_at, lifecycle_status, is_active, confirmed_onchain, created_at, updated_at)
       VALUES ('b1', 'v1', ?, 0, ?, ?, ?, ?, 1, 2, ?, 'email_verified', 1, 1, ?, ?)`,
    )
    .run(BENE_1_WALLET, b1Enc.ciphertext, b1Enc.iv, b1Enc.tag, b1Hmac, now, now, now);
  // Unverified active beneficiary (MUST NOT receive succession_executed)
  sqliteDb
    .prepare(
      `INSERT INTO beneficiaries (id, vault_id, wallet_address, position, email_ciphertext, email_iv, email_tag, email_hmac, email_key_version, hmac_key_version, email_verified_at, lifecycle_status, is_active, confirmed_onchain, created_at, updated_at)
       VALUES ('b2', 'v1', ?, 1, ?, ?, ?, ?, 1, 2, NULL, 'email_pending', 1, 0, ?, ?)`,
    )
    .run(BENE_2_WALLET, b2Enc.ciphertext, b2Enc.iv, b2Enc.tag, b2Hmac, now, now);

  // Ancestor event at block 101
  sqliteDb
    .prepare(
      `INSERT INTO blockchain_events (id, chain_id, vault_id, contract_address, event_name, tx_hash, log_index, block_number, block_hash, block_timestamp, confirmations, payload_sanitized, confirmed, reorged, indexed_at, updated_at)
       VALUES ('ev-anc', 97, 'v1', ?, 'ReserveUpdated', ?, 0, 101, ?, ?, 15, '{}', 1, 0, ?, ?)`,
    )
    .run(VAULT_ADDR, "0x" + "10".repeat(32), "0x" + "aa".repeat(32), now, now, now);

  const logs = [
    {
      address: VAULT_ADDR,
      topics: [TOPICS.VaultActivated],
      data: "0x" + pad32(now) + pad32(now + 1000) + pad32(1),
      transactionHash: "0x" + "01".repeat(32),
      logIndex: "0x0",
      blockNumber: "0x66", // 102
      blockHash: "0x" + "bb".repeat(32),
    },
    {
      address: VAULT_ADDR,
      topics: [TOPICS.CheckedIn],
      data: "0x" + pad32(now + 10) + pad32(now + 2000) + pad32(1),
      transactionHash: "0x" + "02".repeat(32),
      logIndex: "0x1",
      blockNumber: "0x67", // 103
      blockHash: "0x" + "bc".repeat(32),
    },
    {
      address: VAULT_ADDR,
      topics: [TOPICS.SuccessionExecuted, addrTopic(OWNER_2)],
      data: "0x" + pad32(1) + pad32(now + 20),
      transactionHash: "0x" + "03".repeat(32),
      logIndex: "0x2",
      blockNumber: "0x68", // 104
      blockHash: "0x" + "bd".repeat(32),
    },
  ];

  // Unconfirmed log (latest = 104, safeTip = 98) -> 0 notifications
  const rpcUnconf = makeMockRpc((method) => {
    if (method === "eth_blockNumber") return "0x68"; // 104
    throw new Error(`Unexpected ${method}`);
  });
  await indexVaultLogBatch(env.DB, rpcUnconf, { id: "v1", vault_address: VAULT_ADDR, created_block: 100 }, now);
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM notification_attempts").get().c, 0);

  // Confirmed logs (latest = 120, safeTip = 114)
  const rpcConf = makeMockRpc((method) => {
    if (method === "eth_blockNumber") return "0x78"; // 120
    if (method === "eth_getBlockByNumber") return { number: "0x72", hash: "0x" + "90".repeat(32), timestamp: "0x" + now.toString(16) };
    if (method === "eth_getLogs") return logs;
    throw new Error(`Unexpected ${method}`);
  });
  await indexVaultLogBatch(env.DB, rpcConf, { id: "v1", vault_address: VAULT_ADDR, created_block: 100 }, now);

  // Expect: vault_activated (owner), checkin_confirmed (owner), succession_executed (owner + verified bene b1) = 4
  const notifs = sqliteDb.prepare("SELECT template, recipient_hmac, status FROM notification_attempts ORDER BY template, id").all();
  assert.equal(notifs.length, 4);
  assert.equal(notifs.filter((n) => n.template === "vault_activated").length, 1);
  assert.equal(notifs.filter((n) => n.template === "checkin_confirmed").length, 1);
  assert.equal(notifs.filter((n) => n.template === "succession_executed").length, 2);
  assert.equal(notifs.filter((n) => n.recipient_hmac === b2Hmac).length, 0); // unverified skipped
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM background_jobs WHERE job_type = 'notification_email'").get().c, 4);

  // Duplicate event reprocessing creates ZERO duplicates
  sqliteDb.prepare("DELETE FROM sync_cursors WHERE cursor_key = ?").run(`vault:${VAULT_ADDR}`);
  await indexVaultLogBatch(env.DB, rpcConf, { id: "v1", vault_address: VAULT_ADDR, created_block: 100 }, now);
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM notification_attempts").get().c, 4);

  // Reorg rollback cancels queued lifecycle notifications tied to rolled-back blocks > 101
  const rpcReorg = makeMockRpc((method, params) => {
    if (method === "eth_getBlockByNumber") {
      const bn = parseInt(params[0], 16);
      if (bn === 101) return { number: "0x65", hash: "0x" + "aa".repeat(32), timestamp: "0x" + now.toString(16) };
      return { number: params[0], hash: "0x" + "ff".repeat(32), timestamp: "0x" + now.toString(16) };
    }
    throw new Error(`Unexpected ${method}`);
  });
  await rollbackAndFindCommonAncestor(env.DB, rpcReorg, "v1", `vault:${VAULT_ADDR}`, 104, now + 50);
  const cancelled = sqliteDb
    .prepare("SELECT COUNT(*) AS c FROM notification_attempts WHERE status = 'stale_cancelled' AND last_error = 'EVENT_REORGED'")
    .get().c;
  assert.equal(cancelled, 4);

  // Disabled lifecycle preference suppresses new notifications
  sqliteDb.prepare("INSERT INTO notification_preferences (vault_id, reminders_enabled, security_alerts_enabled, lifecycle_emails_enabled, updated_at) VALUES ('v1', 1, 1, 0, ?)").run(now);
  sqliteDb.prepare("DELETE FROM sync_cursors WHERE cursor_key = ?").run(`vault:${VAULT_ADDR}`);
  const rpcNew = makeMockRpc((method) => {
    if (method === "eth_blockNumber") return "0x80";
    if (method === "eth_getBlockByNumber") return { number: "0x7a", hash: "0x" + "91".repeat(32), timestamp: "0x" + now.toString(16) };
    if (method === "eth_getLogs") {
      return [{ ...logs[1], transactionHash: "0x" + "99".repeat(32), blockNumber: "0x70" }];
    }
    throw new Error(`Unexpected ${method}`);
  });
  await indexVaultLogBatch(env.DB, rpcNew, { id: "v1", vault_address: VAULT_ADDR, created_block: 100 }, now + 60);
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM notification_attempts").get().c, 4);
});

test("PUT beneficiary duplicate-email check blocks same-vault duplicates across HMAC key versions, excludes self, and isolates other vaults", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = Math.floor(Date.now() / 1000);

  const sessToken = "ab".repeat(32);
  const csrfToken = "cd".repeat(32);
  const sessHash = await sha256Hex(sessToken);
  const csrfHash = await sha256Hex(csrfToken);

  sqliteDb.prepare("INSERT INTO users (id, wallet_address, created_at, updated_at) VALUES ('u1', ?, ?, ?)").run(OWNER_1, now, now);
  sqliteDb.prepare("INSERT INTO users (id, wallet_address, created_at, updated_at) VALUES ('u2', ?, ?, ?)").run(OWNER_2, now, now);
  sqliteDb
    .prepare(
      `INSERT INTO auth_sessions (id, user_id, token_hash, csrf_token_hash, expires_at, created_at)
       VALUES ('s1', 'u1', ?, ?, ?, ?)`,
    )
    .run(sessHash, csrfHash, now + 3600, now);

  sqliteDb
    .prepare(
      `INSERT INTO vaults (id, chain_id, owner_user_id, vault_address, factory_address, token_address, status, reserve_bps, interval_seconds, grace_seconds, onchain_nonce, created_block, last_synced_block, created_at, updated_at)
       VALUES ('v1', 97, 'u1', ?, ?, ?, 'created', 7000, 1209600, 604800, '0', 100, 100, ?, ?)`,
    )
    .run(VAULT_ADDR, FACTORY_ADDR, CUSDC_ADDR, now, now);
  sqliteDb
    .prepare(
      `INSERT INTO vaults (id, chain_id, owner_user_id, vault_address, factory_address, token_address, status, reserve_bps, interval_seconds, grace_seconds, onchain_nonce, created_block, last_synced_block, created_at, updated_at)
       VALUES ('v2', 97, 'u2', ?, ?, ?, 'created', 7000, 1209600, 604800, '0', 100, 100, ?, ?)`,
    )
    .run(VAULT_2_ADDR, FACTORY_ADDR, CUSDC_ADDR, now, now);

  // Bene 1 in v1 uses OLD HMAC KEY VERSION 1 (simulating in-progress rotation!)
  const b1Enc = await aesGcmEncrypt(env.EMAIL_ENCRYPTION_KEY_V1, "taken@example.com", emailAad("beneficiaries", "b1", 1));
  const b1OldHmac = await computeEmailHmac(env, "taken@example.com", 1);
  sqliteDb
    .prepare(
      `INSERT INTO beneficiaries (id, vault_id, wallet_address, position, email_ciphertext, email_iv, email_tag, email_hmac, email_key_version, hmac_key_version, lifecycle_status, is_active, confirmed_onchain, created_at, updated_at)
       VALUES ('b1', 'v1', ?, 0, ?, ?, ?, ?, 1, 1, 'email_pending', 1, 0, ?, ?)`,
    )
    .run(BENE_1_WALLET, b1Enc.ciphertext, b1Enc.iv, b1Enc.tag, b1OldHmac, now, now);

  // Bene 2 in v1 uses HMAC key version 2
  const b2Enc = await aesGcmEncrypt(env.EMAIL_ENCRYPTION_KEY_V1, "other@example.com", emailAad("beneficiaries", "b2", 1));
  const b2Hmac = await computeEmailHmac(env, "other@example.com", 2);
  sqliteDb
    .prepare(
      `INSERT INTO beneficiaries (id, vault_id, wallet_address, position, email_ciphertext, email_iv, email_tag, email_hmac, email_key_version, hmac_key_version, lifecycle_status, is_active, confirmed_onchain, created_at, updated_at)
       VALUES ('b2', 'v1', ?, 1, ?, ?, ?, ?, 1, 2, 'email_pending', 1, 0, ?, ?)`,
    )
    .run(BENE_2_WALLET, b2Enc.ciphertext, b2Enc.iv, b2Enc.tag, b2Hmac, now, now);

  // Bene 3 in ANOTHER vault v2 uses "othervault@example.com" (must NOT block v1!)
  const b3Enc = await aesGcmEncrypt(env.EMAIL_ENCRYPTION_KEY_V1, "othervault@example.com", emailAad("beneficiaries", "b3", 1));
  const b3Hmac = await computeEmailHmac(env, "othervault@example.com", 2);
  sqliteDb
    .prepare(
      `INSERT INTO beneficiaries (id, vault_id, wallet_address, position, email_ciphertext, email_iv, email_tag, email_hmac, email_key_version, hmac_key_version, lifecycle_status, is_active, confirmed_onchain, created_at, updated_at)
       VALUES ('b3', 'v2', ?, 0, ?, ?, ?, ?, 1, 2, 'email_pending', 1, 0, ?, ?)`,
    )
    .run(BENE_3_WALLET, b3Enc.ciphertext, b3Enc.iv, b3Enc.tag, b3Hmac, now, now);

  const putBene = async (id, email) => {
    const prevFetch = globalThis.fetch;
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
      return prevFetch(url, fInit);
    };
    try {
      return await app.request(
        `${ORIGIN}/api/v1/vaults/mine/beneficiaries/${id}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: ORIGIN,
            Cookie: `__Host-ek_session=${sessToken}`,
            "X-CSRF-Token": csrfToken,
          },
          body: JSON.stringify({ email }),
        },
        env,
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  };

  // 1. Updating b2 to b1's email (even though b1 uses HMAC v1 and current is v2!) -> 409
  assert.equal((await putBene("b2", "  TAKEN@Example.com ")).status, 409);

  // 2. Updating b1 with its OWN email -> 200 (self excluded)
  assert.equal((await putBene("b1", "taken@example.com")).status, 200);

  // 3. Updating b2 to an email used in another vault v2 -> 200 (vaults isolated, zero cross-wallet leak)
  assert.equal((await putBene("b2", "othervault@example.com")).status, 200);

  // 4. Updating b2 to a fresh unused email -> 200
  assert.equal((await putBene("b2", "fresh@example.com")).status, 200);
});
