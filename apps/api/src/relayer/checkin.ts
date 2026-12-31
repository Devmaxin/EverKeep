import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { constantTimeEqual } from "../auth/crypto";
import { aesGcmDecrypt, aesGcmEncrypt, getVersionedKeyHex, normalizeBlob } from "../crypto/envelope";
import type { RotationBatchResult } from "../crypto/rotation";
import { EXPECTED_CHAIN_ID, type Env } from "../env";

const encoder = new TextEncoder();

export const MAX_CHECK_IN_SIG_LIFETIME_SECONDS = 900; // 15 minutes
export const EIP712_DOMAIN_NAME = "EverkeepFamilyVault";
export const EIP712_DOMAIN_VERSION = "1";

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function pad32(hexOrBig: string | bigint): string {
  const clean = (typeof hexOrBig === "bigint" ? hexOrBig.toString(16) : hexOrBig.replace(/^0x/i, "")).toLowerCase();
  return clean.padStart(64, "0");
}

function keccakHex(utf8: string): string {
  return "0x" + bytesToHex(keccak_256(encoder.encode(utf8)));
}

function keccakBytes(hex: string): Uint8Array {
  return keccak_256(hexToBytes(hex));
}

export const EIP712_DOMAIN_TYPEHASH = keccakHex(
  "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)",
);
export const CHECK_IN_TYPEHASH = keccakHex(
  "CheckIn(address owner,address vault,uint256 nonce,uint256 expiry,bytes32 action)",
);
export const ACTION_CHECK_IN = keccakHex("CHECK_IN");

export function signedCheckInAad(id: string, vaultId: string, vaultEip712Nonce: string, keyVersion: number): Uint8Array {
  return encoder.encode(`signed_checkin:${id}:${vaultId}:${vaultEip712Nonce}:${keyVersion}`);
}

export function relayerTxAad(id: string, relayerAddress: string, eoaNonce: number, keyVersion: number): Uint8Array {
  return encoder.encode(`relayer_tx:${id}:${relayerAddress.toLowerCase()}:${eoaNonce}:${keyVersion}`);
}

export function computeCheckInTypedDataDigest(params: {
  owner: string;
  vault: string;
  nonce: string | bigint;
  expiry: string | bigint;
  chainId?: number;
}): Uint8Array {
  const chainId = params.chainId ?? EXPECTED_CHAIN_ID;
  const domainSeparator = keccakBytes(
    EIP712_DOMAIN_TYPEHASH.slice(2) +
      keccakHex(EIP712_DOMAIN_NAME).slice(2) +
      keccakHex(EIP712_DOMAIN_VERSION).slice(2) +
      pad32(BigInt(chainId)) +
      pad32(params.vault),
  );
  const structHash = keccakBytes(
    CHECK_IN_TYPEHASH.slice(2) +
      pad32(params.owner) +
      pad32(params.vault) +
      pad32(BigInt(params.nonce)) +
      pad32(BigInt(params.expiry)) +
      ACTION_CHECK_IN.slice(2),
  );

  const combined = new Uint8Array(2 + 32 + 32);
  combined[0] = 0x19;
  combined[1] = 0x01;
  combined.set(domainSeparator, 2);
  combined.set(structHash, 34);
  return keccak_256(combined);
}

/**
 * Verifies an owner's EIP-712 `CheckIn` signature (`EverkeepFamilyVault` v1, Chain ID 97, ACTION_CHECK_IN).
 * Rejects malleable high-s signatures and invalid recovery IDs.
 */
