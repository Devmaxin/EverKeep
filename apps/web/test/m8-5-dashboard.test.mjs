import assert from "node:assert/strict";
import test from "node:test";
import {
  BSC_TESTNET_CHAIN_ID,
  CURRENT_VAULT_FACTORY_ADDRESS,
  CUSDC_MOCK_ADDRESS,
  LEGACY_VAULT_FACTORY_ADDRESS,
  MAX_BENEFICIARIES,
  ZERO_ADDRESS,
} from "../src/lib/contracts/constants.ts";
import { readFactoryVaultForOwner } from "../src/lib/contracts/readOnlyRpc.ts";
import {
  fetchCheckInHistory,
  fetchDashboardBeneficiaries,
  fetchMyVault,
  fetchVaultTransactions,
} from "../src/lib/api/dashboardApi.ts";
import {
  deriveCheckInSummary,
  formatRemainingTime,
  mergeRecentActivity,
} from "../src/lib/dashboard/status.ts";
import {
  defaultBalanceDecryptor,
  formatConfidentialAmount,
  maskBalanceValue,
} from "../src/lib/fhe/confidentialBalance.ts";
import { AuthApiError } from "../src/lib/authApi.ts";

const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const SAMPLE_VAULT = "0x1111111111111111111111111111111111111111";

function jsonResp(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ---------------------------------------------------------------------------
// 1. Contract constants — exact M7 Factory & Chain 97
// ---------------------------------------------------------------------------
test("uses current M7 VaultFactory and never substitutes legacy Factory", () => {
  assert.equal(BSC_TESTNET_CHAIN_ID, 97);
  assert.equal(CURRENT_VAULT_FACTORY_ADDRESS, "0x30a904308e8bd903E236E93B4E09342B0A09D08F");
  assert.notEqual(CURRENT_VAULT_FACTORY_ADDRESS, LEGACY_VAULT_FACTORY_ADDRESS);
  assert.equal(CUSDC_MOCK_ADDRESS, "0xbD875FBC6048461f703691793049Da082CeF9e78");
  assert.equal(MAX_BENEFICIARIES, 5);
});

// ---------------------------------------------------------------------------
// 2. Read-only Chain 97 RPC helper
// ---------------------------------------------------------------------------
test("readFactoryVaultForOwner queries M7 Factory vaultOf and vaultCount on Chain 97", async () => {
  const calls = [];
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (body.method === "eth_chainId") return jsonResp(200, { jsonrpc: "2.0", id: 1, result: "0x61" });
    if (body.params[0].data.startsWith("0x0709df45")) {
      return jsonResp(200, { jsonrpc: "2.0", id: 1, result: "0x" + "0".repeat(64) });
    }
    return jsonResp(200, { jsonrpc: "2.0", id: 1, result: "0x0" });
  };

  const summary = await readFactoryVaultForOwner(OWNER, { fetchImpl: mockFetch });
  assert.equal(summary.chainId, 97);
  assert.equal(summary.factoryAddress, CURRENT_VAULT_FACTORY_ADDRESS);
  assert.equal(summary.vaultAddress, null);
  assert.equal(summary.vaultCount, 0);
  assert.equal(calls.filter((c) => c.method === "eth_call")[0].params[0].to, CURRENT_VAULT_FACTORY_ADDRESS);
});

test("readFactoryVaultForOwner rejects non-97 chain responses", async () => {
  const mockFetch = async () => jsonResp(200, { jsonrpc: "2.0", id: 1, result: "0x1" });
  await assert.rejects(() => readFactoryVaultForOwner(OWNER, { fetchImpl: mockFetch }), /chain ID/i);
});

// ---------------------------------------------------------------------------
// 3. Backend dashboard API client
// ---------------------------------------------------------------------------
test("fetchMyVault returns null on 404 (first-time user with no vault)", async () => {
  const res = await fetchMyVault({
    fetchImpl: async (url, init) => {
      assert.equal(url, "/api/v1/vaults/mine");
      assert.equal(init.credentials, "include");
      return jsonResp(404, { error: { code: "NOT_FOUND", message: "No vault", requestId: "r1" } });
    },
  });
  assert.equal(res, null);
});

test("fetchMyVault returns real vault record and handles 401/network errors", async () => {
  const vault = await fetchMyVault({
    fetchImpl: async () =>
      jsonResp(200, {
        vaultAddress: SAMPLE_VAULT,
        factoryAddress: CURRENT_VAULT_FACTORY_ADDRESS,
        tokenAddress: CUSDC_MOCK_ADDRESS,
        status: "active",
        reserveBps: 7000,
        intervalSeconds: 1209600,
        graceSeconds: 604800,
        lastCheckInAt: 1700000000,
        deadlineAt: 1701209600,
        onchainNonce: "0",
        depositsPaused: false,
        withdrawalsPaused: false,
        successionPaused: false,
        beneficiaryCount: 0,
        createdBlock: 150871600,
        lastSyncedBlock: 150871610,
      }),
  });
  assert.equal(vault.vaultAddress, SAMPLE_VAULT);

  await assert.rejects(
    () => fetchMyVault({ fetchImpl: async () => jsonResp(401, {}) }),
    (err) => err instanceof AuthApiError && err.status === 401 && err.code === "UNAUTHENTICATED",
  );

  await assert.rejects(
    () =>
      fetchMyVault({
        fetchImpl: async () => {
          throw new TypeError("offline");
        },
      }),
    (err) => err instanceof AuthApiError && err.code === "NETWORK_ERROR",
  );
});

