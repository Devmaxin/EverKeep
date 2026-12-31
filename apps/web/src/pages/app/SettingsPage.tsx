import { Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AppLayout } from "../../components/app/AppLayout";
import { AppPageContainer } from "../../components/app/AppPageContainer";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog, EmptyState, InlineError } from "../../components/ui/Feedback";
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
  encodePauseFlag,
  encodeSetReserveBps,
  encodeSetSchedule,
  parsePauseFlagUpdatedReceipt,
  parseReserveUpdatedReceipt,
  parseScheduleUpdatedReceipt,
  validateGraceDays,
  validateIntervalDays,
  validateReservePercent,
} from "../../lib/contracts/abiEncoding";
import { BSC_TESTNET_CHAIN_ID } from "../../lib/contracts/constants";
import {
  INITIAL_TX_STATE,
  createSubmissionGuard,
  submitMetaMaskTransaction,
  waitForTransactionReceipt,
  type RpcTransactionReceipt,
  type TxLifecycleState,
} from "../../lib/contracts/txLifecycle";
import { trackVaultTransaction } from "../../lib/api/vaultManagementApi";
import { detectMetaMaskProvider, normalizeAddress, WalletError } from "../../lib/wallet";

interface SettingsPageProps {
  onNavigate: (path: string) => void;
}

interface PendingReviewAction {
  kind: string;
  title: string;
  data: string;
  rows: Array<{ label: string; value: string; mono?: boolean }>;
  validateReceipt: (receipt: RpcTransactionReceipt, vaultAddress: string, ownerAddress: string) => boolean;
}

