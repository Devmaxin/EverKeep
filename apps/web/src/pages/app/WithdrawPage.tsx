import { ArrowUpFromLine, Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AppLayout } from "../../components/app/AppLayout";
import { AppPageContainer } from "../../components/app/AppPageContainer";
import { Button } from "../../components/ui/Button";
import { EmptyState, InlineError } from "../../components/ui/Feedback";
import {
  NetworkMismatchNotice,
  TransactionReview,
  TransactionStatusBanner,
  WalletApprovalNotice,
} from "../../components/vault/TransactionUI";
import { FundsTabs } from "../../components/vault/FundsTabs";
import { useAuth } from "../../context/AuthContext";
import { useConfidentialBalance } from "../../hooks/useConfidentialBalance";
import { useVault } from "../../hooks/useVault";
import {
  encodeWithdrawAvailableCalldata,
  parseAvailableWithdrawnReceipt,
  parseTokenAmountToRaw,
  validateWithdrawalAgainstAvailable,
} from "../../lib/contracts/abiEncoding";
import { BSC_TESTNET_CHAIN_ID } from "../../lib/contracts/constants";
import {
  createSubmissionGuard,
  INITIAL_TX_STATE,
  submitMetaMaskTransaction,
  waitForTransactionReceipt,
  type TxLifecycleState,
} from "../../lib/contracts/txLifecycle";
import {
  defaultBalanceDecryptor,
  encryptWithdrawalAmount,
} from "../../lib/fhe/confidentialBalance";
import { detectMetaMaskProvider, normalizeAddress } from "../../lib/wallet";

interface WithdrawPageProps {
  onNavigate: (path: string) => void;
}

interface PreparedWithdrawal {
  amountDisplay: string;
  ownerAddress: string;
  vaultAddress: string;
  handle: string;
  data: string;
}

function truncateHandle(handle: string): string {
  if (handle.length <= 18) return handle;
  return `${handle.slice(0, 10)}...${handle.slice(-8)}`;
}

