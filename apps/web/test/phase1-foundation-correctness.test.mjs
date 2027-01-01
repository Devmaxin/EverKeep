import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { deriveCheckInSummary } from "../src/lib/dashboard/status.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOUR = 3600;
const DAY = 86_400;

const INTERVAL = 14 * DAY;
const GRACE = 7 * DAY;
const LAST_CHECK_IN = 1_700_000_000;
// Matches FamilyVault.deadline() = lastCheckIn + intervalSeconds + graceSeconds
const CONTRACT_DEADLINE = LAST_CHECK_IN + INTERVAL + GRACE;
const REGULAR_DUE = CONTRACT_DEADLINE - GRACE;

const baseVault = {
  vaultAddress: "0x747686f25823ffbf385b4f8a09d5c4db42f88521",
  factoryAddress: "0x30a904308e8bd903e236e93b4e09342b0a09d08f",
  tokenAddress: "0xbd875fbc6048461f703691793049da082cef9e78",
  status: "active",
  reserveBps: 7000,
  intervalSeconds: INTERVAL,
  graceSeconds: GRACE,
  lastCheckInAt: LAST_CHECK_IN,
  deadlineAt: CONTRACT_DEADLINE,
  onchainNonce: "0",
  depositsPaused: false,
  withdrawalsPaused: false,
  successionPaused: false,
  beneficiaryCount: 2,
  createdBlock: 100,
  lastSyncedBlock: 120,
};

test("Phase 1: contract deadline is never double-counted with graceSeconds", () => {
  const s = deriveCheckInSummary(baseVault, LAST_CHECK_IN + DAY);
  assert.equal(s.graceEndsAt, baseVault.deadlineAt);
  assert.equal(s.regularDueAt, baseVault.deadlineAt - baseVault.graceSeconds);
  assert.equal(s.regularDueAt, REGULAR_DUE);
  assert.equal(s.state, "current");
  assert.equal(s.label, "All good");
});

test("Phase 1: exact 72h, 24h, regular due, grace, and succession deadline boundaries", () => {
  // 1. Normal check-in window (> 72h before regular due)
  assert.equal(deriveCheckInSummary(baseVault, REGULAR_DUE - 72 * HOUR - 1).state, "current");

  // 2. Exactly 72h before regular due -> Due soon (approaching)
  const at72h = deriveCheckInSummary(baseVault, REGULAR_DUE - 72 * HOUR);
  assert.equal(at72h.state, "approaching");
  assert.equal(at72h.label, "Due soon");
  assert.equal(at72h.graceEndsAt, CONTRACT_DEADLINE);

  // Just over 24h before regular due -> still Due soon
  assert.equal(deriveCheckInSummary(baseVault, REGULAR_DUE - 24 * HOUR - 1).state, "approaching");

  // 3. Exactly 24h before regular due -> Due today (due)
  const at24h = deriveCheckInSummary(baseVault, REGULAR_DUE - 24 * HOUR);
  assert.equal(at24h.state, "due");
  assert.equal(at24h.label, "Due today");

  // 4. Exact regular due timestamp -> Due today (due), remainingSeconds === 0
  const atDue = deriveCheckInSummary(baseVault, REGULAR_DUE);
  assert.equal(atDue.state, "due");
  assert.equal(atDue.remainingSeconds, 0);

  // 5. Inside grace period (regularDue < now < deadlineAt)
  const inGrace = deriveCheckInSummary(baseVault, REGULAR_DUE + 1);
  assert.equal(inGrace.state, "grace_active");
  assert.equal(inGrace.label, "Grace period");
  assert.equal(inGrace.graceEndsAt, CONTRACT_DEADLINE);
  assert.equal(inGrace.remainingSeconds, CONTRACT_DEADLINE - (REGULAR_DUE + 1));

  // One second before contract deadline -> still grace period
  assert.equal(deriveCheckInSummary(baseVault, CONTRACT_DEADLINE - 1).state, "grace_active");

  // 6. Exactly at contract succession deadline -> Succession eligible
  const atDeadline = deriveCheckInSummary(baseVault, CONTRACT_DEADLINE);
  assert.equal(atDeadline.state, "succession_eligible");
  assert.equal(atDeadline.label, "Succession eligible");
  assert.equal(atDeadline.remainingSeconds, 0);

  // 7. After succession deadline -> Succession eligible
  const afterDeadline = deriveCheckInSummary(baseVault, CONTRACT_DEADLINE + 3600);
  assert.equal(afterDeadline.state, "succession_eligible");
  assert.equal(afterDeadline.graceEndsAt, CONTRACT_DEADLINE);
});