export function verifyCheckInEip712Signature(params: {
  owner: string;
  vault: string;
  nonce: string | bigint;
  expiry: string | bigint;
  signature: string;
  chainId?: number;
}): boolean {
  if (!/^0x[0-9a-fA-F]{130}$/.test(params.signature.trim())) return false;
  try {
    const sigBytes = hexToBytes(params.signature.trim());
    const vRaw = sigBytes[64];
    let recovery: 0 | 1;
    if (vRaw === 27 || vRaw === 28) recovery = (vRaw - 27) as 0 | 1;
    else if (vRaw === 0 || vRaw === 1) recovery = vRaw as 0 | 1;
    else return false;

    const r = BigInt("0x" + bytesToHex(sigBytes.slice(0, 32)));
    const s = BigInt("0x" + bytesToHex(sigBytes.slice(32, 64)));
    const n = secp256k1.CURVE.n;
    if (r === 0n || r >= n || s === 0n || s > n >> 1n) return false;

    const digest = computeCheckInTypedDataDigest(params);
    const sig = new secp256k1.Signature(r, s).addRecoveryBit(recovery);
    const uncompressed = sig.recoverPublicKey(digest).toRawBytes(false);
    const recovered = "0x" + bytesToHex(keccak_256(uncompressed.slice(1)).slice(12));
    return constantTimeEqual(recovered, params.owner.toLowerCase());
  } catch {
    return false;
  }
}

export function isValidCheckInExpiryWindow(expirySec: number, nowSec: number): boolean {
  return (
    Number.isInteger(expirySec) &&
    expirySec > nowSec &&
    expirySec <= nowSec + MAX_CHECK_IN_SIG_LIFETIME_SECONDS
  );
}

/**
 * Step 6–7 of the 8-step crash-safe signed check-in ciphertext lifecycle:
 * Persists encrypted `relayer_transactions` (`status = 'signed'`), updates `check_in_records`,
 * and ONLY AFTER persistence succeeds wipes `signed_checkin_requests` ciphertext.
 */
export async function persistSignedRelayerTxAndWipeRequest(
  db: D1Database,
  env: Env,
  opts: {
    checkInRecordId: string;
    signedRequestId: string;
    jobId: string;
    relayerAddress: string;
    eoaNonce: number;
    txHash: string;
    rawTxHex: string;
    gasPriceWei: string;
    relayerKeyVersion: number;
    nowSec: number;
  },
): Promise<{ relayerTxId: string }> {
  const relayerTxId = crypto.randomUUID();
  const relayerKeyHex = getVersionedKeyHex(env, "RELAYER_TX_ENC_KEY_V", opts.relayerKeyVersion);
  const envCipher = await aesGcmEncrypt(
    relayerKeyHex,
    opts.rawTxHex,
    relayerTxAad(relayerTxId, opts.relayerAddress, opts.eoaNonce, opts.relayerKeyVersion),
  );

  // Step 6: Persist encrypted raw tx + update check_in_records atomically.
  await db.batch([
    db
      .prepare(
        `INSERT INTO relayer_transactions (
           id, chain_id, relayer_address, check_in_record_id, job_id,
           eoa_nonce, tx_hash, raw_tx_ciphertext, raw_tx_iv, raw_tx_tag,
           encryption_key_version, gas_price_wei, status, created_at, updated_at
         ) VALUES (?1, 97, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'signed', ?12, ?12)`,
      )
      .bind(
        relayerTxId,
        opts.relayerAddress.toLowerCase(),
        opts.checkInRecordId,
        opts.jobId,
        opts.eoaNonce,
        opts.txHash.toLowerCase(),
        envCipher.ciphertext,
        envCipher.iv,
        envCipher.tag,
        opts.relayerKeyVersion,
        opts.gasPriceWei,
        opts.nowSec,
      ),
    db
      .prepare(
        `UPDATE check_in_records SET status = 'signed', tx_hash = ?1, updated_at = ?2 WHERE id = ?3`,
      )
      .bind(opts.txHash.toLowerCase(), opts.nowSec, opts.checkInRecordId),
  ]);

  // Step 7: ONLY AFTER Step 6 succeeds, wipe the original signed-request ciphertext.
  await db
    .prepare(
      `UPDATE signed_checkin_requests
       SET sig_ciphertext = NULL, sig_iv = NULL, sig_tag = NULL,
           status = 'consumed', wiped_at = ?1, updated_at = ?1
       WHERE id = ?2 AND status = 'active'`,
    )
    .bind(opts.nowSec, opts.signedRequestId)
    .run();

  return { relayerTxId };
}

/**
 * Transitions a `relayer_transactions` row to a terminal/historical status
 * (`confirmed`, `failed`, `replaced`, `superseded`) and wipes its raw-tx ciphertext atomically.
 */
