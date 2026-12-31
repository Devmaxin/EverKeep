import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const WEB_ROOT = path.resolve(import.meta.dirname, "..");

function readFile(rel) {
  return fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
}

test("production build config and source files never import or reference visual-harness", () => {
  for (const rel of [
    "vite.config.ts",
    "index.html",
    "tsconfig.app.json",
    "src/App.tsx",
    "src/main.tsx",
    "src/context/AuthContext.tsx",
  ]) {
    const content = readFile(rel);
    assert.doesNotMatch(content, /visual-harness/i, `${rel} must not reference visual-harness`);
    assert.doesNotMatch(content, /MockAuthContext/i, `${rel} must not reference MockAuthContext`);
    assert.doesNotMatch(
      content,
      /EVERKEEP_ISOLATED_VISUAL_HARNESS_STATIC_FIXTURE/,
      `${rel} must not contain harness fixture marker`,
    );
  }
});

test("production dist output contains zero visual-harness markers or mock fixtures", () => {
  const distDir = path.join(WEB_ROOT, "dist");
  if (!fs.existsSync(distDir)) {
    return;
  }

  const forbidden = [
    "EVERKEEP_ISOLATED_VISUAL_HARNESS_STATIC_FIXTURE",
    "visual-fixture-user-001",
    "0x111111111111111111111111111111111111aaaa",
    "0x222222222222222222222222222222222222bbbb",
    "MockAuthContext",
  ];

  const stack = [distDir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (/\.(html|js|css)$/.test(entry.name)) {
        const text = fs.readFileSync(full, "utf8");
        for (const token of forbidden) {
          assert.equal(
            text.includes(token),
            false,
            `Production bundle ${entry.name} must not contain ${token}`,
          );
        }
      }
    }
  }
});
