import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AuthApiError,
  fetchCurrentUser,
  logoutSession,
  requestAuthNonce,
  rotateCsrfToken,
  verifyAuthSignature,
  type CurrentUserResponse,
} from "../lib/authApi";
import {
  BSC_TESTNET_CHAIN_ID,
  connectMetaMask,
  detectMetaMaskProvider,
  getChainId,
  getConnectedAccounts,
  normalizeAddress,
  parseChainId,
  signPersonalMessage,
  switchToBscTestnet,
  WalletError,
  type EthereumProvider,
} from "../lib/wallet";
import { clearLegacyCredentialStore, invalidateFheClient } from "../lib/fhe/beneficiaryFhe";
import {
  isWalletExplicitlyDisconnected,
  resolveAccountsChangedOutcome,
  setWalletExplicitlyDisconnected,
} from "../lib/walletSessionState";
import {
  connectWalletConnectSession,
  disconnectWalletConnectSession,
  getActiveWalletProvider,
  getPersistedWalletSource,
  hasPersistedWalletConnectSession,
  isWalletConnectConfigured,
  persistWalletSource,
  registerFheInvalidationCallback,
  resolveInitialWalletSource,
  restoreWalletConnectSession,
  walletRegistry,
  type WalletSource,
} from "../lib/walletConnect";
import { getWalletProviderLabel } from "../lib/demo/walletStatusMessaging";
import {
  AUTH_CANCELLED_MESSAGE,
  createAuthAttemptController,
  executeSiweAttempt,
  getCancelledAuthStatus,
} from "../lib/authCancellation";

export type AuthStatus =
  | "initializing"
  | "disconnected"
  | "connecting_wallet"
  | "wrong_network"
  | "awaiting_signature"
  | "authenticating"
  | "authenticated"
  | "session_expired"
  | "error";

export interface AuthContextValue {
  status: AuthStatus;
  hasMetaMask: boolean;
  hasWalletConnect: boolean;
  walletSource: WalletSource | null;
  walletAddress: string | null;
  chainId: number | null;
  user: CurrentUserResponse | null;
  errorMessage: string | null;
  errorCode: string | null;
  isBusy: boolean;
  toast: { id: number; message: string; tone: "info" | "success" | "error" } | null;
  dismissToast: () => void;
  connectWallet: () => Promise<void>;
  connectWalletConnect: () => Promise<void>;
  disconnectWallet: () => Promise<void>;
  switchNetwork: () => Promise<void>;
  authenticate: () => Promise<boolean>;
  cancelAuthentication: () => void;
  logout: () => Promise<boolean>;
  clearError: () => void;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("initializing");
  const [hasMetaMask, setHasMetaMask] = useState<boolean>(false);
  const [hasWalletConnect] = useState<boolean>(() => isWalletConnectConfigured());
  const [walletSource, setWalletSource] = useState<WalletSource | null>(null);
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [user, setUser] = useState<CurrentUserResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [toast, setToast] = useState<{ id: number; message: string; tone: "info" | "success" | "error" } | null>(null);

  // CSRF token is kept strictly in memory — never localStorage or sessionStorage.
  const csrfTokenRef = useRef<string | null>(null);
  const activeWalletRef = useRef<string | null>(null);
  const userRef = useRef<CurrentUserResponse | null>(null);
  const chainIdRef = useRef<number | null>(null);
  const authAttemptControllerRef = useRef(createAuthAttemptController());

  activeWalletRef.current = walletAddress;
  userRef.current = user;
  chainIdRef.current = chainId;

