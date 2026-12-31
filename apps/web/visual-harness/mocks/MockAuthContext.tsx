import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { getActiveScenario, MOCK_OWNER_ADDRESS, MOCK_USER, VISUAL_HARNESS_MARKER } from "./fixtures";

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
  walletAddress: string | null;
  chainId: number | null;
  user: typeof MOCK_USER | null;
  errorMessage: string | null;
  errorCode: string | null;
  isBusy: boolean;
  toast: { id: number; message: string; tone: "info" | "success" | "error" } | null;
  dismissToast: () => void;
  connectWallet: () => Promise<void>;
  switchNetwork: () => Promise<void>;
  authenticate: () => Promise<boolean>;
  logout: () => Promise<boolean>;
  clearError: () => void;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const scenario = getActiveScenario();
  const [toast, setToast] = useState<{ id: number; message: string; tone: "info" | "success" | "error" } | null>(null);

  const dismissToast = useCallback(() => setToast(null), []);
  const noop = useCallback(async () => {}, []);
  const noopBool = useCallback(async () => false, []);

  const logout = useCallback(async () => {
    setToast({
      id: Date.now(),
      message: `Sign-out disabled in isolated visual harness (${VISUAL_HARNESS_MARKER}).`,
      tone: "info",
    });
    return false;
  }, []);

  const value: AuthContextValue = {
    status: "authenticated",
    hasMetaMask: true,
    walletAddress: MOCK_OWNER_ADDRESS,
    chainId: 97,
    user: scenario === "empty" ? { ...MOCK_USER, vaultAddress: null } : MOCK_USER,
    errorMessage: null,
    errorCode: null,
    isBusy: false,
    toast,
    dismissToast,
    connectWallet: noop,
    switchNetwork: noop,
    authenticate: noopBool,
    logout,
    clearError: () => {},
    refreshSession: noop,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
