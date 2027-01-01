import { Activity, ExternalLink } from "lucide-react";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/Feedback";
import { formatTimestamp, type ActivityRow } from "../../lib/dashboard/status";

interface RecentActivityCardProps {
  items: ActivityRow[];
  onNavigate: (path: string) => void;
  loadError?: boolean;
  onRetry?: () => void;
}

export function RecentActivityCard({
  items,
  onNavigate,
  loadError = false,
  onRetry,
}: RecentActivityCardProps) {
  return (
    <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-7">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
            <Activity size={18} aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">Recent activity</h3>
            <p className="text-[12.5px] text-[var(--ek-ink-muted)]">
              Verified transactions and check-in records
            </p>
          </div>
        </div>
        <Button variant="secondary" size="sm" onClick={() => onNavigate("/app/activity")}>
          View all
        </Button>
      </div>

      {loadError && items.length === 0 ? (
        <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4 text-[13.5px] text-[var(--ek-ink-secondary)] space-y-3">
          <p>We could not load your recent activity right now.</p>
          {onRetry && (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="No vault activity yet"
          description="Deposits, withdrawals, and check-ins will appear here once your family vault is active."
        />
      ) : (
        <div className="space-y-3">
          {loadError && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ek-warning)]/30 bg-[var(--ek-warning-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--ek-warning)]"
            >
              <span>Some activity could not be loaded. Showing available records.</span>
              {onRetry && (
                <Button variant="ghost" size="sm" onClick={onRetry}>
                  Try again
                </Button>
              )}
            </div>
          )}
          <ul className="divide-y divide-[var(--ek-border)]">
            {items.slice(0, 5).map((item) => (
              <li
                key={item.id}
                className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-[14px] font-medium text-[var(--ek-ink)]">{item.title}</p>
                  <p className="mt-0.5 text-[12.5px] text-[var(--ek-ink-muted)]">
                    {formatTimestamp(item.timestamp)}
                    {item.confirmations !== null ? ` · ${item.confirmations} confirmations` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${
                      item.status === "confirmed"
                        ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                        : item.status === "failed"
                          ? "bg-[var(--ek-error-soft)] text-[var(--ek-error)]"
                          : "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]"
                    }`}
                  >
                    {item.status}
                  </span>
                  {item.explorerUrl && (
                    <a
                      href={item.explorerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="View transaction on BscScan Testnet"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--ek-border)] text-[var(--ek-ink-secondary)] hover:text-[var(--ek-primary)]"
                    >
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
