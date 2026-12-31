import type { Env } from "../env";
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  computeEmailHmac,
  emailAad,
  getVersionedKeyHex,
  normalizeBlob,
  verifTokenAad,
} from "./envelope";

export type RotationKeyClass =
  | "email_enc"
  | "verif_token_enc"
  | "email_hmac"
  | "checkin_enc"
  | "relayer_tx_enc";

export interface RotationBatchResult {
  scanned: number;
  migrated: number;
  skippedStale: number;
  quarantined: number;
}

async function quarantineRecord(
  db: D1Database,
  keyClass: RotationKeyClass,
  tableName: string,
  recordId: string,
  keyVersion: number,
  errorCode: string,
  nowSec: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO key_rotation_quarantine (id, key_class, table_name, record_id, key_version, error_code, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT (key_class, table_name, record_id) DO NOTHING`,
    )
    .bind(crypto.randomUUID(), keyClass, tableName, recordId, keyVersion, errorCode, nowSec)
    .run();
}

/**
 * Optimistic-concurrency AES-256-GCM rotation for `users` or `beneficiaries` (`email_enc`).
 * Skips NULL and quarantined rows. Zero-row updates (stale snapshots) are NOT quarantined
 * and MUST trigger rereading on the next pass rather than blind retry.
 */
export async function rotateEmailEncBatch(
  db: D1Database,
  env: Env,
  table: "users" | "beneficiaries",
  targetVersion: number,
  nowSec: number,
  limit = 50,
): Promise<RotationBatchResult> {
  const rows = await db
    .prepare(
      `SELECT id, email_ciphertext, email_iv, email_tag, email_key_version
       FROM ${table}
       WHERE email_ciphertext IS NOT NULL
         AND email_key_version < ?1
         AND NOT EXISTS (
           SELECT 1 FROM key_rotation_quarantine q
           WHERE q.key_class = 'email_enc' AND q.table_name = ?2
             AND q.record_id = ${table}.id AND q.resolved_at IS NULL
         )
       ORDER BY id LIMIT ?3`,
    )
    .bind(targetVersion, table, limit)
    .all<{
      id: string;
      email_ciphertext: unknown;
      email_iv: unknown;
      email_tag: unknown;
      email_key_version: number;
    }>();

  const targetKeyHex = getVersionedKeyHex(env, "EMAIL_ENCRYPTION_KEY_V", targetVersion);
  const result: RotationBatchResult = { scanned: rows.results.length, migrated: 0, skippedStale: 0, quarantined: 0 };

  for (const row of rows.results) {
    try {
      const origCt = normalizeBlob(row.email_ciphertext);
      const origIv = normalizeBlob(row.email_iv);
      const origTag = normalizeBlob(row.email_tag);
      const oldKeyHex = getVersionedKeyHex(env, "EMAIL_ENCRYPTION_KEY_V", row.email_key_version);
      const plaintext = await aesGcmDecrypt(
        oldKeyHex,
        origCt,
        origIv,
        origTag,
        emailAad(table, row.id, row.email_key_version),
      );
      const next = await aesGcmEncrypt(targetKeyHex, plaintext, emailAad(table, row.id, targetVersion));

      const upd = await db
        .prepare(
          `UPDATE ${table}
           SET email_ciphertext = ?1, email_iv = ?2, email_tag = ?3, email_key_version = ?4, updated_at = ?5
           WHERE id = ?6
             AND email_ciphertext = ?7
             AND email_iv = ?8
             AND email_tag = ?9
             AND email_key_version = ?10`,
        )
        .bind(
          next.ciphertext,
          next.iv,
          next.tag,
          targetVersion,
          nowSec,
          row.id,
          origCt,
          origIv,
          origTag,
          row.email_key_version,
        )
        .run();

      if ((upd.meta?.changes ?? 0) === 1) {
        result.migrated += 1;
      } else {
        result.skippedStale += 1;
      }
    } catch {
      await quarantineRecord(db, "email_enc", table, row.id, row.email_key_version, "DECRYPT_OR_AUTH_FAIL", nowSec);
      result.quarantined += 1;
    }
  }

  return result;
}

/**
 * Optimistic-concurrency AES-256-GCM rotation for `owner_email_verifications` or
 * `beneficiary_email_verifications` (`verif_token_enc`).
 */
export async function rotateVerifTokenEncBatch(
  db: D1Database,
  env: Env,
  table: "owner_email_verifications" | "beneficiary_email_verifications",
  targetVersion: number,
  nowSec: number,
  limit = 50,
): Promise<RotationBatchResult> {
  const subjectCol = table === "owner_email_verifications" ? "user_id" : "beneficiary_id";
  const rows = await db
    .prepare(
      `SELECT id, ${subjectCol} AS subject_id,
              delivery_token_ciphertext, delivery_token_iv, delivery_token_tag, delivery_token_enc_key_version
       FROM ${table}
       WHERE delivery_token_ciphertext IS NOT NULL
         AND delivery_token_wiped_at IS NULL
         AND consumed_at IS NULL
         AND invalidated_at IS NULL
         AND expires_at > ?2
         AND delivery_token_enc_key_version < ?1
         AND NOT EXISTS (
           SELECT 1 FROM key_rotation_quarantine q
           WHERE q.key_class = 'verif_token_enc' AND q.table_name = ?3
             AND q.record_id = ${table}.id AND q.resolved_at IS NULL
         )
       ORDER BY id LIMIT ?4`,
    )
    .bind(targetVersion, nowSec, table, limit)
    .all<{
      id: string;
      subject_id: string;
      delivery_token_ciphertext: unknown;
      delivery_token_iv: unknown;
      delivery_token_tag: unknown;
      delivery_token_enc_key_version: number;
    }>();

  const targetKeyHex = getVersionedKeyHex(env, "VERIF_TOKEN_ENC_KEY_V", targetVersion);
  const result: RotationBatchResult = { scanned: rows.results.length, migrated: 0, skippedStale: 0, quarantined: 0 };

  for (const row of rows.results) {
    try {
      const origCt = normalizeBlob(row.delivery_token_ciphertext);
      const origIv = normalizeBlob(row.delivery_token_iv);
      const origTag = normalizeBlob(row.delivery_token_tag);
      const oldKeyHex = getVersionedKeyHex(env, "VERIF_TOKEN_ENC_KEY_V", row.delivery_token_enc_key_version);
      const plaintext = await aesGcmDecrypt(
        oldKeyHex,
        origCt,
        origIv,
        origTag,
        verifTokenAad(table, row.id, row.subject_id, row.delivery_token_enc_key_version),
      );
      const next = await aesGcmEncrypt(
        targetKeyHex,
        plaintext,
        verifTokenAad(table, row.id, row.subject_id, targetVersion),
      );

      const upd = await db
        .prepare(
          `UPDATE ${table}
           SET delivery_token_ciphertext = ?1, delivery_token_iv = ?2, delivery_token_tag = ?3, delivery_token_enc_key_version = ?4
           WHERE id = ?5
             AND delivery_token_ciphertext = ?6
             AND delivery_token_iv = ?7
             AND delivery_token_tag = ?8
             AND delivery_token_enc_key_version = ?9
             AND delivery_token_wiped_at IS NULL
             AND consumed_at IS NULL
             AND invalidated_at IS NULL
             AND expires_at > ?10`,
        )
        .bind(
          next.ciphertext,
          next.iv,
          next.tag,
          targetVersion,
          row.id,
          origCt,
          origIv,
          origTag,
          row.delivery_token_enc_key_version,
          nowSec,
        )
        .run();

      if ((upd.meta?.changes ?? 0) === 1) {
        result.migrated += 1;
      } else {
        result.skippedStale += 1;
      }
    } catch {
      await quarantineRecord(
        db,
        "verif_token_enc",
        table,
        row.id,
        row.delivery_token_enc_key_version,
        "DECRYPT_OR_AUTH_FAIL",
        nowSec,
      );
      result.quarantined += 1;
    }
  }

  return result;
}

/**
 * Terminal wipe sweep for expired verification delivery tokens.
 */
export async function sweepExpiredVerificationTokens(db: D1Database, nowSec: number): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE owner_email_verifications
         SET delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL,
             delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
         WHERE expires_at <= ?1
           AND (delivery_token_ciphertext IS NOT NULL OR delivery_token_iv IS NOT NULL OR delivery_token_tag IS NOT NULL OR delivery_token_wiped_at IS NULL)`,
      )
      .bind(nowSec),
    db
      .prepare(
        `UPDATE beneficiary_email_verifications
         SET delivery_token_ciphertext = NULL, delivery_token_iv = NULL, delivery_token_tag = NULL,
             delivery_token_wiped_at = COALESCE(delivery_token_wiped_at, ?1)
         WHERE expires_at <= ?1
           AND (delivery_token_ciphertext IS NOT NULL OR delivery_token_iv IS NOT NULL OR delivery_token_tag IS NOT NULL OR delivery_token_wiped_at IS NULL)`,
      )
      .bind(nowSec),
  ]);
}

