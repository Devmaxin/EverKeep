import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("B3.7 UI: LocalDevVerificationInbox is gated by import.meta.env.DEV and leaks no tokens/keys/storage", () => {
  const pageSrc = fs.readFileSync(path.resolve(__dirname, "..", "src", "pages", "app", "BeneficiariesPage.tsx"), "utf8");
  const inboxSrc = fs.readFileSync(
    path.resolve(__dirname, "..", "src", "components", "vault", "LocalDevVerificationInbox.tsx"),
    "utf8",
  );

  assert.match(pageSrc, /import\.meta\.env\.DEV\s*&&[\s\S]*<LocalDevVerificationInbox/);
  assert.doesNotMatch(inboxSrc, /localStorage|sessionStorage/);
  assert.doesNotMatch(inboxSrc, /console\.(log|info|debug|warn|error)/);
  assert.doesNotMatch(inboxSrc, /tokenHash|VERIF_TOKEN_ENC_KEY|EMAIL_ENCRYPTION_KEY/);
  assert.match(inboxSrc, /\/api\/v1\/email-verifications\/confirm/);
});
