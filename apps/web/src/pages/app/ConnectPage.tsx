import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  KeyRound,
  Lock,
  ShieldCheck,
  Smartphone,
  Unplug,
  Wallet,
} from "lucide-react";
import { useEffect } from "react";
import { Logo } from "../../components/Logo";
import { Button } from "../../components/ui/Button";
import { InlineError, LoadingSpinner } from "../../components/ui/Feedback";
import { ThemeToggle } from "../../components/ui/ThemeToggle";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { sanitizeRedirectPath } from "../../lib/authApi";
import {
  MOBILE_WALLET_WAITING_GUIDANCE,
  shouldShowMobileWaitingGuidance,
} from "../../lib/authCancellation";
import { BSC_TESTNET_CHAIN_ID, truncateAddress } from "../../lib/wallet";

interface ConnectPageProps {
  onNavigate: (path: string) => void;
  redirectTo?: string | null;
}

export function ConnectPage({ onNavigate, redirectTo }: ConnectPageProps) {
  const {
    status,
    hasMetaMask,
    hasWalletConnect,
    walletSource,
    walletAddress,
    chainId,
    errorMessage,
    errorCode,
    isBusy,
    connectWallet,
    connectWalletConnect,
    disconnectWallet,
    switchNetwork,
    authenticate,
    cancelAuthentication,
    clearError,
  } = useAuth();
  const { theme } = useTheme();

  const showMobileWaitingGuidance = shouldShowMobileWaitingGuidance({ walletSource, status });

  const destination = sanitizeRedirectPath(redirectTo, "/app/dashboard");

  useEffect(() => {
    if (status === "authenticated") {
      onNavigate(destination);
    }
  }, [destination, onNavigate, status]);

  const handlePrimaryAction = async () => {
    if (status === "wrong_network") {
      await switchNetwork();
      return;
    }
    if (!walletAddress) {
      if (hasMetaMask) {
        await connectWallet();
      } else if (hasWalletConnect) {
        await connectWalletConnect();
      }
      return;
    }
    const ok = await authenticate();
    if (ok) {
      onNavigate(destination);
    }
  };

  const buttonLabel = (() => {
    if (status === "connecting_wallet") return "Connecting wallet...";
    if (status === "awaiting_signature") return "Waiting for signature...";
    if (status === "authenticating") return "Verifying session...";
    if (status === "wrong_network") return "Switch to BNB Testnet";
    if (!walletAddress) return hasMetaMask ? "Connect MetaMask" : "Connect mobile wallet";
    return walletSource === "walletconnect" ? "Sign in with connected wallet" : "Sign in with MetaMask";
  })();

  return (
    <div className="min-h-screen bg-[var(--ek-bg)] text-[var(--ek-ink)]">
      {/* Minimal serene header */}
      <header className="border-b border-[var(--ek-border)] bg-[var(--ek-surface)]">
        <div className="mx-auto flex h-[68px] max-w-[1120px] items-center justify-between px-5 md:px-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onNavigate("/");
            }}
            aria-label="Everkeep home"
            className="rounded-lg"
          >
            <Logo variant={theme === "dark" ? "light" : "dark"} compact />
          </a>
          <div className="flex items-center gap-3">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onNavigate("/");
              }}
              className="hidden items-center gap-1.5 text-[13.5px] font-medium text-[var(--ek-ink-secondary)] hover:text-[var(--ek-ink)] sm:inline-flex"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              Back to site
            </a>
            <ThemeToggle compact />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1040px] px-5 py-12 md:px-8 md:py-16">
        <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[1.05fr_0.95fr]">
          {/* Left column: clear private-banking explanation */}
          <div className="pt-1">
            <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ek-primary)]">
              Wallet authentication
            </p>
            <h1 className="mt-3 font-display text-[32px] leading-[1.12] font-semibold tracking-[-0.03em] text-[var(--ek-ink)] sm:text-[40px]">
              Connect your wallet to enter Everkeep.
            </h1>
            <p className="mt-4 max-w-[500px] text-[15.5px] leading-[1.68] text-[var(--ek-ink-secondary)]">
              Everkeep vaults are owned directly by your Ethereum-compatible wallet on BNB Smart Chain Testnet.
              Authentication uses a one-time signature instead of a password.
            </p>

            <div className="mt-8 space-y-5 border-t border-[var(--ek-border)] pt-7">
              <div className="flex items-start gap-3.5">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
                  <KeyRound size={18} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-[14.5px] font-semibold text-[var(--ek-ink)]">
                    No passwords, seed phrases, or private keys
                  </h2>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
                    Everkeep will never ask for your recovery phrase or private key. You sign a readable challenge
                    message in MetaMask to prove ownership.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
                  <ShieldCheck size={18} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-[14.5px] font-semibold text-[var(--ek-ink)]">
                    HttpOnly session security
                  </h2>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
                    After verifying your signature, the backend issues a secure HttpOnly session cookie. No session
                    tokens are stored in localStorage.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
                  <Lock size={18} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-[14.5px] font-semibold text-[var(--ek-ink)]">
                    BNB Smart Chain Testnet only
                  </h2>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
                    Supported network: Chain ID <code className="font-mono-tech text-[12.5px]">97</code> (
                    <code className="font-mono-tech text-[12.5px]">0x61</code>). Testnet mock assets only.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Right column: focused authentication card */}
          <div className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-7 shadow-sm sm:p-8">
            <div className="flex items-center justify-between border-b border-[var(--ek-border)] pb-5">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
                  <Wallet size={20} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-display text-[18px] font-semibold text-[var(--ek-ink)]">
                    {walletAddress
                      ? walletSource === "walletconnect"
                        ? "WalletConnect"
                        : "MetaMask"
                      : "Wallet sign-in"}
                  </h2>
                  <p className="text-[12.5px] text-[var(--ek-ink-muted)]">
                    {walletSource === "walletconnect"
                      ? "Connected mobile wallet session"
                      : "MetaMask & WalletConnect supported"}
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-[var(--ek-surface-muted)] px-2.5 py-1 font-mono-tech text-[11px] font-medium text-[var(--ek-ink-secondary)]">
                Chain 97
              </span>
            </div>

            <div className="mt-6 space-y-5">
              {/* Initializing state */}
              {status === "initializing" && (
                <div className="py-4">
                  <LoadingSpinner label="Checking existing session and wallet status..." />
                </div>
              )}

              {/* No injected wallet state (device-neutral guidance) */}
              {status !== "initializing" && !hasMetaMask && !walletAddress && (
                <div
                  role="alert"
                  className="rounded-2xl border border-[var(--ek-warning)]/30 bg-[var(--ek-warning-soft)] p-5 text-[var(--ek-warning)]"
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <div>
                      <p className="text-[14.5px] font-semibold">No browser wallet detected</p>
                      <p className="mt-1.5 text-[13.5px] leading-relaxed opacity-90">
                        {hasWalletConnect
                          ? "Use WalletConnect below to pair a compatible mobile wallet from Chrome or Safari, or open Everkeep in a wallet browser such as MetaMask."
                          : "Open Everkeep inside MetaMask Mobile's built-in browser, or use MetaMask on desktop. WalletConnect is not yet configured for this environment."}
                      </p>
                      <a
                        href="https://metamask.io/download/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[var(--ek-surface)] px-4 py-2 text-[13px] font-semibold text-[var(--ek-ink)] shadow-sm hover:opacity-90"
                      >
                        Get MetaMask <ExternalLink size={14} aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                </div>
              )}

              {/* Connected wallet summary (MetaMask or WalletConnect) */}
              {status !== "initializing" && walletAddress && (
                <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-[var(--ek-ink-muted)]">
                        {walletSource === "walletconnect" ? "WalletConnect connected (not signed in)" : "Connected account"}
                      </p>
                      <p className="mt-1 font-mono-tech text-[14px] font-medium text-[var(--ek-ink)]">
                        {truncateAddress(walletAddress, 10, 8)}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
                        chainId === BSC_TESTNET_CHAIN_ID
                          ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                          : "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]"
                      }`}
                    >
                      {chainId === BSC_TESTNET_CHAIN_ID ? "BNB Testnet" : `Chain ${chainId ?? "?"}`}
                    </span>
                  </div>
                </div>
              )}

              {/* Wrong network alert */}
              {status === "wrong_network" && (
                <div
                  role="alert"
                  className="rounded-2xl border border-[var(--ek-warning)]/30 bg-[var(--ek-warning-soft)] p-4 text-[var(--ek-warning)]"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <div>
                      <p className="text-[14px] font-semibold">Unsupported network</p>
                      <p className="mt-1 text-[13px] leading-relaxed opacity-90">
                        Your wallet is connected to Chain ID{" "}
                        <code className="font-mono-tech">{chainId ?? "unknown"}</code>. Everkeep requires BNB Smart
                        Chain Testnet (Chain ID <code className="font-mono-tech">97</code>). Click below to switch
                        networks in {walletSource === "walletconnect" ? "your connected wallet" : "MetaMask"}.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Mobile WalletConnect pending-signature guidance */}
              {showMobileWaitingGuidance && (
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded-2xl border border-[var(--ek-primary)]/25 bg-[var(--ek-primary-soft)] p-4 text-[var(--ek-ink)]"
                >
                  <div className="flex items-start gap-2.5">
                    <Smartphone
                      size={18}
                      className="mt-0.5 shrink-0 text-[var(--ek-primary)]"
                      aria-hidden="true"
                    />
                    <div className="space-y-2.5">
                      <p className="text-[13px] leading-relaxed text-[var(--ek-ink-secondary)]">
                        {MOBILE_WALLET_WAITING_GUIDANCE}
                      </p>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={cancelAuthentication}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {/* Session expired / error banner */}
              {errorMessage && (
                <InlineError
                  title={
                    status === "session_expired"
                      ? "Session requires verification"
                      : errorCode === "USER_REJECTED"
                        ? "Request cancelled"
                        : "Unable to complete sign-in"
                  }
                  message={errorMessage}
                  onDismiss={clearError}
                />
              )}

              {/* Primary action */}
              {status !== "initializing" && (hasMetaMask || hasWalletConnect || Boolean(walletAddress)) && (
                <div className="space-y-3 pt-1">
                  <Button
                    size="lg"
                    className="w-full"
                    disabled={isBusy}
                    onClick={() => void handlePrimaryAction()}
                  >
                    {buttonLabel}
                    {!isBusy && <ArrowRight size={16} aria-hidden="true" />}
                  </Button>

                  {!walletAddress && hasMetaMask && hasWalletConnect && (
                    <Button
                      size="md"
                      variant="secondary"
                      className="w-full"
                      disabled={isBusy}
                      onClick={() => void connectWalletConnect()}
                    >
                      <Smartphone size={16} aria-hidden="true" />
                      Connect mobile wallet (WalletConnect)
                    </Button>
                  )}

                  {walletAddress && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="w-full"
                      disabled={isBusy}
                      onClick={() => void disconnectWallet()}
                    >
                      <Unplug size={14} aria-hidden="true" />
                      {walletSource === "walletconnect"
                        ? "Disconnect WalletConnect session"
                        : "Disconnect wallet"}
                    </Button>
                  )}

                  {walletAddress && walletSource !== "walletconnect" && (
                    <p className="text-center text-[11.5px] leading-relaxed text-[var(--ek-ink-muted)]">
                      Disconnecting clears Everkeep&apos;s app connection so you can reconnect another account. Switch or
                      revoke extension permissions directly in MetaMask.
                    </p>
                  )}

                  <p className="text-center text-[12px] leading-relaxed text-[var(--ek-ink-muted)]">
                    Signing in is free and sends no blockchain transaction.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