export function WithdrawPage({ onNavigate }: WithdrawPageProps) {
  const { user, walletAddress, chainId, status, switchNetwork } = useAuth();
  const activeWallet = user?.walletAddress ?? walletAddress;
  const normalizedOwner = normalizeAddress(activeWallet);
  const vaultState = useVault(activeWallet, status === "authenticated");
  const vault = vaultState.vault;

  const balance = useConfidentialBalance(vault?.vaultAddress ?? null, activeWallet, defaultBalanceDecryptor);

  const [amount, setAmount] = useState("");
  const [encrypting, setEncrypting] = useState(false);
  const [prepared, setPrepared] = useState<PreparedWithdrawal | null>(null);
  const [tx, setTx] = useState<TxLifecycleState>(INITIAL_TX_STATE);
  const [error, setError] = useState<string | null>(null);

  const generationRef = useRef(0);
  const guardRef = useRef(createSubmissionGuard());

  const fheReady = defaultBalanceDecryptor.isAvailable();
  const wrongNetwork = chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID;
  const vaultActive = vault?.status === "active";
  const reservePercent = vault ? Math.round(vault.reserveBps / 100) : 70;
  const availablePercent = 100 - reservePercent;

  // Invalidate prepared encrypted payload immediately if wallet, chain, or vault changes.
  useEffect(() => {
    generationRef.current += 1;
    setPrepared(null);
    setEncrypting(false);
    setError(null);
  }, [activeWallet, chainId, vault?.vaultAddress]);

  const handlePrepareWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setTx(INITIAL_TX_STATE);

    if (!vault || !vaultActive) {
      setError("Your FamilyVault must be Active before withdrawing available funds.");
      return;
    }
    if (vault.withdrawalsPaused) {
      setError("Withdrawals are currently paused on this FamilyVault.");
      return;
    }
    if (wrongNetwork) {
      setError("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) before withdrawing.");
      return;
    }
    if (!normalizedOwner) {
      setError("Connect the vault owner wallet in MetaMask before withdrawing.");
      return;
    }

    const ethereum = detectMetaMaskProvider();
    if (!ethereum) {
      setError("MetaMask wallet provider not detected.");
      return;
    }

    let amountRaw: bigint;
    try {
      amountRaw = parseTokenAmountToRaw(amount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enter a valid withdrawal amount.");
      return;
    }

    const availCheck = validateWithdrawalAgainstAvailable(amountRaw, balance.availableRaw);
    if (!availCheck.ok) {
      setError(availCheck.error);
      return;
    }

    const gen = generationRef.current;
    setEncrypting(true);
    setPrepared(null);

    try {
      const enc = await encryptWithdrawalAmount({
        ethereum,
        vaultAddress: vault.vaultAddress,
        ownerAddress: normalizedOwner,
        amountRaw,
      });
      if (generationRef.current !== gen) return;

      const data = encodeWithdrawAvailableCalldata(enc.handle, enc.inputProof);
      setPrepared({
        amountDisplay: amount.trim(),
        ownerAddress: normalizedOwner,
        vaultAddress: vault.vaultAddress,
        handle: enc.handle,
        data,
      });
    } catch (err) {
      if (generationRef.current !== gen) return;
      const msg = err instanceof Error ? err.message : "Failed to encrypt confidential withdrawal.";
      setError(msg.replace(/^(CHAIN_MISMATCH|UNAUTHORIZED):\s*/, ""));
    } finally {
      if (generationRef.current === gen) {
        setEncrypting(false);
      }
    }
  };

  const handleSubmitWithdrawal = async () => {
    if (!prepared || !guardRef.current.tryAcquire()) return;
    const ethereum = detectMetaMaskProvider();
    if (!ethereum) {
      guardRef.current.release();
      setError("MetaMask wallet provider not detected.");
      return;
    }

    const gen = generationRef.current;
    setError(null);
    setTx({ stage: "awaiting_wallet_confirmation", txHash: null, errorMessage: null });

    try {
      const txHash = await submitMetaMaskTransaction(ethereum, {
        from: prepared.ownerAddress,
        to: prepared.vaultAddress,
        data: prepared.data,
        value: "0x0",
      });
      if (generationRef.current !== gen) return;

      setTx({ stage: "submitted", txHash, errorMessage: null });

      const waitResult = await waitForTransactionReceipt(ethereum, txHash, {
        maxAttempts: 20,
        intervalMs: 2_500,
      });
      if (generationRef.current !== gen) return;

      if (waitResult.status === "timeout") {
        setTx({
          stage: "reconciliation_pending",
          txHash,
          errorMessage: "Withdrawal transaction is still pending confirmation. Check BscScan before retrying.",
        });
        return;
      }

      const confirmed = parseAvailableWithdrawnReceipt(
        { ...waitResult.receipt, from: prepared.ownerAddress },
        prepared.vaultAddress,
        prepared.ownerAddress,
      );
      if (!confirmed) {
        setTx({
          stage: "failed",
          txHash,
          errorMessage: "Transaction did not emit a valid AvailableWithdrawn event from your FamilyVault.",
        });
        return;
      }

      setTx({ stage: "confirmed", txHash, errorMessage: null });
      setPrepared(null);
      setAmount("");

      // Refresh decrypted Protected / Available / Total balances to confirm reserve remained intact.
      if (balance.canDecrypt) {
        void balance.decrypt();
      }
    } catch (err) {
      if (generationRef.current !== gen) return;
      const msg = err instanceof Error ? err.message : "Confidential withdrawal was not submitted.";
      const rejected = msg.toLowerCase().includes("reject") || msg.toLowerCase().includes("denied");
      setTx({
        stage: rejected ? "rejected" : "failed",
        txHash: null,
        errorMessage: msg,
      });
    } finally {
      guardRef.current.release();
    }
  };

  return (
    <AppLayout title="Funds" currentPath="/app/withdraw" onNavigate={onNavigate}>
      <AppPageContainer
        title="Funds"
        subtitle="Withdraw from your Available to withdraw balance. Protected for family funds stay locked. Testnet mode — mock assets have no real monetary value."
      >
        <div className="space-y-6 max-w-[760px]">
          <FundsTabs active="withdraw" onNavigate={onNavigate} />
          {wrongNetwork && <NetworkMismatchNotice chainId={chainId} onSwitch={() => void switchNetwork()} />}

          {!vaultState.loading && !vault ? (
            <EmptyState
              icon={<ArrowUpFromLine size={22} aria-hidden="true" />}
              title="No active FamilyVault found"
              description="Withdrawals are available only after creating and funding a dedicated FamilyVault."
              action={
                <Button size="sm" onClick={() => onNavigate("/app/setup")}>
                  Go to vault setup
                </Button>
              }
            />
          ) : (
            <>
              <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-8 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[16px] font-semibold text-[var(--ek-ink)]">Confidential vault balances</h3>
                    <p className="mt-1 text-[13px] text-[var(--ek-ink-muted)]">
                      Only the Available ({availablePercent}%) bucket can be withdrawn. Protected ({reservePercent}%)
                      reserve funds are unreachable on-chain.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={balance.toggleVisibility}
                    disabled={!balance.canDecrypt || wrongNetwork || balance.status === "decrypting"}
                  >
                    {balance.status === "decrypted" ? (
                      <>
                        <EyeOff size={15} className="mr-1.5" aria-hidden="true" />
                        Hide balances
                      </>
                    ) : (
                      <>
                        <Eye size={15} className="mr-1.5" aria-hidden="true" />
                        {balance.status === "decrypting" ? "Decrypting..." : "Decrypt balances"}
                      </>
                    )}
                  </Button>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4">
                    <div className="text-[12px] text-[var(--ek-ink-muted)]">Protected ({reservePercent}%) — Locked</div>
                    <div className="mt-1 font-mono-tech text-[17px] font-semibold text-[var(--ek-ink)]">
                      {balance.protectedDisplay}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4">
                    <div className="text-[12px] text-[var(--ek-ink-muted)]">Available ({availablePercent}%)</div>
                    <div className="mt-1 font-mono-tech text-[17px] font-semibold text-[var(--ek-ink)]">
                      {balance.availableDisplay}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4">
                    <div className="text-[12px] text-[var(--ek-ink-muted)]">Total vault balance</div>
                    <div className="mt-1 font-mono-tech text-[17px] font-semibold text-[var(--ek-ink)]">
                      {balance.totalDisplay}
                    </div>
                  </div>
                </div>

                {balance.errorMessage && <InlineError message={balance.errorMessage} />}
              </section>

              <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-8 space-y-6">
                <TransactionReview
                  title="Withdrawal contract interface"
                  rows={[
                    { label: "Contract method", value: "withdrawAvailable(bytes32,bytes)", mono: true },
                    { label: "FamilyVault contract", value: vault?.vaultAddress ?? "Unavailable", mono: true },
                    { label: "Recipient (immutable owner)", value: activeWallet ?? "Unavailable", mono: true },
                    { label: "Protected reserve", value: `${reservePercent}% unreachable on-chain` },
                  ]}
                />

                {vault && !vaultActive && (
                  <InlineError
                    title="Vault is not active"
                    message="Your FamilyVault must be Active before withdrawing available funds."
                  />
                )}

                {vault?.withdrawalsPaused && (
                  <InlineError
                    title="Withdrawals are paused"
                    message="Your vault currently pauses owner withdrawals. Unpause withdrawals in Settings to proceed."
                  />
                )}

                {error && <InlineError message={error} onDismiss={() => setError(null)} />}
                <TransactionStatusBanner tx={tx} />

                <form onSubmit={(e) => void handlePrepareWithdrawal(e)} className="space-y-4">
                  <label className="block">
                    <span className="text-[13.5px] font-semibold text-[var(--ek-ink)]">
                      Withdrawal amount (cUSDCMock, 6 decimals)
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => {
                        setAmount(e.target.value);
                        setPrepared(null);
                      }}
                      placeholder="0.00"
                      className="mt-1.5 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-bg)] px-3.5 py-2.5 font-mono-tech text-[15px] text-[var(--ek-ink)]"
                    />
                    <span className="mt-1 block text-[12px] text-[var(--ek-ink-muted)]">
                      Plaintext withdrawal amounts are encrypted in your browser with Zama FHE and never sent to the
                      backend, logged, or stored. On-chain encrypted clamping sends 0 if the amount exceeds your
                      Available bucket.
                    </span>
                  </label>

                  <Button
                    type="submit"
                    disabled={
                      !fheReady ||
                      wrongNetwork ||
                      !vaultActive ||
                      Boolean(vault?.withdrawalsPaused) ||
                      encrypting ||
                      tx.stage === "awaiting_wallet_confirmation" ||
                      tx.stage === "submitted"
                    }
                  >
                    <Lock size={15} className="mr-1.5" aria-hidden="true" />
                    {encrypting ? "Encrypting with Zama FHE..." : "Encrypt & review withdrawal"}
                  </Button>
                </form>

                {prepared && (
                  <div className="space-y-4 rounded-2xl border border-[var(--ek-primary)]/30 bg-[var(--ek-bg)] p-5">
                    <TransactionReview
                      title="Review encrypted withdrawal transaction"
                      rows={[
                        { label: "Action", value: "Withdraw available funds" },
                        { label: "Network", value: "BNB Testnet" },
                        { label: "Amount (local preview only)", value: `${prepared.amountDisplay} Vault dollars (testnet)` },
                        { label: "Recipient (owner)", value: prepared.ownerAddress, mono: true },
                      ]}
                      technicalRows={[
                        { label: "Contract", value: `FamilyVault (${prepared.vaultAddress})`, mono: true },
                        { label: "Function", value: "withdrawAvailable(bytes32,bytes)", mono: true },
                        { label: "Encrypted handle", value: truncateHandle(prepared.handle), mono: true },
                        { label: "BNB value", value: "0 tBNB" },
                      ]}
                    />
                    <WalletApprovalNotice text="Submitting will open MetaMask for your manual approval. Your Protected reserve cannot be touched by withdrawAvailable()." />
                    <div className="flex flex-wrap gap-3">
                      <Button
                        type="button"
                        onClick={() => void handleSubmitWithdrawal()}
                        disabled={
                          wrongNetwork ||
                          tx.stage === "awaiting_wallet_confirmation" ||
                          tx.stage === "submitted"
                        }
                      >
                        <ShieldCheck size={15} className="mr-1.5" aria-hidden="true" />
                        Approve withdrawal in MetaMask
                      </Button>
                      <Button type="button" variant="secondary" onClick={() => setPrepared(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </AppPageContainer>
    </AppLayout>
  );
}
