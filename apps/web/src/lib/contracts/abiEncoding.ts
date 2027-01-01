import { Interface } from "ethers";
import {
  BENEFICIARY_EVENT_TOPICS,
  CURRENT_VAULT_FACTORY_ADDRESS,
  CUSDC_MOCK_ADDRESS,
  CUSDC_MOCK_DECIMALS,
  FUNDING_EVENT_TOPICS,
  MAX_BENEFICIARIES,
  OWNER_CONTROL_EVENT_TOPICS,
  PAUSE_FLAG_KEYS,
  SUCCESSION_EVENT_TOPICS,
  ZERO_ADDRESS,
} from "./constants.ts";

export const UNDERLYING_USDC_MOCK_ADDRESS = "0xF468C93b4F9c5FC72698D0674B7c5C61CeD124DC";

export const RESERVE_MIN_PERCENT = 10;
export const RESERVE_MAX_PERCENT = 90;
export const RESERVE_DEFAULT_PERCENT = 70;

export const INTERVAL_MIN_DAYS = 7;
export const INTERVAL_MAX_DAYS = 90;
export const INTERVAL_DEFAULT_DAYS = 14;

export const GRACE_MIN_DAYS = 3;
export const GRACE_MAX_DAYS = 30;
export const GRACE_DEFAULT_DAYS = 7;

export const MAX_CHECK_IN_SIG_LIFETIME_SECONDS = 900;

/**
 * Verified 4-byte ABI function selectors computed via ethers.id(...)
 * from VaultFactory.sol and FamilyVault.sol.
 */
export const WRITE_SELECTORS = {
  createVault: "0x0286445c", // createVault(uint16,uint256,uint256)
  createDefaultVault: "0x193a3022", // createDefaultVault()
  setReserveBps: "0x88739805", // setReserveBps(uint16)
  setSchedule: "0x9869aca0", // setSchedule(uint256,uint256)
  setDepositsPaused: "0x1c481e2d", // setDepositsPaused(bool)
  setWithdrawalsPaused: "0xb6737162", // setWithdrawalsPaused(bool)
  setSuccessionPaused: "0x6ca519fb", // setSuccessionPaused(bool)
  checkIn: "0x183ff085", // checkIn()
  activate: "0x0f15f4c0", // activate()
  proposeBeneficiaries: "0xcc653fe6", // proposeBeneficiaries(address[],bytes32[],bytes)
  confirmBeneficiaries: "0x94d6bc15", // confirmBeneficiaries(uint64,bytes,bytes)
  confidentialTransferAndCall: "0xde642119", // confidentialTransferAndCall(address,bytes32,bytes,bytes)
  withdrawAvailable: "0x613cecb4", // withdrawAvailable(bytes32,bytes)
  executeSuccession: "0x64cf5878", // executeSuccession()
} as const;

export const MAX_EUINT64 = (1n << 64n) - 1n;

export const CUSDC_MOCK_DEPOSIT_ABI = [
  "function confidentialTransferAndCall(address to, bytes32 encryptedAmount, bytes inputProof, bytes data) returns (bytes32)",
  "event DepositAccepted(address indexed from)",
] as const;

export const FAMILY_VAULT_WITHDRAW_ABI = [
  "function withdrawAvailable(bytes32 encAmount, bytes inputProof)",
  "event AvailableWithdrawn(uint256 timestamp)",
] as const;

export const FAMILY_VAULT_OWNER_CONTROLS_ABI = [
  "event CheckedIn(uint256 timestamp, uint256 deadline, bool viaRelayer)",
  "event PauseFlagUpdated(bytes32 indexed flag, bool paused)",
  "event ReserveUpdated(uint16 newReserveBps)",
  "event ScheduleUpdated(uint256 intervalSeconds, uint256 graceSeconds, uint256 newDeadline)",
] as const;

export const FAMILY_VAULT_SUCCESSION_ABI = [
  "function executeSuccession()",
  "event SuccessionExecuted(uint256 recipientCount, uint256 timestamp, address indexed caller)",
] as const;

const depositIface = new Interface(CUSDC_MOCK_DEPOSIT_ABI);
const withdrawIface = new Interface(FAMILY_VAULT_WITHDRAW_ABI);
const ownerControlsIface = new Interface(FAMILY_VAULT_OWNER_CONTROLS_ABI);
const successionIface = new Interface(FAMILY_VAULT_SUCCESSION_ABI);

export const FAMILY_VAULT_BENEFICIARY_ABI = [
  "function proposeBeneficiaries(address[] addrs, bytes32[] encBps, bytes inputProof) returns (uint64)",
  "function confirmBeneficiaries(uint64 expectedProposalId, bytes abiEncodedCleartexts, bytes decryptionProof)",
  "function activate()",
  "event BeneficiariesProposed(uint64 indexed proposalId, uint256 count)",
  "event BeneficiariesConfirmed(uint64 indexed proposalId, uint256 count, address[] wallets)",
  "event VaultActivated(uint256 timestamp, uint256 deadline, uint256 beneficiaryCount)",
] as const;

