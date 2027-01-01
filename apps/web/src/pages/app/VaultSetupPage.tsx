import { ArrowLeft, ArrowRight, CheckCircle2 } from "lucide-react";
import { useRef, useState } from "react";
import { AppLayout } from "../../components/app/AppLayout";
import { AppPageContainer } from "../../components/app/AppPageContainer";
import { Button } from "../../components/ui/Button";
import { InlineError } from "../../components/ui/Feedback";
import {
  NetworkMismatchNotice,
  TransactionReview,
  TransactionStatusBanner,
  WalletApprovalNotice,
} from "../../components/vault/TransactionUI";
import { useAuth } from "../../context/AuthContext";
import { useVault } from "../../hooks/useVault";
import {
  GRACE_DEFAULT_DAYS,
  GRACE_MAX_DAYS,
  GRACE_MIN_DAYS,
  INTERVAL_DEFAULT_DAYS,
  INTERVAL_MAX_DAYS,
  INTERVAL_MIN_DAYS,
  RESERVE_DEFAULT_PERCENT,
  RESERVE_MAX_PERCENT,
  RESERVE_MIN_PERCENT,
  encodeCreateVaultTx,
  validateGraceDays,
  validateIntervalDays,
  validateReservePercent,
} from "../../lib/contracts/abiEncoding";
import {
  BSC_TESTNET_CHAIN_ID,
  CURRENT_VAULT_FACTORY_ADDRESS,
  CUSDC_MOCK_ADDRESS,
} from "../../lib/contracts/constants";
import {
  INITIAL_TX_STATE,
  createSubmissionGuard,
  decodeVaultCreatedFromReceipt,
  estimateTxGas,
  isReceiptSuccessful,
  submitMetaMaskTransaction,
  verifyFactoryPreflight,
  waitForTransactionReceipt,
  type TxLifecycleState,
} from "../../lib/contracts/txLifecycle";
import { registerDeployedVault, trackVaultTransaction } from "../../lib/api/vaultManagementApi";
import { detectMetaMaskProvider, WalletError } from "../../lib/wallet";

interface VaultSetupPageProps {
  onNavigate: (path: string) => void;
}

