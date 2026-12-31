import { Hono } from "hono";
import { ZERO_ADDRESS } from "../auth/crypto";
import { errorResponse, requireSessionAndCsrf, type AuthAppEnv } from "../auth/routes";
import { consumeRateLimitBucket } from "../db/rate-limit";
import { BscTestnetRpcClient, SYNC_MAX_RPC_CALLS } from "./rpc";
import { CONFIRMATION_DEPTH, FACTORY_START_BLOCK, syncVaultFromChain } from "./sync";

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function makeRpc(env: AuthAppEnv["Bindings"], maxCalls = SYNC_MAX_RPC_CALLS): BscTestnetRpcClient {
  return new BscTestnetRpcClient({
    primaryUrl: env.BSC_TESTNET_RPC_PRIMARY,
    fallbackUrl: env.BSC_TESTNET_RPC_FALLBACK,
    maxCalls,
  });
}

export const vaultRoutes = new Hono<AuthAppEnv>();

// ---------------------------------------------------------------------------
// GET /api/v1/vaults/mine
// ---------------------------------------------------------------------------
vaultRoutes.get("/api/v1/vaults/mine", async (c) => {
  const denied = await requireSessionAndCsrf(c, false);
  if (denied) return denied;

  const session = c.get("session");
  const vault = await c.env.DB.prepare(
    `SELECT id, vault_address, factory_address, token_address, status,
            reserve_bps, interval_seconds, grace_seconds, last_check_in_at, deadline_at,
            onchain_nonce, deposits_paused, withdrawals_paused, succession_paused,
            beneficiary_count, created_block, last_synced_block
     FROM vaults WHERE owner_user_id = ?1 LIMIT 1`,
  )
    .bind(session.user_id)
    .first<{
      id: string;
      vault_address: string;
      factory_address: string;
      token_address: string;
      status: string;
      reserve_bps: number;
      interval_seconds: number;
      grace_seconds: number;
      last_check_in_at: number | null;
      deadline_at: number | null;
      onchain_nonce: string;
      deposits_paused: number;
      withdrawals_paused: number;
      succession_paused: number;
      beneficiary_count: number;
      created_block: number;
      last_synced_block: number;
    }>();

  if (!vault) {
    return errorResponse(c, 404, "NOT_FOUND", "No vault registered for this account.");
  }

  return c.json(
    {
      vaultAddress: vault.vault_address,
      factoryAddress: vault.factory_address,
      tokenAddress: vault.token_address,
      status: vault.status,
      reserveBps: vault.reserve_bps,
      intervalSeconds: vault.interval_seconds,
      graceSeconds: vault.grace_seconds,
      lastCheckInAt: vault.last_check_in_at,
      deadlineAt: vault.deadline_at,
      onchainNonce: vault.onchain_nonce,
      depositsPaused: vault.deposits_paused === 1,
      withdrawalsPaused: vault.withdrawals_paused === 1,
      successionPaused: vault.succession_paused === 1,
      // Derived count maintained from active D1 beneficiaries (not a raw event field).
      beneficiaryCount: vault.beneficiary_count,
      createdBlock: vault.created_block,
      lastSyncedBlock: vault.last_synced_block,
      depositPauseDisclosure:
        "Deposits pause rejects callback deposits (confidentialTransferAndCall) only; direct ERC-7984 transfers bypass the vault callback and are quarantined until unpaused.",
    },
    200,
  );
});

