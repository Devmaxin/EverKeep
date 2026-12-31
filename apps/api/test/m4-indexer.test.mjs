import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_PATH = path.resolve(__dirname, "..", "drizzle", "0000_initial_schema.sql");
const MIGRATION_SQL = fs.readFileSync(MIGRATION_PATH, "utf8");

const OUT_DIR = path.resolve(__dirname, ".tmp-m4-bundle");
fs.mkdirSync(OUT_DIR, { recursive: true });
const ENTRY = path.join(OUT_DIR, "entry.ts");
fs.writeFileSync(
  ENTRY,
  `
export { BscTestnetRpcClient, RpcBudgetExceededError, SYNC_REQUIRED_RPC_CALLS, SYNC_MAX_RPC_CALLS } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "indexer", "rpc.ts"))};
export { decodeContractLog, TOPICS, PAUSE_FLAG_TOPICS, eventTopic0 } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "indexer", "events.ts"))};
export { syncVaultFromChain, indexVaultLogBatch, indexFactoryLogBatch, CONFIRMATION_DEPTH } from ${JSON.stringify(path.resolve(__dirname, "..", "src", "indexer", "sync.ts"))};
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
  BscTestnetRpcClient,
  RpcBudgetExceededError,
  SYNC_REQUIRED_RPC_CALLS,
  decodeContractLog,
  TOPICS,
  eventTopic0,
  syncVaultFromChain,
  indexVaultLogBatch,
  indexFactoryLogBatch,
} = await import(`file://${BUNDLE_FILE.replaceAll("\\", "/")}`);

const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const VAULT = "0x1111111111111111111111111111111111111111";
const FACTORY = "0x5f4ae696ac5ba2456b3f5beac07cb83efa3d4b94";
const TOKEN = "0xbd875fbc6048461f703691793049da082cef9e78";
const B1 = "0x2222222222222222222222222222222222222222";
const B2 = "0x3333333333333333333333333333333333333333";

function padWord(hexOrBig) {
  const clean = (typeof hexOrBig === "bigint" ? hexOrBig.toString(16) : hexOrBig.replace(/^0x/, "")).toLowerCase();
  return clean.padStart(64, "0");
}

function encodeAddrArrayReturn(addrs) {
  return "0x" + padWord(32n) + padWord(BigInt(addrs.length)) + addrs.map((a) => padWord(a)).join("");
}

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

function seedVaultAndBenes(sqliteDb) {
  const now = 1_766_000_000;
  sqliteDb.prepare("INSERT INTO users (id, wallet_address, email_verified_at, created_at, updated_at) VALUES ('u1', ?, ?, ?, ?)").run(OWNER, now, now, now);
  sqliteDb.prepare(
    `INSERT INTO vaults (
      id, chain_id, owner_user_id, vault_address, factory_address, token_address,
      status, reserve_bps, interval_seconds, grace_seconds, created_block, last_synced_block, created_at, updated_at
    ) VALUES ('v1', 97, 'u1', ?, ?, ?, 'created', 7000, 1209600, 604800, 100, 100, ?, ?)`,
  ).run(VAULT, FACTORY, TOKEN, now, now);
  for (const [id, addr, pos] of [["b1", B1, 0], ["b2", B2, 1]]) {
    sqliteDb.prepare(
      `INSERT INTO beneficiaries (
        id, vault_id, wallet_address, position, email_ciphertext, email_iv, email_tag, email_hmac,
        email_verified_at, wallet_bound_at, lifecycle_status, is_active, confirmed_onchain, created_at, updated_at
      ) VALUES (?, 'v1', ?, ?, ?, ?, ?, 'h', ?, ?, 'wallet_bound', 1, 0, ?, ?)`,
    ).run(id, addr, pos, new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3]), now, now, now, now);
  }
}

function makeBeneficiariesConfirmedLog(blockNum, blockHash, txHash = "0x" + "aa".repeat(32)) {
  const data =
    "0x" +
    padWord(2n) + // count = 2
    padWord(64n) + // offset to wallets[]
    padWord(2n) + // wallets.length = 2
    padWord(B1) +
    padWord(B2);
  return {
    address: VAULT,
    topics: [TOPICS.BeneficiariesConfirmed, "0x" + padWord(1n)],
    data,
    transactionHash: txHash,
    logIndex: 0,
    blockNumber: blockNum,
    blockHash,
  };
}

