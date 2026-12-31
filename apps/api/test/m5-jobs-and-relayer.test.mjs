import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { Wallet, ethers } from "ethers";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_PATH = path.resolve(__dirname, "..", "drizzle", "0000_initial_schema.sql");
const MIGRATION_SQL = fs.readFileSync(MIGRATION_PATH, "utf8");

const OUT_DIR = path.resolve(__dirname, ".tmp-m5-bundle");
fs.mkdirSync(OUT_DIR, { recursive: true });
const ENTRY = path.join(OUT_DIR, "entry.ts");
fs.writeFileSync(
  ENTRY,
  `
export { app } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "index.ts"))};
export {
  claimDueJobsForDispatch, finalizeJobDispatched, claimJobForConsumer, completeJob,
  failJobAttempt, sweepPendingDlqDeliveries
} from ${JSON.stringify(path.resolve(__dirname, "..", "src", "jobs", "ledger.ts"))};
export { scanDeadlinesForReminders } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "jobs", "reminders.ts"))};
export {
  ACTION_CHECK_IN, verifyCheckInEip712Signature, isValidCheckInExpiryWindow,
  persistSignedRelayerTxAndWipeRequest, finalizeRelayerTransactionAndWipe,
  rotateCheckinEncBatch, rotateRelayerTxEncBatch
} from ${JSON.stringify(path.resolve(__dirname, "..", "src", "relayer", "checkin.ts"))};
export { checkKeyRetirementReady } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "crypto", "rotation.ts"))};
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
  claimDueJobsForDispatch,
  finalizeJobDispatched,
  claimJobForConsumer,
  completeJob,
  failJobAttempt,
  sweepPendingDlqDeliveries,
  scanDeadlinesForReminders,
  ACTION_CHECK_IN,
  verifyCheckInEip712Signature,
  isValidCheckInExpiryWindow,
  persistSignedRelayerTxAndWipeRequest,
  finalizeRelayerTransactionAndWipe,
  rotateCheckinEncBatch,
  rotateRelayerTxEncBatch,
  checkKeyRetirementReady,
} = await import(`file://${BUNDLE_FILE.replaceAll("\\", "/")}`);

const ORIGIN = "https://everkeep.pages.dev";
const K_CI_V1 = "aa".repeat(32);
const K_CI_V2 = "bb".repeat(32);
const K_TX_V1 = "cc".repeat(32);
const K_TX_V2 = "dd".repeat(32);
const RELAYER_ADDR = "0x3333333333333333333333333333333333333333";

function makeD1(sqliteDb) {
  const wrapStmt = (sql, boundArgs = []) => ({
    sql,
    boundArgs,
    bind(...args) { return wrapStmt(sql, args); },
    async first() { return sqliteDb.prepare(sql).get(...boundArgs) ?? null; },
    async all() { return { success: true, results: sqliteDb.prepare(sql).all(...boundArgs) }; },
    async run() {
      const r = sqliteDb.prepare(sql).run(...boundArgs);
      return { success: true, meta: { changes: Number(r.changes ?? 0) } };
    },
  });
  return {
    prepare(sql) { return wrapStmt(sql); },
    async batch(statements) {
      sqliteDb.exec("BEGIN IMMEDIATE;");
      try {
        const res = statements.map((s) => {
          const r = sqliteDb.prepare(s.sql).run(...s.boundArgs);
          return { success: true, meta: { changes: Number(r.changes ?? 0) } };
        });
        sqliteDb.exec("COMMIT;");
        return res;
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
  const queued = [];
  const env = {
    DB: makeD1(sqliteDb),
    JOBS_QUEUE: { async send(m) { queued.push(m); }, async sendBatch(list) { queued.push(...list.map((x) => x.body)); } },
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
    CURRENT_CHECKIN_ENC_KEY_VERSION: "1",
    CURRENT_RELAYER_TX_ENC_KEY_VERSION: "1",
    CHECKIN_ENC_KEY_V1: K_CI_V1,
    CHECKIN_ENC_KEY_V2: K_CI_V2,
    RELAYER_TX_ENC_KEY_V1: K_TX_V1,
    RELAYER_TX_ENC_KEY_V2: K_TX_V2,
  };
  return { sqliteDb, env, queued };
}

async function req(env, urlPath, init = {}) {
  const headers = new Headers(init.headers || {});
  if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", "203.0.113.5");
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return app.fetch(new Request(`${ORIGIN}${urlPath}`, { ...init, headers }), env);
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

async function signCheckIn(wallet, vaultAddr, nonce, expiry, chainId = 97) {
  return wallet.signTypedData(
    { name: "EverkeepFamilyVault", version: "1", chainId, verifyingContract: vaultAddr },
    {
      CheckIn: [
        { name: "owner", type: "address" },
        { name: "vault", type: "address" },
        { name: "nonce", type: "uint256" },
        { name: "expiry", type: "uint256" },
        { name: "action", type: "bytes32" },
      ],
    },
    { owner: wallet.address, vault: vaultAddr, nonce: BigInt(nonce), expiry: BigInt(expiry), action: ACTION_CHECK_IN },
  );
}

test("durable job ledger: race-free dispatching claim, duplicate delivery, lease expiry, retry, and DLQ recovery", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = 1_766_000_000;

  sqliteDb.prepare(
    `INSERT INTO background_jobs (id, job_type, dedupe_key, payload_json, status, attempts, max_attempts, next_dispatch_at, next_run_at, created_at, updated_at)
     VALUES ('j1', 'checkin_relay', 'dk1', '{}', 'pending', 0, 2, ?, ?, ?, ?)`,
  ).run(now, now, now, now);

  // Dispatcher claims job into 'dispatching'
  const disp = await claimDueJobsForDispatch(env.DB, now, 10);
  assert.deepEqual(disp.jobIds, ["j1"]);

  // Early Queue delivery arrives BEFORE finalize -> consumer claims 'dispatching' cleanly!
  const c1 = await claimJobForConsumer(env.DB, "j1", now);
  assert.ok(c1 !== null);
  assert.equal(c1.job.status, "processing");

  // Dispatcher finalize now affects 0 rows (never overwrites 'processing')
  assert.equal(await finalizeJobDispatched(env.DB, "j1", disp.claimId, 1, now), false);

  // Duplicate Queue delivery returns null (safe no-op ack)
  assert.equal(await claimJobForConsumer(env.DB, "j1", now), null);

  // Attempt 1 transient failure -> 'retry'
  const dlqSent = [];
  const f1 = await failJobAttempt(env.DB, { async send(m) { dlqSent.push(m); } }, c1.job, c1.attemptId, "RPC_TIMEOUT", now);
  assert.equal(f1.terminal, false);
  assert.equal(f1.ack, true);
  assert.equal(dlqSent.length, 0);

  // Attempt 2 (after backoff) fails & DLQ.send throws -> remains dlq_status='pending', ack=false
  const c2 = await claimJobForConsumer(env.DB, "j1", now + 120);
  assert.ok(c2 !== null);
  const f2 = await failJobAttempt(
    env.DB,
    { async send() { throw new Error("dlq down"); } },
    c2.job,
    c2.attemptId,
    "FATAL",
    now + 120,
  );
  assert.equal(f2.terminal, true);
  assert.equal(f2.dlqDelivered, false);
  assert.equal(f2.ack, false);
  assert.equal(sqliteDb.prepare("SELECT status, dlq_status FROM background_jobs WHERE id = 'j1'").get().dlq_status, "pending");

  // Cron recovery sweep delivers DLQ message cleanly
  const sweep = await sweepPendingDlqDeliveries(env.DB, { async send(m) { dlqSent.push(m); } }, now + 300);
  assert.equal(sweep.delivered, 1);
  assert.deepEqual(dlqSent, [{ jobId: "j1" }]);
  assert.equal(sqliteDb.prepare("SELECT dlq_status FROM background_jobs WHERE id = 'j1'").get().dlq_status, "delivered");

  // Abandoned job recovery after lease expiry
  sqliteDb.prepare(
    `INSERT INTO background_jobs (id, job_type, dedupe_key, payload_json, status, attempts, max_attempts, next_dispatch_at, next_run_at, locked_at, lease_expires_at, worker_attempt_id, created_at, updated_at)
     VALUES ('j2', 'email_dispatch', 'dk2', '{}', 'processing', 1, 5, ?, ?, ?, ?, 'old-attempt', ?, ?)`,
  ).run(now, now, now, now + 60, now, now);
  const recovered = await claimJobForConsumer(env.DB, "j2", now + 61);
  assert.ok(recovered !== null);
  assert.equal(await completeJob(env.DB, "j2", recovered.attemptId, now + 62), true);
});

test("EIP-712 check-in relay API, replay rejection, crash-safe ciphertext wipe, relayer history, and checkin_enc / relayer_tx_enc rotation", async () => {
  const { sqliteDb, env, queued } = makeEnv();
  const owner = Wallet.createRandom();
  const attacker = Wallet.createRandom();
  const vaultAddr = "0x1111111111111111111111111111111111111111";
  const auth = await login(env, owner);
  const now = Math.floor(Date.now() / 1000);

  sqliteDb.prepare(
    `INSERT INTO vaults (
      id, chain_id, owner_user_id, vault_address, factory_address, token_address,
      status, reserve_bps, interval_seconds, grace_seconds, onchain_nonce, created_block, last_synced_block, created_at, updated_at
    ) VALUES ('v1', 97, ?, ?, ?, ?, 'active', 7000, 1209600, 604800, '0', 100, 100, ?, ?)`,
  ).run(auth.userId, vaultAddr, env.FACTORY_ADDRESS, env.CUSDC_MOCK_ADDRESS, now, now);

  sqliteDb.prepare("INSERT INTO relayer_nonce_locks (relayer_address, chain_id, next_nonce, updated_at) VALUES (?, 97, 0, ?)").run(RELAYER_ADDR, now);

  // Expiry window helpers
  assert.equal(isValidCheckInExpiryWindow(now, now), false);
  assert.equal(isValidCheckInExpiryWindow(now + 901, now), false);
  assert.equal(isValidCheckInExpiryWindow(now + 900, now), true);

  // Wrong chain signature rejected
  const expiry = now + 600;
  const wrongChainSig = await signCheckIn(owner, vaultAddr, 0, expiry, 56);
  assert.equal(verifyCheckInEip712Signature({ owner: owner.address, vault: vaultAddr, nonce: 0, expiry, signature: wrongChainSig, chainId: 97 }), false);

  // Wrong signer rejected via API
  const attSig = await signCheckIn(attacker, vaultAddr, 0, expiry, 97);
  assert.equal(
    (await req(env, "/api/v1/vaults/mine/check-in/relay", {
      method: "POST",
      headers: { cookie: auth.cookie, origin: ORIGIN, "x-csrf-token": auth.csrfToken },
      body: JSON.stringify({ nonce: 0, expiry, signature: attSig }),
    })).status,
    401,
  );

  // Valid EIP-712 check-in accepted (202), strict { jobId } queued
  const goodSig = await signCheckIn(owner, vaultAddr, 0, expiry, 97);
  const relayRes = await req(env, "/api/v1/vaults/mine/check-in/relay", {
    method: "POST",
    headers: { cookie: auth.cookie, origin: ORIGIN, "x-csrf-token": auth.csrfToken },
    body: JSON.stringify({ nonce: 0, expiry, signature: goodSig }),
  });
  assert.equal(relayRes.status, 202);
  const relayBody = await relayRes.json();
  assert.equal(queued.length, 1);
  assert.deepEqual(Object.keys(queued[0]), ["jobId"]);

  // Duplicate replay for same nonce rejected (409)
  assert.equal(
    (await req(env, "/api/v1/vaults/mine/check-in/relay", {
      method: "POST",
      headers: { cookie: auth.cookie, origin: ORIGIN, "x-csrf-token": auth.csrfToken },
      body: JSON.stringify({ nonce: 0, expiry, signature: goodSig }),
    })).status,
    409,
  );

  // Rotate checkin_enc -> V2 before relayer consumes it
  assert.equal((await checkKeyRetirementReady(env.DB, "checkin_enc", 2, now)).ready, false);
  assert.equal((await rotateCheckinEncBatch(env.DB, env, 2, now)).migrated, 1);
  assert.equal((await checkKeyRetirementReady(env.DB, "checkin_enc", 2, now)).ready, true);

  // Crash-safe persist relayer tx & wipe signed request ciphertext
  const sr = sqliteDb.prepare("SELECT id FROM signed_checkin_requests LIMIT 1").get();
  const { relayerTxId } = await persistSignedRelayerTxAndWipeRequest(env.DB, env, {
    checkInRecordId: relayBody.checkInId,
    signedRequestId: sr.id,
    jobId: queued[0].jobId,
    relayerAddress: RELAYER_ADDR,
    eoaNonce: 0,
    txHash: "0x" + "11".repeat(32),
    rawTxHex: "0x02f8...",
    gasPriceWei: "1000000000",
    relayerKeyVersion: 1,
    nowSec: now,
  });
  const wipedSr = sqliteDb.prepare("SELECT status, sig_ciphertext, wiped_at FROM signed_checkin_requests WHERE id = ?").get(sr.id);
  assert.equal(wipedSr.status, "consumed");
  assert.equal(wipedSr.sig_ciphertext, null);
  assert.ok(wipedSr.wiped_at !== null);

  // Rotate relayer_tx_enc -> V2
  assert.equal((await checkKeyRetirementReady(env.DB, "relayer_tx_enc", 2, now)).ready, false);
  assert.equal((await rotateRelayerTxEncBatch(env.DB, env, 2, now)).migrated, 1);
  assert.equal((await checkKeyRetirementReady(env.DB, "relayer_tx_enc", 2, now)).ready, true);

  // Finalize & wipe relayer tx ciphertext on 'replaced'
  assert.equal(await finalizeRelayerTransactionAndWipe(env.DB, relayerTxId, "replaced", now + 10, { replacedByTxHash: "0x" + "22".repeat(32), statusReason: "rbf_replaced" }), true);
  const wipedTx = sqliteDb.prepare("SELECT status, raw_tx_ciphertext, wiped_at FROM relayer_transactions WHERE id = ?").get(relayerTxId);
  assert.equal(wipedTx.status, "replaced");
  assert.equal(wipedTx.raw_tx_ciphertext, null);
  assert.ok(wipedTx.wiped_at !== null);
});

test("reminder & eligibility scanner is idempotent and never executes succession automatically", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = 1_766_000_000;
  sqliteDb.prepare(
    `INSERT INTO users (
      id, wallet_address, email_ciphertext, email_iv, email_tag, email_key_version, email_hmac, email_verified_at, created_at, updated_at
    ) VALUES ('u1', ?, 'ct', 'iv', 'tag', 1, 'hmac1', ?, ?, ?)`,
  ).run("0x" + "11".repeat(20), now, now, now);
  sqliteDb.prepare(
    `INSERT INTO vaults (
      id, chain_id, owner_user_id, vault_address, factory_address, token_address,
      status, reserve_bps, interval_seconds, grace_seconds, deadline_at, onchain_nonce,
      created_block, last_synced_block, created_at, updated_at
    ) VALUES ('v1', 97, 'u1', ?, ?, ?, 'active', 7000, 1209600, 604800, ?, '0', 100, 100, ?, ?)`,
  ).run("0x" + "22".repeat(20), env.FACTORY_ADDRESS, env.CUSDC_MOCK_ADDRESS, now + 86_400, now, now);

  const r1 = await scanDeadlinesForReminders(env.DB, now);
  assert.equal(r1.remindersQueued, 1);
  // Idempotent second run queues 0 duplicates
  const r2 = await scanDeadlinesForReminders(env.DB, now);
  assert.equal(r2.remindersQueued, 0);
  // Vault remains 'active' (never auto-executed)
  assert.equal(sqliteDb.prepare("SELECT status FROM vaults WHERE id = 'v1'").get().status, "active");
});
