import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { aesGcmDecrypt, getCurrentKeyVersion, getVersionedKeyHex, normalizeBlob } from "../crypto/envelope";
import { EXPECTED_CHAIN_ID, type Env } from "../env";
import { BscTestnetRpcClient } from "../indexer/rpc";
import type { BackgroundJobRow } from "../jobs/ledger";
import {
  isValidCheckInExpiryWindow,
  persistSignedRelayerTxAndWipeRequest,
  relayerTxAad,
  signedCheckInAad,
  verifyCheckInEip712Signature,
} from "./checkin";

const encoder = new TextEncoder();

export const VAULT_RELAY_LEASE_SECONDS = 120;
export const RELAYER_NONCE_LEASE_SECONDS = 90;
export const DEFAULT_CHECKIN_GAS_LIMIT = 200_000n;
export const DROPPED_TX_TIMEOUT_SECONDS = 600;

/**
 * Known deployed VaultFactory address (`0x5f4ae696ac5ba2456b3f5beac07cb83efa3d4b94`) embeds
 * older `FamilyVault` creation bytecode predating `MAX_CHECK_IN_SIG_LIFETIME = 900`.
 * Backend validation is enforced on relayed requests, but MUST NOT be described as an
 * equivalent on-chain guarantee for vaults created by this Factory.
 */
export const LEGACY_DEPLOYED_FACTORY_ADDRESS = "0x5f4ae696ac5ba2456b3f5beac07cb83efa3d4b94";

export class JobExecutionError extends Error {
  public readonly code: string;
  public readonly permanent: boolean;
  constructor(code: string, message: string, permanent = false) {
    super(message);
    this.name = "JobExecutionError";
    this.code = code;
    this.permanent = permanent;
  }
}

export interface RelayerSigner {
  address: string;
  signLegacyTx(tx: {
    nonce: number;
    gasPriceWei: bigint;
    gasLimit: bigint;
    to: string;
    valueWei: bigint;
    data: string;
    chainId: 97;
  }): Promise<{ rawTxHex: string; txHash: string }>;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) throw new Error("Odd-length hex string");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bigintToMinimalBytes(n: bigint): Uint8Array {
  if (n < 0n) throw new Error("RLP cannot encode negative integer");
  if (n === 0n) return new Uint8Array(0);
  let hex = n.toString(16);
  if (hex.length % 2 !== 0) hex = "0" + hex;
  return hexToBytes(hex);
}

function encodeLength(len: number, offset: number): Uint8Array {
  if (len < 56) return new Uint8Array([len + offset]);
  const lenBytes = bigintToMinimalBytes(BigInt(len));
  const out = new Uint8Array(1 + lenBytes.length);
  out[0] = offset + 55 + lenBytes.length;
  out.set(lenBytes, 1);
  return out;
}

type RlpItem = Uint8Array | RlpItem[];

