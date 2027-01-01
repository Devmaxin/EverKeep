export const BSC_TESTNET_CHAIN_ID = 97;
export const BSC_TESTNET_CHAIN_ID_HEX = "0x61";

export const BSC_TESTNET_NETWORK_PARAMS = {
  chainId: BSC_TESTNET_CHAIN_ID_HEX,
  chainName: "BNB Smart Chain Testnet",
  nativeCurrency: {
    name: "Test BNB",
    symbol: "tBNB",
    decimals: 18,
  },
  rpcUrls: ["https://bsc-testnet-dataseed.bnbchain.org"],
  blockExplorerUrls: ["https://testnet.bscscan.com"],
} as const;

export interface EthereumProvider {
  isMetaMask?: boolean;
  providers?: EthereumProvider[];
  request: (args: { method: string; params?: unknown[] | Record<string, unknown> }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export type WalletErrorCode =
  | "METAMASK_NOT_FOUND"
  | "USER_REJECTED"
  | "REQUEST_PENDING"
  | "WRONG_NETWORK"
  | "NO_ACCOUNT"
  | "PROVIDER_ERROR";

export class WalletError extends Error {
  code: WalletErrorCode;
  rawCode?: number;

  constructor(code: WalletErrorCode, message: string, rawCode?: number) {
    super(message);
    this.name = "WalletError";
    this.code = code;
    this.rawCode = rawCode;
  }
}

function getInjectedWindow(): { ethereum?: EthereumProvider } | null {
  if (typeof window === "undefined") return null;
  return window as unknown as { ethereum?: EthereumProvider };
}

/**
 * Detects an injected MetaMask provider without silently connecting other wallets.
 * Handles multi-provider environments (window.ethereum.providers).
 */
export function detectMetaMaskProvider(injected?: EthereumProvider | null): EthereumProvider | null {
  const root = injected === undefined ? getInjectedWindow()?.ethereum : injected;
  if (!root) return null;

  if (Array.isArray(root.providers) && root.providers.length > 0) {
    const metaMask = root.providers.find((p) => Boolean(p && p.isMetaMask));
    return metaMask ?? null;
  }

  return root.isMetaMask ? root : null;
}

export function normalizeAddress(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

export function truncateAddress(address: string, start = 6, end = 4): string {
  if (!address || address.length < start + end + 3) return address;
  return `${address.slice(0, start)}…${address.slice(-end)}`;
}

export function parseChainId(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw > 0) return raw;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (/^0x[0-9a-fA-F]+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 16);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }
  if (/^[0-9]+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function extractProviderErrorCode(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "number") return code;
  }
  return undefined;
}

export function toWalletError(err: unknown, fallbackMessage: string): WalletError {
  if (err instanceof WalletError) return err;
  const rawCode = extractProviderErrorCode(err);
  if (rawCode === 4001) {
    return new WalletError("USER_REJECTED", "Request was rejected in MetaMask.", 4001);
  }
  if (rawCode === -32002) {
    return new WalletError(
      "REQUEST_PENDING",
      "A MetaMask request is already open. Please check the MetaMask extension.",
      -32002,
    );
  }
  const msg =
    typeof err === "object" && err !== null && "message" in err && typeof (err as { message?: unknown }).message === "string"
      ? (err as { message: string }).message
      : fallbackMessage;
  return new WalletError("PROVIDER_ERROR", msg || fallbackMessage, rawCode);
}

export async function getConnectedAccounts(provider: EthereumProvider): Promise<string[]> {
  try {
    const result = await provider.request({ method: "eth_accounts" });
    if (!Array.isArray(result)) return [];
    return result.map(normalizeAddress).filter((a): a is string => a !== null);
  } catch (err) {
    throw toWalletError(err, "Unable to read connected MetaMask accounts.");
  }
}

export async function getChainId(provider: EthereumProvider): Promise<number | null> {
  try {
    const result = await provider.request({ method: "eth_chainId" });
    return parseChainId(result);
  } catch (err) {
    throw toWalletError(err, "Unable to read active network from MetaMask.");
  }
}

export interface ConnectMetaMaskOptions {
  /**
   * When true (for example after an explicit Disconnect wallet or Sign out),
   * requests EIP-2255 `wallet_requestPermissions` for `eth_accounts` so MetaMask
   * opens its account picker instead of silently returning the previously
   * permitted account. Falls back to `eth_requestAccounts` only if the method
   * is unsupported (-32601).
   */
  requestAccountSelection?: boolean;
}

export async function connectMetaMask(
  provider: EthereumProvider,
  options?: ConnectMetaMaskOptions,
): Promise<{
  address: string;
  chainId: number | null;
}> {
  if (options?.requestAccountSelection) {
    try {
      await provider.request({
        method: "wallet_requestPermissions",
        params: [{ eth_accounts: {} }],
      });
    } catch (err) {
      const code = extractProviderErrorCode(err);
      if (code !== -32601) {
        throw toWalletError(err, "Unable to open MetaMask account selection.");
      }
      // Fall through to eth_requestAccounts only when wallet_requestPermissions is unsupported.
    }
  }

  let accountsRaw: unknown;
  try {
    accountsRaw = await provider.request({ method: "eth_requestAccounts" });
  } catch (err) {
    throw toWalletError(err, "Unable to connect MetaMask.");
  }

  const accounts = Array.isArray(accountsRaw)
    ? accountsRaw.map(normalizeAddress).filter((a): a is string => a !== null)
    : [];

  if (accounts.length === 0) {
    throw new WalletError("NO_ACCOUNT", "No wallet account was returned by MetaMask.");
  }

  const chainId = await getChainId(provider);
  return { address: accounts[0], chainId };
}

/**
 * Switches MetaMask to BNB Smart Chain Testnet (Chain ID 97 / 0x61).
 * Only called in response to explicit user action. Handles error 4902 by
 * requesting wallet_addEthereumChain with official testnet parameters.
 */
export async function switchToBscTestnet(provider: EthereumProvider): Promise<number> {
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: BSC_TESTNET_CHAIN_ID_HEX }],
    });
  } catch (err) {
    const code = extractProviderErrorCode(err);
    if (code === 4902) {
      try {
        await provider.request({
          method: "wallet_addEthereumChain",
          params: [BSC_TESTNET_NETWORK_PARAMS],
        });
      } catch (addErr) {
        throw toWalletError(addErr, "Could not add BNB Smart Chain Testnet in MetaMask.");
      }
    } else {
      throw toWalletError(err, "Could not switch to BNB Smart Chain Testnet.");
    }
  }

  const updatedChain = await getChainId(provider);
  if (updatedChain !== BSC_TESTNET_CHAIN_ID) {
    throw new WalletError(
      "WRONG_NETWORK",
      "MetaMask is still on a different network. Please switch to BNB Smart Chain Testnet (Chain ID 97).",
    );
  }
  return updatedChain;
}

/**
 * Encodes a UTF-8 string into canonical 0x-prefixed hexadecimal bytes per EIP-191 JSON-RPC conventions.
 * Preserves exact message content including newlines and multi-byte UTF-8 characters.
 */
export function encodeUtf8ToHex(message: string): `0x${string}` {
  const bytes = new TextEncoder().encode(message);
  let hex = "0x";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex as `0x${string}`;
}

/**
 * Signs the exact backend-provided SIWE message using EIP-191 personal_sign.
 * Encodes the message as 0x-prefixed UTF-8 hex bytes while preserving exact content
 * and parameter order [hexMessage, address].
 */
export async function signPersonalMessage(
  provider: EthereumProvider,
  message: string,
  address: string,
): Promise<string> {
  const hexMessage = encodeUtf8ToHex(message);
  const normalizedAddr = normalizeAddress(address) ?? address;
  try {
    const result = await provider.request({
      method: "personal_sign",
      params: [hexMessage, normalizedAddr],
    });
    if (typeof result !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(result.trim())) {
      throw new WalletError("PROVIDER_ERROR", "Wallet returned an invalid signature format.");
    }
    return result.trim();
  } catch (err) {
    throw toWalletError(err, "Signature request failed.");
  }
}
