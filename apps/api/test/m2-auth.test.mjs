import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { Wallet } from "ethers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_PATH = path.resolve(__dirname, "..", "drizzle", "0000_initial_schema.sql");
const MIGRATION_SQL = fs.readFileSync(MIGRATION_PATH, "utf8");

// Import Worker app bundled by Wrangler/esbuild or directly via Node TS loader.
// We test the actual bundled Worker output built by esbuild/wrangler to match production runtime 1:1.
import { build } from "esbuild";

const OUT_DIR = path.resolve(__dirname, ".tmp-m2-bundle");
fs.mkdirSync(OUT_DIR, { recursive: true });
const BUNDLE_FILE = path.join(OUT_DIR, "worker.mjs");

await build({
  entryPoints: [path.resolve(__dirname, "..", "src", "index.ts")],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  outfile: BUNDLE_FILE,
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker", "browser", "import", "default"],
});

const { app } = await import(`file://${BUNDLE_FILE.replaceAll("\\", "/")}`);

const ORIGIN = "https://everkeep.pages.dev";
const TEST_IP_KEY = "test-rate-limit-hmac-secret-32-bytes-ok";

function makeD1(sqliteDb) {
  const wrapStmt = (sql, boundArgs = []) => ({
    sql,
    boundArgs,
    bind(...args) {
      return wrapStmt(sql, args);
    },
    async first() {
      const row = sqliteDb.prepare(sql).get(...boundArgs);
      return row ?? null;
    },
    async run() {
      const res = sqliteDb.prepare(sql).run(...boundArgs);
      return { success: true, meta: { changes: Number(res.changes ?? 0) } };
    },
  });

  return {
    prepare(sql) {
      return wrapStmt(sql);
    },
    async batch(statements) {
      sqliteDb.exec("BEGIN IMMEDIATE;");
      try {
        const results = [];
        for (const s of statements) {
          const res = sqliteDb.prepare(s.sql).run(...s.boundArgs);
          results.push({ success: true, meta: { changes: Number(res.changes ?? 0) } });
        }
        sqliteDb.exec("COMMIT;");
        return results;
      } catch (err) {
        sqliteDb.exec("ROLLBACK;");
        throw err;
      }
    },
  };
}

function makeEnv(overrides = {}) {
  const sqliteDb = new DatabaseSync(":memory:");
  sqliteDb.exec("PRAGMA foreign_keys = ON;");
  sqliteDb.exec(MIGRATION_SQL);

  const env = {
    DB: makeD1(sqliteDb),
    JOBS_QUEUE: { async send() {} },
    DLQ: { async send() {} },
    EDGE_RATE_LIMITER: { async limit() { return { success: true }; } },
    ENVIRONMENT: "preview",
    CHAIN_ID: "97",
    FACTORY_ADDRESS: "0x5f4ae696ac5ba2456b3f5beac07cb83efa3d4b94",
    CUSDC_MOCK_ADDRESS: "0xbd875fbc6048461f703691793049da082cef9e78",
    USDC_MOCK_ADDRESS: "0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc",
    BSC_TESTNET_RPC_PRIMARY: "https://bsc-testnet-dataseed.bnbchain.org",
    BSC_TESTNET_RPC_FALLBACK: "https://bsc-testnet-rpc.publicnode.com",
    MAX_CHECK_IN_SIG_LIFETIME_SECONDS: "900",
    QUEUE_OPS_SOFT_CAP_DAILY: "6000",
    D1_WRITES_SOFT_CAP_DAILY: "70000",
    RESEND_EMAILS_SOFT_CAP_DAILY: "80",
    RETENTION_NOTIFICATION_DAYS: "30",
    MAX_REORG_SEARCH_DEPTH: "100",
    RATE_LIMIT_IP_KEY: TEST_IP_KEY,
    ...overrides,
  };

  return { sqliteDb, env };
}

