import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { truncateAddress } from "../../lib/wallet";

interface WalletStatusProps {
  address: string | null;
  connected?: boolean;
}

export function WalletStatus({ address, connected = false }: WalletStatusProps) {
  const [copied, setCopied] = useState(false);

  if (!address) {
    return (
      <span className="inline-flex items-center gap-2 rounded-full border border-[var(--ek-border)] bg-[var(--ek-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--ek-ink-muted)]">
        <span className="h-2 w-2 rounded-full bg-[var(--ek-ink-muted)]/50" aria-hidden="true" />
        Not connected
      </span>
    );
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title="Copy wallet address"
      aria-label={`Copy connected wallet address ${address}`}
      className="inline-flex items-center gap-2 rounded-full border border-[var(--ek-border)] bg-[var(--ek-surface)] px-3 py-1.5 font-mono-tech text-[12.5px] text-[var(--ek-ink)] transition-colors hover:bg-[var(--ek-surface-muted)]"
    >
      <span
        className={`h-2 w-2 rounded-full ${connected ? "bg-[var(--ek-success)]" : "bg-[var(--ek-warning)]"}`}
        aria-hidden="true"
      />
      <span>{truncateAddress(address)}</span>
      {copied ? (
        <Check size={13} className="text-[var(--ek-success)]" aria-hidden="true" />
      ) : (
        <Copy size={13} className="text-[var(--ek-ink-muted)]" aria-hidden="true" />
      )}
    </button>
  );
}
