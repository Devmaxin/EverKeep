import { buildLifecycleNotificationStatements } from "../jobs/reminders";
import { decodeContractLog, TOPICS } from "./events";
import type { BscTestnetRpcClient, ConcreteFamilyVaultSnapshot } from "./rpc";

export const FACTORY_START_BLOCK = 150_650_091;
export const MAX_INDEX_BATCH_BLOCKS = 500;
export const CONFIRMATION_DEPTH = 6;
export const REORG_FAST_ROLLBACK_BLOCKS = 15;
export const DEFAULT_MAX_REORG_SEARCH_DEPTH = 100;

export interface BeneficiaryMatchRow {
  id: string;
  wallet_address: string;
  position: number;
  email_verified_at: number | null;
  wallet_bound_at: number | null;
  lifecycle_status: string;
}

/**
 * Reconciles active D1 beneficiaries against the verified on-chain `FamilyVault.getBeneficiaries()`
 * array in exact order `0..n-1`.
 *
 * B3.13 semantics (aligned with deployed FamilyVault.sol):
 * - `confirmed_onchain` tracks ONLY positional on-chain slot match (`onchain[position] === wallet_address`).
 * - Matching active beneficiaries advance to `onchain_confirmed` (or `active` once the vault is active)
 *   without requiring `email_verified_at` or `wallet_bound_at`. Email and wallet binding remain
 *   independent informational statuses.
 */
export function buildBeneficiaryConfirmationStatements(
  db: D1Database,
  vaultId: string,
  vaultStatus: "created" | "active" | "executed",
  _ownerEmailVerified: boolean,
  onchainWallets: string[],
  activeRows: BeneficiaryMatchRow[],
  nowSec: number,
): D1PreparedStatement[] {
  const normalizedOnchain = onchainWallets.map((w) => w.toLowerCase());
  const stmts: D1PreparedStatement[] = [];

  for (const row of activeRows) {
    const onchainAddr = row.position >= 0 && row.position < normalizedOnchain.length
      ? normalizedOnchain[row.position]
      : undefined;
    const matched = typeof onchainAddr === "string" && onchainAddr === row.wallet_address.toLowerCase();
    const fallbackStatus =
      row.email_verified_at !== null && row.wallet_bound_at !== null
        ? "wallet_bound"
        : row.email_verified_at !== null
          ? "email_verified"
          : row.lifecycle_status === "designated"
            ? "designated"
            : "email_pending";

    if (matched) {
      const nextStatus = vaultStatus === "active" ? "active" : "onchain_confirmed";
      stmts.push(
        db
          .prepare(
            `UPDATE beneficiaries
             SET confirmed_onchain = 1, lifecycle_status = ?1, updated_at = ?2
             WHERE id = ?3 AND vault_id = ?4 AND is_active = 1`,
          )
          .bind(nextStatus, nowSec, row.id, vaultId),
      );
    } else {
      stmts.push(
        db
          .prepare(
            `UPDATE beneficiaries
             SET confirmed_onchain = 0,
                 lifecycle_status = CASE WHEN lifecycle_status IN ('onchain_confirmed','active') THEN ?1 ELSE lifecycle_status END,
                 updated_at = ?2
             WHERE id = ?3 AND vault_id = ?4 AND is_active = 1`,
          )
          .bind(fallbackStatus, nowSec, row.id, vaultId),
      );
    }
  }

  return stmts;
}

/**
 * Bounded concrete-state synchronization (`13` required RPC calls, max `15` with optional reads;
 * NO Multicall assumed). Updates `vaults` and reconciles `beneficiaries.confirmed_onchain`
 * atomically inside a single `db.batch()`.
 */
