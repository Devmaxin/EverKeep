interface FundsTabsProps {
  active: "deposit" | "withdraw";
  onNavigate: (path: string) => void;
}

export function FundsTabs({ active, onNavigate }: FundsTabsProps) {
  return (
    <div
      role="tablist"
      aria-label="Funds actions"
      className="inline-flex flex-wrap gap-1.5 rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-1.5"
    >
      <button
        type="button"
        role="tab"
        aria-selected={active === "deposit"}
        onClick={() => onNavigate("/app/deposit")}
        className={`rounded-xl px-4 py-2 text-[13.5px] font-medium transition-colors ${
          active === "deposit"
            ? "bg-[var(--ek-primary)] text-white"
            : "text-[var(--ek-ink-secondary)] hover:bg-[var(--ek-surface-muted)] hover:text-[var(--ek-ink)]"
        }`}
      >
        Add money
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={active === "withdraw"}
        onClick={() => onNavigate("/app/withdraw")}
        className={`rounded-xl px-4 py-2 text-[13.5px] font-medium transition-colors ${
          active === "withdraw"
            ? "bg-[var(--ek-primary)] text-white"
            : "text-[var(--ek-ink-secondary)] hover:bg-[var(--ek-surface-muted)] hover:text-[var(--ek-ink)]"
        }`}
      >
        Withdraw
      </button>
    </div>
  );
}
