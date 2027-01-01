import { Hono, type Context } from "hono";
import { errorResponse, requireSessionAndCsrf, type AuthAppEnv } from "../auth/routes";
import {
  decryptBeneficiaryMessage,
  decryptBeneficiaryName,
  encryptBeneficiaryMessage,
  encryptBeneficiaryName,
  MAX_BENEFICIARY_NAME_LENGTH,
  MAX_PERSONAL_MESSAGE_LENGTH,
  normalizeBeneficiaryName,
  normalizePersonalMessage,
  ProfileConfigError,
} from "../crypto/messageEnvelope";
import type { Env } from "../env";
import { BscTestnetRpcClient } from "../indexer/rpc";

/**
 * Authoritative pre-mutation guard ensuring a vault has not executed on-chain.
 * Rejects immediately when D1 already records `executed`; otherwise performs a
 * read-only Chain 97 `eth_chainId` + `FamilyVault.status()` check and fails closed
 * with 503 if chain status cannot be reliably established.
 */
export async function requireVaultNotExecutedOnchain(
  c: Context<AuthAppEnv>,
  env: Env,
  vaultAddress: string,
  d1VaultStatus: string,
  subjectLabel: string,
): Promise<Response | null> {
  if (d1VaultStatus === "executed") {
    return errorResponse(
      c,
      409,
      "VALIDATION_ERROR",
      `${subjectLabel} are locked after vault succession has executed.`,
    );
  }

  let onchainStatus: "created" | "active" | "executed";
  try {
    const rpc = new BscTestnetRpcClient({
      primaryUrl: env.BSC_TESTNET_RPC_PRIMARY,
      fallbackUrl: env.BSC_TESTNET_RPC_FALLBACK,
      maxCalls: 2,
    });
    await rpc.assertChain97();
    onchainStatus = await rpc.readFamilyVaultStatus(vaultAddress, "latest");
  } catch {
    return errorResponse(
      c,
      503,
      "QUOTA_DEGRADED",
      "Unable to verify vault succession status on-chain. Please retry.",
    );
  }

  if (onchainStatus === "executed") {
    return errorResponse(
      c,
      409,
      "VALIDATION_ERROR",
      `${subjectLabel} are locked because vault succession has executed on-chain.`,
    );
  }

  return null;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

interface OwnedBeneficiaryRow {
  id: string;
  vault_id: string;
  vault_address: string;
  vault_status: string;
  name_ciphertext: unknown;
  name_iv: unknown;
  name_tag: unknown;
  name_key_version: number | null;
  message_ciphertext: unknown;
  message_iv: unknown;
  message_tag: unknown;
  message_key_version: number | null;
  message_updated_at: number | null;
}

async function loadOwnedActiveBeneficiary(
  db: D1Database,
  userId: string,
  beneficiaryId: string,
): Promise<OwnedBeneficiaryRow | null> {
  return db
    .prepare(
      `SELECT b.id, b.vault_id, v.vault_address, v.status AS vault_status,
              b.name_ciphertext, b.name_iv, b.name_tag, b.name_key_version,
              m.message_ciphertext, m.message_iv, m.message_tag, m.message_key_version,
              m.updated_at AS message_updated_at
       FROM beneficiaries b
       INNER JOIN vaults v ON v.id = b.vault_id
       LEFT JOIN beneficiary_messages m
         ON m.beneficiary_id = b.id AND m.vault_id = b.vault_id
       WHERE b.id = ?1 AND v.owner_user_id = ?2 AND b.is_active = 1
       LIMIT 1`,
    )
    .bind(beneficiaryId, userId)
    .first<OwnedBeneficiaryRow>();
}

export const beneficiaryProfileRoutes = new Hono<AuthAppEnv>();

// ---------------------------------------------------------------------------
// GET /api/v1/vaults/mine/beneficiaries/:id/profile
// Owner-scoped profile & personal message read (pre- or post-execution read).
// Never returns ciphertext, IV, tag, or key material.
// ---------------------------------------------------------------------------
beneficiaryProfileRoutes.get("/api/v1/vaults/mine/beneficiaries/:id/profile", async (c) => {
  const denied = await requireSessionAndCsrf(c, false);
  if (denied) return denied;

  const session = c.get("session");
  const beneId = c.req.param("id");
  const row = await loadOwnedActiveBeneficiary(c.env.DB, session.user_id, beneId);
  if (!row) {
    return errorResponse(c, 404, "NOT_FOUND", "Active beneficiary not found.");
  }

  const hasName = row.name_ciphertext !== null && row.name_iv !== null && row.name_tag !== null;
  let fullName: string | null = null;
  let nameUnavailable = false;
  if (hasName) {
    try {
      fullName = await decryptBeneficiaryName(
        c.env,
        row.id,
        row.name_ciphertext,
        row.name_iv,
        row.name_tag,
        row.name_key_version,
      );
    } catch {
      nameUnavailable = true;
    }
  }

  const hasMessage =
    row.message_ciphertext !== null && row.message_iv !== null && row.message_tag !== null;
  let message: string | null = null;
  let messageUnavailable = false;
  if (hasMessage) {
    try {
      message = await decryptBeneficiaryMessage(
        c.env,
        row.vault_id,
        row.id,
        row.message_ciphertext,
        row.message_iv,
        row.message_tag,
        row.message_key_version,
      );
    } catch {
      messageUnavailable = true;
    }
  }

  c.header("Cache-Control", "no-store");
  return c.json(
    {
      id: row.id,
      hasName,
      fullName,
      nameUnavailable,
      hasMessage,
      message,
      messageUnavailable,
      messageUpdatedAt: row.message_updated_at ?? null,
      vaultStatus: row.vault_status,
      editingLocked: row.vault_status === "executed",
    },
    200,
  );
});

// ---------------------------------------------------------------------------
// PUT /api/v1/vaults/mine/beneficiaries/:id/name
// Owner-scoped encrypted beneficiary name update (1..80 chars).
// Locked once vault succession has executed.
// ---------------------------------------------------------------------------
beneficiaryProfileRoutes.put("/api/v1/vaults/mine/beneficiaries/:id/name", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const beneId = c.req.param("id");
  const row = await loadOwnedActiveBeneficiary(c.env.DB, session.user_id, beneId);
  if (!row) {
    return errorResponse(c, 404, "NOT_FOUND", "Active beneficiary not found.");
  }
  const locked = await requireVaultNotExecutedOnchain(
    c,
    c.env,
    row.vault_address,
    row.vault_status,
    "Beneficiary profiles",
  );
  if (locked) return locked;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid JSON request body.");
  }

  const name = normalizeBeneficiaryName(body.name ?? body.fullName);
  if (!name) {
    return errorResponse(
      c,
      400,
      "VALIDATION_ERROR",
      `Beneficiary full name must be between 1 and ${MAX_BENEFICIARY_NAME_LENGTH} characters.`,
    );
  }

  let encrypted: Awaited<ReturnType<typeof encryptBeneficiaryName>>;
  try {
    encrypted = await encryptBeneficiaryName(c.env, row.id, name);
  } catch (err) {
    if (err instanceof ProfileConfigError) {
      return errorResponse(c, 503, "QUOTA_DEGRADED", "Profile encryption configuration unavailable.");
    }
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to encrypt beneficiary name.");
  }

  const now = nowSeconds();
  try {
    const upd = await c.env.DB.prepare(
      `UPDATE beneficiaries
       SET name_ciphertext = ?1, name_iv = ?2, name_tag = ?3, name_key_version = ?4, updated_at = ?5
       WHERE id = ?6 AND vault_id = ?7 AND is_active = 1
         AND EXISTS (SELECT 1 FROM vaults v WHERE v.id = ?7 AND v.owner_user_id = ?8 AND v.status != 'executed')`,
    )
      .bind(
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.tag,
        encrypted.keyVersion,
        now,
        row.id,
        row.vault_id,
        session.user_id,
      )
      .run();

    if ((upd.meta?.changes ?? 0) !== 1) {
      return errorResponse(
        c,
        409,
        "VALIDATION_ERROR",
        "Beneficiary could not be updated because the vault or beneficiary state changed.",
      );
    }
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to save beneficiary name.");
  }

  c.header("Cache-Control", "no-store");
  return c.json({ id: row.id, hasName: true, fullName: name }, 200);
});

