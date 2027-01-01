import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, "..");

const editorSrc = fs.readFileSync(
  path.join(webRoot, "src/components/vault/BeneficiaryProfileEditor.tsx"),
  "utf8",
);
const pageSrc = fs.readFileSync(
  path.join(webRoot, "src/pages/app/BeneficiariesPage.tsx"),
  "utf8",
);
const apiSrc = fs.readFileSync(
  path.join(webRoot, "src/lib/api/vaultManagementApi.ts"),
  "utf8",
);
const dashboardOverviewSrc = fs.readFileSync(
  path.join(webRoot, "src/components/dashboard/BeneficiaryOverviewCard.tsx"),
  "utf8",
);
const activitySrc = fs.readFileSync(
  path.join(webRoot, "src/components/dashboard/RecentActivityCard.tsx"),
  "utf8",
);

const REQUIRED_DISCLOSURE =
  "This message is private and will only become available to the beneficiary after the vault's authorised succession process. It will not be sent immediately.";

test("Phase 4B UI: exact personal-message disclosure is present", () => {
  assert.ok(editorSrc.includes(REQUIRED_DISCLOSURE));
  assert.ok(pageSrc.includes("PERSONAL_MESSAGE_DISCLOSURE"));
});

test("Phase 4B UI: enforces 80-char name and 2,000-char message limits with counters", () => {
  assert.ok(editorSrc.includes("MAX_BENEFICIARY_NAME_CHARS = 80"));
  assert.ok(editorSrc.includes("MAX_PERSONAL_MESSAGE_CHARS = 2_000"));
  assert.ok(pageSrc.includes("{newFullName.length}/{MAX_BENEFICIARY_NAME_CHARS}"));
  assert.ok(pageSrc.includes("{newMessage.length}/{MAX_PERSONAL_MESSAGE_CHARS}"));
  assert.ok(editorSrc.includes("{nameInput.length}/{MAX_BENEFICIARY_NAME_CHARS}"));
  assert.ok(editorSrc.includes("{messageInput.length}/{MAX_PERSONAL_MESSAGE_CHARS}"));
});

test("Phase 4B UI: overwrite confirmation, delete confirmation, and honest backup retention copy", () => {
  assert.ok(editorSrc.includes("Replace your previously saved message?"));
  assert.ok(editorSrc.includes("Confirm overwrite"));
  assert.ok(editorSrc.includes("Delete this saved personal message?"));
  assert.ok(editorSrc.includes("Automated database backups"));
  assert.ok(pageSrc.includes("immediately deletes any saved personal message from live storage"));
  assert.ok(pageSrc.includes("Automated database backups expire according to retention policy."));
});

test("Phase 4B UI: no fake localStorage or sessionStorage message persistence", () => {
  assert.equal(editorSrc.includes("localStorage"), false);
  assert.equal(editorSrc.includes("sessionStorage"), false);
  assert.equal(pageSrc.includes("localStorage"), false);
  assert.equal(pageSrc.includes("sessionStorage"), false);
});

test("Phase 4B API client: exposes profile and message operations with credentials and CSRF", () => {
  assert.ok(apiSrc.includes("export async function fetchBeneficiaryProfile("));
  assert.ok(apiSrc.includes("export function updateBeneficiaryName("));
  assert.ok(apiSrc.includes("export function saveBeneficiaryMessage("));
  assert.ok(apiSrc.includes("export function deleteBeneficiaryMessage("));
  assert.ok(apiSrc.includes('cache: "no-store"'));
  assert.ok(apiSrc.includes("csrfMutate"));
});

test("Phase 4B privacy: dashboard and activity cards never render personal messages", () => {
  assert.equal(dashboardOverviewSrc.includes("personalMessage"), false);
  assert.equal(dashboardOverviewSrc.includes("messageUpdatedAt"), false);
  assert.equal(activitySrc.includes("personalMessage"), false);
});

test("Phase 4B hardening: unavailable-message empty save blocked, overwrite warning strengthened, and loadProfile guarded", () => {
  assert.ok(editorSrc.includes("hasSavedMessage && messageUnavailable && messageInput.trim().length === 0"));
  assert.ok(editorSrc.includes("Replace an unreadable saved message?"));
  assert.ok(editorSrc.includes("permanently overwrite that ciphertext"));
  assert.ok(editorSrc.includes("confirmOverwrite: true"));
  assert.ok(apiSrc.includes("confirmOverwrite?: boolean"));
  assert.ok(editorSrc.includes("loadGenRef = useRef(0)"));
  assert.ok(editorSrc.includes("mountedRef = useRef(true)"));
  assert.ok(editorSrc.includes("if (!mountedRef.current || gen !== loadGenRef.current) return;"));
});
