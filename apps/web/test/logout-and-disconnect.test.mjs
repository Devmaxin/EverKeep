import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  WALLET_DISCONNECTED_STORAGE_KEY,
  isProtectedRouteAccessible,
  isWalletExplicitlyDisconnected,
  resolveAccountsChangedOutcome,
  setWalletExplicitlyDisconnected,
} from "../src/lib/walletSessionState.ts";
import { createWalletProviderRegistry } from "../src/lib/walletConnect.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "../src");

const ACCT_A = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const ACCT_B = "0x1111111111111111111111111111111111111111";

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

// ---------------------------------------------------------------------------
// 1 & 2. Complete logout terminates session & clears wallet-dependent state
// ---------------------------------------------------------------------------
test("logout terminates session, invalidates FHE + legacy credentials, clears wallet state, and marks disconnected", () => {
  const auth = fs.readFileSync(path.join(SRC_ROOT, "context/AuthContext.tsx"), "utf8");
  const logoutBlock = auth.slice(auth.indexOf("const logout = useCallback"), auth.indexOf("const isBusy ="));

  assert.match(logoutBlock, /authAttemptControllerRef\.current\.cancel\(\)/);
  assert.match(logoutBlock, /invalidateFheClient\(\)/);
  assert.match(logoutBlock, /clearLegacyCredentialStore\(\)/);
  assert.match(logoutBlock, /logoutSession\(csrfToken\)/);
  assert.match(logoutBlock, /csrfTokenRef\.current = null/);
  assert.match(logoutBlock, /userRef\.current = null/);
  assert.match(logoutBlock, /activeWalletRef\.current = null/);
  assert.match(logoutBlock, /setWalletExplicitlyDisconnected\(true\)/);
  assert.match(logoutBlock, /setUser\(null\)/);
  assert.match(logoutBlock, /setWalletAddress\(null\)/);
  assert.match(logoutBlock, /setChainId\(null\)/);
  assert.match(logoutBlock, /setWalletSource\(null\)/);
  assert.match(logoutBlock, /setStatus\("disconnected"\)/);
  // Preserves WalletConnect pairing separation
  assert.doesNotMatch(logoutBlock, /disconnectWalletConnectSession/);
});