const beneficiaryIface = new Interface(FAMILY_VAULT_BENEFICIARY_ABI);

export interface BeneficiaryAllocationEntry {
  walletAddress: string;
  bpsInput: string | number;
  emailVerified?: boolean;
}

export interface ValidatedBeneficiaryAllocation {
  addrs: string[];
  bpsValues: number[];
  totalBps: 10000;
}

/**
 * Pure, integer-only allocation validator for FamilyVault.proposeBeneficiaries.
 * Plaintext BPS values remain strictly in browser memory.
 */
/**
 * Converts a percentage string (e.g. "50", "33.34") to exact integer basis points (1..10000)
 * using integer-only string parsing (never floating-point multiplication).
 * Returns null for invalid, zero, negative, >100%, or >2 decimal places.
 */
export function percentToBps(input: string): number | null {
  const trimmed = String(input ?? "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(trimmed)) return null;
  const [wholePart, fracPart = ""] = trimmed.split(".");
  const bps = Number(wholePart) * 100 + Number(fracPart.padEnd(2, "0"));
  if (!Number.isSafeInteger(bps) || bps <= 0 || bps > 10_000) return null;
  return bps;
}

/**
 * Formats an integer BPS value as a clean percentage string (e.g. 5000 -> "50", 3334 -> "33.34").
 */
export function bpsToPercentString(bps: number): string {
  const whole = Math.floor(bps / 100);
  const rem = Math.abs(bps % 100);
  if (rem === 0) return String(whole);
  return `${whole}.${String(rem).padStart(2, "0").replace(/0+$/, "")}`;
}

/**
 * Splits 10,000 BPS (100%) evenly across `count` (1..5) beneficiaries.
 * Any remainder basis points are distributed +1 each to the earliest entries
 * so the returned array always sums to exactly 10,000 BPS.
 */
export function splitEvenlyBps(count: number): number[] {
  if (!Number.isInteger(count) || count < 1 || count > MAX_BENEFICIARIES) {
    throw new Error(`Beneficiary count must be an integer between 1 and ${MAX_BENEFICIARIES}.`);
  }
  const base = Math.floor(10_000 / count);
  const remainder = 10_000 - base * count;
  return Array.from({ length: count }, (_, idx) => (idx < remainder ? base + 1 : base));
}

export function validateBeneficiaryAllocations(
  entries: BeneficiaryAllocationEntry[],
  ownerAddress: string | null | undefined,
  options: { requireVerifiedEmail?: boolean } = {},
): { ok: true; value: ValidatedBeneficiaryAllocation } | { ok: false; error: string } {
  const requireVerified = options.requireVerifiedEmail ?? true;
  if (!Array.isArray(entries) || entries.length === 0) {
    return { ok: false, error: "Add at least one beneficiary before proposing allocations." };
  }
  if (entries.length > MAX_BENEFICIARIES) {
    return { ok: false, error: `Maximum of ${MAX_BENEFICIARIES} beneficiaries allowed.` };
  }

  const normalizedOwner = typeof ownerAddress === "string" ? ownerAddress.trim().toLowerCase() : "";
  const seen = new Set<string>();
  const addrs: string[] = [];
  const bpsValues: number[] = [];
  let total = 0;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const addr = typeof entry.walletAddress === "string" ? entry.walletAddress.trim().toLowerCase() : "";
    if (!/^0x[0-9a-f]{40}$/.test(addr)) {
      return { ok: false, error: `Beneficiary #${i + 1} has an invalid Ethereum wallet address.` };
    }
    if (addr === ZERO_ADDRESS) {
      return { ok: false, error: `Beneficiary #${i + 1} cannot be the zero address.` };
    }
    if (normalizedOwner && addr === normalizedOwner) {
      return { ok: false, error: "Owner wallet cannot be included as a beneficiary." };
    }
    if (seen.has(addr)) {
      return { ok: false, error: `Duplicate beneficiary wallet address detected at slot #${i + 1}.` };
    }
    if (requireVerified && entry.emailVerified === false) {
      return { ok: false, error: `Beneficiary #${i + 1} must verify their email before on-chain proposal.` };
    }

    const rawBps = typeof entry.bpsInput === "number" ? String(entry.bpsInput) : String(entry.bpsInput ?? "").trim();
    if (!/^\d+$/.test(rawBps)) {
      return { ok: false, error: `Beneficiary #${i + 1} allocation must be a whole-number BPS value (no decimals).` };
    }
    const bps = Number(rawBps);
    if (!Number.isSafeInteger(bps) || bps <= 0 || bps > 10_000) {
      return { ok: false, error: `Beneficiary #${i + 1} allocation must be an integer between 1 and 10,000 BPS.` };
    }

    seen.add(addr);
    addrs.push(addr);
    bpsValues.push(bps);
    total += bps;
  }

  if (total !== 10_000) {
    return {
      ok: false,
      error: `Total allocation must equal exactly 10,000 BPS (100%). Current total: ${total.toLocaleString()} BPS.`,
    };
  }

  return { ok: true, value: { addrs, bpsValues, totalBps: 10_000 } };
}

