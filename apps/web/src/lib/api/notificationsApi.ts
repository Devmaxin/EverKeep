import { AuthApiError, rotateCsrfToken } from "../authApi.ts";

export interface NotificationItem {
  id: string;
  vaultAddress: string;
  category: string;
  title: string;
  template: string;
  status: string;
  scheduledFor: number;
  sentAt: number | null;
  deliveredAt: number | null;
  readAt: number | null;
  isRead: boolean;
}

export interface NotificationsResponse {
  items: NotificationItem[];
  total: number;
  unreadCount: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

async function parseError(res: Response): Promise<AuthApiError> {
  let code: AuthApiError["code"] = "UNKNOWN_ERROR";
  let message = "Unable to complete notification request.";
  try {
    const json = (await res.json()) as { error?: { code?: string; message?: string } };
    if (typeof json?.error?.message === "string") message = json.error.message;
    if (res.status === 401) code = "UNAUTHENTICATED";
    else if (res.status === 403 && json?.error?.code === "CSRF_INVALID") code = "CSRF_INVALID";
    else if (res.status === 429) code = "RATE_LIMITED";
  } catch {
    if (res.status === 401) code = "UNAUTHENTICATED";
  }
  return new AuthApiError(res.status, code, message);
}

/**
 * GET /api/v1/notifications
 */
export async function fetchNotifications(options?: {
  limit?: number;
  offset?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<NotificationsResponse> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const limit = options?.limit ?? 25;
  const offset = options?.offset ?? 0;

  let res: Response;
  try {
    res = await fetchImpl(`/api/v1/notifications?limit=${limit}&offset=${offset}`, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: options?.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new AuthApiError(0, "NETWORK_ERROR", "Unable to reach Everkeep notifications service.");
  }

  if (!res.ok) throw await parseError(res);
  return (await res.json()) as NotificationsResponse;
}

/**
 * POST /api/v1/notifications/:id/read (CSRF + Origin protected, idempotent)
 */
export async function markNotificationRead(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; readAt: number; isRead: boolean }> {
  const { csrfToken } = await rotateCsrfToken(fetchImpl);
  let res: Response;
  try {
    res = await fetchImpl(`/api/v1/notifications/${encodeURIComponent(id)}/read`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "X-CSRF-Token": csrfToken,
      },
    });
  } catch {
    throw new AuthApiError(0, "NETWORK_ERROR", "Unable to update notification status.");
  }
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as { id: string; readAt: number; isRead: boolean };
}

/**
 * POST /api/v1/notifications/read-all (CSRF + Origin protected, idempotent)
 */
export async function markAllNotificationsRead(
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; updatedCount: number }> {
  const { csrfToken } = await rotateCsrfToken(fetchImpl);
  let res: Response;
  try {
    res = await fetchImpl("/api/v1/notifications/read-all", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "X-CSRF-Token": csrfToken,
      },
    });
  } catch {
    throw new AuthApiError(0, "NETWORK_ERROR", "Unable to mark notifications as read.");
  }
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as { ok: boolean; updatedCount: number };
}

export function deliveryStatusLabel(status: string): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "sending":
      return "Sending";
    case "sent":
      return "Sent (accepted)";
    case "delivered":
      return "Delivered";
    case "failed":
      return "Failed";
    case "suppressed":
      return "Suppressed";
    case "quota_deferred":
      return "Deferred";
    case "stale_cancelled":
      return "Cancelled";
    default:
      return status;
  }
}
