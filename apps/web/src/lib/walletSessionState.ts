import { normalizeAddress } from "./wallet.ts";

export const WALLET_DISCONNECTED_STORAGE_KEY = "everkeep_wallet_disconnected";

type SessionStorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function getDefaultSessionStorage(): SessionStorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Tracks whether the user explicitly signed out or disconnected inside Everkeep.
 * Prevents passive boot/refresh logic from silently re-attaching the previously
 * disconnected MetaMask account via `eth_accounts`.
 */
export function isWalletExplicitlyDisconnected(storage?: SessionStorageLike | null): boolean {
  const target = storage === undefined ? getDefaultSessionStorage() : storage;
  if (!target) return false;
  try {
    return target.getItem(WALLET_DISCONNECTED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setWalletExplicitlyDisconnected(
  disconnected: boolean,
  storage?: SessionStorageLike | null,
): void {
  const target = storage === undefined ? getDefaultSessionStorage() : storage;
  if (!target) return;
  try {
    if (disconnected) {
      target.setItem(WALLET_DISCONNECTED_STORAGE_KEY, "1");
    } else {
      target.removeItem(WALLET_DISCONNECTED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

export type AccountsChangedOutcome = "disconnected" | "account_changed" | "unchanged";

/**
 * Resolves the state transition for a provider `accountsChanged` event.
 */
export function resolveAccountsChangedOutcome(input: {
  currentUserAddress: string | null | undefined;
  nextAccount: string | null;
}): AccountsChangedOutcome {
  if (!input.nextAccount) {
    return "disconnected";
  }
  const normalizedUser = normalizeAddress(input.currentUserAddress);
  if (normalizedUser && normalizedUser !== input.nextAccount) {
    return "account_changed";
  }
  return "unchanged";
}

/**
 * Strict protected-route access guard: requires both `authenticated` status
 * and a populated user record with a valid wallet address.
 */
export function isProtectedRouteAccessible(input: {
  status: string;
  user: { walletAddress?: string | null } | null | undefined;
}): boolean {
  return input.status === "authenticated" && Boolean(normalizeAddress(input.user?.walletAddress));
}