/**
 * Atomic parent + open dependent HMAC snapshot migration matching STAGE_2_SECURITY_DESIGN.md Section 3.
 */
export async function rotateEmailHmacBatch(
  db: D1Database,
  env: Env,
  table: "users" | "beneficiaries",
  targetVersion: number,
  nowSec: number,
  limit = 50,
): Promise<RotationBatchResult> {
  const rows = await db
    .prepare(
      `SELECT id, email_ciphertext, email_iv, email_tag, email_hmac, email_key_version, hmac_key_version
       FROM ${table}
       WHERE email_hmac IS NOT NULL
         AND email_ciphertext IS NOT NULL
         AND hmac_key_version < ?1
         AND NOT EXISTS (
           SELECT 1 FROM key_rotation_quarantine q
           WHERE q.key_class = 'email_hmac' AND q.table_name = ?2
             AND q.record_id = ${table}.id AND q.resolved_at IS NULL
         )
       ORDER BY id LIMIT ?3`,
    )
    .bind(targetVersion, table, limit)
    .all<{
      id: string;
      email_ciphertext: unknown;
      email_iv: unknown;
      email_tag: unknown;
      email_hmac: string;
      email_key_version: number;
      hmac_key_version: number;
    }>();

  const result: RotationBatchResult = { scanned: rows.results.length, migrated: 0, skippedStale: 0, quarantined: 0 };

  for (const row of rows.results) {
    try {
      const origCt = normalizeBlob(row.email_ciphertext);
      const origIv = normalizeBlob(row.email_iv);
      const origTag = normalizeBlob(row.email_tag);
      const emailKeyHex = getVersionedKeyHex(env, "EMAIL_ENCRYPTION_KEY_V", row.email_key_version);
      const emailPlain = await aesGcmDecrypt(
        emailKeyHex,
        origCt,
        origIv,
        origTag,
        emailAad(table, row.id, row.email_key_version),
      );
      const newHmac = await computeEmailHmac(env, emailPlain, targetVersion);

      const stmts: D1PreparedStatement[] = [
        db
          .prepare(
            `UPDATE ${table}
             SET email_hmac = ?1, hmac_key_version = ?2, updated_at = ?3
             WHERE id = ?4
               AND email_hmac = ?5
               AND email_ciphertext = ?6
               AND email_iv = ?7
               AND email_tag = ?8
               AND email_key_version = ?9
               AND hmac_key_version = ?10`,
          )
          .bind(
            newHmac,
            targetVersion,
            nowSec,
            row.id,
            row.email_hmac,
            origCt,
            origIv,
            origTag,
            row.email_key_version,
            row.hmac_key_version,
          ),
      ];

      if (table === "users") {
        stmts.push(
          db
            .prepare(
              `UPDATE owner_email_verifications
               SET email_hmac = ?1, hmac_key_version = ?2
               WHERE user_id = ?3
                 AND email_hmac = ?4
                 AND hmac_key_version = ?5
                 AND consumed_at IS NULL
                 AND invalidated_at IS NULL
                 AND expires_at > ?6
                 AND EXISTS (
                   SELECT 1 FROM users u
                   WHERE u.id = ?3 AND u.email_hmac = ?1 AND u.hmac_key_version = ?2 AND u.email_ciphertext = ?7
                 )`,
            )
            .bind(newHmac, targetVersion, row.id, row.email_hmac, row.hmac_key_version, nowSec, origCt),
        );
      } else {
        stmts.push(
          db
            .prepare(
              `UPDATE beneficiary_email_verifications
               SET email_hmac = ?1, hmac_key_version = ?2
               WHERE beneficiary_id = ?3
                 AND email_hmac = ?4
                 AND hmac_key_version = ?5
                 AND consumed_at IS NULL
                 AND invalidated_at IS NULL
                 AND expires_at > ?6
                 AND EXISTS (
                   SELECT 1 FROM beneficiaries b
                   WHERE b.id = ?3 AND b.email_hmac = ?1 AND b.hmac_key_version = ?2 AND b.email_ciphertext = ?7
                 )`,
            )
            .bind(newHmac, targetVersion, row.id, row.email_hmac, row.hmac_key_version, nowSec, origCt),
          db
            .prepare(
              `UPDATE beneficiary_wallet_challenges
               SET email_hmac = ?1, hmac_key_version = ?2
               WHERE beneficiary_id = ?3
                 AND email_hmac = ?4
                 AND hmac_key_version = ?5
                 AND verified_at IS NULL
                 AND invalidated_at IS NULL
                 AND expires_at > ?6
                 AND EXISTS (
                   SELECT 1 FROM beneficiaries b
                   WHERE b.id = ?3 AND b.email_hmac = ?1 AND b.hmac_key_version = ?2 AND b.email_ciphertext = ?7
                 )`,
            )
            .bind(newHmac, targetVersion, row.id, row.email_hmac, row.hmac_key_version, nowSec, origCt),
        );
      }

      const batchRes = await db.batch(stmts);
      if ((batchRes[0]?.meta?.changes ?? 0) === 1) {
        result.migrated += 1;
      } else {
        result.skippedStale += 1;
      }
    } catch {
      await quarantineRecord(db, "email_hmac", table, row.id, row.hmac_key_version, "HMAC_ROTATION_FAIL", nowSec);
      result.quarantined += 1;
    }
  }

  return result;
}