// ---------------------------------------------------------------------------
// PUT /api/v1/vaults/mine/beneficiaries/:id/message
// Owner-scoped encrypted personal message upsert (0..2,000 chars).
// An empty message deletes any existing saved message row.
// Locked once vault succession has executed.
// ---------------------------------------------------------------------------
beneficiaryProfileRoutes.put("/api/v1/vaults/mine/beneficiaries/:id/message", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const beneId = c.req.param("id");
  const row = await loadOwnedActiveBeneficiary(c.env.DB, session.user_id, beneId);
  if (!row) {
    return errorResponse(c, 404, "NOT_FOUND", "Active beneficiary not found.");
  }
  const locked = await requireVaultNotExecutedOnchain(
    c,
    c.env,
    row.vault_address,
    row.vault_status,
    "Personal messages",
  );
  if (locked) return locked;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse(c, 400, "VALIDATION_ERROR", "Invalid JSON request body.");
  }

  const rawMessage = body.message ?? body.personalMessage;
  const message = normalizePersonalMessage(rawMessage);
  if (message === null) {
    return errorResponse(
      c,
      400,
      "VALIDATION_ERROR",
      `Personal message must be a valid string of at most ${MAX_PERSONAL_MESSAGE_LENGTH} characters.`,
    );
  }

  // If a saved message exists but cannot currently be decrypted, prevent accidental
  // empty-string deletion or unconfirmed overwrite.
  const hasExistingMessage =
    row.message_ciphertext !== null && row.message_iv !== null && row.message_tag !== null;
  if (hasExistingMessage) {
    let existingDecryptable = true;
    try {
      await decryptBeneficiaryMessage(
        c.env,
        row.vault_id,
        row.id,
        row.message_ciphertext,
        row.message_iv,
        row.message_tag,
        row.message_key_version,
      );
    } catch {
      existingDecryptable = false;
    }

    if (!existingDecryptable) {
      if (message.trim().length === 0) {
        return errorResponse(
          c,
          409,
          "VALIDATION_ERROR",
          "A saved message exists that cannot currently be decrypted. Use the explicit delete action to remove it.",
        );
      }
      if (body.confirmOverwrite !== true) {
        return errorResponse(
          c,
          409,
          "VALIDATION_ERROR",
          "A saved message exists that cannot currently be decrypted. Explicit overwrite confirmation is required.",
        );
      }
    }
  }

  // Empty or whitespace-only message removes the stored ciphertext row.
  if (message.trim().length === 0) {
    try {
      await c.env.DB.prepare(
        `DELETE FROM beneficiary_messages
         WHERE beneficiary_id = ?1 AND vault_id = ?2
           AND EXISTS (SELECT 1 FROM vaults v WHERE v.id = ?2 AND v.owner_user_id = ?3 AND v.status != 'executed')`,
      )
        .bind(row.id, row.vault_id, session.user_id)
        .run();
    } catch {
      return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to remove personal message.");
    }

    c.header("Cache-Control", "no-store");
    return c.json({ id: row.id, hasMessage: false, messageUpdatedAt: null }, 200);
  }

  let encrypted: Awaited<ReturnType<typeof encryptBeneficiaryMessage>>;
  try {
    encrypted = await encryptBeneficiaryMessage(c.env, row.vault_id, row.id, message);
  } catch (err) {
    if (err instanceof ProfileConfigError) {
      return errorResponse(c, 503, "QUOTA_DEGRADED", "Profile encryption configuration unavailable.");
    }
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to encrypt personal message.");
  }

  const now = nowSeconds();
  const messageId = crypto.randomUUID();
  try {
    const res = await c.env.DB.prepare(
      `INSERT INTO beneficiary_messages (
         id, vault_id, beneficiary_id,
         message_ciphertext, message_iv, message_tag,
         message_key_version, encryption_scheme,
         created_at, updated_at
       )
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9
       WHERE EXISTS (
         SELECT 1 FROM beneficiaries b
         INNER JOIN vaults v ON v.id = b.vault_id
         WHERE b.id = ?3 AND b.vault_id = ?2 AND b.is_active = 1
           AND v.owner_user_id = ?10 AND v.status != 'executed'
       )
       ON CONFLICT(beneficiary_id) DO UPDATE SET
         message_ciphertext = excluded.message_ciphertext,
         message_iv = excluded.message_iv,
         message_tag = excluded.message_tag,
         message_key_version = excluded.message_key_version,
         encryption_scheme = excluded.encryption_scheme,
         updated_at = excluded.updated_at
       WHERE beneficiary_messages.vault_id = excluded.vault_id`,
    )
      .bind(
        messageId,
        row.vault_id,
        row.id,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.tag,
        encrypted.keyVersion,
        encrypted.scheme,
        now,
        session.user_id,
      )
      .run();

    if ((res.meta?.changes ?? 0) !== 1) {
      return errorResponse(
        c,
        409,
        "VALIDATION_ERROR",
        "Personal message could not be saved because the vault or beneficiary state changed.",
      );
    }
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to save personal message.");
  }

  c.header("Cache-Control", "no-store");
  return c.json({ id: row.id, hasMessage: true, messageUpdatedAt: now }, 200);
});

