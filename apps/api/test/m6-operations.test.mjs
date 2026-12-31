import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import esbuild from "esbuild";
import { runLocalBackupAndRestoreVerify } from "../../../scripts/ops/backup-verify-local-d1.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(apiRoot, "..", "..");
const migrationSql = fs.readFileSync(path.join(apiRoot, "drizzle", "0000_initial_schema.sql"), "utf8");

const outDir = path.join(apiRoot, "test", ".tmp-m6-bundle");
fs.mkdirSync(outDir, { recursive: true });
await esbuild.build({
  entryPoints: [
    path.join(apiRoot, "src", "jobs", "reminders.ts"),
    path.join(apiRoot, "src", "jobs", "dispatcher.ts"),
    path.join(apiRoot, "src", "jobs", "retention.ts"),
    path.join(apiRoot, "src", "jobs", "ledger.ts"),
    path.join(apiRoot, "src", "ops", "quotas.ts"),
    path.join(apiRoot, "src", "ops", "logger.ts"),
    path.join(apiRoot, "src", "indexer", "sync.ts"),
    path.join(apiRoot, "src", "indexer", "events.ts"),
    path.join(apiRoot, "src", "indexer", "rpc.ts"),
    path.join(apiRoot, "src", "relayer", "executor.ts"),
    path.join(apiRoot, "src", "relayer", "checkin.ts"),
    path.join(apiRoot, "src", "crypto", "envelope.ts"),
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

const { scanDeadlinesForReminders, queueLifecycleNotification } = await import(
  new URL(`file:///${path.join(outDir, "jobs", "reminders.js").replace(/\\/g, "/")}`)
);
const { dispatchBackgroundJob } = await import(new URL(`file:///${path.join(outDir, "jobs", "dispatcher.js").replace(/\\/g, "/")}`));
const { runSafeRetentionCleanup } = await import(new URL(`file:///${path.join(outDir, "jobs", "retention.js").replace(/\\/g, "/")}`));
const { claimJobForConsumer } = await import(new URL(`file:///${path.join(outDir, "jobs", "ledger.js").replace(/\\/g, "/")}`));
const { consumeDailyQuota, resolveVerifyBaseUrl } = await import(new URL(`file:///${path.join(outDir, "ops", "quotas.js").replace(/\\/g, "/")}`));
const { logEvent } = await import(new URL(`file:///${path.join(outDir, "ops", "logger.js").replace(/\\/g, "/")}`));
const { indexVaultLogBatch, rollbackAndFindCommonAncestor } = await import(
  new URL(`file:///${path.join(outDir, "indexer", "sync.js").replace(/\\/g, "/")}`)
);
const { TOPICS } = await import(new URL(`file:///${path.join(outDir, "indexer", "events.js").replace(/\\/g, "/")}`));
const { BscTestnetRpcClient } = await import(new URL(`file:///${path.join(outDir, "indexer", "rpc.js").replace(/\\/g, "/")}`));
const {
  acquireVaultRelayLock,
  executeCheckInRelayJob,
  LEGACY_DEPLOYED_FACTORY_ADDRESS,
  reconcileRelayerTransaction,
  releaseVaultRelayLock,
} = await import(new URL(`file:///${path.join(outDir, "relayer", "executor.js").replace(/\\/g, "/")}`));
const { computeCheckInTypedDataDigest, relayerTxAad } = await import(
  new URL(`file:///${path.join(outDir, "relayer", "checkin.js").replace(/\\/g, "/")}`)
);
const { aesGcmEncrypt, emailAad } = await import(new URL(`file:///${path.join(outDir, "crypto", "envelope.js").replace(/\\/g, "/")}`));
const { default: worker } = await import(new URL(`file:///${path.join(outDir, "index.js").replace(/\\/g, "/")}`));

const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const pad32 = (v) => BigInt(v).toString(16).padStart(64, "0");
const addrTopic = (addr) => "0x" + addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");

const OWNER_PRIV = Uint8Array.from(Buffer.from("11".repeat(32), "hex"));
const OWNER_ADDR = "0x" + toHex(keccak_256(secp256k1.getPublicKey(OWNER_PRIV, false).slice(1)).slice(12));
const RELAYER_PRIV_HEX = "22".repeat(32);
const RELAYER_ADDR =
  "0x" + toHex(keccak_256(secp256k1.getPublicKey(Buffer.from(RELAYER_PRIV_HEX, "hex"), false).slice(1)).slice(12));
const VAULT_ADDR = "0x" + "aa".repeat(20);
const CUSDC_ADDR = "0xbd875fbc6048461f703691793049da082cef9e78";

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
    APP_ORIGIN: "https://everkeep.example",
    FACTORY_ADDRESS: LEGACY_DEPLOYED_FACTORY_ADDRESS,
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
    CURRENT_HMAC_KEY_VERSION: "1",
    CURRENT_CHECKIN_ENC_KEY_VERSION: "1",
    CURRENT_RELAYER_TX_ENC_KEY_VERSION: "1",
    EMAIL_ENCRYPTION_KEY_V1: "a1".repeat(32),
    VERIF_TOKEN_ENC_KEY_V1: "b1".repeat(32),
    EMAIL_HMAC_KEY_V1: "e1".repeat(32),
    CHECKIN_ENC_KEY_V1: "c1".repeat(32),
    RELAYER_TX_ENC_KEY_V1: "d1".repeat(32),
    RELAYER_PRIVATE_KEY: RELAYER_PRIV_HEX,
    RELAYER_ADDRESS: RELAYER_ADDR,
    RESEND_API_KEY: "re_test_key",
    RESEND_FROM_EMAIL: "Everkeep <no-reply@everkeep.example>",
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

test("reminders create background_jobs, skip paused/executed/overdue vaults, deliver via Resend, and deduplicate", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = 1_766_000_000;
  const emailEnc = await aesGcmEncrypt(env.EMAIL_ENCRYPTION_KEY_V1, "owner@example.com", emailAad("users", "u1", 1));
  sqliteDb
    .prepare(
      `INSERT INTO users (
        id, wallet_address, email_ciphertext, email_iv, email_tag, email_hmac,
        email_key_version, hmac_key_version, email_verified_at, created_at, updated_at
      ) VALUES ('u1', ?, ?, ?, ?, 'hmac-1', 1, 1, ?, ?, ?)`,
    )
    .run(OWNER_ADDR, emailEnc.ciphertext, emailEnc.iv, emailEnc.tag, now, now, now);

  // Eligible active vault
  sqliteDb
    .prepare(
      `INSERT INTO vaults (
        id, chain_id, owner_user_id, vault_address, factory_address, token_address,
        status, reserve_bps, interval_seconds, grace_seconds, deadline_at, onchain_nonce,
        succession_paused, created_block, last_synced_block, created_at, updated_at
      ) VALUES ('v1', 97, 'u1', ?, ?, ?, 'active', 7000, 1209600, 604800, ?, '0', 0, 100, 100, ?, ?)`,
    )
    .run(VAULT_ADDR, LEGACY_DEPLOYED_FACTORY_ADDRESS, CUSDC_ADDR, now + 86_400, now, now);

  const scan1 = await scanDeadlinesForReminders(env.DB, now);
  assert.equal(scan1.remindersQueued, 1);
  assert.equal(scan1.jobIds.length, 1);

  // Duplicate scan creates zero duplicates
  const scan2 = await scanDeadlinesForReminders(env.DB, now);
  assert.equal(scan2.remindersQueued, 0);
  assert.equal(scan2.jobIds.length, 0);

  // Paused vault is skipped
  sqliteDb.prepare("UPDATE vaults SET succession_paused = 1, deadline_at = ? WHERE id = 'v1'").run(now + 43_200);
  const scanPaused = await scanDeadlinesForReminders(env.DB, now);
  assert.equal(scanPaused.remindersQueued, 0);

  // Restore active & deliver reminder job via dispatcher + Resend mock
  sqliteDb.prepare("UPDATE vaults SET succession_paused = 0, deadline_at = ? WHERE id = 'v1'").run(now + 86_400);
  let sentCount = 0;
  const fetcher = async () => {
    sentCount += 1;
    return new Response(JSON.stringify({ id: "re_reminder_1" }), { status: 200 });
  };
  const claimed = await claimJobForConsumer(env.DB, scan1.jobIds[0], now);
  const res = await dispatchBackgroundJob(env.DB, env, claimed.job, now, { fetcher });
  assert.equal(res.jobType, "notification_email");
  assert.equal(res.result.status, "sent");
  assert.equal(sentCount, 1);

  // Redelivering notification_email does NOT send a duplicate email
  const dupRes = await dispatchBackgroundJob(env.DB, env, claimed.job, now, { fetcher });
  assert.equal(dupRes.result.status, "sent");
  assert.equal(sentCount, 1);

  // Lifecycle notification helper queues idempotently
  const lc1 = await queueLifecycleNotification(env.DB, {
    vaultId: "v1",
    recipientScope: "owner",
    recipientId: "u1",
    recipientHmac: "hmac-1",
    hmacKeyVersion: 1,
    template: "checkin_confirmed",
    eventRef: "tx-1",
    nowSec: now,
  });
  const lc2 = await queueLifecycleNotification(env.DB, {
    vaultId: "v1",
    recipientScope: "owner",
    recipientId: "u1",
    recipientHmac: "hmac-1",
    hmacKeyVersion: 1,
    template: "checkin_confirmed",
    eventRef: "tx-1",
    nowSec: now,
  });
  assert.equal(lc1.queued, true);
  assert.equal(lc2.queued, false);
});

test("resolveVerifyBaseUrl rejects missing or insecure origins and accepts HTTPS / local HTTP", () => {
  assert.throws(() => resolveVerifyBaseUrl({ ENVIRONMENT: "production" }), /not configured/);
  assert.throws(() => resolveVerifyBaseUrl({ ENVIRONMENT: "production", APP_ORIGIN: "http://everkeep.example" }), /HTTPS/);
  assert.equal(
    resolveVerifyBaseUrl({ ENVIRONMENT: "production", APP_ORIGIN: "https://everkeep.example" }),
    "https://everkeep.example/verify-email",
  );
  assert.equal(
    resolveVerifyBaseUrl({ ENVIRONMENT: "local", APP_ORIGIN: "http://127.0.0.1:8788" }),
    "http://127.0.0.1:8788/verify-email",
  );
});

test("consumeDailyQuota enforces atomic D1 soft caps and fails closed on DB error", async () => {
  const { env } = makeEnv({ RESEND_EMAILS_SOFT_CAP_DAILY: "2" });
  const now = 1_766_000_000;
  assert.equal((await consumeDailyQuota(env.DB, env, "resend_emails", now, 1)).allowed, true);
  assert.equal((await consumeDailyQuota(env.DB, env, "resend_emails", now, 1)).allowed, true);
  const blocked = await consumeDailyQuota(env.DB, env, "resend_emails", now, 1);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, "QUOTA_EXCEEDED");

  const brokenDb = { prepare() { throw new Error("D1 down"); } };
  const degraded = await consumeDailyQuota(brokenDb, env, "resend_emails", now, 1);
  assert.equal(degraded.allowed, false);
  assert.equal(degraded.reason, "QUOTA_DEGRADED");
});

test("deep-reorg rollback atomically restores vaults.status from executed to active when SuccessionExecuted is rolled back", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = 1_766_000_000;
  sqliteDb.prepare("INSERT INTO users (id, wallet_address, created_at, updated_at) VALUES ('u1', ?, ?, ?)").run(
    OWNER_ADDR,
    now,
    now,
  );
  sqliteDb
    .prepare(
      `INSERT INTO vaults (
        id, chain_id, owner_user_id, vault_address, factory_address, token_address,
        status, reserve_bps, interval_seconds, grace_seconds, onchain_nonce,
        created_block, last_synced_block, created_at, updated_at
      ) VALUES ('v1', 97, 'u1', ?, ?, ?, 'active', 7000, 1209600, 604800, '0', 100, 100, ?, ?)`,
    )
    .run(VAULT_ADDR, LEGACY_DEPLOYED_FACTORY_ADDRESS, CUSDC_ADDR, now, now);

  // Ancestor event at block 101
  sqliteDb
    .prepare(
      `INSERT INTO blockchain_events (
        id, chain_id, vault_id, contract_address, event_name, tx_hash, log_index,
        block_number, block_hash, block_timestamp, confirmations, payload_sanitized,
        confirmed, reorged, indexed_at, updated_at
      ) VALUES ('ev-anc', 97, 'v1', ?, 'CheckedIn', ?, 0, 101, ?, ?, 10, '{}', 1, 0, ?, ?)`,
    )
    .run(VAULT_ADDR, "0x" + "11".repeat(32), "0x" + "aa".repeat(32), now, now, now);

  // Index SuccessionExecuted at block 105 -> sets vault to 'executed'
  const rpcExec = makeMockRpc((method) => {
    if (method === "eth_blockNumber") return "0x78"; // 120
    if (method === "eth_getBlockByNumber") return { number: "0x72", hash: "0x" + "bb".repeat(32), timestamp: "0x" + now.toString(16) };
    if (method === "eth_getLogs") {
      return [
        {
          address: VAULT_ADDR,
          topics: [TOPICS.SuccessionExecuted, addrTopic(RELAYER_ADDR)],
          data: "0x" + pad32(2) + pad32(now),
          transactionHash: "0x" + "22".repeat(32),
          logIndex: "0x0",
          blockNumber: "0x69", // 105
          blockHash: "0x" + "cc".repeat(32),
        },
      ];
    }
    throw new Error(`Unexpected RPC ${method}`);
  });
  await indexVaultLogBatch(env.DB, rpcExec, { id: "v1", vault_address: VAULT_ADDR, created_block: 100 }, now);
  assert.equal(sqliteDb.prepare("SELECT status FROM vaults WHERE id = 'v1'").get().status, "executed");

  // Reorg rollback: block 105 hash changed, block 101 matches canonical
  const rpcReorg = makeMockRpc((method, params) => {
    if (method === "eth_getBlockByNumber") {
      const bn = parseInt(params[0], 16);
      if (bn === 101) return { number: "0x65", hash: "0x" + "aa".repeat(32), timestamp: "0x" + now.toString(16) };
      return { number: params[0], hash: "0x" + "ff".repeat(32), timestamp: "0x" + now.toString(16) };
    }
    throw new Error(`Unexpected RPC ${method}`);
  });
  const rec = await rollbackAndFindCommonAncestor(env.DB, rpcReorg, "v1", `vault:${VAULT_ADDR}`, 105, now + 10);
  assert.equal(rec.halted, false);
  assert.equal(rec.ancestorBlock, 101);
  assert.equal(sqliteDb.prepare("SELECT status FROM vaults WHERE id = 'v1'").get().status, "active");
  assert.equal(sqliteDb.prepare("SELECT reorged FROM blockchain_events WHERE event_name = 'SuccessionExecuted'").get().reorged, 1);
  assert.equal(sqliteDb.prepare("SELECT reorged FROM blockchain_events WHERE id = 'ev-anc'").get().reorged, 0);
});