export function encodeProposeBeneficiariesCalldata(
  addrs: string[],
  encBps: string[],
  inputProof: string,
): string {
  if (addrs.length === 0 || addrs.length > MAX_BENEFICIARIES || addrs.length !== encBps.length) {
    throw new Error("Beneficiary addresses and encrypted BPS handles must match (1..5 entries).");
  }
  for (const h of encBps) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(h)) {
      throw new Error("Each encrypted BPS handle must be a 32-byte hex value.");
    }
  }
  if (!/^0x[0-9a-fA-F]+$/.test(inputProof) || inputProof.length <= 2) {
    throw new Error("Encrypted input proof must be a non-empty hex byte string.");
  }
  return beneficiaryIface.encodeFunctionData("proposeBeneficiaries", [addrs, encBps, inputProof]);
}

export function encodeConfirmBeneficiariesCalldata(
  expectedProposalId: bigint,
  abiEncodedCleartexts: string,
  decryptionProof: string,
): string {
  if (expectedProposalId <= 0n) {
    throw new Error("Proposal ID must be positive.");
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(abiEncodedCleartexts)) {
    throw new Error("Decrypted validity cleartext must be a 32-byte ABI-encoded bool.");
  }
  if (!/^0x[0-9a-fA-F]+$/.test(decryptionProof) || decryptionProof.length <= 2) {
    throw new Error("KMS decryption proof must be a non-empty hex byte string.");
  }
  return beneficiaryIface.encodeFunctionData("confirmBeneficiaries", [
    expectedProposalId,
    abiEncodedCleartexts,
    decryptionProof,
  ]);
}

export function parseBeneficiariesProposedReceipt(
  receipt: { status?: string | number; to?: string | null; from?: string | null; logs?: Array<{ address?: string; topics?: string[]; data?: string }> },
  expectedVault: string,
  expectedOwner: string,
  expectedCount: number,
): { proposalId: bigint; beneficiaryCount: number } | null {
  const ok = receipt.status === "0x1" || receipt.status === 1 || receipt.status === "1";
  if (!ok) return null;
  if (!receipt.to || receipt.to.toLowerCase() !== expectedVault.toLowerCase()) return null;
  if (
    typeof receipt.from !== "string" ||
    !/^0x[0-9a-fA-F]{40}$/.test(receipt.from) ||
    receipt.from.toLowerCase() !== expectedOwner.toLowerCase()
  ) {
    return null;
  }

  for (const log of receipt.logs ?? []) {
    if (!log.address || log.address.toLowerCase() !== expectedVault.toLowerCase()) continue;
    const topics = log.topics ?? [];
    if ((topics[0] ?? "").toLowerCase() !== BENEFICIARY_EVENT_TOPICS.proposed) continue;
    try {
      const parsed = beneficiaryIface.parseLog({ topics, data: log.data ?? "0x" });
      if (!parsed || parsed.name !== "BeneficiariesProposed") continue;
      const proposalId = BigInt(parsed.args[0]);
      const count = Number(parsed.args[1]);
      if (proposalId <= 0n || count !== expectedCount) return null;
      return { proposalId, beneficiaryCount: count };
    } catch {
      return null;
    }
  }
  return null;
}

