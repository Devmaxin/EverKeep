import { CheckCircle2, ExternalLink, Eye, EyeOff, Lock, ShieldAlert, Wallet } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Footer } from "../components/Footer";
import { PageHero } from "../components/PageHero";
import { Button } from "../components/ui/Button";
import { InlineError } from "../components/ui/Feedback";
import {
  isValidVaultAddress,
  readBeneficiaryVaultInspection,
  verifyBeneficiarySlot,
  type BeneficiaryVaultInspection,
} from "../lib/contracts/beneficiaryInspection";
import {
  BSC_TESTNET_CHAIN_ID,
  explorerAddressUrl,
} from "../lib/contracts/constants";
import { formatTimestamp } from "../lib/dashboard/status";
import {
  decryptOwnerCusdcBalance,
  formatConfidentialAmount,
  maskBalanceValue,
  type DecryptedOwnerTokenBalance,
} from "../lib/fhe/confidentialBalance";
import {
  connectMetaMask,
  getChainId,
  getConnectedAccounts,
  normalizeAddress,
  parseChainId,
  switchToBscTestnet,
  truncateAddress,
} from "../lib/wallet";
import { getActiveWalletProvider } from "../lib/walletConnect";

interface BeneficiaryInspectPageProps {
  onNavigate: (path: string) => void;
}