  const showToast = useCallback((message: string, tone: "info" | "success" | "error" = "info") => {
    setToast({ id: Date.now(), message, tone });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  const clearError = useCallback(() => {
    setErrorMessage(null);
    setErrorCode(null);
    setStatus((prev) => {
      if (prev === "error" || prev === "session_expired") {
        if (chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID && walletAddress) {
          return "wrong_network";
        }
        return "disconnected";
      }
      return prev;
    });
  }, [chainId, walletAddress]);

  const setFailure = useCallback((code: string, message: string, nextStatus: AuthStatus = "error") => {
    setErrorCode(code);
    setErrorMessage(message);
    setStatus(nextStatus);
  }, []);

  useEffect(() => {
    registerFheInvalidationCallback(invalidateFheClient);
    return () => registerFheInvalidationCallback(null);
  }, []);

  const refreshSession = useCallback(async () => {
    const injected = detectMetaMaskProvider();
    setHasMetaMask(Boolean(injected));

    // If the user explicitly disconnected or signed out in this tab, do not
    // silently re-attach the previously connected MetaMask account via eth_accounts.
    if (isWalletExplicitlyDisconnected()) {
      setWalletSource(null);
      setWalletAddress(null);
      setChainId(null);
      setUser(null);
      csrfTokenRef.current = null;
      setErrorMessage(null);
      setErrorCode(null);
      setStatus("disconnected");
      return;
    }

    // Deterministic provider priority: never let a stale WalletConnect session override MetaMask.
    let provider: EthereumProvider | null = getActiveWalletProvider();
    let restoredSource: WalletSource | null = walletRegistry.getSource();
    if (!restoredSource) {
      const preferred = resolveInitialWalletSource({
        injectedAvailable: Boolean(injected),
        persistedSource: getPersistedWalletSource(),
        hasWcSession: isWalletConnectConfigured() && hasPersistedWalletConnectSession(),
      });
      if (preferred === "walletconnect") {
        const wcRestored = await restoreWalletConnectSession();
        if (wcRestored) {
          provider = wcRestored.provider;
          restoredSource = "walletconnect";
        } else if (injected) {
          provider = injected;
          restoredSource = "metamask";
        }
      } else if (preferred === "metamask" && injected) {
        walletRegistry.setActiveSource("metamask");
        provider = injected;
        restoredSource = "metamask";
      }
    }

    setWalletSource(restoredSource);
    const providerLabel = getWalletProviderLabel(restoredSource);

    let walletAddr: string | null = null;
    let walletChain: number | null = null;

    if (provider) {
      try {
        const accounts = await getConnectedAccounts(provider);
        walletAddr = accounts[0] ?? null;
        walletChain = await getChainId(provider);
      } catch {
        // Leave wallet state empty if provider read fails during passive boot.
      }
    }

    setWalletAddress(walletAddr);
    setChainId(walletChain);

    try {
      const me = await fetchCurrentUser();
      const sessionAddr = normalizeAddress(me.walletAddress);

      // Reconcile wallet identity: never display one wallet's session as another wallet's identity.
      if (walletAddr && sessionAddr && walletAddr !== sessionAddr) {
        setUser(null);
        csrfTokenRef.current = null;
        setFailure(
          "ACCOUNT_MISMATCH",
          `The active ${providerLabel} account does not match your signed-in session. Please sign in with the current account.`,
          "session_expired",
        );
        return;
      }

      if (walletChain !== null && walletChain !== BSC_TESTNET_CHAIN_ID) {
        setUser(me);
        setStatus("wrong_network");
        return;
      }

      setUser(me);
      setWalletAddress(sessionAddr ?? walletAddr);
      setErrorMessage(null);
      setErrorCode(null);
      setStatus("authenticated");
    } catch (err) {
      setUser(null);
      csrfTokenRef.current = null;

      if (err instanceof AuthApiError && err.status === 401) {
        if (walletAddr && walletChain !== null && walletChain !== BSC_TESTNET_CHAIN_ID) {
          setStatus("wrong_network");
        } else {
          setStatus("disconnected");
        }
        return;
      }

      // If backend is unreachable during passive boot, stay calmly disconnected on public pages
      // and surface status only on /app/connect if the user tries to sign in.
      setStatus("disconnected");
    }
  }, [setFailure]);

  // Initial session restoration
  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  // Subscribe to active wallet provider events (MetaMask or WalletConnect).
  useEffect(() => {
    const provider: EthereumProvider | null = getActiveWalletProvider();
    if (!provider?.on || !provider?.removeListener) return;

    const handleAccountsChanged = (raw: unknown) => {
      const accounts = Array.isArray(raw)
        ? raw.map(normalizeAddress).filter((a): a is string => a !== null)
        : [];
      const nextAccount = accounts[0] ?? null;

      // Cancel any in-flight authentication attempt and invalidate FHE state on every change.
      authAttemptControllerRef.current.cancel();
      invalidateFheClient();
      void clearLegacyCredentialStore();
      setErrorMessage(null);
      setErrorCode(null);

      const outcome = resolveAccountsChangedOutcome({
        currentUserAddress: userRef.current?.walletAddress ?? null,
        nextAccount,
      });

      if (outcome === "disconnected") {
        activeWalletRef.current = null;
        userRef.current = null;
        csrfTokenRef.current = null;
        persistWalletSource(null);
        walletRegistry.clear();
        setWalletExplicitlyDisconnected(true);
        setWalletSource(null);
        setWalletAddress(null);
        setChainId(null);
        setUser(null);
        setStatus("disconnected");
        showToast("Wallet disconnected.", "info");
        return;
      }

      setWalletExplicitlyDisconnected(false);
      activeWalletRef.current = nextAccount;
      setWalletAddress(nextAccount);

      if (outcome === "account_changed") {
        userRef.current = null;
        csrfTokenRef.current = null;
        setUser(null);
        setStatus("session_expired");
        setErrorCode("ACCOUNT_CHANGED");
        setErrorMessage(
          `The active ${getWalletProviderLabel(walletRegistry.getSource())} account changed. Please sign a new message to authenticate this account.`,
        );
      }
    };

    const handleChainChanged = (raw: unknown) => {
      const nextChain = parseChainId(raw);
      invalidateFheClient();
      setChainId(nextChain);
      setErrorMessage(null);
      setErrorCode(null);

      if (nextChain !== BSC_TESTNET_CHAIN_ID) {
        setStatus("wrong_network");
        showToast("Please switch MetaMask to BNB Smart Chain Testnet (Chain ID 97).", "error");
      } else {
        setStatus((prev) => {
          if (prev === "wrong_network") {
            return user ? "authenticated" : "disconnected";
          }
          return prev;
        });
      }
    };

    const handleDisconnect = () => {
      authAttemptControllerRef.current.cancel();
      invalidateFheClient();
      void clearLegacyCredentialStore();
      persistWalletSource(null);
      walletRegistry.clear();
      setWalletExplicitlyDisconnected(true);
      setWalletSource(null);
      activeWalletRef.current = null;
      userRef.current = null;
      setWalletAddress(null);
      setChainId(null);
      setUser(null);
      csrfTokenRef.current = null;
      setStatus("disconnected");
    };

    provider.on("accountsChanged", handleAccountsChanged);
    provider.on("chainChanged", handleChainChanged);
    provider.on("disconnect", handleDisconnect);

    return () => {
      provider.removeListener?.("accountsChanged", handleAccountsChanged);
      provider.removeListener?.("chainChanged", handleChainChanged);
      provider.removeListener?.("disconnect", handleDisconnect);
    };
  }, [showToast, walletSource]);

  const connectWallet = useCallback(async () => {
    if (!walletRegistry.canSwitchProvider(status === "authenticated", "metamask")) {
      setFailure(
        "PROVIDER_ERROR",
        "Disconnect your current wallet session before switching to MetaMask.",
        status,
      );
      return;
    }

    const provider = detectMetaMaskProvider();
    setHasMetaMask(Boolean(provider));
    if (!provider) {
      setFailure(
        "METAMASK_NOT_FOUND",
        "MetaMask was not detected in this browser. Install MetaMask or connect a mobile wallet with WalletConnect.",
      );
      return;
    }

    const needsAccountSelection = isWalletExplicitlyDisconnected();

    setErrorMessage(null);
    setErrorCode(null);
    setStatus("connecting_wallet");

    try {
      const { address, chainId: connectedChain } = await connectMetaMask(provider, {
        requestAccountSelection: needsAccountSelection,
      });
      setWalletExplicitlyDisconnected(false);
      persistWalletSource("metamask");
      walletRegistry.setActiveSource("metamask");
      setWalletSource("metamask");
      activeWalletRef.current = address;
      setWalletAddress(address);
      setChainId(connectedChain);

      if (connectedChain !== BSC_TESTNET_CHAIN_ID) {
        setUser(null);
        csrfTokenRef.current = null;
        setStatus("wrong_network");
        return;
      }

      // If an existing session matches this exact newly selected wallet, restore it.
      // Never retain a session belonging to a different account.
      try {
        const me = await fetchCurrentUser();
        if (normalizeAddress(me.walletAddress) === address) {
          setUser(me);
          setStatus("authenticated");
          showToast("Session restored.", "success");
          return;
        }
        setUser(null);
        csrfTokenRef.current = null;
      } catch {
        setUser(null);
        csrfTokenRef.current = null;
      }

      setStatus("disconnected");
      showToast("MetaMask connected. Click Sign in to verify ownership.", "success");
    } catch (err) {
      if (err instanceof WalletError) {
        setFailure(err.code, err.message, "error");
      } else {
        setFailure("PROVIDER_ERROR", "Unable to connect MetaMask.", "error");
      }
    }
  }, [setFailure, showToast, status]);

  const connectWalletConnect = useCallback(async () => {
    if (!walletRegistry.canSwitchProvider(status === "authenticated", "walletconnect")) {
      setFailure(
        "PROVIDER_ERROR",
        "Sign out or disconnect your current wallet before switching to WalletConnect.",
        status,
      );
      return;
    }

    setErrorMessage(null);
    setErrorCode(null);
    setStatus("connecting_wallet");

    try {
      const { provider, address } = await connectWalletConnectSession();
      const connectedChain = await getChainId(provider);
      setWalletExplicitlyDisconnected(false);
      persistWalletSource("walletconnect");
      setWalletSource("walletconnect");
      activeWalletRef.current = address;
      setWalletAddress(address);
      setChainId(connectedChain);

      if (connectedChain !== BSC_TESTNET_CHAIN_ID) {
        setStatus("wrong_network");
        return;
      }

      try {
        const me = await fetchCurrentUser();
        if (normalizeAddress(me.walletAddress) === address) {
          setUser(me);
          setStatus("authenticated");
          showToast("WalletConnect session restored.", "success");
          return;
        }
      } catch {
        // Await explicit SIWE sign-in click.
      }

      setStatus("disconnected");
      showToast("Wallet connected. Click Sign in to verify ownership.", "success");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to connect WalletConnect.";
      const lower = message.toLowerCase();
      if (lower.includes("reject") || lower.includes("cancel") || lower.includes("closed")) {
        setFailure("USER_REJECTED", "WalletConnect pairing was cancelled.", "disconnected");
      } else {
        setFailure("PROVIDER_ERROR", message, "error");
      }
    }
  }, [setFailure, showToast, status]);

  const disconnectWallet = useCallback(async () => {
    authAttemptControllerRef.current.cancel();
    invalidateFheClient();
    void clearLegacyCredentialStore();

    // If an Everkeep backend session is active, revoke it best-effort so stale
    // cookies cannot remain usable after disconnecting the wallet.
    if (userRef.current) {
      try {
        const rotated = await rotateCsrfToken();
        if (rotated.csrfToken) {
          await logoutSession(rotated.csrfToken);
        }
      } catch {
        // Proceed with full local disconnection even if backend session is already expired.
      }
    }

    await disconnectWalletConnectSession();
    setWalletExplicitlyDisconnected(true);
    setWalletSource(null);
    activeWalletRef.current = null;
    userRef.current = null;
    csrfTokenRef.current = null;
    setWalletAddress(null);
    setChainId(null);
    setUser(null);
    setErrorMessage(null);
    setErrorCode(null);
    setStatus("disconnected");
    showToast(
      "Wallet disconnected from Everkeep. You can switch accounts in MetaMask or reconnect anytime.",
      "info",
    );
  }, [showToast]);

  const switchNetwork = useCallback(async () => {
    const provider = getActiveWalletProvider();
    if (!provider) {
      setFailure("METAMASK_NOT_FOUND", "No wallet provider is connected to switch networks.");
      return;
    }

    setErrorMessage(null);
    setErrorCode(null);

    try {
      const updatedChain = await switchToBscTestnet(provider);
      invalidateFheClient();
      setChainId(updatedChain);
      setStatus(user ? "authenticated" : "disconnected");
      showToast("Switched to BNB Smart Chain Testnet.", "success");
    } catch (err) {
      if (err instanceof WalletError) {
        setFailure(err.code, err.message, "wrong_network");
      } else {
        setFailure("WRONG_NETWORK", "Could not switch to BNB Smart Chain Testnet.", "wrong_network");
      }
    }
  }, [setFailure, showToast, user]);

  const cancelAuthentication = useCallback(() => {
    authAttemptControllerRef.current.cancel();
    const nextStatus = getCancelledAuthStatus({
      hasAuthenticatedUser: Boolean(userRef.current),
      walletAddress: activeWalletRef.current,
      chainId: chainIdRef.current,
    });
    setErrorMessage(null);
    setErrorCode(null);
    setStatus(nextStatus);
    showToast(AUTH_CANCELLED_MESSAGE, "info");
  }, [showToast]);

  const authenticate = useCallback(async (): Promise<boolean> => {
    const provider = getActiveWalletProvider();
    const isWc = walletRegistry.getSource() === "walletconnect";
    setHasMetaMask(Boolean(detectMetaMaskProvider()));
    if (!provider) {
      setFailure(
        "METAMASK_NOT_FOUND",
        "No wallet is connected. Connect MetaMask or use WalletConnect.",
      );
      return false;
    }

    setErrorMessage(null);
    setErrorCode(null);

    let targetAddress = walletAddress;
    const initialChain = chainId;

    if (!targetAddress) {
      const connectAttempt = authAttemptControllerRef.current.start();
      try {
        let nextChain: number | null;
        if (isWc) {
          const accounts = await getConnectedAccounts(provider);
          if (!connectAttempt.isCurrent()) return false;
          targetAddress = accounts[0] ?? null;
          nextChain = await getChainId(provider);
          if (!connectAttempt.isCurrent()) return false;
        } else {
          setStatus("connecting_wallet");
          const connected = await connectMetaMask(provider, {
            requestAccountSelection: isWalletExplicitlyDisconnected(),
          });
          if (!connectAttempt.isCurrent()) return false;
          setWalletExplicitlyDisconnected(false);
          persistWalletSource("metamask");
          walletRegistry.setActiveSource("metamask");
          setWalletSource("metamask");
          targetAddress = connected.address;
          nextChain = connected.chainId;
        }
        if (!targetAddress) {
          setFailure("NO_ACCOUNT", "No wallet account was returned by the connected provider.");
          return false;
        }
        activeWalletRef.current = targetAddress;
        setWalletAddress(targetAddress);
        setChainId(nextChain);
      } catch (err) {
        if (!connectAttempt.isCurrent()) return false;
        if (err instanceof WalletError) {
          setFailure(err.code, err.message, "error");
          return false;
        }
        setFailure("UNKNOWN_ERROR", "Authentication failed. Please try again.", "error");
        return false;
      }
    }

    return executeSiweAttempt<CurrentUserResponse>({
      controller: authAttemptControllerRef.current,
      provider,
      walletAddress: targetAddress,
      chainId: initialChain,
      getChainId,
      requestNonce: requestAuthNonce,
      signMessage: signPersonalMessage,
      verifySignature: verifyAuthSignature,
      fetchMe: fetchCurrentUser,
      getActiveWallet: () => activeWalletRef.current,
      onChainResolved: (nextChain) => {
        setChainId(nextChain);
      },
      onStatus: (nextStatus) => {
        setStatus(nextStatus);
      },
      onAccountChanged: (message) => {
        setFailure("ACCOUNT_CHANGED", message);
      },
      onAuthenticated: (me, csrfToken, fallbackAddress) => {
        csrfTokenRef.current = csrfToken;
        setUser(me);
        setWalletAddress(normalizeAddress(me.walletAddress) ?? fallbackAddress);
        setStatus("authenticated");
        showToast(`Signed in with ${getWalletProviderLabel(walletRegistry.getSource())}.`, "success");
      },
      onError: (err) => {
        if (err instanceof WalletError) {
          setFailure(err.code, err.message, "error");
          return;
        }
        if (err instanceof AuthApiError) {
          if (err.status === 401) {
            setFailure(err.code, err.message, "session_expired");
          } else {
            setFailure(err.code, err.message, "error");
          }
          return;
        }
        setFailure("UNKNOWN_ERROR", "Authentication failed. Please try again.", "error");
      },
    });
  }, [chainId, setFailure, showToast, walletAddress]);

  const logout = useCallback(async (): Promise<boolean> => {
    // Immediately invalidate any in-flight authentication attempt so late responses
    // cannot restore the user session or CSRF token after logout begins.
    authAttemptControllerRef.current.cancel();
    invalidateFheClient();
    void clearLegacyCredentialStore();
    setErrorMessage(null);
    setErrorCode(null);

    const finalizeClientLogout = () => {
      csrfTokenRef.current = null;
      userRef.current = null;
      activeWalletRef.current = null;
      setWalletExplicitlyDisconnected(true);
      setUser(null);
      setWalletAddress(null);
      setChainId(null);
      setWalletSource(null);
      setStatus("disconnected");
    };

    try {
      // Obtain a fresh CSRF token tied to the active session before logging out.
      let csrfToken = csrfTokenRef.current;
      try {
        const rotated = await rotateCsrfToken();
        csrfToken = rotated.csrfToken;
        csrfTokenRef.current = csrfToken;
      } catch (err) {
        if (err instanceof AuthApiError && err.status === 401) {
          // Server confirms session is already expired/revoked.
          finalizeClientLogout();
          showToast("You have been signed out.", "info");
          return true;
        }
        throw err;
      }

      if (!csrfToken) {
        setFailure("CSRF_INVALID", "Unable to verify security token for sign-out. Please refresh and retry.");
        return false;
      }

      const res = await logoutSession(csrfToken);
      if (!res.ok) {
        setFailure("UNKNOWN_ERROR", "Server did not confirm sign-out. Please try again.");
        return false;
      }

      finalizeClientLogout();
      showToast("You have been signed out.", "info");
      return true;
    } catch (err) {
      if (err instanceof AuthApiError) {
        setFailure(err.code, err.message, status === "authenticated" ? "authenticated" : "error");
        showToast(err.message, "error");
      } else {
        setFailure("UNKNOWN_ERROR", "Unable to complete sign-out. Please retry.", status);
        showToast("Unable to complete sign-out.", "error");
      }
      return false;
    }
  }, [setFailure, showToast, status]);

  const isBusy =
    status === "initializing" ||
    status === "connecting_wallet" ||
    status === "awaiting_signature" ||
    status === "authenticating";

  return (
    <AuthContext.Provider
      value={{
        status,
        hasMetaMask,
        hasWalletConnect,
        walletSource,
        walletAddress,
        chainId,
        user,
        errorMessage,
        errorCode,
        isBusy,
        toast,
        dismissToast,
        connectWallet,
        connectWalletConnect,
        disconnectWallet,
        switchNetwork,
        authenticate,
        cancelAuthentication,
        logout,
        clearError,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
