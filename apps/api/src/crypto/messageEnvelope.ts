import type { Env } from "../env";
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  getCurrentKeyVersion,
  getVersionedKeyHex,
  normalizeBlob,
  type AesGcmEnvelope,
} from "./envelope";

export const MESSAGE_ENCRYPTION_SCHEME = "aes-256-gcm" as const;
export const MAX_BENEFICIARY_NAME_LENGTH = 80;
export const MAX_PERSONAL_MESSAGE_LENGTH = 2_000;

const encoder = new TextEncoder();

export class ProfileConfigError extends Error {
  readonly code = "ENCRYPTION_UNAVAILABLE" as const;
  constructor(message = "Profile encryption configuration unavailable.") {
    super(message);
    this.name = "ProfileConfigError";
  }
}

export class ProfileDecryptError extends Error {
  readonly code = "DECRYPT_FAILED" as const;
  constructor(message = "Unable to decrypt stored profile field.") {
    super(message);
    this.name = "ProfileDecryptError";
  }
}

function isValidAes256HexKey(hex: string): boolean {
  const clean = hex.trim();
  return clean.length === 64 && /^[0-9a-fA-F]{64}$/.test(clean);
}

/**
 * Validates and returns the active message-encryption key version and hex key.
 * Dedicated `MESSAGE_ENCRYPTION_KEY_V<n>` is strictly isolated from email keys
 * and fails closed when missing or malformed.
 */
export function getActiveMessageKey(env: Env): { keyVersion: number; keyHex: string } {
  let keyVersion: number;
  let keyHex: string;
  try {
    keyVersion = getCurrentKeyVersion(env, "CURRENT_MESSAGE_KEY_VERSION");
    keyHex = getVersionedKeyHex(env, "MESSAGE_ENCRYPTION_KEY_V", keyVersion);
  } catch {
    throw new ProfileConfigError();
  }
  if (!isValidAes256HexKey(keyHex)) {
    throw new ProfileConfigError();
  }
  return { keyVersion, keyHex };
}

/**
 * Validates and returns a specific versioned message-encryption key for decryption.
 * Fails closed if the requested version is unavailable or malformed.
 */
export function getMessageKeyByVersion(env: Env, version: number): string {
  let keyHex: string;
  try {
    keyHex = getVersionedKeyHex(env, "MESSAGE_ENCRYPTION_KEY_V", version);
  } catch {
    throw new ProfileConfigError();
  }
  if (!isValidAes256HexKey(keyHex)) {
    throw new ProfileConfigError();
  }
  return keyHex;
}

/**
 * Additional Authenticated Data binding beneficiary name ciphertext
 * strictly to its beneficiary ID and key version.
 */
export function beneficiaryNameAad(beneficiaryId: string, keyVersion: number): Uint8Array {
  if (!beneficiaryId || !Number.isInteger(keyVersion) || keyVersion < 1) {
    throw new Error("Invalid beneficiary name AAD parameters");
  }
  return encoder.encode(`bene_name:${beneficiaryId}:${keyVersion}`);
}

/**
 * Additional Authenticated Data binding personal-message ciphertext
 * strictly to both its vault ID, beneficiary ID, and key version.
 */
export function beneficiaryMessageAad(
  vaultId: string,
  beneficiaryId: string,
  keyVersion: number,
): Uint8Array {
  if (!vaultId || !beneficiaryId || !Number.isInteger(keyVersion) || keyVersion < 1) {
    throw new Error("Invalid beneficiary message AAD parameters");
  }
  return encoder.encode(`bene_msg:${vaultId}:${beneficiaryId}:${keyVersion}`);
}

/**
 * Validates and normalizes a beneficiary full name (1..80 characters).
 */
export function normalizeBeneficiaryName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Reject ASCII control characters (including null bytes and newlines in names).
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_BENEFICIARY_NAME_LENGTH) return null;
  return trimmed;
}

/**
 * Validates and normalizes a beneficiary personal message (0..2000 characters).
 * Line endings are normalized to `\n`; null bytes and unsafe control characters
 * (other than tab and newline) are rejected.
 */
export function normalizePersonalMessage(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(normalized)) return null;
  if (normalized.length > MAX_PERSONAL_MESSAGE_LENGTH) return null;
  return normalized;
}

export async function encryptBeneficiaryName(
  env: Env,
  beneficiaryId: string,
  name: string,
): Promise<AesGcmEnvelope & { keyVersion: number }> {
  const { keyVersion, keyHex } = getActiveMessageKey(env);
  const envelope = await aesGcmEncrypt(
    keyHex,
    name,
    beneficiaryNameAad(beneficiaryId, keyVersion),
  );
  return { ...envelope, keyVersion };
}

export async function decryptBeneficiaryName(
  env: Env,
  beneficiaryId: string,
  ciphertext: unknown,
  iv: unknown,
  tag: unknown,
  keyVersion: number | null | undefined,
): Promise<string> {
  if (!keyVersion || !Number.isInteger(keyVersion) || keyVersion < 1) {
    throw new ProfileDecryptError("Missing encryption key version.");
  }
  const keyHex = getMessageKeyByVersion(env, keyVersion);
  try {
    return await aesGcmDecrypt(
      keyHex,
      normalizeBlob(ciphertext),
      normalizeBlob(iv),
      normalizeBlob(tag),
      beneficiaryNameAad(beneficiaryId, keyVersion),
    );
  } catch {
    throw new ProfileDecryptError();
  }
}

export async function encryptBeneficiaryMessage(
  env: Env,
  vaultId: string,
  beneficiaryId: string,
  message: string,
): Promise<AesGcmEnvelope & { keyVersion: number; scheme: typeof MESSAGE_ENCRYPTION_SCHEME }> {
  const { keyVersion, keyHex } = getActiveMessageKey(env);
  const envelope = await aesGcmEncrypt(
    keyHex,
    message,
    beneficiaryMessageAad(vaultId, beneficiaryId, keyVersion),
  );
  return { ...envelope, keyVersion, scheme: MESSAGE_ENCRYPTION_SCHEME };
}

export async function decryptBeneficiaryMessage(
  env: Env,
  vaultId: string,
  beneficiaryId: string,
  ciphertext: unknown,
  iv: unknown,
  tag: unknown,
  keyVersion: number | null | undefined,
): Promise<string> {
  if (!keyVersion || !Number.isInteger(keyVersion) || keyVersion < 1) {
    throw new ProfileDecryptError("Missing encryption key version.");
  }
  const keyHex = getMessageKeyByVersion(env, keyVersion);
  try {
    return await aesGcmDecrypt(
      keyHex,
      normalizeBlob(ciphertext),
      normalizeBlob(iv),
      normalizeBlob(tag),
      beneficiaryMessageAad(vaultId, beneficiaryId, keyVersion),
    );
  } catch {
    throw new ProfileDecryptError();
  }
}
