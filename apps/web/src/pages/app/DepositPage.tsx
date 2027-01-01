import { ArrowDownToLine, Eye, EyeOff, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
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
  encodeConfidentialTransferAndCall,
  parseDepositAcceptedReceipt,
  parseTokenAmountToRaw,
  UNDERLYING_USDC_MOCK_ADDRESS,
} from "../../lib/contracts/abiEncoding";
import { BSC_TESTNET_CHAIN_ID, CUSDC_MOCK_ADDRESS } from "../../lib/contracts/constants";
import {
  createSubmissionGuard,
  INITIAL_TX_STATE,
  submitMetaMaskTransaction,
  waitForTransactionReceipt,
  type TxLifecycleState,
} from "../../lib/contracts/txLifecycle";
import {
  decryptOwnerCusdcBalance,
  defaultBalanceDecryptor,
  encryptDepositAmount,
  formatConfidentialAmount,
  maskBalanceValue,
  readOwnerCusdcBalanceHandle,
  type DecryptedOwnerTokenBalance,
  type OwnerCusdcHandleState,
} from "../../lib/fhe/confidentialBalance";
import { detectMetaMaskProvider, normalizeAddress } from "../../lib/wallet";

interface DepositPageProps {
  onNavigate: (path: string) => void;
}

interface PreparedDeposit {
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

export function DepositPage({ onNavigate }: DepositPageProps) {
  const { user, walletAddress, chainId, status, switchNetwork } = useAuth();
  const activeWallet = user?.walletAddress ?? walletAddress;
  const normalizedOwner = normalizeAddress(activeWallet);
  const vaultState = useVault(activeWallet, status === "authenticated");
  const vault = vaultState.vault;

  const balance = useConfidentialBalance(vault?.vaultAddress ?? null, activeWallet, defaultBalanceDecryptor);

  const [amount, setAmount] = useState("");
  const [ownerHandleState, setOwnerHandleState] = useState<OwnerCusdcHandleState | null>(null);
  const [ownerHandleError, setOwnerHandleError] = useState<string | null>(null);
  const [ownerHandleLoading, setOwnerHandleLoading] = useState(false);

  const [ownerBalance, setOwnerBalance] = useState<DecryptedOwnerTokenBalance | null>(null);
  const [ownerBalanceHidden, setOwnerBalanceHidden] = useState(true);
  const [ownerBalanceDecrypting, setOwnerBalanceDecrypting] = useState(false);
  const [ownerBalanceError, setOwnerBalanceError] = useState<string | null>(null);

  const [encrypting, setEncrypting] = useState(false);
  const [prepared, setPrepared] = useState<PreparedDeposit | null>(null);
  const [tx, setTx] = useState<TxLifecycleState>(INITIAL_TX_STATE);
  const [error, setError] = useState<string | null>(null);

  const generationRef = useRef(0);
  const ownerDecryptAbortRef = useRef<AbortController | null>(null);
  const guardRef = useRef(createSubmissionGuard());

  const fheReady = defaultBalanceDecryptor.isAvailable();
  const wrongNetwork = chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID;
  const vaultActive = vault?.status === "active";
  const reservePercent = vault ? Math.round(vault.reserveBps / 100) : 70;
  const availablePercent = 100 - reservePercent;

  // Invalidate prepared encrypted payload and in-memory owner balance immediately on wallet, chain, or vault change.
  useEffect(() => {
    generationRef.current += 1;
    ownerDecryptAbortRef.current?.abort();
    ownerDecryptAbortRef.current = null;
    setPrepared(null);
    setEncrypting(false);
    setError(null);
    setOwnerBalance(null);
    setOwnerBalanceHidden(true);
    setOwnerBalanceDecrypting(false);
    setOwnerBalanceError(null);
    return () => {
      ownerDecryptAbortRef.current?.abort();
    };
  }, [activeWallet, chainId, vault?.vaultAddress]);

  const handleToggleOwnerBalance = useCallback(async () => {
    if (ownerBalance) {
      // Clear decrypted plaintext immediately so re-revealing requires a fresh
      // MetaMask EIP-712 signature and relayer decryption.
      ownerDecryptAbortRef.current?.abort();
      ownerDecryptAbortRef.current = null;
      setOwnerBalance(null);
      setOwnerBalanceHidden(true);
      setOwnerBalanceError(null);
      return;
    }

    const ethereum = detectMetaMaskProvider();
    if (!ethereum || !normalizedOwner) {
      setOwnerBalanceError("Connect MetaMask on BNB Smart Chain Testnet (Chain ID 97) to decrypt your balance.");
      return;
    }
    if (wrongNetwork) {
      setOwnerBalanceError("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) before decrypting.");
      return;
    }

    ownerDecryptAbortRef.current?.abort();
    const controller = new AbortController();
    ownerDecryptAbortRef.current = controller;
    const gen = generationRef.current;

    setOwnerBalance(null);
    setOwnerBalanceHidden(true);
    setOwnerBalanceDecrypting(true);
    setOwnerBalanceError(null);

    try {
      const result = await decryptOwnerCusdcBalance({
        ethereum,
        ownerAddress: normalizedOwner,
        tokenAddress: CUSDC_MOCK_ADDRESS,
        signal: controller.signal,
      });
      if (controller.signal.aborted || generationRef.current !== gen) return;
      setOwnerBalance(result);
      setOwnerBalanceHidden(false);
    } catch (err) {
      if (controller.signal.aborted || generationRef.current !== gen) return;
      setOwnerBalance(null);
      setOwnerBalanceHidden(true);
      const msg = err instanceof Error ? err.message : "";
      const lower = msg.toLowerCase();
      if (msg.includes("CHAIN_MISMATCH")) {
        setOwnerBalanceError("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) before decrypting.");
      } else if (msg.includes("UNAUTHORIZED") || msg.includes("ACL") || msg.includes("NotEntitled")) {
        setOwnerBalanceError("Connected wallet is not authorized to decrypt this cUSDCMock balance.");
      } else if (lower.includes("reject") || lower.includes("denied") || msg.includes("4001")) {
        setOwnerBalanceError("Decryption signature was rejected in MetaMask.");
      } else {
        setOwnerBalanceError("Unable to decrypt your cUSDCMock balance right now.");
      }
    } finally {
      if (generationRef.current === gen) {
        setOwnerBalanceDecrypting(false);
      }
    }
  }, [normalizedOwner, ownerBalance, wrongNetwork]);

  const refreshOwnerHandle = useCallback(async () => {
    const ethereum = detectMetaMaskProvider();
    if (!ethereum || !normalizedOwner || wrongNetwork) {
      setOwnerHandleState(null);
      setOwnerHandleError(null);
      return;
    }

    const gen = generationRef.current;
    setOwnerHandleLoading(true);
    setOwnerHandleError(null);
    try {
      const state = await readOwnerCusdcBalanceHandle(ethereum, normalizedOwner, CUSDC_MOCK_ADDRESS);
      if (generationRef.current !== gen) return;
      setOwnerHandleState(state);
    } catch {
      if (generationRef.current !== gen) return;
      setOwnerHandleError("Unable to read your encrypted cUSDCMock balance handle right now.");
    } finally {
      if (generationRef.current === gen) {
        setOwnerHandleLoading(false);
      }
    }
  }, [normalizedOwner, wrongNetwork]);

  useEffect(() => {
    void refreshOwnerHandle();
  }, [refreshOwnerHandle]);

  const handlePrepareDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setTx(INITIAL_TX_STATE);

    if (!vault || !vaultActive) {
      setError("Your FamilyVault must be Active before accepting confidential deposits.");
      return;
    }
    if (vault.depositsPaused) {
      setError("Deposits are currently paused on this FamilyVault.");
      return;
    }
    if (wrongNetwork) {
      setError("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) before depositing.");
      return;
    }
    if (!normalizedOwner) {
      setError("Connect the vault owner wallet in MetaMask before depositing.");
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
      setError(err instanceof Error ? err.message : "Enter a valid deposit amount.");
      return;
    }

    const gen = generationRef.current;
    setEncrypting(true);
    setPrepared(null);

    try {
      const enc = await encryptDepositAmount({
        ethereum,
        ownerAddress: normalizedOwner,
        amountRaw,
        tokenAddress: CUSDC_MOCK_ADDRESS,
      });
      if (generationRef.current !== gen) return;

      const data = encodeConfidentialTransferAndCall(vault.vaultAddress, enc.handle, enc.inputProof, "0x");
      setPrepared({
        amountDisplay: amount.trim(),
        ownerAddress: normalizedOwner,
        vaultAddress: vault.vaultAddress,
        handle: enc.handle,
        data,
      });
    } catch (err) {
      if (generationRef.current !== gen) return;
      const msg = err instanceof Error ? err.message : "Failed to encrypt confidential deposit.";
      setError(msg.replace(/^(CHAIN_MISMATCH|UNAUTHORIZED):\s*/, ""));
    } finally {
      if (generationRef.current === gen) {
        setEncrypting(false);
      }
    }
  };

