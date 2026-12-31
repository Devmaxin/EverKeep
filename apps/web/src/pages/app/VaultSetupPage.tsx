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

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [reservePercent, setReservePercent] = useState(RESERVE_DEFAULT_PERCENT);
  const [intervalDays, setIntervalDays] = useState(INTERVAL_DEFAULT_DAYS);
  const [graceDays, setGraceDays] = useState(GRACE_DEFAULT_DAYS);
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
      setValidationError("Connect MetaMask on BNB Smart Chain Testnet (Chain ID 97) to run pre-flight checks.");
      setStep(3);
      return;
    }

    try {
      const preflight = await verifyFactoryPreflight(provider, activeWallet);
      if (!preflight.ok) {
        setValidationError(preflight.errorMessage);
        setStep(3);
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
      setValidationError("Unable to complete M7 Factory pre-flight verification on Chain 97.");
    }

    setStep(3);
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
    <AppLayout title="My Vault" currentPath="/app/setup" onNavigate={onNavigate}>
      <AppPageContainer
        title={vaultState.vault ? "Your FamilyVault" : "Create your FamilyVault"}
        subtitle="One dedicated, non-upgradeable vault per owner wallet on BNB Smart Chain Testnet (Chain ID 97)."
      >
        <div className="space-y-6">
          {wrongNetwork && <NetworkMismatchNotice chainId={chainId} onSwitch={() => void switchNetwork()} />}

          {vaultState.vault ? (
            <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-7 space-y-5">
              <div className="flex items-center gap-2.5 text-[var(--ek-success)]">
                <CheckCircle2 size={20} aria-hidden="true" />
                <h3 className="font-display text-[19px] font-semibold text-[var(--ek-ink)]">
                  Vault registered
                </h3>
              </div>
              <TransactionReview
                title="Active vault details"
                rows={[
                  { label: "Vault address", value: vaultState.vault.vaultAddress, mono: true },
                  { label: "Factory address", value: vaultState.vault.factoryAddress, mono: true },
                  { label: "Confidential token", value: vaultState.vault.tokenAddress, mono: true },
                  { label: "Status", value: vaultState.vault.status },
                  { label: "Reserve ratio", value: `${(vaultState.vault.reserveBps / 100).toFixed(0)}%` },
                ]}
              />
              <div className="flex flex-wrap gap-2.5">
                <Button size="sm" onClick={() => onNavigate("/app/dashboard")}>
                  Return to overview
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onNavigate("/app/settings")}>
                  Vault settings
                </Button>
              </div>
            </section>
          ) : (
            <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-8 space-y-6">
              <div className="flex items-center gap-3 border-b border-[var(--ek-border)] pb-4 text-[13px] font-medium">
                {[
                  { n: 1, label: "Introduction" },
                  { n: 2, label: "Configure" },
                  { n: 3, label: "Review & approve" },
                ].map((s) => (
                  <span
                    key={s.n}
                    className={`rounded-full px-3 py-1 ${
                      step === s.n
                        ? "bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]"
                        : "text-[var(--ek-ink-muted)]"
                    }`}
                  >
                    {s.n}. {s.label}
                  </span>
                ))}
              </div>

              {validationError && <InlineError message={validationError} onDismiss={() => setValidationError(null)} />}

              {step === 1 && (
                <div className="space-y-4 max-w-[660px]">
                  <h3 className="font-display text-[22px] font-semibold text-[var(--ek-ink)]">
                    Deploy an isolated vault owned solely by your wallet
                  </h3>
                  <p className="text-[15px] leading-[1.7] text-[var(--ek-ink-secondary)]">
                    The M7 VaultFactory deploys a dedicated, non-upgradeable FamilyVault contract enforcing a
                    confidential cUSDCMock reserve split, encrypted beneficiary shares, and a 900-second expiry cap on
                    relayed check-in signatures.
                  </p>
                  <WalletApprovalNotice text="No transaction is sent until you review the parameters and explicitly click Create FamilyVault in MetaMask." />
                  <Button onClick={() => setStep(2)}>
                    Configure vault <ArrowRight size={16} aria-hidden="true" />
                  </Button>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-5 max-w-[540px]">
                  <label className="block">
                    <span className="text-[13.5px] font-semibold text-[var(--ek-ink)]">
                      Protected reserve percentage ({RESERVE_MIN_PERCENT}%–{RESERVE_MAX_PERCENT}%)
                    </span>
                    <input
                      type="number"
                      min={RESERVE_MIN_PERCENT}
                      max={RESERVE_MAX_PERCENT}
                      value={reservePercent}
                      onChange={(e) => setReservePercent(Number(e.target.value))}
                      className="mt-1.5 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-bg)] px-3.5 py-2.5 font-mono-tech text-[14px] text-[var(--ek-ink)]"
                    />
                    <span className="mt-1 block text-[12px] text-[var(--ek-ink-muted)]">
                      Default 70%. Future deposits split {reservePercent}% Protected / {100 - reservePercent}% Available.
                    </span>
                  </label>

                  <label className="block">
                    <span className="text-[13.5px] font-semibold text-[var(--ek-ink)]">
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

                  <label className="block">
                    <span className="text-[13.5px] font-semibold text-[var(--ek-ink)]">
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

                  <div className="flex flex-wrap gap-2.5 pt-2">
                    <Button variant="secondary" onClick={() => setStep(1)}>
                      <ArrowLeft size={15} aria-hidden="true" /> Back
                    </Button>
                    <Button onClick={() => void validateAndReview()}>
                      Review transaction <ArrowRight size={16} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-5">
                  <TransactionReview
                    title={`VaultFactory.${preparedReview?.functionName ?? "createVault"} transaction summary`}
                    rows={[
                      { label: "Owner wallet", value: activeWallet || "Not connected", mono: true },
                      { label: "Network", value: "BNB Smart Chain Testnet (Chain ID 97)" },
                      { label: "M7 VaultFactory", value: CURRENT_VAULT_FACTORY_ADDRESS, mono: true },
                      { label: "Function", value: preparedReview?.functionName ?? "Unavailable", mono: true },
                      { label: "Selector", value: preparedReview?.selector ?? "Unavailable", mono: true },
                      { label: "Value", value: "0 wei", mono: true },
                      { label: "Confidential token (cUSDCMock)", value: CUSDC_MOCK_ADDRESS, mono: true },
                      { label: "Pre-flight status", value: preflightOk ? "Verified" : "Verification required" },
                      { label: "Reserve ratio", value: `${reservePercent}% (${reservePercent * 100} BPS)` },
                      { label: "Check-in interval", value: `${intervalDays} days` },
                      { label: "Grace period", value: `${graceDays} days` },
                      { label: "Calldata", value: preparedReview?.data ?? "Unavailable", mono: true },
                      {
                        label: "Estimated gas",
                        value: gasEstimate !== null ? gasEstimate.toLocaleString() : "Unavailable",
                        mono: true,
                      },
                    ]}
                  />

                  <WalletApprovalNotice
                    text={`Clicking Create FamilyVault will prompt MetaMask to review and sign the exact ${preparedReview?.functionName ?? "vault creation"} transaction. Everkeep never signs silently.`}
                  />

                  <TransactionStatusBanner tx={txState} />

                  <div className="flex flex-wrap gap-2.5">
                    <Button variant="secondary" onClick={() => setStep(2)} disabled={txBusy}>
                      <ArrowLeft size={15} aria-hidden="true" /> Edit settings
                    </Button>
                    <Button
                      onClick={() => void handleCreateVault()}
                      disabled={!preflightOk || wrongNetwork || txBusy}
                    >
                      Create FamilyVault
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