export function rlpEncode(input: RlpItem): Uint8Array {
  if (input instanceof Uint8Array) {
    if (input.length === 1 && input[0] < 0x80) return input;
    const prefix = encodeLength(input.length, 0x80);
    const out = new Uint8Array(prefix.length + input.length);
    out.set(prefix, 0);
    out.set(input, prefix.length);
    return out;
  }
  const encoded = input.map(rlpEncode);
  const totalLen = encoded.reduce((acc, b) => acc + b.length, 0);
  const prefix = encodeLength(totalLen, 0xc0);
  const out = new Uint8Array(prefix.length + totalLen);
  out.set(prefix, 0);
  let pos = prefix.length;
  for (const part of encoded) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

/**
 * ABI-encodes `checkInBySig(uint256 expiry, uint256 expectedNonce, bytes signature)`.
 */
export function encodeCheckInBySigCalldata(
  expiry: number | bigint,
  expectedNonce: string | bigint,
  signatureHex: string,
): string {
  const sigBytes = hexToBytes(signatureHex);
  if (sigBytes.length !== 65) throw new Error("Check-in signature must be 65 bytes");
  const sel = bytesToHex(keccak_256(encoder.encode("checkInBySig(uint256,uint256,bytes)")).slice(0, 4));
  const wExpiry = BigInt(expiry).toString(16).padStart(64, "0");
  const wNonce = BigInt(expectedNonce).toString(16).padStart(64, "0");
  const wOffset = (96n).toString(16).padStart(64, "0");
  const wLen = (65n).toString(16).padStart(64, "0");
  const wSig = bytesToHex(sigBytes).padEnd(192, "0"); // 65 bytes padded to 96 bytes (3 words)
  return "0x" + sel + wExpiry + wNonce + wOffset + wLen + wSig;
}

/**
 * Creates an EIP-155 legacy transaction signer for Chain ID 97 from a relayer private key.
 * NEVER pass an owner private key.
 */
export function createPrivateKeyRelayerSigner(privateKeyHex: string, expectedAddress?: string): RelayerSigner {
  const cleanKey = privateKeyHex.trim().replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(cleanKey)) {
    throw new Error("Invalid relayer private key format");
  }
  const privBytes = hexToBytes(cleanKey);
  const pubUncompressed = secp256k1.getPublicKey(privBytes, false);
  const derivedAddress = "0x" + bytesToHex(keccak_256(pubUncompressed.slice(1)).slice(12));
  if (expectedAddress && derivedAddress.toLowerCase() !== expectedAddress.trim().toLowerCase()) {
    throw new Error("RELAYER_PRIVATE_KEY does not match configured RELAYER_ADDRESS");
  }

  return {
    address: derivedAddress,
    async signLegacyTx(tx) {
      if (tx.chainId !== EXPECTED_CHAIN_ID) {
        throw new Error(`Refusing to sign transaction for non-97 chainId ${tx.chainId}`);
      }
      const nonceBytes = bigintToMinimalBytes(BigInt(tx.nonce));
      const gasPriceBytes = bigintToMinimalBytes(tx.gasPriceWei);
      const gasLimitBytes = bigintToMinimalBytes(tx.gasLimit);
      const toBytes = hexToBytes(tx.to);
      const valueBytes = bigintToMinimalBytes(tx.valueWei);
      const dataBytes = hexToBytes(tx.data);

      const unsignedPayload = rlpEncode([
        nonceBytes,
        gasPriceBytes,
        gasLimitBytes,
        toBytes,
        valueBytes,
        dataBytes,
        bigintToMinimalBytes(BigInt(tx.chainId)),
        new Uint8Array(0),
        new Uint8Array(0),
      ]);
      const msgHash = keccak_256(unsignedPayload);
      const sig = secp256k1.sign(msgHash, privBytes, { lowS: true });
      const v = BigInt(sig.recovery) + 35n + BigInt(tx.chainId) * 2n;
      const signedPayload = rlpEncode([
        nonceBytes,
        gasPriceBytes,
        gasLimitBytes,
        toBytes,
        valueBytes,
        dataBytes,
        bigintToMinimalBytes(v),
        bigintToMinimalBytes(sig.r),
        bigintToMinimalBytes(sig.s),
      ]);
      const rawTxHex = "0x" + bytesToHex(signedPayload);
      const txHash = "0x" + bytesToHex(keccak_256(signedPayload));
      return { rawTxHex, txHash };
    },
  };
}

