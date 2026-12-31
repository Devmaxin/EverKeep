import { Activity, ExternalLink } from "lucide-react";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/Feedback";
import { formatTimestamp, type ActivityRow } from "../../lib/dashboard/status";

interface RecentActivityCardProps {
  items: ActivityRow[];
  onNavigate: (path: string) => void;
}

export function RecentActivityCard({ items, onNavigate }: RecentActivityCardProps) {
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

      {items.length === 0 ? (
        <EmptyState
          title="No vault activity yet"
          description="On-chain transactions and check-in records will appear here once your FamilyVault is active and indexed."
        />
      ) : (
        <ul className="divide-y divide-[var(--ek-border)]">
          {items.slice(0, 8).map((item) => (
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
      )}
    </section>
  );
}
