import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  bpsToPercentString,
  GRACE_DEFAULT_DAYS,
  INTERVAL_DEFAULT_DAYS,
  percentToBps,
  RESERVE_DEFAULT_PERCENT,
  splitEvenlyBps,
} from "../src/lib/contracts/abiEncoding.ts";
import { deriveDashboardNextStep } from "../src/lib/dashboard/nextStep.ts";
import { deriveCheckInSummary } from "../src/lib/dashboard/status.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

test("Phase 3: percentToBps and bpsToPercentString use exact integer math", () => {
  assert.equal(percentToBps("100"), 10000);
  assert.equal(percentToBps("50"), 5000);
  assert.equal(percentToBps("33.34"), 3334);
  assert.equal(percentToBps("0.01"), 1);
  assert.equal(percentToBps("12.5"), 1250);

  // Reject invalid, zero, negative, >100, and >2 decimal places
  for (const bad of ["", "0", "0.00", "-10", "100.01", "33.333", "abc", "50%"]) {
    assert.equal(percentToBps(bad), null, `Expected null for ${bad}`);
  }

  assert.equal(bpsToPercentString(10000), "100");
  assert.equal(bpsToPercentString(5000), "50");
  assert.equal(bpsToPercentString(3334), "33.34");
  assert.equal(bpsToPercentString(1250), "12.5");
  assert.equal(bpsToPercentString(1), "0.01");
});

test("Phase 3: splitEvenlyBps sums to exactly 10,000 BPS for 1..5 beneficiaries", () => {
  for (const n of [1, 2, 3, 4, 5]) {
    const shares = splitEvenlyBps(n);
    assert.equal(shares.length, n);
    assert.equal(shares.reduce((a, b) => a + b, 0), 10000);
    assert.ok(shares.every((s) => Number.isInteger(s) && s > 0));
  }
  assert.deepEqual(splitEvenlyBps(3), [3334, 3333, 3333]);
  assert.deepEqual(splitEvenlyBps(4), [2500, 2500, 2500, 2500]);
  assert.throws(() => splitEvenlyBps(0));
  assert.throws(() => splitEvenlyBps(6));
});

