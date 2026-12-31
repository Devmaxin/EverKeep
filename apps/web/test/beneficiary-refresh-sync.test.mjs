import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { syncVaultState } from "../src/lib/api/vaultManagementApi.ts";
import { createSubmissionGuard } from "../src/lib/contracts/txLifecycle.ts";
import { createWalletProviderRegistry } from "../src/lib/walletConnect.ts";

const PANEL_PATH = path.resolve(
  import.meta.dirname,
  "..",
  "src",
  "components",
  "vault",
  "BeneficiaryAllocationPanel.tsx",
);

function mockJson(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("syncVaultState invokes POST /api/v1/vaults/mine/sync with CSRF token and credentials", async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, init });
    if (url === "/api/v1/auth/csrf") {
      return mockJson(200, { csrfToken: "csrf-test-token" });
    }
    if (url === "/api/v1/vaults/mine/sync") {
      return mockJson(200, {
        ok: true,
        blockNumber: 151533300,
        blockHash: "0x" + "1".repeat(64),
        status: "active",
        beneficiaryCount: 2,
        rpcCalls: 13,
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const res = await syncVaultState(mockFetch);
  assert.equal(res.ok, true);
  assert.equal(res.beneficiaryCount, 2);
  assert.equal(res.blockNumber, 151533300);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "/api/v1/auth/csrf");
  assert.equal(calls[1].url, "/api/v1/vaults/mine/sync");
  assert.equal(calls[1].init.method, "POST");
  assert.equal(calls[1].init.credentials, "include");
  assert.equal(calls[1].init.headers["X-CSRF-Token"], "csrf-test-token");
});

test("syncVaultState surfaces backend errors instead of swallowing them", async () => {
  const mockFetch = async (url) => {
    if (url === "/api/v1/auth/csrf") {
      return mockJson(200, { csrfToken: "csrf-test-token" });
    }
    return mockJson(503, {
      error: { code: "RELAYER_UNAVAILABLE", message: "Unable to verify vault state on Chain 97." },
    });
  };

  await assert.rejects(
    () => syncVaultState(mockFetch),
    (err) => err instanceof Error && /Unable to verify vault state/i.test(err.message),
  );
});

test("submission guard blocks duplicate concurrent Refresh chain state submissions", () => {
  const guard = createSubmissionGuard();
  assert.equal(guard.tryAcquire(), true);
  assert.equal(guard.tryAcquire(), false);
  guard.release();
  assert.equal(guard.tryAcquire(), true);
  guard.release();
});

test("active wallet provider registry resolves WalletConnect without injected MetaMask", () => {
  const wcProvider = { request: async () => "0x61", connect: async () => {}, disconnect: async () => {} };
  const registry = createWalletProviderRegistry({ getInjectedMetaMask: () => null });
  registry.setActiveSource("walletconnect", wcProvider);
  assert.equal(registry.getActiveProvider(), wcProvider);
});

test("BeneficiaryAllocationPanel wires Refresh chain state to syncVaultState, active provider, feedback, and reload", () => {
  const src = fs.readFileSync(PANEL_PATH, "utf8");
  assert.match(src, /onClick=\{\(\) => void handleRefreshChainState\(\)\}/);
  assert.match(src, /syncGuardRef\.current\.tryAcquire\(\)/);
  assert.match(src, /const syncRes = await syncVaultState\(\);/);
  assert.match(src, /onConfirmed\(\);/);
  assert.match(src, /setSuccessNote\(/);
  assert.match(src, /setPanelError\(/);
  assert.match(src, /syncGuardRef\.current\.release\(\)/);
  assert.match(src, /getActiveWalletProvider\(\)/);
  assert.doesNotMatch(src.slice(src.indexOf("refreshOnchainPending"), src.indexOf("totalBps")), /detectMetaMaskProvider/);
});

test("BeneficiariesPage refreshes in place without unmounting BeneficiaryAllocationPanel", () => {
  const pagePath = path.resolve(import.meta.dirname, "..", "src", "pages", "app", "BeneficiariesPage.tsx");
  const src = fs.readFileSync(pagePath, "utf8");
  assert.doesNotMatch(src, /window\.location\.reload/);
  assert.match(src, /const load = useCallback\(async \(opts\?: \{ silent\?: boolean \}\)/);
  assert.match(src, /if \(!opts\?\.silent\) setLoading\(true\);/);
  assert.match(src, /if \(!opts\?\.silent\) setLoading\(false\);/);
  assert.match(src, /onConfirmed=\{\(\) => void load\(\{ silent: true \}\)\}/);
});
