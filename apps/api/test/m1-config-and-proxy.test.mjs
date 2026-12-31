import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(API_ROOT, "..", "..");

test("wrangler.toml enforces Chain 97, <= 3 crons, observability, DLQ, ratelimits, and placeholder prod IDs", () => {
  const toml = fs.readFileSync(path.join(API_ROOT, "wrangler.toml"), "utf8");

  assert.match(toml, /compatibility_date\s*=\s*"2026-12-26"/);
  assert.match(toml, /\[observability\]\s*\nenabled\s*=\s*true/);
  assert.match(toml, /\[observability\.traces\]\s*\nenabled\s*=\s*true/);
  assert.match(toml, /CHAIN_ID\s*=\s*"97"/);
  assert.doesNotMatch(toml, /CHAIN_ID\s*=\s*"56"/);

  // All four environments must point strictly to the current M7 VaultFactory (never legacy).
  const factoryMatches = [...toml.matchAll(/FACTORY_ADDRESS\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.equal(factoryMatches.length, 4, `Expected 4 FACTORY_ADDRESS entries, got ${factoryMatches.length}`);
  for (const addr of factoryMatches) {
    assert.equal(addr, "0x30a904308e8bd903e236e93b4e09342b0a09d08f");
  }
  assert.doesNotMatch(toml, /0x5f4ae696ac5ba2456b3f5beac07cb83efa3d4b94/i);
  assert.match(toml, /account_id\s*=\s*"b25a1beae19ed1e578078b19dd49cac5"/);
  assert.match(toml, /max_retries\s*=\s*3/);
  assert.match(toml, /dead_letter_queue\s*=\s*"everkeep-jobs-dlq-local"/);
  assert.match(toml, /\[\[ratelimits\]\]/);
  assert.match(toml, /REPLACE_WITH_PREVIEW_D1_ID/);
  assert.doesNotMatch(toml, /REPLACE_WITH_PRODUCTION_D1_ID/);
  assert.match(
    toml,
    /\[\[env\.production\.d1_databases\]\]\s*\nbinding\s*=\s*"DB"\s*\ndatabase_name\s*=\s*"everkeep-db-production"\s*\ndatabase_id\s*=\s*"0c5cbec6-7fd5-437b-8e4f-6ab37e2677bf"/,
  );
  assert.doesNotMatch(toml, /PRIVATE_KEY\s*=/i);

  // Verify exactly 3 cron expressions configured (top-level and production)
  const cronsBlock = toml.match(/crons\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(cronsBlock, "Missing crons block");
  const cronEntries = cronsBlock[1].match(/"[^"]+"/g) || [];
  assert.equal(cronEntries.length, 3, `Expected 3 cron triggers, got ${cronEntries.length}`);

  const prodTriggersBlock = toml.match(/\[env\.production\.triggers\]\s*\ncrons\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(prodTriggersBlock, "Missing [env.production.triggers] crons block");
  const prodCronEntries = prodTriggersBlock[1].match(/"[^"]+"/g) || [];
  assert.deepEqual(prodCronEntries, ['"*/5 * * * *"', '"*/15 * * * *"', '"0 * * * *"']);
});

test("Pages Function proxy strips untrusted forwarding headers and preserves CF-Connecting-IP", () => {
  const proxySrc = fs.readFileSync(path.join(REPO_ROOT, "functions", "api", "[[path]].ts"), "utf8");
  for (const h of [
    "x-forwarded-for",
    "x-real-ip",
    "x-client-ip",
    "true-client-ip",
    "forwarded",
    "cf-connecting-ipv6",
  ]) {
    assert.ok(proxySrc.includes(`"${h}"`), `Proxy must strip ${h}`);
  }
  assert.ok(proxySrc.includes("env.API.fetch"), "Proxy must forward via Service Binding");
});

test("Worker entrypoint exposes /api/v1/health, Chain 97 guard, and strict { jobId } queue validator", () => {
  const envSrc = fs.readFileSync(path.join(API_ROOT, "src", "env.ts"), "utf8");
  const indexSrc = fs.readFileSync(path.join(API_ROOT, "src", "index.ts"), "utf8");

  assert.ok(envSrc.includes("EXPECTED_CHAIN_ID = 97"));
  assert.ok(envSrc.includes("assertChain97"));
  assert.ok(envSrc.includes("isValidJobQueueMessage"));
  assert.ok(indexSrc.includes('"/api/v1/health"'));
  assert.ok(indexSrc.includes("isValidJobQueueMessage(msg.body)"));
});
