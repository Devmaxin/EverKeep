import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const WEB_SRC = path.resolve(import.meta.dirname, "..", "src");

function readSrc(relPath) {
  return fs.readFileSync(path.join(WEB_SRC, relPath), "utf8");
}

test("public pages contain no stale milestone or SDK claims", () => {
  const docs = readSrc("pages/DocsPage.tsx");
  assert.doesNotMatch(docs, /read-only public pages in M8\.3/i);
  assert.doesNotMatch(docs, /Not yet deployed/i);
  assert.doesNotMatch(docs, /No live.*FamilyVault.*deployed/i);
  assert.doesNotMatch(docs, /are not yet implemented/i);
  assert.match(docs, /0xb29d2b4b77795516a849da94a5fcdb1396ad18d4/i);

  const faq = readSrc("pages/FaqPage.tsx");
  assert.doesNotMatch(faq, /upcoming \/demo and \/app milestones/i);
  assert.doesNotMatch(faq, /binds their wallet before on-chain confirmation/i);
  assert.match(faq, /inactivity-based/i);

  const howItWorks = readSrc("pages/HowItWorksPage.tsx");
  assert.doesNotMatch(howItWorks, /upcoming interactive demo and app routes/i);
  assert.doesNotMatch(howItWorks, /verify your owner email/i);

  const privacy = readSrc("pages/PrivacyPage.tsx");
  assert.doesNotMatch(privacy, /VAL-T01.*VAL-T04.*remain pending/i);

  const liveTestnet = readSrc("components/demo/LiveTestnetMode.tsx");
  assert.doesNotMatch(liveTestnet, /require\s+installing the Zama FHE browser SDK/i);

  const footer = readSrc("components/Footer.tsx");
  assert.doesNotMatch(footer, /GitHub \(link pending\)/i);
  assert.match(footer, /testnet\.bscscan\.com\/address\/0x30a904308e8bd903E236E93B4E09342B0A09D08F/i);
});

test("all public pages expose a <main> landmark and route-level motion is wired", () => {
  for (const page of [
    "pages/LandingPage.tsx",
    "pages/HowItWorksPage.tsx",
    "pages/PrivacyPage.tsx",
    "pages/FaqPage.tsx",
    "pages/DocsPage.tsx",
    "pages/DemoPage.tsx",
    "pages/BeneficiaryInspectPage.tsx",
  ]) {
    const src = readSrc(page);
    assert.match(src, /<main[\s>]/, `${page} must include a <main> landmark`);
  }

  const app = readSrc("App.tsx");
  assert.match(app, /key=\{pathname\}[^>]*className="ek-page-enter"/);

  const css = readSrc("index.css");
  assert.match(css, /\.ek-accordion-grid/);

  const faq = readSrc("pages/FaqPage.tsx");
  assert.match(faq, /ek-accordion-grid/);

  const guided = readSrc("components/demo/GuidedPreviewMode.tsx");
  assert.doesNotMatch(guided, /overflow-x-auto/);
  assert.match(guided, /flex flex-wrap gap-2/);

  const helpPage = readSrc("pages/app/AppPlaceholderPage.tsx");
  assert.doesNotMatch(helpPage, /planned for a future milestone/i);
  assert.match(helpPage, /\/docs/);
  assert.match(helpPage, /\/beneficiary/);

  const mobileNav = readSrc("components/app/MobileAppNavigation.tsx");
  assert.match(mobileNav, /Escape/);
  assert.match(mobileNav, /max-h-\[80vh\]/);

  const userMenu = readSrc("components/app/UserMenu.tsx");
  assert.match(userMenu, /Escape/);
  assert.match(userMenu, /ek-drawer-enter/);
});
