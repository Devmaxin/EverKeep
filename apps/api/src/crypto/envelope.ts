import { hmacSha256Hex } from "../auth/crypto";
import type { Env } from "../env";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const AES_IV_BYTES = 12;
export const AES_TAG_BYTES = 16;

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error("Invalid hex key material");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length < 5 || trimmed.length > 254) return null;
  // Practical email syntax guard (no whitespace, single @, valid local & domain parts).
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) return null;
  return trimmed;
}

export function maskEmail(normalizedEmail: string): string {
  const at = normalizedEmail.indexOf("@");
  if (at <= 0 || at === normalizedEmail.length - 1) return "***";
  const local = normalizedEmail.slice(0, at);
  const domain = normalizedEmail.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  const localMasked = local.length <= 2 ? `${local[0]}***` : `${local[0]}***${local[local.length - 1]}`;
  if (dot <= 0) return `${localMasked}@***`;
  const domName = domain.slice(0, dot);
  const tld = domain.slice(dot);
  return `${localMasked}@${domName[0]}***${tld}`;
}

export function emailAad(table: "users" | "beneficiaries", id: string, keyVersion: number): Uint8Array {
  return encoder.encode(`${table}:${id}:${keyVersion}`);
}

export function verifTokenAad(
  table: "owner_email_verifications" | "beneficiary_email_verifications",
  id: string,
  subjectId: string,
  keyVersion: number,
): Uint8Array {
  return encoder.encode(`email_verif:${table}:${id}:${subjectId}:${keyVersion}`);
}

export function getCurrentKeyVersion(env: Env, varName: string): number {
  const raw = (env as unknown as Record<string, string | undefined>)[varName];
  if (!raw) return 1;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid key version configuration for ${varName}`);
  }
  return parsed;
}

export function getVersionedKeyHex(env: Env, prefix: string, version: number): string {
  if (!Number.isInteger(version) || version < 1) {
    throw new Error(`Invalid key version: ${version}`);
  }
  const keyName = `${prefix}${version}`;
  const value = (env as unknown as Record<string, string | undefined>)[keyName];
  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required secret key: ${keyName}`);
  }
  return value.trim();
}

export interface AesGcmEnvelope {
  ciphertext: Uint8Array;
  iv: Uint8Array;
  tag: Uint8Array;
}

async function importAesKey(keyHex: string, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  const keyBytes = hexToBytes(keyHex);
  if (keyBytes.byteLength !== 32) {
    throw new Error("AES-256-GCM key must be exactly 32 bytes (64 hex chars)");
  }
  return crypto.subtle.importKey("raw", toArrayBuffer(keyBytes), { name: "AES-GCM" }, false, [usage]);
}

export async function aesGcmEncrypt(
  keyHex: string,
  plaintext: string,
  aad: Uint8Array,
): Promise<AesGcmEnvelope> {
  const key = await importAesKey(keyHex, "encrypt");
  const iv = new Uint8Array(AES_IV_BYTES);
  crypto.getRandomValues(iv);

  const combinedBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad), tagLength: AES_TAG_BYTES * 8 },
    key,
    toArrayBuffer(encoder.encode(plaintext)),
  );
  const combined = new Uint8Array(combinedBuf);
  const split = combined.byteLength - AES_TAG_BYTES;
  return {
    ciphertext: combined.slice(0, split),
    iv,
    tag: combined.slice(split),
  };
}

export async function aesGcmDecrypt(
  keyHex: string,
  ciphertext: Uint8Array,
  iv: Uint8Array,
  tag: Uint8Array,
  aad: Uint8Array,
): Promise<string> {
  if (iv.byteLength !== AES_IV_BYTES || tag.byteLength !== AES_TAG_BYTES) {
    throw new Error("Invalid AES-256-GCM IV or authentication tag length");
  }
  const key = await importAesKey(keyHex, "decrypt");
  const combined = new Uint8Array(ciphertext.byteLength + tag.byteLength);
  combined.set(ciphertext, 0);
  combined.set(tag, ciphertext.byteLength);

  const plaintextBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aad), tagLength: AES_TAG_BYTES * 8 },
    key,
    toArrayBuffer(combined),
  );
  return decoder.decode(plaintextBuf);
}

export async function computeEmailHmac(env: Env, normalizedEmail: string, version: number): Promise<string> {
  const secret = getVersionedKeyHex(env, "EMAIL_HMAC_KEY_V", version);
  return hmacSha256Hex(secret, normalizedEmail);
}

export function normalizeBlob(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value)) return new Uint8Array(value);
  throw new Error("Expected binary BLOB value");
}