export function parseBeneficiariesConfirmedReceipt(
  receipt: { status?: string | number; to?: string | null; from?: string | null; logs?: Array<{ address?: string; topics?: string[]; data?: string }> },
  expectedVault: string,
  expectedOwner: string,
  expectedCount?: number | null,
): { proposalId: bigint; beneficiaryCount: number; wallets: string[] } | null {
  const ok = receipt.status === "0x1" || receipt.status === 1 || receipt.status === "1";
  if (!ok) return null;
  if (!receipt.to || receipt.to.toLowerCase() !== expectedVault.toLowerCase()) return null;
  if (
    typeof receipt.from !== "string" ||
    !/^0x[0-9a-fA-F]{40}$/.test(receipt.from) ||
    receipt.from.toLowerCase() !== expectedOwner.toLowerCase()
  ) {
    return null;
  }

  for (const log of receipt.logs ?? []) {
    if (!log.address || log.address.toLowerCase() !== expectedVault.toLowerCase()) continue;
    const topics = log.topics ?? [];
    if ((topics[0] ?? "").toLowerCase() !== BENEFICIARY_EVENT_TOPICS.confirmed) continue;
    try {
      const parsed = beneficiaryIface.parseLog({ topics, data: log.data ?? "0x" });
      if (!parsed || parsed.name !== "BeneficiariesConfirmed") continue;
      const proposalId = BigInt(parsed.args[0]);
      const count = Number(parsed.args[1]);
      const wallets = Array.from(parsed.args[2] as Iterable<string>).map((w) => w.toLowerCase());
      if (proposalId <= 0n || count < 1 || count > MAX_BENEFICIARIES || wallets.length !== count) return null;
      if (expectedCount !== undefined && expectedCount !== null && count !== expectedCount) return null;
      return { proposalId, beneficiaryCount: count, wallets };
    } catch {
      return null;
    }
  }
  return null;
}

function padUintWord(value: bigint | number): string {
  const bi = typeof value === "bigint" ? value : BigInt(value);
  if (bi < 0n) throw new Error("ABI uint cannot be negative.");
  return bi.toString(16).padStart(64, "0");
}

function padBoolWord(value: boolean): string {
  return (value ? 1n : 0n).toString(16).padStart(64, "0");
}

export function validateReservePercent(reservePercent: number): string | null {
  if (!Number.isInteger(reservePercent)) return "Reserve percentage must be a whole number.";
  if (reservePercent < RESERVE_MIN_PERCENT || reservePercent > RESERVE_MAX_PERCENT) {
    return `Reserve must be between ${RESERVE_MIN_PERCENT}% and ${RESERVE_MAX_PERCENT}%.`;
  }
  return null;
}

export function validateIntervalDays(intervalDays: number): string | null {
  if (!Number.isInteger(intervalDays)) return "Check-in interval must be a whole number of days.";
  if (intervalDays < INTERVAL_MIN_DAYS || intervalDays > INTERVAL_MAX_DAYS) {
    return `Check-in interval must be between ${INTERVAL_MIN_DAYS} and ${INTERVAL_MAX_DAYS} days.`;
  }
  return null;
}

export function validateGraceDays(graceDays: number): string | null {
  if (!Number.isInteger(graceDays)) return "Grace period must be a whole number of days.";
  if (graceDays < GRACE_MIN_DAYS || graceDays > GRACE_MAX_DAYS) {
    return `Grace period must be between ${GRACE_MIN_DAYS} and ${GRACE_MAX_DAYS} days.`;
  }
  return null;
}

export function isDefaultVaultConfig(params: {
  reservePercent: number;
  intervalDays: number;
  graceDays: number;
}): boolean {
  return (
    params.reservePercent === RESERVE_DEFAULT_PERCENT &&
    params.intervalDays === INTERVAL_DEFAULT_DAYS &&
    params.graceDays === GRACE_DEFAULT_DAYS
  );
}

export interface EncodedCreateVaultTx {
  to: string;
  data: string;
  reserveBps: number;
  functionName: "createDefaultVault()" | "createVault(uint16,uint256,uint256)";
  selector: "0x193a3022" | "0x0286445c";
  value: "0x0";
}

export function encodeCreateDefaultVaultTx(): EncodedCreateVaultTx {
  return {
    to: CURRENT_VAULT_FACTORY_ADDRESS,
    data: WRITE_SELECTORS.createDefaultVault,
    reserveBps: RESERVE_DEFAULT_PERCENT * 100,
    functionName: "createDefaultVault()",
    selector: WRITE_SELECTORS.createDefaultVault,
    value: "0x0",
  };
}

export function encodeCreateVaultTx(params: {
  reservePercent: number;
  intervalDays: number;
  graceDays: number;
}): EncodedCreateVaultTx {
  const rErr = validateReservePercent(params.reservePercent);
  if (rErr) throw new Error(rErr);
  const iErr = validateIntervalDays(params.intervalDays);
  if (iErr) throw new Error(iErr);
  const gErr = validateGraceDays(params.graceDays);
  if (gErr) throw new Error(gErr);

  if (isDefaultVaultConfig(params)) {
    return encodeCreateDefaultVaultTx();
  }

  const reserveBps = params.reservePercent * 100;
  const data =
    WRITE_SELECTORS.createVault +
    padUintWord(reserveBps) +
    padUintWord(params.intervalDays) +
    padUintWord(params.graceDays);

  return {
    to: CURRENT_VAULT_FACTORY_ADDRESS,
    data,
    reserveBps,
    functionName: "createVault(uint16,uint256,uint256)",
    selector: WRITE_SELECTORS.createVault,
    value: "0x0",
  };
}