test("1-5. decodes Factory & FamilyVault events with canonical BeneficiariesConfirmed shape, excludes DirectDepositsReconciled, rejects invalid logs", () => {
  // VaultCreated
  const vc = decodeContractLog({
    address: FACTORY,
    topics: [TOPICS.VaultCreated, "0x" + padWord(OWNER), "0x" + padWord(VAULT), "0x" + padWord(3n)],
    data: "0x",
    transactionHash: "0x" + "01".repeat(32),
    logIndex: 0,
    blockNumber: 150650100,
    blockHash: "0x" + "10".repeat(32),
  });
  assert.deepEqual(vc, {
    eventName: "VaultCreated",
    payloadSanitized: { eventName: "VaultCreated", owner: OWNER, vault: VAULT, vaultIndex: "3" },
  });

  // Canonical BeneficiariesConfirmed (raw field `count`, NOT `beneficiaryCount`)
  const bc = decodeContractLog(makeBeneficiariesConfirmedLog(110, "0x" + "20".repeat(32)));
  assert.deepEqual(bc, {
    eventName: "BeneficiariesConfirmed",
    payloadSanitized: {
      eventName: "BeneficiariesConfirmed",
      vault: VAULT,
      proposalId: "1",
      count: 2,
      wallets: [B1, B2],
    },
  });
  assert.equal("beneficiaryCount" in bc.payloadSanitized, false);

  // PauseFlagUpdated
  const pf = decodeContractLog({
    address: VAULT,
    topics: [TOPICS.PauseFlagUpdated, eventTopic0("DEPOSITS")],
    data: "0x" + padWord(1n),
    transactionHash: "0x" + "02".repeat(32),
    logIndex: 1,
    blockNumber: 110,
    blockHash: "0x" + "20".repeat(32),
  });
  assert.deepEqual(pf.payloadSanitized, { eventName: "PauseFlagUpdated", vault: VAULT, flagName: "deposits", paused: true });

  // DirectDepositsReconciled is explicitly excluded (Option A)
  assert.equal(
    decodeContractLog({
      address: VAULT,
      topics: [TOPICS.DirectDepositsReconciled],
      data: "0x" + padWord(123n),
      transactionHash: "0x" + "03".repeat(32),
      logIndex: 2,
      blockNumber: 110,
      blockHash: "0x" + "20".repeat(32),
    }),
    null,
  );

  // Mismatched count vs wallets length throws
  assert.throws(() =>
    decodeContractLog({
      address: VAULT,
      topics: [TOPICS.BeneficiariesConfirmed, "0x" + padWord(1n)],
      data: "0x" + padWord(3n) + padWord(64n) + padWord(1n) + padWord(B1),
      transactionHash: "0x" + "04".repeat(32),
      logIndex: 0,
      blockNumber: 110,
      blockHash: "0x" + "20".repeat(32),
    }),
  );

  // Invalid reserveBps throws
  assert.throws(() =>
    decodeContractLog({
      address: VAULT,
      topics: [TOPICS.ReserveUpdated],
      data: "0x" + padWord(9999n),
      transactionHash: "0x" + "05".repeat(32),
      logIndex: 0,
      blockNumber: 110,
      blockHash: "0x" + "20".repeat(32),
    }),
  );
});

