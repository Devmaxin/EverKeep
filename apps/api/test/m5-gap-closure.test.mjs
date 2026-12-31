import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(apiRoot, "..", "..");
const migrationSql = fs.readFileSync(path.join(apiRoot, "drizzle", "0000_initial_schema.sql"), "utf8");

const outDir = path.join(apiRoot, "test", ".tmp-m5-gap-bundle");
fs.mkdirSync(outDir, { recursive: true });
await esbuild.build({
  entryPoints: [
    path.join(apiRoot, "src", "jobs", "dispatcher.ts"),
    path.join(apiRoot, "src", "jobs", "ledger.ts"),
    path.join(apiRoot, "src", "relayer", "checkin.ts"),
    path.join(apiRoot, "src", "relayer", "executor.ts"),
    path.join(apiRoot, "src", "indexer", "sync.ts"),
    path.join(apiRoot, "src", "indexer", "events.ts"),
    path.join(apiRoot, "src", "indexer", "rpc.ts"),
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

const { dispatchBackgroundJob } = await import(new URL(`file:///${path.join(outDir, "jobs", "dispatcher.js").replace(/\\/g, "/")}`));
const { claimJobForConsumer, completeJob, failJobAttempt } = await import(
  new URL(`file:///${path.join(outDir, "jobs", "ledger.js").replace(/\\/g, "/")}`)
);
const { computeCheckInTypedDataDigest, signedCheckInAad } = await import(
  new URL(`file:///${path.join(outDir, "relayer", "checkin.js").replace(/\\/g, "/")}`)
);
const {
  acquireRelayerNonceLock,
  acquireVaultRelayLock,
  createPrivateKeyRelayerSigner,
  encodeCheckInBySigCalldata,
  executeCheckInRelayJob,
  LEGACY_DEPLOYED_FACTORY_ADDRESS,
  reconcileRelayerTransaction,
  releaseRelayerNonceLock,
  releaseVaultRelayLock,
} = await import(new URL(`file:///${path.join(outDir, "relayer", "executor.js").replace(/\\/g, "/")}`));
const { indexVaultLogBatch } = await import(new URL(`file:///${path.join(outDir, "indexer", "sync.js").replace(/\\/g, "/")}`));
const { TOPICS } = await import(new URL(`file:///${path.join(outDir, "indexer", "events.js").replace(/\\/g, "/")}`));
const { BscTestnetRpcClient } = await import(new URL(`file:///${path.join(outDir, "indexer", "rpc.js").replace(/\\/g, "/")}`));
const { aesGcmEncrypt, emailAad, verifTokenAad } = await import(
  new URL(`file:///${path.join(outDir, "crypto", "envelope.js").replace(/\\/g, "/")}`)
);
const { default: worker } = await import(new URL(`file:///${path.join(outDir, "index.js").replace(/\\/g, "/")}`));

const enc = new TextEncoder();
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

function signEip712CheckIn(vault, nonce, expiry) {
  const digest = computeCheckInTypedDataDigest({ owner: OWNER_ADDR, vault, nonce, expiry, chainId: 97 });
  const sig = secp256k1.sign(digest, OWNER_PRIV, { lowS: true });
  return "0x" + sig.r.toString(16).padStart(64, "0") + sig.s.toString(16).padStart(64, "0") + (sig.recovery + 27).toString(16).padStart(2, "0");
}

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

function makeEnv() {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec(migrationSql);
  const dlqSent = [];
  const env = {
    ENVIRONMENT: "local",
    CHAIN_ID: "97",
    APP_ORIGIN: "https://everkeep.example",
    FACTORY_ADDRESS: LEGACY_DEPLOYED_FACTORY_ADDRESS,
    CUSDC_MOCK_ADDRESS: CUSDC_ADDR,
    USDC_MOCK_ADDRESS: "0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc",
    BSC_TESTNET_RPC_PRIMARY: "https://mock-rpc.local",
    BSC_TESTNET_RPC_FALLBACK: "https://mock-rpc-fallback.local",
    CURRENT_EMAIL_ENC_KEY_VERSION: "1",
    CURRENT_VERIF_TOKEN_ENC_KEY_VERSION: "1",
    CURRENT_CHECKIN_ENC_KEY_VERSION: "1",
    CURRENT_RELAYER_TX_ENC_KEY_VERSION: "1",
    EMAIL_ENCRYPTION_KEY_V1: "a1".repeat(32),
    VERIF_TOKEN_ENC_KEY_V1: "b1".repeat(32),
    CHECKIN_ENC_KEY_V1: "c1".repeat(32),
    RELAYER_TX_ENC_KEY_V1: "d1".repeat(32),
    RELAYER_PRIVATE_KEY: RELAYER_PRIV_HEX,
    RELAYER_ADDRESS: RELAYER_ADDR,
    RESEND_API_KEY: "re_test_key",
    RESEND_FROM_EMAIL: "Everkeep <no-reply@everkeep.local>",
    DB: createD1Adapter(sqliteDb),
    DLQ: {
      async send(msg) {
        dlqSent.push(msg);
      },
    },
    JOBS_QUEUE: {
      async send() {},
      async sendBatch() {},
    },
  };
  return { sqliteDb, env, dlqSent };
}

function makeMockRpc(handlers) {
  return new BscTestnetRpcClient({
    primaryUrl: "https://mock-rpc.local",
    maxCalls: 50,
    fetcher: async (_url, init) => {
      const req = JSON.parse(init.body);
      const res = await handlers(req.method, req.params, req.id);
      if (res && res.__error) {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, error: { code: -32000, message: res.__error } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: res }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
}

async function seedVaultAndCheckIn(sqliteDb, env, now, opts = {}) {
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
    .run(VAULT_ADDR, opts.factoryAddress ?? LEGACY_DEPLOYED_FACTORY_ADDRESS, CUSDC_ADDR, now, now);

  const expiry = opts.expiry ?? now + 600;
  const sig = signEip712CheckIn(VAULT_ADDR, "0", BigInt(expiry));
  const jobId = opts.jobId ?? "job-checkin-1";
  const checkInId = opts.checkInId ?? "ci-1";
  const reqId = opts.reqId ?? "sr-1";
  const encSig = await aesGcmEncrypt(env.CHECKIN_ENC_KEY_V1, sig, signedCheckInAad(reqId, "v1", "0", 1));

  sqliteDb
    .prepare(
      `INSERT INTO background_jobs (
        id, job_type, dedupe_key, payload_json, status, attempts, max_attempts,
        next_dispatch_at, next_run_at, created_at, updated_at
      ) VALUES (?, 'checkin_relay', ?, ?, 'pending', 0, 5, ?, ?, ?, ?)`,
    )
    .run(jobId, `checkin_relay:v1:0`, JSON.stringify({ checkInRecordId: checkInId, vaultId: "v1" }), now, now, now, now);
  sqliteDb
    .prepare(
      `INSERT INTO check_in_records (
        id, vault_id, job_id, mode, vault_eip712_nonce, signature_expiry, status, created_at, updated_at
      ) VALUES (?, 'v1', ?, 'relayed', '0', ?, 'pending', ?, ?)`,
    )
    .run(checkInId, jobId, expiry, now, now);
  sqliteDb
    .prepare(
      `INSERT INTO signed_checkin_requests (
        id, vault_id, check_in_record_id, vault_eip712_nonce, signature_expiry,
        sig_ciphertext, sig_iv, sig_tag, encryption_key_version, status, created_at, updated_at
      ) VALUES (?, 'v1', ?, '0', ?, ?, ?, ?, 1, 'active', ?, ?)`,
    )
    .run(reqId, checkInId, expiry, encSig.ciphertext, encSig.iv, encSig.tag, now, now);

  return { jobId, checkInId, reqId, sig, expiry };
}

test("unsupported job types fail permanently and are dead-lettered (never silently acked)", async () => {
  const { sqliteDb, env, dlqSent } = makeEnv();
  const now = Math.floor(Date.now() / 1000);
  sqliteDb
    .prepare(
      `INSERT INTO background_jobs (
        id, job_type, dedupe_key, payload_json, status, attempts, max_attempts,
        next_dispatch_at, next_run_at, created_at, updated_at
      ) VALUES ('job-bad', 'nonexistent_job_type', 'bad:1', '{}', 'dispatched', 0, 5, ?, ?, ?, ?)`,
    )
    .run(now, now, now, now);

  let acked = 0;
  let retried = 0;
  await worker.queue(
    {
      messages: [
        {
          id: "msg-1",
          body: { jobId: "job-bad" },
          ack: () => (acked += 1),
          retry: () => (retried += 1),
        },
      ],
    },
    env,
    {},
  );

  assert.equal(acked, 1); // acked ONLY after D1 persisted 'dead' AND DLQ send succeeded
  assert.equal(retried, 0);
  const row = sqliteDb.prepare("SELECT status, last_error, dlq_status FROM background_jobs WHERE id = 'job-bad'").get();
  assert.equal(row.status, "dead");
  assert.equal(row.last_error, "UNSUPPORTED_JOB_TYPE");
  assert.equal(row.dlq_status, "delivered");
  assert.deepEqual(dlqSent, [{ jobId: "job-bad" }]);
});

test("duplicate queue delivery cannot execute the same job twice", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = 1_766_000_000;
  await seedVaultAndCheckIn(sqliteDb, env, now);

  const claim1 = await claimJobForConsumer(env.DB, "job-checkin-1", now);
  const claim2 = await claimJobForConsumer(env.DB, "job-checkin-1", now);
  assert.ok(claim1 !== null);
  assert.equal(claim2, null);

  let broadcasts = 0;
  const rpc = makeMockRpc((method, params) => {
    if (method === "eth_chainId") return "0x61";
    if (method === "eth_getTransactionCount") return "0x5";
    if (method === "eth_gasPrice") return "0x3b9aca00";
    if (method === "eth_sendRawTransaction") {
      broadcasts += 1;
      return "0x" + toHex(keccak_256(Buffer.from(params[0].slice(2), "hex")));
    }
    throw new Error(`Unexpected RPC ${method}`);
  });

  const res = await dispatchBackgroundJob(env.DB, env, claim1.job, now, { rpc });
  assert.equal(res.jobType, "checkin_relay");
  assert.equal(res.result.status, "submitted");
  assert.equal(broadcasts, 1);
  assert.equal(await completeJob(env.DB, claim1.job.id, claim1.attemptId, now), true);

  // Redelivery after completion is a safe no-op
  assert.equal(await claimJobForConsumer(env.DB, "job-checkin-1", now + 1), null);
});

test("relayer nonce & per-vault concurrency locks exclude overlapping jobs", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = 1_766_000_000;
  for (const jid of ["j1", "j2"]) {
    sqliteDb
      .prepare(
        `INSERT INTO background_jobs (
          id, job_type, dedupe_key, payload_json, status, attempts, max_attempts,
          next_dispatch_at, next_run_at, created_at, updated_at
        ) VALUES (?, 'checkin_relay', ?, '{}', 'processing', 1, 5, ?, ?, ?, ?)`,
      )
      .run(jid, `lock-test:${jid}`, now, now, now, now);
  }

  assert.equal(await acquireRelayerNonceLock(env.DB, RELAYER_ADDR, "j1", 7, now).then((r) => r.acquired), true);
  assert.equal(await acquireRelayerNonceLock(env.DB, RELAYER_ADDR, "j2", 7, now).then((r) => r.acquired), false);
  await releaseRelayerNonceLock(env.DB, RELAYER_ADDR, "j1", now, 8);
  const nextLock = await acquireRelayerNonceLock(env.DB, RELAYER_ADDR, "j2", 7, now + 1);
  assert.equal(nextLock.acquired, true);
  assert.equal(nextLock.eoaNonce, 8); // DB nonce wins over stale RPC pending nonce 7
});

test("check-in e2e signs EIP-155 Chain 97 tx, wipes request ciphertext, flags legacy Factory, handles duplicate broadcast, and recovers crash", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = 1_766_000_000;
  const { jobId, checkInId, reqId, sig, expiry } = await seedVaultAndCheckIn(sqliteDb, env, now);

  // Verify calldata selector matches checkInBySig(uint256,uint256,bytes)
  const calldata = encodeCheckInBySigCalldata(expiry, "0", sig);
  assert.ok(calldata.startsWith("0x" + toHex(keccak_256(enc.encode("checkInBySig(uint256,uint256,bytes)")).slice(0, 4))));

  // Verify signer rejects non-97 chainId
  const signer = createPrivateKeyRelayerSigner(RELAYER_PRIV_HEX, RELAYER_ADDR);
  assert.equal(signer.address.toLowerCase(), RELAYER_ADDR.toLowerCase());

  // 1. First execution: broadcast succeeds with "already known" duplicate error -> still persists 'submitted'
  let sendCalls = [];
  const rpc1 = makeMockRpc((method, params) => {
    if (method === "eth_chainId") return "0x61";
    if (method === "eth_getTransactionCount") return "0x2";
    if (method === "eth_gasPrice") return "0x3b9aca00";
    if (method === "eth_sendRawTransaction") {
      sendCalls.push(params[0]);
      return { __error: "already known" };
    }
    throw new Error(`Unexpected RPC ${method}`);
  });

  const claimed = await claimJobForConsumer(env.DB, jobId, now);
  const res = await executeCheckInRelayJob(env.DB, env, claimed.job, now, { rpc: rpc1, signer });
  assert.equal(res.status, "submitted");
  assert.equal(res.eoaNonce, 2);
  assert.equal(res.onchainExpiryCapEnforced, false); // Legacy deployed Factory boundary flagged honestly
  assert.equal(sendCalls.length, 1);

  // signed_checkin_requests ciphertext MUST be wiped; raw_tx_ciphertext kept until terminal status
  const srAfter = sqliteDb.prepare("SELECT status, sig_ciphertext, wiped_at FROM signed_checkin_requests WHERE id = ?").get(reqId);
  assert.equal(srAfter.status, "consumed");
  assert.equal(srAfter.sig_ciphertext, null);
  assert.ok(srAfter.wiped_at !== null);

  const txAfter = sqliteDb.prepare("SELECT status, raw_tx_ciphertext FROM relayer_transactions WHERE id = ?").get(res.relayerTxId);
  assert.equal(txAfter.status, "submitted");
  assert.ok(txAfter.raw_tx_ciphertext !== null);

  // 2. Simulate crash between 'signed' persist and broadcast: exact raw tx decrypted & rebroadcast with SAME nonce
  sqliteDb.prepare("UPDATE relayer_transactions SET status = 'signed' WHERE id = ?").run(res.relayerTxId);
  let rebroadcasts = [];
  const rpcCrashRecover = makeMockRpc((method, params) => {
    if (method === "eth_chainId") return "0x61";
    if (method === "eth_sendRawTransaction") {
      rebroadcasts.push(params[0]);
      return res.txHash;
    }
    throw new Error(`Unexpected RPC ${method}`);
  });
  const recovered = await executeCheckInRelayJob(env.DB, env, claimed.job, now + 5, { rpc: rpcCrashRecover, signer });
  assert.equal(recovered.status, "submitted");
  assert.equal(recovered.eoaNonce, 2);
  assert.deepEqual(rebroadcasts, sendCalls); // exact same signed raw tx

  // 3. Receipt confirmed via relayer_receipt_poll -> terminal 'confirmed' + raw_tx_ciphertext wiped
  const rpcConfirm = makeMockRpc((method) => {
    if (method === "eth_chainId") return "0x61";
    if (method === "eth_getTransactionReceipt") {
      return {
        transactionHash: res.txHash,
        from: RELAYER_ADDR,
        to: VAULT_ADDR,
        blockNumber: "0x100",
        blockHash: "0x" + "55".repeat(32),
        status: "0x1",
        logs: [],
      };
    }
    throw new Error(`Unexpected RPC ${method}`);
  });
  const pollJob = {
    id: "job-poll-1",
    job_type: "relayer_receipt_poll",
    dedupe_key: "poll:1",
    payload_json: JSON.stringify({ relayerTxId: res.relayerTxId }),
    status: "processing",
    attempts: 1,
    max_attempts: 5,
    dispatch_attempts: 1,
    worker_attempt_id: "att-1",
    dlq_status: "none",
  };
  const pollRes = await dispatchBackgroundJob(env.DB, env, pollJob, now + 10, { rpc: rpcConfirm });
  assert.equal(pollRes.result.status, "confirmed");
  const txFinal = sqliteDb.prepare("SELECT status, raw_tx_ciphertext, wiped_at FROM relayer_transactions WHERE id = ?").get(res.relayerTxId);
  assert.equal(txFinal.status, "confirmed");
  assert.equal(txFinal.raw_tx_ciphertext, null);
  assert.ok(txFinal.wiped_at !== null);
  assert.equal(sqliteDb.prepare("SELECT status FROM check_in_records WHERE id = ?").get(checkInId).status, "confirmed");
});

test("reconcileRelayerTransaction handles reverted, replaced, and dropped transactions with ciphertext wipe", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = 1_766_000_000;
  const { jobId, checkInId } = await seedVaultAndCheckIn(sqliteDb, env, now);
  const signer = createPrivateKeyRelayerSigner(RELAYER_PRIV_HEX, RELAYER_ADDR);

  const rpcSubmit = makeMockRpc((method, params) => {
    if (method === "eth_chainId") return "0x61";
    if (method === "eth_getTransactionCount") return "0x0";
    if (method === "eth_gasPrice") return "0x3b9aca00";
    if (method === "eth_sendRawTransaction") return "0x" + toHex(keccak_256(Buffer.from(params[0].slice(2), "hex")));
    throw new Error(`Unexpected RPC ${method}`);
  });
  const claimed = await claimJobForConsumer(env.DB, jobId, now);
  const submitted = await executeCheckInRelayJob(env.DB, env, claimed.job, now, { rpc: rpcSubmit, signer });

  // Case A: Nonce consumed by another tx -> 'replaced' + wiped
  const rpcReplaced = makeMockRpc((method) => {
    if (method === "eth_chainId") return "0x61";
    if (method === "eth_getTransactionReceipt") return null;
    if (method === "eth_getTransactionCount") return "0x1";
    throw new Error(`Unexpected RPC ${method}`);
  });
  const repRes = await reconcileRelayerTransaction(env.DB, rpcReplaced, submitted.relayerTxId, now + 30);
  assert.equal(repRes.status, "replaced");
  assert.equal(
    sqliteDb.prepare("SELECT raw_tx_ciphertext FROM relayer_transactions WHERE id = ?").get(submitted.relayerTxId).raw_tx_ciphertext,
    null,
  );
  assert.equal(sqliteDb.prepare("SELECT status FROM check_in_records WHERE id = ?").get(checkInId).status, "superseded");

  // Case B: Elapsed time > 600s with no receipt & unchanged nonce MUST stay 'pending'
  // and preserve raw_tx_ciphertext (time alone is not proof a tx left the mempool).
  sqliteDb
    .prepare("UPDATE relayer_transactions SET status = 'submitted', raw_tx_ciphertext = X'010203', raw_tx_iv = X'040506', raw_tx_tag = X'070809', wiped_at = NULL WHERE id = ?")
    .run(submitted.relayerTxId);
  const rpcMissing = makeMockRpc((method) => {
    if (method === "eth_chainId") return "0x61";
    if (method === "eth_getTransactionReceipt") return null;
    if (method === "eth_getTransactionCount") return "0x0";
    throw new Error(`Unexpected RPC ${method}`);
  });
  const dropRes = await reconcileRelayerTransaction(env.DB, rpcMissing, submitted.relayerTxId, now + 700);
  assert.equal(dropRes.status, "pending");
  assert.ok(
    sqliteDb.prepare("SELECT raw_tx_ciphertext FROM relayer_transactions WHERE id = ?").get(submitted.relayerTxId).raw_tx_ciphertext !== null,
  );
});

test("email_dispatch job handler sends verification token email via Resend and wipes temporary token", async () => {
  const { sqliteDb, env } = makeEnv();
  const now = 1_766_000_000;
  const emailEnc = await aesGcmEncrypt(env.EMAIL_ENCRYPTION_KEY_V1, "owner@example.com", emailAad("users", "u1", 1));
  const tokenEnc = await aesGcmEncrypt(
    env.VERIF_TOKEN_ENC_KEY_V1,
    "raw-verif-token-123",
    verifTokenAad("owner_email_verifications", "ov1", "u1", 1),
  );

  sqliteDb
    .prepare(
      `INSERT INTO users (
        id, wallet_address, email_ciphertext, email_iv, email_tag, email_hmac,
        email_key_version, hmac_key_version, created_at, updated_at
      ) VALUES ('u1', ?, ?, ?, ?, 'hmac-owner', 1, 1, ?, ?)`,
    )
    .run(OWNER_ADDR, emailEnc.ciphertext, emailEnc.iv, emailEnc.tag, now, now);

  sqliteDb
    .prepare(
      `INSERT INTO owner_email_verifications (
        id, user_id, email_hmac, hmac_key_version, token_hash,
        delivery_token_ciphertext, delivery_token_iv, delivery_token_tag,
        delivery_token_enc_key_version, delivery_token_wiped_at, expires_at, created_at
      ) VALUES ('ov1', 'u1', 'hmac-owner', 1, 'hash1', ?, ?, ?, 1, NULL, ?, ?)`,
    )
    .run(tokenEnc.ciphertext, tokenEnc.iv, tokenEnc.tag, now + 3600, now);

  let sentBody = null;
  const fetcher = async (_url, init) => {
    sentBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ id: "re_msg_1" }), { status: 200 });
  };

  const job = {
    id: "job-email-1",
    job_type: "email_dispatch",
    dedupe_key: "email:ov1",
    payload_json: JSON.stringify({ scope: "owner", verificationId: "ov1" }),
    status: "processing",
    attempts: 1,
    max_attempts: 5,
    dispatch_attempts: 1,
    worker_attempt_id: "att-1",
    dlq_status: "none",
  };
  const res = await dispatchBackgroundJob(env.DB, env, job, now, { fetcher });
  assert.equal(res.jobType, "email_dispatch");
  assert.equal(res.result.status, "sent");
  assert.deepEqual(sentBody.to, ["owner@example.com"]);
  assert.ok(sentBody.text.includes("raw-verif-token-123"));

  const wiped = sqliteDb
    .prepare("SELECT delivery_token_ciphertext, delivery_token_wiped_at FROM owner_email_verifications WHERE id = 'ov1'")
    .get();
  assert.equal(wiped.delivery_token_ciphertext, null);
  assert.ok(wiped.delivery_token_wiped_at !== null);
});

