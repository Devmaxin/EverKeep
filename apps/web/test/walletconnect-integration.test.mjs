import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildWalletConnectInitOptions,
  createWalletProviderRegistry,
  getWalletConnectProjectId,
  hasPersistedWalletConnectSession,
  isWalletConnectConfigured,
} from "../src/lib/walletConnect.ts";

const WEB_SRC = path.resolve(import.meta.dirname, "..", "src");

function readSrc(rel) {
  return fs.readFileSync(path.join(WEB_SRC, rel), "utf8");
}

test("WalletConnect stays gracefully disabled when project ID is missing or blank", () => {
  assert.equal(getWalletConnectProjectId(null), null);
  assert.equal(getWalletConnectProjectId(""), null);
  assert.equal(getWalletConnectProjectId("   "), null);
  assert.equal(isWalletConnectConfigured(""), false);
  assert.equal(getWalletConnectProjectId("  abc123def456  "), "abc123def456");
  assert.equal(isWalletConnectConfigured("abc123def456"), true);
  assert.throws(() => buildWalletConnectInitOptions("", "https://everkeep-63b.pages.dev"), /required/i);
});

test("buildWalletConnectInitOptions pins Chain 97, QR modal, personal_sign, and eth_signTypedData_v4", () => {
  const opts = buildWalletConnectInitOptions("test-project-id", "https://everkeep-63b.pages.dev");
  assert.equal(opts.projectId, "test-project-id");
  assert.deepEqual(opts.chains, [97]);
  assert.deepEqual(opts.optionalChains, [97]);
  assert.equal(opts.rpcMap[97], "https://bsc-testnet-dataseed.bnbchain.org");
  assert.equal(opts.showQrModal, true);
  assert.ok(opts.methods.includes("personal_sign"));
  assert.ok(opts.methods.includes("eth_signTypedData_v4"));
  assert.ok(opts.methods.includes("eth_sendTransaction"));
  assert.deepEqual(opts.events, ["accountsChanged", "chainChanged", "disconnect"]);
  assert.equal(opts.metadata.url, "https://everkeep-63b.pages.dev");
});

test("hasPersistedWalletConnectSession detects only wc@2 session keys", () => {
  const makeStorage = (keys) => ({
    length: keys.length,
    key: (i) => keys[i] ?? null,
  });
  assert.equal(hasPersistedWalletConnectSession(makeStorage([])), false);
  assert.equal(hasPersistedWalletConnectSession(makeStorage(["everkeep_theme"])), false);
  assert.equal(hasPersistedWalletConnectSession(makeStorage(["wc@2:client:0.3//session"])), true);
});

test("wallet provider registry preserves MetaMask fallback, blocks silent switch when authenticated, and invalidates FHE on change", () => {
  let invalidations = 0;
  const mockMetaMask = { isMetaMask: true, request: async () => "0x61" };
  const mockWc = {
    request: async () => "0x61",
    connect: async () => {},
    disconnect: async () => {},
  };

  const registry = createWalletProviderRegistry({
    getInjectedMetaMask: () => mockMetaMask,
    onProviderChanged: () => {
      invalidations += 1;
    },
  });

  // Unselected defaults cleanly to injected MetaMask (never silently creates WC).
  assert.equal(registry.getSource(), null);
  assert.equal(registry.getActiveProvider(), mockMetaMask);

  // Switch explicitly to WalletConnect.
  assert.equal(registry.canSwitchProvider(false, "walletconnect"), true);
  registry.setActiveSource("walletconnect", mockWc);
  assert.equal(registry.getSource(), "walletconnect");
  assert.equal(registry.getActiveProvider(), mockWc);
  assert.equal(invalidations, 1);

  // While authenticated, silent switch to another provider is refused.
  assert.equal(registry.canSwitchProvider(true, "walletconnect"), true);
  assert.equal(registry.canSwitchProvider(true, "metamask"), false);

  // Explicit clear resets provider identity and triggers FHE invalidation.
  registry.clear();
  assert.equal(registry.getSource(), null);
  assert.equal(registry.getActiveProvider(), mockMetaMask);
  assert.equal(invalidations, 2);
});

test("AuthContext separates logout from wallet disconnect, restores WC session before deciding disconnected, and invalidates FHE", () => {
  const auth = readSrc("context/AuthContext.tsx");
  assert.match(auth, /registerFheInvalidationCallback\(invalidateFheClient\)/);
  assert.match(auth, /await restoreWalletConnectSession\(\)/);
  assert.match(auth, /disconnectWallet\s*=\s*useCallback/);
  assert.match(auth, /await disconnectWalletConnectSession\(\)/);
  assert.match(auth, /walletRegistry\.canSwitchProvider/);

  const userMenu = readSrc("components/app/UserMenu.tsx");
  assert.match(userMenu, /Disconnect wallet/);
  assert.match(userMenu, /Sign out/);

  const connect = readSrc("pages/app/ConnectPage.tsx");
  assert.match(connect, /Connect mobile wallet \(WalletConnect\)/);
  assert.match(connect, /Disconnect WalletConnect session/);
});
