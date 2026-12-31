import assert from "node:assert/strict";
import test from "node:test";
import { CONTRACT_SELECTORS } from "../src/lib/contracts/constants.ts";
import {
  mergeLiveVaultState,
  readFamilyVaultLiveState,
} from "../src/lib/contracts/readOnlyRpc.ts";
import { deriveCheckInSummary } from "../src/lib/dashboard/status.ts";

const VAULT = "0xb29d2b4b77795516a849da94a5fcdb1396ad18d4";
const PREV_ACTIVATION_TS = 1798404538;
const LATEST_CHECKIN_TS = 1798471494;
const LATEST_DEADLINE_TS = 1800285894;
const INTERVAL_SEC = 14 * 86_400;
const GRACE_SEC = 7 * 86_400;

function word(val) {
  return "0x" + BigInt(val).toString(16).padStart(64, "0");
}

function jsonResp(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeRpcFetch({
  chainId = 97,
  status = 1,
  lastCheckIn = LATEST_CHECKIN_TS,
  deadline = LATEST_DEADLINE_TS,
  intervalSeconds = INTERVAL_SEC,
  graceSeconds = GRACE_SEC,
  depositsPaused = false,
  withdrawalsPaused = true,
  successionPaused = false,
} = {}) {
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.method === "eth_chainId") {
      return jsonResp(200, { jsonrpc: "2.0", id: 1, result: word(chainId) });
    }
    const data = body.params[0].data;
    const map = {
      [CONTRACT_SELECTORS.status]: word(status),
      [CONTRACT_SELECTORS.lastCheckIn]: word(lastCheckIn),
      [CONTRACT_SELECTORS.deadline]: word(deadline),
      [CONTRACT_SELECTORS.intervalSeconds]: word(intervalSeconds),
      [CONTRACT_SELECTORS.graceSeconds]: word(graceSeconds),
      [CONTRACT_SELECTORS.depositsPaused]: word(depositsPaused ? 1 : 0),
      [CONTRACT_SELECTORS.withdrawalsPaused]: word(withdrawalsPaused ? 1 : 0),
      [CONTRACT_SELECTORS.successionPaused]: word(successionPaused ? 1 : 0),
    };
    if (!(data in map)) {
      return jsonResp(500, { error: { message: `Unexpected selector ${data}` } });
    }
    return jsonResp(200, { jsonrpc: "2.0", id: 1, result: map[data] });
  };
}

// ---------------------------------------------------------------------------
// 1. Live on-chain read replaces stale D1 activation timestamp & deadline
// ---------------------------------------------------------------------------
test("readFamilyVaultLiveState reads authoritative timestamps, deadline, and pause flags from Chain 97", async () => {
  const live = await readFamilyVaultLiveState(VAULT, { fetchImpl: makeRpcFetch() });
  assert.deepEqual(live, {
    status: "active",
    lastCheckInAt: LATEST_CHECKIN_TS,
    deadlineAt: LATEST_DEADLINE_TS,
    intervalSeconds: INTERVAL_SEC,
    graceSeconds: GRACE_SEC,
    depositsPaused: false,
    withdrawalsPaused: true,
    successionPaused: false,
  });

  const staleVault = {
    vaultAddress: VAULT,
    factoryAddress: "0x30a904308e8bd903e236e93b4e09342b0a09d08f",
    tokenAddress: "0xbd875fbc6048461f703691793049da082cef9e78",
    status: "active",
    reserveBps: 7000,
    intervalSeconds: INTERVAL_SEC,
    graceSeconds: GRACE_SEC,
    lastCheckInAt: PREV_ACTIVATION_TS,
    deadlineAt: PREV_ACTIVATION_TS + INTERVAL_SEC + GRACE_SEC,
    onchainNonce: "0",
    depositsPaused: false,
    withdrawalsPaused: false,
    successionPaused: false,
    beneficiaryCount: 2,
    createdBlock: 1,
    lastSyncedBlock: 2,
  };

  const merged = mergeLiveVaultState(staleVault, live);
  assert.equal(merged.lastCheckInAt, LATEST_CHECKIN_TS);
  assert.equal(merged.deadlineAt, LATEST_DEADLINE_TS);
  assert.equal(merged.withdrawalsPaused, true);
  assert.equal(merged.depositsPaused, false);
  assert.equal(merged.successionPaused, false);

  const summary = deriveCheckInSummary(merged, LATEST_CHECKIN_TS + 10);
  assert.equal(summary.lastCheckInAt, LATEST_CHECKIN_TS);
  assert.equal(summary.deadlineAt, LATEST_DEADLINE_TS);
});

// ---------------------------------------------------------------------------
// 2. Stale response rejection
// ---------------------------------------------------------------------------
test("mergeLiveVaultState rejects older on-chain lastCheckIn from overwriting newer verified state", () => {
  const newerVault = {
    status: "active",
    lastCheckInAt: LATEST_CHECKIN_TS,
    deadlineAt: LATEST_DEADLINE_TS,
    intervalSeconds: INTERVAL_SEC,
    graceSeconds: GRACE_SEC,
    depositsPaused: false,
    withdrawalsPaused: false,
    successionPaused: false,
  };

  const olderLive = {
    status: "active",
    lastCheckInAt: PREV_ACTIVATION_TS,
    deadlineAt: PREV_ACTIVATION_TS + INTERVAL_SEC + GRACE_SEC,
    intervalSeconds: INTERVAL_SEC,
    graceSeconds: GRACE_SEC,
    depositsPaused: true,
    withdrawalsPaused: true,
    successionPaused: true,
  };

  const result = mergeLiveVaultState(newerVault, olderLive);
  assert.equal(result.lastCheckInAt, LATEST_CHECKIN_TS);
  assert.equal(result.deadlineAt, LATEST_DEADLINE_TS);
  assert.equal(result.depositsPaused, false);
  assert.equal(result.withdrawalsPaused, false);
  assert.equal(result.successionPaused, false);
});

// ---------------------------------------------------------------------------
// 3. Failed RPC read & wrong chain fail closed with zero fabricated timestamps
// ---------------------------------------------------------------------------
test("readFamilyVaultLiveState fails closed on wrong chain, HTTP error, and malformed payload", async () => {
  await assert.rejects(
    () => readFamilyVaultLiveState(VAULT, { fetchImpl: makeRpcFetch({ chainId: 1 }) }),
    /chain ID/i,
  );

  await assert.rejects(
    () =>
      readFamilyVaultLiveState(VAULT, {
        fetchImpl: async () => jsonResp(503, { error: { message: "unavailable" } }),
      }),
    /RPC HTTP 503/,
  );

  await assert.rejects(
    () =>
      readFamilyVaultLiveState(VAULT, {
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(init.body);
          if (body.method === "eth_chainId") return jsonResp(200, { jsonrpc: "2.0", id: 1, result: word(97) });
          return jsonResp(200, { jsonrpc: "2.0", id: 1, result: "0x" });
        },
      }),
    /Malformed/,
  );

  // When live state is null (RPC failed), mergeLiveVaultState leaves existing vault untouched without inventing timestamps
  const existing = {
    status: "active",
    lastCheckInAt: null,
    deadlineAt: null,
    intervalSeconds: INTERVAL_SEC,
    graceSeconds: GRACE_SEC,
    depositsPaused: false,
    withdrawalsPaused: false,
    successionPaused: false,
  };
  assert.deepEqual(mergeLiveVaultState(existing, null), existing);
});