export function encodeSetReserveBps(reservePercent: number): string {
  const err = validateReservePercent(reservePercent);
  if (err) throw new Error(err);
  return WRITE_SELECTORS.setReserveBps + padUintWord(reservePercent * 100);
}

export function encodeSetSchedule(intervalDays: number, graceDays: number): string {
  const iErr = validateIntervalDays(intervalDays);
  if (iErr) throw new Error(iErr);
  const gErr = validateGraceDays(graceDays);
  if (gErr) throw new Error(gErr);
  return WRITE_SELECTORS.setSchedule + padUintWord(intervalDays) + padUintWord(graceDays);
}

export function encodePauseFlag(
  kind: "deposits" | "withdrawals" | "succession",
  paused: boolean,
): string {
  const selector =
    kind === "deposits"
      ? WRITE_SELECTORS.setDepositsPaused
      : kind === "withdrawals"
        ? WRITE_SELECTORS.setWithdrawalsPaused
        : WRITE_SELECTORS.setSuccessionPaused;
  return selector + padBoolWord(paused);
}

export function encodeCheckIn(): string {
  return WRITE_SELECTORS.checkIn;
}

export function encodeActivateVaultCalldata(): string {
  return WRITE_SELECTORS.activate;
}

export function parseVaultActivatedReceipt(
  receipt: { status?: string | number; to?: string | null; from?: string | null; logs?: Array<{ address?: string; topics?: string[]; data?: string }> },
  expectedVault: string,
  expectedOwner: string,
): { timestamp: bigint; deadline: bigint; beneficiaryCount: number } | null {
  const ok = receipt.status === "0x1" || receipt.status === 1 || receipt.status === "1";
  if (!ok) return null;
  if (!receipt.to || receipt.to.toLowerCase() !== expectedVault.toLowerCase()) return null;
  if (
    typeof receipt.from !== "string" ||
    !/^0x[0-9a-fA-F]{40}$/.test(receipt.from) ||
    receipt.from.toLowerCase() !== expectedOwner.toLowerCase()
  ) {
    return null;
  }

  for (const log of receipt.logs ?? []) {
    if (!log.address || log.address.toLowerCase() !== expectedVault.toLowerCase()) continue;
    const topics = log.topics ?? [];
    if ((topics[0] ?? "").toLowerCase() !== BENEFICIARY_EVENT_TOPICS.activated) continue;
    try {
      const parsed = beneficiaryIface.parseLog({ topics, data: log.data ?? "0x" });
      if (!parsed || parsed.name !== "VaultActivated") continue;
      const timestamp = BigInt(parsed.args[0]);
      const deadline = BigInt(parsed.args[1]);
      const beneficiaryCount = Number(parsed.args[2]);
      if (beneficiaryCount < 1 || beneficiaryCount > MAX_BENEFICIARIES) return null;
      return { timestamp, deadline, beneficiaryCount };
    } catch {
      return null;
    }
  }
  return null;
}

export function isValidTokenAmountInput(raw: string): { valid: boolean; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, error: "Enter an amount." };
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) {
    return { valid: false, error: "Enter a positive number with up to 6 decimals." };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    return { valid: false, error: "Amount must be greater than zero." };
  }
  return { valid: true, error: null };
}

export function isExpectedFactoryAndToken(factoryAddress: string, tokenAddress: string): boolean {
  return (
    factoryAddress.toLowerCase() === CURRENT_VAULT_FACTORY_ADDRESS.toLowerCase() &&
    tokenAddress.toLowerCase() === CUSDC_MOCK_ADDRESS.toLowerCase()
  );
}

/**
 * Parses a decimal token amount string into exact integer base units (uint64)
 * without floating-point rounding. Throws on invalid format, zero, or > uint64 max.
 */
export function parseTokenAmountToRaw(raw: string, decimals = CUSDC_MOCK_DECIMALS): bigint {
  const check = isValidTokenAmountInput(raw);
  if (!check.valid) {
    throw new Error(check.error ?? "Invalid deposit amount.");
  }
  const trimmed = raw.trim();
  const [wholePart, fracPart = ""] = trimmed.split(".");
  if (fracPart.length > decimals) {
    throw new Error(`Enter at most ${decimals} decimal places.`);
  }
  const base = 10n ** BigInt(decimals);
  const whole = BigInt(wholePart);
  const frac = BigInt(fracPart.padEnd(decimals, "0"));
  const amountRaw = whole * base + frac;
  if (amountRaw <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }
  if (amountRaw > MAX_EUINT64) {
    throw new Error("Amount exceeds the maximum encrypted uint64 value.");
  }
  return amountRaw;
}