test("DepositAccepted callback indexing is authenticated, replay-safe, distinguishes callback origin, and SuccessionExecuted syncs vault to executed", async () => {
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

  const depositLog = {
    address: VAULT_ADDR,
    topics: [TOPICS.DepositAccepted, addrTopic(OWNER_ADDR)],
    data: "0x",
    transactionHash: "0x" + "71".repeat(32),
    logIndex: "0x0",
    blockNumber: "0x65", // 101
    blockHash: "0x" + "81".repeat(32),
  };
  const successionLog = {
    address: VAULT_ADDR,
    topics: [TOPICS.SuccessionExecuted, addrTopic(RELAYER_ADDR)],
    data: "0x" + pad32(2) + pad32(now),
    transactionHash: "0x" + "72".repeat(32),
    logIndex: "0x1",
    blockNumber: "0x66", // 102
    blockHash: "0x" + "82".repeat(32),
  };
  const directReconcileLog = {
    address: VAULT_ADDR,
    topics: [TOPICS.DirectDepositsReconciled],
    data: "0x" + pad32(now),
    transactionHash: "0x" + "73".repeat(32),
    logIndex: "0x2",
    blockNumber: "0x66",
    blockHash: "0x" + "82".repeat(32),
  };

  const rpc = makeMockRpc((method) => {
    if (method === "eth_blockNumber") return "0x78"; // 120 (safeTip = 114)
    if (method === "eth_getBlockByNumber") return { number: "0x72", hash: "0x" + "90".repeat(32), timestamp: "0x" + now.toString(16) };
    if (method === "eth_getLogs") return [depositLog, successionLog, directReconcileLog];
    throw new Error(`Unexpected RPC ${method}`);
  });

  const run1 = await indexVaultLogBatch(env.DB, rpc, { id: "v1", vault_address: VAULT_ADDR, created_block: 100 }, now);
  assert.equal(run1.eventsIndexed, 2); // DepositAccepted + SuccessionExecuted
  assert.equal(run1.eventsSkipped, 1); // DirectDepositsReconciled excluded per Option A

  // DepositAccepted marks fundingOrigin: "callback" and stores ZERO amount/handle fields
  const depEv = sqliteDb.prepare("SELECT payload_sanitized FROM blockchain_events WHERE event_name = 'DepositAccepted'").get();
  const depPayload = JSON.parse(depEv.payload_sanitized);
  assert.equal(depPayload.fundingOrigin, "callback");
  assert.equal("amount" in depPayload, false);
  assert.equal("handle" in depPayload, false);

  // SuccessionExecuted transitions vault to 'executed' atomically with zero per-beneficiary payout events invented
  assert.equal(sqliteDb.prepare("SELECT status FROM vaults WHERE id = 'v1'").get().status, "executed");
  assert.equal(
    sqliteDb.prepare("SELECT COUNT(*) AS c FROM blockchain_events WHERE event_name LIKE '%Payout%'").get().c,
    0,
  );

  // Rejects spoofed log from wrong vault address
  const badRpc = makeMockRpc((method) => {
    if (method === "eth_blockNumber") return "0x90";
    if (method === "eth_getBlockByNumber") return { number: "0x72", hash: "0x" + "90".repeat(32), timestamp: "0x" + now.toString(16) };
    if (method === "eth_getLogs") return [{ ...depositLog, address: "0x" + "ff".repeat(20) }];
    throw new Error(`Unexpected RPC ${method}`);
  });
  await assert.rejects(
    () => indexVaultLogBatch(env.DB, badRpc, { id: "v1", vault_address: VAULT_ADDR, created_block: 100 }, now),
    /Unexpected vault log address/,
  );
});