export function VaultSetupPage({ onNavigate }: VaultSetupPageProps) {
  const { user, walletAddress, chainId, status, switchNetwork } = useAuth();
  const activeWallet = user?.walletAddress ?? walletAddress;
  const vaultState = useVault(activeWallet, status === "authenticated");

  const [step, setStep] = useState<1 | 2>(1);
  const [reservePercent, setReservePercent] = useState(RESERVE_DEFAULT_PERCENT);
  const [intervalDays, setIntervalDays] = useState(INTERVAL_DEFAULT_DAYS);
  const [graceDays, setGraceDays] = useState(GRACE_DEFAULT_DAYS);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [gasEstimate, setGasEstimate] = useState<bigint | null>(null);
  const [preflightOk, setPreflightOk] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [txState, setTxState] = useState<TxLifecycleState>(INITIAL_TX_STATE);
  const guardRef = useRef(createSubmissionGuard());

  const preparedReview = (() => {
    try {
      return encodeCreateVaultTx({ reservePercent, intervalDays, graceDays });
    } catch {
      return null;
    }
  })();

  const validateAndReview = async () => {
    const rErr = validateReservePercent(reservePercent);
    const iErr = validateIntervalDays(intervalDays);
    const gErr = validateGraceDays(graceDays);
    const err = rErr || iErr || gErr;
    if (err) {
      setValidationError(err);
      return;
    }

    setValidationError(null);
    setPreflightOk(false);
    setGasEstimate(null);

    const provider = detectMetaMaskProvider();
    if (!provider || !activeWallet) {
      setValidationError("Connect your wallet on BNB Testnet to run safety checks before creating your vault.");
      setReviewOpen(true);
      return;
    }

    try {
      const preflight = await verifyFactoryPreflight(provider, activeWallet);
      if (!preflight.ok) {
        setValidationError(preflight.errorMessage);
        setReviewOpen(true);
        return;
      }

      setPreflightOk(true);
      const prepared = encodeCreateVaultTx({ reservePercent, intervalDays, graceDays });
      const gas = await estimateTxGas(provider, {
        from: activeWallet,
        to: prepared.to,
        data: prepared.data,
      });
      setGasEstimate(gas);
    } catch {
      setValidationError("Unable to complete vault safety checks on BNB Testnet.");
    }

    setReviewOpen(true);
  };

  const handleCreateVault = async () => {
    if (!guardRef.current.tryAcquire()) return;

    try {
      const provider = detectMetaMaskProvider();
      if (!provider || !activeWallet) {
        setTxState({ stage: "failed", txHash: null, errorMessage: "MetaMask wallet is required." });
        return;
      }
      if (!preflightOk) {
        setTxState({
          stage: "failed",
          txHash: null,
          errorMessage: "Complete M7 Factory pre-flight verification before creating a vault.",
        });
        return;
      }
      if (chainId !== BSC_TESTNET_CHAIN_ID) {
        setTxState({
          stage: "failed",
          txHash: null,
          errorMessage: "Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) first.",
        });
        return;
      }
      if (vaultState.vault) {
        setTxState({
          stage: "failed",
          txHash: null,
          errorMessage: "This owner wallet already has a registered FamilyVault.",
        });
        return;
      }

      setTxState({ stage: "awaiting_wallet_confirmation", txHash: null, errorMessage: null });
      const prepared = encodeCreateVaultTx({ reservePercent, intervalDays, graceDays });
      const txHash = await submitMetaMaskTransaction(provider, {
        from: activeWallet,
        to: prepared.to,
        data: prepared.data,
      });

      setTxState({ stage: "submitted", txHash, errorMessage: null });
      const receiptOutcome = await waitForTransactionReceipt(provider, txHash);

      if (receiptOutcome.status === "timeout") {
        setTxState({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Receipt confirmation timed out. Check BscScan Testnet before retrying.",
        });
        return;
      }

      const { receipt } = receiptOutcome;
      if (!isReceiptSuccessful(receipt)) {
        setTxState({
          stage: "failed",
          txHash,
          errorMessage: "Vault creation transaction reverted on-chain.",
        });
        return;
      }

      const decoded = decodeVaultCreatedFromReceipt(receipt, CURRENT_VAULT_FACTORY_ADDRESS, activeWallet);
      if (!decoded) {
        setTxState({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Transaction confirmed, but VaultCreated event could not be verified. Do not assume a vault address.",
        });
        return;
      }

      try {
        await registerDeployedVault();
        const tracked = await trackVaultTransaction(txHash, "vault_created");
        if (tracked.status === "failed") {
          setTxState({
            stage: "failed",
            txHash,
            errorMessage: "Vault creation transaction failed during backend verification.",
          });
          return;
        }
        if (tracked.status === "confirmed" && tracked.confirmations >= 6) {
          setTxState({ stage: "confirmed", txHash, errorMessage: null });
          vaultState.reload();
        } else {
          setTxState({
            stage: "reconciliation_pending",
            txHash,
            errorMessage: `Vault receipt mined (${tracked.confirmations}/6 confirmations). Waiting for finality before marking confirmed.`,
          });
          vaultState.reload();
        }
      } catch {
        setTxState({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Vault deployed on-chain, but backend registration is still pending.",
        });
      }
    } catch (err) {
      if (err instanceof WalletError && err.code === "USER_REJECTED") {
        setTxState({ stage: "rejected", txHash: null, errorMessage: "Transaction rejected in MetaMask." });
      } else {
        setTxState({
          stage: "failed",
          txHash: null,
          errorMessage: err instanceof Error ? err.message : "Vault creation failed.",
        });
      }
    } finally {
      guardRef.current.release();
    }
  };

  const wrongNetwork = chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID;
  const txBusy =
    txState.stage === "awaiting_wallet_confirmation" ||
    txState.stage === "submitted" ||
    txState.stage === "confirming";

  return (
    <AppLayout title="Create vault" currentPath="/app/setup" onNavigate={onNavigate}>
      <AppPageContainer
        title={vaultState.vault ? "Your family vault" : "Create your family vault"}
        subtitle="Set up a private vault that only your wallet controls on BNB Testnet."
      >
        <div className="space-y-6">
          {wrongNetwork && <NetworkMismatchNotice chainId={chainId} onSwitch={() => void switchNetwork()} />}

          {vaultState.vault ? (
            <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-7 space-y-5">
              <div className="flex items-center gap-2.5 text-[var(--ek-success)]">
                <CheckCircle2 size={20} aria-hidden="true" />
                <h3 className="font-display text-[19px] font-semibold text-[var(--ek-ink)]">
                  Vault ready
                </h3>
              </div>
              <TransactionReview
                title="Your vault summary"
                rows={[
                  { label: "Status", value: vaultState.vault.status === "created" ? "Not active yet" : vaultState.vault.status },
                  { label: "Protected for family", value: `${(vaultState.vault.reserveBps / 100).toFixed(0)}%` },
                  { label: "Available to withdraw", value: `${100 - Math.round(vaultState.vault.reserveBps / 100)}%` },
                  { label: "Network", value: "BNB Testnet" },
                ]}
                technicalRows={[
                  { label: "Vault address", value: vaultState.vault.vaultAddress, mono: true },
                  { label: "Factory address", value: vaultState.vault.factoryAddress, mono: true },
                  { label: "Token address (cUSDCMock)", value: vaultState.vault.tokenAddress, mono: true },
                ]}
              />
              <div className="flex flex-wrap gap-2.5">
                <Button size="sm" onClick={() => onNavigate(vaultState.vault?.status === "created" ? "/app/beneficiaries" : "/app/dashboard")}>
                  {vaultState.vault.status === "created" ? "Next: Add beneficiaries" : "Return to Home"}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onNavigate("/app/settings")}>
                  Settings
                </Button>
              </div>
            </section>
          ) : (
            <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center gap-2 border-b border-[var(--ek-border)] pb-4 text-[13px] font-medium">
                {[
                  { n: 1 as const, label: "1. Protect your family" },
                  { n: 2 as const, label: "2. Set your check-in schedule" },
                ].map((s) => (
                  <span
                    key={s.n}
                    className={`rounded-full px-3.5 py-1.5 ${
                      step === s.n
                        ? "bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]"
                        : "text-[var(--ek-ink-muted)]"
                    }`}
                  >
                    {s.label}
                  </span>
                ))}
              </div>

              {validationError && <InlineError message={validationError} onDismiss={() => setValidationError(null)} />}

              {step === 1 && (
                <div className="space-y-5 max-w-[600px]">
                  <div>
                    <h3 className="font-display text-[21px] font-semibold text-[var(--ek-ink)]">
                      Protect your family
                    </h3>
                    <p className="mt-2 text-[14.5px] leading-[1.68] text-[var(--ek-ink-secondary)]">
                      Your vault sets aside a protected share of future deposits for the people you choose. You keep
                      control while you check in regularly, and you can withdraw the remaining available share anytime.
                    </p>
                  </div>

                  <label className="block rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4">
                    <span className="text-[13.5px] font-semibold text-[var(--ek-ink)]">
                      Protected for family ({RESERVE_MIN_PERCENT}%–{RESERVE_MAX_PERCENT}%)
                    </span>
                    <input
                      type="number"
                      min={RESERVE_MIN_PERCENT}
                      max={RESERVE_MAX_PERCENT}
                      value={reservePercent}
                      onChange={(e) => setReservePercent(Number(e.target.value))}
                      className="mt-2 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-surface)] px-3.5 py-2.5 font-mono-tech text-[14px] text-[var(--ek-ink)]"
                    />
                    <span className="mt-2 block text-[12.5px] text-[var(--ek-ink-muted)]">
                      Recommended default: {RESERVE_DEFAULT_PERCENT}%. For every 100 you deposit,{" "}
                      <strong>{reservePercent}</strong> is protected for your family and{" "}
                      <strong>{100 - reservePercent}</strong> stays available to withdraw.
                    </span>
                  </label>

                  <p className="text-[12.5px] text-[var(--ek-ink-muted)]">
                    Testnet mode — mock assets have no real monetary value.
                  </p>

                  <Button onClick={() => setStep(2)}>
                    Continue to schedule <ArrowRight size={16} aria-hidden="true" />
                  </Button>
                </div>
              )}

              {step === 2 && !reviewOpen && (
                <div className="space-y-5 max-w-[600px]">
                  <div>
                    <h3 className="font-display text-[21px] font-semibold text-[var(--ek-ink)]">
                      Set your check-in schedule
                    </h3>
                    <p className="mt-2 text-[14.5px] leading-[1.68] text-[var(--ek-ink-secondary)]">
                      Checking in resets your timer and confirms you are still managing your vault. If you miss your
                      regular check-in date, you still have a grace period before your vault becomes eligible for
                      release to your beneficiaries. Succession is triggered by inactivity — it does not automatically
                      verify death.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="block rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4">
                      <span className="text-[13.5px] font-semibold text-[var(--ek-ink)]">
                        Check-in interval ({INTERVAL_MIN_DAYS}–{INTERVAL_MAX_DAYS} days)
                      </span>
                      <input
                        type="number"
                        min={INTERVAL_MIN_DAYS}
                        max={INTERVAL_MAX_DAYS}
                        value={intervalDays}
                        onChange={(e) => setIntervalDays(Number(e.target.value))}
                        className="mt-2 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-surface)] px-3.5 py-2.5 font-mono-tech text-[14px] text-[var(--ek-ink)]"
                      />
                      <span className="mt-1.5 block text-[12px] text-[var(--ek-ink-muted)]">
                        Default: {INTERVAL_DEFAULT_DAYS} days.
                      </span>
                    </label>

                    <label className="block rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4">
                      <span className="text-[13.5px] font-semibold text-[var(--ek-ink)]">
                        Grace period ({GRACE_MIN_DAYS}–{GRACE_MAX_DAYS} days)
                      </span>
                      <input
                        type="number"
                        min={GRACE_MIN_DAYS}
                        max={GRACE_MAX_DAYS}
                        value={graceDays}
                        onChange={(e) => setGraceDays(Number(e.target.value))}
                        className="mt-2 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-surface)] px-3.5 py-2.5 font-mono-tech text-[14px] text-[var(--ek-ink)]"
                      />
                      <span className="mt-1.5 block text-[12px] text-[var(--ek-ink-muted)]">
                        Default: {GRACE_DEFAULT_DAYS} days of extra time.
                      </span>
                    </label>
                  </div>

                  <WalletApprovalNotice text="No transaction is sent until you review the summary and approve it in your wallet." />

                  <div className="flex flex-wrap gap-2.5 pt-1">
                    <Button variant="secondary" onClick={() => setStep(1)}>
                      <ArrowLeft size={15} aria-hidden="true" /> Back
                    </Button>
                    <Button onClick={() => void validateAndReview()}>
                      Review &amp; create <ArrowRight size={16} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              )}

              {step === 2 && reviewOpen && (
                <div className="space-y-5">
                  <TransactionReview
                    title="Review your new family vault"
                    rows={[
                      { label: "Action", value: "Create your family vault" },
                      { label: "Network", value: "BNB Testnet" },
                      { label: "Protected for family", value: `${reservePercent}% (${100 - reservePercent}% available)` },
                      { label: "Check-in schedule", value: `Every ${intervalDays} days · ${graceDays}-day grace period` },
                      { label: "Safety check", value: preflightOk ? "Passed" : "Check required" },
                      { label: "Estimated network fee", value: gasEstimate !== null ? `${gasEstimate.toLocaleString()} gas units` : "Unavailable" },
                    ]}
                    technicalRows={[
                      { label: "Owner wallet", value: activeWallet || "Not connected", mono: true },
                      { label: "Vault creator contract", value: CURRENT_VAULT_FACTORY_ADDRESS, mono: true },
                      { label: "Function", value: preparedReview?.functionName ?? "Unavailable", mono: true },
                      { label: "Selector", value: preparedReview?.selector ?? "Unavailable", mono: true },
                      { label: "Token (cUSDCMock)", value: CUSDC_MOCK_ADDRESS, mono: true },
                      { label: "Calldata", value: preparedReview?.data ?? "Unavailable", mono: true },
                      { label: "Value", value: "0 wei", mono: true },
                    ]}
                  />

                  <WalletApprovalNotice text="Clicking Create family vault will ask your wallet to approve one transaction. No funds are moved yet." />

                  <TransactionStatusBanner tx={txState} />

                  <div className="flex flex-wrap gap-2.5">
                    <Button variant="secondary" onClick={() => setReviewOpen(false)} disabled={txBusy}>
                      <ArrowLeft size={15} aria-hidden="true" /> Edit schedule
                    </Button>
                    <Button
                      onClick={() => void handleCreateVault()}
                      disabled={!preflightOk || wrongNetwork || txBusy}
                    >
                      Create family vault
                    </Button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </AppPageContainer>
    </AppLayout>
  );
}