test("fetchDashboardBeneficiaries strips emailMasked so beneficiary emails are never exposed", async () => {
  const items = await fetchDashboardBeneficiaries({
    fetchImpl: async () =>
      jsonResp(200, {
        items: [
          {
            id: "b1",
            walletAddress: "0x2222222222222222222222222222222222222222",
            position: 0,
            emailMasked: "a***@example.com",
            emailVerified: true,
            walletBound: true,
            confirmedOnchain: false,
            lifecycleStatus: "wallet_bound",
            isActive: true,
          },
        ],
      }),
  });

  assert.equal(items.length, 1);
  assert.equal("emailMasked" in items[0], false);
  assert.equal("email" in items[0], false);
  assert.equal(items[0].emailVerified, true);
});

test("fetchDashboardBeneficiaries returns empty array when none exist", async () => {
  const items = await fetchDashboardBeneficiaries({
    fetchImpl: async () => jsonResp(200, { items: [] }),
  });
  assert.deepEqual(items, []);
});

test("fetchVaultTransactions and fetchCheckInHistory handle empty lists", async () => {
  const txs = await fetchVaultTransactions({ fetchImpl: async () => jsonResp(200, { items: [] }) });
  const cis = await fetchCheckInHistory({ fetchImpl: async () => jsonResp(200, { items: [] }) });
  assert.deepEqual(txs, []);
  assert.deepEqual(cis, []);
});

// ---------------------------------------------------------------------------
// 4. Check-in status derivation (no guessed deadlines)
// ---------------------------------------------------------------------------
const baseVault = {
  vaultAddress: SAMPLE_VAULT,
  factoryAddress: CURRENT_VAULT_FACTORY_ADDRESS,
  tokenAddress: CUSDC_MOCK_ADDRESS,
  status: "active",
  reserveBps: 7000,
  intervalSeconds: 14 * 86400,
  graceSeconds: 7 * 86400,
  lastCheckInAt: 1000,
  // Matches FamilyVault.deadline() = lastCheckIn + intervalSeconds + graceSeconds
  deadlineAt: 1000 + 14 * 86400 + 7 * 86400,
  onchainNonce: "0",
  depositsPaused: false,
  withdrawalsPaused: false,
  successionPaused: false,
  beneficiaryCount: 0,
  createdBlock: 100,
  lastSyncedBlock: 105,
};

test("deriveCheckInSummary computes all lifecycle states accurately", () => {
  const regularDueAt = baseVault.deadlineAt - baseVault.graceSeconds;
  assert.equal(deriveCheckInSummary(null, 2000).state, "unavailable");
  assert.equal(deriveCheckInSummary({ ...baseVault, deadlineAt: null }, 2000).state, "unavailable");
  assert.equal(deriveCheckInSummary({ ...baseVault, successionPaused: true }, 2000).state, "paused");
  assert.equal(deriveCheckInSummary(baseVault, 2000).state, "current");
  assert.equal(deriveCheckInSummary(baseVault, regularDueAt - 48 * 3600).state, "approaching");
  assert.equal(deriveCheckInSummary(baseVault, regularDueAt).state, "due");
  assert.equal(deriveCheckInSummary(baseVault, regularDueAt + 100).state, "grace_active");
  assert.equal(deriveCheckInSummary(baseVault, baseVault.deadlineAt + 1).state, "succession_eligible");
  assert.equal(formatRemainingTime(90061), "1d 1h");
  assert.equal(formatRemainingTime(null), "Unavailable");
});

// ---------------------------------------------------------------------------
// 5. Recent activity merge & deduplication
// ---------------------------------------------------------------------------
test("mergeRecentActivity deduplicates shared txHash and sorts descending", () => {
  const hash = "0x" + "aa".repeat(32);
  const rows = mergeRecentActivity(
    [
      {
        txHash: hash,
        kind: "check_in",
        status: "confirmed",
        blockNumber: 123,
        blockHash: "0x" + "bb".repeat(32),
        confirmations: 12,
        createdAt: 2000,
      },
    ],
    [
      { id: "ci1", mode: "relayed", status: "confirmed", txHash: hash, createdAt: 2000 },
      { id: "ci2", mode: "direct", status: "pending", txHash: null, createdAt: 3000 },
    ],
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "ci:ci2");
  assert.equal(rows[1].id, `tx:${hash}`);
  assert.ok(rows[1].explorerUrl.includes(hash));
});

// ---------------------------------------------------------------------------
// 6. Confidential balance formatting & honest SDK unavailability
// ---------------------------------------------------------------------------
test("confidential balance helpers mask values and report unavailable without browser wallet", async () => {
  assert.equal(maskBalanceValue(), "••••••");
  assert.equal(formatConfidentialAmount(100_000_000n, 6), "100.00");
  assert.equal(formatConfidentialAmount(0n, 6), "0.00");
  assert.equal(defaultBalanceDecryptor.isAvailable(), false);
  await assert.rejects(
    () => defaultBalanceDecryptor.decryptForOwner({ vaultAddress: SAMPLE_VAULT, ownerAddress: OWNER }),
    /WALLET_UNAVAILABLE/,
  );
});

test("ZERO_ADDRESS constant is valid 20-byte zero address", () => {
  assert.equal(ZERO_ADDRESS.length, 42);
});
