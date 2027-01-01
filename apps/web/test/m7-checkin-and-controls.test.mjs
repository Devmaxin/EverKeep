import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Interface } from "ethers";
import {
  FAMILY_VAULT_OWNER_CONTROLS_ABI,
  encodeCheckIn,
  encodePauseFlag,
  parseCheckedInReceipt,
  parsePauseFlagUpdatedReceipt,
  parseReserveUpdatedReceipt,
  parseScheduleUpdatedReceipt,
} from "../src/lib/contracts/abiEncoding.ts";
import {
  OWNER_CONTROL_EVENT_TOPICS,
  PAUSE_FLAG_KEYS,
} from "../src/lib/contracts/constants.ts";
import { createSubmissionGuard, submitMetaMaskTransaction } from "../src/lib/contracts/txLifecycle.ts";
import { deriveCheckInSummary } from "../src/lib/dashboard/status.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const OTHER = "0x1111111111111111111111111111111111111111";
const VAULT = "0xb29d2b4b77795516a849da94a5fcdb1396ad18d4";

const iface = new Interface(FAMILY_VAULT_OWNER_CONTROLS_ABI);

// ---------------------------------------------------------------------------
// 1. CheckedIn receipt validation
// ---------------------------------------------------------------------------
test("parseCheckedInReceipt accepts valid CheckedIn and rejects failed, wrong contract, or missing event", () => {
  const log = iface.encodeEventLog(iface.getEvent("CheckedIn"), [1798462000n, 1800276400n, false]);
  assert.equal(log.topics[0], OWNER_CONTROL_EVENT_TOPICS.checkedIn);

  const valid = {
    status: "0x1",
    to: VAULT,
    from: OWNER,
    logs: [{ address: VAULT, topics: log.topics, data: log.data }],
  };
  assert.deepEqual(parseCheckedInReceipt(valid, VAULT, OWNER), {
    timestamp: 1798462000n,
    deadline: 1800276400n,
    viaRelayer: false,
  });

  // Failed/reverted
  assert.equal(parseCheckedInReceipt({ ...valid, status: "0x0" }, VAULT, OWNER), null);
  // Wrong emitting contract
  assert.equal(
    parseCheckedInReceipt({ ...valid, logs: [{ address: OTHER, topics: log.topics, data: log.data }] }, VAULT, OWNER),
    null,
  );
  // Wrong tx destination
  assert.equal(parseCheckedInReceipt({ ...valid, to: OTHER }, VAULT, OWNER), null);
  // Wrong owner sender
  assert.equal(parseCheckedInReceipt({ ...valid, from: OTHER }, VAULT, OWNER), null);
  // Missing event
  assert.equal(parseCheckedInReceipt({ ...valid, logs: [] }, VAULT, OWNER), null);
});

// ---------------------------------------------------------------------------
// 2. Independent PauseFlagUpdated events
// ---------------------------------------------------------------------------
test("parsePauseFlagUpdatedReceipt distinguishes deposits, withdrawals, and succession flags", () => {
  const cases = [
    ["deposits", PAUSE_FLAG_KEYS.deposits, true],
    ["withdrawals", PAUSE_FLAG_KEYS.withdrawals, false],
    ["succession", PAUSE_FLAG_KEYS.succession, true],
  ];

  for (const [kind, flagKey, paused] of cases) {
    const log = iface.encodeEventLog(iface.getEvent("PauseFlagUpdated"), [flagKey, paused]);
    assert.equal(log.topics[0], OWNER_CONTROL_EVENT_TOPICS.pauseFlagUpdated);

    const receipt = {
      status: "0x1",
      to: VAULT,
      from: OWNER,
      logs: [{ address: VAULT, topics: log.topics, data: log.data }],
    };
    assert.deepEqual(parsePauseFlagUpdatedReceipt(receipt, VAULT, OWNER, kind, paused), { kind, paused });
    // Mismatched kind or boolean must fail
    assert.equal(parsePauseFlagUpdatedReceipt(receipt, VAULT, OWNER, kind, !paused), null);
    const otherKind = kind === "deposits" ? "withdrawals" : "deposits";
    assert.equal(parsePauseFlagUpdatedReceipt(receipt, VAULT, OWNER, otherKind, paused), null);
  }

  // Wrong contract rejected
  const badLog = iface.encodeEventLog(iface.getEvent("PauseFlagUpdated"), [PAUSE_FLAG_KEYS.deposits, true]);
  assert.equal(
    parsePauseFlagUpdatedReceipt(
      { status: "0x1", to: VAULT, from: OWNER, logs: [{ address: OTHER, topics: badLog.topics, data: badLog.data }] },
      VAULT,
      OWNER,
      "deposits",
      true,
    ),
    null,
  );
});

