import { AlertTriangle, CheckCircle2, ChevronDown, ExternalLink, Info, ShieldAlert } from "lucide-react";
import { useId, useState } from "react";
import { explorerTxUrl } from "../../lib/contracts/constants";
import type { TxLifecycleState } from "../../lib/contracts/txLifecycle";
import { Button } from "../ui/Button";
import { LoadingSpinner } from "../ui/Feedback";

export function WalletApprovalNotice({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-[var(--ek-primary)]/20 bg-[var(--ek-primary-soft)] p-3.5 text-[13px] leading-relaxed text-[var(--ek-ink)]">
      <Info size={16} className="mt-0.5 shrink-0 text-[var(--ek-primary)]" aria-hidden="true" />
      <p>{text}</p>
    </div>
  );
}

export function NetworkMismatchNotice({
  chainId,
  onSwitch,
}: {
  chainId: number | null;
  onSwitch: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--ek-warning)]/35 bg-[var(--ek-warning-soft)] p-4 text-[13.5px] text-[var(--ek-warning)]"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        <p>
          MetaMask is on Chain ID <code className="font-mono-tech">{chainId ?? "unknown"}</code>. Switch to{" "}
          <strong>BNB Smart Chain Testnet (Chain ID 97)</strong> before continuing.
        </p>
      </div>
      <Button size="sm" variant="secondary" onClick={onSwitch}>
        Switch to Chain 97
      </Button>
    </div>
  );
}

export interface TransactionReviewRow {
  label: string;
  value: string;
  mono?: boolean;
}

export function TransactionReview({
  title,
  rows,
  technicalRows,
  technicalLabel = "Technical details",
}: {
  title: string;
  rows: TransactionReviewRow[];
  technicalRows?: TransactionReviewRow[];
  technicalLabel?: string;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();
  const hasTechnical = Boolean(technicalRows && technicalRows.length > 0);

  return (
    <div className="ek-panel-enter rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-5">
      <h4 className="text-[13.5px] font-semibold text-[var(--ek-ink)]">{title}</h4>
      <dl className="mt-3.5 divide-y divide-[var(--ek-border)] text-[13.5px]">
        {rows.map((row) => (
          <div key={row.label} className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <dt className="text-[var(--ek-ink-muted)]">{row.label}</dt>
            <dd
              className={`break-all font-medium text-[var(--ek-ink)] sm:text-right ${
                row.mono ? "font-mono-tech text-[12.5px]" : ""
              }`}
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>

      {hasTechnical && (
        <div className="mt-3 border-t border-[var(--ek-border)] pt-3">
          <button
            type="button"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            onClick={() => setDetailsOpen((prev) => !prev)}
            className="inline-flex w-full items-center justify-between rounded-lg py-1 text-left text-[12.5px] font-medium text-[var(--ek-ink-secondary)] transition-colors hover:text-[var(--ek-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ek-primary)]"
          >
            <span>{technicalLabel}</span>
            <ChevronDown
              size={15}
              aria-hidden="true"
              className={`shrink-0 transition-transform ${detailsOpen ? "rotate-180" : ""}`}
            />
          </button>

          {detailsOpen && (
            <dl
              id={detailsId}
              className="mt-2 divide-y divide-[var(--ek-border)] rounded-xl border border-[var(--ek-border)] bg-[var(--ek-surface)] px-3.5 text-[12.5px]"
            >
              {technicalRows!.map((row) => (
                <div
                  key={row.label}
                  className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <dt className="text-[var(--ek-ink-muted)]">{row.label}</dt>
                  <dd
                    className={`break-all font-medium text-[var(--ek-ink)] sm:text-right ${
                      row.mono ? "font-mono-tech text-[12px]" : ""
                    }`}
                  >
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </div>
  );
}

export function TransactionStatusBanner({ tx }: { tx: TxLifecycleState }) {
  if (tx.stage === "idle") return null;

  if (
    tx.stage === "preparing" ||
    tx.stage === "awaiting_token_approval" ||
    tx.stage === "awaiting_wallet_confirmation" ||
    tx.stage === "submitted" ||
    tx.stage === "confirming"
  ) {
    const labelMap: Record<string, string> = {
      preparing: "Preparing transaction...",
      awaiting_token_approval: "Waiting for token approval in MetaMask...",
      awaiting_wallet_confirmation: "Waiting for your confirmation in MetaMask...",
      submitted: "Transaction submitted. Waiting for block confirmation...",
      confirming: "Confirming transaction on BNB Smart Chain Testnet...",
    };
    return (
      <div
        key={tx.stage}
        className="ek-tx-status rounded-xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4"
      >
        <LoadingSpinner label={labelMap[tx.stage] || "Processing..."} />
        {tx.txHash && (
          <a
            href={explorerTxUrl(tx.txHash)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex items-center gap-1 font-mono-tech text-[12px] text-[var(--ek-primary)] hover:underline"
          >
            View on BscScan Testnet <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>
    );
  }

  if (tx.stage === "confirmed") {
    return (
      <div
        key="confirmed"
        className="ek-tx-confirmed flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ek-success)]/30 bg-[var(--ek-success-soft)] p-4 text-[13.5px] text-[var(--ek-success)]"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          <CheckCircle2 size={17} aria-hidden="true" />
          Confirmed on BNB Smart Chain Testnet.
        </span>
        {tx.txHash && (
          <a
            href={explorerTxUrl(tx.txHash)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-mono-tech text-[12px] underline"
          >
            Tx receipt <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>
    );
  }

  if (tx.stage === "reconciliation_pending") {
    return (
      <div
        key="reconciliation_pending"
        className="ek-tx-status flex items-start gap-2.5 rounded-xl border border-[var(--ek-warning)]/30 bg-[var(--ek-warning-soft)] p-4 text-[13.5px] text-[var(--ek-warning)]"
      >
        <AlertTriangle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
        <p>Transaction submitted, but backend reconciliation is still pending. Please refresh shortly.</p>
      </div>
    );
  }

  return (
    <div
      key={tx.stage}
      role="alert"
      className="ek-tx-status flex items-start gap-2.5 rounded-xl border border-[var(--ek-error)]/30 bg-[var(--ek-error-soft)] p-4 text-[13.5px] text-[var(--ek-error)]"
    >
      <ShieldAlert size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p>{tx.errorMessage || (tx.stage === "rejected" ? "Request rejected in MetaMask." : "Transaction failed.")}</p>
    </div>
  );
}