test("6-8, 10-11, 15. idempotent indexing, confirmation depth, cursor atomicity, reorg rollback & recovery", async () => {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec("PRAGMA foreign_keys = ON;");
  sqliteDb.exec(MIGRATION_SQL);
  seedVaultAndBenes(sqliteDb);
  const db = makeD1(sqliteDb);
  const now = 1_766_000_050;

  let block105Hash = "0x" + "bb".repeat(32);
  let block104Hash = "0x" + "aa".repeat(32);
  const logs = [makeBeneficiariesConfirmedLog(104, block104Hash)];

  const mockFetch = async (_url, init) => {
    const req = JSON.parse(init.body);
    if (req.method === "eth_blockNumber") return new Response(JSON.stringify({ result: "0x" + (111).toString(16) }));
    if (req.method === "eth_getBlockByNumber") {
      const n = parseInt(req.params[0], 16);
      const hash = n === 104 ? block104Hash : n === 105 ? block105Hash : "0x" + n.toString(16).padStart(64, "0");
      return new Response(JSON.stringify({ result: { number: "0x" + n.toString(16), hash, timestamp: "0x694e0000" } }));
    }
    if (req.method === "eth_getLogs") {
      return new Response(JSON.stringify({ result: logs.map((l) => ({ ...l, logIndex: "0x" + l.logIndex.toString(16), blockNumber: "0x" + l.blockNumber.toString(16) })) }));
    }
    throw new Error(`Unexpected RPC ${req.method}`);
  };

  const rpc = new BscTestnetRpcClient({ primaryUrl: "https://rpc1.test", fetcher: mockFetch, maxCalls: 20 });

  // Initial bounded index (safeTip = 111 - 6 = 105)
  const r1 = await indexVaultLogBatch(db, rpc, { id: "v1", vault_address: VAULT, created_block: 100 }, now);
  assert.equal(r1.fromBlock, 100);
  assert.equal(r1.toBlock, 105);
  assert.equal(r1.eventsIndexed, 1);
  assert.equal(r1.reorgDetected, false);
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM blockchain_events").get().c, 1);
  assert.equal(sqliteDb.prepare("SELECT last_block_number FROM sync_cursors").get().last_block_number, 105);

  // Re-running with no new confirmed blocks is a no-op
  const r2 = await indexVaultLogBatch(db, rpc, { id: "v1", vault_address: VAULT, created_block: 100 }, now);
  assert.equal(r2.eventsIndexed, 0);
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM blockchain_events").get().c, 1);

  // Simulate reorg changing block 105 hash (common ancestor found at 104)
  sqliteDb.prepare("UPDATE beneficiaries SET confirmed_onchain = 1, lifecycle_status = 'onchain_confirmed' WHERE id = 'b1'").run();
  block105Hash = "0x" + "cc".repeat(32);
  const r3 = await indexVaultLogBatch(db, rpc, { id: "v1", vault_address: VAULT, created_block: 100 }, now);
  assert.equal(r3.reorgDetected, true);
  assert.equal(r3.halted, false);
  assert.equal(sqliteDb.prepare("SELECT last_block_number FROM sync_cursors").get().last_block_number, 104);
  assert.equal(sqliteDb.prepare("SELECT confirmed_onchain, lifecycle_status FROM beneficiaries WHERE id = 'b1'").get().confirmed_onchain, 0);

  // Simulate deep reorg where NO ancestor matches -> halts cursor cleanly
  block104Hash = "0x" + "dd".repeat(32);
  sqliteDb.prepare("UPDATE sync_cursors SET last_block_hash = ?").run("0x" + "ee".repeat(32));
  const r4 = await indexVaultLogBatch(db, rpc, { id: "v1", vault_address: VAULT, created_block: 100 }, now);
  assert.equal(r4.reorgDetected, true);
  assert.equal(r4.halted, true);
  assert.equal(sqliteDb.prepare("SELECT halted, halt_reason FROM sync_cursors").get().halted, 1);
});