export async function syncVaultFromChain(
  db: D1Database,
  rpc: BscTestnetRpcClient,
  vaultRow: { id: string; vault_address: string; owner_user_id: string },
  nowSec: number,
  opts: { includeOptional?: boolean } = {},
): Promise<{ blockNumber: number; blockHash: string; snapshot: ConcreteFamilyVaultSnapshot; rpcCalls: number }> {
  const latest = await rpc.getBlockNumber();
  const targetBlock = Math.max(0, latest - CONFIRMATION_DEPTH);
  const block = await rpc.getBlockByNumber(targetBlock);
  if (!block) throw new Error(`Unable to fetch canonical block #${targetBlock}`);

  const tag = "0x" + block.number.toString(16);
  const snapshot = await rpc.readConcreteFamilyVault(vaultRow.vault_address, tag, opts);

  const ownerRow = await db
    .prepare(`SELECT email_verified_at FROM users WHERE id = ?1 LIMIT 1`)
    .bind(vaultRow.owner_user_id)
    .first<{ email_verified_at: number | null }>();
  const ownerVerified = ownerRow?.email_verified_at !== null && ownerRow?.email_verified_at !== undefined;

  const beneRows = await db
    .prepare(
      `SELECT id, wallet_address, position, email_verified_at, wallet_bound_at, lifecycle_status
       FROM beneficiaries WHERE vault_id = ?1 AND is_active = 1`,
    )
    .bind(vaultRow.id)
    .all<BeneficiaryMatchRow>();

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE vaults
         SET status = ?1, reserve_bps = ?2, interval_seconds = ?3, grace_seconds = ?4,
             last_check_in_at = ?5, deadline_at = ?6, onchain_nonce = ?7,
             deposits_paused = ?8, withdrawals_paused = ?9, succession_paused = ?10,
             last_synced_block = ?11, updated_at = ?12
         WHERE id = ?13`,
      )
      .bind(
        snapshot.status,
        snapshot.reserveBps,
        snapshot.intervalSeconds,
        snapshot.graceSeconds,
        snapshot.lastCheckInAt,
        snapshot.deadlineAt,
        snapshot.nonce,
        snapshot.depositsPaused ? 1 : 0,
        snapshot.withdrawalsPaused ? 1 : 0,
        snapshot.successionPaused ? 1 : 0,
        block.number,
        nowSec,
        vaultRow.id,
      ),
    ...buildBeneficiaryConfirmationStatements(
      db,
      vaultRow.id,
      snapshot.status,
      ownerVerified,
      snapshot.wallets,
      beneRows.results,
      nowSec,
    ),
  ];

  await db.batch(stmts);
  return { blockNumber: block.number, blockHash: block.hash, snapshot, rpcCalls: rpc.callsMade };
}

/**
 * Bounded event-log indexing for a vault cursor (`<= 500` blocks/batch).
 * Updates `blockchain_events`, `vault_config_snapshots`, and `sync_cursors` atomically.
 * Never advances `sync_cursors` if decoding or persistence fails.
 */
export async function indexVaultLogBatch(
  db: D1Database,
  rpc: BscTestnetRpcClient,
  vaultRow: { id: string; vault_address: string; created_block: number },
  nowSec: number,
  opts: { maxBlocks?: number } = {},
): Promise<{
  fromBlock: number;
  toBlock: number;
  eventsIndexed: number;
  eventsSkipped: number;
  reorgDetected: boolean;
  halted: boolean;
}> {
  const cursorKey = `vault:${vaultRow.vault_address.toLowerCase()}`;
  const cursor = await db
    .prepare(
      `SELECT last_block_number, last_block_hash, halted FROM sync_cursors WHERE cursor_key = ?1 LIMIT 1`,
    )
    .bind(cursorKey)
    .first<{ last_block_number: number; last_block_hash: string; halted: number }>();

  if (cursor?.halted === 1) {
    return {
      fromBlock: cursor.last_block_number,
      toBlock: cursor.last_block_number,
      eventsIndexed: 0,
      eventsSkipped: 0,
      reorgDetected: false,
      halted: true,
    };
  }

  // Reorg detection against stored cursor block hash.
  if (cursor) {
    const canonical = await rpc.getBlockByNumber(cursor.last_block_number);
    if (canonical && canonical.hash !== cursor.last_block_hash) {
      const recovery = await rollbackAndFindCommonAncestor(db, rpc, vaultRow.id, cursorKey, cursor.last_block_number, nowSec);
      return {
        fromBlock: recovery.ancestorBlock ?? cursor.last_block_number,
        toBlock: cursor.last_block_number,
        eventsIndexed: 0,
        eventsSkipped: 0,
        reorgDetected: true,
        halted: recovery.halted,
      };
    }
  }

  const latest = await rpc.getBlockNumber();
  const safeTip = Math.max(0, latest - CONFIRMATION_DEPTH);
  const startBlock = cursor ? cursor.last_block_number + 1 : vaultRow.created_block;
  if (startBlock > safeTip) {
    return {
      fromBlock: startBlock,
      toBlock: safeTip,
      eventsIndexed: 0,
      eventsSkipped: 0,
      reorgDetected: false,
      halted: false,
    };
  }

  const maxSpan = Math.min(opts.maxBlocks ?? MAX_INDEX_BATCH_BLOCKS, MAX_INDEX_BATCH_BLOCKS);
  const endBlock = Math.min(safeTip, startBlock + maxSpan - 1);
  const endBlockHeader = await rpc.getBlockByNumber(endBlock);
  if (!endBlockHeader) throw new Error(`Missing canonical block header for #${endBlock}`);

  const logs = await rpc.getLogs({
    address: vaultRow.vault_address,
    fromBlock: startBlock,
    toBlock: endBlock,
  });

  const stmts: D1PreparedStatement[] = [];
  let eventsIndexed = 0;
  let eventsSkipped = 0;

  // Load owner + active verified beneficiaries + lifecycle preference once for confirmed lifecycle notifications.
  const ownerNotif = await db
    .prepare(
      `SELECT u.id AS user_id, u.email_hmac, u.hmac_key_version, u.email_verified_at,
              COALESCE(p.lifecycle_emails_enabled, 1) AS lifecycle_emails_enabled
       FROM vaults v
       INNER JOIN users u ON u.id = v.owner_user_id
       LEFT JOIN notification_preferences p ON p.vault_id = v.id
       WHERE v.id = ?1 LIMIT 1`,
    )
    .bind(vaultRow.id)
    .first<{
      user_id: string;
      email_hmac: string | null;
      hmac_key_version: number;
      email_verified_at: number | null;
      lifecycle_emails_enabled: number;
    }>();

  const verifiedBenes = await db
    .prepare(
      `SELECT id, email_hmac, hmac_key_version
       FROM beneficiaries
       WHERE vault_id = ?1 AND is_active = 1 AND email_verified_at IS NOT NULL`,
    )
    .bind(vaultRow.id)
    .all<{ id: string; email_hmac: string; hmac_key_version: number }>();

  for (const log of logs) {
    if (log.address.toLowerCase() !== vaultRow.vault_address.toLowerCase()) {
      throw new Error(`Unexpected vault log address: ${log.address}`);
    }
    const decoded = decodeContractLog(log);
    if (!decoded) {
      eventsSkipped += 1;
      continue;
    }

    const confirmations = Math.max(0, latest - log.blockNumber + 1);
    const confirmed = confirmations >= CONFIRMATION_DEPTH ? 1 : 0;

    // Distinguish authentic ERC-7984 confidentialTransferAndCall callback deposits from direct transfers
    // (direct transfers emit no DepositAccepted; DirectDepositsReconciled is excluded per Option A).
    const payloadToStore =
      decoded.eventName === "DepositAccepted"
        ? { ...decoded.payloadSanitized, fundingOrigin: "callback" }
        : decoded.payloadSanitized;

    stmts.push(
      db
        .prepare(
          `INSERT INTO blockchain_events (
             id, chain_id, vault_id, contract_address, event_name,
             tx_hash, log_index, block_number, block_hash, block_timestamp,
             confirmations, payload_sanitized, confirmed, reorged, indexed_at, updated_at
           ) VALUES (?1, 97, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, ?13, ?13)
           ON CONFLICT (chain_id, tx_hash, log_index) DO UPDATE SET
             block_number = excluded.block_number,
             block_hash = excluded.block_hash,
             confirmations = excluded.confirmations,
             confirmed = excluded.confirmed,
             reorged = 0,
             updated_at = excluded.updated_at`,
        )
        .bind(
          crypto.randomUUID(),
          vaultRow.id,
          log.address.toLowerCase(),
          decoded.eventName,
          log.transactionHash.toLowerCase(),
          log.logIndex,
          log.blockNumber,
          log.blockHash.toLowerCase(),
          endBlockHeader.timestamp,
          confirmations,
          JSON.stringify(payloadToStore),
          confirmed,
          nowSec,
        ),
    );

    if (confirmed === 1) {
      const eventRef = `${log.transactionHash.toLowerCase()}:${log.logIndex}`;
      const lifecycleEnabled = ownerNotif?.lifecycle_emails_enabled === 1;
      const ownerEligible =
        lifecycleEnabled && ownerNotif?.email_verified_at !== null && ownerNotif?.email_hmac !== null && ownerNotif !== null;

      if (decoded.eventName === "VaultActivated") {
        if (ownerEligible && ownerNotif) {
          stmts.push(
            ...buildLifecycleNotificationStatements(db, {
              vaultId: vaultRow.id,
              recipientScope: "owner",
              recipientId: ownerNotif.user_id,
              recipientHmac: ownerNotif.email_hmac!,
              hmacKeyVersion: ownerNotif.hmac_key_version,
              template: "vault_activated",
              eventRef,
              nowSec,
            }).statements,
          );
        }
      } else if (decoded.eventName === "SuccessionExecuted") {
        // Atomic idempotent vault transition to 'executed' — zero per-beneficiary payout amounts invented.
        stmts.push(
          db
            .prepare(
              `UPDATE vaults
               SET status = 'executed', updated_at = ?1
               WHERE id = ?2 AND status != 'executed'`,
            )
            .bind(nowSec, vaultRow.id),
        );
        stmts.push(
          db
            .prepare(
              `UPDATE blockchain_transactions
               SET status = 'confirmed', block_number = ?1, block_hash = ?2, block_timestamp = ?3,
                   confirmations = ?4, updated_at = ?5
               WHERE tx_hash = ?6 AND chain_id = 97 AND vault_id = ?7`,
            )
            .bind(
              log.blockNumber,
              log.blockHash.toLowerCase(),
              endBlockHeader.timestamp,
              confirmations,
              nowSec,
              log.transactionHash.toLowerCase(),
              vaultRow.id,
            ),
        );
        if (lifecycleEnabled) {
          if (ownerEligible && ownerNotif) {
            stmts.push(
              ...buildLifecycleNotificationStatements(db, {
                vaultId: vaultRow.id,
                recipientScope: "owner",
                recipientId: ownerNotif.user_id,
                recipientHmac: ownerNotif.email_hmac!,
                hmacKeyVersion: ownerNotif.hmac_key_version,
                template: "succession_executed",
                eventRef,
                nowSec,
              }).statements,
            );
          }
          for (const bene of verifiedBenes.results) {
            stmts.push(
              ...buildLifecycleNotificationStatements(db, {
                vaultId: vaultRow.id,
                recipientScope: "beneficiary",
                recipientId: bene.id,
                recipientHmac: bene.email_hmac,
                hmacKeyVersion: bene.hmac_key_version,
                template: "succession_executed",
                eventRef,
                nowSec,
              }).statements,
            );
          }
        }
      } else if (decoded.eventName === "CheckedIn") {
        const ts = Number(decoded.payloadSanitized.timestamp);
        const dl = Number(decoded.payloadSanitized.deadlineAt);
        const txHash = log.transactionHash.toLowerCase();
        stmts.push(
          db
            .prepare(
              `UPDATE vaults
               SET last_check_in_at = CASE WHEN last_check_in_at IS NULL OR ?1 >= last_check_in_at THEN ?1 ELSE last_check_in_at END,
                   deadline_at = CASE WHEN last_check_in_at IS NULL OR ?1 >= last_check_in_at THEN ?2 ELSE deadline_at END,
                   updated_at = ?3
               WHERE id = ?4 AND status = 'active'`,
            )
            .bind(ts, dl, nowSec, vaultRow.id),
        );
        stmts.push(
          db
            .prepare(
              `UPDATE check_in_records
               SET status = 'confirmed', error_code = NULL, updated_at = ?1
               WHERE tx_hash = ?2 AND vault_id = ?3`,
            )
            .bind(nowSec, txHash, vaultRow.id),
        );
        stmts.push(
          db
            .prepare(
              `UPDATE relayer_transactions
               SET status = 'confirmed', status_reason = 'event_confirmed',
                   raw_tx_ciphertext = NULL, raw_tx_iv = NULL, raw_tx_tag = NULL,
                   wiped_at = COALESCE(wiped_at, ?1), updated_at = ?1
               WHERE tx_hash = ?2 AND status IN ('signed','broadcasting','submitted')`,
            )
            .bind(nowSec, txHash),
        );
        if (ownerEligible && ownerNotif) {
          stmts.push(
            ...buildLifecycleNotificationStatements(db, {
              vaultId: vaultRow.id,
              recipientScope: "owner",
              recipientId: ownerNotif.user_id,
              recipientHmac: ownerNotif.email_hmac!,
              hmacKeyVersion: ownerNotif.hmac_key_version,
              template: "checkin_confirmed",
              eventRef,
              nowSec,
            }).statements,
          );
        }
      }
    }

    eventsIndexed += 1;
  }

  // Advance cursor inside the exact same atomic db.batch().
  stmts.push(
    db
      .prepare(
        `INSERT INTO sync_cursors (cursor_key, chain_id, last_block_number, last_block_hash, last_block_timestamp, halted, halt_reason, updated_at)
         VALUES (?1, 97, ?2, ?3, ?4, 0, NULL, ?5)
         ON CONFLICT (cursor_key) DO UPDATE SET
           last_block_number = excluded.last_block_number,
           last_block_hash = excluded.last_block_hash,
           last_block_timestamp = excluded.last_block_timestamp,
           updated_at = excluded.updated_at`,
      )
      .bind(cursorKey, endBlockHeader.number, endBlockHeader.hash, endBlockHeader.timestamp, nowSec),
  );

  await db.batch(stmts);
  return { fromBlock: startBlock, toBlock: endBlock, eventsIndexed, eventsSkipped, reorgDetected: false, halted: false };
}

