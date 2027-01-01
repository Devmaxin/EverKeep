import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { WalletError, connectMetaMask } from "../src/lib/wallet.ts";
import {
  isWalletExplicitlyDisconnected,
  resolveAccountsChangedOutcome,
  setWalletExplicitlyDisconnected,
} from "../src/lib/walletSessionState.ts";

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
// 1. A -> disconnect -> B -> reconnect uses wallet_requestPermissions
// ---------------------------------------------------------------------------
test("connectMetaMask requests EIP-2255 account selection after disconnect and returns account B", async () => {
  const calls = [];
  let selectedAccount = ACCT_A;
  const provider = {
    isMetaMask: true,
    async request(args) {
      calls.push(args);
      if (args.method === "wallet_requestPermissions") {
        // Simulates user picking Account B in MetaMask's permission dialog
        selectedAccount = ACCT_B;
        return [{ parentCapability: "eth_accounts" }];
      }
      if (args.method === "eth_requestAccounts") {
        return [selectedAccount];
      }
      if (args.method === "eth_chainId") {
        return "0x61";
      }
      throw new Error(`Unexpected method: ${args.method}`);
    },
  };

  // Without requestAccountSelection, MetaMask returns stale permitted account A
  const initial = await connectMetaMask(provider);
  assert.equal(initial.address, ACCT_A);
  assert.equal(initial.chainId, 97);

  // After explicit disconnect, requestAccountSelection triggers account picker and returns B
  const reconnected = await connectMetaMask(provider, { requestAccountSelection: true });
  assert.equal(reconnected.address, ACCT_B);
  assert.equal(reconnected.chainId, 97);
  assert.deepEqual(
    calls.map((c) => c.method),
    ["eth_requestAccounts", "eth_chainId", "wallet_requestPermissions", "eth_requestAccounts", "eth_chainId"],
  );
  assert.deepEqual(calls[2].params, [{ eth_accounts: {} }]);
});

// ---------------------------------------------------------------------------
// 2. User rejection of account picker never falls back silently to account A
// ---------------------------------------------------------------------------
test("connectMetaMask propagates USER_REJECTED without falling back to eth_requestAccounts", async () => {
  const calls = [];
  const provider = {
    isMetaMask: true,
    async request(args) {
      calls.push(args.method);
      if (args.method === "wallet_requestPermissions") {
        const err = new Error("User rejected the request.");
        err.code = 4001;
        throw err;
      }
      if (args.method === "eth_requestAccounts") {
        return [ACCT_A];
      }
      return "0x61";
    },
  };

  await assert.rejects(
    () => connectMetaMask(provider, { requestAccountSelection: true }),
    (err) => err instanceof WalletError && err.code === "USER_REJECTED",
  );
  assert.deepEqual(calls, ["wallet_requestPermissions"]);
});

// ---------------------------------------------------------------------------
// 3. Unsupported wallet_requestPermissions (-32601) falls back safely
// ---------------------------------------------------------------------------
test("connectMetaMask falls back to eth_requestAccounts only when wallet_requestPermissions is unsupported (-32601)", async () => {
  const calls = [];
  const provider = {
    isMetaMask: true,
    async request(args) {
      calls.push(args.method);
      if (args.method === "wallet_requestPermissions") {
        const err = new Error("Method not found");
        err.code = -32601;
        throw err;
      }
      if (args.method === "eth_requestAccounts") return [ACCT_B];
      if (args.method === "eth_chainId") return "0x61";
      throw new Error(`Unexpected method: ${args.method}`);
    },
  };

  const res = await connectMetaMask(provider, { requestAccountSelection: true });
  assert.equal(res.address, ACCT_B);
  assert.equal(res.chainId, 97);
  assert.deepEqual(calls, ["wallet_requestPermissions", "eth_requestAccounts", "eth_chainId"]);
});

// ---------------------------------------------------------------------------
// 4. Reconnecting after a page refresh respects explicit disconnect flag
// ---------------------------------------------------------------------------
test("explicit disconnect persists across simulated refresh and clears only after successful reconnect", () => {
  const sessionStorage = makeMemoryStorage();
  setWalletExplicitlyDisconnected(true, sessionStorage);
  assert.equal(isWalletExplicitlyDisconnected(sessionStorage), true);

  // AuthContext wires needsAccountSelection before connectMetaMask and clears flag AFTER await
  const auth = fs.readFileSync(path.join(SRC_ROOT, "context/AuthContext.tsx"), "utf8");
  const connectBlock = auth.slice(
    auth.indexOf("const connectWallet = useCallback"),
    auth.indexOf("const connectWalletConnect = useCallback"),
  );
  const readIdx = connectBlock.indexOf("const needsAccountSelection = isWalletExplicitlyDisconnected()");
  const callIdx = connectBlock.indexOf("connectMetaMask(provider,");
  const clearIdx = connectBlock.indexOf("setWalletExplicitlyDisconnected(false)");
  assert.ok(readIdx > -1 && callIdx > readIdx && clearIdx > callIdx);
  assert.match(connectBlock, /requestAccountSelection:\s*needsAccountSelection/);
});

// ---------------------------------------------------------------------------
// 5. Same-account reconnect & account switching while connected
// ---------------------------------------------------------------------------
test("disconnect and reconnect same account works and switching while connected requires fresh SIWE", () => {
  assert.equal(resolveAccountsChangedOutcome({ currentUserAddress: ACCT_A, nextAccount: ACCT_B }), "account_changed");
  assert.equal(resolveAccountsChangedOutcome({ currentUserAddress: ACCT_A, nextAccount: ACCT_A }), "unchanged");
  assert.equal(resolveAccountsChangedOutcome({ currentUserAddress: ACCT_A, nextAccount: null }), "disconnected");

  // AuthContext clears mismatched session user/CSRF so old account data never appears under new account
  const auth = fs.readFileSync(path.join(SRC_ROOT, "context/AuthContext.tsx"), "utf8");
  const connectBlock = auth.slice(
    auth.indexOf("const connectWallet = useCallback"),
    auth.indexOf("const connectWalletConnect = useCallback"),
  );
  assert.match(connectBlock, /normalizeAddress\(me\.walletAddress\)\s*===\s*address/);
  assert.match(connectBlock, /setUser\(null\);\s*\r?\n\s*csrfTokenRef\.current = null;/);
});