async function req(env, urlPath, init = {}) {
  const headers = new Headers(init.headers || {});
  if (!headers.has("cf-connecting-ip")) {
    headers.set("cf-connecting-ip", "203.0.113.42");
  }
  if (init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const url = urlPath.startsWith("http") ? urlPath : `${ORIGIN}${urlPath}`;
  return app.fetch(new Request(url, { ...init, headers }), env);
}

function extractCookieValue(setCookieHeader, name) {
  assert.ok(setCookieHeader, "Missing Set-Cookie header");
  const match = setCookieHeader.match(new RegExp(`${name}=([^;]+)`));
  assert.ok(match, `Cookie ${name} not found in ${setCookieHeader}`);
  return match[1];
}

test("1-2. generates unpredictable, chain-97-bound nonces with 5-minute expiry", async () => {
  const { env, sqliteDb } = makeEnv();
  const w = Wallet.createRandom();

  const r1 = await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    body: JSON.stringify({ walletAddress: w.address, chainId: 97 }),
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get("cache-control"), "no-store");
  const b1 = await r1.json();
  assert.match(b1.nonce, /^[0-9a-f]{64}$/);
  assert.equal(b1.chainId, 97);
  assert.ok(b1.message.includes(`Chain ID: 97`));
  assert.ok(b1.message.includes(w.address.toLowerCase()));
  assert.ok(b1.message.includes(b1.nonce));

  const r2 = await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    body: JSON.stringify({ walletAddress: w.address }),
  });
  const b2 = await r2.json();
  assert.notEqual(b1.nonce, b2.nonce);
  assert.equal(b2.expiresAt - b1.expiresAt <= 5, true);

  const row = sqliteDb.prepare("SELECT chain_id, consumed_at FROM auth_nonces WHERE nonce = ?").get(b1.nonce);
  assert.equal(row.chain_id, 97);
  assert.equal(row.consumed_at, null);
});

test("3-4, 9-11, 15. full verify flow creates hashed session, __Host- cookie, revokes prior session, and blocks replay", async () => {
  const { env, sqliteDb } = makeEnv();
  const w = Wallet.createRandom();

  // First login
  const n1 = await (await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    body: JSON.stringify({ walletAddress: w.address }),
  })).json();
  const sig1 = await w.signMessage(n1.message);

  const v1 = await req(env, "/api/v1/auth/verify", {
    method: "POST",
    body: JSON.stringify({ walletAddress: w.address, nonce: n1.nonce, signature: sig1, chainId: 97 }),
  });
  assert.equal(v1.status, 200);
  const setCookie = v1.headers.get("set-cookie");
  assert.ok(setCookie.startsWith("__Host-ek_session="));
  assert.ok(setCookie.includes("HttpOnly"));
  assert.ok(setCookie.includes("Secure"));
  assert.ok(setCookie.includes("SameSite=Lax"));
  assert.ok(setCookie.includes("Path=/"));
  assert.ok(setCookie.includes("Max-Age=86400"));
  assert.ok(!/Domain=/i.test(setCookie), "__Host- cookie MUST NOT have Domain attribute");

  const tok1 = extractCookieValue(setCookie, "__Host-ek_session");
  const body1 = await v1.json();
  assert.equal(body1.user.walletAddress, w.address.toLowerCase());
  assert.equal(body1.user.emailVerified, false);
  assert.match(body1.csrfToken, /^[0-9a-f]{64}$/);
  assert.equal(body1.sessionToken, undefined, "Raw session token must never be returned in JSON");

  // Confirm raw token is NOT stored in DB (only hash)
  const storedSession = sqliteDb.prepare("SELECT token_hash, csrf_token_hash FROM auth_sessions").get();
  assert.notEqual(storedSession.token_hash, tok1);
  assert.notEqual(storedSession.csrf_token_hash, body1.csrfToken);

  // Replay of same consumed nonce MUST fail
  const replay = await req(env, "/api/v1/auth/verify", {
    method: "POST",
    body: JSON.stringify({ walletAddress: w.address, nonce: n1.nonce, signature: sig1 }),
  });
  assert.equal(replay.status, 401);

  // Valid session reads /api/v1/me
  const me1 = await req(env, "/api/v1/me", { headers: { cookie: `__Host-ek_session=${tok1}` } });
  assert.equal(me1.status, 200);
  const meBody = await me1.json();
  assert.equal(typeof meBody.sessionExpiresAt, "number");
  assert.ok(meBody.sessionExpiresAt > Math.floor(Date.now() / 1000));
  assert.deepEqual(
    {
      walletAddress: meBody.walletAddress,
      emailMasked: meBody.emailMasked,
      emailVerified: meBody.emailVerified,
      vaultAddress: meBody.vaultAddress,
    },
    {
      walletAddress: w.address.toLowerCase(),
      emailMasked: null,
      emailVerified: false,
      vaultAddress: null,
    },
  );

  // Second login MUST revoke first session (prevents session fixation)
  const n2 = await (await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    body: JSON.stringify({ walletAddress: w.address }),
  })).json();
  const sig2 = await w.signMessage(n2.message);
  const v2 = await req(env, "/api/v1/auth/verify", {
    method: "POST",
    body: JSON.stringify({ walletAddress: w.address, nonce: n2.nonce, signature: sig2 }),
  });
  assert.equal(v2.status, 200);
  const tok2 = extractCookieValue(v2.headers.get("set-cookie"), "__Host-ek_session");

  const oldMe = await req(env, "/api/v1/me", { headers: { cookie: `__Host-ek_session=${tok1}` } });
  assert.equal(oldMe.status, 401);
  const newMe = await req(env, "/api/v1/me", { headers: { cookie: `__Host-ek_session=${tok2}` } });
  assert.equal(newMe.status, 200);
});