test("relayer fails closed on missing or mismatched RELAYER_ADDRESS and locks signed recovery", async () => {
  const { sqliteDb, env } = makeEnv({ RELAYER_ADDRESS: undefined });
  const now = 1_766_000_000;
  sqliteDb.prepare("INSERT INTO users (id, wallet_address, created_at, updated_at) VALUES ('u1', ?, ?, ?)").run(
    OWNER_ADDR,
    now,
    now,
  );
  sqliteDb
    .prepare(
      `INSERT INTO vaults (
        id, chain_id, owner_user_id, vault_address, factory_address, token_address,
        status, reserve_bps, interval_seconds, grace_seconds, onchain_nonce,
        created_block, last_synced_block, created_at, updated_at
      ) VALUES ('v1', 97, 'u1', ?, ?, ?, 'active', 7000, 1209600, 604800, '0', 100, 100, ?, ?)`,
    )
    .run(VAULT_ADDR, LEGACY_DEPLOYED_FACTORY_ADDRESS, CUSDC_ADDR, now, now);

  const expiry = now + 300;
  const digest = computeCheckInTypedDataDigest({ owner: OWNER_ADDR, vault: VAULT_ADDR, nonce: "0", expiry: BigInt(expiry), chainId: 97 });
  const sigObj = secp256k1.sign(digest, OWNER_PRIV, { lowS: true });
  const sig = "0x" + sigObj.r.toString(16).padStart(64, "0") + sigObj.s.toString(16).padStart(64, "0") + (sigObj.recovery + 27).toString(16).padStart(2, "0");
  const encSig = await aesGcmEncrypt(env.CHECKIN_ENC_KEY_V1, sig, new TextEncoder().encode(`signed_checkin:sr1:v1:0:1`));

  sqliteDb
    .prepare(
      `INSERT INTO background_jobs (
        id, job_type, dedupe_key, payload_json, status, attempts, max_attempts,
        next_dispatch_at, next_run_at, created_at, updated_at
      ) VALUES ('j1', 'checkin_relay', 'ci:1', ?, 'processing', 1, 5, ?, ?, ?, ?)`,
    )
    .run(JSON.stringify({ checkInRecordId: "ci1", vaultId: "v1" }), now, now, now, now);
  sqliteDb
    .prepare(
      `INSERT INTO check_in_records (
        id, vault_id, job_id, mode, vault_eip712_nonce, signature_expiry, status, created_at, updated_at
      ) VALUES ('ci1', 'v1', 'j1', 'relayed', '0', ?, 'pending', ?, ?)`,
    )
    .run(expiry, now, now);
  sqliteDb
    .prepare(
      `INSERT INTO signed_checkin_requests (
        id, vault_id, check_in_record_id, vault_eip712_nonce, signature_expiry,
        sig_ciphertext, sig_iv, sig_tag, encryption_key_version, status, created_at, updated_at
      ) VALUES ('sr1', 'v1', 'ci1', '0', ?, ?, ?, ?, 1, 'active', ?, ?)`,
    )
    .run(expiry, encSig.ciphertext, encSig.iv, encSig.tag, now, now);

  const rpc = makeMockRpc((method) => {
    if (method === "eth_chainId") return "0x61";
    throw new Error(`Unexpected ${method}`);
  });
  const job = {
    id: "j1",
    job_type: "checkin_relay",
    dedupe_key: "ci:1",
    payload_json: JSON.stringify({ checkInRecordId: "ci1", vaultId: "v1" }),
    status: "processing",
    attempts: 1,
    max_attempts: 5,
    dispatch_attempts: 1,
    worker_attempt_id: "att",
    dlq_status: "none",
  };

  // Missing RELAYER_ADDRESS fails closed
  await assert.rejects(() => executeCheckInRelayJob(env.DB, env, job, now, { rpc }), /RELAYER_ADDRESS/);

  // Mismatched RELAYER_ADDRESS fails closed
  env.RELAYER_ADDRESS = "0x" + "99".repeat(20);
  await assert.rejects(() => executeCheckInRelayJob(env.DB, env, job, now, { rpc }), /does not match/);

  // Signed crash-recovery acquires vault_relay_locks and blocks concurrent worker
  sqliteDb
    .prepare(`INSERT INTO relayer_nonce_locks (relayer_address, chain_id, next_nonce, updated_at) VALUES (?, 97, 0, ?)`)
    .run(RELAYER_ADDR, now);
  const rawEnc = await aesGcmEncrypt(env.RELAYER_TX_ENC_KEY_V1, "0xf86c", relayerTxAad("rt1", RELAYER_ADDR, 0, 1));
  sqliteDb
    .prepare(
      `INSERT INTO relayer_transactions (
        id, chain_id, relayer_address, check_in_record_id, job_id, eoa_nonce, tx_hash,
        raw_tx_ciphertext, raw_tx_iv, raw_tx_tag, encryption_key_version, gas_price_wei,
        status, created_at, updated_at
      ) VALUES ('rt1', 97, ?, 'ci1', 'j1', 0, ?, ?, ?, ?, 1, '1000000000', 'signed', ?, ?)`,
    )
    .run(RELAYER_ADDR, "0x" + "33".repeat(32), rawEnc.ciphertext, rawEnc.iv, rawEnc.tag, now, now);

  sqliteDb
    .prepare(
      `INSERT INTO background_jobs (
        id, job_type, dedupe_key, payload_json, status, attempts, max_attempts,
        next_dispatch_at, next_run_at, created_at, updated_at
      ) VALUES ('j-other', 'checkin_relay', 'ci:other', '{}', 'processing', 1, 5, ?, ?, ?, ?)`,
    )
    .run(now, now, now, now);
  assert.equal(await acquireVaultRelayLock(env.DB, "v1", "j-other", now), true);
  await assert.rejects(() => executeCheckInRelayJob(env.DB, env, job, now, { rpc }), /vault lock/);
  await releaseVaultRelayLock(env.DB, "v1", "j-other", now);
});

