import { CheckCircle2, Lock, RefreshCw, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../ui/Button";
import { InlineError } from "../ui/Feedback";
import {
  NetworkMismatchNotice,
  TransactionReview,
  TransactionStatusBanner,
  WalletApprovalNotice,
} from "./TransactionUI";
import {
  bpsToPercentString,
  encodeConfirmBeneficiariesCalldata,
  encodeProposeBeneficiariesCalldata,
  parseBeneficiariesConfirmedReceipt,
  parseBeneficiariesProposedReceipt,
  percentToBps,
  splitEvenlyBps,
  validateBeneficiaryAllocations,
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
import {
  encryptBeneficiaryBps,
  fetchPendingValidityProof,
  invalidateFheClient,
  readPendingProposalState,
  type PendingProposalOnchainState,
} from "../../lib/fhe/beneficiaryFhe";
import { listManagedBeneficiaries, syncVaultState, type ManagedBeneficiaryItem } from "../../lib/api/vaultManagementApi";
import { detectMetaMaskProvider, WalletError } from "../../lib/wallet";
import { getActiveWalletProvider } from "../../lib/walletConnect";

interface BeneficiaryAllocationPanelProps {
  vaultAddress: string;
  ownerAddress: string | null;
  chainId: number | null;
  beneficiaries: ManagedBeneficiaryItem[];
  onSwitchNetwork: () => void;
  onConfirmed: () => void;
}

interface PreparedProposal {
  to: string;
  data: string;
  count: number;
}

interface PreparedConfirmation {
  to: string;
  data: string;
  proposalId: bigint;
  expectedCount: number | null;
}

export function BeneficiaryAllocationPanel({
  vaultAddress,
  ownerAddress,
  chainId,
  beneficiaries,
  onSwitchNetwork,
  onConfirmed,
}: BeneficiaryAllocationPanelProps) {
  // Plaintext percentage values live strictly in React component memory — never persisted or sent to backend.
  const [percentById, setPercentById] = useState<Record<string, string>>({});
  const [evenSplitCount, setEvenSplitCount] = useState<number | null>(null);
  const [pendingState, setPendingState] = useState<PendingProposalOnchainState | null>(null);
  const [loadingPending, setLoadingPending] = useState(false);

  const [encrypting, setEncrypting] = useState(false);
  const [fetchingProof, setFetchingProof] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);

  const [preparedProposal, setPreparedProposal] = useState<PreparedProposal | null>(null);
  const [preparedConfirm, setPreparedConfirm] = useState<PreparedConfirmation | null>(null);

  const [txState, setTxState] = useState<TxLifecycleState>(INITIAL_TX_STATE);
  const guardRef = useRef(createSubmissionGuard());
  const syncGuardRef = useRef(createSubmissionGuard());
  const generationRef = useRef(0);
  const inSessionProposalRef = useRef<{ proposalId: bigint; count: number } | null>(null);

  const clearCryptoMaterial = useCallback(() => {
    generationRef.current += 1;
    invalidateFheClient();
    inSessionProposalRef.current = null;
    setPreparedProposal(null);
    setPreparedConfirm(null);
    setEncrypting(false);
    setFetchingProof(false);
    setPanelError(null);
    setSuccessNote(null);
    setTxState(INITIAL_TX_STATE);
  }, []);

  // Invalidate client-side FHE material whenever owner or chain changes.
  useEffect(() => {
    clearCryptoMaterial();
  }, [ownerAddress, chainId, clearCryptoMaterial]);

  const refreshOnchainPending = useCallback(async () => {
    const provider = getActiveWalletProvider();
    if (!provider) return;
    setLoadingPending(true);
    try {
      const next = await readPendingProposalState(provider, vaultAddress);
      setPendingState(next);
    } catch {
      // Non-fatal: keep last known state and allow manual retry.
    } finally {
      setLoadingPending(false);
    }
  }, [vaultAddress]);

  const handleRefreshChainState = useCallback(async () => {
    if (!syncGuardRef.current.tryAcquire()) return;
    setLoadingPending(true);
    setPanelError(null);
    setSuccessNote(null);

    try {
      const syncRes = await syncVaultState();

      const provider = getActiveWalletProvider();
      if (provider && chainId === BSC_TESTNET_CHAIN_ID) {
        try {
          const next = await readPendingProposalState(provider, vaultAddress);
          setPendingState(next);
        } catch {
          // On-chain proposal read is supplementary; backend sync already succeeded.
        }
      }

      onConfirmed();
      setSuccessNote(
        `Chain state synced (${syncRes.beneficiaryCount} on-chain beneficiary slot(s), block ${syncRes.blockNumber}).`,
      );
    } catch (err) {
      setPanelError(
        err instanceof Error
          ? err.message
          : "Unable to synchronize chain state. Please try again.",
      );
    } finally {
      setLoadingPending(false);
      syncGuardRef.current.release();
    }
  }, [chainId, onConfirmed, vaultAddress]);

  useEffect(() => {
    if (chainId === BSC_TESTNET_CHAIN_ID) {
      void refreshOnchainPending();
    }
  }, [chainId, refreshOnchainPending]);

  const { totalBps, hasInvalidPercent, hasMissingPercent } = useMemo(() => {
    let sum = 0;
    let invalid = false;
    let missing = false;
    for (const b of beneficiaries) {
      const raw = (percentById[b.id] ?? "").trim();
      if (!raw) {
        missing = true;
        continue;
      }
      const bps = percentToBps(raw);
      if (bps === null) {
        invalid = true;
      } else {
        sum += bps;
      }
    }
    return { totalBps: sum, hasInvalidPercent: invalid, hasMissingPercent: missing };
  }, [beneficiaries, percentById]);

  const handleSplitEvenly = () => {
    if (beneficiaries.length === 0) return;
    setPanelError(null);
    const shares = splitEvenlyBps(beneficiaries.length);
    const next: Record<string, string> = {};
    beneficiaries.forEach((b, idx) => {
      next[b.id] = bpsToPercentString(shares[idx]);
    });
    setPercentById(next);
    setEvenSplitCount(beneficiaries.length);
  };

  const showEvenSplitNote =
    evenSplitCount === beneficiaries.length &&
    beneficiaries.length > 0 &&
    10_000 % beneficiaries.length !== 0;

  const wrongNetwork = chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID;
  const txBusy =
    txState.stage === "awaiting_wallet_confirmation" ||
    txState.stage === "submitted" ||
    txState.stage === "confirming";

  const handlePrepareProposal = async () => {
    setPanelError(null);
    setSuccessNote(null);
    setPreparedConfirm(null);

    if (!ownerAddress) {
      setPanelError("Connect MetaMask to prepare encrypted beneficiary allocations.");
      return;
    }
    if (wrongNetwork) {
      setPanelError("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) first.");
      return;
    }
    const provider = detectMetaMaskProvider();
    if (!provider) {
      setPanelError("MetaMask provider is required for client-side FHE encryption.");
      return;
    }

    const validation = validateBeneficiaryAllocations(
      beneficiaries.map((b) => {
        const bps = percentToBps(percentById[b.id] ?? "");
        return {
          walletAddress: b.walletAddress,
          bpsInput: bps !== null ? String(bps) : "",
          emailVerified: b.emailVerified,
        };
      }),
      ownerAddress,
      { requireVerifiedEmail: false },
    );
    if (!validation.ok) {
      setPanelError(validation.error);
      return;
    }

    const gen = generationRef.current;
    setEncrypting(true);
    try {
      // M-2: Re-fetch authoritative backend verification status immediately before encrypting.
      const freshList = await listManagedBeneficiaries();
      if (generationRef.current !== gen) return;
      const freshActive = freshList.filter((i) => i.isActive);
      const freshById = new Map(freshActive.map((i) => [i.id, i]));
      if (freshActive.length !== beneficiaries.length) {
        setPanelError("Beneficiary list changed on the server. Refresh and review before proposing.");
        return;
      }
      for (const b of beneficiaries) {
        const latest = freshById.get(b.id);
        if (!latest || latest.walletAddress.toLowerCase() !== b.walletAddress.toLowerCase()) {
          setPanelError("Beneficiary records changed on the server. Refresh and review before proposing.");
          return;
        }
      }

      const encrypted = await encryptBeneficiaryBps({
        ethereum: provider,
        vaultAddress,
        ownerAddress,
        bpsValues: validation.value.bpsValues,
      });
      if (generationRef.current !== gen) return;
      const data = encodeProposeBeneficiariesCalldata(
        validation.value.addrs,
        encrypted.handles,
        encrypted.inputProof,
      );
      setPreparedProposal({
        to: vaultAddress,
        data,
        count: validation.value.addrs.length,
      });
    } catch (err) {
      if (generationRef.current !== gen) return;
      setPanelError(err instanceof Error ? err.message : "Unable to encrypt beneficiary allocations.");
    } finally {
      if (generationRef.current === gen) {
        setEncrypting(false);
      }
    }
  };

  const handleSubmitProposal = async () => {
    if (!preparedProposal || !ownerAddress || !guardRef.current.tryAcquire()) return;
    setPanelError(null);
    setSuccessNote(null);
    try {
      const provider = detectMetaMaskProvider();
      if (!provider) {
        setPanelError("MetaMask provider is unavailable.");
        return;
      }
      setTxState({ stage: "awaiting_wallet_confirmation", txHash: null, errorMessage: null });
      const txHash = await submitMetaMaskTransaction(provider, {
        from: ownerAddress,
        to: preparedProposal.to,
        data: preparedProposal.data,
        value: "0x0",
      });
      setTxState({ stage: "submitted", txHash, errorMessage: null });

      const outcome = await waitForTransactionReceipt(provider, txHash);
      if (outcome.status === "timeout") {
        setTxState({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Proposal transaction receipt timed out. Refresh on-chain state before retrying.",
        });
        return;
      }
      if (!isReceiptSuccessful(outcome.receipt)) {
        setTxState({
          stage: "failed",
          txHash,
          errorMessage: "Proposal transaction reverted on-chain.",
        });
        return;
      }
      const parsed = parseBeneficiariesProposedReceipt(
        outcome.receipt as never,
        vaultAddress,
        ownerAddress,
        preparedProposal.count,
      );
      if (!parsed) {
        setTxState({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Receipt confirmed, but BeneficiariesProposed event could not be verified.",
        });
        return;
      }

      inSessionProposalRef.current = { proposalId: parsed.proposalId, count: parsed.beneficiaryCount };
      setPreparedProposal(null);
      setTxState({ stage: "confirmed", txHash, errorMessage: null });
      setSuccessNote(
        `Proposal #${parsed.proposalId.toString()} mined. Click "Resume confirmation" below to fetch KMS proof and confirm.`,
      );
      await refreshOnchainPending();
    } catch (err) {
      if (err instanceof WalletError && err.code === "USER_REJECTED") {
        setTxState({ stage: "rejected", txHash: null, errorMessage: "Proposal transaction rejected in MetaMask." });
      } else {
        setTxState({
          stage: "failed",
          txHash: null,
          errorMessage: err instanceof Error ? err.message : "Proposal transaction failed.",
        });
      }
    } finally {
      guardRef.current.release();
    }
  };

  const handleResumeAndFetchProof = async () => {
    setPanelError(null);
    setSuccessNote(null);
    setPreparedConfirm(null);

    if (!ownerAddress) {
      setPanelError("Connect MetaMask to fetch the KMS decryption proof.");
      return;
    }
    if (wrongNetwork) {
      setPanelError("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) first.");
      return;
    }
    const provider = detectMetaMaskProvider();
    if (!provider) {
      setPanelError("MetaMask provider is unavailable.");
      return;
    }

    const gen = generationRef.current;
    setFetchingProof(true);
    try {
      // Always re-read authoritative on-chain state immediately before KMS decryption.
      const before = await readPendingProposalState(provider, vaultAddress);
      if (generationRef.current !== gen) return;
      setPendingState(before);
      if (!before.pendingExists || !before.validityHandle || before.proposalId <= 0n) {
        setPanelError("No pending beneficiary proposal exists on-chain.");
        return;
      }

      const proof = await fetchPendingValidityProof({
        ethereum: provider,
        ownerAddress,
        validityHandle: before.validityHandle,
      });
      if (generationRef.current !== gen) return;

      // Guard against stale or replaced proposals while KMS proof was in flight.
      const after = await readPendingProposalState(provider, vaultAddress);
      if (generationRef.current !== gen) return;
      if (!after.pendingExists || after.proposalId !== before.proposalId) {
        setPendingState(after);
        setPanelError("Pending proposal changed or was cleared while fetching KMS proof. Please retry.");
        return;
      }

      const data = encodeConfirmBeneficiariesCalldata(
        after.proposalId,
        proof.abiEncodedClearValues,
        proof.decryptionProof,
      );
      // H-2: Only enforce strict expectedCount for proposals created in this same session.
      // For resumed proposals after reload, never trust off-chain beneficiaries.length.
      const matchedInSession =
        inSessionProposalRef.current && inSessionProposalRef.current.proposalId === after.proposalId
          ? inSessionProposalRef.current.count
          : null;
      setPreparedConfirm({
        to: vaultAddress,
        data,
        proposalId: after.proposalId,
        expectedCount: matchedInSession,
      });
    } catch (err) {
      if (generationRef.current !== gen) return;
      setPanelError(err instanceof Error ? err.message : "Unable to fetch KMS proof for pending proposal.");
    } finally {
      if (generationRef.current === gen) {
        setFetchingProof(false);
      }
    }
  };

  const handleSubmitConfirmation = async () => {
    if (!preparedConfirm || !ownerAddress || !guardRef.current.tryAcquire()) return;
    setPanelError(null);
    setSuccessNote(null);
    try {
      const provider = detectMetaMaskProvider();
      if (!provider) {
        setPanelError("MetaMask provider is unavailable.");
        return;
      }
      // M-3: Re-read authoritative on-chain pending state immediately before opening MetaMask.
      const gen = generationRef.current;
      const latestPending = await readPendingProposalState(provider, vaultAddress);
      if (generationRef.current !== gen) return;
      if (!latestPending.pendingExists || latestPending.proposalId !== preparedConfirm.proposalId) {
        setPendingState(latestPending);
        setPreparedConfirm(null);
        setPanelError("Pending proposal was cleared or replaced on-chain before confirmation. Please review again.");
        return;
      }

      setTxState({ stage: "awaiting_wallet_confirmation", txHash: null, errorMessage: null });
      const txHash = await submitMetaMaskTransaction(provider, {
        from: ownerAddress,
        to: preparedConfirm.to,
        data: preparedConfirm.data,
        value: "0x0",
      });
      setTxState({ stage: "submitted", txHash, errorMessage: null });

      const outcome = await waitForTransactionReceipt(provider, txHash);
      if (outcome.status === "timeout") {
        setTxState({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Confirmation receipt timed out. Refresh on-chain state before retrying.",
        });
        return;
      }
      if (!isReceiptSuccessful(outcome.receipt)) {
        setTxState({
          stage: "failed",
          txHash,
          errorMessage: "Confirmation transaction reverted on-chain.",
        });
        return;
      }

      const parsed = parseBeneficiariesConfirmedReceipt(
        outcome.receipt as never,
        vaultAddress,
        ownerAddress,
        preparedConfirm.expectedCount,
      );
      if (!parsed) {
        setTxState({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Receipt confirmed, but BeneficiariesConfirmed event could not be verified.",
        });
        return;
      }

      const postState = await readPendingProposalState(provider, vaultAddress);
      setPendingState(postState);
      if (postState.pendingExists || postState.beneficiaryCount !== parsed.beneficiaryCount) {
        setTxState({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Transaction confirmed, awaiting final on-chain state reconciliation.",
        });
        return;
      }

      setPreparedConfirm(null);
      setTxState({ stage: "confirmed", txHash, errorMessage: null });
      setSuccessNote(`Confirmed ${parsed.beneficiaryCount} beneficiary allocation(s) on-chain.`);

      // Safe backend event sync — sends zero BPS or allocation data.
      try {
        await syncVaultState();
      } catch {
        // On-chain state is authoritative; sync can retry independently.
      }
      onConfirmed();
    } catch (err) {
      if (err instanceof WalletError && err.code === "USER_REJECTED") {
        setTxState({ stage: "rejected", txHash: null, errorMessage: "Confirmation rejected in MetaMask." });
      } else {
        setTxState({
          stage: "failed",
          txHash: null,
          errorMessage: err instanceof Error ? err.message : "Confirmation transaction failed.",
        });
      }
    } finally {
      guardRef.current.release();
    }
  };

  return (
    <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 font-display text-[17px] font-semibold text-[var(--ek-ink)]">
            <Lock size={16} className="text-[var(--ek-primary)]" aria-hidden="true" />
            Encrypted on-chain share allocation (Zama FHE)
          </h3>
          <p className="mt-0.5 text-[12.5px] text-[var(--ek-ink-muted)]">
            Plaintext BPS allocations remain strictly in browser memory, encrypted as external euint16 values, and are
            never sent to the backend.
          </p>
        </div>
        <Button size="sm" variant="ghost" disabled={loadingPending} onClick={() => void handleRefreshChainState()}>
          <RefreshCw size={14} className={loadingPending ? "animate-spin" : ""} aria-hidden="true" />
          {loadingPending ? "Refreshing..." : "Refresh chain state"}
        </Button>
      </div>

      {wrongNetwork && <NetworkMismatchNotice chainId={chainId} onSwitch={onSwitchNetwork} />}
      {panelError && <InlineError message={panelError} onDismiss={() => setPanelError(null)} />}
      {successNote && (
        <div className="flex items-center gap-2 rounded-2xl border border-[var(--ek-success)]/30 bg-[var(--ek-success-soft)] px-4 py-3 text-[13px] font-medium text-[var(--ek-success)]">
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>{successNote}</span>
        </div>
      )}

      {pendingState?.pendingExists && (
        <div className="rounded-2xl border border-[var(--ek-warning)]/35 bg-[var(--ek-warning-soft)] p-4 space-y-3">
          <div className="flex items-start gap-2.5 text-[13.5px] text-[var(--ek-ink)]">
            <ShieldAlert size={18} className="mt-0.5 shrink-0 text-[var(--ek-warning)]" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                Pending on-chain proposal #{pendingState.proposalId.toString()} awaiting confirmation
              </p>
              <p className="mt-0.5 text-[12.5px] text-[var(--ek-ink-secondary)]">
                A proposal is already stored on-chain. Resume confirmation to fetch the KMS validity proof without
                re-encrypting or submitting a duplicate proposal.
              </p>
            </div>
          </div>
          <Button size="sm" disabled={fetchingProof || txBusy || wrongNetwork} onClick={() => void handleResumeAndFetchProof()}>
            {fetchingProof ? "Fetching KMS proof..." : "Resume confirmation"}
          </Button>
        </div>
      )}

      {beneficiaries.length > 0 && !preparedProposal && !preparedConfirm && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] text-[var(--ek-ink-secondary)]">
              Enter the percentage share for each beneficiary. Shares must total exactly 100%.
            </p>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={beneficiaries.length === 0 || encrypting || txBusy}
              onClick={handleSplitEvenly}
            >
              Split evenly
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {beneficiaries.map((b) => (
              <label key={b.id} className="block rounded-xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5">
                <span className="text-[12.5px] font-semibold text-[var(--ek-ink)]">
                  Beneficiary #{b.position + 1}
                </span>
                <div className="relative mt-1.5">
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 50"
                    value={percentById[b.id] ?? ""}
                    onChange={(e) => {
                      setEvenSplitCount(null);
                      setPercentById((prev) => ({ ...prev, [b.id]: e.target.value }));
                    }}
                    className="w-full rounded-lg border border-[var(--ek-border-strong)] bg-[var(--ek-surface)] py-2 pl-3 pr-8 font-mono-tech text-[13.5px] text-[var(--ek-ink)]"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] text-[var(--ek-ink-muted)]"
                  >
                    %
                  </span>
                </div>
              </label>
            ))}
          </div>

          {/* Live allocation progress bar */}
          <div className="space-y-1.5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--ek-surface-muted)]">
              <div
                className={`h-full rounded-full transition-all ${
                  hasInvalidPercent || totalBps > 10_000
                    ? "bg-[var(--ek-error)]"
                    : totalBps === 10_000
                      ? "bg-[var(--ek-success)]"
                      : "bg-[var(--ek-primary)]"
                }`}
                style={{ width: `${Math.min(100, Math.max(0, totalBps / 100))}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span
                className={`text-[12.5px] font-medium ${
                  hasInvalidPercent || totalBps > 10_000
                    ? "text-[var(--ek-error)]"
                    : totalBps === 10_000
                      ? "text-[var(--ek-success)]"
                      : "text-[var(--ek-ink-secondary)]"
                }`}
              >
                {hasInvalidPercent
                  ? "Enter valid percentages (up to 2 decimal places)"
                  : hasMissingPercent
                    ? "Enter a percentage for every beneficiary"
                    : totalBps === 10_000
                      ? "100% allocated — Ready to save"
                      : totalBps > 10_000
                        ? `${bpsToPercentString(totalBps)}% allocated — Reduce by ${bpsToPercentString(totalBps - 10_000)}%`
                        : `${bpsToPercentString(totalBps)}% allocated — ${bpsToPercentString(10_000 - totalBps)}% remaining`}
              </span>
              <Button
                size="sm"
                disabled={hasMissingPercent || hasInvalidPercent || totalBps !== 10_000 || encrypting || wrongNetwork || txBusy}
                onClick={() => void handlePrepareProposal()}
              >
                {encrypting ? "Encrypting privately..." : "Save & review shares"}
              </Button>
            </div>
          </div>

          {showEvenSplitNote && (
            <p className="text-[12px] text-[var(--ek-ink-secondary)]">
              Shares are adjusted by 0.01% where needed so the total equals exactly 100%.
            </p>
          )}

          <p className="text-[12px] text-[var(--ek-ink-muted)]">
            Email verification is optional for saving shares and activating your vault. Saving shares uses two quick
            wallet approvals so your percentages stay private.
          </p>
        </div>
      )}

      {preparedProposal && (
        <div className="space-y-4">
          <TransactionReview
            title="Step 1 of 2: Save encrypted beneficiary plan"
            rows={[
              { label: "Action", value: "Save encrypted share plan" },
              { label: "Network", value: "BNB Testnet" },
              { label: "Beneficiaries", value: String(preparedProposal.count) },
              { label: "Total allocation", value: "100% (privately encrypted)" },
            ]}
            technicalRows={[
              { label: "Owner wallet", value: ownerAddress ?? "Not connected", mono: true },
              { label: "FamilyVault", value: preparedProposal.to, mono: true },
              { label: "Function", value: "proposeBeneficiaries", mono: true },
              { label: "Selector", value: WRITE_SELECTORS.proposeBeneficiaries, mono: true },
              { label: "Value", value: "0 wei", mono: true },
            ]}
          />
          <WalletApprovalNotice text="Step 1 of 2 saves your encrypted plan. Next, you will verify the total equals 100% and give a second wallet approval to finalize." />
          <div className="flex flex-wrap gap-2.5">
            <Button size="sm" disabled={txBusy} onClick={() => void handleSubmitProposal()}>
              Approve step 1 in wallet
            </Button>
            <Button size="sm" variant="secondary" disabled={txBusy} onClick={() => setPreparedProposal(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {preparedConfirm && (
        <div className="space-y-4">
          <TransactionReview
            title="Step 2 of 2: Finalize beneficiary plan"
            rows={[
              { label: "Action", value: "Finalize verified share plan" },
              { label: "Network", value: "BNB Testnet" },
              { label: "Share total check", value: "Verified 100% (individual amounts stay private)" },
            ]}
            technicalRows={[
              { label: "Owner wallet", value: ownerAddress ?? "Not connected", mono: true },
              { label: "FamilyVault", value: preparedConfirm.to, mono: true },
              { label: "Function", value: "confirmBeneficiaries", mono: true },
              { label: "Selector", value: WRITE_SELECTORS.confirmBeneficiaries, mono: true },
              { label: "Proposal ID", value: `#${preparedConfirm.proposalId.toString()}`, mono: true },
              { label: "Value", value: "0 wei", mono: true },
            ]}
          />
          <WalletApprovalNotice text="Confirming replaces your previous beneficiary plan with this verified plan." />
          <div className="flex flex-wrap gap-2.5">
            <Button size="sm" disabled={txBusy} onClick={() => void handleSubmitConfirmation()}>
              Approve step 2 in wallet
            </Button>
            <Button size="sm" variant="secondary" disabled={txBusy} onClick={() => setPreparedConfirm(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      <TransactionStatusBanner tx={txState} />
    </section>
  );
}