  const handleSubmitDeposit = async () => {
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
        to: CUSDC_MOCK_ADDRESS,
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
          errorMessage: "Deposit transaction is still pending confirmation. Check BscScan before retrying.",
        });
        return;
      }

      const accepted = parseDepositAcceptedReceipt(
        { ...waitResult.receipt, from: prepared.ownerAddress },
        CUSDC_MOCK_ADDRESS,
        prepared.vaultAddress,
        prepared.ownerAddress,
      );
      if (!accepted) {
        setTx({
          stage: "failed",
          txHash,
          errorMessage: "Transaction did not emit a valid DepositAccepted event from your FamilyVault.",
        });
        return;
      }

      setTx({ stage: "confirmed", txHash, errorMessage: null });
      setPrepared(null);
      setAmount("");
      void refreshOwnerHandle();
    } catch (err) {
      if (generationRef.current !== gen) return;
      const msg = err instanceof Error ? err.message : "Confidential deposit was not submitted.";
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
    <AppLayout title="Funds" currentPath="/app/deposit" onNavigate={onNavigate}>
      <AppPageContainer
        title="Funds"
        subtitle="Add Vault dollars (testnet) to your family vault. Testnet mode — mock assets have no real monetary value."
      >
        <div className="space-y-6 max-w-[760px]">
          <FundsTabs active="deposit" onNavigate={onNavigate} />
          {wrongNetwork && <NetworkMismatchNotice chainId={chainId} onSwitch={() => void switchNetwork()} />}

          {!vaultState.loading && !vault ? (
            <EmptyState
              icon={<ArrowDownToLine size={22} aria-hidden="true" />}
              title="No active FamilyVault found"
              description="Create and activate a FamilyVault before funding it with cUSDCMock."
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
                    <h3 className="text-[16px] font-semibold text-[var(--ek-ink)]">Your wallet cUSDCMock balance</h3>
                    <p className="mt-1 text-[13px] text-[var(--ek-ink-muted)]">
                      Spendable ERC-7984 token balance held by your connected owner wallet (separate from FamilyVault
                      balances).
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleToggleOwnerBalance()}
                    disabled={!fheReady || wrongNetwork || ownerBalanceDecrypting}
                  >
                    {ownerBalance && !ownerBalanceHidden ? (
                      <>
                        <EyeOff size={15} className="mr-1.5" aria-hidden="true" />
                        Hide balance
                      </>
                    ) : (
                      <>
                        <Eye size={15} className="mr-1.5" aria-hidden="true" />
                        {ownerBalanceDecrypting ? "Decrypting..." : "Decrypt wallet balance"}
                      </>
                    )}
                  </Button>
                </div>

                <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[12px] text-[var(--ek-ink-muted)]">Owner spendable cUSDCMock</div>
                    <div className="mt-1 font-mono-tech text-[19px] font-semibold text-[var(--ek-ink)]">
                      {ownerBalance && !ownerBalanceHidden
                        ? `${formatConfidentialAmount(ownerBalance.balanceRaw, ownerBalance.decimals)} cUSDCMock`
                        : maskBalanceValue()}
                    </div>
                  </div>
                  <div className="text-[12px] font-mono-tech text-[var(--ek-ink-muted)]">
                    {ownerHandleLoading
                      ? "Reading handle..."
                      : ownerHandleState
                        ? ownerHandleState.isZero
                          ? "Handle: 0x0000...0000"
                          : `Handle: ${truncateHandle(ownerHandleState.handle)}`
                        : "Handle unavailable"}
                  </div>
                </div>

                {ownerBalanceError && <InlineError message={ownerBalanceError} />}
              </section>

              <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-8 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[16px] font-semibold text-[var(--ek-ink)]">Confidential vault balances</h3>
                    <p className="mt-1 text-[13px] text-[var(--ek-ink-muted)]">
                      On-chain reserve split: {reservePercent}% Protected / {availablePercent}% Available. Decrypted
                      strictly inside your browser.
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
                    <div className="text-[12px] text-[var(--ek-ink-muted)]">Protected ({reservePercent}%)</div>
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
                  title="Approved funding route"
                  rows={[
                    { label: "Confidential token (required)", value: `cUSDCMock (${CUSDC_MOCK_ADDRESS})`, mono: true },
                    { label: "Underlying token (not direct)", value: `USDCMock (${UNDERLYING_USDC_MOCK_ADDRESS})`, mono: true },
                    { label: "Callback method", value: "confidentialTransferAndCall", mono: true },
                    { label: "Destination vault", value: vault?.vaultAddress ?? "Unavailable", mono: true },
                    {
                      label: "Your cUSDCMock balance handle",
                      value: ownerHandleLoading
                        ? "Checking Chain 97..."
                        : ownerHandleState
                          ? ownerHandleState.isZero
                            ? "Empty (0x0000...0000)"
                            : `Initialized (${truncateHandle(ownerHandleState.handle)})`
                          : "Unavailable",
                      mono: true,
                    },
                  ]}
                />

                {ownerHandleError && (
                  <div className="flex items-center justify-between gap-2 text-[12.5px] text-[var(--ek-warning)]">
                    <span>{ownerHandleError}</span>
                    <button
                      type="button"
                      onClick={() => void refreshOwnerHandle()}
                      className="inline-flex items-center gap-1 underline"
                    >
                      <RefreshCw size={12} aria-hidden="true" /> Retry
                    </button>
                  </div>
                )}

                {vault && !vaultActive && (
                  <div className="rounded-2xl border border-[var(--ek-primary)]/25 bg-[var(--ek-primary-soft)] p-5 space-y-3">
                    <h4 className="text-[14.5px] font-semibold text-[var(--ek-ink)]">
                      Activate your vault before adding money
                    </h4>
                    <p className="text-[13.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
                      First confirm your beneficiaries and activate your vault. Once active, you can add and withdraw
                      Vault dollars (testnet) anytime.
                    </p>
                    <Button size="sm" onClick={() => onNavigate("/app/beneficiaries")}>
                      Go to beneficiaries
                    </Button>
                  </div>
                )}

                {vault?.depositsPaused && (
                  <InlineError
                    title="Deposits are paused"
                    message="Your vault currently pauses callback deposits. Unpause deposits in Settings before funding."
                  />
                )}

                {error && <InlineError message={error} onDismiss={() => setError(null)} />}
                <TransactionStatusBanner tx={tx} />

                <form onSubmit={(e) => void handlePrepareDeposit(e)} className="space-y-4">
                  <label className="block">
                    <span className="text-[13.5px] font-semibold text-[var(--ek-ink)]">
                      Deposit amount (cUSDCMock, 6 decimals)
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
                      Plaintext amounts are encrypted in your browser with Zama FHE and never sent to the backend,
                      logged, or stored in browser storage.
                    </span>
                  </label>

                  <Button
                    type="submit"
                    disabled={
                      !fheReady ||
                      wrongNetwork ||
                      !vaultActive ||
                      Boolean(vault?.depositsPaused) ||
                      encrypting ||
                      tx.stage === "awaiting_wallet_confirmation" ||
                      tx.stage === "submitted"
                    }
                  >
                    <Lock size={15} className="mr-1.5" aria-hidden="true" />
                    {encrypting ? "Encrypting with Zama FHE..." : "Encrypt & review deposit"}
                  </Button>
                </form>

                {prepared && (
                  <div className="space-y-4 rounded-2xl border border-[var(--ek-primary)]/30 bg-[var(--ek-bg)] p-5">
                    <TransactionReview
                      title="Review encrypted deposit transaction"
                      rows={[
                        { label: "Action", value: "Add Vault dollars (testnet)" },
                        { label: "Network", value: "BNB Testnet" },
                        { label: "Amount (local preview only)", value: `${prepared.amountDisplay} Vault dollars (testnet)` },
                        { label: "Destination vault", value: prepared.vaultAddress, mono: true },
                      ]}
                      technicalRows={[
                        { label: "Contract", value: `cUSDCMock (${CUSDC_MOCK_ADDRESS})`, mono: true },
                        { label: "Function", value: "confidentialTransferAndCall(address,bytes32,bytes,bytes)", mono: true },
                        { label: "Encrypted handle", value: truncateHandle(prepared.handle), mono: true },
                        { label: "Callback data", value: "0x (empty)", mono: true },
                        { label: "BNB value", value: "0 tBNB" },
                      ]}
                    />
                    <WalletApprovalNotice text="Submitting will open MetaMask for your manual approval. Everkeep will never substitute an unencrypted USDCMock transfer." />
                    <div className="flex flex-wrap gap-3">
                      <Button
                        type="button"
                        onClick={() => void handleSubmitDeposit()}
                        disabled={
                          wrongNetwork ||
                          tx.stage === "awaiting_wallet_confirmation" ||
                          tx.stage === "submitted"
                        }
                      >
                        <ShieldCheck size={15} className="mr-1.5" aria-hidden="true" />
                        Approve deposit in MetaMask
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