/**
 * Encodes ERC-7984 cUSDCMock.confidentialTransferAndCall(to, encryptedAmount, inputProof, data).
 * Strictly enforces callback payload matching FamilyVault.onConfidentialTransferReceived:
 * empty bytes ("0x") or single version byte ("0x01").
 */
export function encodeConfidentialTransferAndCall(
  vaultAddress: string,
  encryptedAmount: string,
  inputProof: string,
  callbackData = "0x",
): string {
  const to = vaultAddress.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(to) || to === ZERO_ADDRESS) {
    throw new Error("Invalid destination FamilyVault address.");
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(encryptedAmount)) {
    throw new Error("Encrypted deposit handle must be a 32-byte hex value.");
  }
  if (!/^0x[0-9a-fA-F]+$/.test(inputProof) || inputProof.length <= 2) {
    throw new Error("Encrypted input proof must be a non-empty hex byte string.");
  }
  const data = callbackData.trim().toLowerCase();
  if (data !== "0x" && data !== "0x01") {
    throw new Error("Callback data must be empty (0x) or version byte 0x01.");
  }
  return depositIface.encodeFunctionData("confidentialTransferAndCall", [
    to,
    encryptedAmount,
    inputProof,
    data,
  ]);
}

/**
 * Validates a confirmed confidentialTransferAndCall receipt strictly:
 * - status == 1
 * - receipt.to == expectedToken (cUSDCMock)
 * - receipt.from == expectedOwner
 * - logs contain DepositAccepted(expectedOwner) emitted by expectedVault
 */
