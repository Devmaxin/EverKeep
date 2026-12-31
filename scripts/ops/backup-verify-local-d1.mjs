import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Local D1/SQLite Backup, SHA-256 Integrity Verification & Isolated Restore Test.
 * NEVER touches production Cloudflare D1 databases.
 */
export function runLocalBackupAndRestoreVerify({
  sourceDbPath,
  backupDir,
  expectedTableCount = 26,
}) {
  if (!fs.existsSync(sourceDbPath)) {
    throw new Error(`Source DB not found: ${sourceDbPath}`);
  }
  fs.mkdirSync(backupDir, { recursive: true });

  const originalHashBefore = crypto.createHash("sha256").update(fs.readFileSync(sourceDbPath)).digest("hex");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const exportPath = path.join(backupDir, `everkeep-local-backup-${stamp}.sqlite`);
  const restorePath = path.join(backupDir, `everkeep-local-restore-${stamp}.sqlite`);

  // 1. Export local database using SQLite VACUUM INTO (consistent snapshot).
  const srcDb = new DatabaseSync(sourceDbPath, { readOnly: true });
  try {
    srcDb.exec(`VACUUM INTO '${exportPath.replace(/'/g, "''")}'`);
  } finally {
    srcDb.close();
  }

  // 2. Calculate SHA-256 hash of the exported backup.
  const exportBytes = fs.readFileSync(exportPath);
  const exportSha256 = crypto.createHash("sha256").update(exportBytes).digest("hex");
  fs.writeFileSync(`${exportPath}.sha256`, `${exportSha256}  ${path.basename(exportPath)}\n`, "utf8");

  // 3. Verify export integrity.
  const verifyDb = new DatabaseSync(exportPath, { readOnly: true });
  let integrityCheck;
  try {
    integrityCheck = verifyDb.prepare("PRAGMA integrity_check").get()?.integrity_check;
  } finally {
    verifyDb.close();
  }
  if (integrityCheck !== "ok") {
    throw new Error(`Backup integrity check failed: ${String(integrityCheck)}`);
  }

  // 4. Restore into a separate disposable local database and verify SHA-256 match.
  fs.copyFileSync(exportPath, restorePath);
  const restoreSha256 = crypto.createHash("sha256").update(fs.readFileSync(restorePath)).digest("hex");
  if (restoreSha256 !== exportSha256) {
    throw new Error("Restored database hash mismatch");
  }

  // 5–6. Verify schema tables and representative record counts.
  const restoredDb = new DatabaseSync(restorePath, { readOnly: true });
  let tableCount = 0;
  let sampleCounts = {};
  try {
    const tables = restoredDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all();
    tableCount = tables.length;
    if (tableCount !== expectedTableCount) {
      throw new Error(`Expected ${expectedTableCount} tables, found ${tableCount}`);
    }
    for (const tbl of ["users", "vaults", "background_jobs", "notification_attempts", "relayer_transactions", "blockchain_events"]) {
      const r = restoredDb.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get();
      sampleCounts[tbl] = Number(r?.c ?? 0);
    }
  } finally {
    restoredDb.close();
  }

  // 7. Confirm original local database remained completely untouched.
  const originalHashAfter = crypto.createHash("sha256").update(fs.readFileSync(sourceDbPath)).digest("hex");
  if (originalHashAfter !== originalHashBefore) {
    throw new Error("Original database hash changed during backup verification!");
  }

  return {
    ok: true,
    exportPath,
    restorePath,
    exportSha256,
    restoreSha256,
    integrityCheck,
    tableCount,
    sampleCounts,
    originalUnchanged: true,
    originalSha256: originalHashAfter,
  };
}

// CLI execution when invoked directly.
if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/")}`) {
  const src = process.argv[2];
  const dir = process.argv[3];
  if (!src || !dir) {
    console.error("Usage: node scripts/ops/backup-verify-local-d1.mjs <sourceDbPath> <backupDir>");
    process.exit(1);
  }
  const result = runLocalBackupAndRestoreVerify({ sourceDbPath: src, backupDir: dir });
  console.log(JSON.stringify(result, null, 2));
}
