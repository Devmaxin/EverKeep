import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { assertChain97, isValidJobQueueMessage } from "../src/env.ts";
import { consumeRateLimitBucket } from "../src/db/rate-limit.ts";
import { sanitizeProxyHeaders } from "../../../functions/api/[[path]].ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_PATH = path.resolve(__dirname, "..", "drizzle", "0000_initial_schema.sql");
const MIGRATION_SQL = fs.readFileSync(MIGRATION_PATH, "utf8");

function makeSqliteD1Adapter(sqliteDb) {
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              const row = sqliteDb.prepare(sql).get(...args);
              return row ?? null;
            },
          };
        },
      };
    },
  };
}

test("assertChain97 accepts only integer 97 and fails closed on everything else", () => {
  assert.equal(assertChain97("97"), 97);
  for (const bad of ["56", "1", "31337", "", "97.5", "abc", undefined, "0x61"]) {
    assert.throws(() => assertChain97(bad), /Chain ID 97/);
  }
});

test("isValidJobQueueMessage enforces strict { jobId } allowlist", () => {
  assert.equal(isValidJobQueueMessage({ jobId: "550e8400-e29b-41d4-a716-446655440000" }), true);
  assert.equal(isValidJobQueueMessage({ jobId: "a", extra: "secret" }), false);
  assert.equal(isValidJobQueueMessage({ jobId: "" }), false);
  assert.equal(isValidJobQueueMessage({ jobId: 123 }), false);
  assert.equal(isValidJobQueueMessage({ signature: "0xdead" }), false);
  assert.equal(isValidJobQueueMessage(null), false);
  assert.equal(isValidJobQueueMessage(["550e8400-e29b-41d4-a716-446655440000"]), false);
});

test("sanitizeProxyHeaders strips untrusted forwarding headers and keeps CF-Connecting-IP", () => {
  const incoming = new Headers({
    "CF-Connecting-IP": "203.0.113.10",
    "X-Forwarded-For": "198.51.100.1",
    "X-Real-IP": "198.51.100.2",
    "X-Client-IP": "198.51.100.3",
    "True-Client-IP": "198.51.100.4",
    Forwarded: "for=198.51.100.5",
    "CF-Connecting-IPv6": "2001:db8::1",
    "X-Cluster-Client-IP": "198.51.100.6",
    "X-CSRF-Token": "keep-me",
    Cookie: "__Host-ek_session=abc",
  });

  const out = sanitizeProxyHeaders(incoming);
  assert.equal(out.get("cf-connecting-ip"), "203.0.113.10");
  assert.equal(out.get("x-csrf-token"), "keep-me");
  assert.equal(out.get("cookie"), "__Host-ek_session=abc");
  for (const stripped of [
    "x-forwarded-for",
    "x-real-ip",
    "x-client-ip",
    "true-client-ip",
    "forwarded",
    "cf-connecting-ipv6",
    "x-cluster-client-ip",
  ]) {
    assert.equal(out.get(stripped), null, `${stripped} should have been stripped`);
  }
});

test("consumeRateLimitBucket handles first request, exhaustion, rollover, concurrency, and fail-closed DB error", async () => {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec("PRAGMA foreign_keys = ON;");
  sqliteDb.exec(MIGRATION_SQL);
  const d1 = makeSqliteD1Adapter(sqliteDb);

  const now = 1_766_000_000;
  const r1 = await consumeRateLimitBucket(d1, "ip:test", now, 600, 3);
  assert.deepEqual(r1, { allowed: true, count: 1, windowStart: now, expiresAt: now + 600 });

  const r2 = await consumeRateLimitBucket(d1, "ip:test", now + 10, 600, 3);
  assert.deepEqual(r2, { allowed: true, count: 2, windowStart: now, expiresAt: now + 600 });

  const r3 = await consumeRateLimitBucket(d1, "ip:test", now + 20, 600, 3);
  assert.deepEqual(r3, { allowed: true, count: 3, windowStart: now, expiresAt: now + 600 });

  // Exhausted inside window
  const r4 = await consumeRateLimitBucket(d1, "ip:test", now + 30, 600, 3);
  assert.deepEqual(r4, { allowed: false, reason: "RATE_LIMITED" });

  // Window rollover resets cleanly to 1
  const r5 = await consumeRateLimitBucket(d1, "ip:test", now + 600, 600, 3);
  assert.deepEqual(r5, { allowed: true, count: 1, windowStart: now + 600, expiresAt: now + 1200 });

  // Concurrent burst against limit = 5 -> exactly 5 allowed, 5 rate-limited
  const burst = await Promise.all(
    Array.from({ length: 10 }, () => consumeRateLimitBucket(d1, "ip:burst", now, 600, 5)),
  );
  assert.equal(burst.filter((x) => x.allowed).length, 5);
  assert.equal(burst.filter((x) => !x.allowed && x.reason === "RATE_LIMITED").length, 5);

  // Simulated D1 outage -> fail closed with QUOTA_DEGRADED
  const brokenD1 = {
    prepare() {
      return {
        bind() {
          return {
            async first() {
              throw new Error("D1 unavailable");
            },
          };
        },
      };
    },
  };
  const errRes = await consumeRateLimitBucket(brokenD1, "ip:outage", now, 600, 3);
  assert.deepEqual(errRes, { allowed: false, reason: "QUOTA_DEGRADED" });
});
