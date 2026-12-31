import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  deriveDemoWalletMessaging,
  hasSigningCapability,
} from "../src/lib/demo/walletStatusMessaging.ts";

const WEB_SRC = path.resolve(import.meta.dirname, "..", "src");

function readSrc(rel) {
  return fs.readFileSync(path.join(WEB_SRC, rel), "utf8");
}

test("State A: no wallet connected shows device-neutral connect guidance", () => {
  const res = deriveDemoWalletMessaging({
    walletAddress: null,
    walletSource: null,
    chainId: null,
    hasActiveProvider: false,
    hasRequestMethod: false,
  });
  assert.equal(res.state, "disconnected");
  assert.equal(res.tone, "info");
  assert.match(res.message, /Connect MetaMask or a supported WalletConnect-compatible wallet/i);
  assert.match(res.message, /Guided Preview/i);
  assert.doesNotMatch(res.message, /not supported|extension not detected/i);
});

test("State B (MetaMask): connected on Chain 97 does not ask to connect again", () => {
  const res = deriveDemoWalletMessaging({
    walletAddress: "0x111111111111111111111111111111111111aaaa",
    walletSource: "metamask",
    chainId: 97,
    hasActiveProvider: true,
    hasRequestMethod: true,
  });
  assert.equal(res.state, "connected_ready");
  assert.equal(res.tone, "success");
  assert.equal(res.providerLabel, "MetaMask");
  assert.match(res.message, /MetaMask connected/i);
  assert.match(res.message, /@zama-fhe\/sdk/);
  assert.match(res.message, /authenticated workspace/i);
  assert.doesNotMatch(res.message, /Connect MetaMask|Connect using/i);
});

test("State B (WalletConnect): connected on Chain 97 shows WalletConnect label", () => {
  const res = deriveDemoWalletMessaging({
    walletAddress: "0x222222222222222222222222222222222222bbbb",
    walletSource: "walletconnect",
    chainId: 97,
    hasActiveProvider: true,
    hasRequestMethod: true,
  });
  assert.equal(res.state, "connected_ready");
  assert.equal(res.providerLabel, "WalletConnect");
  assert.match(res.message, /WalletConnect connected/i);
  assert.doesNotMatch(res.message, /require MetaMask/i);
});

test("State C: connected on wrong network reports actual Chain ID", () => {
  const res = deriveDemoWalletMessaging({
    walletAddress: "0x333333333333333333333333333333333333cccc",
    walletSource: "walletconnect",
    chainId: 56,
    hasActiveProvider: true,
    hasRequestMethod: true,
  });
  assert.equal(res.state, "wrong_network");
  assert.equal(res.tone, "warning");
  assert.match(res.message, /wrong network/i);
  assert.match(res.message, /Chain ID 56/);
  assert.match(res.message, /Chain ID 97/);
});

test("State D: connected without signing capability does not claim FHE ready", () => {
  assert.equal(hasSigningCapability(null), false);
  assert.equal(hasSigningCapability({}), false);
  assert.equal(hasSigningCapability({ request: async () => "0x61" }), true);

  const res = deriveDemoWalletMessaging({
    walletAddress: "0x444444444444444444444444444444444444dddd",
    walletSource: "walletconnect",
    chainId: 97,
    hasActiveProvider: false,
    hasRequestMethod: false,
  });
  assert.equal(res.state, "insufficient_capability");
  assert.equal(res.tone, "warning");
  assert.match(res.message, /not ready yet/i);
});

test("LiveTestnetMode, ConnectPage, and confidentialBalance use shared provider registry without stale warnings", () => {
  const live = readSrc("components/demo/LiveTestnetMode.tsx");
  assert.match(live, /deriveDemoWalletMessaging/);
  assert.match(live, /getActiveWalletProvider/);
  assert.match(live, /connectWalletConnect/);
  assert.doesNotMatch(live, /require MetaMask on BNB Smart Chain/);

  const connect = readSrc("pages/app/ConnectPage.tsx");
  assert.doesNotMatch(connect, /MetaMask extension not detected/);
  assert.match(connect, /No browser wallet detected/);
  assert.match(connect, /status !== "initializing" && walletAddress && \(/);

  const balance = readSrc("lib/fhe/confidentialBalance.ts");
  assert.match(balance, /getActiveWalletProvider/);
});
