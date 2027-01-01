import { sql } from "drizzle-orm";
import {
  blob,
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey().notNull(),
    walletAddress: text("wallet_address").notNull().unique(),
    emailCiphertext: blob("email_ciphertext", { mode: "buffer" }),
    emailIv: blob("email_iv", { mode: "buffer" }),
    emailTag: blob("email_tag", { mode: "buffer" }),
    emailHmac: text("email_hmac"),
    emailKeyVersion: integer("email_key_version").notNull().default(1),
    hmacKeyVersion: integer("hmac_key_version").notNull().default(1),
    emailVerifiedAt: integer("email_verified_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("users_wallet_lower", sql`${t.walletAddress} = lower(${t.walletAddress})`),
    check(
      "users_email_all_or_none",
      sql`(${t.emailCiphertext} IS NULL AND ${t.emailIv} IS NULL AND ${t.emailTag} IS NULL AND ${t.emailHmac} IS NULL) OR (${t.emailCiphertext} IS NOT NULL AND ${t.emailIv} IS NOT NULL AND ${t.emailTag} IS NOT NULL AND ${t.emailHmac} IS NOT NULL)`,
    ),
  ],
);

export const authNonces = sqliteTable(
  "auth_nonces",
  {
    nonce: text("nonce").primaryKey().notNull(),
    walletAddress: text("wallet_address").notNull(),
    domain: text("domain").notNull(),
    uri: text("uri").notNull(),
    chainId: integer("chain_id").notNull().default(97),
    message: text("message").notNull(),
    expiresAt: integer("expires_at").notNull(),
    consumedAt: integer("consumed_at"),
  },
  (t) => [
    check("auth_nonces_wallet_lower", sql`${t.walletAddress} = lower(${t.walletAddress})`),
    check("auth_nonces_chain_97", sql`${t.chainId} = 97`),
    index("idx_auth_nonces_wallet_expires").on(t.walletAddress, t.expiresAt),
  ],
);

export const authSessions = sqliteTable(
  "auth_sessions",
  {
    id: text("id").primaryKey().notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    csrfTokenHash: text("csrf_token_hash").notNull(),
    expiresAt: integer("expires_at").notNull(),
    revokedAt: integer("revoked_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_auth_sessions_user").on(t.userId, t.expiresAt)],
);

export const vaults = sqliteTable(
  "vaults",
  {
    id: text("id").primaryKey().notNull(),
    chainId: integer("chain_id").notNull().default(97),
    ownerUserId: text("owner_user_id")
      .notNull()
      .unique()
      .references(() => users.id),
    vaultAddress: text("vault_address").notNull().unique(),
    factoryAddress: text("factory_address").notNull(),
    tokenAddress: text("token_address").notNull(),
    status: text("status").notNull(),
    reserveBps: integer("reserve_bps").notNull(),
    intervalSeconds: integer("interval_seconds").notNull(),
    graceSeconds: integer("grace_seconds").notNull(),
    lastCheckInAt: integer("last_check_in_at"),
    deadlineAt: integer("deadline_at"),
    onchainNonce: text("onchain_nonce").notNull().default("0"),
    depositsPaused: integer("deposits_paused").notNull().default(0),
    withdrawalsPaused: integer("withdrawals_paused").notNull().default(0),
    successionPaused: integer("succession_paused").notNull().default(0),
    beneficiaryCount: integer("beneficiary_count").notNull().default(0),
    createdBlock: integer("created_block").notNull(),
    lastSyncedBlock: integer("last_synced_block").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("vaults_chain_97", sql`${t.chainId} = 97`),
    check("vaults_addr_lower", sql`${t.vaultAddress} = lower(${t.vaultAddress})`),
    check("vaults_factory_lower", sql`${t.factoryAddress} = lower(${t.factoryAddress})`),
    check("vaults_token_lower", sql`${t.tokenAddress} = lower(${t.tokenAddress})`),
    check("vaults_status_check", sql`${t.status} IN ('created','active','executed')`),
    check("vaults_reserve_bps", sql`${t.reserveBps} BETWEEN 1000 AND 9000`),
    check("vaults_interval_seconds", sql`${t.intervalSeconds} BETWEEN 604800 AND 7776000`),
    check("vaults_grace_seconds", sql`${t.graceSeconds} BETWEEN 259200 AND 2592000`),
    check("vaults_deposits_paused", sql`${t.depositsPaused} IN (0,1)`),
    check("vaults_withdrawals_paused", sql`${t.withdrawalsPaused} IN (0,1)`),
    check("vaults_succession_paused", sql`${t.successionPaused} IN (0,1)`),
    check("vaults_bene_count", sql`${t.beneficiaryCount} BETWEEN 0 AND 5`),
  ],
);