/**
 * Checks whether an old key version (`< targetVersion`) can be safely retired.
 */
export async function checkKeyRetirementReady(
  db: D1Database,
  keyClass: RotationKeyClass,
  targetVersion: number,
  nowSec: number,
): Promise<{ ready: boolean; blockers: Record<string, number> }> {
  const count = async (sql: string, ...args: unknown[]) => {
    const r = await db.prepare(sql).bind(...args).first<{ c: number }>();
    return Number(r?.c ?? 0);
  };

  const blockers: Record<string, number> = {};

  if (keyClass === "email_enc") {
    blockers.users_old = await count(
      "SELECT COUNT(*) AS c FROM users WHERE email_ciphertext IS NOT NULL AND email_key_version < ?1",
      targetVersion,
    );
    blockers.beneficiaries_old = await count(
      "SELECT COUNT(*) AS c FROM beneficiaries WHERE email_ciphertext IS NOT NULL AND email_key_version < ?1",
      targetVersion,
    );
    blockers.users_anomaly = await count(
      "SELECT COUNT(*) AS c FROM users WHERE email_hmac IS NOT NULL AND email_ciphertext IS NULL",
    );
    blockers.beneficiaries_anomaly = await count(
      "SELECT COUNT(*) AS c FROM beneficiaries WHERE email_hmac IS NOT NULL AND email_ciphertext IS NULL",
    );
  } else if (keyClass === "verif_token_enc") {
    blockers.owner_active_old = await count(
      "SELECT COUNT(*) AS c FROM owner_email_verifications WHERE delivery_token_ciphertext IS NOT NULL AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > ?2 AND delivery_token_enc_key_version < ?1",
      targetVersion,
      nowSec,
    );
    blockers.bene_active_old = await count(
      "SELECT COUNT(*) AS c FROM beneficiary_email_verifications WHERE delivery_token_ciphertext IS NOT NULL AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > ?2 AND delivery_token_enc_key_version < ?1",
      targetVersion,
      nowSec,
    );
    blockers.owner_unwiped_terminal = await count(
      "SELECT COUNT(*) AS c FROM owner_email_verifications WHERE (delivery_token_ciphertext IS NOT NULL OR delivery_token_iv IS NOT NULL OR delivery_token_tag IS NOT NULL OR delivery_token_wiped_at IS NULL) AND (consumed_at IS NOT NULL OR invalidated_at IS NOT NULL OR expires_at <= ?1)",
      nowSec,
    );
    blockers.bene_unwiped_terminal = await count(
      "SELECT COUNT(*) AS c FROM beneficiary_email_verifications WHERE (delivery_token_ciphertext IS NOT NULL OR delivery_token_iv IS NOT NULL OR delivery_token_tag IS NOT NULL OR delivery_token_wiped_at IS NULL) AND (consumed_at IS NOT NULL OR invalidated_at IS NOT NULL OR expires_at <= ?1)",
      nowSec,
    );
  } else if (keyClass === "email_hmac") {
    blockers.users_old = await count(
      "SELECT COUNT(*) AS c FROM users WHERE email_hmac IS NOT NULL AND hmac_key_version < ?1",
      targetVersion,
    );
    blockers.beneficiaries_old = await count(
      "SELECT COUNT(*) AS c FROM beneficiaries WHERE email_hmac IS NOT NULL AND hmac_key_version < ?1",
      targetVersion,
    );
    blockers.owner_verif_old = await count(
      "SELECT COUNT(*) AS c FROM owner_email_verifications WHERE email_hmac IS NOT NULL AND hmac_key_version < ?1",
      targetVersion,
    );
    blockers.bene_verif_old = await count(
      "SELECT COUNT(*) AS c FROM beneficiary_email_verifications WHERE email_hmac IS NOT NULL AND hmac_key_version < ?1",
      targetVersion,
    );
    blockers.bene_challenge_old = await count(
      "SELECT COUNT(*) AS c FROM beneficiary_wallet_challenges WHERE email_hmac IS NOT NULL AND hmac_key_version < ?1",
      targetVersion,
    );
    blockers.notif_old = await count(
      "SELECT COUNT(*) AS c FROM notification_attempts WHERE recipient_hmac IS NOT NULL AND hmac_key_version < ?1",
      targetVersion,
    );
  } else if (keyClass === "checkin_enc") {
    blockers.checkin_active_old = await count(
      "SELECT COUNT(*) AS c FROM signed_checkin_requests WHERE sig_ciphertext IS NOT NULL AND status = 'active' AND encryption_key_version < ?1",
      targetVersion,
    );
    blockers.checkin_unwiped_terminal = await count(
      "SELECT COUNT(*) AS c FROM signed_checkin_requests WHERE (sig_ciphertext IS NOT NULL OR sig_iv IS NOT NULL OR sig_tag IS NOT NULL OR wiped_at IS NULL) AND status IN ('consumed','expired','superseded','invalidated')",
    );
  } else if (keyClass === "relayer_tx_enc") {
    blockers.relayer_tx_active_old = await count(
      "SELECT COUNT(*) AS c FROM relayer_transactions WHERE raw_tx_ciphertext IS NOT NULL AND status IN ('signed','broadcasting','submitted') AND encryption_key_version < ?1",
      targetVersion,
    );
    blockers.relayer_tx_unwiped_terminal = await count(
      "SELECT COUNT(*) AS c FROM relayer_transactions WHERE (raw_tx_ciphertext IS NOT NULL OR raw_tx_iv IS NOT NULL OR raw_tx_tag IS NOT NULL OR wiped_at IS NULL) AND status IN ('confirmed','failed','replaced','superseded')",
    );
  }

  blockers.unresolved_quarantine = await count(
    "SELECT COUNT(*) AS c FROM key_rotation_quarantine WHERE key_class = ?1 AND key_version < ?2 AND resolved_at IS NULL",
    keyClass,
    targetVersion,
  );

  const ready = Object.values(blockers).every((v) => v === 0);
  return { ready, blockers };
}
