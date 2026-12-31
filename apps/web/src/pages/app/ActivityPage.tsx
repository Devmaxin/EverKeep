import { Activity, ExternalLink, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AppLayout } from "../../components/app/AppLayout";
import { AppPageContainer } from "../../components/app/AppPageContainer";
import { Button } from "../../components/ui/Button";
import { EmptyState, InlineError, LoadingSpinner } from "../../components/ui/Feedback";
import { useAuth } from "../../context/AuthContext";
import { fetchUnifiedActivity, type UnifiedActivityItem } from "../../lib/api/dashboardApi";
import { explorerTxUrl } from "../../lib/contracts/constants";
import { formatTimestamp } from "../../lib/dashboard/status";

interface ActivityPageProps {
  onNavigate: (path: string) => void;
}

type ActivityFilter = "all" | "onchain" | "offchain";

export function ActivityPage({ onNavigate }: ActivityPageProps) {
  const { user, walletAddress, status } = useAuth();
  const activeWallet = user?.walletAddress ?? walletAddress;
  const enabled = status === "authenticated" && Boolean(activeWallet);

  const [items, setItems] = useState<UnifiedActivityItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ActivityFilter>("all");

  const loadPage = useCallback(async (nextOffset: number, append: boolean) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetchUnifiedActivity({ limit: 25, offset: nextOffset });
      setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      setHasMore(res.hasMore);
      setOffset(nextOffset + res.items.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load unified activity feed.");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) void loadPage(0, false);
  }, [enabled, loadPage]);

  const filtered = items.filter((row) => {
    if (filter === "all") return true;
    if (filter === "onchain") return row.source === "onchain_event" || row.source === "onchain_tx";
    return row.source === "offchain_checkin";
  });

  return (
    <AppLayout title="Activity" currentPath="/app/activity" onNavigate={onNavigate}>
      <AppPageContainer
        title="Activity history"
        subtitle="Unified on-chain events, tracked transactions, and check-in records. Plaintext confidential amounts and emails are never stored or displayed."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void loadPage(0, false)} disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} aria-hidden="true" />
            Refresh
          </Button>
        }
      >
        <div className="space-y-6">
          <div className="inline-flex flex-wrap gap-2 rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-1.5">
            {(
              [
                { id: "all" as const, label: "All records" },
                { id: "onchain" as const, label: "On-chain" },
                { id: "offchain" as const, label: "Check-ins" },
              ]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-xl px-3.5 py-2 text-[13px] font-medium transition-colors ${
                  filter === tab.id
                    ? "bg-[#2563EB] text-white"
                    : "text-[var(--ek-ink-secondary)] hover:bg-[var(--ek-surface-muted)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-10">
              <LoadingSpinner label="Loading unified activity feed..." />
            </div>
          ) : error ? (
            <InlineError title="Unable to load activity" message={error} onRetry={() => void loadPage(0, false)} />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<Activity size={22} aria-hidden="true" />}
              title="No activity recorded yet"
              description="Indexed on-chain events, transactions, and check-in records will appear here once your FamilyVault is active."
            />
          ) : (
            <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-4 sm:p-6">
              <ul className="divide-y divide-[var(--ek-border)]">
                {filtered.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-[14.5px] font-semibold text-[var(--ek-ink)]">{item.title}</p>
                        <span className="rounded-full bg-[var(--ek-surface-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--ek-ink-secondary)]">
                          {item.source === "onchain_event"
                            ? "On-chain event"
                            : item.source === "onchain_tx"
                              ? "On-chain tx"
                              : "Check-in record"}
                        </span>
                      </div>
                      <p className="mt-1 text-[12.5px] text-[var(--ek-ink-muted)]">
                        {formatTimestamp(item.timestamp)}
                        {item.blockNumber !== null ? ` · Block ${item.blockNumber}` : ""}
                        {item.confirmations !== null ? ` · ${item.confirmations} confirmations` : ""}
                      </p>
                      {item.txHash && (
                        <p className="mt-1 break-all font-mono-tech text-[11.5px] text-[var(--ek-ink-secondary)]">
                          {item.txHash}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
                          item.status === "confirmed"
                            ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                            : item.status === "failed" || item.reorged
                              ? "bg-[var(--ek-error-soft)] text-[var(--ek-error)]"
                              : "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]"
                        }`}
                      >
                        {item.reorged ? "reorged" : item.status}
                      </span>
                      {item.txHash && (
                        <a
                          href={explorerTxUrl(item.txHash)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="View transaction on BscScan Testnet"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ek-border)] text-[var(--ek-ink-secondary)] hover:text-[var(--ek-primary)]"
                        >
                          <ExternalLink size={14} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>

              {hasMore && (
                <div className="mt-4 flex justify-center border-t border-[var(--ek-border)] pt-4">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={loadingMore}
                    onClick={() => void loadPage(offset, true)}
                  >
                    {loadingMore ? "Loading..." : "Load more"}
                  </Button>
                </div>
              )}
            </section>
          )}
        </div>
      </AppPageContainer>
    </AppLayout>
  );
}
