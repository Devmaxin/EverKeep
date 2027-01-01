import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { deriveDashboardNextStep } from "../src/lib/dashboard/nextStep.ts";
import { deriveCheckInSummary } from "../src/lib/dashboard/status.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

const INTERVAL = 14 * 86_400;
const GRACE = 7 * 86_400;
const LAST = 1_700_000_000;
const DEADLINE = LAST + INTERVAL + GRACE;

const activeVault = {
  vaultAddress: "0x747686f25823ffbf385b4f8a09d5c4db42f88521",
  factoryAddress: "0x30a904308e8bd903e236e93b4e09342b0a09d08f",
  tokenAddress: "0xbd875fbc6048461f703691793049da082cef9e78",
  status: "active",
  reserveBps: 7000,
  intervalSeconds: INTERVAL,
  graceSeconds: GRACE,
  lastCheckInAt: LAST,
  deadlineAt: DEADLINE,
  onchainNonce: "0",
  depositsPaused: false,
  withdrawalsPaused: false,
  successionPaused: false,
  beneficiaryCount: 2,
  createdBlock: 100,
  lastSyncedBlock: 120,
};

test("Phase 2: primary navigation has exactly 5 approved items and Funds matches deposit/withdraw", () => {
  const navSrc = read("src/components/app/navItems.ts");
  assert.match(navSrc, /label:\s*"Home",\s*path:\s*"\/app\/dashboard"/);
  assert.match(navSrc, /label:\s*"Beneficiaries",\s*path:\s*"\/app\/beneficiaries"/);
  assert.match(navSrc, /label:\s*"Funds",\s*path:\s*"\/app\/deposit"/);
  assert.match(navSrc, /matchPaths:\s*\["\/app\/deposit",\s*"\/app\/withdraw"\]/);
  assert.match(navSrc, /label:\s*"Activity",\s*path:\s*"\/app\/activity"/);
  assert.match(navSrc, /label:\s*"Settings",\s*path:\s*"\/app\/settings"/);
  assert.match(navSrc, /label:\s*"Notifications",\s*path:\s*"\/app\/notifications"/);
  assert.match(navSrc, /label:\s*"Security",\s*path:\s*"\/app\/security"/);
  assert.match(navSrc, /label:\s*"Help",\s*path:\s*"\/app\/help"/);

  // Confirm 4 mobile primary items + More (Settings is mobilePrimary: false)
  const mobilePrimaryMatches = navSrc.match(/mobilePrimary:\s*true/g) ?? [];
  assert.equal(mobilePrimaryMatches.length, 4);
  assert.match(navSrc, /mobilePrimary:\s*false/);
});

test("Phase 2: sidebar, mobile nav, header bell, and user menu expose all secondary routes", () => {
  const sidebar = read("src/components/app/AppSidebar.tsx");
  const mobile = read("src/components/app/MobileAppNavigation.tsx");
  const header = read("src/components/app/AppHeader.tsx");
  const menu = read("src/components/app/UserMenu.tsx");

  assert.match(sidebar, /isNavItemActive\(item, currentPath\)/);
  assert.match(mobile, /APP_SECONDARY_NAV_ITEMS/);
  assert.match(mobile, /isNavItemActive\(item, currentPath\)/);
  assert.match(header, /onNavigate\("\/app\/notifications"\)/);
  assert.match(menu, /onNavigate\("\/app\/security"\)/);
  assert.match(menu, /onNavigate\("\/app\/help"\)/);
});

test("Phase 2: all existing routes remain registered in App.tsx", () => {
  const appSrc = read("src/App.tsx");
  for (const route of [
    "/app/dashboard",
    "/app/setup",
    "/app/beneficiaries",
    "/app/deposit",
    "/app/withdraw",
    "/app/check-in",
    "/app/activity",
    "/app/notifications",
    "/app/settings",
    "/app/security",
    "/app/help",
  ]) {
    assert.ok(appSrc.includes(`"${route}"`), `Route missing from App.tsx: ${route}`);
  }
});

