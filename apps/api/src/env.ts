export const EXPECTED_CHAIN_ID = 97;

export interface RateLimitBinding {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

export interface JobQueueMessage {
  jobId: string;
}

export interface Env {
  // Bindings
  DB: D1Database;
  JOBS_QUEUE: Queue<JobQueueMessage>;
  DLQ: Queue<JobQueueMessage>;
  EDGE_RATE_LIMITER: RateLimitBinding;

  // Non-secret config vars (Chain ID 97 ONLY)
  ENVIRONMENT: string;
  CHAIN_ID: string;
  FACTORY_ADDRESS: string;
  CUSDC_MOCK_ADDRESS: string;
  USDC_MOCK_ADDRESS: string;
  BSC_TESTNET_RPC_PRIMARY: string;
  BSC_TESTNET_RPC_FALLBACK: string;
  APP_ORIGIN?: string;
  MAX_CHECK_IN_SIG_LIFETIME_SECONDS: string;
  QUEUE_OPS_SOFT_CAP_DAILY: string;
  D1_WRITES_SOFT_CAP_DAILY: string;
  RESEND_EMAILS_SOFT_CAP_DAILY: string;
  RETENTION_NOTIFICATION_DAYS: string;
  MAX_REORG_SEARCH_DEPTH: string;

  // Secret bindings (set via Wrangler secret; never hardcoded or logged)
  RATE_LIMIT_IP_KEY?: string;
  CURRENT_EMAIL_KEY_VERSION?: string;
  CURRENT_VERIF_TOKEN_ENC_KEY_VERSION?: string;
  CURRENT_HMAC_KEY_VERSION?: string;
  EMAIL_ENCRYPTION_KEY_V1?: string;
  EMAIL_ENCRYPTION_KEY_V2?: string;
  CURRENT_MESSAGE_KEY_VERSION?: string;
  MESSAGE_ENCRYPTION_KEY_V1?: string;
  MESSAGE_ENCRYPTION_KEY_V2?: string;
  VERIF_TOKEN_ENC_KEY_V1?: string;
  VERIF_TOKEN_ENC_KEY_V2?: string;
  EMAIL_HMAC_KEY_V1?: string;
  EMAIL_HMAC_KEY_V2?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  RESEND_WEBHOOK_SECRET?: string;
  CURRENT_CHECKIN_ENC_KEY_VERSION?: string;
  CURRENT_RELAYER_TX_ENC_KEY_VERSION?: string;
  CHECKIN_ENC_KEY_V1?: string;
  CHECKIN_ENC_KEY_V2?: string;
  RELAYER_TX_ENC_KEY_V1?: string;
  RELAYER_TX_ENC_KEY_V2?: string;
  // Disposable gas-only relayer EOA for relayed check-ins (NEVER the owner key!).
  RELAYER_PRIVATE_KEY?: string;
  RELAYER_ADDRESS?: string;
}

/**
 * Runtime guard enforcing BNB Smart Chain Testnet (Chain ID 97) exclusively.
 * Rejects mainnet (56) or any unexpected chain configuration.
 */
export function assertChain97(chainIdRaw: string | undefined): number {
  if (typeof chainIdRaw !== "string" || chainIdRaw !== String(EXPECTED_CHAIN_ID)) {
    throw new Error(`Unsupported CHAIN_ID "${String(chainIdRaw)}": Everkeep permits Chain ID 97 only.`);
  }
  return EXPECTED_CHAIN_ID;
}

/**
 * Validates that a Cloudflare Queue message conforms strictly to `{ jobId: "<non-empty-string>" }`
 * with no extra secret or financial payload keys.
 */
export function isValidJobQueueMessage(body: unknown): body is JobQueueMessage {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = Object.keys(body as Record<string, unknown>);
  if (keys.length !== 1 || keys[0] !== "jobId") return false;
  const jobId = (body as { jobId: unknown }).jobId;
  return typeof jobId === "string" && jobId.length > 0 && jobId.length <= 128;
}