test("stale queue worker does not ack when completeJob returns false", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = Math.floor(Date.now() / 1000);
  sqliteDb
    .prepare(
      `INSERT INTO background_jobs (
        id, job_type, dedupe_key, payload_json, status, attempts, max_attempts,
        next_dispatch_at, next_run_at, created_at, updated_at
      ) VALUES ('job-stale', 'factory_scan', 'fs:1', '{}', 'dispatched', 0, 5, ?, ?, ?, ?)`,
    )
    .run(now, now, now, now);

  let acked = 0;
  let retried = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    // Simulate lease hijack by another worker mid-flight before completeJob() runs
    sqliteDb.prepare("UPDATE background_jobs SET worker_attempt_id = 'other-worker' WHERE id = 'job-stale'").run();
    const req = JSON.parse(init.body);
    if (req.method === "eth_chainId") return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: "0x61" }));
    if (req.method === "eth_blockNumber") return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: "0x64" }));
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: [] }));
  };
  try {
    await worker.queue(
      {
        messages: [
          {
            id: "m1",
            body: { jobId: "job-stale" },
            ack: () => (acked += 1),
            retry: () => (retried += 1),
          },
        ],
      },
      env,
      {},
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  assert.equal(acked, 0); // stale worker MUST NOT ack
  assert.equal(retried, 0);
});