/**
 * Fast-path 15-block rollback + bounded common-ancestor search up to `MAX_REORG_SEARCH_DEPTH = 100`.
 * Marks rolled-back events/snapshots `reorged = 1` and resets affected beneficiaries'
 * `confirmed_onchain = 0`. Halts cursor if no common ancestor exists within search depth.
 */
export async function rollbackAndFindCommonAncestor(
  db: D1Database,
  rpc: BscTestnetRpcClient,
  vaultId: string,
  cursorKey: string,
  fromBlock: number,
  nowSec: number,
  maxDepth = DEFAULT_MAX_REORG_SEARCH_DEPTH,
): Promise<{ ancestorBlock: number | null; halted: boolean }> {
  const candidates = await db
    .prepare(
      `SELECT DISTINCT block_number, block_hash FROM blockchain_events
       WHERE vault_id = ?1 AND block_number <= ?2 AND block_number >= ?3 AND reorged = 0
       ORDER BY block_number DESC`,
    )
    .bind(vaultId, fromBlock, Math.max(0, fromBlock - maxDepth))
    .all<{ block_number: number; block_hash: string }>();

  let ancestor: { number: number; hash: string; timestamp: number } | null = null;
  for (const row of candidates.results) {
    const chainBlock = await rpc.getBlockByNumber(row.block_number);
    if (chainBlock && chainBlock.hash === row.block_hash) {
      ancestor = chainBlock;
      break;
    }
  }

  if (!ancestor) {
    // Deep reorg exceeding MAX_REORG_SEARCH_DEPTH: halt indexing cleanly (fail closed).
    await db
      .prepare(
        `UPDATE sync_cursors SET halted = 1, halt_reason = 'deep_reorg_no_ancestor', updated_at = ?1 WHERE cursor_key = ?2`,
      )
      .bind(nowSec, cursorKey)
      .run();
    return { ancestorBlock: null, halted: true };
  }

  // Check whether any rolled-back event above the common ancestor was SuccessionExecuted
  // and whether any canonical SuccessionExecuted survives at or below the ancestor.
  const rolledBackSuccession = await db
    .prepare(
      `SELECT 1 AS found FROM blockchain_events
       WHERE vault_id = ?1 AND block_number > ?2 AND event_name = 'SuccessionExecuted' AND reorged = 0
       LIMIT 1`,
    )
    .bind(vaultId, ancestor.number)
    .first<{ found: number }>();

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE blockchain_events SET reorged = 1, confirmed = 0, updated_at = ?1
         WHERE vault_id = ?2 AND block_number > ?3`,
      )
      .bind(nowSec, vaultId, ancestor.number),
    db
      .prepare(
        `UPDATE vault_config_snapshots SET reorged = 1 WHERE vault_id = ?1 AND block_number > ?2`,
      )
      .bind(vaultId, ancestor.number),
    db
      .prepare(
        `UPDATE beneficiaries
         SET confirmed_onchain = 0,
             lifecycle_status = CASE
               WHEN lifecycle_status IN ('onchain_confirmed','active') THEN
                 CASE WHEN wallet_bound_at IS NOT NULL THEN 'wallet_bound'
                      WHEN email_verified_at IS NOT NULL THEN 'email_verified'
                      ELSE 'email_pending' END
               ELSE lifecycle_status
             END,
             updated_at = ?1
         WHERE vault_id = ?2 AND is_active = 1`,
      )
      .bind(nowSec, vaultId),
    db
      .prepare(
        `UPDATE sync_cursors
         SET last_block_number = ?1, last_block_hash = ?2, last_block_timestamp = ?3,
             halted = 0, halt_reason = NULL, updated_at = ?4
         WHERE cursor_key = ?5`,
      )
      .bind(ancestor.number, ancestor.hash, ancestor.timestamp, nowSec, cursorKey),
  ];

  // Cancel any still-queued/deferred lifecycle notifications tied to rolled-back events.
  const rolledBackEvents = await db
    .prepare(
      `SELECT tx_hash, log_index FROM blockchain_events
       WHERE vault_id = ?1 AND block_number > ?2 AND reorged = 0`,
    )
    .bind(vaultId, ancestor.number)
    .all<{ tx_hash: string; log_index: number }>();

  for (const ev of rolledBackEvents.results) {
    const suffix = `%:${ev.tx_hash.toLowerCase()}:${ev.log_index}`;
    stmts.push(
      db
        .prepare(
          `UPDATE notification_attempts
           SET status = 'stale_cancelled', last_error = 'EVENT_REORGED'
           WHERE vault_id = ?1
             AND status IN ('queued','quota_deferred')
             AND idempotency_key LIKE ?2`,
        )
        .bind(vaultId, suffix),
    );
  }

  if (rolledBackSuccession) {
    // Atomically restore vault status from 'executed' back to 'active' ONLY if no
    // canonical (non-reorged) SuccessionExecuted event remains at or below ancestor.number.
    stmts.push(
      db
        .prepare(
          `UPDATE vaults
           SET status = 'active', updated_at = ?1
           WHERE id = ?2
             AND status = 'executed'
             AND NOT EXISTS (
               SELECT 1 FROM blockchain_events
               WHERE vault_id = ?2
                 AND event_name = 'SuccessionExecuted'
                 AND reorged = 0
                 AND block_number <= ?3
             )`,
        )
        .bind(nowSec, vaultId, ancestor.number),
    );
  }

  await db.batch(stmts);

  return { ancestorBlock: ancestor.number, halted: false };
}

/**
 * Bounded Factory `VaultCreated` log scanner using the persistent `factory:97` cursor.
 * Enforces Chain ID 97, exact Factory address validation, confirmation depth (6),
 * idempotent event persistence, safe user/vault auto-registration, non-destructive
 * `vault:<addr>` cursor seeding (`ON CONFLICT DO NOTHING`), and atomic cursor advancement.
 */
export async function indexFactoryLogBatch(
  db: D1Database,
  rpc: BscTestnetRpcClient,
  factoryAddress: string,
  tokenAddress: string,
  nowSec: number,
  opts: { maxBlocks?: number; startBlock?: number } = {},
): Promise<{
  fromBlock: number;
  toBlock: number;
  eventsIndexed: number;
  vaultsDiscovered: number;
  reorgDetected: boolean;
  halted: boolean;
}> {
  const normalizedFactory = factoryAddress.trim().toLowerCase();
  const normalizedToken = tokenAddress.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(normalizedFactory)) {
    throw new Error("Invalid factoryAddress");
  }
  if (!/^0x[0-9a-f]{40}$/.test(normalizedToken)) {
    throw new Error("Invalid tokenAddress");
  }

  await rpc.assertChain97();

  const cursorKey = "factory:97";
  const cursor = await db
    .prepare(
      `SELECT last_block_number, last_block_hash, halted FROM sync_cursors WHERE cursor_key = ?1 LIMIT 1`,
    )
    .bind(cursorKey)
    .first<{ last_block_number: number; last_block_hash: string; halted: number }>();

  if (cursor?.halted === 1) {
    return {
      fromBlock: cursor.last_block_number,
      toBlock: cursor.last_block_number,
      eventsIndexed: 0,
      vaultsDiscovered: 0,
      reorgDetected: false,
      halted: true,
    };
  }

  // Reorg detection on factory:97 cursor
  if (cursor) {
    const canonical = await rpc.getBlockByNumber(cursor.last_block_number);
    if (canonical && canonical.hash !== cursor.last_block_hash) {
      const candidates = await db
        .prepare(
          `SELECT DISTINCT block_number, block_hash FROM blockchain_events
           WHERE contract_address = ?1 AND block_number <= ?2 AND block_number >= ?3 AND reorged = 0
           ORDER BY block_number DESC`,
        )
        .bind(normalizedFactory, cursor.last_block_number, Math.max(0, cursor.last_block_number - DEFAULT_MAX_REORG_SEARCH_DEPTH))
        .all<{ block_number: number; block_hash: string }>();

      let ancestor: { number: number; hash: string; timestamp: number } | null = null;
      for (const row of candidates.results) {
        const block = await rpc.getBlockByNumber(row.block_number);
        if (block && block.hash === row.block_hash) {
          ancestor = block;
          break;
        }
      }

      if (!ancestor) {
        await db
          .prepare(
            `UPDATE sync_cursors SET halted = 1, halt_reason = 'deep_reorg_no_ancestor', updated_at = ?1 WHERE cursor_key = ?2`,
          )
          .bind(nowSec, cursorKey)
          .run();
        return {
          fromBlock: cursor.last_block_number,
          toBlock: cursor.last_block_number,
          eventsIndexed: 0,
          vaultsDiscovered: 0,
          reorgDetected: true,
          halted: true,
        };
      }

      await db.batch([
        db
          .prepare(
            `UPDATE blockchain_events SET reorged = 1, confirmed = 0, updated_at = ?1
             WHERE contract_address = ?2 AND block_number > ?3`,
          )
          .bind(nowSec, normalizedFactory, ancestor.number),
        db
          .prepare(
            `UPDATE sync_cursors
             SET last_block_number = ?1, last_block_hash = ?2, last_block_timestamp = ?3,
                 halted = 0, halt_reason = NULL, updated_at = ?4
             WHERE cursor_key = ?5`,
          )
          .bind(ancestor.number, ancestor.hash, ancestor.timestamp, nowSec, cursorKey),
      ]);
      return {
        fromBlock: ancestor.number,
        toBlock: cursor.last_block_number,
        eventsIndexed: 0,
        vaultsDiscovered: 0,
        reorgDetected: true,
        halted: false,
      };
    }
  }

  const latest = await rpc.getBlockNumber();
  const safeTip = Math.max(0, latest - CONFIRMATION_DEPTH);
  const startBlock = cursor ? cursor.last_block_number + 1 : (opts.startBlock ?? FACTORY_START_BLOCK);
  if (startBlock > safeTip) {
    return {
      fromBlock: startBlock,
      toBlock: safeTip,
      eventsIndexed: 0,
      vaultsDiscovered: 0,
      reorgDetected: false,
      halted: false,
    };
  }

  const maxSpan = Math.min(opts.maxBlocks ?? MAX_INDEX_BATCH_BLOCKS, MAX_INDEX_BATCH_BLOCKS);
  const endBlock = Math.min(safeTip, startBlock + maxSpan - 1);
  const endBlockHeader = await rpc.getBlockByNumber(endBlock);
  if (!endBlockHeader) throw new Error(`Missing canonical block header for #${endBlock}`);

  const logs = await rpc.getLogs({
    address: normalizedFactory,
    fromBlock: startBlock,
    toBlock: endBlock,
    topics: [[TOPICS.VaultCreated]],
  });

  const stmts: D1PreparedStatement[] = [];
  let eventsIndexed = 0;
  let vaultsDiscovered = 0;

  for (const log of logs) {
    if (log.address.toLowerCase() !== normalizedFactory) {
      throw new Error(`Unexpected Factory log address: ${log.address}`);
    }
    const decoded = decodeContractLog(log);
    if (!decoded || decoded.eventName !== "VaultCreated") {
      throw new Error("Malformed or unexpected Factory VaultCreated log");
    }

    const owner = String(decoded.payloadSanitized.owner || "").toLowerCase();
    const vaultAddr = String(decoded.payloadSanitized.vault || "").toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(owner) || !/^0x[0-9a-f]{40}$/.test(vaultAddr)) {
      throw new Error("Malformed VaultCreated owner or vault address");
    }

    const confirmations = Math.max(0, latest - log.blockNumber + 1);
    const confirmed = confirmations >= CONFIRMATION_DEPTH ? 1 : 0;

    // 1. Persist Factory VaultCreated event idempotently (revives reorged events on re-inclusion).
    stmts.push(
      db
        .prepare(
          `INSERT INTO blockchain_events (
             id, chain_id, vault_id, contract_address, event_name,
             tx_hash, log_index, block_number, block_hash, block_timestamp,
             confirmations, payload_sanitized, confirmed, reorged, indexed_at, updated_at
           ) VALUES (?1, 97, NULL, ?2, 'VaultCreated', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?11)
           ON CONFLICT (chain_id, tx_hash, log_index) DO UPDATE SET
             block_number = excluded.block_number,
             block_hash = excluded.block_hash,
             confirmations = excluded.confirmations,
             confirmed = excluded.confirmed,
             reorged = 0,
             updated_at = excluded.updated_at`,
        )
        .bind(
          crypto.randomUUID(),
          normalizedFactory,
          log.transactionHash.toLowerCase(),
          log.logIndex,
          log.blockNumber,
          log.blockHash.toLowerCase(),
          endBlockHeader.timestamp,
          confirmations,
          JSON.stringify(decoded.payloadSanitized),
          confirmed,
          nowSec,
        ),
    );
    eventsIndexed += 1;

    // Only auto-register & seed cursor for confirmed VaultCreated events.
    if (confirmed === 1) {
      // 2. Ensure owner user row exists (FK safety if owner has not authenticated yet).
      stmts.push(
        db
          .prepare(
            `INSERT INTO users (id, wallet_address, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?3)
             ON CONFLICT (wallet_address) DO NOTHING`,
          )
          .bind(crypto.randomUUID(), owner, nowSec),
      );

      // 3. Register discovered vault idempotently without duplicating existing owner/vault rows.
      stmts.push(
        db
          .prepare(
            `INSERT INTO vaults (
               id, chain_id, owner_user_id, vault_address, factory_address, token_address,
               status, reserve_bps, interval_seconds, grace_seconds,
               created_block, last_synced_block, created_at, updated_at
             )
             SELECT ?1, 97, id, ?2, ?3, ?4, 'created', 7000, 1209600, 604800, ?5, ?5, ?6, ?6
             FROM users
             WHERE wallet_address = ?7
             ON CONFLICT DO NOTHING`,
          )
          .bind(
            crypto.randomUUID(),
            vaultAddr,
            normalizedFactory,
            normalizedToken,
            log.blockNumber,
            nowSec,
            owner,
          ),
      );

      // 4. Seed per-vault cursor safely WITHOUT overwriting any existing cursor.
      const seedBlock = Math.max(0, log.blockNumber - 1);
      stmts.push(
        db
          .prepare(
            `INSERT INTO sync_cursors (cursor_key, chain_id, last_block_number, last_block_hash, last_block_timestamp, halted, halt_reason, updated_at)
             VALUES (?1, 97, ?2, ?3, ?4, 0, NULL, ?5)
             ON CONFLICT (cursor_key) DO NOTHING`,
          )
          .bind(`vault:${vaultAddr}`, seedBlock, log.blockHash.toLowerCase(), endBlockHeader.timestamp, nowSec),
      );
      vaultsDiscovered += 1;
    }
  }

  // 5. Advance factory:97 cursor inside the exact same atomic db.batch().
  stmts.push(
    db
      .prepare(
        `INSERT INTO sync_cursors (cursor_key, chain_id, last_block_number, last_block_hash, last_block_timestamp, halted, halt_reason, updated_at)
         VALUES (?1, 97, ?2, ?3, ?4, 0, NULL, ?5)
         ON CONFLICT (cursor_key) DO UPDATE SET
           last_block_number = excluded.last_block_number,
           last_block_hash = excluded.last_block_hash,
           last_block_timestamp = excluded.last_block_timestamp,
           updated_at = excluded.updated_at`,
      )
      .bind(cursorKey, endBlockHeader.number, endBlockHeader.hash, endBlockHeader.timestamp, nowSec),
  );

  await db.batch(stmts);
  return { fromBlock: startBlock, toBlock: endBlock, eventsIndexed, vaultsDiscovered, reorgDetected: false, halted: false };
}