test("5-8. rejects invalid sig, wrong wallet, wrong chainId, and expired challenge", async () => {
  const { env, sqliteDb } = makeEnv();
  const wA = Wallet.createRandom();
  const wB = Wallet.createRandom();

  // Wrong chain on /nonce and /verify
  const badChainNonce = await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    body: JSON.stringify({ walletAddress: wA.address, chainId: 56 }),
  });
  assert.equal(badChainNonce.status, 400);

  const n = await (await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    body: JSON.stringify({ walletAddress: wA.address }),
  })).json();
  const sigA = await wA.signMessage(n.message);
  const sigB = await wB.signMessage(n.message);

  // Wrong chain on /verify
  assert.equal(
    (await req(env, "/api/v1/auth/verify", {
      method: "POST",
      body: JSON.stringify({ walletAddress: wA.address, nonce: n.nonce, signature: sigA, chainId: 1 }),
    })).status,
    400,
  );

  // Wrong wallet signer
  assert.equal(
    (await req(env, "/api/v1/auth/verify", {
      method: "POST",
      body: JSON.stringify({ walletAddress: wA.address, nonce: n.nonce, signature: sigB }),
    })).status,
    401,
  );

  // Invalid signature bytes
  assert.equal(
    (await req(env, "/api/v1/auth/verify", {
      method: "POST",
      body: JSON.stringify({ walletAddress: wA.address, nonce: n.nonce, signature: "0x" + "11".repeat(65) }),
    })).status,
    401,
  );

  // Expired challenge
  sqliteDb.prepare("UPDATE auth_nonces SET expires_at = 1 WHERE nonce = ?").run(n.nonce);
  assert.equal(
    (await req(env, "/api/v1/auth/verify", {
      method: "POST",
      body: JSON.stringify({ walletAddress: wA.address, nonce: n.nonce, signature: sigA }),
    })).status,
    401,
  );
});