// ---------------------------------------------------------------------------
// POST /api/v1/vaults/register (separate VaultFactory.vaultOf lookup)
// ---------------------------------------------------------------------------
vaultRoutes.post("/api/v1/vaults/register", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const rpc = makeRpc(c.env, 5);

  let vaultAddress: string;
  let blockNumber: number;
  let blockHash: string;
  let blockTimestamp: number;
  try {
    await rpc.assertChain97();
    vaultAddress = await rpc.readFactoryVaultOf(c.env.FACTORY_ADDRESS, session.wallet_address);
    if (!vaultAddress || vaultAddress === ZERO_ADDRESS) {
      return errorResponse(c, 404, "NOT_FOUND", "No FamilyVault found on-chain for connected wallet.");
    }
    const latest = await rpc.getBlockNumber();
    const safeBlockNum = Math.max(FACTORY_START_BLOCK, latest - CONFIRMATION_DEPTH);
    const block = await rpc.getBlockByNumber(safeBlockNum);
    if (!block) throw new Error("Unable to fetch block header");
    blockNumber = block.number;
    blockHash = block.hash;
    blockTimestamp = block.timestamp;
  } catch {
    return errorResponse(c, 503, "RELAYER_UNAVAILABLE", "Unable to verify vault on BNB Smart Chain Testnet.");
  }

  const now = nowSeconds();
  const vaultId = crypto.randomUUID();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO vaults (
           id, chain_id, owner_user_id, vault_address, factory_address, token_address,
           status, reserve_bps, interval_seconds, grace_seconds,
           created_block, last_synced_block, created_at, updated_at
         ) VALUES (?1, 97, ?2, ?3, ?4, ?5, 'created', 7000, 1209600, 604800, ?6, ?6, ?7, ?7)
         ON CONFLICT(owner_user_id) DO NOTHING`,
      ).bind(
        vaultId,
        session.user_id,
        vaultAddress.toLowerCase(),
        c.env.FACTORY_ADDRESS.toLowerCase(),
        c.env.CUSDC_MOCK_ADDRESS.toLowerCase(),
        blockNumber,
        now,
      ),
      c.env.DB.prepare(
        `INSERT INTO sync_cursors (cursor_key, chain_id, last_block_number, last_block_hash, last_block_timestamp, halted, halt_reason, updated_at)
         VALUES (?1, 97, ?2, ?3, ?4, 0, NULL, ?5)
         ON CONFLICT(cursor_key) DO NOTHING`,
      ).bind(`vault:${vaultAddress.toLowerCase()}`, blockNumber, blockHash, blockTimestamp, now),
    ]);
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to register vault.");
  }

  return c.json({ ok: true, vaultAddress: vaultAddress.toLowerCase(), chainId: 97 }, 200);
});

// ---------------------------------------------------------------------------
// POST /api/v1/vaults/mine/sync (13 required RPC calls, 15 max, no Multicall)
// ---------------------------------------------------------------------------
vaultRoutes.post("/api/v1/vaults/mine/sync", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const vault = await c.env.DB.prepare(
    `SELECT id, vault_address, owner_user_id FROM vaults WHERE owner_user_id = ?1 LIMIT 1`,
  )
    .bind(session.user_id)
    .first<{ id: string; vault_address: string; owner_user_id: string }>();

  if (!vault) {
    return errorResponse(c, 404, "NOT_FOUND", "No vault registered for this account.");
  }

  const rl = await consumeRateLimitBucket(c.env.DB, `vault:sync:${vault.id}`, nowSeconds(), 600, 6);
  if (!rl.allowed) {
    return rl.reason === "QUOTA_DEGRADED"
      ? errorResponse(c, 503, "QUOTA_DEGRADED", "Service temporarily throttled.")
      : errorResponse(c, 429, "RATE_LIMITED", "Vault sync rate limit exceeded.");
  }

  const rpc = makeRpc(c.env, SYNC_MAX_RPC_CALLS);
  try {
    const res = await syncVaultFromChain(c.env.DB, rpc, vault, nowSeconds());
    return c.json(
      {
        ok: true,
        blockNumber: res.blockNumber,
        blockHash: res.blockHash,
        status: res.snapshot.status,
        beneficiaryCount: res.snapshot.wallets.length,
        rpcCalls: res.rpcCalls,
      },
      200,
    );
  } catch {
    // Fail closed — never mark beneficiaries confirmed_onchain when RPC verification fails.
    return errorResponse(c, 503, "RELAYER_UNAVAILABLE", "Unable to verify vault state on Chain 97.");
  }
});

// ---------------------------------------------------------------------------
// GET /api/v1/vaults/mine/readiness
// ---------------------------------------------------------------------------
vaultRoutes.get("/api/v1/vaults/mine/readiness", async (c) => {
  const denied = await requireSessionAndCsrf(c, false);
  if (denied) return denied;

  const session = c.get("session");
  const vault = await c.env.DB.prepare(`SELECT id FROM vaults WHERE owner_user_id = ?1 LIMIT 1`)
    .bind(session.user_id)
    .first<{ id: string }>();

  const ownerEmailVerified = session.email_verified_at !== null;
  if (!vault) {
    return c.json(
      {
        ownerEmailVerified,
        beneficiariesCount: 0,
        allBeneficiaryEmailsVerified: false,
        allBeneficiaryWalletsBound: false,
        allBeneficiariesConfirmedOnchain: false,
        readyToActivate: false,
      },
      200,
    );
  }

  const rows = await c.env.DB.prepare(
    `SELECT email_verified_at, wallet_bound_at, confirmed_onchain, lifecycle_status
     FROM beneficiaries WHERE vault_id = ?1 AND is_active = 1`,
  )
    .bind(vault.id)
    .all<{
      email_verified_at: number | null;
      wallet_bound_at: number | null;
      confirmed_onchain: number;
      lifecycle_status: string;
    }>();

  const list = rows.results;
  const beneficiariesCount = list.length;
  const allBeneficiaryEmailsVerified = beneficiariesCount >= 1 && list.every((r) => r.email_verified_at !== null);
  const allBeneficiaryWalletsBound = beneficiariesCount >= 1 && list.every((r) => r.wallet_bound_at !== null);
  const allBeneficiariesConfirmedOnchain =
    beneficiariesCount >= 1 &&
    list.every(
      (r) =>
        r.confirmed_onchain === 1 &&
        (r.lifecycle_status === "onchain_confirmed" || r.lifecycle_status === "active"),
    );

  return c.json(
    {
      ownerEmailVerified,
      beneficiariesCount,
      allBeneficiaryEmailsVerified,
      allBeneficiaryWalletsBound,
      allBeneficiariesConfirmedOnchain,
      readyToActivate:
        beneficiariesCount >= 1 &&
        allBeneficiariesConfirmedOnchain,
    },
    200,
  );
});

// ---------------------------------------------------------------------------
// POST /api/v1/vaults/mine/transactions/track (independent Chain 97 verification)
// ---------------------------------------------------------------------------
vaultRoutes.post("/api/v1/vaults/mine/transactions/track", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const vault = await c.env.DB.prepare(`SELECT id, vault_address FROM vaults WHERE owner_user_id = ?1 LIMIT 1`)
    .bind(session.user_id)
    .first<{ id: string; vault_address: string }>();
  if (!vault) {
    return errorResponse(c, 404, "NOT_FOUND", "No vault registered for this account.");
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid JSON request body.");
  }

  const txHash = typeof body.txHash === "string" ? body.txHash.trim().toLowerCase() : "";
  const kind = typeof body.kind === "string" && body.kind.trim().length > 0 ? body.kind.trim() : "unknown";
  if (!/^0x[0-9a-f]{64}$/.test(txHash)) {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Valid 32-byte transaction hash required.");
  }

  const rpc = makeRpc(c.env, 5);
  try {
    await rpc.assertChain97();
    const receipt = await rpc.getTransactionReceipt(txHash);
    if (!receipt) {
      return c.json({ txHash, kind, status: "pending", confirmations: 0 }, 202);
    }

    const latest = await rpc.getBlockNumber();
    const confirmations = Math.max(0, latest - receipt.blockNumber + 1);
    const status =
      receipt.status !== 1 ? "failed" : confirmations >= CONFIRMATION_DEPTH ? "confirmed" : "pending";
    const now = nowSeconds();

    await c.env.DB.prepare(
      `INSERT INTO blockchain_transactions (
         id, chain_id, tx_hash, vault_id, kind, from_address, to_address,
         block_number, block_hash, confirmations, status, created_at, updated_at
       ) VALUES (?1, 97, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)
       ON CONFLICT(tx_hash) DO UPDATE SET
         block_number = excluded.block_number,
         block_hash = excluded.block_hash,
         confirmations = excluded.confirmations,
         status = excluded.status,
         updated_at = excluded.updated_at`,
    )
      .bind(
        crypto.randomUUID(),
        txHash,
        vault.id,
        kind,
        receipt.from,
        receipt.to ?? vault.vault_address,
        receipt.blockNumber,
        receipt.blockHash,
        confirmations,
        status,
        now,
      )
      .run();

    return c.json({ txHash, kind, status, blockNumber: receipt.blockNumber, blockHash: receipt.blockHash, confirmations }, 200);
  } catch {
    return errorResponse(c, 503, "RELAYER_UNAVAILABLE", "Unable to verify transaction on Chain 97.");
  }
});

// ---------------------------------------------------------------------------
// GET /api/v1/vaults/mine/transactions
// ---------------------------------------------------------------------------
vaultRoutes.get("/api/v1/vaults/mine/transactions", async (c) => {
  const denied = await requireSessionAndCsrf(c, false);
  if (denied) return denied;

  const session = c.get("session");
  const vault = await c.env.DB.prepare(`SELECT id FROM vaults WHERE owner_user_id = ?1 LIMIT 1`)
    .bind(session.user_id)
    .first<{ id: string }>();
  if (!vault) return c.json({ items: [], nextCursor: null }, 200);

  const rows = await c.env.DB.prepare(
    `SELECT tx_hash, kind, status, block_number, block_hash, confirmations, created_at
     FROM blockchain_transactions
     WHERE vault_id = ?1
     ORDER BY created_at DESC
     LIMIT 50`,
  )
    .bind(vault.id)
    .all<{
      tx_hash: string;
      kind: string;
      status: string;
      block_number: number | null;
      block_hash: string | null;
      confirmations: number;
      created_at: number;
    }>();

  return c.json(
    {
      items: rows.results.map((r) => ({
        txHash: r.tx_hash,
        kind: r.kind,
        status: r.status,
        blockNumber: r.block_number,
        blockHash: r.block_hash,
        confirmations: r.confirmations,
        createdAt: r.created_at,
      })),
      nextCursor: null,
    },
    200,
  );
});

// ---------------------------------------------------------------------------
// GET /api/v1/vaults/mine/activity (unified, zero-migration feed)
// Combines blockchain_events, blockchain_transactions, and check_in_records.
// ---------------------------------------------------------------------------
vaultRoutes.get("/api/v1/vaults/mine/activity", async (c) => {
  const denied = await requireSessionAndCsrf(c, false);
  if (denied) return denied;

  const session = c.get("session");
  const vault = await c.env.DB.prepare(`SELECT id FROM vaults WHERE owner_user_id = ?1 LIMIT 1`)
    .bind(session.user_id)
    .first<{ id: string }>();

  const rawLimit = Number(c.req.query("limit") ?? "25");
  const limit = Number.isInteger(rawLimit) && rawLimit >= 1 && rawLimit <= 50 ? rawLimit : 25;
  const rawOffset = Number(c.req.query("offset") ?? "0");
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

  if (!vault) {
    return c.json({ items: [], total: 0, limit, offset, hasMore: false }, 200);
  }

  const [eventsRes, txRes, ciRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, event_name, tx_hash, log_index, block_number, block_timestamp, confirmations, confirmed, reorged
       FROM blockchain_events
       WHERE vault_id = ?1
       ORDER BY block_timestamp DESC, log_index DESC
       LIMIT 100`,
    )
      .bind(vault.id)
      .all<{
        id: string;
        event_name: string;
        tx_hash: string;
        log_index: number;
        block_number: number;
        block_timestamp: number;
        confirmations: number;
        confirmed: number;
        reorged: number;
      }>(),
    c.env.DB.prepare(
      `SELECT tx_hash, kind, status, block_number, confirmations, created_at
       FROM blockchain_transactions
       WHERE vault_id = ?1
       ORDER BY created_at DESC
       LIMIT 100`,
    )
      .bind(vault.id)
      .all<{
        tx_hash: string;
        kind: string;
        status: string;
        block_number: number | null;
        confirmations: number;
        created_at: number;
      }>(),
    c.env.DB.prepare(
      `SELECT id, mode, status, tx_hash, created_at
       FROM check_in_records
       WHERE vault_id = ?1
       ORDER BY created_at DESC
       LIMIT 100`,
    )
      .bind(vault.id)
      .all<{
        id: string;
        mode: string;
        status: string;
        tx_hash: string | null;
        created_at: number;
      }>(),
  ]);

  interface UnifiedItem {
    id: string;
    source: "onchain_event" | "onchain_tx" | "offchain_checkin";
    category: string;
    title: string;
    status: string;
    reorged: boolean;
    txHash: string | null;
    blockNumber: number | null;
    confirmations: number | null;
    timestamp: number;
  }

  const all: UnifiedItem[] = [];
  const txHashesWithEvents = new Set<string>();

  for (const ev of eventsRes.results) {
    txHashesWithEvents.add(ev.tx_hash.toLowerCase());
    all.push({
      id: `ev:${ev.id}`,
      source: "onchain_event",
      category: ev.event_name,
      title: ev.event_name.replace(/([a-z])([A-Z])/g, "$1 $2"),
      status: ev.reorged === 1 ? "reorged" : ev.confirmed === 1 ? "confirmed" : "pending",
      reorged: ev.reorged === 1,
      txHash: ev.tx_hash.toLowerCase(),
      blockNumber: ev.block_number,
      confirmations: ev.confirmations,
      timestamp: ev.block_timestamp,
    });
  }

  for (const tx of txRes.results) {
    const hash = tx.tx_hash.toLowerCase();
    if (txHashesWithEvents.has(hash)) continue;
    all.push({
      id: `tx:${hash}`,
      source: "onchain_tx",
      category: tx.kind,
      title: tx.kind.replace(/[_-]+/g, " ").replace(/^\w/, (ch) => ch.toUpperCase()),
      status: tx.status,
      reorged: tx.status === "reorged",
      txHash: hash,
      blockNumber: tx.block_number,
      confirmations: tx.confirmations,
      timestamp: tx.created_at,
    });
  }

  for (const ci of ciRes.results) {
    const hash = ci.tx_hash ? ci.tx_hash.toLowerCase() : null;
    if (hash && txHashesWithEvents.has(hash)) continue;
    all.push({
      id: `ci:${ci.id}`,
      source: "offchain_checkin",
      category: ci.mode === "relayed" ? "relayed_checkin" : "direct_checkin",
      title: ci.mode === "relayed" ? "Relayed check-in" : "Direct check-in",
      status: ci.status,
      reorged: false,
      txHash: hash,
      blockNumber: null,
      confirmations: null,
      timestamp: ci.created_at,
    });
  }

  all.sort((a, b) => (b.timestamp !== a.timestamp ? b.timestamp - a.timestamp : b.id.localeCompare(a.id)));

  const page = all.slice(offset, offset + limit);
  c.header("Cache-Control", "no-store");
  return c.json(
    {
      items: page,
      total: all.length,
      limit,
      offset,
      hasMore: offset + page.length < all.length,
    },
    200,
  );
});
