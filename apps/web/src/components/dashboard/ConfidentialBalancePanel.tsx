import { AlertCircle, Eye, EyeOff, Lock, ShieldAlert } from "lucide-react";
import { Button } from "../ui/Button";
import { LoadingSpinner } from "../ui/Feedback";
import type { UseConfidentialBalanceResult } from "../../hooks/useConfidentialBalance";

interface ConfidentialBalancePanelProps {
  balance: UseConfidentialBalanceResult;
  reserveBps: number | null;
  onNavigate?: (path: string) => void;
  fundingEnabled?: boolean;
}

export function ConfidentialBalancePanel({
  balance,
  reserveBps,
  onNavigate,
  fundingEnabled = true,
}: ConfidentialBalancePanelProps) {
  const { status, hidden, totalDisplay, protectedDisplay, availableDisplay, errorMessage, canDecrypt, toggleVisibility, decrypt } =
    balance;

  const badgeText = (() => {
    switch (status) {
      case "decrypted":
        return "Decrypted locally";
      case "hidden":
        return "Hidden";
      case "decrypting":
        return "Decrypting...";
      case "encrypted":
        return "Encrypted";
      case "relayer_unavailable":
        return "Relayer unavailable";
      case "unauthorized":
        return "No ACL access";
      case "failed":
        return "Decryption failed";
      default:
        return "Balance unavailable";
    }
  })();

  const reserveLabel =
    reserveBps !== null && Number.isFinite(reserveBps)
      ? `${(reserveBps / 100).toFixed(0)}% protected reserve`
      : "Reserve ratio unavailable";

  return (
    <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
            <Lock size={18} aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
              Protected balance
            </h3>
            <p className="text-[12.5px] text-[var(--ek-ink-muted)]">
              Vault dollars (testnet) · {reserveLabel}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full bg-[var(--ek-surface-muted)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ek-ink-secondary)]">
            {badgeText}
          </span>
          {canDecrypt && (
            <Button
              variant="secondary"
              size="sm"
              onClick={toggleVisibility}
              aria-label={hidden ? "Show confidential balance" : "Hide confidential balance"}
            >
              {hidden ? <Eye size={14} /> : <EyeOff size={14} />}
              <span>{hidden ? "Reveal" : "Hide"}</span>
            </Button>
          )}
        </div>
      </div>

      <div className="mt-6">
        {status === "decrypting" ? (
          <div className="py-3">
            <LoadingSpinner label="Decrypting your balance privately in your browser..." />
          </div>
        ) : (
          <div>
            <p className="font-display text-[34px] leading-none font-semibold tracking-[-0.03em] text-[var(--ek-ink)] sm:text-[40px]">
              {status === "unavailable" ? "Unavailable" : totalDisplay}
            </p>
            <div className="mt-5 grid grid-cols-1 gap-3 border-t border-[var(--ek-border)] pt-4 sm:grid-cols-2">
              <div>
                <p className="text-[12px] text-[var(--ek-ink-muted)]">Protected for family</p>
                <p className="mt-1 font-mono-tech text-[14px] font-medium text-[var(--ek-ink)]">
                  {status === "unavailable" ? "Unavailable" : protectedDisplay}
                </p>
              </div>
              <div>
                <p className="text-[12px] text-[var(--ek-ink-muted)]">Available to withdraw</p>
                <p className="mt-1 font-mono-tech text-[14px] font-medium text-[var(--ek-ink)]">
                  {status === "unavailable" ? "Unavailable" : availableDisplay}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {status === "unavailable" && (
        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-3.5 text-[13px] leading-relaxed text-[var(--ek-ink-secondary)]">
          <ShieldAlert size={16} className="mt-0.5 shrink-0 text-[var(--ek-ink-muted)]" aria-hidden="true" />
          <p>
            Private balance viewing isn&apos;t available right now. Your balances remain privately encrypted and are
            never sent to the backend.
          </p>
        </div>
      )}

      {(status === "failed" || status === "relayer_unavailable" || status === "unauthorized") && errorMessage && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ek-error)]/25 bg-[var(--ek-error-soft)] p-3.5 text-[13px] text-[var(--ek-error)]">
          <div className="flex items-start gap-2">
            <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          {canDecrypt && (
            <Button size="sm" variant="secondary" onClick={() => void decrypt()}>
              Retry
            </Button>
          )}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ek-border)] pt-4">
        <p className="text-[12px] text-[var(--ek-ink-muted)]">
          Testnet mode — mock assets have no real monetary value.
        </p>
        {onNavigate && fundingEnabled && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => onNavigate("/app/deposit")}>
              Add funds
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onNavigate("/app/withdraw")}>
              Withdraw
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