test("retention cleanup deletes only eligible terminal rows and preserves DLQ-pending and active records", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = 1_766_000_000;
  const old = now - 40 * 86_400;

  sqliteDb
    .prepare(
      `INSERT INTO background_jobs (id, job_type, dedupe_key, payload_json, status, dlq_status, attempts, max_attempts, next_dispatch_at, next_run_at, created_at, updated_at)
       VALUES
         ('j-done-old', 'factory_scan', 'd1', '{}', 'completed', 'none', 1, 5, ?, ?, ?, ?),
         ('j-dead-deliv', 'factory_scan', 'd2', '{}', 'dead', 'delivered', 5, 5, ?, ?, ?, ?),
         ('j-dead-pend', 'factory_scan', 'd3', '{}', 'dead', 'pending', 5, 5, ?, ?, ?, ?),
         ('j-active', 'factory_scan', 'd4', '{}', 'pending', 'none', 0, 5, ?, ?, ?, ?)`,
    )
    .run(old, old, old, old, old, old, old, old, old, old, old, old, old, old, old, old);

  const res = await runSafeRetentionCleanup(env.DB, now);
  assert.equal(res.completedJobsDeleted, 1);
  assert.equal(res.deadJobsDeleted, 1);
  const remaining = sqliteDb.prepare("SELECT id FROM background_jobs ORDER BY id").all().map((r) => r.id);
  assert.deepEqual(remaining, ["j-active", "j-dead-pend"]);
});