// ---------------------------------------------------------------------------
// DELETE /api/v1/vaults/mine/beneficiaries/:id/message
// Owner-scoped deletion of saved personal message from live D1.
// Locked once vault succession has executed.
// ---------------------------------------------------------------------------
beneficiaryProfileRoutes.delete("/api/v1/vaults/mine/beneficiaries/:id/message", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const beneId = c.req.param("id");
  const row = await loadOwnedActiveBeneficiary(c.env.DB, session.user_id, beneId);
  if (!row) {
    return errorResponse(c, 404, "NOT_FOUND", "Active beneficiary not found.");
  }
  const locked = await requireVaultNotExecutedOnchain(
    c,
    c.env,
    row.vault_address,
    row.vault_status,
    "Personal messages",
  );
  if (locked) return locked;

  try {
    await c.env.DB.prepare(
      `DELETE FROM beneficiary_messages
       WHERE beneficiary_id = ?1 AND vault_id = ?2
         AND EXISTS (SELECT 1 FROM vaults v WHERE v.id = ?2 AND v.owner_user_id = ?3 AND v.status != 'executed')`,
    )
      .bind(row.id, row.vault_id, session.user_id)
      .run();
  } catch {
    return errorResponse(c, 503, "QUOTA_DEGRADED", "Unable to delete personal message.");
  }

  c.header("Cache-Control", "no-store");
  return c.json({ ok: true, id: row.id, hasMessage: false }, 200);
});
