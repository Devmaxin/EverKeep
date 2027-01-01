import { Bell, CheckCheck, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AppLayout } from "../../components/app/AppLayout";
import { AppPageContainer } from "../../components/app/AppPageContainer";
import { Button } from "../../components/ui/Button";
import { EmptyState, InlineError, LoadingSpinner } from "../../components/ui/Feedback";
import { useAuth } from "../../context/AuthContext";
import {
  deliveryStatusLabel,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationItem,
} from "../../lib/api/notificationsApi";
import { formatTimestamp } from "../../lib/dashboard/status";

interface NotificationsPageProps {
  onNavigate: (path: string) => void;
}

export function NotificationsPage({ onNavigate }: NotificationsPageProps) {
  const { user, walletAddress, status } = useAuth();
  const enabled = status === "authenticated" && Boolean(user?.walletAddress ?? walletAddress);

  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPage = useCallback(async (nextOffset: number, append: boolean) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetchNotifications({ limit: 25, offset: nextOffset });
      setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      setUnreadCount(res.unreadCount);
      setHasMore(res.hasMore);
      setOffset(nextOffset + res.items.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load notifications.");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) void loadPage(0, false);
  }, [enabled, loadPage]);

  const handleMarkRead = async (id: string) => {
    try {
      const res = await markNotificationRead(id);
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, readAt: res.readAt, isRead: true } : item)),
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to mark notification as read.");
    }
  };

  const handleMarkAllRead = async () => {
    setMarkingAll(true);
    try {
      await markAllNotificationsRead();
      const nowSec = Math.floor(Date.now() / 1000);
      setItems((prev) =>
        prev.map((item) => (item.isRead ? item : { ...item, readAt: item.readAt ?? nowSec, isRead: true })),
      );
      setUnreadCount(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to mark all notifications as read.");
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <AppLayout title="Notifications" currentPath="/app/notifications" onNavigate={onNavigate}>
      <AppPageContainer
        title="Notifications"
        subtitle={
          unreadCount > 0
            ? `${unreadCount} unread update${unreadCount === 1 ? "" : "s"}.`
            : "In-app reminders and vault updates. Outbound email delivery is not currently enabled."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => void loadPage(0, false)} disabled={loading}>
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} aria-hidden="true" />
              Refresh
            </Button>
            {unreadCount > 0 && (
              <Button size="sm" onClick={() => void handleMarkAllRead()} disabled={markingAll}>
                <CheckCheck size={14} aria-hidden="true" />
                {markingAll ? "Marking..." : "Mark all read"}
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-6 max-w-[820px]">
          {loading ? (
            <div className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-10">
              <LoadingSpinner label="Loading notifications..." />
            </div>
          ) : error ? (
            <InlineError title="Unable to load notifications" message={error} onRetry={() => void loadPage(0, false)} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Bell size={22} aria-hidden="true" />}
              title="You're all caught up"
              description="Check-in reminders, grace-period alerts, and vault lifecycle notifications will appear here once generated for your vault."
            />
          ) : (
            <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-4 sm:p-6">
              <ul className="divide-y divide-[var(--ek-border)]">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className={`flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between ${
                      item.isRead ? "opacity-80" : ""
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {!item.isRead && (
                          <span
                            className="h-2 w-2 rounded-full bg-[var(--ek-primary)]"
                            aria-label="Unread"
                          />
                        )}
                        <p className="text-[14.5px] font-semibold text-[var(--ek-ink)]">{item.title}</p>
                        <span className="rounded-full bg-[var(--ek-surface-muted)] px-2 py-0.5 text-[11px] font-medium text-[var(--ek-ink-secondary)]">
                          {item.category.replace(/_/g, " ")}
                        </span>
                      </div>
                      <p className="mt-1 text-[12.5px] text-[var(--ek-ink-muted)]">
                        Scheduled: {formatTimestamp(item.scheduledFor)}
                        {item.deliveredAt ? ` · Delivered: ${formatTimestamp(item.deliveredAt)}` : ""}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
                          item.status === "delivered"
                            ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                            : item.status === "failed"
                              ? "bg-[var(--ek-error-soft)] text-[var(--ek-error)]"
                              : item.status === "sent"
                                ? "bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]"
                                : "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]"
                        }`}
                      >
                        {deliveryStatusLabel(item.status)}
                      </span>
                      {!item.isRead && (
                        <Button size="sm" variant="secondary" onClick={() => void handleMarkRead(item.id)}>
                          Mark read
                        </Button>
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
