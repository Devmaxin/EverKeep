import { CheckCircle2, KeyRound, X } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/Button";
import { InlineError } from "../ui/Feedback";
import {
  createBeneficiaryWalletChallenge,
  syncVaultState,
  verifyBeneficiaryWalletChallenge,
  type ManagedBeneficiaryItem,
  type WalletBindingChallenge,
} from "../../lib/api/vaultManagementApi";
import { BSC_TESTNET_CHAIN_ID } from "../../lib/contracts/constants";
import {
  detectMetaMaskProvider,
  getChainId,
  getConnectedAccounts,
  signPersonalMessage,
  WalletError,
} from "../../lib/wallet";

interface BeneficiaryWalletBindingPanelProps {
  beneficiary: ManagedBeneficiaryItem;
  onBound: () => void;
  onClose: () => void;
}

/**
 * Explicit beneficiary wallet-ownership verification flow (zero gas, personal_sign only).
 * Never switches MetaMask accounts automatically and never signs on behalf of a beneficiary.
 */
export function BeneficiaryWalletBindingPanel({
  beneficiary,
  onBound,
  onClose,
}: BeneficiaryWalletBindingPanelProps) {
  const [challenge, setChallenge] = useState<WalletBindingChallenge | null>(null);
  const [generating, setGenerating] = useState(false);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const expectedWallet = beneficiary.walletAddress.toLowerCase();

  const handleGenerateChallenge = async () => {
    setError(null);
    setGenerating(true);
    try {
      const next = await createBeneficiaryWalletChallenge(beneficiary.id);
      setChallenge(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to generate wallet-binding challenge.");
    } finally {
      setGenerating(false);
    }
  };

  const handleSignAndVerify = async () => {
    if (!challenge) return;
    setError(null);

    if (challenge.expiresAt <= Math.floor(Date.now() / 1000)) {
      setError("This wallet-binding challenge has expired. Generate a new challenge.");
      setChallenge(null);
      return;
    }

    const provider = detectMetaMaskProvider();
    if (!provider) {
      setError("MetaMask is required to sign the wallet-ownership proof.");
      return;
    }

    setSigning(true);
    try {
      const currentChain = await getChainId(provider);
      if (currentChain !== BSC_TESTNET_CHAIN_ID) {
        setError("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) before signing.");
        return;
      }

      const accounts = await getConnectedAccounts(provider);
      const activeAccount = accounts[0]?.toLowerCase();
      if (!activeAccount) {
        setError("No authorized MetaMask account detected. Connect the beneficiary wallet first.");
        return;
      }
      if (activeAccount !== expectedWallet) {
        setError(
          `Connected wallet (${activeAccount}) does not match designated beneficiary wallet (${expectedWallet}). Switch accounts in MetaMask and try again.`,
        );
        return;
      }

      const signature = await signPersonalMessage(provider, activeAccount, challenge.message);
      await verifyBeneficiaryWalletChallenge(beneficiary.id, {
        challengeId: challenge.challengeId,
        signature,
      });

      setDone(true);
      try {
        await syncVaultState();
      } catch {
        // Non-fatal: beneficiary wallet binding already succeeded; owner can re-sync after switching back.
      }
      onBound();
    } catch (err) {
      if (err instanceof WalletError && err.code === "USER_REJECTED") {
        setError("Signature request was rejected in MetaMask.");
      } else {
        setError(err instanceof Error ? err.message : "Wallet ownership verification failed.");
      }
    } finally {
      setSigning(false);
    }
  };

  return (
    <div className="mt-3 rounded-2xl border border-[var(--ek-border-strong)] bg-[var(--ek-bg)] p-4 space-y-3.5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ek-ink)]">
            <KeyRound size={15} className="text-[var(--ek-primary)]" aria-hidden="true" />
            Verify wallet ownership — Beneficiary #{beneficiary.position + 1}
          </h4>
          <p className="mt-0.5 text-[12px] text-[var(--ek-ink-secondary)]">
            Designated wallet: <code className="font-mono-tech">{expectedWallet}</code>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-[var(--ek-ink-muted)] hover:text-[var(--ek-ink)]"
          aria-label="Close wallet binding panel"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      {error && <InlineError message={error} onDismiss={() => setError(null)} />}

      {done ? (
        <div className="flex items-center gap-2 rounded-xl bg-[var(--ek-success-soft)] px-3.5 py-2.5 text-[12.5px] font-medium text-[var(--ek-success)]">
          <CheckCircle2 size={15} aria-hidden="true" />
          <span>Wallet ownership verified. Switch back to your owner wallet if needed and refresh to sync.</span>
        </div>
      ) : !challenge ? (
        <div className="space-y-2.5">
          <p className="text-[12.5px] text-[var(--ek-ink-secondary)]">
            Step 1: Generate a single-use SIWE challenge (10-minute expiry, zero gas, no on-chain transaction).
          </p>
          <Button size="sm" disabled={generating} onClick={() => void handleGenerateChallenge()}>
            {generating ? "Generating challenge..." : "Generate challenge"}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="text-[12px] text-[var(--ek-ink-secondary)] space-y-1">
            <p>
              <strong>Step 2:</strong> Switch MetaMask manually to <code className="font-mono-tech">{expectedWallet}</code>{" "}
              on Chain ID <strong>97</strong> (Everkeep never switches accounts automatically).
            </p>
            <p>
              Challenge ID: <code className="font-mono-tech">{challenge.challengeId}</code> · Expires{" "}
              <strong>{new Date(challenge.expiresAt * 1000).toLocaleString()}</strong>
            </p>
          </div>
          <pre className="max-h-44 overflow-auto whitespace-pre-wrap rounded-xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-3 font-mono-tech text-[11px] leading-[1.5] text-[var(--ek-ink)]">
            {challenge.message}
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={signing} onClick={() => void handleSignAndVerify()}>
              {signing ? "Waiting for signature..." : "Sign wallet-ownership proof"}
            </Button>
            <Button size="sm" variant="secondary" disabled={signing} onClick={() => setChallenge(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
