import { Check, Copy, ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";
import { AppLayout } from "../../components/app/AppLayout";
import { AppPageContainer } from "../../components/app/AppPageContainer";
import { BeneficiaryOverviewCard } from "../../components/dashboard/BeneficiaryOverviewCard";
import { CheckInStatusCard } from "../../components/dashboard/CheckInStatusCard";
import { ConfidentialBalancePanel } from "../../components/dashboard/ConfidentialBalancePanel";
import { NoVaultOnboarding } from "../../components/dashboard/NoVaultOnboarding";
import { QuickActionsBar } from "../../components/dashboard/QuickActionsBar";
import { RecentActivityCard } from "../../components/dashboard/RecentActivityCard";
import { Button } from "../../components/ui/Button";
import { InlineError, LoadingSpinner } from "../../components/ui/Feedback";
import { useAuth } from "../../context/AuthContext";
import { useConfidentialBalance } from "../../hooks/useConfidentialBalance";
import { useDashboard } from "../../hooks/useDashboard";
import { explorerAddressUrl } from "../../lib/contracts/constants";
import { getTimeGreeting } from "../../lib/dashboard/status";
import { truncateAddress } from "../../lib/wallet";

interface DashboardPageProps {
  onNavigate: (path: string) => void;
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { user, walletAddress, status } = useAuth();
  const activeWallet = user?.walletAddress ?? walletAddress;
  const isAuthenticated = status === "authenticated" && Boolean(activeWallet);

  const dashboard = useDashboard(activeWallet, isAuthenticated);
  const balance = useConfidentialBalance(dashboard.vault?.vaultAddress ?? null, activeWallet);
  const [copiedVault, setCopiedVault] = useState(false);

  const greeting = getTimeGreeting();
  const hasVault = Boolean(dashboard.vault);

  const handleCopyVault = async () => {
    if (!dashboard.vault?.vaultAddress) return;
    try {
      await navigator.clipboard.writeText(dashboard.vault.vaultAddress);
      setCopiedVault(true);
      setTimeout(() => setCopiedVault(false), 1600);
    } catch {
      setCopiedVault(false);
    }
  };

  return (
    <AppLayout title="Overview" currentPath="/app/dashboard" onNavigate={onNavigate}>
      <AppPageContainer
        title={`${greeting}`}
        subtitle={
          hasVault
            ? "Here is the current status of your dedicated FamilyVault on BNB Smart Chain Testnet."
            : "Your private workspace for confidential family financial protection on BNB Smart Chain Testnet."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={dashboard.reload}
              disabled={dashboard.loading}
            >
              <RefreshCw size={14} className={dashboard.loading ? "animate-spin" : ""} aria-hidden="true" />
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={() => onNavigate(hasVault ? "/app/setup" : "/app/setup")}
            >
              {hasVault ? "View vault" : "Create your vault"}
            </Button>
          </div>
        }
      >
        <div className="space-y-6">
          {/* Quick status / actions strip */}
          <QuickActionsBar hasVault={hasVault} onNavigate={onNavigate} />

          {/* Initial loading */}
          {dashboard.loading && (
            <div className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-10">
              <LoadingSpinner label="Loading vault status from Everkeep backend and Chain 97..." />
            </div>
          )}

          {/* Session expired */}
          {!dashboard.loading && dashboard.sessionExpired && (
            <InlineError
              title="Session expired"
              message={dashboard.errorMessage || "Your session has expired. Please sign in again."}
              onRetry={() => onNavigate("/app/connect?redirect=%2Fapp%2Fdashboard")}
            />
          )}

          {/* Backend unavailable */}
          {!dashboard.loading && !dashboard.sessionExpired && dashboard.backendUnavailable && (
            <InlineError
              title="Everkeep backend unavailable"
              message={
                dashboard.errorMessage ||
                "We could not load your vault metadata right now. No balances or records are being fabricated."
              }
              onRetry={dashboard.reload}
            />
          )}

          {/* RPC unavailable disclosure */}
          {!dashboard.loading && dashboard.rpcUnavailable && (
            <div className="rounded-2xl border border-[var(--ek-warning)]/30 bg-[var(--ek-warning-soft)] px-4 py-3 text-[13px] text-[var(--ek-warning)]">
              Read-only BNB Smart Chain Testnet RPC is temporarily unavailable. On-chain factory verification could
              not be completed.
            </div>
          )}

          {/* First-time user / No vault state */}
          {!dashboard.loading && !dashboard.sessionExpired && !dashboard.backendUnavailable && !hasVault && (
            <NoVaultOnboarding
              onNavigate={onNavigate}
              onChainVaultCount={dashboard.onChainSummary?.vaultCount ?? null}
              rpcUnavailable={dashboard.rpcUnavailable}
            />
          )}

          {/* Existing vault experience */}
          {!dashboard.loading && !dashboard.sessionExpired && dashboard.vault && (
            <>
              {/* Vault summary bar */}
              <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-7">
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="font-display text-[19px] font-semibold text-[var(--ek-ink)]">
                        FamilyVault
                      </h3>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${
                          dashboard.vault.status === "active"
                            ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                            : dashboard.vault.status === "executed"
                              ? "bg-[var(--ek-error-soft)] text-[var(--ek-error)]"
                              : "bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]"
                        }`}
                      >
                        {dashboard.vault.status}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-[var(--ek-ink-secondary)]">
                      <span className="font-mono-tech text-[13px] text-[var(--ek-ink)]">
                        {truncateAddress(dashboard.vault.vaultAddress, 10, 8)}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyVault}
                        aria-label="Copy vault address"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--ek-border)] text-[var(--ek-ink-secondary)] hover:text-[var(--ek-primary)]"
                      >
                        {copiedVault ? <Check size={13} className="text-[var(--ek-success)]" /> : <Copy size={13} />}
                      </button>
                      <a
                        href={explorerAddressUrl(dashboard.vault.vaultAddress)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="View vault on BscScan Testnet"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--ek-border)] text-[var(--ek-ink-secondary)] hover:text-[var(--ek-primary)]"
                      >
                        <ExternalLink size={13} aria-hidden="true" />
                      </a>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 text-[13px] sm:grid-cols-3 md:text-right">
                    <div>
                      <p className="text-[var(--ek-ink-muted)]">Reserve ratio</p>
                      <p className="mt-0.5 font-mono-tech font-semibold text-[var(--ek-ink)]">
                        {(dashboard.vault.reserveBps / 100).toFixed(0)}%
                      </p>
                    </div>
                    <div>
                      <p className="text-[var(--ek-ink-muted)]">Created block</p>
                      <p className="mt-0.5 font-mono-tech font-semibold text-[var(--ek-ink)]">
                        {dashboard.vault.createdBlock.toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-[var(--ek-ink-muted)]">Last synced</p>
                      <p className="mt-0.5 font-mono-tech font-semibold text-[var(--ek-ink)]">
                        {dashboard.vault.lastSyncedBlock.toLocaleString()}
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              {/* Main 2-column grid */}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <ConfidentialBalancePanel balance={balance} reserveBps={dashboard.vault.reserveBps} />
                <CheckInStatusCard
                  summary={dashboard.checkInSummary}
                  intervalSeconds={dashboard.vault.intervalSeconds}
                  graceSeconds={dashboard.vault.graceSeconds}
                  depositsPaused={dashboard.vault.depositsPaused}
                  withdrawalsPaused={dashboard.vault.withdrawalsPaused}
                  successionPaused={dashboard.vault.successionPaused}
                />
              </div>

              {/* Secondary 2-column grid */}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <BeneficiaryOverviewCard
                  beneficiaries={dashboard.beneficiaries}
                  onNavigate={onNavigate}
                />
                <RecentActivityCard items={dashboard.activity} onNavigate={onNavigate} />
              </div>
            </>
          )}
        </div>
      </AppPageContainer>
    </AppLayout>
  );
}