export function SettingsPage({ onNavigate }: SettingsPageProps) {
  const { user, walletAddress, chainId, status, switchNetwork } = useAuth();
  const activeWallet = user?.walletAddress ?? walletAddress;
  const normalizedOwner = normalizeAddress(activeWallet);
  const vaultState = useVault(activeWallet, status === "authenticated");
  const vault = vaultState.vault;

  const [reservePercent, setReservePercent] = useState(RESERVE_DEFAULT_PERCENT);
  const [intervalDays, setIntervalDays] = useState(INTERVAL_DEFAULT_DAYS);
  const [graceDays, setGraceDays] = useState(GRACE_DEFAULT_DAYS);
  const [formError, setFormError] = useState<string | null>(null);
  const [txState, setTxState] = useState<TxLifecycleState>(INITIAL_TX_STATE);
  const [pendingPause, setPendingPause] = useState<{
    kind: "deposits" | "withdrawals" | "succession";
    paused: boolean;
  } | null>(null);
  const [pendingReview, setPendingReview] = useState<PendingReviewAction | null>(null);

  const generationRef = useRef(0);
  const guardRef = useRef(createSubmissionGuard());

  useEffect(() => {
    generationRef.current += 1;
    setPendingReview(null);
    setPendingPause(null);
    setTxState(INITIAL_TX_STATE);
  }, [activeWallet, chainId, vault?.vaultAddress]);

  useEffect(() => {
    if (!vault) return;
    setReservePercent(Math.round(vault.reserveBps / 100));
    setIntervalDays(Math.round(vault.intervalSeconds / 86_400));
    setGraceDays(Math.round(vault.graceSeconds / 86_400));
  }, [vault]);

  const wrongNetwork = chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID;
  const txBusy =
    txState.stage === "awaiting_wallet_confirmation" ||
    txState.stage === "submitted" ||
    txState.stage === "confirming";

  const executeReviewedTx = async (action: PendingReviewAction) => {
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

      setTxState({ stage: "awaiting_wallet_confirmation", txHash: null, errorMessage: null });
      const txHash = await submitMetaMaskTransaction(provider, {
        from: normalizedOwner,
        to: vault.vaultAddress,
        data: action.data,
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
          errorMessage: "Transaction is still pending confirmation. Check BscScan before retrying.",
        });
        return;
      }

      const valid = action.validateReceipt(waitResult.receipt, vault.vaultAddress, normalizedOwner);
      if (!valid) {
        setTxState({
          stage: "failed",
          txHash,
          errorMessage: "Transaction receipt did not emit the expected event from your FamilyVault.",
        });
        return;
      }

      try {
        await trackVaultTransaction(txHash, action.kind);
      } catch {
        // Non-fatal: on-chain receipt is already confirmed.
      }
      if (generationRef.current !== gen) return;

      setTxState({ stage: "confirmed", txHash, errorMessage: null });
      setPendingReview(null);
      vaultState.reload();
    } catch (err) {
      if (generationRef.current !== gen) return;
      if (err instanceof WalletError && err.code === "USER_REJECTED") {
        setTxState({ stage: "rejected", txHash: null, errorMessage: "Transaction rejected in MetaMask." });
      } else {
        setTxState({
          stage: "failed",
          txHash: null,
          errorMessage: err instanceof Error ? err.message : "Transaction failed.",
        });
      }
    } finally {
      guardRef.current.release();
    }
  };

  const handleReviewReserve = () => {
    const err = validateReservePercent(reservePercent);
    if (err || !vault) {
      setFormError(err ?? "Active vault required.");
      return;
    }
    setFormError(null);
    const bps = reservePercent * 100;
    setPendingReview({
      kind: "set_reserve",
      title: "Review reserve update",
      data: encodeSetReserveBps(reservePercent),
      rows: [
        { label: "Contract", value: `FamilyVault (${vault.vaultAddress})`, mono: true },
        { label: "Function", value: "setReserveBps(uint16)", mono: true },
        { label: "New reserve", value: `${reservePercent}% (${bps} BPS) — future deposits only` },
        { label: "BNB value", value: "0 tBNB" },
      ],
      validateReceipt: (receipt, v, o) =>
        Boolean(parseReserveUpdatedReceipt({ ...receipt, from: o }, v, o, bps)),
    });
  };

  const handleReviewSchedule = () => {
    const err = validateIntervalDays(intervalDays) || validateGraceDays(graceDays);
    if (err || !vault) {
      setFormError(err ?? "Active vault required.");
      return;
    }
    setFormError(null);
    setPendingReview({
      kind: "set_schedule",
      title: "Review schedule update",
      data: encodeSetSchedule(intervalDays, graceDays),
      rows: [
        { label: "Contract", value: `FamilyVault (${vault.vaultAddress})`, mono: true },
        { label: "Function", value: "setSchedule(uint256,uint256)", mono: true },
        { label: "Check-in interval", value: `${intervalDays} days` },
        { label: "Grace period", value: `${graceDays} days` },
        { label: "BNB value", value: "0 tBNB" },
      ],
      validateReceipt: (receipt, v, o) =>
        Boolean(parseScheduleUpdatedReceipt({ ...receipt, from: o }, v, o, intervalDays, graceDays)),
    });
  };

  const handleConfirmPauseDialog = () => {
    if (!pendingPause || !vault) return;
    const { kind, paused } = pendingPause;
    setPendingPause(null);
    const fnName =
      kind === "deposits"
        ? "setDepositsPaused(bool)"
        : kind === "withdrawals"
          ? "setWithdrawalsPaused(bool)"
          : "setSuccessionPaused(bool)";
    setPendingReview({
      kind: `pause_${kind}`,
      title: `Review ${paused ? "pause" : "resume"} ${kind}`,
      data: encodePauseFlag(kind, paused),
      rows: [
        { label: "Contract", value: `FamilyVault (${vault.vaultAddress})`, mono: true },
        { label: "Function", value: fnName, mono: true },
        { label: "Independent control", value: `${kind} → ${paused ? "Paused" : "Active"}` },
        { label: "Other controls", value: "Unchanged" },
        { label: "BNB value", value: "0 tBNB" },
      ],
      validateReceipt: (receipt, v, o) =>
        Boolean(parsePauseFlagUpdatedReceipt({ ...receipt, from: o }, v, o, kind, paused)),
    });
  };

  return (
    <AppLayout title="Settings" currentPath="/app/settings" onNavigate={onNavigate}>
      <AppPageContainer
        title="Vault settings"
        subtitle="Manage owner-only reserve split, check-in schedule, grace period, and independent pause controls."
      >
        <div className="space-y-6 max-w-[760px]">
          {wrongNetwork && <NetworkMismatchNotice chainId={chainId} onSwitch={() => void switchNetwork()} />}
          {formError && <InlineError message={formError} onDismiss={() => setFormError(null)} />}
          <TransactionStatusBanner tx={txState} />

          {!vaultState.loading && !vault ? (
            <EmptyState
              icon={<Settings size={22} aria-hidden="true" />}
              title="No FamilyVault configured yet"
              description="Settings and pause controls apply to an existing FamilyVault. Create your vault first to customize these parameters."
              action={
                <Button size="sm" onClick={() => onNavigate("/app/setup")}>
                  Go to vault setup
                </Button>
              }
            />
          ) : (
            <>
              <WalletApprovalNotice text="Every settings change requires an explicit transaction review and owner-signed MetaMask transaction on BNB Smart Chain Testnet (Chain ID 97)." />

              {pendingReview && (
                <section className="space-y-4 rounded-3xl border border-[var(--ek-primary)]/30 bg-[var(--ek-surface)] p-6">
                  <TransactionReview title={pendingReview.title} rows={pendingReview.rows} />
                  <div className="flex flex-wrap gap-3">
                    <Button
                      size="sm"
                      disabled={wrongNetwork || txBusy}
                      onClick={() => void executeReviewedTx(pendingReview)}
                    >
                      Approve in MetaMask
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={txBusy}
                      onClick={() => setPendingReview(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </section>
              )}

              {/* Reserve settings */}
              <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 space-y-4">
                <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">Reserve settings</h3>
                <p className="text-[13.5px] text-[var(--ek-ink-secondary)]">
                  Applies strictly to <strong>future</strong> deposits and reconciliations. Existing deposits are never
                  recalculated retroactively.
                </p>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <label className="flex-1">
                    <span className="text-[13px] font-medium text-[var(--ek-ink)]">
                      Reserve ({RESERVE_MIN_PERCENT}%–{RESERVE_MAX_PERCENT}%)
                    </span>
                    <input
                      type="number"
                      min={RESERVE_MIN_PERCENT}
                      max={RESERVE_MAX_PERCENT}
                      value={reservePercent}
                      onChange={(e) => setReservePercent(Number(e.target.value))}
                      className="mt-1.5 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-bg)] px-3.5 py-2.5 font-mono-tech text-[14px] text-[var(--ek-ink)]"
                    />
                  </label>
                  <Button size="sm" disabled={wrongNetwork || txBusy} onClick={handleReviewReserve}>
                    Review reserve update
                  </Button>
                </div>
              </section>

              {/* Schedule & grace settings */}
              <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 space-y-4">
                <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
                  Check-in schedule &amp; grace period
                </h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label>
                    <span className="text-[13px] font-medium text-[var(--ek-ink)]">
                      Check-in interval ({INTERVAL_MIN_DAYS}–{INTERVAL_MAX_DAYS} days)
                    </span>
                    <input
                      type="number"
                      min={INTERVAL_MIN_DAYS}
                      max={INTERVAL_MAX_DAYS}
                      value={intervalDays}
                      onChange={(e) => setIntervalDays(Number(e.target.value))}
                      className="mt-1.5 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-bg)] px-3.5 py-2.5 font-mono-tech text-[14px] text-[var(--ek-ink)]"
                    />
                  </label>
                  <label>
                    <span className="text-[13px] font-medium text-[var(--ek-ink)]">
                      Grace period ({GRACE_MIN_DAYS}–{GRACE_MAX_DAYS} days)
                    </span>
                    <input
                      type="number"
                      min={GRACE_MIN_DAYS}
                      max={GRACE_MAX_DAYS}
                      value={graceDays}
                      onChange={(e) => setGraceDays(Number(e.target.value))}
                      className="mt-1.5 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-bg)] px-3.5 py-2.5 font-mono-tech text-[14px] text-[var(--ek-ink)]"
                    />
                  </label>
                </div>
                <Button size="sm" disabled={wrongNetwork || txBusy} onClick={handleReviewSchedule}>
                  Review schedule update
                </Button>
              </section>

              {/* Pause controls */}
              <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 space-y-4">
                <div>
                  <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
                    Independent pause controls
                  </h3>
                  <p className="mt-1 text-[12.5px] text-[var(--ek-ink-secondary)]">
                    Each flag operates independently. Pausing one does not pause the others or prevent owner check-ins.
                  </p>
                </div>
                <div className="divide-y divide-[var(--ek-border)]">
                  {(
                    [
                      {
                        kind: "deposits" as const,
                        title: "Callback deposits",
                        desc: "Blocks confidentialTransferAndCall deposits while paused.",
                        paused: Boolean(vault?.depositsPaused),
                      },
                      {
                        kind: "withdrawals" as const,
                        title: "Available withdrawals",
                        desc: "Blocks owner withdrawals from the Available bucket while paused.",
                        paused: Boolean(vault?.withdrawalsPaused),
                      },
                      {
                        kind: "succession" as const,
                        title: "Succession execution",
                        desc: "Temporarily prevents permissionless succession execution while paused.",
                        paused: Boolean(vault?.successionPaused),
                      },
                    ]
                  ).map((row) => (
                    <div key={row.kind} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                      <div>
                        <p className="text-[14px] font-semibold text-[var(--ek-ink)]">
                          {row.title}{" "}
                          <span className="ml-1.5 text-[12px] font-normal text-[var(--ek-ink-muted)]">
                            ({row.paused ? "Paused" : "Active"})
                          </span>
                        </p>
                        <p className="text-[12.5px] text-[var(--ek-ink-secondary)]">{row.desc}</p>
                      </div>
                      <Button
                        size="sm"
                        variant={row.paused ? "secondary" : "danger"}
                        disabled={wrongNetwork || txBusy}
                        onClick={() => setPendingPause({ kind: row.kind, paused: !row.paused })}
                      >
                        {row.paused ? "Resume" : "Pause"}
                      </Button>
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}

          <ConfirmDialog
            open={Boolean(pendingPause)}
            title={pendingPause?.paused ? `Pause ${pendingPause.kind}?` : `Resume ${pendingPause?.kind}?`}
            description="Proceeding opens an explicit transaction review before requesting MetaMask approval."
            confirmLabel="Review transaction"
            onConfirm={handleConfirmPauseDialog}
            onCancel={() => setPendingPause(null)}
          />
        </div>
      </AppPageContainer>
    </AppLayout>
  );
}