// ---------------------------------------------------------------------------
// 3. ReserveUpdated & ScheduleUpdated events
// ---------------------------------------------------------------------------
test("parseReserveUpdatedReceipt and parseScheduleUpdatedReceipt validate exact fields", () => {
  const rLog = iface.encodeEventLog(iface.getEvent("ReserveUpdated"), [6500]);
  assert.equal(rLog.topics[0], OWNER_CONTROL_EVENT_TOPICS.reserveUpdated);
  const rReceipt = {
    status: "0x1",
    to: VAULT,
    from: OWNER,
    logs: [{ address: VAULT, topics: rLog.topics, data: rLog.data }],
  };
  assert.deepEqual(parseReserveUpdatedReceipt(rReceipt, VAULT, OWNER, 6500), { newReserveBps: 6500 });
  assert.equal(parseReserveUpdatedReceipt(rReceipt, VAULT, OWNER, 7000), null);

  const sLog = iface.encodeEventLog(iface.getEvent("ScheduleUpdated"), [
    14n * 86_400n,
    7n * 86_400n,
    1800276400n,
  ]);
  assert.equal(sLog.topics[0], OWNER_CONTROL_EVENT_TOPICS.scheduleUpdated);
  const sReceipt = {
    status: "0x1",
    to: VAULT,
    from: OWNER,
    logs: [{ address: VAULT, topics: sLog.topics, data: sLog.data }],
  };
  assert.deepEqual(parseScheduleUpdatedReceipt(sReceipt, VAULT, OWNER, 14, 7), {
    intervalSeconds: 14n * 86_400n,
    graceSeconds: 7n * 86_400n,
    newDeadline: 1800276400n,
  });
  assert.equal(parseScheduleUpdatedReceipt(sReceipt, VAULT, OWNER, 30, 7), null);
});

// ---------------------------------------------------------------------------
// 4. Duplicate submission prevention & wrong chain/owner guards
// ---------------------------------------------------------------------------
test("submission guard blocks duplicate check-in / pause calls until released", () => {
  const guard = createSubmissionGuard();
  assert.equal(guard.tryAcquire(), true);
  assert.equal(guard.tryAcquire(), false);
  guard.release();
  assert.equal(guard.tryAcquire(), true);
});

test("submitMetaMaskTransaction rejects wrong chain and wrong owner for check-in and pause calls", async () => {
  const wrongChainProvider = {
    async request(args) {
      if (args.method === "eth_chainId") return "0x1";
      return [OWNER];
    },
  };
  await assert.rejects(
    () => submitMetaMaskTransaction(wrongChainProvider, { from: OWNER, to: VAULT, data: encodeCheckIn() }),
    /Chain ID 97/,
  );

  const wrongOwnerProvider = {
    async request(args) {
      if (args.method === "eth_chainId") return "0x61";
      if (args.method === "eth_accounts") return [OTHER];
      throw new Error("unexpected");
    },
  };
  await assert.rejects(
    () =>
      submitMetaMaskTransaction(wrongOwnerProvider, {
        from: OWNER,
        to: VAULT,
        data: encodePauseFlag("deposits", true),
      }),
    /account changed/i,
  );
});