test("Phase 1: paused, not_started, executed, and invalid deadline states", () => {
  // 8. Succession paused preserves authoritative dates without double-counting grace
  const paused = deriveCheckInSummary({ ...baseVault, successionPaused: true }, REGULAR_DUE + 100);
  assert.equal(paused.state, "paused");
  assert.equal(paused.label, "Paused");
  assert.equal(paused.graceEndsAt, CONTRACT_DEADLINE);
  assert.equal(paused.regularDueAt, REGULAR_DUE);

  // 9. Vault not activated (created)
  const created = deriveCheckInSummary({ ...baseVault, status: "created" }, LAST_CHECK_IN);
  assert.equal(created.state, "not_started");
  assert.equal(created.label, "Not started");

  // 10. Succession executed
  const executed = deriveCheckInSummary({ ...baseVault, status: "executed" }, CONTRACT_DEADLINE + DAY);
  assert.equal(executed.state, "executed");
  assert.equal(executed.label, "Completed");

  // 11. Missing or invalid deadline / grace data returns unavailable without guessing
  assert.equal(deriveCheckInSummary({ ...baseVault, deadlineAt: null }, LAST_CHECK_IN).state, "unavailable");
  assert.equal(deriveCheckInSummary({ ...baseVault, deadlineAt: 0 }, LAST_CHECK_IN).state, "unavailable");
  assert.equal(deriveCheckInSummary({ ...baseVault, deadlineAt: Number.NaN }, LAST_CHECK_IN).state, "unavailable");
  assert.equal(deriveCheckInSummary({ ...baseVault, graceSeconds: -1 }, LAST_CHECK_IN).state, "unavailable");

  // 12. Invalid nowSec returns unavailable
  assert.equal(deriveCheckInSummary(baseVault, Number.NaN).state, "unavailable");
  assert.equal(deriveCheckInSummary(baseVault, -10).state, "unavailable");
});

test("Phase 1: stale milestone copy and deferred relay button are removed", () => {
  const onboarding = fs.readFileSync(path.join(__dirname, "../src/components/dashboard/NoVaultOnboarding.tsx"), "utf8");
  const beneCard = fs.readFileSync(path.join(__dirname, "../src/components/dashboard/BeneficiaryOverviewCard.tsx"), "utf8");
  const balancePanel = fs.readFileSync(path.join(__dirname, "../src/components/dashboard/ConfidentialBalancePanel.tsx"), "utf8");
  const checkInPage = fs.readFileSync(path.join(__dirname, "../src/pages/app/CheckInPage.tsx"), "utf8");

  assert.doesNotMatch(onboarding, /in this milestone/i);
  assert.match(onboarding, /Testnet mode — mock assets have no real monetary value\./);
  assert.doesNotMatch(beneCard, /next milestone/i);
  assert.doesNotMatch(balancePanel, /inside\s*<code[^>]*>apps\/web<\/code>|installing and configuring the Zama FHE browser SDK/i);
  assert.match(balancePanel, /Private balance viewing isn't available right now\.|isn&apos;t available right now\./);
  assert.match(balancePanel, /Protected for family/);
  assert.match(balancePanel, /Available to withdraw/);
  assert.doesNotMatch(checkInPage, /Relayed check-in \(deferred\)/);
});

test("Phase 1: TransactionReview supports accessible collapsed-by-default technical details", () => {
  const txUi = fs.readFileSync(path.join(__dirname, "../src/components/vault/TransactionUI.tsx"), "utf8");
  const checkInPage = fs.readFileSync(path.join(__dirname, "../src/pages/app/CheckInPage.tsx"), "utf8");

  assert.match(txUi, /technicalRows\?: TransactionReviewRow\[\]/);
  assert.match(txUi, /useState\(false\)/);
  assert.match(txUi, /aria-expanded=\{detailsOpen\}/);
  assert.match(txUi, /aria-controls=\{detailsId\}/);
  assert.match(txUi, /technicalLabel = "Technical details"/);
  assert.match(checkInPage, /technicalRows=\{\[/);
});