export function BeneficiaryInspectPage({ onNavigate }: BeneficiaryInspectPageProps) {
  const [vaultInput, setVaultInput] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspection, setInspection] = useState<BeneficiaryVaultInspection | null>(null);

  const [connectedWallet, setConnectedWallet] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const [balance, setBalance] = useState<DecryptedOwnerTokenBalance | null>(null);
  const [balanceHidden, setBalanceHidden] = useState(true);
  const [decrypting, setDecrypting] = useState(false);
  const [decryptError, setDecryptError] = useState<string | null>(null);

  const generationRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const clearBalanceState = useCallback(() => {
    generationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setBalance(null);
    setBalanceHidden(true);
    setDecrypting(false);
    setDecryptError(null);
  }, []);

  // Read-only initial wallet detection (never prompts MetaMask automatically).
  useEffect(() => {
    const provider = getActiveWalletProvider();
    if (!provider) return;

    let mounted = true;
    Promise.all([getConnectedAccounts(provider), getChainId(provider)])
      .then(([accounts, cid]) => {
        if (!mounted) return;
        setConnectedWallet(accounts[0] ?? null);
        setChainId(cid);
      })
      .catch(() => {
        // Ignore read-only detection failures.
      });

    const onAccounts = (raw: unknown) => {
      const list = Array.isArray(raw) ? raw : [];
      const next = normalizeAddress(list[0]);
      setConnectedWallet(next);
      clearBalanceState();
    };
    const onChain = (raw: unknown) => {
      setChainId(parseChainId(raw));
      clearBalanceState();
    };

    provider.on?.("accountsChanged", onAccounts);
    provider.on?.("chainChanged", onChain);
    return () => {
      mounted = false;
      abortRef.current?.abort();
      provider.removeListener?.("accountsChanged", onAccounts);
      provider.removeListener?.("chainChanged", onChain);
    };
  }, [clearBalanceState]);

  const handleInspect = async (e: React.FormEvent) => {
    e.preventDefault();
    clearBalanceState();
    setInspectError(null);

    if (!isValidVaultAddress(vaultInput)) {
      setInspection(null);
      setInspectError("Enter a valid non-zero FamilyVault address (0x...).");
      return;
    }

    const gen = generationRef.current;
    setInspecting(true);
    try {
      const result = await readBeneficiaryVaultInspection(vaultInput);
      if (generationRef.current !== gen) return;
      setInspection(result);
    } catch (err) {
      if (generationRef.current !== gen) return;
      setInspection(null);
      setInspectError(err instanceof Error ? err.message : "Unable to inspect FamilyVault on Chain 97.");
    } finally {
      if (generationRef.current === gen) {
        setInspecting(false);
      }
    }
  };

  const handleConnectWallet = async () => {
    const provider = getActiveWalletProvider();
    if (!provider) {
      setWalletError("MetaMask was not detected in this browser.");
      return;
    }
    setWalletError(null);
    setConnecting(true);
    try {
      const { address, chainId: nextChain } = await connectMetaMask(provider);
      setConnectedWallet(address);
      setChainId(nextChain);
      clearBalanceState();
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Unable to connect MetaMask.");
    } finally {
      setConnecting(false);
    }
  };

  const handleSwitchChain = async () => {
    const provider = getActiveWalletProvider();
    if (!provider) return;
    setWalletError(null);
    try {
      await switchToBscTestnet(provider);
      const next = await getChainId(provider);
      setChainId(next);
      clearBalanceState();
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Unable to switch to BNB Smart Chain Testnet.");
    }
  };

  const wrongNetwork = chainId !== null && chainId !== BSC_TESTNET_CHAIN_ID;
  const slotCheck = inspection && connectedWallet ? verifyBeneficiarySlot(inspection, connectedWallet) : null;
  const canInspectFunds =
    Boolean(inspection) &&
    inspection?.status === "executed" &&
    Boolean(connectedWallet) &&
    !wrongNetwork &&
    Boolean(slotCheck?.isBeneficiary);

  const handleToggleBalance = async () => {
    if (balance) {
      // Clear decrypted plaintext immediately so re-revealing requires a fresh
      // MetaMask EIP-712 signature and relayer decryption.
      abortRef.current?.abort();
      abortRef.current = null;
      setBalance(null);
      setBalanceHidden(true);
      setDecryptError(null);
      return;
    }
    if (!canInspectFunds || !inspection || !connectedWallet) return;

    const provider = getActiveWalletProvider();
    if (!provider) {
      setDecryptError("MetaMask wallet provider not detected.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const gen = generationRef.current;

    setBalance(null);
    setBalanceHidden(true);
    setDecrypting(true);
    setDecryptError(null);

    try {
      const result = await decryptOwnerCusdcBalance({
        ethereum: provider,
        ownerAddress: connectedWallet,
        tokenAddress: inspection.tokenAddress,
        signal: controller.signal,
      });
      if (controller.signal.aborted || generationRef.current !== gen) return;
      setBalance(result);
      setBalanceHidden(false);
    } catch (err) {
      if (controller.signal.aborted || generationRef.current !== gen) return;
      setBalance(null);
      setBalanceHidden(true);
      const msg = err instanceof Error ? err.message : "";
      const lower = msg.toLowerCase();
      if (msg.includes("CHAIN_MISMATCH")) {
        setDecryptError("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) before decrypting.");
      } else if (msg.includes("ACL") || msg.includes("UNAUTHORIZED") || msg.includes("NotEntitled")) {
        setDecryptError(
          "Decryption was not authorized by the FHE ACL for this wallet and token handle. Confirm you are connected with the designated beneficiary wallet.",
        );
      } else if (lower.includes("reject") || lower.includes("denied") || msg.includes("4001")) {
        setDecryptError("Decryption signature was rejected in MetaMask.");
      } else {
        setDecryptError("Unable to decrypt your confidential cUSDCMock balance right now.");
      }
    } finally {
      if (generationRef.current === gen) {
        setDecrypting(false);
      }
    }
  };

  return (
    <div className="min-h-screen bg-[var(--ek-bg)] text-[var(--ek-ink)]">
      <PageHero
        eyebrow="Beneficiary inspection"
        title="Check your family inheritance."
        subtitle="Read-only verification on BNB Testnet. No Everkeep account is required. Testnet mode — mock assets have no real monetary value."
        onNavigate={onNavigate}
      />

      <main className="ek-container py-12 md:py-16 space-y-6 max-w-[780px]">
        {/* Step 1: Enter FamilyVault address */}
        <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-8 space-y-4">
          <div>
            <h2 className="font-display text-[19px] font-semibold text-[var(--ek-ink)]">
              1. Enter FamilyVault address
            </h2>
            <p className="mt-1 text-[13.5px] text-[var(--ek-ink-secondary)]">
              Reads <code className="font-mono-tech text-[12.5px]">owner()</code>,{" "}
              <code className="font-mono-tech text-[12.5px]">token()</code>,{" "}
              <code className="font-mono-tech text-[12.5px]">status()</code>,{" "}
              <code className="font-mono-tech text-[12.5px]">beneficiaryCount()</code>, and{" "}
              <code className="font-mono-tech text-[12.5px]">deadline()</code> directly from Chain 97.
            </p>
          </div>

          <form onSubmit={(e) => void handleInspect(e)} className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={vaultInput}
              onChange={(e) => setVaultInput(e.target.value)}
              placeholder="0x... FamilyVault contract address"
              className="flex-1 rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-bg)] px-3.5 py-2.5 font-mono-tech text-[14px] text-[var(--ek-ink)]"
            />
            <Button type="submit" disabled={inspecting}>
              {inspecting ? "Inspecting..." : "Inspect vault"}
            </Button>
          </form>

          {inspectError && <InlineError message={inspectError} onDismiss={() => setInspectError(null)} />}
        </section>

        {/* Step 2: Succession status */}
        {inspection && (
          <section className="ek-panel-enter rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-8 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-[19px] font-semibold text-[var(--ek-ink)]">
                2. On-chain vault status
              </h2>
              <a
                href={explorerAddressUrl(inspection.vaultAddress)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono-tech text-[12.5px] text-[var(--ek-primary)] hover:underline"
              >
                View on BscScan <ExternalLink size={13} aria-hidden="true" />
              </a>
            </div>

            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-[13.5px]">
              <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5">
                <dt className="text-[var(--ek-ink-muted)]">FamilyVault address</dt>
                <dd className="mt-1 break-all font-mono-tech text-[12.5px] text-[var(--ek-ink)]">
                  {inspection.vaultAddress}
                </dd>
              </div>
              <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5">
                <dt className="text-[var(--ek-ink-muted)]">Succession status</dt>
                <dd className="mt-1 font-semibold capitalize text-[var(--ek-ink)]">{inspection.status}</dd>
              </div>
              <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5">
                <dt className="text-[var(--ek-ink-muted)]">Confirmed beneficiaries</dt>
                <dd className="mt-1 font-mono-tech font-semibold text-[var(--ek-ink)]">
                  {inspection.beneficiaryCount}
                </dd>
              </div>
              <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5">
                <dt className="text-[var(--ek-ink-muted)]">Inactivity deadline</dt>
                <dd className="mt-1 font-medium text-[var(--ek-ink)]">{formatTimestamp(inspection.deadline)}</dd>
              </div>
              <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5 sm:col-span-2">
                <dt className="text-[var(--ek-ink-muted)]">Confidential token</dt>
                <dd className="mt-1 break-all font-mono-tech text-[12.5px] text-[var(--ek-ink)]">
                  cUSDCMock ({inspection.tokenAddress})
                </dd>
              </div>
            </dl>

            {inspection.status !== "executed" && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--ek-warning)]/35 bg-[var(--ek-warning-soft)] p-4 text-[13.5px] leading-relaxed text-[var(--ek-warning)]">
                <ShieldAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                <p>
                  Succession has <strong>not yet executed</strong> for this FamilyVault. Inherited funds are not yet
                  available for inspection. Succession is triggered strictly by owner inactivity after the deadline and
                  grace period expire.
                </p>
              </div>
            )}
          </section>
        )}

        {/* Step 3: Beneficiary wallet connection & private decryption (only when Executed) */}
        {inspection?.status === "executed" && (
          <section className="ek-panel-enter rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-8 space-y-5">
            <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--ek-success)]/30 bg-[var(--ek-success-soft)] p-4 text-[13.5px] text-[var(--ek-success)]">
              <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
              <p>
                Succession has executed on-chain. Connect a beneficiary wallet in MetaMask (no Everkeep account
                required) to decrypt only your own received <strong>cUSDCMock</strong> balance.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-[19px] font-semibold text-[var(--ek-ink)]">
                  3. Verify wallet &amp; decrypt your balance
                </h2>
                <p className="mt-1 text-[13px] text-[var(--ek-ink-secondary)]">
                  {connectedWallet
                    ? `Connected: ${truncateAddress(connectedWallet, 10, 8)}`
                    : "No wallet connected yet."}
                </p>
              </div>
              {!connectedWallet ? (
                <Button size="sm" onClick={() => void handleConnectWallet()} disabled={connecting}>
                  <Wallet size={15} className="mr-1.5" aria-hidden="true" />
                  {connecting ? "Connecting..." : "Connect MetaMask"}
                </Button>
              ) : wrongNetwork ? (
                <Button size="sm" variant="secondary" onClick={() => void handleSwitchChain()}>
                  Switch to Chain 97
                </Button>
              ) : null}
            </div>

            {walletError && <InlineError message={walletError} />}

            {connectedWallet && !wrongNetwork && slotCheck && !slotCheck.isBeneficiary && (
              <InlineError
                title="Not a designated beneficiary wallet"
                message="The connected MetaMask address does not match any confirmed beneficiary slot on this FamilyVault. Switch to your designated beneficiary wallet to inspect your balance."
              />
            )}

            {canInspectFunds && (
              <div className="space-y-4 rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[12px] text-[var(--ek-ink-muted)]">
                      Verified beneficiary slot #{(slotCheck?.slotIndex ?? 0) + 1} · cUSDCMock
                    </div>
                    <div className="mt-1 font-mono-tech text-[22px] font-semibold text-[var(--ek-ink)]">
                      {balance && !balanceHidden
                        ? `${formatConfidentialAmount(balance.balanceRaw, balance.decimals)} cUSDCMock`
                        : maskBalanceValue()}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleToggleBalance()}
                    disabled={decrypting}
                  >
                    {balance && !balanceHidden ? (
                      <>
                        <EyeOff size={15} className="mr-1.5" aria-hidden="true" />
                        Hide balance
                      </>
                    ) : (
                      <>
                        <Eye size={15} className="mr-1.5" aria-hidden="true" />
                        {decrypting ? "Decrypting..." : "Decrypt my balance"}
                      </>
                    )}
                  </Button>
                </div>

                {decryptError && <InlineError message={decryptError} />}
              </div>
            )}

            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5 text-[12.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
              <Lock size={15} className="mt-0.5 shrink-0 text-[var(--ek-primary)]" aria-hidden="true" />
              <p>
                Decryption runs strictly inside your browser via Zama FHE EIP-712 user decryption. Plaintext balances
                are never sent to the Everkeep backend, written to browser storage, included in URLs, or logged.
                Allocation percentages and other beneficiaries&apos; balances are never exposed.
              </p>
            </div>
          </section>
        )}
      </main>

      <Footer onNavigate={onNavigate} />
    </div>
  );
}