test("9, 12-14. RPC fallback retry, malformed response rejection, wrong-chain rejection, and exact 13-call sync budget", async () => {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec("PRAGMA foreign_keys = ON;");
  sqliteDb.exec(MIGRATION_SQL);
  seedVaultAndBenes(sqliteDb);
  const db = makeD1(sqliteDb);

  // Wrong chain (mainnet 0x38 = 56) rejected
  const wrongChainRpc = new BscTestnetRpcClient({
    primaryUrl: "https://rpc.test",
    fetcher: async () => new Response(JSON.stringify({ result: "0x38" })),
  });
  await assert.rejects(() => wrongChainRpc.assertChain97(), /chain mismatch/);

  // Malformed response rejected
  const malformedRpc = new BscTestnetRpcClient({
    primaryUrl: "https://rpc.test",
    fetcher: async () => new Response(JSON.stringify({ result: "not-hex" })),
  });
  await assert.rejects(() => malformedRpc.getBlockNumber(), /Malformed/);

  // Fallback retry succeeds when primary fails
  let primaryHit = false;
  const fallbackRpc = new BscTestnetRpcClient({
    primaryUrl: "https://primary.fail",
    fallbackUrl: "https://fallback.ok",
    fetcher: async (url) => {
      if (url.includes("primary")) {
        primaryHit = true;
        return new Response("down", { status: 502 });
      }
      return new Response(JSON.stringify({ result: "0x61" }));
    },
  });
  assert.equal(await fallbackRpc.assertChain97(), 97);
  assert.equal(primaryHit, true);

  // Concrete FamilyVault sync uses EXACTLY 13 required RPC calls (no redundant beneficiaryCount!)
  const calledSelectors = [];
  const syncRpc = new BscTestnetRpcClient({
    primaryUrl: "https://rpc.ok",
    maxCalls: 15,
    fetcher: async (_url, init) => {
      const req = JSON.parse(init.body);
      if (req.method === "eth_blockNumber") return new Response(JSON.stringify({ result: "0x" + (200).toString(16) }));
      if (req.method === "eth_getBlockByNumber") {
        return new Response(JSON.stringify({ result: { number: req.params[0], hash: "0x" + "12".repeat(32), timestamp: "0x694e0000" } }));
      }
      if (req.method === "eth_call") {
        const data = req.params[0].data;
        calledSelectors.push(data.slice(0, 10));
        // getBeneficiaries() selector = 0x3f83acff? Match dynamically by checking known length
        if (data === "0x" + eventTopic0("getBeneficiaries()").slice(2, 10)) {
          return new Response(JSON.stringify({ result: encodeAddrArrayReturn([B1, B2]) }));
        }
        if (data === "0x" + eventTopic0("reserveBps()").slice(2, 10)) {
          return new Response(JSON.stringify({ result: "0x" + padWord(7000n) }));
        }
        if (data === "0x" + eventTopic0("intervalSeconds()").slice(2, 10)) {
          return new Response(JSON.stringify({ result: "0x" + padWord(1_209_600n) }));
        }
        if (data === "0x" + eventTopic0("graceSeconds()").slice(2, 10)) {
          return new Response(JSON.stringify({ result: "0x" + padWord(604_800n) }));
        }
        if (data === "0x" + eventTopic0("status()").slice(2, 10)) {
          return new Response(JSON.stringify({ result: "0x" + padWord(1n) })); // Active
        }
        return new Response(JSON.stringify({ result: "0x" + padWord(0n) }));
      }
      throw new Error(`Unexpected ${req.method}`);
    },
  });

  const syncRes = await syncVaultFromChain(db, syncRpc, { id: "v1", vault_address: VAULT, owner_user_id: "u1" }, 1_766_000_100);
  assert.equal(syncRes.rpcCalls, SYNC_REQUIRED_RPC_CALLS);
  assert.equal(SYNC_REQUIRED_RPC_CALLS, 13);
  assert.equal(calledSelectors.includes("0x" + eventTopic0("beneficiaryCount()").slice(2, 10)), false);

  // Both beneficiaries matched on-chain & owner verified -> lifecycle_status promoted to 'active'
  const bRows = sqliteDb.prepare("SELECT confirmed_onchain, lifecycle_status FROM beneficiaries ORDER BY position").all();
  assert.equal(bRows[0].confirmed_onchain, 1);
  assert.equal(bRows[0].lifecycle_status, "active");
  assert.equal(bRows[1].confirmed_onchain, 1);
  assert.equal(bRows[1].lifecycle_status, "active");

  // Budget enforcement throws RpcBudgetExceededError
  const tightRpc = new BscTestnetRpcClient({
    primaryUrl: "https://rpc.ok",
    maxCalls: 1,
    fetcher: async () => new Response(JSON.stringify({ result: "0x61" })),
  });
  await tightRpc.assertChain97();
  await assert.rejects(() => tightRpc.getBlockNumber(), RpcBudgetExceededError);
});