test("UserMenu and SecurityPage navigate to public landing page / on sign out", () => {
  const userMenu = fs.readFileSync(path.join(SRC_ROOT, "components/app/UserMenu.tsx"), "utf8");
  const security = fs.readFileSync(path.join(SRC_ROOT, "pages/app/SecurityPage.tsx"), "utf8");

  assert.match(userMenu, /if\s*\(ok\)\s*\{\s*onNavigate\("\/"\);/s);
  assert.match(security, /if\s*\(ok\)\s*onNavigate\("\/"\);/);
});

// ---------------------------------------------------------------------------
// 3 & 4. Disconnect clears connected address and allows connecting another account
// ---------------------------------------------------------------------------
test("explicit disconnect flag prevents passive MetaMask auto-restore and clears on reconnect", () => {
  const storage = makeMemoryStorage();
  assert.equal(isWalletExplicitlyDisconnected(storage), false);

  setWalletExplicitlyDisconnected(true, storage);
  assert.equal(storage.getItem(WALLET_DISCONNECTED_STORAGE_KEY), "1");
  assert.equal(isWalletExplicitlyDisconnected(storage), true);

  setWalletExplicitlyDisconnected(false, storage);
  assert.equal(storage.getItem(WALLET_DISCONNECTED_STORAGE_KEY), null);
  assert.equal(isWalletExplicitlyDisconnected(storage), false);
});

test("disconnectWallet clears address, session, FHE client, and UI exposes disconnect for MetaMask and WalletConnect", () => {
  const auth = fs.readFileSync(path.join(SRC_ROOT, "context/AuthContext.tsx"), "utf8");
  const disconnectBlock = auth.slice(
    auth.indexOf("const disconnectWallet = useCallback"),
    auth.indexOf("const switchNetwork = useCallback"),
  );

  assert.match(disconnectBlock, /authAttemptControllerRef\.current\.cancel\(\)/);
  assert.match(disconnectBlock, /invalidateFheClient\(\)/);
  assert.match(disconnectBlock, /clearLegacyCredentialStore\(\)/);
  assert.match(disconnectBlock, /disconnectWalletConnectSession\(\)/);
  assert.match(disconnectBlock, /setWalletExplicitlyDisconnected\(true\)/);
  assert.match(disconnectBlock, /setWalletAddress\(null\)/);
  assert.match(disconnectBlock, /setChainId\(null\)/);
  assert.match(disconnectBlock, /setUser\(null\)/);
  assert.match(disconnectBlock, /setStatus\("disconnected"\)/);

  // refreshSession respects disconnect flag
  const refreshBlock = auth.slice(auth.indexOf("const refreshSession = useCallback"), auth.indexOf("// Initial session restoration"));
  assert.match(refreshBlock, /if\s*\(isWalletExplicitlyDisconnected\(\)\)/);

  // connectWallet and connectWalletConnect clear disconnect flag so new account connects immediately
  const connectMmBlock = auth.slice(auth.indexOf("const connectWallet = useCallback"), auth.indexOf("const connectWalletConnect = useCallback"));
  const connectWcBlock = auth.slice(auth.indexOf("const connectWalletConnect = useCallback"), auth.indexOf("const disconnectWallet = useCallback"));
  assert.match(connectMmBlock, /setWalletExplicitlyDisconnected\(false\)/);
  assert.match(connectWcBlock, /setWalletExplicitlyDisconnected\(false\)/);

  // UI exposes Disconnect wallet for BOTH MetaMask and WalletConnect with honest MetaMask note
  const userMenu = fs.readFileSync(path.join(SRC_ROOT, "components/app/UserMenu.tsx"), "utf8");
  const connectPage = fs.readFileSync(path.join(SRC_ROOT, "pages/app/ConnectPage.tsx"), "utf8");
  const securityPage = fs.readFileSync(path.join(SRC_ROOT, "pages/app/SecurityPage.tsx"), "utf8");
  assert.match(userMenu, /Disconnect wallet/);
  assert.doesNotMatch(userMenu, /walletSource === "walletconnect" && \(\s*<button/);
  assert.match(userMenu, /Manage extension-level permissions in MetaMask/i);
  assert.match(connectPage, /Disconnect wallet/);
  assert.match(connectPage, /revoke extension permissions directly in MetaMask/i);
  assert.match(securityPage, /Disconnect wallet/);
});

// ---------------------------------------------------------------------------
// 5, 6, 7. accountsChanged invalidation, decrypted balance wipe, empty array
// ---------------------------------------------------------------------------
test("resolveAccountsChangedOutcome handles empty array, account switch, and same account", () => {
  assert.equal(resolveAccountsChangedOutcome({ currentUserAddress: ACCT_A, nextAccount: null }), "disconnected");
  assert.equal(resolveAccountsChangedOutcome({ currentUserAddress: ACCT_A, nextAccount: ACCT_B }), "account_changed");
  assert.equal(resolveAccountsChangedOutcome({ currentUserAddress: ACCT_A, nextAccount: ACCT_A }), "unchanged");
  assert.equal(resolveAccountsChangedOutcome({ currentUserAddress: null, nextAccount: ACCT_B }), "unchanged");
});

test("accountsChanged cancels auth, invalidates FHE + legacy credentials, and handles empty array", () => {
  const auth = fs.readFileSync(path.join(SRC_ROOT, "context/AuthContext.tsx"), "utf8");
  const handlerBlock = auth.slice(
    auth.indexOf("const handleAccountsChanged ="),
    auth.indexOf("const handleChainChanged ="),
  );

  assert.match(handlerBlock, /authAttemptControllerRef\.current\.cancel\(\)/);
  assert.match(handlerBlock, /invalidateFheClient\(\)/);
  assert.match(handlerBlock, /clearLegacyCredentialStore\(\)/);
  assert.match(handlerBlock, /resolveAccountsChangedOutcome/);
  assert.match(handlerBlock, /if\s*\(outcome === "disconnected"\)/);
  assert.match(handlerBlock, /if\s*\(outcome === "account_changed"\)/);
  assert.match(handlerBlock, /setStatus\("session_expired"\)/);
  assert.match(handlerBlock, /setErrorCode\("ACCOUNT_CHANGED"\)/);
  // No React side-effect inside setUser functional updater
  assert.doesNotMatch(handlerBlock, /setUser\(\(currentUser\)/);
});

test("useConfidentialBalance wipes decrypted balances immediately when owner or vault changes", () => {
  const hook = fs.readFileSync(path.join(SRC_ROOT, "hooks/useConfidentialBalance.ts"), "utf8");
  const effectBlock = hook.slice(hook.indexOf("useEffect(() => {"), hook.indexOf("const decrypt = useCallback"));
  assert.match(effectBlock, /abortRef\.current\?\.abort\(\)/);
  assert.match(effectBlock, /setBalances\(null\)/);
  assert.match(effectBlock, /setHidden\(true\)/);
  assert.match(effectBlock, /\[decryptor, ownerAddress, vaultAddress\]/);
});

// ---------------------------------------------------------------------------
// 8. Previous account vault data never flashes under a new account
// ---------------------------------------------------------------------------
test("useVault and useDashboard immediately clear previous account state on owner change", () => {
  const useVault = fs.readFileSync(path.join(SRC_ROOT, "hooks/useVault.ts"), "utf8");
  const useDashboard = fs.readFileSync(path.join(SRC_ROOT, "hooks/useDashboard.ts"), "utf8");

  const vaultEffectStart = useVault.indexOf("const currentReq = ++reqIdRef.current;");
  const vaultAsyncStart = useVault.indexOf("(async () => {", vaultEffectStart);
  const vaultPreFetch = useVault.slice(vaultEffectStart, vaultAsyncStart);
  assert.match(vaultPreFetch, /setVault\(null\)/);
  assert.match(vaultPreFetch, /setOnChainSummary\(null\)/);
  assert.match(vaultPreFetch, /setLiveState\(null\)/);

  const dashEffectStart = useDashboard.indexOf("const currentReq = ++reqIdRef.current;");
  const dashFetchStart = useDashboard.indexOf("Promise.allSettled(", dashEffectStart);
  const dashPreFetch = useDashboard.slice(dashEffectStart, dashFetchStart);
  assert.match(dashPreFetch, /setReadiness\(null\)/);
  assert.match(dashPreFetch, /setBeneficiaries\(\[\]\)/);
  assert.match(dashPreFetch, /setActivity\(\[\]\)/);
});

// ---------------------------------------------------------------------------
// 9. Protected routes reject stale sessions
// ---------------------------------------------------------------------------
test("isProtectedRouteAccessible rejects stale or incomplete auth states", () => {
  assert.equal(isProtectedRouteAccessible({ status: "disconnected", user: null }), false);
  assert.equal(isProtectedRouteAccessible({ status: "session_expired", user: { walletAddress: ACCT_A } }), false);
  assert.equal(isProtectedRouteAccessible({ status: "authenticated", user: null }), false);
  assert.equal(isProtectedRouteAccessible({ status: "authenticated", user: { walletAddress: "" } }), false);
  assert.equal(isProtectedRouteAccessible({ status: "authenticated", user: { walletAddress: "invalid" } }), false);
  assert.equal(isProtectedRouteAccessible({ status: "authenticated", user: { walletAddress: ACCT_A } }), true);

  const appSrc = fs.readFileSync(path.join(SRC_ROOT, "App.tsx"), "utf8");
  assert.match(appSrc, /isProtectedRouteAccessible\(\{\s*status,\s*user\s*\}\)/);
});

// ---------------------------------------------------------------------------
// 10 & 11. FHE invalidation on disconnect/provider switch & reconnecting original account
// ---------------------------------------------------------------------------
test("wallet provider registry invalidates FHE client on disconnect and provider change, and allows reconnect", () => {
  let invalidations = 0;
  const fakeMm = { request: async () => "0x61", isMetaMask: true };
  const registry = createWalletProviderRegistry({
    getInjectedMetaMask: () => fakeMm,
    onProviderChanged: () => {
      invalidations += 1;
    },
  });

  registry.setActiveSource("metamask");
  assert.equal(invalidations, 1);
  assert.equal(registry.getActiveProvider(), fakeMm);

  registry.clear();
  assert.equal(invalidations, 2);
  assert.equal(registry.getSource(), null);

  // Reconnecting restores original provider context cleanly
  registry.setActiveSource("metamask");
  assert.equal(invalidations, 3);
  assert.equal(registry.getSource(), "metamask");
  assert.equal(registry.getActiveProvider(), fakeMm);
});

// ---------------------------------------------------------------------------
// 12. Fresh decryption fix remains intact
// ---------------------------------------------------------------------------
test("fresh MemoryStorage decryption fix is preserved without regression", () => {
  const fhe = fs.readFileSync(path.join(SRC_ROOT, "lib/fhe/beneficiaryFhe.ts"), "utf8");
  const balance = fs.readFileSync(path.join(SRC_ROOT, "lib/fhe/confidentialBalance.ts"), "utf8");
  assert.match(fhe, /new MemoryStorage\(\)/);
  assert.match(fhe, /createFreshDecryptionClient/);
  assert.match(balance, /createFreshDecryptionClient\(params\.ethereum,\s*owner\)/);
});
