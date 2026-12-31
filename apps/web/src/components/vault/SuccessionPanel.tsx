import { CheckCircle2, RefreshCw, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../ui/Button";
import { InlineError } from "../ui/Feedback";
import {
  TransactionReview,
  TransactionStatusBanner,
  WalletApprovalNotice,
} from "./TransactionUI";
import {
  encodeExecuteSuccessionCalldata,
  parseSuccessionExecutedReceipt,
  WRITE_SELECTORS,
} from "../../lib/contracts/abiEncoding";
import { BSC_TESTNET_CHAIN_ID } from "../../lib/contracts/constants";
import {
  deriveSuccessionEligibility,
  readSuccessionOnchainState,
  type SuccessionEligibility,
  type SuccessionOnchainState,
} from "../../lib/contracts/succession";
import {
  createSubmissionGuard,
  INITIAL_TX_STATE,
  submitMetaMaskTransaction,
  waitForTransactionReceipt,
  type TxLifecycleState,
} from "../../lib/contracts/txLifecycle";
import { formatRemainingTime, formatTimestamp } from "../../lib/dashboard/status";
import {
  detectMetaMaskProvider,
  normalizeAddress,
  WalletError,
} from "../../lib/wallet";

function statusLabel(status: number): string {
  if (status === 0) return "Created";
  if (status === 1) return "Active";
  if (status === 2) return "Executed";
  return `Unknown (${status})`;
}

function eligibilityLabel(eligibility: SuccessionEligibility): string {
  switch (eligibility) {
    case "executed":
      return "Executed";
    case "eligible":
      return "Eligible for execution";
    case "paused":
      return "Execution unavailable (paused)";
    case "no_beneficiaries":
      return "No confirmed beneficiaries";
    case "created":
      return "Vault not active";
    default:
      return "Not eligible yet";
  }
}

interface SuccessionPanelProps {
  vaultAddress: string;
  connectedWallet: string | null;
  chainId: number | null;
  onExecuted?: () => void;
}

export function SuccessionPanel({
  vaultAddress,
  connectedWallet,
  chainId,
  onExecuted,
}: SuccessionPanelProps) {
  const executor = normalizeAddress(connectedWallet);
  const wrongNetwork = chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID;

  const [state, setState] = useState<SuccessionOnchainState | null>(null);
  const [loading, setLoading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [txState, setTxState] = useState<TxLifecycleState>(INITIAL_TX_STATE);

  const generationRef = useRef(0);
  const guardRef = useRef(createSubmissionGuard());

  // Invalidate review and transient tx state immediately on wallet, chain, or vault change.
  useEffect(() => {
    generationRef.current += 1;
    setShowReview(false);
    setTxState(INITIAL_TX_STATE);
    setReadError(null);
  }, [connectedWallet, chainId, vaultAddress]);

  const refreshState = useCallback(async () => {
    const provider = detectMetaMaskProvider();
    if (!provider || !vaultAddress || wrongNetwork) {
      setState(null);
      return;
    }

    const gen = generationRef.current;
    setLoading(true);
    setReadError(null);
    try {
      const next = await readSuccessionOnchainState(provider, vaultAddress);
      if (generationRef.current !== gen) return;
      setState(next);
    } catch {
      if (generationRef.current !== gen) return;
      setReadError("Unable to read live succession state from Chain 97 right now.");
    } finally {
      if (generationRef.current === gen) {
        setLoading(false);
      }
    }
  }, [vaultAddress, wrongNetwork]);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  const nowSec = Math.floor(Date.now() / 1000);
  const eligibility: SuccessionEligibility | null = state
    ? deriveSuccessionEligibility(state, nowSec)
    : null;
  const remainingSeconds = state && state.deadline > 0 ? Math.max(0, state.deadline - nowSec) : null;
  const canExecute = eligibility === "eligible" && Boolean(executor) && !wrongNetwork;
  const txBusy =
    txState.stage === "awaiting_wallet_confirmation" ||
    txState.stage === "submitted" ||
    txState.stage === "confirming";

  const handleConfirmExecute = async () => {
    if (!showReview || !state || !executor || !canExecute) return;
    if (!guardRef.current.tryAcquire()) return;
    const gen = generationRef.current;

    try {
      const provider = detectMetaMaskProvider();
      if (!provider) {
        setTxState({ stage: "failed", txHash: null, errorMessage: "MetaMask wallet provider not detected." });
        return;
      }
      if (chainId !== BSC_TESTNET_CHAIN_ID) {
        setTxState({
          stage: "failed",
          txHash: null,
          errorMessage: "Switch to BNB Smart Chain Testnet (Chain ID 97) before executing succession.",
        });
        return;
      }

      setTxState({ stage: "awaiting_wallet_confirmation", txHash: null, errorMessage: null });
      const txHash = await submitMetaMaskTransaction(provider, {
        from: executor,
        to: vaultAddress,
        data: encodeExecuteSuccessionCalldata(),
        value: "0x0",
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
          errorMessage: "Succession transaction is still pending confirmation. Check BscScan before retrying.",
        });
        return;
      }

      const confirmed = parseSuccessionExecutedReceipt(
        { ...waitResult.receipt, from: executor },
        vaultAddress,
        executor,
      );
      if (!confirmed) {
        setTxState({
          stage: "failed",
          txHash,
          errorMessage: "Transaction receipt did not emit a valid SuccessionExecuted event from this FamilyVault.",
        });
        return;
      }

      setTxState({ stage: "confirmed", txHash, errorMessage: null });
      setShowReview(false);
      await refreshState();
      onExecuted?.();
    } catch (err) {
      if (generationRef.current !== gen) return;
      if (err instanceof WalletError && err.code === "USER_REJECTED") {
        setTxState({
          stage: "rejected",
          txHash: null,
          errorMessage: "Succession transaction rejected in MetaMask.",
        });
      } else {
        setTxState({
          stage: "failed",
          txHash: null,
          errorMessage: err instanceof Error ? err.message : "Succession execution failed.",
        });
      }
    } finally {
      guardRef.current.release();
    }
  };

  return (
    <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-7 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-[18px] font-semibold text-[var(--ek-ink)]">
            Permissionless succession execution
          </h3>
          <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
            Triggered strictly by inactivity once the check-in deadline and grace period expire. Any connected wallet
            may execute <code className="font-mono-tech text-[12.5px]">executeSuccession()</code> on Chain 97.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void refreshState()} disabled={loading || wrongNetwork}>
          <RefreshCw size={14} className={loading ? "animate-spin mr-1.5" : "mr-1.5"} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {readError && <InlineError message={readError} />}

      {state && (
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-[13px]">
          <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5">
            <dt className="text-[var(--ek-ink-muted)]">Vault status</dt>
            <dd className="mt-1 font-semibold text-[var(--ek-ink)]">{statusLabel(state.status)}</dd>
          </div>
          <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5">
            <dt className="text-[var(--ek-ink-muted)]">Current deadline</dt>
            <dd className="mt-1 font-medium text-[var(--ek-ink)]">{formatTimestamp(state.deadline)}</dd>
          </div>
          <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5">
            <dt className="text-[var(--ek-ink-muted)]">Time remaining</dt>
            <dd className="mt-1 font-mono-tech font-semibold text-[var(--ek-ink)]">
              {eligibility === "executed" ? "Completed" : formatRemainingTime(remainingSeconds)}
            </dd>
          </div>
          <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5">
            <dt className="text-[var(--ek-ink-muted)]">Succession pause</dt>
            <dd className="mt-1 font-medium text-[var(--ek-ink)]">
              {state.successionPaused ? "Paused" : "Active (unpaused)"}
            </dd>
          </div>
          <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5">
            <dt className="text-[var(--ek-ink-muted)]">Confirmed beneficiaries</dt>
            <dd className="mt-1 font-mono-tech font-semibold text-[var(--ek-ink)]">{state.beneficiaryCount}</dd>
          </div>
          <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5">
            <dt className="text-[var(--ek-ink-muted)]">Eligibility</dt>
            <dd className="mt-1 font-semibold text-[var(--ek-ink)]">
              {eligibility ? eligibilityLabel(eligibility) : "Unavailable"}
            </dd>
          </div>
        </dl>
      )}

      {eligibility === "executed" && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--ek-success)]/30 bg-[var(--ek-success-soft)] p-4 text-[13.5px] leading-relaxed text-[var(--ek-success)]">
          <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p>
            Succession has executed on-chain. Confidential distributions to the confirmed beneficiary wallets were
            initiated. Payout amounts remain encrypted and are not displayed here.
          </p>
        </div>
      )}

      {eligibility === "paused" && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--ek-warning)]/35 bg-[var(--ek-warning-soft)] p-4 text-[13.5px] leading-relaxed text-[var(--ek-warning)]">
          <ShieldAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p>Succession execution is currently paused by the vault owner and cannot be executed.</p>
        </div>
      )}

      <TransactionStatusBanner tx={txState} />

      {eligibility !== "executed" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2.5">
            <Button
              size="sm"
              variant="danger"
              disabled={!canExecute || txBusy}
              onClick={() => {
                setTxState(INITIAL_TX_STATE);
                setShowReview(true);
              }}
            >
              Review execute succession
            </Button>
          </div>

          {showReview && executor && (
            <div className="space-y-4 rounded-2xl border border-[var(--ek-primary)]/30 bg-[var(--ek-bg)] p-5">
              <TransactionReview
                title="Review permissionless succession execution"
                rows={[
                  { label: "Network", value: "BNB Smart Chain Testnet (Chain ID 97)" },
                  { label: "Contract", value: "FamilyVault" },
                  { label: "Vault address", value: vaultAddress, mono: true },
                  { label: "Function", value: "executeSuccession()", mono: true },
                  { label: "Selector", value: WRITE_SELECTORS.executeSuccession, mono: true },
                  { label: "Executor wallet", value: executor, mono: true },
                  { label: "Transaction value", value: "0 tBNB" },
                ]}
              />
              <WalletApprovalNotice text="MetaMask will prompt you to approve executeSuccession(). This action is irreversible once executed and initiates confidential distributions to all confirmed beneficiaries." />
              <div className="flex flex-wrap gap-2.5">
                <Button size="sm" variant="danger" disabled={!canExecute || txBusy} onClick={() => void handleConfirmExecute()}>
                  Approve execution in MetaMask
                </Button>
                <Button size="sm" variant="secondary" disabled={txBusy} onClick={() => setShowReview(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