export const beneficiaries = sqliteTable(
  "beneficiaries",
  {
    id: text("id").primaryKey().notNull(),
    vaultId: text("vault_id")
      .notNull()
      .references(() => vaults.id, { onDelete: "cascade" }),
    walletAddress: text("wallet_address").notNull(),
    position: integer("position").notNull(),
    emailCiphertext: blob("email_ciphertext", { mode: "buffer" }).notNull(),
    emailIv: blob("email_iv", { mode: "buffer" }).notNull(),
    emailTag: blob("email_tag", { mode: "buffer" }).notNull(),
    emailHmac: text("email_hmac").notNull(),
    emailKeyVersion: integer("email_key_version").notNull().default(1),
    hmacKeyVersion: integer("hmac_key_version").notNull().default(1),
    nameCiphertext: blob("name_ciphertext", { mode: "buffer" }),
    nameIv: blob("name_iv", { mode: "buffer" }),
    nameTag: blob("name_tag", { mode: "buffer" }),
    nameKeyVersion: integer("name_key_version"),
    emailVerifiedAt: integer("email_verified_at"),
    walletBoundAt: integer("wallet_bound_at"),
    lifecycleStatus: text("lifecycle_status").notNull().default("designated"),
    isActive: integer("is_active").notNull().default(1),
    confirmedOnchain: integer("confirmed_onchain").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("bene_wallet_lower", sql`${t.walletAddress} = lower(${t.walletAddress})`),
    check("bene_pos_range", sql`${t.position} BETWEEN 0 AND 4`),
    check(
      "bene_lifecycle_check",
      sql`${t.lifecycleStatus} IN ('designated','email_pending','email_verified','wallet_bound','onchain_confirmed','active','removed','invalidated')`,
    ),
    check(
      "bene_active_matches_lifecycle",
      sql`(${t.isActive} = 1 AND ${t.lifecycleStatus} NOT IN ('removed','invalidated')) OR (${t.isActive} = 0 AND ${t.lifecycleStatus} IN ('removed','invalidated'))`,
    ),
    check("bene_is_active_bool", sql`${t.isActive} IN (0,1)`),
    check("bene_confirmed_onchain_bool", sql`${t.confirmedOnchain} IN (0,1)`),
    uniqueIndex("idx_active_bene_wallet")
      .on(t.vaultId, t.walletAddress)
      .where(sql`${t.isActive} = 1`),
    uniqueIndex("idx_active_bene_pos")
      .on(t.vaultId, t.position)
      .where(sql`${t.isActive} = 1`),
    index("idx_bene_vault_lifecycle").on(t.vaultId, t.isActive, t.lifecycleStatus),
  ],
);