test("Factory VaultCreated scanner: discovery, multi-vault batch, duplicate replay, cursor preservation, fallback, malformed/wrong-factory rejection, and atomic retry", async () => {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec("PRAGMA foreign_keys = ON;");
  sqliteDb.exec(MIGRATION_SQL);
  const db = makeD1(sqliteDb);
  const now = 1_766_001_000;

  const O1 = "0x4444444444444444444444444444444444444444";
  const V1 = "0x5555555555555555555555555555555555555555";
  const O2 = "0x6666666666666666666666666666666666666666";
  const V2 = "0x7777777777777777777777777777777777777777";

  const makeFactoryLog = (addr, owner, vault, idx, blockNum, txHex) => ({
    address: addr,
    topics: [TOPICS.VaultCreated, "0x" + padWord(owner), "0x" + padWord(vault), "0x" + padWord(BigInt(idx))],
    data: "0x",
    transactionHash: "0x" + txHex.repeat(32),
    logIndex: "0x0",
    blockNumber: "0x" + blockNum.toString(16),
    blockHash: "0x" + "99".repeat(32),
  });

  // Pre-seed an existing cursor for V1 to verify cursor preservation
  sqliteDb.prepare(
    "INSERT INTO sync_cursors (cursor_key, chain_id, last_block_number, last_block_hash, last_block_timestamp, halted, updated_at) VALUES (?, 97, 150650500, ?, ?, 0, ?)",
  ).run(`vault:${V1}`, "0x" + "88".repeat(32), now, now);

  // Batch with 2 valid confirmed VaultCreated events (primary RPC fails, fallback succeeds)
  let logsToReturn = [
    makeFactoryLog(FACTORY, O1, V1, 0, 150650100, "a1"),
    makeFactoryLog(FACTORY, O2, V2, 1, 150650102, "a2"),
  ];
  const rpc = new BscTestnetRpcClient({
    primaryUrl: "https://primary.down",
    fallbackUrl: "https://fallback.ok",
    maxCalls: 50,
    fetcher: async (url, init) => {
      if (url.includes("primary")) return new Response("err", { status: 503 });
      const req = JSON.parse(init.body);
      if (req.method === "eth_chainId") return new Response(JSON.stringify({ result: "0x61" }));
      if (req.method === "eth_blockNumber") return new Response(JSON.stringify({ result: "0x" + (150650120).toString(16) }));
      if (req.method === "eth_getBlockByNumber") {
        return new Response(JSON.stringify({ result: { number: req.params[0], hash: "0x" + "77".repeat(32), timestamp: "0x694e0100" } }));
      }
      if (req.method === "eth_getLogs") {
        return new Response(JSON.stringify({ result: logsToReturn }));
      }
      throw new Error(`Unexpected ${req.method}`);
    },
  });

  const r1 = await indexFactoryLogBatch(db, rpc, FACTORY, TOKEN, now);
  assert.equal(r1.eventsIndexed, 2);
  assert.equal(r1.vaultsDiscovered, 2);
  assert.equal(r1.toBlock, 150650114); // 150650120 - 6
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM vaults").get().c, 2);
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM blockchain_events WHERE event_name = 'VaultCreated'").get().c, 2);
  assert.equal(sqliteDb.prepare("SELECT last_block_number FROM sync_cursors WHERE cursor_key = 'factory:97'").get().last_block_number, 150650114);
  // Existing V1 cursor MUST NOT be overwritten
  assert.equal(sqliteDb.prepare("SELECT last_block_number FROM sync_cursors WHERE cursor_key = ?").get(`vault:${V1}`).last_block_number, 150650500);
  // New V2 cursor seeded at blockNumber - 1
  assert.equal(sqliteDb.prepare("SELECT last_block_number FROM sync_cursors WHERE cursor_key = ?").get(`vault:${V2}`).last_block_number, 150650101);

  // Duplicate replay produces zero duplicate vaults or events
  sqliteDb.prepare("UPDATE sync_cursors SET last_block_number = 150650099 WHERE cursor_key = 'factory:97'").run();
  const rDup = await indexFactoryLogBatch(db, rpc, FACTORY, TOKEN, now);
  assert.equal(rDup.eventsIndexed, 2);
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM vaults").get().c, 2);
  assert.equal(sqliteDb.prepare("SELECT COUNT(*) AS c FROM blockchain_events WHERE event_name = 'VaultCreated'").get().c, 2);

  // Wrong Factory address log MUST throw and MUST NOT advance cursor
  sqliteDb.prepare("UPDATE sync_cursors SET last_block_number = 150650099 WHERE cursor_key = 'factory:97'").run();
  logsToReturn = [makeFactoryLog("0x9999999999999999999999999999999999999999", O1, V1, 0, 150650105, "b1")];
  await assert.rejects(() => indexFactoryLogBatch(db, rpc, FACTORY, TOKEN, now), /Unexpected Factory log address/);
  assert.equal(sqliteDb.prepare("SELECT last_block_number FROM sync_cursors WHERE cursor_key = 'factory:97'").get().last_block_number, 150650099);

  // Malformed VaultCreated log MUST throw and MUST NOT advance cursor
  logsToReturn = [{ ...makeFactoryLog(FACTORY, O1, V1, 0, 150650105, "b2"), topics: [TOPICS.VaultCreated] }];
  await assert.rejects(() => indexFactoryLogBatch(db, rpc, FACTORY, TOKEN, now), /Invalid VaultCreated topics/);
  assert.equal(sqliteDb.prepare("SELECT last_block_number FROM sync_cursors WHERE cursor_key = 'factory:97'").get().last_block_number, 150650099);

  // Wrong chain RPC MUST throw
  const badChainRpc = new BscTestnetRpcClient({
    primaryUrl: "https://badchain.test",
    fetcher: async () => new Response(JSON.stringify({ result: "0x38" })),
  });
  await assert.rejects(() => indexFactoryLogBatch(db, badChainRpc, FACTORY, TOKEN, now), /chain mismatch/);

  // Simulated interrupted DB batch persistence MUST NOT advance factory:97 cursor
  logsToReturn = [makeFactoryLog(FACTORY, O1, V1, 0, 150650105, "c1")];
  const failingDb = {
    ...db,
    async batch() { throw new Error("simulated-d1-crash"); },
  };
  await assert.rejects(() => indexFactoryLogBatch(failingDb, rpc, FACTORY, TOKEN, now), /simulated-d1-crash/);
  assert.equal(sqliteDb.prepare("SELECT last_block_number FROM sync_cursors WHERE cursor_key = 'factory:97'").get().last_block_number, 150650099);
});
