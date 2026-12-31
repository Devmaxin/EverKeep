import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { encodeUtf8ToHex, signPersonalMessage } from "../src/lib/wallet.ts";
import {
  clearStaleWalletConnectSessionKeys,
  createWalletProviderRegistry,
  disconnectWalletConnectSession,
  getPersistedWalletSource,
  persistWalletSource,
  resolveInitialWalletSource,
  WALLET_SOURCE_STORAGE_KEY,
} from "../src/lib/walletConnect.ts";

const VALID_ADDR_MIXED = "0xAbCdEf1234567890AbCdEf1234567890AbCdEf12";
const VALID_ADDR_LOWER = VALID_ADDR_MIXED.toLowerCase();
const VALID_SIG = "0x" + "1".repeat(130);
const WEB_SRC = path.resolve(import.meta.dirname, "..", "src");

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
    keys: () => Array.from(map.keys()),
  };
}

test("provider priority: MetaMask available without WalletConnect session selects MetaMask", () => {
  assert.equal(
    resolveInitialWalletSource({
      injectedAvailable: true,
      persistedSource: null,
      hasWcSession: false,
    }),
    "metamask",
  );
});

test("provider priority: WalletConnect restores when no injected provider exists", () => {
  assert.equal(
    resolveInitialWalletSource({
      injectedAvailable: false,
      persistedSource: null,
      hasWcSession: true,
    }),
    "walletconnect",
  );
});

test("provider priority: both providers available with passive WalletConnect session prefers MetaMask", () => {
  assert.equal(
    resolveInitialWalletSource({
      injectedAvailable: true,
      persistedSource: null,
      hasWcSession: true,
    }),
    "metamask",
  );
  assert.equal(
    resolveInitialWalletSource({
      injectedAvailable: true,
      persistedSource: "metamask",
      hasWcSession: true,
    }),
    "metamask",
  );
});

test("provider priority: explicit WalletConnect selection survives refresh even when MetaMask exists", () => {
  const storage = makeMemoryStorage();
  persistWalletSource("walletconnect", storage);
  assert.equal(getPersistedWalletSource(storage), "walletconnect");
  assert.equal(
    resolveInitialWalletSource({
      injectedAvailable: true,
      persistedSource: getPersistedWalletSource(storage),
      hasWcSession: true,
    }),
    "walletconnect",
  );
});

test("provider registry blocks switching while authenticated and invalidates FHE on provider change", () => {
  let invalidated = 0;
  const mm = { isMetaMask: true, request: async () => "0x61" };
  const wc = { request: async () => "0x61", connect: async () => {}, disconnect: async () => {} };

  const registry = createWalletProviderRegistry({
    getInjectedMetaMask: () => mm,
    onProviderChanged: () => {
      invalidated += 1;
    },
  });

  registry.setActiveSource("metamask");
  assert.equal(invalidated, 1);
  assert.equal(registry.canSwitchProvider(true, "walletconnect"), false);
  assert.equal(registry.canSwitchProvider(true, "metamask"), true);
  registry.setActiveSource("walletconnect", wc);
  assert.equal(invalidated, 2);
  registry.clear();
  assert.equal(invalidated, 3);
});

test("SIWE UTF-8 hex encoding preserves multiline messages, unicode, address normalization, and param order", async () => {
  const msg = "everkeep-63b.pages.dev wants you to sign in:\n" + VALID_ADDR_LOWER + "\n\nNote: café ✓\nChain ID: 97";
  const hex = encodeUtf8ToHex(msg);
  assert.match(hex, /^0x[0-9a-f]+$/);
  assert.equal(Buffer.from(hex.slice(2), "hex").toString("utf8"), msg);

  let captured = null;
  const provider = {
    request: async (args) => {
      captured = args;
      return VALID_SIG;
    },
  };
  await signPersonalMessage(provider, msg, VALID_ADDR_MIXED);
  assert.equal(captured.method, "personal_sign");
  assert.equal(captured.params[0], hex);
  assert.equal(captured.params[1], VALID_ADDR_LOWER);
});

test("WalletConnect disconnect cleans up cleanly on success and removes only session keys on failure", async () => {
  const storageOk = makeMemoryStorage({
    [WALLET_SOURCE_STORAGE_KEY]: "walletconnect",
    "wc@2:client:0.3//session": '{"topic":"a"}',
    "wc@2:core:0.3//keychain": '{"keys":"keep"}',
  });
  const okRes = await disconnectWalletConnectSession({
    storage: storageOk,
    providerOverride: {
      request: async () => "0x61",
      connect: async () => {},
      disconnect: async () => {},
    },
  });
  assert.deepEqual(okRes, { disconnectedCleanly: true, clearedFallbackKeys: 0 });
  assert.equal(getPersistedWalletSource(storageOk), null);

  const storageFail = makeMemoryStorage({
    [WALLET_SOURCE_STORAGE_KEY]: "walletconnect",
    "wc@2:client:0.3//session": '{"topic":"stale"}',
    "wc@2:core:0.3//keychain": '{"keys":"keep"}',
    "everkeep_theme": "dark",
  });
  const failRes = await disconnectWalletConnectSession({
    storage: storageFail,
    providerOverride: {
      request: async () => "0x61",
      connect: async () => {},
      disconnect: async () => {
        throw new Error("Relay closed");
      },
    },
  });
  assert.deepEqual(failRes, { disconnectedCleanly: false, clearedFallbackKeys: 1 });
  assert.equal(storageFail.getItem("wc@2:client:0.3//session"), null);
  assert.equal(storageFail.getItem("wc@2:core:0.3//keychain"), '{"keys":"keep"}');
  assert.equal(storageFail.getItem("everkeep_theme"), "dark");
  assert.equal(clearStaleWalletConnectSessionKeys(storageFail), 0);
});

test("AuthContext preserves WalletConnect pairing on backend logout and uses dynamic provider labels", () => {
  const auth = fs.readFileSync(path.join(WEB_SRC, "context/AuthContext.tsx"), "utf8");
  assert.match(auth, /resolveInitialWalletSource/);
  assert.match(auth, /persistWalletSource\("metamask"\)/);
  assert.match(auth, /persistWalletSource\("walletconnect"\)/);
  assert.match(auth, /Signed in with \$\{getWalletProviderLabel/);
  assert.doesNotMatch(auth, /Signed in with MetaMask\./);
  assert.doesNotMatch(auth, /MetaMask account changed\./);

  const logoutBlock = auth.slice(auth.indexOf("const logout = useCallback"), auth.indexOf("const isBusy ="));
  assert.doesNotMatch(logoutBlock, /disconnectWalletConnectSession/);
});
