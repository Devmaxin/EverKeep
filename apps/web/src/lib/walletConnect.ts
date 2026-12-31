import { BSC_TESTNET_CHAIN_ID, detectMetaMaskProvider, type EthereumProvider } from "./wallet.ts";

export type WalletSource = "metamask" | "walletconnect";

export const WALLET_SOURCE_STORAGE_KEY = "everkeep_wallet_source";

export interface WalletConnectProviderLike extends EthereumProvider {
  session?: unknown;
  accounts?: string[];
  chainId?: number;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
}

export function getPersistedWalletSource(
  storage?: Pick<Storage, "getItem"> | null,
): WalletSource | null {
  const target =
    storage === undefined ? (typeof window !== "undefined" ? window.localStorage : null) : storage;
  if (!target) return null;
  try {
    const value = target.getItem(WALLET_SOURCE_STORAGE_KEY);
    if (value === "metamask" || value === "walletconnect") return value;
  } catch {
    return null;
  }
  return null;
}

export function persistWalletSource(
  source: WalletSource | null,
  storage?: Pick<Storage, "setItem" | "removeItem"> | null,
): void {
  const target =
    storage === undefined ? (typeof window !== "undefined" ? window.localStorage : null) : storage;
  if (!target) return;
  try {
    if (source === null) {
      target.removeItem(WALLET_SOURCE_STORAGE_KEY);
    } else {
      target.setItem(WALLET_SOURCE_STORAGE_KEY, source);
    }
  } catch {
    // Ignore storage write errors in restricted browsing contexts.
  }
}

/**
 * Deterministic provider selection on boot/refresh:
 * - Never lets a passively cached WalletConnect session override an available injected MetaMask provider.
 * - Preserves an explicit WalletConnect selection across refreshes (even if MetaMask is also installed).
 * - Restores WalletConnect seamlessly when no injected MetaMask provider exists (mobile Chrome/Safari).
 */
export function resolveInitialWalletSource(input: {
  injectedAvailable: boolean;
  persistedSource: WalletSource | null;
  hasWcSession: boolean;
}): WalletSource | null {
  if (input.persistedSource === "metamask" && input.injectedAvailable) {
    return "metamask";
  }
  if (input.persistedSource === "walletconnect" && input.hasWcSession) {
    return "walletconnect";
  }
  if (input.injectedAvailable) {
    return "metamask";
  }
  if (input.hasWcSession) {
    return "walletconnect";
  }
  return null;
}

/**
 * Removes only WalletConnect v2 session record keys when `wc.disconnect()` fails,
 * avoiding indiscriminate deletion of unrelated `wc@2:` storage keys.
 */
export function clearStaleWalletConnectSessionKeys(
  storage?: Pick<Storage, "length" | "key" | "removeItem"> | null,
): number {
  const target =
    storage === undefined ? (typeof window !== "undefined" ? window.localStorage : null) : storage;
  if (!target) return 0;
  const toRemove: string[] = [];
  try {
    for (let i = 0; i < target.length; i += 1) {
      const key = target.key(i);
      if (key && key.startsWith("wc@2:") && key.includes("//session")) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      target.removeItem(key);
    }
  } catch {
    return 0;
  }
  return toRemove.length;
}

export interface WalletConnectInitConfig {
  projectId: string;
  chains: [number];
  optionalChains: [number];
  rpcMap: Record<number, string>;
  showQrModal: boolean;
  methods: string[];
  events: string[];
  metadata: {
    name: string;
    description: string;
    url: string;
    icons: string[];
  };
}

export const BSC_TESTNET_RPC_URL = "https://bsc-testnet-dataseed.bnbchain.org";
export const WALLETCONNECT_REQUIRED_METHODS = [
  "eth_sendTransaction",
  "personal_sign",
  "eth_signTypedData_v4",
] as const;
export const WALLETCONNECT_EVENTS = ["accountsChanged", "chainChanged", "disconnect"] as const;

