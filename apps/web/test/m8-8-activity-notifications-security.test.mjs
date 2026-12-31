import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { mergeRecentActivity } from "../src/lib/dashboard/status.ts";
import { BSC_TESTNET_EXPLORER_URL } from "../src/lib/contracts/constants.ts";
import {
  deliveryStatusLabel,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../src/lib/api/notificationsApi.ts";

const WEB_ROOT = path.resolve(import.meta.dirname, "..");
const CSRF = "cd".repeat(32);

function mockFetchWithCsrf(handler) {
  return async (url, init) => {
    if (url === "/api/v1/auth/csrf") {
      return new Response(JSON.stringify({ csrfToken: CSRF }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return handler(url, init);
  };
}

test("mergeRecentActivity distinguishes on-chain transactions from check-in records and handles pending/failed states", () => {
  const hash = "0x" + "11".repeat(32);
  const rows = mergeRecentActivity(
    [
      {
        txHash: hash,
        kind: "vault_created",
        status: "failed",
        blockNumber: 150871573,
        blockHash: "0x" + "22".repeat(32),
        confirmations: 0,
        createdAt: 1000,
      },
    ],
    [
      {
        id: "ci-1",
        mode: "relayed",
        status: "pending",
        txHash: null,
        createdAt: 2000,
      },
    ],
  );

  assert.equal(rows.length, 2);
  assert.equal(rows[0].source, "check_in");
  assert.equal(rows[0].status, "pending");
  assert.equal(rows[0].explorerUrl, null);
  assert.equal(rows[1].source, "transaction");
  assert.equal(rows[1].status, "failed");
  assert.equal(rows[1].explorerUrl, `${BSC_TESTNET_EXPLORER_URL}/tx/${hash}`);
});

test("notificationsApi calls real endpoints with credentials and CSRF rotation", async () => {
  const listRes = await fetchNotifications({
    limit: 10,
    offset: 0,
    fetchImpl: async (url, init) => {
      assert.equal(url, "/api/v1/notifications?limit=10&offset=0");
      assert.equal(init.credentials, "include");
      return new Response(
        JSON.stringify({ items: [], total: 0, unreadCount: 0, limit: 10, offset: 0, hasMore: false }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });
  assert.equal(listRes.unreadCount, 0);

  const readRes = await markNotificationRead(
    "n-1",
    mockFetchWithCsrf(async (url, init) => {
      assert.equal(url, "/api/v1/notifications/n-1/read");
      assert.equal(init.method, "POST");
      assert.equal(init.headers["X-CSRF-Token"], CSRF);
      return new Response(JSON.stringify({ id: "n-1", readAt: 1700000000, isRead: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  assert.equal(readRes.isRead, true);

  const allRes = await markAllNotificationsRead(
    mockFetchWithCsrf(async (url, init) => {
      assert.equal(url, "/api/v1/notifications/read-all");
      assert.equal(init.method, "POST");
      assert.equal(init.headers["X-CSRF-Token"], CSRF);
      return new Response(JSON.stringify({ ok: true, updatedCount: 2 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  assert.equal(allRes.updatedCount, 2);
});

test("deliveryStatusLabel distinguishes accepted sent from confirmed delivered", () => {
  assert.equal(deliveryStatusLabel("sent"), "Sent (accepted)");
  assert.equal(deliveryStatusLabel("delivered"), "Delivered");
  assert.equal(deliveryStatusLabel("quota_deferred"), "Deferred");
  assert.equal(deliveryStatusLabel("stale_cancelled"), "Cancelled");
});

test("SecurityPage does not fabricate login history, device lists, or security scores", () => {
  const content = fs.readFileSync(path.join(WEB_ROOT, "src/pages/app/SecurityPage.tsx"), "utf8");
  assert.doesNotMatch(content, /securityScore|activeDevices|lastLoginIp/);
  assert.match(content, /Chain ID 97/);
  assert.match(content, /HttpOnly/);
  assert.match(content, /sessionExpiresAt/);
});

test("ActivityPage never renders email fields or confidential amounts", () => {
  const content = fs.readFileSync(path.join(WEB_ROOT, "src/pages/app/ActivityPage.tsx"), "utf8");
  assert.doesNotMatch(content, /emailMasked|protectedRaw|availableRaw|localStorage|sessionStorage/);
});
