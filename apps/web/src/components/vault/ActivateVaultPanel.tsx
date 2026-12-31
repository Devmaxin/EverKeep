import { CheckCircle2, Circle, RefreshCw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../ui/Button";
import { InlineError } from "../ui/Feedback";
import {
  NetworkMismatchNotice,
  TransactionReview,
  TransactionStatusBanner,
  WalletApprovalNotice,
} from "./TransactionUI";
import {
  fetchVaultReadiness,
  syncVaultState,
  type VaultReadinessResponse,
} from "../../lib/api/vaultManagementApi";
import {
  encodeActivateVaultCalldata,
  parseVaultActivatedReceipt,
  WRITE_SELECTORS,
} from "../../lib/contracts/abiEncoding";
import { BSC_TESTNET_CHAIN_ID } from "../../lib/contracts/constants";
import {
  INITIAL_TX_STATE,
  createSubmissionGuard,
  isReceiptSuccessful,
  submitMetaMaskTransaction,
  waitForTransactionReceipt,
  type TxLifecycleState,
} from "../../lib/contracts/txLifecycle";
import { detectMetaMaskProvider, WalletError } from "../../lib/wallet";

interface ActivateVaultPanelProps {
  vaultAddress: string;
  vaultStatus: string;
  ownerAddress: string | null;
  chainId: number | null;
  onSwitchNetwork: () => void;
  onActivated: () => void;
}

export function ActivateVaultPanel({
  vaultAddress,
  vaultStatus,
  ownerAddress,
  chainId,
  onSwitchNetwork,
  onActivated,
}: ActivateVaultPanelProps) {
  const [readiness, setReadiness] = useState<VaultReadinessResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [txState, setTxState] = useState<TxLifecycleState>(INITIAL_TX_STATE);
  const guardRef = useRef(createSubmissionGuard());

  const loadReadiness = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchVaultReadiness();
      setReadiness(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load activation readiness.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (vaultStatus === "created") {
      void loadReadiness();
    }
  }, [vaultStatus, loadReadiness]);

  if (vaultStatus !== "created") {
    return null;
  }

  const wrongNetwork = chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID;
  const txBusy =
    txState.stage === "awaiting_wallet_confirmation" ||
    txState.stage === "submitted" ||
    txState.stage === "confirming";

  const handleActivate = async () => {
    if (!ownerAddress || !guardRef.current.tryAcquire()) return;
    setError(null);

    try {
      const provider = detectMetaMaskProvider();
      if (!provider) {
        setError("MetaMask is required to activate your FamilyVault.");
        return;
      }
      if (wrongNetwork) {
        setError("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) first.");
        return;
      }

      setTxState({ stage: "awaiting_wallet_confirmation", txHash: null, errorMessage: null });
      const data = encodeActivateVaultCalldata();
      const txHash = await submitMetaMaskTransaction(provider, {
        from: ownerAddress,
        to: vaultAddress,
        data,
        value: "0x0",
      });
      setTxState({ stage: "submitted", txHash, errorMessage: null });

      const outcome = await waitForTransactionReceipt(provider, txHash);
      if (outcome.status === "timeout") {
        setTxState({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Activation receipt timed out. Check BscScan Testnet before retrying.",
        });
        return;
      }
      if (!isReceiptSuccessful(outcome.receipt)) {
        setTxState({
          stage: "failed",
          txHash,
          errorMessage: "Vault activation transaction reverted on-chain.",
        });
        return;
      }

      const parsed = parseVaultActivatedReceipt(outcome.receipt as never, vaultAddress, ownerAddress);
      if (!parsed) {
        setTxState({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Transaction confirmed, but VaultActivated event could not be verified.",
        });
        return;
      }

      setTxState({ stage: "confirmed", txHash, errorMessage: null });
      setReviewOpen(false);
      try {
        await syncVaultState();
      } catch {
        // Non-fatal: vault is already active on-chain.
      }
      onActivated();
    } catch (err) {
      if (err instanceof WalletError && err.code === "USER_REJECTED") {
        setTxState({ stage: "rejected", txHash: null, errorMessage: "Activation rejected in MetaMask." });
      } else {
        setTxState({
          stage: "failed",
          txHash: null,
          errorMessage: err instanceof Error ? err.message : "Vault activation failed.",
        });
      }
    } finally {
      guardRef.current.release();
    }
  };

  const checks = [
    { label: "At least one active beneficiary", ok: Boolean(readiness && readiness.beneficiariesCount >= 1) },
    { label: "All beneficiary slots confirmed on-chain", ok: Boolean(readiness?.allBeneficiariesConfirmedOnchain) },
  ];

  return (
    <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 font-display text-[17px] font-semibold text-[var(--ek-ink)]">
            <ShieldCheck size={17} className="text-[var(--ek-primary)]" aria-hidden="true" />
            Activate FamilyVault
          </h3>
          <p className="mt-0.5 text-[12.5px] text-[var(--ek-ink-muted)]">
            Activation enables check-ins, deposits, withdrawals, and succession on Chain ID 97. Beneficiary wallet
            binding is optional.
          </p>
        </div>
        <Button size="sm" variant="ghost" disabled={loading} onClick={() => void loadReadiness()}>
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} aria-hidden="true" />
          Refresh readiness
        </Button>
      </div>

      {wrongNetwork && <NetworkMismatchNotice chainId={chainId} onSwitch={onSwitchNetwork} />}
      {error && <InlineError message={error} onDismiss={() => setError(null)} />}

      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-[12.5px]">
        {checks.map((c) => (
          <li
            key={c.label}
            className={`flex items-center gap-2 rounded-xl px-3 py-2 ${
              c.ok
                ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                : "bg-[var(--ek-surface-muted)] text-[var(--ek-ink-secondary)]"
            }`}
          >
            {c.ok ? (
              <CheckCircle2 size={14} aria-hidden="true" />
            ) : (
              <Circle size={14} aria-hidden="true" />
            )}
            <span>{c.label}</span>
          </li>
        ))}
      </ul>

      {!reviewOpen ? (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="text-[12.5px] font-medium text-[var(--ek-ink-secondary)]">
            Status:{" "}
            <strong>{readiness?.readyToActivate ? "Ready to activate" : "Prerequisites incomplete"}</strong>
          </span>
          <Button
            size="sm"
            disabled={!readiness?.readyToActivate || wrongNetwork || txBusy || !ownerAddress}
            onClick={() => setReviewOpen(true)}
          >
            Review activation
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <TransactionReview
            title="FamilyVault.activate() transaction review"
            rows={[
              { label: "Owner wallet", value: ownerAddress ?? "Not connected", mono: true },
              { label: "FamilyVault", value: vaultAddress, mono: true },
              { label: "Network", value: "BNB Smart Chain Testnet (Chain ID 97)" },
              { label: "Function", value: "activate()", mono: true },
              { label: "Selector", value: WRITE_SELECTORS.activate, mono: true },
              { label: "Value", value: "0 wei", mono: true },
            ]}
          />
          <WalletApprovalNotice text="Clicking Activate FamilyVault will prompt MetaMask to review and sign the irreversible Created → Active transition." />
          <div className="flex flex-wrap gap-2.5">
            <Button size="sm" disabled={txBusy || wrongNetwork} onClick={() => void handleActivate()}>
              Activate FamilyVault
            </Button>
            <Button size="sm" variant="secondary" disabled={txBusy} onClick={() => setReviewOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      <TransactionStatusBanner tx={txState} />
    </section>
  );
}
