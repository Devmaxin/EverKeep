const REDACTED_KEYS = new Set([
  "email",
  "to",
  "toemail",
  "privatekey",
  "relayerprivatekey",
  "signature",
  "rawtx",
  "rawtxhex",
  "ciphertext",
  "token",
  "authorization",
  "cookie",
  "balance",
  "handle",
  "secret",
]);

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[truncated]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

/**
 * Privacy-safe structured JSON logger for Cloudflare Workers.
 * Redacts sensitive keys (emails, private keys, signatures, raw txs, tokens, handles, balances).
 */
export function logEvent(
  level: "info" | "warn" | "error",
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const entry = {
    level,
    event,
    chainId: 97,
    ...(sanitizeValue(fields) as Record<string, unknown>),
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