export const beneficiaryMessages = sqliteTable(
  "beneficiary_messages",
  {
    id: text("id").primaryKey().notNull(),
    vaultId: text("vault_id")
      .notNull()
      .references(() => vaults.id, { onDelete: "cascade" }),
    beneficiaryId: text("beneficiary_id")
      .notNull()
      .unique()
      .references(() => beneficiaries.id, { onDelete: "cascade" }),
    messageCiphertext: blob("message_ciphertext", { mode: "buffer" }).notNull(),
    messageIv: blob("message_iv", { mode: "buffer" }).notNull(),
    messageTag: blob("message_tag", { mode: "buffer" }).notNull(),
    messageKeyVersion: integer("message_key_version").notNull().default(1),
    encryptionScheme: text("encryption_scheme").notNull().default("aes-256-gcm"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("bene_msg_key_version_pos", sql`${t.messageKeyVersion} >= 1`),
    check("bene_msg_scheme_check", sql`${t.encryptionScheme} = 'aes-256-gcm'`),
    index("idx_bene_messages_vault").on(t.vaultId),
  ],
);

export const ownerEmailVerifications = sqliteTable(
  "owner_email_verifications",
  {
    id: text("id").primaryKey().notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emailHmac: text("email_hmac").notNull(),
    hmacKeyVersion: integer("hmac_key_version").notNull().default(1),
    tokenHash: text("token_hash").notNull().unique(),
    consumptionToken: text("consumption_token").unique(),
    deliveryTokenCiphertext: blob("delivery_token_ciphertext", { mode: "buffer" }),
    deliveryTokenIv: blob("delivery_token_iv", { mode: "buffer" }),
    deliveryTokenTag: blob("delivery_token_tag", { mode: "buffer" }),
    deliveryTokenEncKeyVersion: integer("delivery_token_enc_key_version").notNull().default(1),
    deliveryTokenWipedAt: integer("delivery_token_wiped_at"),
    expiresAt: integer("expires_at").notNull(),
    consumedAt: integer("consumed_at"),
    invalidatedAt: integer("invalidated_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    check(
      "owner_verif_wipe_all_or_none",
      sql`(${t.deliveryTokenCiphertext} IS NULL AND ${t.deliveryTokenIv} IS NULL AND ${t.deliveryTokenTag} IS NULL AND ${t.deliveryTokenWipedAt} IS NOT NULL) OR (${t.deliveryTokenCiphertext} IS NOT NULL AND ${t.deliveryTokenIv} IS NOT NULL AND ${t.deliveryTokenTag} IS NOT NULL AND ${t.deliveryTokenWipedAt} IS NULL)`,
    ),
    index("idx_owner_email_verif_user").on(t.userId, t.expiresAt),
  ],
);

export const beneficiaryEmailVerifications = sqliteTable(
  "beneficiary_email_verifications",
  {
    id: text("id").primaryKey().notNull(),
    beneficiaryId: text("beneficiary_id")
      .notNull()
      .references(() => beneficiaries.id, { onDelete: "cascade" }),
    vaultId: text("vault_id")
      .notNull()
      .references(() => vaults.id, { onDelete: "cascade" }),
    emailHmac: text("email_hmac").notNull(),
    hmacKeyVersion: integer("hmac_key_version").notNull().default(1),
    tokenHash: text("token_hash").notNull().unique(),
    consumptionToken: text("consumption_token").unique(),
    deliveryTokenCiphertext: blob("delivery_token_ciphertext", { mode: "buffer" }),
    deliveryTokenIv: blob("delivery_token_iv", { mode: "buffer" }),
    deliveryTokenTag: blob("delivery_token_tag", { mode: "buffer" }),
    deliveryTokenEncKeyVersion: integer("delivery_token_enc_key_version").notNull().default(1),
    deliveryTokenWipedAt: integer("delivery_token_wiped_at"),
    challengeAuthTokenHash: text("challenge_auth_token_hash").unique(),
    challengeAuthExpiresAt: integer("challenge_auth_expires_at"),
    challengeAuthConsumedAt: integer("challenge_auth_consumed_at"),
    expiresAt: integer("expires_at").notNull(),
    consumedAt: integer("consumed_at"),
    invalidatedAt: integer("invalidated_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    check(
      "bene_verif_wipe_all_or_none",
      sql`(${t.deliveryTokenCiphertext} IS NULL AND ${t.deliveryTokenIv} IS NULL AND ${t.deliveryTokenTag} IS NULL AND ${t.deliveryTokenWipedAt} IS NOT NULL) OR (${t.deliveryTokenCiphertext} IS NOT NULL AND ${t.deliveryTokenIv} IS NOT NULL AND ${t.deliveryTokenTag} IS NOT NULL AND ${t.deliveryTokenWipedAt} IS NULL)`,
    ),
    index("idx_bene_email_verif_bene").on(t.beneficiaryId, t.expiresAt),
  ],
);

export const beneficiaryWalletChallenges = sqliteTable(
  "beneficiary_wallet_challenges",
  {
    id: text("id").primaryKey().notNull(),
    beneficiaryId: text("beneficiary_id")
      .notNull()
      .references(() => beneficiaries.id, { onDelete: "cascade" }),
    vaultId: text("vault_id")
      .notNull()
      .references(() => vaults.id, { onDelete: "cascade" }),
    expectedWalletAddress: text("expected_wallet_address").notNull(),
    emailHmac: text("email_hmac").notNull(),
    hmacKeyVersion: integer("hmac_key_version").notNull().default(1),
    chainId: integer("chain_id").notNull().default(97),
    domain: text("domain").notNull(),
    nonce: text("nonce").notNull().unique(),
    message: text("message").notNull(),
    consumptionToken: text("consumption_token").unique(),
    expiresAt: integer("expires_at").notNull(),
    verifiedAt: integer("verified_at"),
    invalidatedAt: integer("invalidated_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    check("chal_wallet_lower", sql`${t.expectedWalletAddress} = lower(${t.expectedWalletAddress})`),
    check("chal_chain_97", sql`${t.chainId} = 97`),
    index("idx_bene_wallet_chal_bene").on(t.beneficiaryId, t.expiresAt),
  ],
);

export const backgroundJobs = sqliteTable(
  "background_jobs",
  {
    id: text("id").primaryKey().notNull(),
    jobType: text("job_type").notNull(),
    dedupeKey: text("dedupe_key").notNull().unique(),
    payloadJson: text("payload_json").notNull(),
    status: text("status").notNull(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    lastEnqueuedAt: integer("last_enqueued_at"),
    nextDispatchAt: integer("next_dispatch_at").notNull(),
    dispatchAttempts: integer("dispatch_attempts").notNull().default(0),
    dispatchClaimId: text("dispatch_claim_id"),
    dispatchLeaseExpiresAt: integer("dispatch_lease_expires_at"),
    lastDispatchError: text("last_dispatch_error"),
    queueExpiryRecoveries: integer("queue_expiry_recoveries").notNull().default(0),
    lockedAt: integer("locked_at"),
    leaseExpiresAt: integer("lease_expires_at"),
    workerAttemptId: text("worker_attempt_id"),
    lastAttemptAt: integer("last_attempt_at"),
    nextRunAt: integer("next_run_at").notNull(),
    lastError: text("last_error"),
    dlqStatus: text("dlq_status").notNull().default("none"),
    dlqAttempts: integer("dlq_attempts").notNull().default(0),
    dlqLastError: text("dlq_last_error"),
    dlqNextAttemptAt: integer("dlq_next_attempt_at"),
    dlqDeliveredAt: integer("dlq_delivered_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check(
      "jobs_status_check",
      sql`${t.status} IN ('pending','dispatching','dispatched','processing','retry','completed','dead')`,
    ),
    check("jobs_dlq_status_check", sql`${t.dlqStatus} IN ('none','pending','delivered')`),
    index("idx_jobs_dispatch").on(t.status, t.nextDispatchAt),
    index("idx_jobs_dlq").on(t.status, t.dlqStatus, t.dlqNextAttemptAt),
  ],
);

export const vaultRelayLocks = sqliteTable("vault_relay_locks", {
  vaultId: text("vault_id")
    .primaryKey()
    .notNull()
    .references(() => vaults.id, { onDelete: "cascade" }),
  lockedByJobId: text("locked_by_job_id").references(() => backgroundJobs.id, {
    onDelete: "set null",
  }),
  leaseExpiresAt: integer("lease_expires_at"),
  updatedAt: integer("updated_at").notNull(),
});

export const checkInRecords = sqliteTable(
  "check_in_records",
  {
    id: text("id").primaryKey().notNull(),
    vaultId: text("vault_id")
      .notNull()
      .references(() => vaults.id, { onDelete: "cascade" }),
    jobId: text("job_id").references(() => backgroundJobs.id, { onDelete: "set null" }),
    mode: text("mode").notNull(),
    vaultEip712Nonce: text("vault_eip712_nonce"),
    signatureExpiry: integer("signature_expiry"),
    txHash: text("tx_hash").unique(),
    status: text("status").notNull(),
    errorCode: text("error_code"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("checkin_mode_check", sql`${t.mode} IN ('relayed','direct')`),
    check(
      "checkin_status_check",
      sql`${t.status} IN ('pending','signed','broadcasting','submitted','confirmed','failed','superseded')`,
    ),
    uniqueIndex("idx_relayed_eip712_nonce")
      .on(t.vaultId, t.vaultEip712Nonce)
      .where(
        sql`${t.mode} = 'relayed' AND ${t.status} IN ('pending','signed','broadcasting','submitted','confirmed')`,
      ),
  ],
);

export const signedCheckinRequests = sqliteTable(
  "signed_checkin_requests",
  {
    id: text("id").primaryKey().notNull(),
    vaultId: text("vault_id")
      .notNull()
      .references(() => vaults.id, { onDelete: "cascade" }),
    checkInRecordId: text("check_in_record_id")
      .notNull()
      .unique()
      .references(() => checkInRecords.id, { onDelete: "cascade" }),
    vaultEip712Nonce: text("vault_eip712_nonce").notNull(),
    signatureExpiry: integer("signature_expiry").notNull(),
    sigCiphertext: blob("sig_ciphertext", { mode: "buffer" }),
    sigIv: blob("sig_iv", { mode: "buffer" }),
    sigTag: blob("sig_tag", { mode: "buffer" }),
    encryptionKeyVersion: integer("encryption_key_version").notNull().default(1),
    status: text("status").notNull(),
    wipedAt: integer("wiped_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check(
      "signed_checkin_status_check",
      sql`${t.status} IN ('active','consumed','expired','superseded','invalidated')`,
    ),
  ],
);

export const relayerNonceLocks = sqliteTable(
  "relayer_nonce_locks",
  {
    relayerAddress: text("relayer_address").primaryKey().notNull(),
    chainId: integer("chain_id").notNull().default(97),
    nextNonce: integer("next_nonce").notNull(),
    lockedByJobId: text("locked_by_job_id").references(() => backgroundJobs.id, {
      onDelete: "set null",
    }),
    leaseExpiresAt: integer("lease_expires_at"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("relayer_addr_lower", sql`${t.relayerAddress} = lower(${t.relayerAddress})`),
    check("relayer_chain_97", sql`${t.chainId} = 97`),
  ],
);

export const relayerTransactions = sqliteTable(
  "relayer_transactions",
  {
    id: text("id").primaryKey().notNull(),
    chainId: integer("chain_id").notNull().default(97),
    relayerAddress: text("relayer_address")
      .notNull()
      .references(() => relayerNonceLocks.relayerAddress),
    checkInRecordId: text("check_in_record_id")
      .notNull()
      .references(() => checkInRecords.id, { onDelete: "cascade" }),
    jobId: text("job_id").references(() => backgroundJobs.id, { onDelete: "set null" }),
    eoaNonce: integer("eoa_nonce").notNull(),
    txHash: text("tx_hash").notNull().unique(),
    rawTxCiphertext: blob("raw_tx_ciphertext", { mode: "buffer" }),
    rawTxIv: blob("raw_tx_iv", { mode: "buffer" }),
    rawTxTag: blob("raw_tx_tag", { mode: "buffer" }),
    encryptionKeyVersion: integer("encryption_key_version").notNull().default(1),
    gasPriceWei: text("gas_price_wei").notNull(),
    replacedByTxHash: text("replaced_by_tx_hash"),
    statusReason: text("status_reason"),
    status: text("status").notNull(),
    wipedAt: integer("wiped_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("relayer_tx_chain_97", sql`${t.chainId} = 97`),
    check(
      "relayer_tx_status_check",
      sql`${t.status} IN ('signed','broadcasting','submitted','confirmed','failed','replaced','superseded')`,
    ),
    uniqueIndex("idx_active_eoa_nonce")
      .on(t.chainId, t.relayerAddress, t.eoaNonce)
      .where(sql`${t.status} IN ('signed','broadcasting','submitted','confirmed')`),
    index("idx_relayer_tx_history").on(t.chainId, t.relayerAddress, t.eoaNonce, t.createdAt),
  ],
);

export const blockchainTransactions = sqliteTable(
  "blockchain_transactions",
  {
    id: text("id").primaryKey().notNull(),
    chainId: integer("chain_id").notNull().default(97),
    txHash: text("tx_hash").notNull().unique(),
    vaultId: text("vault_id").references(() => vaults.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    fromAddress: text("from_address").notNull(),
    toAddress: text("to_address").notNull(),
    blockNumber: integer("block_number"),
    blockHash: text("block_hash"),
    blockTimestamp: integer("block_timestamp"),
    confirmations: integer("confirmations").notNull().default(0),
    status: text("status").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("btx_chain_97", sql`${t.chainId} = 97`),
    check("btx_from_lower", sql`${t.fromAddress} = lower(${t.fromAddress})`),
    check("btx_to_lower", sql`${t.toAddress} = lower(${t.toAddress})`),
    check("btx_status_check", sql`${t.status} IN ('pending','confirmed','failed','reorged')`),
  ],
);

export const blockchainEvents = sqliteTable(
  "blockchain_events",
  {
    id: text("id").primaryKey().notNull(),
    chainId: integer("chain_id").notNull().default(97),
    vaultId: text("vault_id").references(() => vaults.id, { onDelete: "set null" }),
    contractAddress: text("contract_address").notNull(),
    eventName: text("event_name").notNull(),
    txHash: text("tx_hash").notNull(),
    logIndex: integer("log_index").notNull(),
    blockNumber: integer("block_number").notNull(),
    blockHash: text("block_hash").notNull(),
    blockTimestamp: integer("block_timestamp").notNull(),
    confirmations: integer("confirmations").notNull().default(0),
    payloadSanitized: text("payload_sanitized").notNull(),
    confirmed: integer("confirmed").notNull().default(0),
    reorged: integer("reorged").notNull().default(0),
    indexedAt: integer("indexed_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("bev_chain_97", sql`${t.chainId} = 97`),
    check("bev_contract_lower", sql`${t.contractAddress} = lower(${t.contractAddress})`),
    check("bev_confirmed_bool", sql`${t.confirmed} IN (0,1)`),
    check("bev_reorged_bool", sql`${t.reorged} IN (0,1)`),
    uniqueIndex("idx_events_unique_log").on(t.chainId, t.txHash, t.logIndex),
    index("idx_events_vault_block").on(t.vaultId, t.blockNumber, t.logIndex),
  ],
);

export const vaultConfigSnapshots = sqliteTable(
  "vault_config_snapshots",
  {
    id: text("id").primaryKey().notNull(),
    vaultId: text("vault_id")
      .notNull()
      .references(() => vaults.id, { onDelete: "cascade" }),
    blockNumber: integer("block_number").notNull(),
    blockHash: text("block_hash").notNull(),
    txHash: text("tx_hash").notNull(),
    status: text("status"),
    reserveBps: integer("reserve_bps"),
    intervalSeconds: integer("interval_seconds"),
    graceSeconds: integer("grace_seconds"),
    deadlineAt: integer("deadline_at"),
    depositsPaused: integer("deposits_paused"),
    withdrawalsPaused: integer("withdrawals_paused"),
    successionPaused: integer("succession_paused"),
    reorged: integer("reorged").notNull().default(0),
    recordedAt: integer("recorded_at").notNull(),
  },
  (t) => [
    check("vcs_status_check", sql`${t.status} IN ('created','active','executed')`),
    check("vcs_reserve_bps", sql`${t.reserveBps} BETWEEN 1000 AND 9000`),
    check("vcs_interval_seconds", sql`${t.intervalSeconds} BETWEEN 604800 AND 7776000`),
    check("vcs_grace_seconds", sql`${t.graceSeconds} BETWEEN 259200 AND 2592000`),
    check("vcs_deposits_paused", sql`${t.depositsPaused} IN (0,1)`),
    check("vcs_withdrawals_paused", sql`${t.withdrawalsPaused} IN (0,1)`),
    check("vcs_succession_paused", sql`${t.successionPaused} IN (0,1)`),
    check("vcs_reorged_bool", sql`${t.reorged} IN (0,1)`),
  ],
);

export const syncCursors = sqliteTable(
  "sync_cursors",
  {
    cursorKey: text("cursor_key").primaryKey().notNull(),
    chainId: integer("chain_id").notNull().default(97),
    lastBlockNumber: integer("last_block_number").notNull(),
    lastBlockHash: text("last_block_hash").notNull(),
    lastBlockTimestamp: integer("last_block_timestamp").notNull(),
    rebuildCursorEventId: text("rebuild_cursor_event_id"),
    halted: integer("halted").notNull().default(0),
    haltReason: text("halt_reason"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("sync_chain_97", sql`${t.chainId} = 97`),
    check("sync_halted_bool", sql`${t.halted} IN (0,1)`),
  ],
);

export const notificationPreferences = sqliteTable(
  "notification_preferences",
  {
    vaultId: text("vault_id")
      .primaryKey()
      .notNull()
      .references(() => vaults.id, { onDelete: "cascade" }),
    remindersEnabled: integer("reminders_enabled").notNull().default(1),
    securityAlertsEnabled: integer("security_alerts_enabled").notNull().default(1),
    lifecycleEmailsEnabled: integer("lifecycle_emails_enabled").notNull().default(1),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("npref_reminders_bool", sql`${t.remindersEnabled} IN (0,1)`),
    check("npref_security_bool", sql`${t.securityAlertsEnabled} IN (0,1)`),
    check("npref_lifecycle_bool", sql`${t.lifecycleEmailsEnabled} IN (0,1)`),
  ],
);

export const notificationAttempts = sqliteTable(
  "notification_attempts",
  {
    id: text("id").primaryKey().notNull(),
    vaultId: text("vault_id")
      .notNull()
      .references(() => vaults.id, { onDelete: "cascade" }),
    jobId: text("job_id").references(() => backgroundJobs.id, { onDelete: "set null" }),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    template: text("template").notNull(),
    recipientHmac: text("recipient_hmac").notNull(),
    hmacKeyVersion: integer("hmac_key_version").notNull().default(1),
    expectedVaultNonce: text("expected_vault_nonce"),
    providerMessageId: text("provider_message_id"),
    status: text("status").notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    scheduledFor: integer("scheduled_for").notNull(),
    sentAt: integer("sent_at"),
    deliveredAt: integer("delivered_at"),
    readAt: integer("read_at"),
  },
  (t) => [
    check(
      "notif_status_check",
      sql`${t.status} IN ('queued','sending','sent','delivered','failed','suppressed','quota_deferred','stale_cancelled')`,
    ),
    index("idx_notif_provider_msg").on(t.providerMessageId),
    index("idx_notif_vault_sched").on(t.vaultId, t.scheduledFor),
  ],
);

export const webhookReceipts = sqliteTable("webhook_receipts", {
  svixId: text("svix_id").primaryKey().notNull(),
  processingToken: text("processing_token").notNull().unique(),
  eventType: text("event_type").notNull(),
  providerMessageId: text("provider_message_id"),
  svixTimestamp: integer("svix_timestamp").notNull(),
  processedAt: integer("processed_at").notNull(),
});

export const rateLimitBuckets = sqliteTable(
  "rate_limit_buckets",
  {
    bucketKey: text("bucket_key").primaryKey().notNull(),
    windowStart: integer("window_start").notNull(),
    count: integer("count").notNull().default(0),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [check("rlb_count_nonneg", sql`${t.count} >= 0`)],
);

export const usageCounters = sqliteTable("usage_counters", {
  bucketKey: text("bucket_key").primaryKey().notNull(),
  count: integer("count").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
});

export const keyRotationRuns = sqliteTable(
  "key_rotation_runs",
  {
    id: text("id").primaryKey().notNull(),
    keyClass: text("key_class").notNull(),
    fromVersion: integer("from_version").notNull(),
    toVersion: integer("to_version").notNull(),
    lastProcessedId: text("last_processed_id"),
    status: text("status").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check(
      "key_rot_runs_class",
      sql`${t.keyClass} IN ('email_enc','verif_token_enc','email_hmac','checkin_enc','relayer_tx_enc')`,
    ),
    check("key_rot_runs_status", sql`${t.status} IN ('running','completed','failed')`),
  ],
);

export const keyRotationQuarantine = sqliteTable(
  "key_rotation_quarantine",
  {
    id: text("id").primaryKey().notNull(),
    keyClass: text("key_class").notNull(),
    tableName: text("table_name").notNull(),
    recordId: text("record_id").notNull(),
    keyVersion: integer("key_version").notNull(),
    errorCode: text("error_code").notNull(),
    createdAt: integer("created_at").notNull(),
    resolvedAt: integer("resolved_at"),
  },
  (t) => [
    check(
      "key_rot_quar_class",
      sql`${t.keyClass} IN ('email_enc','verif_token_enc','email_hmac','checkin_enc','relayer_tx_enc')`,
    ),
    uniqueIndex("idx_key_rot_quar_unique").on(t.keyClass, t.tableName, t.recordId),
  ],
);

export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: text("id").primaryKey().notNull(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    vaultId: text("vault_id").references(() => vaults.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    ipHash: text("ip_hash"),
    metadataSanitized: text("metadata_sanitized").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_audit_vault_created").on(t.vaultId, t.createdAt)],
);