export async function acquireVaultRelayLock(
  db: D1Database,
  vaultId: string,
  jobId: string,
  nowSec: number,
): Promise<boolean> {
  const leaseExpiresAt = nowSec + VAULT_RELAY_LEASE_SECONDS;
  const res = await db
    .prepare(
      `INSERT INTO vault_relay_locks (vault_id, locked_by_job_id, lease_expires_at, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (vault_id) DO UPDATE SET
         locked_by_job_id = excluded.locked_by_job_id,
         lease_expires_at = excluded.lease_expires_at,
         updated_at = excluded.updated_at
       WHERE vault_relay_locks.locked_by_job_id IS NULL
          OR vault_relay_locks.locked_by_job_id = ?2
          OR vault_relay_locks.lease_expires_at <= ?4`,
    )
    .bind(vaultId, jobId, leaseExpiresAt, nowSec)
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

export async function releaseVaultRelayLock(
  db: D1Database,
  vaultId: string,
  jobId: string,
  nowSec: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE vault_relay_locks
       SET locked_by_job_id = NULL, lease_expires_at = NULL, updated_at = ?1
       WHERE vault_id = ?2 AND locked_by_job_id = ?3`,
    )
    .bind(nowSec, vaultId, jobId)
    .run();
}

export async function acquireRelayerNonceLock(
  db: D1Database,
  relayerAddress: string,
  jobId: string,
  chainPendingNonce: number,
  nowSec: number,
): Promise<{ acquired: boolean; eoaNonce?: number }> {
  const addr = relayerAddress.toLowerCase();
  const leaseExpiresAt = nowSec + RELAYER_NONCE_LEASE_SECONDS;

  const res = await db
    .prepare(
      `INSERT INTO relayer_nonce_locks (relayer_address, chain_id, next_nonce, locked_by_job_id, lease_expires_at, updated_at)
       VALUES (?1, 97, ?2, ?3, ?4, ?5)
       ON CONFLICT (relayer_address) DO UPDATE SET
         next_nonce = CASE WHEN excluded.next_nonce > relayer_nonce_locks.next_nonce THEN excluded.next_nonce ELSE relayer_nonce_locks.next_nonce END,
         locked_by_job_id = excluded.locked_by_job_id,
         lease_expires_at = excluded.lease_expires_at,
         updated_at = excluded.updated_at
       WHERE relayer_nonce_locks.locked_by_job_id IS NULL
          OR relayer_nonce_locks.locked_by_job_id = ?3
          OR relayer_nonce_locks.lease_expires_at <= ?5`,
    )
    .bind(addr, chainPendingNonce, jobId, leaseExpiresAt, nowSec)
    .run();

  if ((res.meta?.changes ?? 0) !== 1) return { acquired: false };

  const row = await db
    .prepare(`SELECT next_nonce FROM relayer_nonce_locks WHERE relayer_address = ?1 LIMIT 1`)
    .bind(addr)
    .first<{ next_nonce: number }>();
  if (!row) return { acquired: false };
  return { acquired: true, eoaNonce: row.next_nonce };
}

export async function releaseRelayerNonceLock(
  db: D1Database,
  relayerAddress: string,
  jobId: string,
  nowSec: number,
  advanceToNonce?: number,
): Promise<void> {
  const addr = relayerAddress.toLowerCase();
  if (advanceToNonce !== undefined) {
    await db
      .prepare(
        `UPDATE relayer_nonce_locks
         SET next_nonce = CASE WHEN ?1 > next_nonce THEN ?1 ELSE next_nonce END,
             locked_by_job_id = NULL, lease_expires_at = NULL, updated_at = ?2
         WHERE relayer_address = ?3 AND locked_by_job_id = ?4`,
      )
      .bind(advanceToNonce, nowSec, addr, jobId)
      .run();
    return;
  }
  await db
    .prepare(
      `UPDATE relayer_nonce_locks
       SET locked_by_job_id = NULL, lease_expires_at = NULL, updated_at = ?1
       WHERE relayer_address = ?2 AND locked_by_job_id = ?3`,
    )
    .bind(nowSec, addr, jobId)
    .run();
}

export function isDuplicateBroadcastError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes("already known") || msg.includes("known transaction") || msg.includes("nonce too low");
}

export interface RelayerExecutionDeps {
  rpc?: BscTestnetRpcClient;
  signer?: RelayerSigner;
  gasLimit?: bigint;
}

export interface CheckInRelayResult {
  status: "confirmed" | "submitted" | "pending" | "failed" | "replaced" | "skipped";
  txHash?: string;
  relayerTxId?: string;
  eoaNonce?: number;
  onchainExpiryCapEnforced: boolean;
  compatibilityNote?: string;
}

function getRpcClient(env: Env, deps?: RelayerExecutionDeps): BscTestnetRpcClient {
  if (deps?.rpc) return deps.rpc;
  return new BscTestnetRpcClient({
    primaryUrl: env.BSC_TESTNET_RPC_PRIMARY,
    fallbackUrl: env.BSC_TESTNET_RPC_FALLBACK,
    maxCalls: 10,
  });
}

function getRelayerSigner(env: Env, deps?: RelayerExecutionDeps): RelayerSigner {
  if (deps?.signer) return deps.signer;
  if (!env.RELAYER_PRIVATE_KEY || env.RELAYER_PRIVATE_KEY.trim().length === 0) {
    throw new JobExecutionError("RELAYER_UNAVAILABLE", "RELAYER_PRIVATE_KEY is not configured.", false);
  }
  if (!env.RELAYER_ADDRESS || !/^0x[0-9a-fA-F]{40}$/.test(env.RELAYER_ADDRESS.trim())) {
    throw new JobExecutionError(
      "RELAYER_CONFIG_INVALID",
      "RELAYER_ADDRESS must be explicitly configured whenever RELAYER_PRIVATE_KEY is set.",
      true,
    );
  }
  try {
    return createPrivateKeyRelayerSigner(env.RELAYER_PRIVATE_KEY, env.RELAYER_ADDRESS);
  } catch {
    throw new JobExecutionError(
      "RELAYER_ADDRESS_MISMATCH",
      "Configured RELAYER_PRIVATE_KEY does not match RELAYER_ADDRESS.",
      true,
    );
  }
}

/**
 * Reconciles a single `relayer_transactions` row against chain receipts and EOA nonce state.
 * Handles `confirmed`, `failed` (reverted), `replaced` (another tx mined at same EOA nonce),
 * and `dropped` (missing receipt past `DROPPED_TX_TIMEOUT_SECONDS`). Always wipes ciphertext on
 * terminal transitions.
 */
export async function reconcileRelayerTransaction(
  db: D1Database,
  rpc: BscTestnetRpcClient,
  relayerTxId: string,
  nowSec: number,
  opts: { replacedByTxHash?: string; droppedTimeoutSeconds?: number } = {},
): Promise<{ status: "confirmed" | "failed" | "replaced" | "pending"; txHash: string }> {
  const row = await db
    .prepare(
      `SELECT id, relayer_address, check_in_record_id, eoa_nonce, tx_hash, status, created_at
       FROM relayer_transactions WHERE id = ?1 LIMIT 1`,
    )
    .bind(relayerTxId)
    .first<{
      id: string;
      relayer_address: string;
      check_in_record_id: string;
      eoa_nonce: number;
      tx_hash: string;
      status: string;
      created_at: number;
    }>();

  if (!row) throw new JobExecutionError("NOT_FOUND", `Relayer transaction ${relayerTxId} not found`, true);
  if (row.status === "confirmed" || row.status === "failed" || row.status === "replaced" || row.status === "superseded") {
    return { status: row.status === "superseded" ? "replaced" : (row.status as "confirmed" | "failed" | "replaced"), txHash: row.tx_hash };
  }

  if (opts.replacedByTxHash) {
    await db.batch([
      db
        .prepare(
          `UPDATE relayer_transactions
           SET status = 'replaced', replaced_by_tx_hash = ?1, status_reason = 'manual_or_rbf_replacement',
               raw_tx_ciphertext = NULL, raw_tx_iv = NULL, raw_tx_tag = NULL,
               wiped_at = COALESCE(wiped_at, ?2), updated_at = ?2
           WHERE id = ?3 AND status IN ('signed','broadcasting','submitted')`,
        )
        .bind(opts.replacedByTxHash.toLowerCase(), nowSec, row.id),
      db
        .prepare(
          `UPDATE check_in_records SET status = 'superseded', error_code = 'TX_REPLACED', updated_at = ?1
           WHERE id = ?2 AND status IN ('pending','signed','broadcasting','submitted')`,
        )
        .bind(nowSec, row.check_in_record_id),
    ]);
    return { status: "replaced", txHash: row.tx_hash };
  }

  await rpc.assertChain97();
  const receipt = await rpc.getTransactionReceipt(row.tx_hash);

  if (receipt) {
    if (receipt.status === 1) {
      await db.batch([
        db
          .prepare(
            `UPDATE relayer_transactions
             SET status = 'confirmed', status_reason = 'receipt_confirmed',
                 raw_tx_ciphertext = NULL, raw_tx_iv = NULL, raw_tx_tag = NULL,
                 wiped_at = COALESCE(wiped_at, ?1), updated_at = ?1
             WHERE id = ?2 AND status IN ('signed','broadcasting','submitted')`,
          )
          .bind(nowSec, row.id),
        db
          .prepare(
            `UPDATE check_in_records SET status = 'confirmed', tx_hash = ?1, error_code = NULL, updated_at = ?2
             WHERE id = ?3`,
          )
          .bind(row.tx_hash, nowSec, row.check_in_record_id),
      ]);
      return { status: "confirmed", txHash: row.tx_hash };
    }

    await db.batch([
      db
        .prepare(
          `UPDATE relayer_transactions
           SET status = 'failed', status_reason = 'tx_reverted',
               raw_tx_ciphertext = NULL, raw_tx_iv = NULL, raw_tx_tag = NULL,
               wiped_at = COALESCE(wiped_at, ?1), updated_at = ?1
           WHERE id = ?2 AND status IN ('signed','broadcasting','submitted')`,
        )
        .bind(nowSec, row.id),
      db
        .prepare(
          `UPDATE check_in_records SET status = 'failed', tx_hash = ?1, error_code = 'TX_REVERTED', updated_at = ?2
           WHERE id = ?3`,
        )
        .bind(row.tx_hash, nowSec, row.check_in_record_id),
    ]);
    return { status: "failed", txHash: row.tx_hash };
  }

  // No receipt yet: check if another tx from the relayer already consumed this EOA nonce.
  const latestNonce = await rpc.getTransactionCount(row.relayer_address, "latest");
  if (latestNonce > row.eoa_nonce) {
    await db.batch([
      db
        .prepare(
          `UPDATE relayer_transactions
           SET status = 'replaced', status_reason = 'nonce_consumed_by_other_tx',
               raw_tx_ciphertext = NULL, raw_tx_iv = NULL, raw_tx_tag = NULL,
               wiped_at = COALESCE(wiped_at, ?1), updated_at = ?1
           WHERE id = ?2 AND status IN ('signed','broadcasting','submitted')`,
        )
        .bind(nowSec, row.id),
      db
        .prepare(
          `UPDATE check_in_records SET status = 'superseded', error_code = 'TX_REPLACED_NONCE_ADVANCED', updated_at = ?1
           WHERE id = ?2 AND status IN ('pending','signed','broadcasting','submitted')`,
        )
        .bind(nowSec, row.check_in_record_id),
    ]);
    return { status: "replaced", txHash: row.tx_hash };
  }

  // No receipt yet and EOA nonce has NOT advanced: elapsed time alone is NOT proof that a
  // transaction has left the mempool. Keep status 'pending' and preserve raw_tx_ciphertext
  // for safe recovery / rebroadcast without creating conflicting transactions.
  void opts.droppedTimeoutSeconds;
  return { status: "pending", txHash: row.tx_hash };
}

/**
 * Full M5 end-to-end handler for `job_type = 'checkin_relay'`:
 * - Crash-safe recovery if `relayer_transactions` already exists (polls receipt or rebroadcasts
 *   the exact decrypted `raw_tx_ciphertext` without allocating a second EOA nonce).
 * - Validates vault compatibility boundary (deployed legacy Factory lacks on-chain 900s cap).
 * - Decrypts and re-verifies EIP-712 `CheckIn` signature, nonce, and expiry window.
 * - Acquires per-vault and per-chain relayer nonce locks.
 * - Signs `checkInBySig`, persists encrypted raw tx BEFORE wiping `signed_checkin_requests`,
 *   broadcasts through approved Chain 97 RPC, and persists `submitted` / `confirmed` state.
 */
export async function executeCheckInRelayJob(
  db: D1Database,
  env: Env,
  job: BackgroundJobRow,
  nowSec: number,
  deps?: RelayerExecutionDeps,
): Promise<CheckInRelayResult> {
  let payload: { checkInRecordId?: unknown; vaultId?: unknown };
  try {
    payload = JSON.parse(job.payload_json) as { checkInRecordId?: unknown; vaultId?: unknown };
  } catch {
    throw new JobExecutionError("INVALID_PAYLOAD", "Malformed checkin_relay payload JSON", true);
  }
  const checkInRecordId = typeof payload.checkInRecordId === "string" ? payload.checkInRecordId : "";
  const vaultId = typeof payload.vaultId === "string" ? payload.vaultId : "";
  if (!checkInRecordId || !vaultId) {
    throw new JobExecutionError("INVALID_PAYLOAD", "checkin_relay requires checkInRecordId and vaultId", true);
  }

  const vault = await db
    .prepare(
      `SELECT v.id, v.vault_address, v.factory_address, v.status, v.onchain_nonce, u.wallet_address AS owner_wallet
       FROM vaults v
       JOIN users u ON u.id = v.owner_user_id
       WHERE v.id = ?1 LIMIT 1`,
    )
    .bind(vaultId)
    .first<{
      id: string;
      vault_address: string;
      factory_address: string;
      status: string;
      onchain_nonce: string;
      owner_wallet: string;
    }>();

  if (!vault) throw new JobExecutionError("VAULT_NOT_FOUND", "Target vault not found", true);

  const isLegacyFactory = vault.factory_address.toLowerCase() === LEGACY_DEPLOYED_FACTORY_ADDRESS;
  const compat = {
    onchainExpiryCapEnforced: !isLegacyFactory,
    compatibilityNote: isLegacyFactory
      ? "Deployed VaultFactory embeds older FamilyVault bytecode without on-chain 900s checkInBySig expiry cap."
      : undefined,
  };

  const rpc = getRpcClient(env, deps);

  // Check for existing relayer transaction (crash recovery path — avoids duplicate nonce/broadcast).
  const existingTx = await db
    .prepare(
      `SELECT id, relayer_address, eoa_nonce, tx_hash, raw_tx_ciphertext, raw_tx_iv, raw_tx_tag,
              encryption_key_version, status
       FROM relayer_transactions
       WHERE check_in_record_id = ?1
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(checkInRecordId)
    .first<{
      id: string;
      relayer_address: string;
      eoa_nonce: number;
      tx_hash: string;
      raw_tx_ciphertext: unknown;
      raw_tx_iv: unknown;
      raw_tx_tag: unknown;
      encryption_key_version: number;
      status: string;
    }>();

  if (existingTx) {
    if (existingTx.status === "confirmed") {
      await db
        .prepare(`UPDATE check_in_records SET status = 'confirmed', tx_hash = ?1, updated_at = ?2 WHERE id = ?3`)
        .bind(existingTx.tx_hash, nowSec, checkInRecordId)
        .run();
      return { status: "confirmed", txHash: existingTx.tx_hash, relayerTxId: existingTx.id, eoaNonce: existingTx.eoa_nonce, ...compat };
    }

    if (existingTx.status === "signed" && existingTx.raw_tx_ciphertext !== null) {
      // Acquire per-vault relay lock before recovering and rebroadcasting a signed tx
      // so concurrent workers cannot independently execute the same recovery path.
      const recoveryLocked = await acquireVaultRelayLock(db, vaultId, job.id, nowSec);
      if (!recoveryLocked) {
        throw new JobExecutionError("VAULT_RELAY_LOCKED", "Another worker holds the vault lock during signed tx recovery.", false);
      }
      try {
        // Crash occurred between persistSignedRelayerTxAndWipeRequest and sendRawTransaction:
        // decrypt and broadcast the EXACT persisted raw tx without consuming a new nonce.
        await rpc.assertChain97();
        const keyHex = getVersionedKeyHex(env, "RELAYER_TX_ENC_KEY_V", existingTx.encryption_key_version);
        const rawTxHex = await aesGcmDecrypt(
          keyHex,
          normalizeBlob(existingTx.raw_tx_ciphertext),
          normalizeBlob(existingTx.raw_tx_iv),
          normalizeBlob(existingTx.raw_tx_tag),
          relayerTxAad(existingTx.id, existingTx.relayer_address, existingTx.eoa_nonce, existingTx.encryption_key_version),
        );
        await db
          .prepare(`UPDATE relayer_transactions SET status = 'broadcasting', updated_at = ?1 WHERE id = ?2 AND status = 'signed'`)
          .bind(nowSec, existingTx.id)
          .run();
        try {
          await rpc.sendRawTransaction(rawTxHex);
        } catch (err) {
          if (!isDuplicateBroadcastError(err)) throw err;
        }
        await db.batch([
          db
            .prepare(`UPDATE relayer_transactions SET status = 'submitted', updated_at = ?1 WHERE id = ?2`)
            .bind(nowSec, existingTx.id),
          db
            .prepare(`UPDATE check_in_records SET status = 'submitted', tx_hash = ?1, updated_at = ?2 WHERE id = ?3`)
            .bind(existingTx.tx_hash, nowSec, checkInRecordId),
        ]);
        return { status: "submitted", txHash: existingTx.tx_hash, relayerTxId: existingTx.id, eoaNonce: existingTx.eoa_nonce, ...compat };
      } finally {
        await releaseVaultRelayLock(db, vaultId, job.id, nowSec);
      }
    }

    if (existingTx.status === "broadcasting" || existingTx.status === "submitted") {
      const reconciled = await reconcileRelayerTransaction(db, rpc, existingTx.id, nowSec);
      return { status: reconciled.status, txHash: reconciled.txHash, relayerTxId: existingTx.id, eoaNonce: existingTx.eoa_nonce, ...compat };
    }
  }

  // Fresh relay attempt — acquire per-vault lock first.
  const vaultLocked = await acquireVaultRelayLock(db, vaultId, job.id, nowSec);
  if (!vaultLocked) {
    throw new JobExecutionError("VAULT_RELAY_LOCKED", "Another check-in relay job holds the vault lock.", false);
  }

  let nonceLockOwnerAddress: string | null = null;
  let advanceNonceTo: number | undefined;
  try {
    if (vault.status !== "active") {
      throw new JobExecutionError("VAULT_NOT_ACTIVE", "Vault is no longer active.", true);
    }

    const reqRow = await db
      .prepare(
        `SELECT id, check_in_record_id, vault_eip712_nonce, signature_expiry,
                sig_ciphertext, sig_iv, sig_tag, encryption_key_version, status
         FROM signed_checkin_requests
         WHERE check_in_record_id = ?1 LIMIT 1`,
      )
      .bind(checkInRecordId)
      .first<{
        id: string;
        check_in_record_id: string;
        vault_eip712_nonce: string;
        signature_expiry: number;
        sig_ciphertext: unknown;
        sig_iv: unknown;
        sig_tag: unknown;
        encryption_key_version: number;
        status: string;
      }>();

    if (!reqRow || reqRow.status !== "active" || reqRow.sig_ciphertext === null) {
      return { status: "skipped", ...compat };
    }

    // Re-validate expiry window and vault nonce before touching relayer key.
    if (!isValidCheckInExpiryWindow(reqRow.signature_expiry, nowSec)) {
      await db.batch([
        db
          .prepare(
            `UPDATE signed_checkin_requests
             SET sig_ciphertext = NULL, sig_iv = NULL, sig_tag = NULL,
                 status = 'expired', wiped_at = COALESCE(wiped_at, ?1), updated_at = ?1
             WHERE id = ?2`,
          )
          .bind(nowSec, reqRow.id),
        db
          .prepare(`UPDATE check_in_records SET status = 'failed', error_code = 'SIGNATURE_EXPIRED', updated_at = ?1 WHERE id = ?2`)
          .bind(nowSec, checkInRecordId),
      ]);
      throw new JobExecutionError("SIGNATURE_EXPIRED", "Check-in signature expired or exceeds 900s policy window.", true);
    }

    if (reqRow.vault_eip712_nonce !== vault.onchain_nonce) {
      await db.batch([
        db
          .prepare(
            `UPDATE signed_checkin_requests
             SET sig_ciphertext = NULL, sig_iv = NULL, sig_tag = NULL,
                 status = 'superseded', wiped_at = COALESCE(wiped_at, ?1), updated_at = ?1
             WHERE id = ?2`,
          )
          .bind(nowSec, reqRow.id),
        db
          .prepare(`UPDATE check_in_records SET status = 'superseded', error_code = 'NONCE_MISMATCH', updated_at = ?1 WHERE id = ?2`)
          .bind(nowSec, checkInRecordId),
      ]);
      throw new JobExecutionError("NONCE_MISMATCH", "Vault EIP-712 nonce advanced before relay.", true);
    }

    // Decrypt and re-verify EIP-712 signature.
    const checkinKeyHex = getVersionedKeyHex(env, "CHECKIN_ENC_KEY_V", reqRow.encryption_key_version);
    const signature = await aesGcmDecrypt(
      checkinKeyHex,
      normalizeBlob(reqRow.sig_ciphertext),
      normalizeBlob(reqRow.sig_iv),
      normalizeBlob(reqRow.sig_tag),
      signedCheckInAad(reqRow.id, vaultId, reqRow.vault_eip712_nonce, reqRow.encryption_key_version),
    );
    const sigOk = verifyCheckInEip712Signature({
      owner: vault.owner_wallet,
      vault: vault.vault_address,
      nonce: reqRow.vault_eip712_nonce,
      expiry: BigInt(reqRow.signature_expiry),
      signature,
      chainId: EXPECTED_CHAIN_ID,
    });
    if (!sigOk) {
      await db.batch([
        db
          .prepare(
            `UPDATE signed_checkin_requests
             SET sig_ciphertext = NULL, sig_iv = NULL, sig_tag = NULL,
                 status = 'invalidated', wiped_at = COALESCE(wiped_at, ?1), updated_at = ?1
             WHERE id = ?2`,
          )
          .bind(nowSec, reqRow.id),
        db
          .prepare(`UPDATE check_in_records SET status = 'failed', error_code = 'INVALID_SIGNER', updated_at = ?1 WHERE id = ?2`)
          .bind(nowSec, checkInRecordId),
      ]);
      throw new JobExecutionError("INVALID_SIGNER", "Decrypted CheckIn signature failed EIP-712 verification.", true);
    }

    const signer = getRelayerSigner(env, deps);
    await rpc.assertChain97();
    const chainPendingNonce = await rpc.getTransactionCount(signer.address, "pending");
    const gasPriceWei = await rpc.getGasPrice();

    const nonceLock = await acquireRelayerNonceLock(db, signer.address, job.id, chainPendingNonce, nowSec);
    if (!nonceLock.acquired || nonceLock.eoaNonce === undefined) {
      throw new JobExecutionError("RELAYER_NONCE_LOCKED", "Relayer EOA nonce lock is held by another job.", false);
    }
    nonceLockOwnerAddress = signer.address;

    const eoaNonce = nonceLock.eoaNonce;
    const calldata = encodeCheckInBySigCalldata(reqRow.signature_expiry, reqRow.vault_eip712_nonce, signature);
    const signed = await signer.signLegacyTx({
      nonce: eoaNonce,
      gasPriceWei,
      gasLimit: deps?.gasLimit ?? DEFAULT_CHECKIN_GAS_LIMIT,
      to: vault.vault_address,
      valueWei: 0n,
      data: calldata,
      chainId: 97,
    });

    const relayerKeyVer = getCurrentKeyVersion(env, "CURRENT_RELAYER_TX_ENC_KEY_VERSION");

    // Crash-safe Steps 6–7: persist encrypted raw tx BEFORE wiping signed_checkin_requests.
    const { relayerTxId } = await persistSignedRelayerTxAndWipeRequest(db, env, {
      checkInRecordId,
      signedRequestId: reqRow.id,
      jobId: job.id,
      relayerAddress: signer.address,
      eoaNonce,
      txHash: signed.txHash,
      rawTxHex: signed.rawTxHex,
      gasPriceWei: gasPriceWei.toString(),
      relayerKeyVersion: relayerKeyVer,
      nowSec,
    });

    // Advance reserved nonce only after encrypted raw tx is durably persisted.
    advanceNonceTo = eoaNonce + 1;

    await db
      .prepare(`UPDATE relayer_transactions SET status = 'broadcasting', updated_at = ?1 WHERE id = ?2`)
      .bind(nowSec, relayerTxId)
      .run();

    try {
      await rpc.sendRawTransaction(signed.rawTxHex);
    } catch (err) {
      if (!isDuplicateBroadcastError(err)) throw err;
    }

    await db.batch([
      db
        .prepare(`UPDATE relayer_transactions SET status = 'submitted', updated_at = ?1 WHERE id = ?2`)
        .bind(nowSec, relayerTxId),
      db
        .prepare(`UPDATE check_in_records SET status = 'submitted', tx_hash = ?1, updated_at = ?2 WHERE id = ?3`)
        .bind(signed.txHash.toLowerCase(), nowSec, checkInRecordId),
    ]);

    return {
      status: "submitted",
      txHash: signed.txHash.toLowerCase(),
      relayerTxId,
      eoaNonce,
      ...compat,
    };
  } finally {
    if (nonceLockOwnerAddress) {
      await releaseRelayerNonceLock(db, nonceLockOwnerAddress, job.id, nowSec, advanceNonceTo);
    }
    await releaseVaultRelayLock(db, vaultId, job.id, nowSec);
  }
}
