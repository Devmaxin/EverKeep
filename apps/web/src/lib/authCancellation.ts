import { BSC_TESTNET_CHAIN_ID, type EthereumProvider } from "./wallet.ts";
import type { WalletSource } from "./walletConnect.ts";

export const MOBILE_WALLET_WAITING_GUIDANCE =
  "Your signing request has been sent to your mobile wallet. If the prompt does not appear, reopen your wallet and check for the pending request.";

export const AUTH_CANCELLED_MESSAGE =
  "Sign-in cancelled. Your wallet remains connected; you can try again when ready.";

export function shouldShowMobileWaitingGuidance(input: {
  walletSource: WalletSource | null;
  status: string;
}): boolean {
  return input.walletSource === "walletconnect" && input.status === "awaiting_signature";
}

export function getCancelledAuthStatus(input: {
  hasAuthenticatedUser: boolean;
  walletAddress: string | null;
  chainId: number | null;
}): "authenticated" | "wrong_network" | "disconnected" {
  if (input.hasAuthenticatedUser) return "authenticated";
  if (input.walletAddress && input.chainId !== null && input.chainId !== BSC_TESTNET_CHAIN_ID) {
    return "wrong_network";
  }
  return "disconnected";
}

export interface AuthAttemptHandle {
  readonly id: number;
  isCurrent: () => boolean;
}

export interface AuthAttemptController {
  start: () => AuthAttemptHandle;
  cancel: () => number;
  isCurrent: (id: number) => boolean;
  getCurrentId: () => number;
}

/**
 * Tracks monotonically increasing authentication attempt IDs so that cancellation,
 * account changes, or overlapping calls immediately invalidate any in-flight async step.
 * Application-level only: does not claim to cancel an already-published WalletConnect JSON-RPC request.
 */
export function createAuthAttemptController(): AuthAttemptController {
  let currentId = 0;

  return {
    start: () => {
      currentId += 1;
      const id = currentId;
      return {
        id,
        isCurrent: () => currentId === id,
      };
    },
    cancel: () => {
      currentId += 1;
      return currentId;
    },
    isCurrent: (id: number) => currentId === id,
    getCurrentId: () => currentId,
  };
}

export interface SiweAttemptDependencies<TUser> {
  controller: AuthAttemptController;
  provider: EthereumProvider;
  walletAddress: string;
  chainId: number | null;
  getChainId: (provider: EthereumProvider) => Promise<number | null>;
  requestNonce: (address: string) => Promise<{ nonce: string; message: string }>;
  signMessage: (provider: EthereumProvider, message: string, address: string) => Promise<string>;
  verifySignature: (input: {
    walletAddress: string;
    nonce: string;
    signature: string;
  }) => Promise<{ csrfToken: string }>;
  fetchMe: () => Promise<TUser>;
  getActiveWallet: () => string | null;
  onStatus: (status: "awaiting_signature" | "authenticating" | "wrong_network" | "authenticated") => void;
  onChainResolved?: (chainId: number | null) => void;
  onAuthenticated: (user: TUser, csrfToken: string, fallbackAddress: string) => void;
  onError: (err: unknown) => void;
  onAccountChanged: (message: string) => void;
  onFinally?: () => void;
}

/**
 * Executes a single SIWE authentication attempt with strict attempt-identity guards
 * after every asynchronous boundary, ensuring late responses or cleanup from a cancelled
 * or superseded attempt never overwrite newer state.
 */
export async function executeSiweAttempt<TUser>(
  deps: SiweAttemptDependencies<TUser>,
): Promise<boolean> {
  const attempt = deps.controller.start();
  const targetAddress = deps.walletAddress;

  try {
    const targetChain = (await deps.getChainId(deps.provider)) ?? deps.chainId;
    if (!attempt.isCurrent()) return false;
    deps.onChainResolved?.(targetChain);

    if (targetChain !== BSC_TESTNET_CHAIN_ID) {
      deps.onStatus("wrong_network");
      return false;
    }

    deps.onStatus("awaiting_signature");
    const challenge = await deps.requestNonce(targetAddress);
    if (!attempt.isCurrent()) return false;

    if (deps.getActiveWallet() !== targetAddress) {
      deps.onAccountChanged("Wallet account changed during authentication. Please try again.");
      return false;
    }

    const signature = await deps.signMessage(deps.provider, challenge.message, targetAddress);
    if (!attempt.isCurrent()) return false;

    if (deps.getActiveWallet() !== targetAddress) {
      deps.onAccountChanged("Wallet account changed before verification. Please try again.");
      return false;
    }

    deps.onStatus("authenticating");
    const verified = await deps.verifySignature({
      walletAddress: targetAddress,
      nonce: challenge.nonce,
      signature,
    });
    if (!attempt.isCurrent()) return false;

    const me = await deps.fetchMe();
    if (!attempt.isCurrent()) return false;

    deps.onAuthenticated(me, verified.csrfToken, targetAddress);
    return true;
  } catch (err) {
    if (!attempt.isCurrent()) return false;
    deps.onError(err);
    return false;
  } finally {
    if (attempt.isCurrent()) {
      deps.onFinally?.();
    }
  }
}
