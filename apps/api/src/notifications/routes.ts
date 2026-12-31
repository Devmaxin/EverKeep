import { Hono } from "hono";
import { errorResponse, requireSessionAndCsrf, type AuthAppEnv } from "../auth/routes";

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function categoryForTemplate(template: string): string {
  if (template.includes("reminder") || template.includes("grace")) return "check_in_reminder";
  if (template.includes("beneficiary")) return "beneficiary";
  if (template.includes("succession")) return "succession";
  if (template.includes("activated") || template.includes("vault")) return "vault_lifecycle";
  return "account";
}

function titleForTemplate(template: string): string {
  return (
    template
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase()) || "Notification"
  );
}

export const notificationRoutes = new Hono<AuthAppEnv>();

// ---------------------------------------------------------------------------
// GET /api/v1/notifications
// Owner-scoped paginated notification list + accurate unreadCount.
// Never exposes plaintext emails, recipient_hmac, tokens, or last_error.
// ---------------------------------------------------------------------------
notificationRoutes.get("/api/v1/notifications", async (c) => {
  const denied = await requireSessionAndCsrf(c, false);
  if (denied) return denied;

  const session = c.get("session");
  const rawLimit = Number(c.req.query("limit") ?? "25");
  const limit = Number.isInteger(rawLimit) && rawLimit >= 1 && rawLimit <= 50 ? rawLimit : 25;
  const rawOffset = Number(c.req.query("offset") ?? "0");
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

  const vault = await c.env.DB.prepare(`SELECT id, vault_address FROM vaults WHERE owner_user_id = ?1 LIMIT 1`)
    .bind(session.user_id)
    .first<{ id: string; vault_address: string }>();

  if (!vault) {
    c.header("Cache-Control", "no-store");
    return c.json({ items: [], total: 0, unreadCount: 0, limit, offset, hasMore: false }, 200);
  }

  const [rowsRes, countsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, template, status, scheduled_for, sent_at, delivered_at, read_at
       FROM notification_attempts
       WHERE vault_id = ?1
       ORDER BY scheduled_for DESC, id DESC
       LIMIT ?2 OFFSET ?3`,
    )
      .bind(vault.id, limit, offset)
      .all<{
        id: string;
        template: string;
        status: string;
        scheduled_for: number;
        sent_at: number | null;
        delivered_at: number | null;
        read_at: number | null;
      }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END) AS unread
       FROM notification_attempts
       WHERE vault_id = ?1`,
    )
      .bind(vault.id)
      .first<{ total: number; unread: number | null }>(),
  ]);

  const total = Number(countsRes?.total ?? 0);
  const unreadCount = Number(countsRes?.unread ?? 0);
  const items = rowsRes.results.map((r) => ({
    id: r.id,
    vaultAddress: vault.vault_address,
    category: categoryForTemplate(r.template),
    title: titleForTemplate(r.template),
    template: r.template,
    status: r.status,
    scheduledFor: r.scheduled_for,
    sentAt: r.sent_at,
    deliveredAt: r.delivered_at,
    readAt: r.read_at,
    isRead: r.read_at !== null,
  }));

  c.header("Cache-Control", "no-store");
  return c.json(
    {
      items,
      total,
      unreadCount,
      limit,
      offset,
      hasMore: offset + items.length < total,
    },
    200,
  );
});

// ---------------------------------------------------------------------------
// POST /api/v1/notifications/:id/read (idempotent, owner-scoped, CSRF + Origin)
// ---------------------------------------------------------------------------
notificationRoutes.post("/api/v1/notifications/:id/read", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const notificationId = c.req.param("id");
  const now = nowSeconds();

  const updated = await c.env.DB.prepare(
    `UPDATE notification_attempts
     SET read_at = COALESCE(read_at, ?1)
     WHERE id = ?2
       AND vault_id IN (SELECT id FROM vaults WHERE owner_user_id = ?3)
     RETURNING id, read_at`,
  )
    .bind(now, notificationId, session.user_id)
    .first<{ id: string; read_at: number }>();

  if (!updated) {
    return errorResponse(c, 404, "NOT_FOUND", "Notification not found.");
  }

  c.header("Cache-Control", "no-store");
  return c.json({ id: updated.id, readAt: updated.read_at, isRead: true }, 200);
});

// ---------------------------------------------------------------------------
// POST /api/v1/notifications/read-all (idempotent, owner-scoped, CSRF + Origin)
// ---------------------------------------------------------------------------
notificationRoutes.post("/api/v1/notifications/read-all", async (c) => {
  const denied = await requireSessionAndCsrf(c, true);
  if (denied) return denied;

  const session = c.get("session");
  const now = nowSeconds();

  const res = await c.env.DB.prepare(
    `UPDATE notification_attempts
     SET read_at = ?1
     WHERE read_at IS NULL
       AND vault_id IN (SELECT id FROM vaults WHERE owner_user_id = ?2)`,
  )
    .bind(now, session.user_id)
    .run();

  c.header("Cache-Control", "no-store");
  return c.json({ ok: true, updatedCount: Number(res.meta?.changes ?? 0) }, 200);
});