// ---------------------------------------------------------------------------
// 5. Late check-in remains supported while vault is active
// ---------------------------------------------------------------------------
test("deriveCheckInSummary distinguishes grace_active and succession_eligible without blocking late check-in", () => {
  const baseVault = {
    vaultAddress: VAULT,
    factoryAddress: "0x30a904308e8bd903e236e93b4e09342b0a09d08f",
    tokenAddress: "0xbd875fbc6048461f703691793049da082cef9e78",
    status: "active",
    reserveBps: 7000,
    intervalSeconds: 14 * 86_400,
    graceSeconds: 7 * 86_400,
    lastCheckInAt: 1000,
    // Matches FamilyVault.deadline() = lastCheckIn + intervalSeconds + graceSeconds
    deadlineAt: 1000 + 14 * 86_400 + 7 * 86_400,
    onchainNonce: "0",
    depositsPaused: false,
    withdrawalsPaused: false,
    successionPaused: false,
    beneficiaryCount: 2,
    createdBlock: 1,
    lastSyncedBlock: 2,
  };
  const regularDueAt = baseVault.deadlineAt - baseVault.graceSeconds;

  assert.equal(deriveCheckInSummary(baseVault, regularDueAt + 10).state, "grace_active");
  assert.equal(deriveCheckInSummary(baseVault, baseVault.deadlineAt + 10).state, "succession_eligible");
  // Pausing succession alone marks paused state accurately in summary.
  assert.equal(
    deriveCheckInSummary({ ...baseVault, successionPaused: true }, regularDueAt + 10).state,
    "paused",
  );
});

// ---------------------------------------------------------------------------
// 6. CheckInPage TransactionReview & DashboardPage pause-state wiring
// ---------------------------------------------------------------------------
test("CheckInPage gates MetaMask behind explicit TransactionReview with all required fields", () => {
  const src = fs.readFileSync(path.join(__dirname, "../src/pages/app/CheckInPage.tsx"), "utf8");
  assert.ok(src.includes("<TransactionReview"), "Must render TransactionReview before MetaMask approval");
  assert.ok(src.includes("BNB Smart Chain Testnet (Chain ID 97)"), "Must display network");
  assert.ok(src.includes("FamilyVault"), "Must display contract name");
  assert.ok(src.includes("vault.vaultAddress"), "Must display full vault address");
  assert.ok(src.includes("checkIn()"), "Must display function name");
  assert.ok(src.includes("WRITE_SELECTORS.checkIn"), "Must display exact selector 0x183ff085");
  assert.ok(src.includes("0 tBNB"), "Must display zero transaction value");
  assert.ok(src.includes("if (!showReview) return;"), "Must block submission unless review is open");
  assert.ok(src.includes("setShowReview(false)"), "Must close review on cancel/invalidation/success");
  assert.ok(src.includes("guardRef.current.tryAcquire()"), "Must preserve submission guard");
});

test("DashboardPage passes all three independent pause flags and CheckInStatusCard handles undefined honestly", () => {
  const dashSrc = fs.readFileSync(path.join(__dirname, "../src/pages/app/DashboardPage.tsx"), "utf8");
  assert.ok(dashSrc.includes("depositsPaused={dashboard.vault.depositsPaused}"));
  assert.ok(dashSrc.includes("withdrawalsPaused={dashboard.vault.withdrawalsPaused}"));
  assert.ok(dashSrc.includes("successionPaused={dashboard.vault.successionPaused}"));

  const cardSrc = fs.readFileSync(path.join(__dirname, "../src/components/dashboard/CheckInStatusCard.tsx"), "utf8");
  assert.ok(cardSrc.includes("paused === undefined"), "Must not treat undefined pause state as unpaused");
  assert.ok(cardSrc.includes("{label}: Unavailable"), "Must display Unavailable for missing pause flags");
  assert.ok(!cardSrc.includes("Check in (planned)"), "Obsolete planned button must remain removed");
});