test("structured logger redacts sensitive fields", () => {
  const lines = [];
  const orig = console.log;
  console.log = (s) => lines.push(s);
  try {
    logEvent("info", "test_event", {
      jobId: "j1",
      email: "secret@example.com",
      privateKey: "0xdeadbeef",
      signature: "0xsig",
      handle: "0xhandle",
    });
  } finally {
    console.log = orig;
  }
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.jobId, "j1");
  assert.equal(parsed.email, "[REDACTED]");
  assert.equal(parsed.privateKey, "[REDACTED]");
  assert.equal(parsed.signature, "[REDACTED]");
  assert.equal(parsed.handle, "[REDACTED]");
});

test("local D1 backup, SHA-256 verification, and isolated restore preserve original database", () => {
  const tmpRoot = path.join(apiRoot, "test", ".tmp-m6-backup");
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  fs.mkdirSync(tmpRoot, { recursive: true });
  const srcPath = path.join(tmpRoot, "source.sqlite");
  const backupDir = path.join(tmpRoot, "backups");

  const db = new DatabaseSync(srcPath);
  db.exec(migrationSql);
  db.prepare("INSERT INTO users (id, wallet_address, created_at, updated_at) VALUES ('u1', ?, 1, 1)").run(OWNER_ADDR);
  db.close();

  const result = runLocalBackupAndRestoreVerify({ sourceDbPath: srcPath, backupDir, expectedTableCount: 26 });
  assert.equal(result.ok, true);
  assert.equal(result.integrityCheck, "ok");
  assert.equal(result.tableCount, 26);
  assert.equal(result.sampleCounts.users, 1);
  assert.equal(result.exportSha256, result.restoreSha256);
  assert.equal(result.originalUnchanged, true);

  fs.rmSync(tmpRoot, { recursive: true, force: true });
});