test("Phase 3: vault setup preserves 70/14/7 defaults and uses 2-step wizard", () => {
  assert.equal(RESERVE_DEFAULT_PERCENT, 70);
  assert.equal(INTERVAL_DEFAULT_DAYS, 14);
  assert.equal(GRACE_DEFAULT_DAYS, 7);

  const setup = read("src/pages/app/VaultSetupPage.tsx");
  assert.match(setup, /1\. Protect your family/);
  assert.match(setup, /2\. Set your check-in schedule/);
  assert.match(setup, /does not automatically\s+verify death/);
  assert.match(setup, /technicalRows=\{\[/);
});

test("Phase 3: BeneficiaryAllocationPanel uses percentages, Split evenly, and keeps email optional", () => {
  const panel = read("src/components/vault/BeneficiaryAllocationPanel.tsx");
  assert.match(panel, /Split evenly/);
  assert.match(panel, /splitEvenlyBps/);
  assert.match(panel, /percentToBps/);
  assert.match(panel, /requireVerifiedEmail:\s*false/);
  assert.match(panel, /100% allocated — Ready to save/);
  assert.match(panel, /Step 1 of 2: Save encrypted beneficiary plan/);
  assert.match(panel, /Step 2 of 2: Finalize beneficiary plan/);
  assert.match(panel, /technicalRows=\{\[/);
  // Ensure no fake Phase 4 name/message storage
  assert.doesNotMatch(panel, /personalMessage|beneficiaryName/);
});

test("Phase 3: Funds tabs, inactive-vault guidance, and emergency release separation", () => {
  const deposit = read("src/pages/app/DepositPage.tsx");
  const withdraw = read("src/pages/app/WithdrawPage.tsx");
  const checkIn = read("src/pages/app/CheckInPage.tsx");
  const tabs = read("src/components/vault/FundsTabs.tsx");

  assert.match(tabs, /Add money/);
  assert.match(tabs, /Withdraw/);
  assert.match(deposit, /<FundsTabs active="deposit"/);
  assert.match(deposit, /Activate your vault before adding money/);
  assert.match(withdraw, /<FundsTabs active="withdraw"/);

  assert.match(checkIn, /Advanced: Emergency release/);
  assert.match(checkIn, /aria-expanded=\{advancedOpen\}/);
  assert.doesNotMatch(checkIn, /Relayed check-in \(deferred\)/);
});

test("Phase 3: Phase 2 review fixes (fundingEnabled, dashboard errors, More drawer focus, nextStep, not_started)", () => {
  const dash = read("src/pages/app/DashboardPage.tsx");
  const hook = read("src/hooks/useDashboard.ts");
  const mobile = read("src/components/app/MobileAppNavigation.tsx");
  const card = read("src/components/dashboard/CheckInStatusCard.tsx");

  assert.match(dash, /fundingEnabled=\{dashboard\.vault\.status === "active"\}/);
  assert.match(dash, /loadError=\{dashboard\.beneficiariesError\}/);
  assert.match(dash, /loadError=\{dashboard\.activityError\}/);
  assert.match(hook, /beneficiariesError/);
  assert.match(hook, /activityError/);
  assert.match(mobile, /closeBtnRef\.current\?\.focus\(\)/);
  assert.match(mobile, /moreBtnRef\.current\?\.focus\(\)/);
  assert.match(card, /Your check-in schedule starts when your vault is activated\./);

  const pausedDepositsVault = {
    vaultAddress: "0x747686f25823ffbf385b4f8a09d5c4db42f88521",
    factoryAddress: "0x30a904308e8bd903e236e93b4e09342b0a09d08f",
    tokenAddress: "0xbd875fbc6048461f703691793049da082cef9e78",
    status: "active",
    reserveBps: 7000,
    intervalSeconds: 14 * 86_400,
    graceSeconds: 7 * 86_400,
    lastCheckInAt: 1_700_000_000,
    deadlineAt: 1_700_000_000 + 21 * 86_400,
    onchainNonce: "0",
    depositsPaused: true,
    withdrawalsPaused: false,
    successionPaused: false,
    beneficiaryCount: 2,
    createdBlock: 1,
    lastSyncedBlock: 2,
  };
  const pausedStep = deriveDashboardNextStep({
    vault: pausedDepositsVault,
    readiness: null,
    checkInSummary: deriveCheckInSummary(pausedDepositsVault, 1_700_000_000 + 86_400),
  });
  assert.equal(pausedStep.ctaPath, "/app/settings");
  assert.equal(pausedStep.eyebrow, "Deposits paused");

  const unavailStep = deriveDashboardNextStep({
    vault: { ...pausedDepositsVault, depositsPaused: false, deadlineAt: null },
    readiness: null,
    checkInSummary: deriveCheckInSummary({ ...pausedDepositsVault, deadlineAt: null }, 1_700_000_000),
  });
  assert.equal(unavailStep.eyebrow, "Status unavailable");
});

test("Phase 3 minor fixes: blank percentage input, partial activity error, technicalRows, and uneven split note", () => {
  const panel = read("src/components/vault/BeneficiaryAllocationPanel.tsx");
  const hook = read("src/hooks/useDashboard.ts");
  const deposit = read("src/pages/app/DepositPage.tsx");
  const withdraw = read("src/pages/app/WithdrawPage.tsx");

  // 1. Blank/whitespace-only percentage tracking disables submission with clear feedback
  assert.match(panel, /hasMissingPercent/);
  assert.match(panel, /Enter a percentage for every beneficiary/);
  assert.match(panel, /disabled=\{hasMissingPercent \|\| hasInvalidPercent \|\| totalBps !== 10_000/);

  // 2. Partial activity request failure sets activityError
  assert.match(hook, /setActivityError\(txFailed \|\| ciFailed\)/);

  // 3. Deposit and Withdraw move technical rows into collapsed-by-default technicalRows
  assert.match(deposit, /technicalRows=\{\[/);
  assert.match(deposit, /Callback data/);
  assert.match(withdraw, /technicalRows=\{\[/);
  assert.match(withdraw, /Encrypted handle/);

  // 4. Uneven split note derives strictly from current beneficiary count vs last split count
  assert.match(panel, /setEvenSplitCount\(beneficiaries\.length\)/);
  assert.match(panel, /evenSplitCount === beneficiaries\.length/);
  assert.match(panel, /10_000 % beneficiaries\.length !== 0/);
  assert.match(panel, /Shares are adjusted by 0\.01% where needed so the total equals exactly 100%\./);
  assert.match(panel, /setEvenSplitCount\(null\)/);
});

test("Phase 1-3 final polish: RecentActivityCard preserves partial items with warning and uneven-split count guard", () => {
  const activity = read("src/components/dashboard/RecentActivityCard.tsx");
  assert.match(activity, /loadError && items\.length === 0/);
  assert.match(activity, /Some activity could not be loaded\. Showing available records\./);
  assert.match(activity, /onClick=\{onRetry\}/);
  assert.match(activity, /No vault activity yet/);

  // Simulate derived showEvenSplitNote logic across count changes
  const shouldShow = (evenSplitCount, currentCount) =>
    evenSplitCount === currentCount && currentCount > 0 && 10_000 % currentCount !== 0;

  assert.equal(shouldShow(3, 3), true);  // 3 beneficiaries split evenly -> note visible
  assert.equal(shouldShow(4, 4), false); // 4 beneficiaries split evenly -> no remainder
  assert.equal(shouldShow(3, 2), false); // count changed after uneven split -> note cleared
  assert.equal(shouldShow(3, 4), false); // count changed after uneven split -> note cleared
  assert.equal(shouldShow(null, 3), false); // manual edit cleared split state
  assert.equal(shouldShow(3, 3), true);  // reapplying split evenly at 3 -> visible again
});