export async function finalizeRelayerTransactionAndWipe(
  db: D1Database,
  txId: string,
  status: "confirmed" | "failed" | "replaced" | "superseded",
  nowSec: number,
  opts: { replacedByTxHash?: string; statusReason?: string } = {},
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE relayer_transactions
       SET status = ?1,
           replaced_by_tx_hash = COALESCE(?2, replaced_by_tx_hash),
           status_reason = COALESCE(?3, status_reason),
           raw_tx_ciphertext = NULL,
           raw_tx_iv = NULL,
           raw_tx_tag = NULL,
           wiped_at = COALESCE(wiped_at, ?4),
           updated_at = ?4
       WHERE id = ?5 AND status IN ('signed','broadcasting','submitted')`,
    )
    .bind(status, opts.replacedByTxHash?.toLowerCase() ?? null, opts.statusReason ?? null, nowSec, txId)
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

/**
 * Optimistic-concurrency AES-256-GCM rotation for active `signed_checkin_requests` (`checkin_enc`).
 */
export async function rotateCheckinEncBatch(
  db: D1Database,
  env: Env,
  targetVersion: number,
  nowSec: number,
  limit = 50,
): Promise<RotationBatchResult> {
  const rows = await db
    .prepare(
      `SELECT id, vault_id, vault_eip712_nonce, sig_ciphertext, sig_iv, sig_tag, encryption_key_version
       FROM signed_checkin_requests
       WHERE sig_ciphertext IS NOT NULL
         AND wiped_at IS NULL
         AND status = 'active'
         AND encryption_key_version < ?1
         AND NOT EXISTS (
           SELECT 1 FROM key_rotation_quarantine q
           WHERE q.key_class = 'checkin_enc' AND q.table_name = 'signed_checkin_requests'
             AND q.record_id = signed_checkin_requests.id AND q.resolved_at IS NULL
         )
       ORDER BY id LIMIT ?2`,
    )
    .bind(targetVersion, limit)
    .all<{
      id: string;
      vault_id: string;
      vault_eip712_nonce: string;
      sig_ciphertext: unknown;
      sig_iv: unknown;
      sig_tag: unknown;
      encryption_key_version: number;
    }>();

  const targetKeyHex = getVersionedKeyHex(env, "CHECKIN_ENC_KEY_V", targetVersion);
  const result: RotationBatchResult = { scanned: rows.results.length, migrated: 0, skippedStale: 0, quarantined: 0 };

  for (const row of rows.results) {
    try {
      const origCt = normalizeBlob(row.sig_ciphertext);
      const origIv = normalizeBlob(row.sig_iv);
      const origTag = normalizeBlob(row.sig_tag);
      const oldKeyHex = getVersionedKeyHex(env, "CHECKIN_ENC_KEY_V", row.encryption_key_version);
      const plain = await aesGcmDecrypt(
        oldKeyHex,
        origCt,
        origIv,
        origTag,
        signedCheckInAad(row.id, row.vault_id, row.vault_eip712_nonce, row.encryption_key_version),
      );
      const next = await aesGcmEncrypt(
        targetKeyHex,
        plain,
        signedCheckInAad(row.id, row.vault_id, row.vault_eip712_nonce, targetVersion),
      );
      const upd = await db
        .prepare(
          `UPDATE signed_checkin_requests
           SET sig_ciphertext = ?1, sig_iv = ?2, sig_tag = ?3, encryption_key_version = ?4, updated_at = ?5
           WHERE id = ?6
             AND sig_ciphertext = ?7
             AND sig_iv = ?8
             AND sig_tag = ?9
             AND encryption_key_version = ?10
             AND status = 'active'
             AND wiped_at IS NULL`,
        )
        .bind(next.ciphertext, next.iv, next.tag, targetVersion, nowSec, row.id, origCt, origIv, origTag, row.encryption_key_version)
        .run();

      if ((upd.meta?.changes ?? 0) === 1) result.migrated += 1;
      else result.skippedStale += 1;
    } catch {
      await db
        .prepare(
          `INSERT INTO key_rotation_quarantine (id, key_class, table_name, record_id, key_version, error_code, created_at)
           VALUES (?1, 'checkin_enc', 'signed_checkin_requests', ?2, ?3, 'DECRYPT_OR_AUTH_FAIL', ?4)
           ON CONFLICT (key_class, table_name, record_id) DO NOTHING`,
        )
        .bind(crypto.randomUUID(), row.id, row.encryption_key_version, nowSec)
        .run();
      result.quarantined += 1;
    }
  }
  return result;
}

/**
 * Optimistic-concurrency AES-256-GCM rotation for recoverable `relayer_transactions` (`relayer_tx_enc`).
 */
export async function rotateRelayerTxEncBatch(
  db: D1Database,
  env: Env,
  targetVersion: number,
  nowSec: number,
  limit = 50,
): Promise<RotationBatchResult> {
  const rows = await db
    .prepare(
      `SELECT id, relayer_address, eoa_nonce, raw_tx_ciphertext, raw_tx_iv, raw_tx_tag, encryption_key_version
       FROM relayer_transactions
       WHERE raw_tx_ciphertext IS NOT NULL
         AND wiped_at IS NULL
         AND status IN ('signed','broadcasting','submitted')
         AND encryption_key_version < ?1
         AND NOT EXISTS (
           SELECT 1 FROM key_rotation_quarantine q
           WHERE q.key_class = 'relayer_tx_enc' AND q.table_name = 'relayer_transactions'
             AND q.record_id = relayer_transactions.id AND q.resolved_at IS NULL
         )
       ORDER BY id LIMIT ?2`,
    )
    .bind(targetVersion, limit)
    .all<{
      id: string;
      relayer_address: string;
      eoa_nonce: number;
      raw_tx_ciphertext: unknown;
      raw_tx_iv: unknown;
      raw_tx_tag: unknown;
      encryption_key_version: number;
    }>();

  const targetKeyHex = getVersionedKeyHex(env, "RELAYER_TX_ENC_KEY_V", targetVersion);
  const result: RotationBatchResult = { scanned: rows.results.length, migrated: 0, skippedStale: 0, quarantined: 0 };

  for (const row of rows.results) {
    try {
      const origCt = normalizeBlob(row.raw_tx_ciphertext);
      const origIv = normalizeBlob(row.raw_tx_iv);
      const origTag = normalizeBlob(row.raw_tx_tag);
      const oldKeyHex = getVersionedKeyHex(env, "RELAYER_TX_ENC_KEY_V", row.encryption_key_version);
      const plain = await aesGcmDecrypt(
        oldKeyHex,
        origCt,
        origIv,
        origTag,
        relayerTxAad(row.id, row.relayer_address, row.eoa_nonce, row.encryption_key_version),
      );
      const next = await aesGcmEncrypt(
        targetKeyHex,
        plain,
        relayerTxAad(row.id, row.relayer_address, row.eoa_nonce, targetVersion),
      );
      const upd = await db
        .prepare(
          `UPDATE relayer_transactions
           SET raw_tx_ciphertext = ?1, raw_tx_iv = ?2, raw_tx_tag = ?3, encryption_key_version = ?4, updated_at = ?5
           WHERE id = ?6
             AND raw_tx_ciphertext = ?7
             AND raw_tx_iv = ?8
             AND raw_tx_tag = ?9
             AND encryption_key_version = ?10
             AND status IN ('signed','broadcasting','submitted')
             AND wiped_at IS NULL`,
        )
        .bind(next.ciphertext, next.iv, next.tag, targetVersion, nowSec, row.id, origCt, origIv, origTag, row.encryption_key_version)
        .run();

      if ((upd.meta?.changes ?? 0) === 1) result.migrated += 1;
      else result.skippedStale += 1;
    } catch {
      await db
        .prepare(
          `INSERT INTO key_rotation_quarantine (id, key_class, table_name, record_id, key_version, error_code, created_at)
           VALUES (?1, 'relayer_tx_enc', 'relayer_transactions', ?2, ?3, 'DECRYPT_OR_AUTH_FAIL', ?4)
           ON CONFLICT (key_class, table_name, record_id) DO NOTHING`,
        )
        .bind(crypto.randomUUID(), row.id, row.encryption_key_version, nowSec)
        .run();
      result.quarantined += 1;
    }
  }
  return result;
}