export function getWalletConnectProjectId(rawOverride?: string | null): string | null {
  let raw = rawOverride;
  if (raw === undefined) {
    try {
      raw = import.meta.env?.VITE_WALLETCONNECT_PROJECT_ID;
    } catch {
      raw = undefined;
    }
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isWalletConnectConfigured(rawOverride?: string | null): boolean {
  return getWalletConnectProjectId(rawOverride) !== null;
}

export function buildWalletConnectInitOptions(
  projectId: string,
  origin: string,
): WalletConnectInitConfig {
  const cleanId = projectId.trim();
  if (!cleanId) {
    throw new Error("VITE_WALLETCONNECT_PROJECT_ID is required to initialize WalletConnect.");
  }
  return {
    projectId: cleanId,
    chains: [BSC_TESTNET_CHAIN_ID],
    optionalChains: [BSC_TESTNET_CHAIN_ID],
    rpcMap: {
      [BSC_TESTNET_CHAIN_ID]: BSC_TESTNET_RPC_URL,
    },
    showQrModal: true,
    methods: [...WALLETCONNECT_REQUIRED_METHODS],
    events: [...WALLETCONNECT_EVENTS],
    metadata: {
      name: "Everkeep",
      description: "Confidential family financial protection on BNB Smart Chain Testnet.",
      url: origin,
      icons: [],
    },
  };
}

export function hasPersistedWalletConnectSession(storage?: Pick<Storage, "length" | "key"> | null): boolean {
  const target = storage === undefined ? (typeof window !== "undefined" ? window.localStorage : null) : storage;
  if (!target) return false;
  try {
    for (let i = 0; i < target.length; i += 1) {
      const k = target.key(i);
      if (k && k.startsWith("wc@2:") && k.includes("session")) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export interface WalletProviderRegistry {
  getSource: () => WalletSource | null;
  getActiveProvider: () => EthereumProvider | null;
  getWalletConnectProvider: () => WalletConnectProviderLike | null;
  setActiveSource: (source: WalletSource | null, wcProvider?: WalletConnectProviderLike | null) => void;
  canSwitchProvider: (isAuthenticated: boolean, targetSource: WalletSource) => boolean;
  clear: () => void;
}

/**
 * Explicit provider identity registry. Never silently switches providers while authenticated.
 */
export function createWalletProviderRegistry(deps: {
  getInjectedMetaMask?: () => EthereumProvider | null;
  onProviderChanged?: () => void;
} = {}): WalletProviderRegistry {
  const getInjected = deps.getInjectedMetaMask ?? (() => detectMetaMaskProvider());
  let activeSource: WalletSource | null = null;
  let wcProvider: WalletConnectProviderLike | null = null;

  return {
    getSource: () => activeSource,
    getWalletConnectProvider: () => wcProvider,
    getActiveProvider: () => {
      if (activeSource === "walletconnect") {
        return wcProvider;
      }
      if (activeSource === "metamask") {
        return getInjected();
      }
      // When no source is explicitly selected, fall back strictly to injected MetaMask (never WC).
      return getInjected();
    },
    setActiveSource: (source, nextWcProvider) => {
      const changed =
        activeSource !== source || (source === "walletconnect" && nextWcProvider !== undefined && nextWcProvider !== wcProvider);
      activeSource = source;
      if (nextWcProvider !== undefined) {
        wcProvider = nextWcProvider;
      } else if (source !== "walletconnect") {
        // Keep wcProvider reference only if explicitly disconnected separately.
      }
      if (changed) {
        deps.onProviderChanged?.();
      }
    },
    canSwitchProvider: (isAuthenticated, targetSource) => {
      if (!isAuthenticated) return true;
      if (activeSource === null) return true;
      return activeSource === targetSource;
    },
    clear: () => {
      const hadActive = activeSource !== null || wcProvider !== null;
      activeSource = null;
      wcProvider = null;
      if (hadActive) {
        deps.onProviderChanged?.();
      }
    },
  };
}

let onGlobalProviderChanged: (() => void) | null = null;

export function registerFheInvalidationCallback(cb: (() => void) | null): void {
  onGlobalProviderChanged = cb;
}

export const walletRegistry = createWalletProviderRegistry({
  onProviderChanged: () => onGlobalProviderChanged?.(),
});

export function getActiveWalletProvider(): EthereumProvider | null {
  return walletRegistry.getActiveProvider();
}

export function getActiveWalletSource(): WalletSource | null {
  return walletRegistry.getSource();
}

let wcInitPromise: Promise<WalletConnectProviderLike> | null = null;

async function initWalletConnectProvider(projectId: string): Promise<WalletConnectProviderLike> {
  const existing = walletRegistry.getWalletConnectProvider();
  if (existing) return existing;
  if (wcInitPromise) return wcInitPromise;

  const origin = typeof window !== "undefined" ? window.location.origin : "https://everkeep-63b.pages.dev";
  const options = buildWalletConnectInitOptions(projectId, origin);

  wcInitPromise = (async () => {
    const mod = await import("@walletconnect/ethereum-provider");
    const ProviderCtor = mod.EthereumProvider ?? mod.default;
    const provider = (await ProviderCtor.init(options)) as unknown as WalletConnectProviderLike;
    return provider;
  })();

  try {
    return await wcInitPromise;
  } finally {
    wcInitPromise = null;
  }
}

/**
 * Restores an existing persisted WalletConnect session asynchronously without opening a QR modal.
 * Returns null if unconfigured, no persisted session exists, or restoration fails.
 */
export async function restoreWalletConnectSession(): Promise<{
  provider: WalletConnectProviderLike;
  address: string;
} | null> {
  const projectId = getWalletConnectProjectId();
  if (!projectId || !hasPersistedWalletConnectSession()) {
    return null;
  }

  try {
    const provider = await initWalletConnectProvider(projectId);
    const accounts = Array.isArray(provider.accounts) ? provider.accounts : [];
    if (!provider.session || accounts.length === 0) {
      return null;
    }
    walletRegistry.setActiveSource("walletconnect", provider);
    return { provider, address: accounts[0].toLowerCase() };
  } catch {
    return null;
  }
}

/**
 * Initiates a new WalletConnect pairing (QR modal on desktop, deep link on mobile browsers).
 */
export async function connectWalletConnectSession(): Promise<{
  provider: WalletConnectProviderLike;
  address: string;
}> {
  const projectId = getWalletConnectProjectId();
  if (!projectId) {
    throw new Error(
      "WalletConnect is not configured (missing VITE_WALLETCONNECT_PROJECT_ID). Use MetaMask on desktop or MetaMask Mobile's in-app browser.",
    );
  }

  const provider = await initWalletConnectProvider(projectId);
  await provider.connect();

  const accounts = Array.isArray(provider.accounts) ? provider.accounts : [];
  if (accounts.length === 0) {
    throw new Error("No wallet account returned by WalletConnect.");
  }

  walletRegistry.setActiveSource("walletconnect", provider);
  return { provider, address: accounts[0].toLowerCase() };
}

/**
 * Explicitly disconnects the active WalletConnect session and clears provider identity.
 * Separate from Everkeep backend logout. If `wc.disconnect()` fails, removes only targeted
 * WalletConnect session keys so a stale session cannot silently resurrect on refresh.
 */
export async function disconnectWalletConnectSession(options?: {
  storage?: Pick<Storage, "length" | "key" | "removeItem" | "setItem"> | null;
  providerOverride?: WalletConnectProviderLike | null;
}): Promise<{ disconnectedCleanly: boolean; clearedFallbackKeys: number }> {
  const wc = options?.providerOverride ?? walletRegistry.getWalletConnectProvider();
  persistWalletSource(null, options?.storage);
  walletRegistry.clear();
  if (!wc) {
    return { disconnectedCleanly: true, clearedFallbackKeys: 0 };
  }
  try {
    await wc.disconnect();
    return { disconnectedCleanly: true, clearedFallbackKeys: 0 };
  } catch {
    const clearedFallbackKeys = clearStaleWalletConnectSessionKeys(options?.storage);
    return { disconnectedCleanly: false, clearedFallbackKeys };
  }
}
