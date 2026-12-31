import type { CheckInHistoryItem, VaultRecord, VaultTransactionItem } from "../api/dashboardApi.ts";
import { explorerTxUrl } from "../contracts/constants.ts";

export type CheckInDerivedState =
  | "current"
  | "approaching"
  | "due"
  | "grace_active"
  | "succession_eligible"
  | "paused"
  | "unavailable";

export interface CheckInSummary {
  state: CheckInDerivedState;
  label: string;
  lastCheckInAt: number | null;
  deadlineAt: number | null;
  graceEndsAt: number | null;
  remainingSeconds: number | null;
}

export interface ActivityRow {
  id: string;
  source: "transaction" | "check_in";
  title: string;
  status: string;
  timestamp: number;
  txHash: string | null;
  explorerUrl: string | null;
  confirmations: number | null;
}

const APPROACHING_WINDOW_SECONDS = 72 * 3600; // 72 hours before deadline

export function getTimeGreeting(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/**
 * Derives check-in status strictly from real vault settings and timestamps.
 * Never invents deadlines when backend fields are unavailable.
 */
export function deriveCheckInSummary(
  vault: VaultRecord | null,
  nowSec: number = Math.floor(Date.now() / 1000),
): CheckInSummary {
  if (!vault) {
    return {
      state: "unavailable",
      label: "Status unavailable",
      lastCheckInAt: null,
      deadlineAt: null,
      graceEndsAt: null,
      remainingSeconds: null,
    };
  }

  if (vault.successionPaused || vault.status === "paused") {
    return {
      state: "paused",
      label: "Vault paused",
      lastCheckInAt: vault.lastCheckInAt,
      deadlineAt: vault.deadlineAt,
      graceEndsAt:
        vault.deadlineAt !== null && vault.graceSeconds > 0
          ? vault.deadlineAt + vault.graceSeconds
          : null,
      remainingSeconds: vault.deadlineAt !== null ? vault.deadlineAt - nowSec : null,
    };
  }

  if (vault.deadlineAt === null || vault.status !== "active") {
    return {
      state: "unavailable",
      label: vault.status === "executed" ? "Succession executed" : "Status unavailable",
      lastCheckInAt: vault.lastCheckInAt,
      deadlineAt: vault.deadlineAt,
      graceEndsAt: null,
      remainingSeconds: null,
    };
  }

  const deadlineAt = vault.deadlineAt;
  const graceEndsAt = deadlineAt + Math.max(0, vault.graceSeconds);
  const remainingSeconds = deadlineAt - nowSec;

  if (nowSec > graceEndsAt) {
    return {
      state: "succession_eligible",
      label: "Succession eligible",
      lastCheckInAt: vault.lastCheckInAt,
      deadlineAt,
      graceEndsAt,
      remainingSeconds,
    };
  }

  if (nowSec > deadlineAt) {
    return {
      state: "grace_active",
      label: "Grace period active",
      lastCheckInAt: vault.lastCheckInAt,
      deadlineAt,
      graceEndsAt,
      remainingSeconds: graceEndsAt - nowSec,
    };
  }

  if (remainingSeconds <= 0) {
    return {
      state: "due",
      label: "Check-in due",
      lastCheckInAt: vault.lastCheckInAt,
      deadlineAt,
      graceEndsAt,
      remainingSeconds: 0,
    };
  }

  if (remainingSeconds <= APPROACHING_WINDOW_SECONDS) {
    return {
      state: "approaching",
      label: "Check-in approaching",
      lastCheckInAt: vault.lastCheckInAt,
      deadlineAt,
      graceEndsAt,
      remainingSeconds,
    };
  }

  return {
    state: "current",
    label: "Check-in current",
    lastCheckInAt: vault.lastCheckInAt,
    deadlineAt,
    graceEndsAt,
    remainingSeconds,
  };
}

export function formatRemainingTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "Unavailable";
  if (seconds <= 0) return "Due now";
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  if (days >= 1) return `${days}d ${hours}h`;
  const minutes = Math.max(1, Math.floor((seconds % 3600) / 60));
  if (hours >= 1) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export function formatTimestamp(unixSeconds: number | null): string {
  if (unixSeconds === null || !Number.isFinite(unixSeconds) || unixSeconds <= 0) return "Unavailable";
  try {
    return new Date(unixSeconds * 1000).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "Unavailable";
  }
}

function txKindLabel(kind: string): string {
  switch (kind) {
    case "vault_created":
    case "create_vault":
      return "Vault created";
    case "deposit":
      return "Deposit accepted";
    case "withdraw":
    case "withdrawal":
      return "Withdrawal";
    case "confirm_beneficiaries":
    case "beneficiary_confirmation":
      return "Beneficiary confirmation";
    case "check_in":
    case "checkin_relay":
      return "Check-in";
    case "succession":
    case "execute_succession":
      return "Succession executed";
    default:
      return kind.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase()) || "Transaction";
  }
}

/**
 * Merges real backend transaction and check-in history items into one chronological feed.
 * Deduplicates entries sharing the same txHash. Never fabricates sample items.
 */
export function mergeRecentActivity(
  transactions: VaultTransactionItem[],
  checkIns: CheckInHistoryItem[],
): ActivityRow[] {
  const seenHashes = new Set<string>();
  const rows: ActivityRow[] = [];

  for (const tx of transactions) {
    const hash = tx.txHash ? tx.txHash.toLowerCase() : null;
    if (hash) seenHashes.add(hash);
    rows.push({
      id: `tx:${tx.txHash}`,
      source: "transaction",
      title: txKindLabel(tx.kind),
      status: tx.status || "pending",
      timestamp: tx.createdAt,
      txHash: hash,
      explorerUrl: hash ? explorerTxUrl(hash) : null,
      confirmations: typeof tx.confirmations === "number" ? tx.confirmations : null,
    });
  }

  for (const item of checkIns) {
    const hash = item.txHash ? item.txHash.toLowerCase() : null;
    if (hash && seenHashes.has(hash)) continue;
    rows.push({
      id: `ci:${item.id}`,
      source: "check_in",
      title: item.mode === "relayed" ? "Relayed check-in" : "Direct check-in",
      status: item.status || "pending",
      timestamp: item.createdAt,
      txHash: hash,
      explorerUrl: hash ? explorerTxUrl(hash) : null,
      confirmations: null,
    });
  }

  return rows.sort((a, b) => b.timestamp - a.timestamp);
}
