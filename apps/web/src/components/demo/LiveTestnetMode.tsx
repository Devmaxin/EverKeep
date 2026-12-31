import { CheckCircle2, ExternalLink, Info, ShieldAlert, Smartphone, Unplug, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../ui/Button";
import { LoadingSpinner } from "../ui/Feedback";
import { useAuth } from "../../context/AuthContext";
import {
  BSC_TESTNET_CHAIN_ID,
  CURRENT_VAULT_FACTORY_ADDRESS,
  CUSDC_MOCK_ADDRESS,
  explorerAddressUrl,
} from "../../lib/contracts/constants";
import { readFactoryVaultForOwner, type OnChainFactorySummary } from "../../lib/contracts/readOnlyRpc";
import {
  deriveDemoWalletMessaging,
  getWalletProviderLabel,
  hasSigningCapability,
} from "../../lib/demo/walletStatusMessaging";
import { truncateAddress } from "../../lib/wallet";
import { getActiveWalletProvider } from "../../lib/walletConnect";

interface LiveTestnetModeProps {
  onNavigate: (path: string) => void;
}

export function LiveTestnetMode({ onNavigate }: LiveTestnetModeProps) {
  const {
    status,
    hasMetaMask,
    hasWalletConnect,
    walletSource,
    walletAddress,
    chainId,
    connectWallet,
    connectWalletConnect,
    disconnectWallet,
    switchNetwork,
  } = useAuth();
  const [summary, setSummary] = useState<OnChainFactorySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [rpcError, setRpcError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const targetOwner = walletAddress ?? "0x0000000000000000000000000000000000000001";
    setLoading(true);
    setRpcError(null);
    readFactoryVaultForOwner(targetOwner, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) setSummary(res);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRpcError("Read-only BNB Smart Chain Testnet RPC unavailable.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [walletAddress]);

  const activeProvider = getActiveWalletProvider();
  const wrongNetwork = walletAddress !== null && chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID;
  const providerLabel = getWalletProviderLabel(walletSource);

  const messaging = deriveDemoWalletMessaging({
    walletAddress,
    walletSource,
    chainId,
    hasActiveProvider: activeProvider !== null,
    hasRequestMethod: hasSigningCapability(activeProvider),
  });

  const bannerClasses =
    messaging.tone === "success"
      ? "border-[var(--ek-success)]/30 bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
      : messaging.tone === "warning"
        ? "border-[var(--ek-warning)]/30 bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]"
        : "border-[#BFDBFE] bg-[var(--ek-surface)] text-[var(--ek-ink-secondary)]";

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[#BFDBFE] bg-[var(--ek-surface)] px-5 py-4 text-[13.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
        <strong className="text-[var(--ek-ink)]">Live BNB Smart Chain Testnet (Chain ID 97) — Read-Only Preview:</strong>{" "}
        Inspect real deployed contract state below. No transactions or vault creations are triggered automatically.
      </div>

      {/* Wallet connection status */}
      <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-7 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
              <Wallet size={20} aria-hidden="true" />
            </span>
            <div>
              <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
                {walletAddress ? `${providerLabel} connected` : "Wallet connection"}
              </h3>
              <p className="text-[12.5px] text-[var(--ek-ink-muted)]">
                {walletAddress
                  ? `${truncateAddress(walletAddress, 8, 6)} · Chain ${chainId ?? "unknown"} · ${
                      status === "authenticated" ? "Authenticated" : "Not signed in"
                    }`
                  : hasMetaMask || hasWalletConnect
                    ? "Connect MetaMask or a WalletConnect-compatible wallet to inspect your vault slot"
                    : "No injected wallet detected — connect from MetaMask Mobile or a WalletConnect-enabled browser"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {!walletAddress && hasMetaMask && (
              <Button size="sm" onClick={() => void connectWallet()}>
                Connect MetaMask
              </Button>
            )}
            {!walletAddress && hasWalletConnect && (
              <Button
                size="sm"
                variant={hasMetaMask ? "secondary" : "primary"}
                onClick={() => void connectWalletConnect()}
              >
                <Smartphone size={14} aria-hidden="true" />
                WalletConnect
              </Button>
            )}
            {wrongNetwork && (
              <Button size="sm" variant="secondary" onClick={() => void switchNetwork()}>
                Switch to Chain 97
              </Button>
            )}
            {walletAddress && walletSource === "walletconnect" && (
              <Button size="sm" variant="ghost" onClick={() => void disconnectWallet()}>
                <Unplug size={14} aria-hidden="true" />
                Disconnect
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => onNavigate("/app/connect")}>
              {status === "authenticated" ? "Open workspace" : "Sign in to app"}
            </Button>
          </div>
        </div>
      </section>

      {/* Live M7 Factory read-only summary */}
      <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-7 space-y-4">
        <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
          Verified M7 contracts (live read-only)
        </h3>
        {loading ? (
          <LoadingSpinner label="Querying Chain 97 RPC..." />
        ) : rpcError ? (
          <p className="text-[13.5px] text-[var(--ek-warning)]">{rpcError}</p>
        ) : (
          <dl className="divide-y divide-[var(--ek-border)] text-[13.5px]">
            <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <dt className="text-[var(--ek-ink-muted)]">M7 VaultFactory (Current)</dt>
              <dd className="flex items-center gap-2 font-mono-tech text-[12.5px] text-[var(--ek-ink)]">
                <span>{truncateAddress(CURRENT_VAULT_FACTORY_ADDRESS, 10, 8)}</span>
                <a
                  href={explorerAddressUrl(CURRENT_VAULT_FACTORY_ADDRESS)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="View M7 Factory on BscScan Testnet"
                  className="text-[var(--ek-primary)]"
                >
                  <ExternalLink size={13} aria-hidden="true" />
                </a>
              </dd>
            </div>
            <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <dt className="text-[var(--ek-ink-muted)]">Confidential token (cUSDCMock)</dt>
              <dd className="font-mono-tech text-[12.5px] text-[var(--ek-ink)]">
                {truncateAddress(CUSDC_MOCK_ADDRESS, 10, 8)}
              </dd>
            </div>
            <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <dt className="text-[var(--ek-ink-muted)]">On-chain vaultCount()</dt>
              <dd className="font-mono-tech font-semibold text-[var(--ek-ink)]">
                {summary?.vaultCount ?? "Unavailable"}
              </dd>
            </div>
            <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <dt className="text-[var(--ek-ink-muted)]">Connected wallet vaultOf()</dt>
              <dd className="font-mono-tech text-[12.5px] text-[var(--ek-ink)]">
                {!walletAddress
                  ? "Connect wallet to check"
                  : summary?.vaultAddress
                    ? truncateAddress(summary.vaultAddress, 10, 8)
                    : "None deployed yet"}
              </dd>
            </div>
          </dl>
        )}
      </section>

      {/* State-accurate wallet & Zama FHE messaging */}
      <div className={`flex items-start gap-3 rounded-2xl border p-5 text-[13.5px] leading-relaxed ${bannerClasses}`}>
        {messaging.tone === "success" ? (
          <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        ) : messaging.tone === "warning" ? (
          <ShieldAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        ) : (
          <Info size={18} className="mt-0.5 shrink-0 text-[var(--ek-primary)]" aria-hidden="true" />
        )}
        <p>{messaging.message}</p>
      </div>
    </div>
  );
}