export function parseDepositAcceptedReceipt(
  receipt: {
    status?: string | number;
    to?: string | null;
    from?: string | null;
    logs?: Array<{ address?: string; topics?: string[]; data?: string }>;
  },
  expectedToken: string,
  expectedVault: string,
  expectedOwner: string,
): { from: string } | null {
  const ok = receipt.status === "0x1" || receipt.status === 1 || receipt.status === "1";
  if (!ok) return null;
  if (!receipt.to || receipt.to.toLowerCase() !== expectedToken.toLowerCase()) return null;
  if (
    typeof receipt.from !== "string" ||
    !/^0x[0-9a-fA-F]{40}$/.test(receipt.from) ||
    receipt.from.toLowerCase() !== expectedOwner.toLowerCase()
  ) {
    return null;
  }

  for (const log of receipt.logs ?? []) {
    if (!log.address || log.address.toLowerCase() !== expectedVault.toLowerCase()) continue;
    const topics = log.topics ?? [];
    if ((topics[0] ?? "").toLowerCase() !== FUNDING_EVENT_TOPICS.depositAccepted) continue;
    try {
      const parsed = depositIface.parseLog({ topics, data: log.data ?? "0x" });
      if (!parsed || parsed.name !== "DepositAccepted") continue;
      const from = String(parsed.args[0]).toLowerCase();
      if (from !== expectedOwner.toLowerCase()) return null;
      return { from };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Pure client-side guard checking a requested raw withdrawal amount against the
 * owner's decrypted Available balance (when available in memory).
 * Protected reserve funds are never withdrawable.
 */
export function validateWithdrawalAgainstAvailable(
  requestedRaw: bigint,
  availableRaw: bigint | null,
): { ok: true } | { ok: false; error: string } {
  if (requestedRaw <= 0n || requestedRaw > MAX_EUINT64) {
    return { ok: false, error: "Withdrawal amount must be a positive uint64 value." };
  }
  if (availableRaw !== null && requestedRaw > availableRaw) {
    return {
      ok: false,
      error: "Insufficient available balance. Protected reserve funds are locked and cannot be withdrawn.",
    };
  }
  return { ok: true };
}

/**
 * Encodes FamilyVault.withdrawAvailable(externalEuint64 encAmount, bytes inputProof).
 * Selector: 0x613cecb4.
 */
export function encodeWithdrawAvailableCalldata(
  encryptedAmount: string,
  inputProof: string,
): string {
  if (!/^0x[0-9a-fA-F]{64}$/.test(encryptedAmount)) {
    throw new Error("Encrypted withdrawal handle must be a 32-byte hex value.");
  }
  if (!/^0x[0-9a-fA-F]+$/.test(inputProof) || inputProof.length <= 2) {
    throw new Error("Encrypted input proof must be a non-empty hex byte string.");
  }
  return withdrawIface.encodeFunctionData("withdrawAvailable", [
    encryptedAmount,
    inputProof,
  ]);
}

/**
 * Validates a confirmed FamilyVault.withdrawAvailable receipt strictly:
 * - status == 1
 * - receipt.to == expectedVault
 * - receipt.from == expectedOwner
 * - logs contain AvailableWithdrawn(uint256) emitted by expectedVault
 */
export function parseAvailableWithdrawnReceipt(
  receipt: {
    status?: string | number;
    to?: string | null;
    from?: string | null;
    logs?: Array<{ address?: string; topics?: string[]; data?: string }>;
  },
  expectedVault: string,
  expectedOwner: string,
): { timestamp: bigint } | null {
  const ok = receipt.status === "0x1" || receipt.status === 1 || receipt.status === "1";
  if (!ok) return null;
  if (!receipt.to || receipt.to.toLowerCase() !== expectedVault.toLowerCase()) return null;
  if (
    typeof receipt.from !== "string" ||
    !/^0x[0-9a-fA-F]{40}$/.test(receipt.from) ||
    receipt.from.toLowerCase() !== expectedOwner.toLowerCase()
  ) {
    return null;
  }

  for (const log of receipt.logs ?? []) {
    if (!log.address || log.address.toLowerCase() !== expectedVault.toLowerCase()) continue;
    const topics = log.topics ?? [];
    if ((topics[0] ?? "").toLowerCase() !== FUNDING_EVENT_TOPICS.availableWithdrawn) continue;
    try {
      const parsed = withdrawIface.parseLog({ topics, data: log.data ?? "0x" });
      if (!parsed || parsed.name !== "AvailableWithdrawn") continue;
      return { timestamp: BigInt(parsed.args[0]) };
    } catch {
      return null;
    }
  }
  return null;
}

interface ReceiptLike {
  status?: string | number;
  to?: string | null;
  from?: string | null;
  logs?: Array<{ address?: string; topics?: string[]; data?: string }>;
}

function isReceiptBaseValid(receipt: ReceiptLike, expectedVault: string, expectedOwner: string): boolean {
  const ok = receipt.status === "0x1" || receipt.status === 1 || receipt.status === "1";
  if (!ok) return false;
  if (!receipt.to || receipt.to.toLowerCase() !== expectedVault.toLowerCase()) return false;
  if (
    typeof receipt.from !== "string" ||
    !/^0x[0-9a-fA-F]{40}$/.test(receipt.from) ||
    receipt.from.toLowerCase() !== expectedOwner.toLowerCase()
  ) {
    return false;
  }
  return true;
}

export function parseCheckedInReceipt(
  receipt: ReceiptLike,
  expectedVault: string,
  expectedOwner: string,
): { timestamp: bigint; deadline: bigint; viaRelayer: boolean } | null {
  if (!isReceiptBaseValid(receipt, expectedVault, expectedOwner)) return null;
  for (const log of receipt.logs ?? []) {
    if (!log.address || log.address.toLowerCase() !== expectedVault.toLowerCase()) continue;
    const topics = log.topics ?? [];
    if ((topics[0] ?? "").toLowerCase() !== OWNER_CONTROL_EVENT_TOPICS.checkedIn) continue;
    try {
      const parsed = ownerControlsIface.parseLog({ topics, data: log.data ?? "0x" });
      if (!parsed || parsed.name !== "CheckedIn") continue;
      return {
        timestamp: BigInt(parsed.args[0]),
        deadline: BigInt(parsed.args[1]),
        viaRelayer: Boolean(parsed.args[2]),
      };
    } catch {
      return null;
    }
  }
  return null;
}

export function parsePauseFlagUpdatedReceipt(
  receipt: ReceiptLike,
  expectedVault: string,
  expectedOwner: string,
  expectedKind?: "deposits" | "withdrawals" | "succession",
  expectedPaused?: boolean,
): { kind: "deposits" | "withdrawals" | "succession"; paused: boolean } | null {
  if (!isReceiptBaseValid(receipt, expectedVault, expectedOwner)) return null;
  for (const log of receipt.logs ?? []) {
    if (!log.address || log.address.toLowerCase() !== expectedVault.toLowerCase()) continue;
    const topics = log.topics ?? [];
    if ((topics[0] ?? "").toLowerCase() !== OWNER_CONTROL_EVENT_TOPICS.pauseFlagUpdated) continue;
    try {
      const parsed = ownerControlsIface.parseLog({ topics, data: log.data ?? "0x" });
      if (!parsed || parsed.name !== "PauseFlagUpdated") continue;
      const flag = String(parsed.args[0]).toLowerCase();
      const paused = Boolean(parsed.args[1]);
      let kind: "deposits" | "withdrawals" | "succession" | null = null;
      if (flag === PAUSE_FLAG_KEYS.deposits) kind = "deposits";
      else if (flag === PAUSE_FLAG_KEYS.withdrawals) kind = "withdrawals";
      else if (flag === PAUSE_FLAG_KEYS.succession) kind = "succession";
      if (!kind) continue;
      if (expectedKind && kind !== expectedKind) continue;
      if (expectedPaused !== undefined && paused !== expectedPaused) continue;
      return { kind, paused };
    } catch {
      return null;
    }
  }
  return null;
}

export function parseReserveUpdatedReceipt(
  receipt: ReceiptLike,
  expectedVault: string,
  expectedOwner: string,
  expectedReserveBps?: number,
): { newReserveBps: number } | null {
  if (!isReceiptBaseValid(receipt, expectedVault, expectedOwner)) return null;
  for (const log of receipt.logs ?? []) {
    if (!log.address || log.address.toLowerCase() !== expectedVault.toLowerCase()) continue;
    const topics = log.topics ?? [];
    if ((topics[0] ?? "").toLowerCase() !== OWNER_CONTROL_EVENT_TOPICS.reserveUpdated) continue;
    try {
      const parsed = ownerControlsIface.parseLog({ topics, data: log.data ?? "0x" });
      if (!parsed || parsed.name !== "ReserveUpdated") continue;
      const newReserveBps = Number(parsed.args[0]);
      if (expectedReserveBps !== undefined && newReserveBps !== expectedReserveBps) continue;
      return { newReserveBps };
    } catch {
      return null;
    }
  }
  return null;
}

export function parseScheduleUpdatedReceipt(
  receipt: ReceiptLike,
  expectedVault: string,
  expectedOwner: string,
  expectedIntervalDays?: number,
  expectedGraceDays?: number,
): { intervalSeconds: bigint; graceSeconds: bigint; newDeadline: bigint } | null {
  if (!isReceiptBaseValid(receipt, expectedVault, expectedOwner)) return null;
  for (const log of receipt.logs ?? []) {
    if (!log.address || log.address.toLowerCase() !== expectedVault.toLowerCase()) continue;
    const topics = log.topics ?? [];
    if ((topics[0] ?? "").toLowerCase() !== OWNER_CONTROL_EVENT_TOPICS.scheduleUpdated) continue;
    try {
      const parsed = ownerControlsIface.parseLog({ topics, data: log.data ?? "0x" });
      if (!parsed || parsed.name !== "ScheduleUpdated") continue;
      const intervalSeconds = BigInt(parsed.args[0]);
      const graceSeconds = BigInt(parsed.args[1]);
      const newDeadline = BigInt(parsed.args[2]);
      if (expectedIntervalDays !== undefined && intervalSeconds !== BigInt(expectedIntervalDays) * 86_400n) continue;
      if (expectedGraceDays !== undefined && graceSeconds !== BigInt(expectedGraceDays) * 86_400n) continue;
      return { intervalSeconds, graceSeconds, newDeadline };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Encodes permissionless FamilyVault.executeSuccession().
 * Selector: 0x64cf5878.
 */
export function encodeExecuteSuccessionCalldata(): string {
  return WRITE_SELECTORS.executeSuccession;
}

/**
 * Validates a confirmed permissionless FamilyVault.executeSuccession() receipt strictly:
 * - status == 1
 * - receipt.to == expectedVault
 * - valid receipt.from (any executor wallet; optionally matched against expectedExecutor)
 * - logs contain SuccessionExecuted(uint256,uint256,address) emitted by expectedVault
 * Contains zero confidential financial amounts, balances, or allocations.
 */
export function parseSuccessionExecutedReceipt(
  receipt: ReceiptLike,
  expectedVault: string,
  expectedExecutor?: string,
): { recipientCount: number; timestamp: bigint; executor: string } | null {
  const ok = receipt.status === "0x1" || receipt.status === 1 || receipt.status === "1";
  if (!ok) return null;
  if (!receipt.to || receipt.to.toLowerCase() !== expectedVault.toLowerCase()) return null;
  if (typeof receipt.from !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(receipt.from)) {
    return null;
  }
  if (expectedExecutor && receipt.from.toLowerCase() !== expectedExecutor.toLowerCase()) {
    return null;
  }

  for (const log of receipt.logs ?? []) {
    if (!log.address || log.address.toLowerCase() !== expectedVault.toLowerCase()) continue;
    const topics = log.topics ?? [];
    if ((topics[0] ?? "").toLowerCase() !== SUCCESSION_EVENT_TOPICS.successionExecuted) continue;
    try {
      const parsed = successionIface.parseLog({ topics, data: log.data ?? "0x" });
      if (!parsed || parsed.name !== "SuccessionExecuted") continue;
      const recipientCount = Number(parsed.args[0]);
      const timestamp = BigInt(parsed.args[1]);
      const executor = String(parsed.args[2]).toLowerCase();
      if (!Number.isInteger(recipientCount) || recipientCount < 1 || recipientCount > MAX_BENEFICIARIES) {
        return null;
      }
      if (!/^0x[0-9a-f]{40}$/.test(executor)) return null;
      return { recipientCount, timestamp, executor };
    } catch {
      return null;
    }
  }
  return null;
}
