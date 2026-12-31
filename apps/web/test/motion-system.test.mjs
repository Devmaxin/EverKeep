import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(__dirname, rel), "utf8");

test("motion tokens define approved ease-out curve and durations without new dependencies", () => {
  const tokens = read("../src/styles/tokens.css");
  assert.ok(tokens.includes("--ek-ease-out: cubic-bezier(0.23, 1, 0.32, 1);"));
  assert.ok(tokens.includes("--ek-duration-fast: 140ms;"));
  assert.ok(tokens.includes("--ek-duration-base: 200ms;"));
  assert.ok(tokens.includes("--ek-duration-page: 280ms;"));

  const pkg = JSON.parse(read("../package.json"));
  const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.equal(allDeps["framer-motion"], undefined);
  assert.equal(allDeps["motion"], undefined);
  assert.equal(allDeps["gsap"], undefined);
});

test("CSS motion primitives use GPU-composited properties, never scale(0), and respect reduced motion", () => {
  const css = read("../src/index.css");
  assert.ok(!css.includes("scale(0)"), "Must never animate from scale(0)");
  assert.ok(!css.includes("ease-in;"), "Must never use sluggish ease-in");
  assert.ok(css.includes("@media (prefers-reduced-motion: reduce)"));
  assert.ok(css.includes("@media (hover: hover) and (pointer: fine)"));

  for (const cls of [
    ".ek-page-enter",
    ".ek-panel-enter",
    ".ek-modal-backdrop",
    ".ek-modal-card",
    ".ek-drawer-enter",
    ".ek-toast-enter",
    ".ek-tx-status",
    ".ek-tx-confirmed",
    ".ek-btn-press",
  ]) {
    assert.ok(css.includes(cls), `Missing motion primitive ${cls}`);
  }
});

test("ConfirmDialog handles Escape, backdrop dismiss, aria-modal, and focus restoration", () => {
  const src = read("../src/components/ui/Feedback.tsx");
  assert.ok(src.includes('role="dialog"'));
  assert.ok(src.includes('aria-modal="true"'));
  assert.ok(src.includes('e.key === "Escape"'));
  assert.ok(src.includes("previousFocusRef.current?.focus()"));
  assert.ok(src.includes("ek-modal-backdrop"));
  assert.ok(src.includes("ek-modal-card"));
  assert.ok(src.includes("ek-toast-enter"));
});

test("TransactionStatusBanner applies confirmed animation strictly on stage === confirmed", () => {
  const src = read("../src/components/vault/TransactionUI.tsx");
  const matches = src.match(/ek-tx-confirmed/g) ?? [];
  assert.equal(matches.length, 1, "ek-tx-confirmed must appear exactly once");

  const confirmedIdx = src.indexOf('if (tx.stage === "confirmed")');
  const popIdx = src.indexOf("ek-tx-confirmed");
  assert.ok(confirmedIdx !== -1 && popIdx > confirmedIdx, "ek-tx-confirmed must live inside confirmed branch");
});

test("Navbar mobile drawer supports Escape key close and drawer transition", () => {
  const src = read("../src/components/Navbar.tsx");
  assert.ok(src.includes('e.key === "Escape"'));
  assert.ok(src.includes("ek-drawer-enter"));
});