test("12-14. enforces expired session, CSRF rotation, Origin check, and logout revocation", async () => {
  const { env, sqliteDb } = makeEnv();
  const w = Wallet.createRandom();

  const n = await (await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    body: JSON.stringify({ walletAddress: w.address }),
  })).json();
  const sig = await w.signMessage(n.message);
  const v = await req(env, "/api/v1/auth/verify", {
    method: "POST",
    body: JSON.stringify({ walletAddress: w.address, nonce: n.nonce, signature: sig }),
  });
  const tok = extractCookieValue(v.headers.get("set-cookie"), "__Host-ek_session");
  const { csrfToken: csrf1 } = await v.json();

  // Rotate CSRF token via GET /api/v1/auth/csrf
  const csrfRes = await req(env, "/api/v1/auth/csrf", { headers: { cookie: `__Host-ek_session=${tok}` } });
  assert.equal(csrfRes.status, 200);
  assert.equal(csrfRes.headers.get("cache-control"), "no-store");
  const { csrfToken: csrf2 } = await csrfRes.json();
  assert.notEqual(csrf1, csrf2);

  // Wrong Origin rejected
  const badOrigin = await req(env, "/api/v1/auth/logout", {
    method: "POST",
    headers: { cookie: `__Host-ek_session=${tok}`, origin: "https://evil.example", "x-csrf-token": csrf2 },
  });
  assert.equal(badOrigin.status, 403);
  assert.equal((await badOrigin.json()).error.code, "ORIGIN_REJECTED");

  // Stale CSRF token rejected
  const staleCsrf = await req(env, "/api/v1/auth/logout", {
    method: "POST",
    headers: { cookie: `__Host-ek_session=${tok}`, origin: ORIGIN, "x-csrf-token": csrf1 },
  });
  assert.equal(staleCsrf.status, 403);
  assert.equal((await staleCsrf.json()).error.code, "CSRF_INVALID");

  // Valid logout revokes session & clears cookie
  const logout = await req(env, "/api/v1/auth/logout", {
    method: "POST",
    headers: { cookie: `__Host-ek_session=${tok}`, origin: ORIGIN, "x-csrf-token": csrf2 },
  });
  assert.equal(logout.status, 200);
  assert.ok(logout.headers.get("set-cookie").includes("Max-Age=0"));

  // Subsequent /me returns 401
  assert.equal(
    (await req(env, "/api/v1/me", { headers: { cookie: `__Host-ek_session=${tok}` } })).status,
    401,
  );

  // Test expired session directly
  const n2 = await (await req(env, "/api/v1/auth/nonce", {
    method: "POST",
    body: JSON.stringify({ walletAddress: w.address }),
  })).json();
  const v2 = await req(env, "/api/v1/auth/verify", {
    method: "POST",
    body: JSON.stringify({ walletAddress: w.address, nonce: n2.nonce, signature: await w.signMessage(n2.message) }),
  });
  const tok2 = extractCookieValue(v2.headers.get("set-cookie"), "__Host-ek_session");
  sqliteDb.prepare("UPDATE auth_sessions SET expires_at = 1 WHERE revoked_at IS NULL").run();
  assert.equal(
    (await req(env, "/api/v1/me", { headers: { cookie: `__Host-ek_session=${tok2}` } })).status,
    401,
  );
});

test("16-17. enforces authoritative D1 IP rate limit against wallet rotation and fails closed on DB/secret failure", async () => {
  const { env } = makeEnv();

  // Rotating 21 different claimed wallet addresses from the SAME IP MUST trigger 429 on the 21st /verify!
  let lastStatus = 0;
  let lastCode = "";
  for (let i = 0; i < 21; i++) {
    const w = Wallet.createRandom();
    const res = await req(env, "/api/v1/auth/verify", {
      method: "POST",
      headers: { "cf-connecting-ip": "198.51.100.77" },
      body: JSON.stringify({
        walletAddress: w.address,
        nonce: "ab".repeat(32),
        signature: "0x" + "22".repeat(65),
      }),
    });
    lastStatus = res.status;
    lastCode = (await res.json()).error.code;
  }
  assert.equal(lastStatus, 429);
  assert.equal(lastCode, "RATE_LIMITED");

  // Missing RATE_LIMIT_IP_KEY fails closed with 503 QUOTA_DEGRADED
  const { env: noSecretEnv } = makeEnv({ RATE_LIMIT_IP_KEY: undefined });
  const rNoSecret = await req(noSecretEnv, "/api/v1/auth/nonce", {
    method: "POST",
    body: JSON.stringify({ walletAddress: Wallet.createRandom().address }),
  });
  assert.equal(rNoSecret.status, 503);
  assert.equal((await rNoSecret.json()).error.code, "QUOTA_DEGRADED");

  // Broken D1 fails closed with 503 QUOTA_DEGRADED (no stack leak)
  const { env: brokenEnv } = makeEnv({
    DB: {
      prepare() {
        return {
          bind() {
            return {
              async first() { throw new Error("sensitive-d1-error"); },
              async run() { throw new Error("sensitive-d1-error"); },
            };
          },
        };
      },
      async batch() { throw new Error("sensitive-d1-error"); },
    },
  });
  const rBroken = await req(brokenEnv, "/api/v1/auth/nonce", {
    method: "POST",
    body: JSON.stringify({ walletAddress: Wallet.createRandom().address }),
  });
  assert.equal(rBroken.status, 503);
  const brokenText = await rBroken.text();
  assert.ok(!brokenText.includes("sensitive-d1-error"));
  assert.ok(brokenText.includes("QUOTA_DEGRADED"));
});
