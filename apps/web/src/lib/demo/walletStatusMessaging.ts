import { BSC_TESTNET_CHAIN_ID } from "../contracts/constants.ts";
import type { EthereumProvider } from "../wallet.ts";
import type { WalletSource } from "../walletConnect.ts";

export type DemoWalletMessagingState =
  | "disconnected"
  | "connected_ready"
  | "wrong_network"
  | "insufficient_capability";

export interface DemoWalletMessagingInput {
  walletAddress: string | null;
  walletSource: WalletSource | null;
  chainId: number | null;
  hasActiveProvider: boolean;
  hasRequestMethod: boolean;
}

export interface DemoWalletMessagingResult {
  state: DemoWalletMessagingState;
  providerLabel: string;
  tone: "info" | "success" | "warning";
  message: string;
}

export function getWalletProviderLabel(source: WalletSource | null): string {
  if (source === "metamask") return "MetaMask";
  if (source === "walletconnect") return "WalletConnect";
  return "Connected wallet";
}

export function hasSigningCapability(provider: EthereumProvider | null | undefined): boolean {
  return Boolean(provider && typeof provider.request === "function");
}

/**
 * Derives accurate, non-contradictory wallet status messaging for /demo Live Testnet mode.
 * Never claims a wallet is unsupported simply because MetaMask is not injected,
 * never asks an already-connected user to connect again, and never claims FHE operations
 * are ready when the active provider lacks request/signing capability.
 */
export function deriveDemoWalletMessaging(
  input: DemoWalletMessagingInput,
): DemoWalletMessagingResult {
  const providerLabel = getWalletProviderLabel(input.walletSource);

  // State A: No wallet connected
  if (!input.walletAddress) {
    return {
      state: "disconnected",
      providerLabel: "Wallet",
      tone: "info",
      message:
        "Connect MetaMask or a supported WalletConnect-compatible wallet on BNB Smart Chain Testnet (Chain ID 97) to use Everkeep's wallet-connected features. You can also explore the simulated flow using Guided Preview.",
    };
  }

  // State C: Connected on wrong network
  if (input.chainId !== null && input.chainId !== BSC_TESTNET_CHAIN_ID) {
    return {
      state: "wrong_network",
      providerLabel,
      tone: "warning",
      message: `${providerLabel} is connected, but you're on the wrong network (Chain ID ${input.chainId}). Switch to BNB Smart Chain Testnet (Chain ID 97) to continue.`,
    };
  }

  // State D: Connected, but provider/signing capability unavailable or chain unconfirmed
  if (!input.hasActiveProvider || !input.hasRequestMethod || input.chainId !== BSC_TESTNET_CHAIN_ID) {
    return {
      state: "insufficient_capability",
      providerLabel,
      tone: "warning",
      message: `${providerLabel} is connected, but required EIP-1193 signing capabilities or BNB Smart Chain Testnet (Chain ID 97) verification could not be confirmed. Client-side Zama FHE decryption is not ready yet.`,
    };
  }

  // State B: Connected on Chain ID 97 with active provider
  return {
    state: "connected_ready",
    providerLabel,
    tone: "success",
    message: `${providerLabel} connected on BNB Smart Chain Testnet (Chain ID 97). Everkeep uses @zama-fhe/sdk in your browser for client-side FHE operations; encrypted deposits and withdrawals are performed inside the authenticated workspace.`,
  };
}