test("Phase 2: deriveDashboardNextStep covers every vault, readiness, and check-in state", () => {
  // No vault
  const noVault = deriveDashboardNextStep({
    vault: null,
    readiness: null,
    checkInSummary: deriveCheckInSummary(null),
  });
  assert.equal(noVault.ctaPath, "/app/setup");

  // Created vault — empty, unconfirmed, ready, and unavailable readiness
  const created = { ...activeVault, status: "created" };
  const createdSummary = deriveCheckInSummary(created);
  assert.equal(
    deriveDashboardNextStep({
      vault: created,
      readiness: {
        ownerEmailVerified: false,
        beneficiariesCount: 0,
        allBeneficiaryEmailsVerified: false,
        allBeneficiaryWalletsBound: false,
        allBeneficiariesConfirmedOnchain: false,
        readyToActivate: false,
      },
      checkInSummary: createdSummary,
    }).ctaLabel,
    "Add beneficiaries",
  );
  assert.equal(
    deriveDashboardNextStep({
      vault: created,
      readiness: {
        ownerEmailVerified: false,
        beneficiariesCount: 2,
        allBeneficiaryEmailsVerified: false,
        allBeneficiaryWalletsBound: false,
        allBeneficiariesConfirmedOnchain: false,
        readyToActivate: false,
      },
      checkInSummary: createdSummary,
    }).ctaLabel,
    "Finish beneficiaries",
  );
  assert.equal(
    deriveDashboardNextStep({
      vault: created,
      readiness: {
        ownerEmailVerified: false,
        beneficiariesCount: 2,
        allBeneficiaryEmailsVerified: false,
        allBeneficiaryWalletsBound: false,
        allBeneficiariesConfirmedOnchain: true,
        readyToActivate: true,
      },
      checkInSummary: createdSummary,
    }).ctaLabel,
    "Activate vault",
  );
  assert.equal(
    deriveDashboardNextStep({
      vault: created,
      readiness: null,
      checkInSummary: createdSummary,
    }).ctaPath,
    "/app/beneficiaries",
  );

  // Active vault states
  const regularDue = DEADLINE - GRACE;
  assert.equal(
    deriveDashboardNextStep({
      vault: activeVault,
      readiness: null,
      checkInSummary: deriveCheckInSummary(activeVault, LAST + 86_400),
    }).ctaPath,
    "/app/deposit",
  );
  assert.equal(
    deriveDashboardNextStep({
      vault: activeVault,
      readiness: null,
      checkInSummary: deriveCheckInSummary(activeVault, regularDue - 48 * 3600),
    }).ctaLabel,
    "Check in now",
  );
  assert.equal(
    deriveDashboardNextStep({
      vault: activeVault,
      readiness: null,
      checkInSummary: deriveCheckInSummary(activeVault, regularDue),
    }).tone,
    "warning",
  );
  assert.equal(
    deriveDashboardNextStep({
      vault: activeVault,
      readiness: null,
      checkInSummary: deriveCheckInSummary(activeVault, regularDue + 100),
    }).tone,
    "urgent",
  );
  assert.equal(
    deriveDashboardNextStep({
      vault: activeVault,
      readiness: null,
      checkInSummary: deriveCheckInSummary(activeVault, DEADLINE),
    }).tone,
    "urgent",
  );
  assert.equal(
    deriveDashboardNextStep({
      vault: { ...activeVault, successionPaused: true },
      readiness: null,
      checkInSummary: deriveCheckInSummary({ ...activeVault, successionPaused: true }, regularDue + 100),
    }).ctaPath,
    "/app/settings",
  );

  // Executed vault
  const executed = { ...activeVault, status: "executed" };
  assert.equal(
    deriveDashboardNextStep({
      vault: executed,
      readiness: null,
      checkInSummary: deriveCheckInSummary(executed, DEADLINE + 100),
    }).ctaPath,
    "/app/activity",
  );
});

test("Phase 2: dashboard removes block numbers and exposes balance, check-in CTA, and plain terminology", () => {
  const dash = read("src/pages/app/DashboardPage.tsx");
  const balance = read("src/components/dashboard/ConfidentialBalancePanel.tsx");
  const checkIn = read("src/components/dashboard/CheckInStatusCard.tsx");
  const bene = read("src/components/dashboard/BeneficiaryOverviewCard.tsx");
  const activity = read("src/components/dashboard/RecentActivityCard.tsx");

  assert.doesNotMatch(dash, /Created block|Last synced|QuickActionsBar/);
  assert.match(dash, /deriveDashboardNextStep/);
  assert.match(dash, /onNavigate=\{onNavigate\}/);

  assert.match(balance, /Vault dollars \(testnet\)/);
  assert.match(balance, /Testnet mode — mock assets have no real monetary value\./);
  assert.match(balance, /Add funds/);
  assert.match(balance, /Withdraw/);

  assert.match(checkIn, /Regular due/);
  assert.match(checkIn, /Grace period ends/);
  assert.match(checkIn, /Check in now/);

  assert.doesNotMatch(bene, /Pending verification|emailVerified/);
  assert.match(bene, /Not confirmed yet/);

  assert.match(activity, /items\.slice\(0,\s*5\)/);
});
