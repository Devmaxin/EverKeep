import { CalendarClock, ChevronDown, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { AppLayout } from "../../components/app/AppLayout";
import { AppPageContainer } from "../../components/app/AppPageContainer";
import { CheckInStatusCard } from "../../components/dashboard/CheckInStatusCard";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/Feedback";
import {
  NetworkMismatchNotice,
  TransactionReview,
  TransactionStatusBanner,
  WalletApprovalNotice,
} from "../../components/vault/TransactionUI";
import { SuccessionPanel } from "../../components/vault/SuccessionPanel";
import { useAuth } from "../../context/AuthContext";
import { useVault } from "../../hooks/useVault";
import {
  encodeCheckIn,
  parseCheckedInReceipt,
  WRITE_SELECTORS,
} from "../../lib/contracts/abiEncoding";
import { BSC_TESTNET_CHAIN_ID } from "../../lib/contracts/constants";
import {
  createSubmissionGuard,
  INITIAL_TX_STATE,
  submitMetaMaskTransaction,
  waitForTransactionReceipt,
  type TxLifecycleState,
} from "../../lib/contracts/txLifecycle";
import { trackVaultTransaction } from "../../lib/api/vaultManagementApi";
import { deriveCheckInSummary } from "../../lib/dashboard/status";
import { detectMetaMaskProvider, normalizeAddress, WalletError } from "../../lib/wallet";

interface CheckInPageProps {
  onNavigate: (path: string) => void;
}

export function CheckInPage({ onNavigate }: CheckInPageProps) {
  const { user, walletAddress, chainId, status, switchNetwork } = useAuth();
  const activeWallet = user?.walletAddress ?? walletAddress;
  const normalizedOwner = normalizeAddress(activeWallet);
  const vaultState = useVault(activeWallet, status === "authenticated");
  const vault = vaultState.vault;
  const summary = deriveCheckInSummary(vault);

  const [txState, setTxState] = useState<TxLifecycleState>(INITIAL_TX_STATE);
  const [showReview, setShowReview] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const advancedId = useId();
  const generationRef = useRef(0);
  const guardRef = useRef(createSubmissionGuard());
  const wrongNetwork = chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID;

  // Prevent stale wallet/chain/vault transitions from mutating UI state or leaving a stale review open.
  useEffect(() => {
    generationRef.current += 1;
    setShowReview(false);
    setTxState(INITIAL_TX_STATE);
  }, [activeWallet, chainId, vault?.vaultAddress]);

  const handleOpenReview = () => {
    if (!vault || vault.status !== "active" || wrongNetwork || !normalizedOwner) return;
    setTxState(INITIAL_TX_STATE);
    setShowReview(true);
  };

  const handleDirectCheckIn = async () => {
    if (!showReview) return;
    if (!guardRef.current.tryAcquire()) return;
    const gen = generationRef.current;

    try {
      const provider = detectMetaMaskProvider();
      if (!provider || !normalizedOwner || !vault) {
        setTxState({ stage: "failed", txHash: null, errorMessage: "Active vault and MetaMask wallet required." });
        return;
      }
      if (chainId !== BSC_TESTNET_CHAIN_ID) {
        setTxState({ stage: "failed", txHash: null, errorMessage: "Switch to BNB Smart Chain Testnet (Chain ID 97)." });
        return;
      }
      if (vault.status !== "active") {
        setTxState({ stage: "failed", txHash: null, errorMessage: "Vault must be Active before checking in." });
        return;
      }

      setTxState({ stage: "awaiting_wallet_confirmation", txHash: null, errorMessage: null });
      const txHash = await submitMetaMaskTransaction(provider, {
        from: normalizedOwner,
        to: vault.vaultAddress,
        data: encodeCheckIn(),
      });
      if (generationRef.current !== gen) return;

      setTxState({ stage: "submitted", txHash, errorMessage: null });

      const waitResult = await waitForTransactionReceipt(provider, txHash, {
        maxAttempts: 20,
        intervalMs: 2_500,
      });
      if (generationRef.current !== gen) return;

      if (waitResult.status === "timeout") {
        setTxState({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Check-in transaction is still pending confirmation. Check BscScan before retrying.",
        });
        return;
      }

      const confirmed = parseCheckedInReceipt(
        { ...waitResult.receipt, from: normalizedOwner },
        vault.vaultAddress,
        normalizedOwner,
      );
      if (!confirmed) {
        setTxState({
          stage: "failed",
          txHash,
          errorMessage: "Transaction did not emit a valid CheckedIn event from your FamilyVault.",
        });
        return;
      }

      try {
        await trackVaultTransaction(txHash, "check_in");
      } catch {
        // Non-fatal: on-chain receipt is already confirmed.
      }
      if (generationRef.current !== gen) return;

      setTxState({ stage: "confirmed", txHash, errorMessage: null });
      setShowReview(false);
      vaultState.reload();
    } catch (err) {
      if (generationRef.current !== gen) return;
      if (err instanceof WalletError && err.code === "USER_REJECTED") {
        setTxState({ stage: "rejected", txHash: null, errorMessage: "Check-in transaction rejected in MetaMask." });
      } else {
        setTxState({
          stage: "failed",
          txHash: null,
          errorMessage: err instanceof Error ? err.message : "Check-in failed.",
        });
      }
    } finally {
      guardRef.current.release();
    }
  };

  return (
    <AppLayout title="Check-in" currentPath="/app/check-in" onNavigate={onNavigate}>
      <AppPageContainer
        title="Owner check-in"
        subtitle="Reset your FamilyVault inactivity deadline directly on-chain. Late check-ins remain accepted while your vault is Active."
        actions={
          <Button variant="secondary" size="sm" onClick={vaultState.reload} disabled={vaultState.loading}>
            <RefreshCw size={14} className={vaultState.loading ? "animate-spin mr-1.5" : "mr-1.5"} aria-hidden="true" />
            Refresh
          </Button>
        }
      >
        <div className="space-y-6 max-w-[760px]">
          {wrongNetwork && <NetworkMismatchNotice chainId={chainId} onSwitch={() => void switchNetwork()} />}
          {!vaultState.loading && vaultState.rpcUnavailable && (
            <div className="rounded-2xl border border-[var(--ek-warning)]/30 bg-[var(--ek-warning-soft)] px-4 py-3 text-[13px] text-[var(--ek-warning)]">
              Live BNB Smart Chain Testnet RPC is temporarily unavailable. Check-in timestamps could not be refreshed
              from chain.
            </div>
          )}

          {!vaultState.loading && !vault ? (
            <EmptyState
              icon={<CalendarClock size={22} aria-hidden="true" />}
              title="No active FamilyVault found"
              description="Check-ins become available once your dedicated FamilyVault is deployed and activated."
              action={
                <Button size="sm" onClick={() => onNavigate("/app/setup")}>
                  Go to vault setup
                </Button>
              }
            />
          ) : (
            <>
              <CheckInStatusCard
                summary={summary}
                intervalSeconds={vault?.intervalSeconds ?? null}
                graceSeconds={vault?.graceSeconds ?? null}
                depositsPaused={vault?.depositsPaused}
                withdrawalsPaused={vault?.withdrawalsPaused}
                successionPaused={vault?.successionPaused}
              />

              <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-7 space-y-5">
                <div>
                  <h3 className="font-display text-[18px] font-semibold text-[var(--ek-ink)]">
                    Check in now
                  </h3>
                  <p className="mt-1 text-[14px] leading-relaxed text-[var(--ek-ink-secondary)]">
                    Resets your timer directly from your connected wallet. Passing your regular check-in date starts
                    your grace period; only after both periods end does the vault become eligible for release to your
                    beneficiaries.
                  </p>
                </div>

                <WalletApprovalNotice text="MetaMask will prompt you to approve checkIn() on BNB Smart Chain Testnet. No funds move and no settings change." />
                <TransactionStatusBanner tx={txState} />

                <div className="flex flex-wrap gap-2.5">
                  <Button
                    onClick={handleOpenReview}
                    disabled={
                      wrongNetwork ||
                      vault?.status !== "active" ||
                      !normalizedOwner ||
                      txState.stage === "awaiting_wallet_confirmation" ||
                      txState.stage === "submitted"
                    }
                  >
                    Check in
                  </Button>
                </div>

                {showReview && vault && normalizedOwner && (
                  <div className="space-y-4 rounded-2xl border border-[var(--ek-primary)]/30 bg-[var(--ek-bg)] p-5">
                    <TransactionReview
                      title="Review direct check-in transaction"
                      rows={[
                        { label: "Action", value: "Reset check-in timer" },
                        { label: "Network", value: "BNB Smart Chain Testnet (Chain ID 97)" },
                        { label: "Funds moved", value: "None (0 tBNB)" },
                      ]}
                      technicalRows={[
                        { label: "Contract", value: "FamilyVault" },
                        { label: "Vault address", value: vault.vaultAddress, mono: true },
                        { label: "Function", value: "checkIn()", mono: true },
                        { label: "Selector", value: WRITE_SELECTORS.checkIn, mono: true },
                        { label: "Owner wallet", value: normalizedOwner, mono: true },
                        { label: "Transaction value", value: "0 tBNB" },
                      ]}
                    />
                    <div className="flex flex-wrap gap-2.5">
                      <Button
                        onClick={() => void handleDirectCheckIn()}
                        disabled={
                          wrongNetwork ||
                          vault.status !== "active" ||
                          txState.stage === "awaiting_wallet_confirmation" ||
                          txState.stage === "submitted"
                        }
                      >
                        Approve check-in in MetaMask
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={
                          txState.stage === "awaiting_wallet_confirmation" ||
                          txState.stage === "submitted"
                        }
                        onClick={() => setShowReview(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </section>

              {vault && (
                <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-5 sm:p-6">
                  <button
                    type="button"
                    aria-expanded={advancedOpen}
                    aria-controls={advancedId}
                    onClick={() => setAdvancedOpen((prev) => !prev)}
                    className="flex w-full items-center justify-between gap-3 rounded-lg py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ek-primary)]"
                  >
                    <div>
                      <h3 className="font-display text-[16px] font-semibold text-[var(--ek-ink)]">
                        Advanced: Emergency release
                      </h3>
                      <p className="mt-0.5 text-[12.5px] text-[var(--ek-ink-muted)]">
                        Separate from routine check-ins. Used only after both the check-in window and grace period expire.
                      </p>
                    </div>
                    <ChevronDown
                      size={18}
                      aria-hidden="true"
                      className={`shrink-0 text-[var(--ek-ink-secondary)] transition-transform ${advancedOpen ? "rotate-180" : ""}`}
                    />
                  </button>
                  {advancedOpen && (
                    <div id={advancedId} className="mt-5 border-t border-[var(--ek-border)] pt-5">
                      <SuccessionPanel
                        vaultAddress={vault.vaultAddress}
                        connectedWallet={walletAddress ?? user?.walletAddress ?? null}
                        chainId={chainId}
                        onExecuted={vaultState.reload}
                      />
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </AppPageContainer>
    </AppLayout>
  );
}
