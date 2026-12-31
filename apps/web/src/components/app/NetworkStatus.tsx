import { AlertTriangle } from "lucide-react";
import { BSC_TESTNET_CHAIN_ID } from "../../lib/wallet";

interface NetworkStatusProps {
  chainId: number | null;
  onSwitchNetwork?: () => void;
}

export function NetworkStatus({ chainId, onSwitchNetwork }: NetworkStatusProps) {
  if (chainId === BSC_TESTNET_CHAIN_ID) {
    return (
      <span className="inline-flex items-center gap-2 rounded-full border border-[var(--ek-success)]/25 bg-[var(--ek-success-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--ek-success)]">
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--ek-success)]" aria-hidden="true" />
        <span className="hidden sm:inline">BNB Testnet</span>
        <span className="sm:hidden">BSC 97</span>
      </span>
    );
  }

  if (chainId === null) {
    return (
      <span className="inline-flex items-center gap-2 rounded-full border border-[var(--ek-border)] bg-[var(--ek-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--ek-ink-muted)]">
        Chain 97
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onSwitchNetwork}
      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ek-warning)]/35 bg-[var(--ek-warning-soft)] px-3 py-1.5 text-[12px] font-semibold text-[var(--ek-warning)] transition-opacity hover:opacity-85"
    >
      <AlertTriangle size={13} aria-hidden="true" />
      <span>Wrong network</span>
    </button>
  );
}
