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
  fs.readFileSync(path.resolve(__dirname, "..", "drizzle", "0001_notification_read_and_delivery.sql"), "utf8");

const OUT_DIR = path.resolve(__dirname, ".tmp-b3-9b-bundle");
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

function seedFixture(opts = {}) {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec("PRAGMA foreign_keys = ON;");
  sqliteDb.exec(MIGRATION_SQL);
  const db = makeD1(sqliteDb);
  const now = Math.floor(Date.now() / 1000);
  const userId = crypto.randomUUID();
  const vaultId = crypto.randomUUID();
  const ownerAddr = Wallet.createRandom().address.toLowerCase();
  const vaultAddr = Wallet.createRandom().address.toLowerCase();
  const b0 = Wallet.createRandom().address.toLowerCase();
  const b1 = Wallet.createRandom().address.toLowerCase();

  sqliteDb
    .prepare(
      `INSERT INTO users (id, wallet_address, email_verified_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(userId, ownerAddr, opts.ownerVerified ? now : null, now, now);

  sqliteDb
    .prepare(
      `INSERT INTO vaults (id, chain_id, owner_user_id, vault_address, factory_address, token_address,
         status, reserve_bps, interval_seconds, grace_seconds, created_block, last_synced_block, created_at, updated_at)
       VALUES (?, 97, ?, ?, '0x30a904308e8bd903e236e93b4e09342b0a09d08f', '0xbd875fbc6048461f703691793049da082cef9e78', 'created', 7000, 1209600, 604800, 150955420, 150955420, ?, ?)`,
    )
    .run(vaultId, userId, vaultAddr, now, now);

  const insertBene = (pos, wallet, emailVerified, walletBound, lifecycle, isActive = 1) => {
    const id = crypto.randomUUID();
    sqliteDb
      .prepare(
        `INSERT INTO beneficiaries (id, vault_id, wallet_address, position,
           email_ciphertext, email_iv, email_tag, email_hmac, email_key_version, hmac_key_version,
           email_verified_at, wallet_bound_at, lifecycle_status, is_active, confirmed_onchain, created_at, updated_at)
         VALUES (?, ?, ?, ?, X'01', X'0102030405060708090a0b0c', X'0102030405060708090a0b0c0d0e0f10', ?, 1, 1,
           ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(id, vaultId, wallet, pos, "aa".repeat(32), emailVerified ? now : null, walletBound ? now : null, lifecycle, isActive, now, now);
    return id;
  };

  return { sqliteDb, db, now, userId, vaultId, b0, b1, insertBene };
}

test("B3.13: positional match advances to onchain_confirmed and readyToActivate=true without email verification or wallet binding", async () => {
  const { sqliteDb, db, now, vaultId, b0, b1, insertBene } = seedFixture({ ownerVerified: false });
  const id0 = insertBene(0, b0, false, false, "email_pending");
  const id1 = insertBene(1, b1, false, false, "email_pending");

  const activeRows = sqliteDb
    .prepare("SELECT id, wallet_address, position, email_verified_at, wallet_bound_at, lifecycle_status FROM beneficiaries WHERE vault_id = ? AND is_active = 1")
    .all(vaultId);

  // Use mixed-case on-chain addresses to verify case-insensitive normalization
  const stmts = buildBeneficiaryConfirmationStatements(
    db,
    vaultId,
    "created",
    false,
    [b0.toUpperCase().replace("0X", "0x"), b1.toUpperCase().replace("0X", "0x")],
    activeRows,
    now,
  );
  await db.batch(stmts);

  // Repeated sync idempotency
  await db.batch(buildBeneficiaryConfirmationStatements(db, vaultId, "created", false, [b0, b1], activeRows, now + 1));

  const r0 = sqliteDb.prepare("SELECT confirmed_onchain, lifecycle_status FROM beneficiaries WHERE id = ?").get(id0);
  const r1 = sqliteDb.prepare("SELECT confirmed_onchain, lifecycle_status FROM beneficiaries WHERE id = ?").get(id1);
  assert.equal(r0.confirmed_onchain, 1);
  assert.equal(r1.confirmed_onchain, 1);
  assert.equal(r0.lifecycle_status, "onchain_confirmed");
  assert.equal(r1.lifecycle_status, "onchain_confirmed");

  // Confirm /api/v1/vaults/mine/readiness allows activation without owner/beneficiary email verification or wallet binding
  const env = { DB: db, CHAIN_ID: "97", ENVIRONMENT: "local" };
  const sessionToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(sessionToken).digest("hex");
  const userRow = sqliteDb.prepare("SELECT id, wallet_address FROM users LIMIT 1").get();
  sqliteDb
    .prepare("INSERT INTO auth_sessions (id, user_id, token_hash, csrf_token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), userRow.id, tokenHash, "cc".repeat(32), now + 3600, now);

  const readinessRes = await app.fetch(
    new Request("http://127.0.0.1:5173/api/v1/vaults/mine/readiness", {
      headers: { Cookie: `ek_session=${sessionToken}` },
    }),
    env,
    { waitUntil() {}, passThroughOnException() {} },
  );
  assert.equal(readinessRes.status, 200);
  const readiness = await readinessRes.json();
  assert.equal(readiness.ownerEmailVerified, false);
  assert.equal(readiness.allBeneficiaryEmailsVerified, false);
  assert.equal(readiness.allBeneficiaryWalletsBound, false);
  assert.equal(readiness.allBeneficiariesConfirmedOnchain, true);
  assert.equal(readiness.readyToActivate, true);

  // Blocked when beneficiary slot confirmation is missing
  sqliteDb.prepare("UPDATE beneficiaries SET confirmed_onchain = 0 WHERE id = ?").run(id1);
  const readinessUnconfirmed = await (
    await app.fetch(
      new Request("http://127.0.0.1:5173/api/v1/vaults/mine/readiness", {
        headers: { Cookie: `ek_session=${sessionToken}` },
      }),
      env,
      { waitUntil() {}, passThroughOnException() {} },
    )
  ).json();
  assert.equal(readinessUnconfirmed.allBeneficiariesConfirmedOnchain, false);
  assert.equal(readinessUnconfirmed.readyToActivate, false);

  // Blocked when no active beneficiaries exist
  sqliteDb.prepare("UPDATE beneficiaries SET is_active = 0, lifecycle_status = 'removed' WHERE vault_id = ?").run(vaultId);
  const readinessEmpty = await (
    await app.fetch(
      new Request("http://127.0.0.1:5173/api/v1/vaults/mine/readiness", {
        headers: { Cookie: `ek_session=${sessionToken}` },
      }),
      env,
      { waitUntil() {}, passThroughOnException() {} },
    )
  ).json();
  assert.equal(readinessEmpty.beneficiariesCount, 0);
  assert.equal(readinessEmpty.readyToActivate, false);
});

test("B3.9B: wallet-bound + email-verified + matched sets onchain_confirmed; positional mismatch, missing slot, removal/reorg clear confirmed_onchain", async () => {
  const { sqliteDb, db, now, vaultId, b0, b1, insertBene } = seedFixture({ ownerVerified: true });
  const id0 = insertBene(0, b0, true, true, "wallet_bound");
  const id1 = insertBene(1, b1, true, true, "wallet_bound");
  const idRemoved = insertBene(2, Wallet.createRandom().address.toLowerCase(), true, true, "removed", 0);

  const loadActive = () =>
    sqliteDb
      .prepare("SELECT id, wallet_address, position, email_verified_at, wallet_bound_at, lifecycle_status FROM beneficiaries WHERE vault_id = ? AND is_active = 1")
      .all(vaultId);

  // Valid ordered match -> both onchain_confirmed
  await db.batch(buildBeneficiaryConfirmationStatements(db, vaultId, "created", true, [b0, b1], loadActive(), now));
  assert.equal(sqliteDb.prepare("SELECT confirmed_onchain FROM beneficiaries WHERE id = ?").get(id0).confirmed_onchain, 1);
  assert.equal(sqliteDb.prepare("SELECT lifecycle_status FROM beneficiaries WHERE id = ?").get(id0).lifecycle_status, "onchain_confirmed");
  assert.equal(sqliteDb.prepare("SELECT confirmed_onchain FROM beneficiaries WHERE id = ?").get(id1).confirmed_onchain, 1);
  assert.equal(sqliteDb.prepare("SELECT confirmed_onchain FROM beneficiaries WHERE id = ?").get(idRemoved).confirmed_onchain, 0);

  // Swapped positions -> mismatch clears both to 0 and falls back to wallet_bound
  await db.batch(buildBeneficiaryConfirmationStatements(db, vaultId, "created", true, [b1, b0], loadActive(), now + 1));
  assert.equal(sqliteDb.prepare("SELECT confirmed_onchain FROM beneficiaries WHERE id = ?").get(id0).confirmed_onchain, 0);
  assert.equal(sqliteDb.prepare("SELECT lifecycle_status FROM beneficiaries WHERE id = ?").get(id0).lifecycle_status, "wallet_bound");
  assert.equal(sqliteDb.prepare("SELECT confirmed_onchain FROM beneficiaries WHERE id = ?").get(id1).confirmed_onchain, 0);

  // Missing slot / reorg reverting to empty array -> clears to 0
  await db.batch(buildBeneficiaryConfirmationStatements(db, vaultId, "created", true, [b0], loadActive(), now + 2));
  assert.equal(sqliteDb.prepare("SELECT confirmed_onchain FROM beneficiaries WHERE id = ?").get(id0).confirmed_onchain, 1);
  assert.equal(sqliteDb.prepare("SELECT confirmed_onchain FROM beneficiaries WHERE id = ?").get(id1).confirmed_onchain, 0);
});
