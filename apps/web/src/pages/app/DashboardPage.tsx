import { ArrowRight, Check, Copy, ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";
import { AppLayout } from "../../components/app/AppLayout";
import { AppPageContainer } from "../../components/app/AppPageContainer";
import { BeneficiaryOverviewCard } from "../../components/dashboard/BeneficiaryOverviewCard";
import { CheckInStatusCard } from "../../components/dashboard/CheckInStatusCard";
import { ConfidentialBalancePanel } from "../../components/dashboard/ConfidentialBalancePanel";
import { NoVaultOnboarding } from "../../components/dashboard/NoVaultOnboarding";
import { RecentActivityCard } from "../../components/dashboard/RecentActivityCard";
import { Button } from "../../components/ui/Button";
import { InlineError, LoadingSpinner } from "../../components/ui/Feedback";
import { useAuth } from "../../context/AuthContext";
import { useConfidentialBalance } from "../../hooks/useConfidentialBalance";
import { useDashboard } from "../../hooks/useDashboard";
import { explorerAddressUrl } from "../../lib/contracts/constants";
import { deriveDashboardNextStep, type NextStepTone } from "../../lib/dashboard/nextStep";
import { getTimeGreeting } from "../../lib/dashboard/status";
import { truncateAddress } from "../../lib/wallet";

interface DashboardPageProps {
  onNavigate: (path: string) => void;
}

const NEXT_STEP_STYLES: Record<NextStepTone, string> = {
  info: "border-[var(--ek-primary)]/25 bg-[var(--ek-primary-soft)] text-[var(--ek-ink)]",
  success: "border-[var(--ek-success)]/25 bg-[var(--ek-success-soft)] text-[var(--ek-ink)]",
  warning: "border-[var(--ek-warning)]/35 bg-[var(--ek-warning-soft)] text-[var(--ek-ink)]",
  urgent: "border-[var(--ek-error)]/35 bg-[var(--ek-error-soft)] text-[var(--ek-ink)]",
  neutral: "border-[var(--ek-border)] bg-[var(--ek-surface)] text-[var(--ek-ink)]",
};

const NEXT_STEP_EYEBROW: Record<NextStepTone, string> = {
  info: "text-[var(--ek-primary)]",
  success: "text-[var(--ek-success)]",
  warning: "text-[var(--ek-warning)]",
  urgent: "text-[var(--ek-error)]",
  neutral: "text-[var(--ek-ink-muted)]",
};

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { user, walletAddress, status } = useAuth();
  const activeWallet = user?.walletAddress ?? walletAddress;
  const isAuthenticated = status === "authenticated" && Boolean(activeWallet);

  const dashboard = useDashboard(activeWallet, isAuthenticated);
  const balance = useConfidentialBalance(dashboard.vault?.vaultAddress ?? null, activeWallet);
  const [copiedVault, setCopiedVault] = useState(false);

  const greeting = getTimeGreeting();
  const hasVault = Boolean(dashboard.vault);
  const nextStep = deriveDashboardNextStep({
    vault: dashboard.vault,
    readiness: dashboard.readiness,
    checkInSummary: dashboard.checkInSummary,
  });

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
    <AppLayout title="Home" currentPath="/app/dashboard" onNavigate={onNavigate}>
      <AppPageContainer
        title={`${greeting}`}
        subtitle={
          hasVault
            ? "Here is the current status of your family vault on BNB Testnet."
            : "Your private workspace for family financial protection on BNB Testnet."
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
              onClick={() => onNavigate(hasVault ? nextStep.ctaPath : "/app/setup")}
            >
              {hasVault ? nextStep.ctaLabel : "Create your vault"}
            </Button>
          </div>
        }
      >
        <div className="space-y-6">
          {/* Initial loading */}
          {dashboard.loading && (
            <div className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-10">
              <LoadingSpinner label="Loading your family vault..." />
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
              title="Unable to load vault details"
              message={
                dashboard.errorMessage ||
                "We could not load your vault right now. No balances or records are being fabricated."
              }
              onRetry={dashboard.reload}
            />
          )}

          {/* RPC unavailable disclosure */}
          {!dashboard.loading && dashboard.rpcUnavailable && (
            <div className="rounded-2xl border border-[var(--ek-warning)]/30 bg-[var(--ek-warning-soft)] px-4 py-3 text-[13px] text-[var(--ek-warning)]">
              Live BNB Testnet checks are temporarily unavailable. Some on-chain details could not be refreshed.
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
              {/* A. Next-step guidance banner */}
              <section
                aria-label="Next step guidance"
                className={`flex flex-col gap-4 rounded-3xl border p-5 sm:flex-row sm:items-center sm:justify-between sm:px-6 ${NEXT_STEP_STYLES[nextStep.tone]}`}
              >
                <div className="space-y-1">
                  <p className={`text-[11.5px] font-semibold uppercase tracking-[0.06em] ${NEXT_STEP_EYEBROW[nextStep.tone]}`}>
                    {nextStep.eyebrow}
                  </p>
                  <p className="text-[14.5px] leading-relaxed text-[var(--ek-ink)]">
                    {nextStep.message}
                  </p>
                </div>
                <Button
                  size="sm"
                  className="shrink-0"
                  onClick={() => onNavigate(nextStep.ctaPath)}
                >
                  {nextStep.ctaLabel}
                  <ArrowRight size={15} aria-hidden="true" />
                </Button>
              </section>

              {/* Vault status strip (clean, no block numbers) */}
              <section className="flex flex-col gap-3 rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-surface)] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="font-display text-[16px] font-semibold text-[var(--ek-ink)]">
                    Family vault
                  </h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold capitalize ${
                      dashboard.vault.status === "active"
                        ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                        : dashboard.vault.status === "executed"
                          ? "bg-[var(--ek-error-soft)] text-[var(--ek-error)]"
                          : "bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]"
                    }`}
                  >
                    {dashboard.vault.status === "created" ? "Not active yet" : dashboard.vault.status}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--ek-ink-secondary)]">
                  <span className="font-mono-tech text-[12.5px] text-[var(--ek-ink)]">
                    {truncateAddress(dashboard.vault.vaultAddress, 8, 6)}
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
              </section>

              {/* B & C. Primary 2-column grid: Balance + Check-in */}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <ConfidentialBalancePanel
                  balance={balance}
                  reserveBps={dashboard.vault.reserveBps}
                  onNavigate={onNavigate}
                  fundingEnabled={dashboard.vault.status === "active"}
                />
                <CheckInStatusCard
                  summary={dashboard.checkInSummary}
                  intervalSeconds={dashboard.vault.intervalSeconds}
                  graceSeconds={dashboard.vault.graceSeconds}
                  depositsPaused={dashboard.vault.depositsPaused}
                  withdrawalsPaused={dashboard.vault.withdrawalsPaused}
                  successionPaused={dashboard.vault.successionPaused}
                  onNavigate={onNavigate}
                />
              </div>

              {/* D & E. Secondary 2-column grid: Beneficiaries + Recent activity */}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <BeneficiaryOverviewCard
                  beneficiaries={dashboard.beneficiaries}
                  onNavigate={onNavigate}
                  loadError={dashboard.beneficiariesError}
                  onRetry={dashboard.reload}
                />
                <RecentActivityCard
                  items={dashboard.activity}
                  onNavigate={onNavigate}
                  loadError={dashboard.activityError}
                  onRetry={dashboard.reload}
                />
              </div>
            </>
          )}
        </div>
      </AppPageContainer>
    </AppLayout>
  );
}
