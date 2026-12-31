import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";

const encoder = new TextEncoder();

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error("Invalid hex string");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return bytesToHex(new Uint8Array(digest));
}

export async function hmacSha256Hex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return bytesToHex(new Uint8Array(sig));
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

/**
 * Validates and lowercases an Ethereum wallet address. Rejects zero or malformed addresses.
 */
export function normalizeWalletAddress(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) return null;
  const lower = trimmed.toLowerCase();
  if (lower === ZERO_ADDRESS) return null;
  return lower;
}

/**
 * Normalizes a trusted client IP string before HMAC hashing.
 * Raw IPs are never persisted or logged.
 */
export function normalizeIp(raw: string | null | undefined): string {
  if (!raw) return "unknown";
  return raw.trim().toLowerCase();
}

export interface SiweMessageParams {
  domain: string;
  address: string;
  uri: string;
  chainId: number;
  nonce: string;
  issuedAt: string;
  expirationTime: string;
}

/**
 * Builds a deterministic server-generated EIP-4361 message bound to wallet, domain,
 * Chain ID 97, unpredictable nonce, and short expiration window.
 */
export function buildSiweMessage(params: SiweMessageParams): string {
  return [
    `${params.domain} wants you to sign in with your Ethereum account:`,
    params.address,
    "",
    "Sign in to Everkeep (BNB Smart Chain Testnet).",
    "",
    `URI: ${params.uri}`,
    "Version: 1",
    `Chain ID: ${params.chainId}`,
    `Nonce: ${params.nonce}`,
    `Issued At: ${params.issuedAt}`,
    `Expiration Time: ${params.expirationTime}`,
  ].join("\n");
}

/**
 * Recovers the lowercase Ethereum address that signed `message` using EIP-191
 * (`personal_sign`). Rejects malformed signatures, invalid recovery IDs, and
 * malleable high-s signatures (`s > secp256k1.n / 2`).
 */
export function recoverPersonalSignAddress(message: string, signatureHex: unknown): string | null {
  if (typeof signatureHex !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signatureHex.trim())) {
    return null;
  }

  try {
    const sigBytes = hexToBytes(signatureHex.trim());
    const rBytes = sigBytes.slice(0, 32);
    const sBytes = sigBytes.slice(32, 64);
    const vRaw = sigBytes[64];

    let recovery: 0 | 1;
    if (vRaw === 27 || vRaw === 28) {
      recovery = (vRaw - 27) as 0 | 1;
    } else if (vRaw === 0 || vRaw === 1) {
      recovery = vRaw as 0 | 1;
    } else {
      return null;
    }

    const r = BigInt("0x" + bytesToHex(rBytes));
    const s = BigInt("0x" + bytesToHex(sBytes));
    const n = secp256k1.CURVE.n;
    const halfN = n >> 1n;

    if (r === 0n || r >= n || s === 0n || s > halfN) {
      return null;
    }

    const msgBytes = encoder.encode(message);
    const prefix = encoder.encode(`\x19Ethereum Signed Message:\n${msgBytes.length}`);
    const prefixed = new Uint8Array(prefix.length + msgBytes.length);
    prefixed.set(prefix, 0);
    prefixed.set(msgBytes, prefix.length);
    const digest = keccak_256(prefixed);

    const sig = new secp256k1.Signature(r, s).addRecoveryBit(recovery);
    const uncompressed = sig.recoverPublicKey(digest).toRawBytes(false);
    // Ethereum address = last 20 bytes of keccak256(uncompressed_pubkey[1..65])
    const addrHash = keccak_256(uncompressed.slice(1));
    return `0x${bytesToHex(addrHash.slice(12))}`;
  } catch {
    return null;
  }
}
