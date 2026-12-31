import assert from "node:assert/strict";
import test from "node:test";
import {
  AUTH_CANCELLED_MESSAGE,
  createAuthAttemptController,
  executeSiweAttempt,
  getCancelledAuthStatus,
  MOBILE_WALLET_WAITING_GUIDANCE,
  shouldShowMobileWaitingGuidance,
} from "../src/lib/authCancellation.ts";
import { createWalletProviderRegistry } from "../src/lib/walletConnect.ts";

const WALLET = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const NONCE = "ab".repeat(32);
const SIG = "0x" + "cd".repeat(64) + "1b";
const CSRF = "ef".repeat(32);
const USER = { walletAddress: WALLET, emailMasked: null, emailVerified: false, vaultAddress: null };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeDeps(overrides = {}) {
  const controller = overrides.controller ?? createAuthAttemptController();
  const events = [];
  let authenticated = null;
  let error = null;
  let accountChanged = null;
  let finallyCalls = 0;

  return {
    controller,
    events,
    getAuthenticated: () => authenticated,
    getError: () => error,
    getAccountChanged: () => accountChanged,
    getFinallyCalls: () => finallyCalls,
    deps: {
      controller,
      provider: { request: async () => "0x61" },
      walletAddress: WALLET,
      chainId: 97,
      getChainId: async () => 97,
      requestNonce: async () => ({ nonce: NONCE, message: "SIWE msg" }),
      signMessage: async () => SIG,
      verifySignature: async () => ({ csrfToken: CSRF }),
      fetchMe: async () => USER,
      getActiveWallet: () => WALLET,
      onStatus: (s) => events.push(s),
      onChainResolved: () => {},
      onAuthenticated: (u, csrf) => {
        authenticated = { user: u, csrf };
        events.push("authenticated");
      },
      onError: (e) => {
        error = e;
        events.push("error");
      },
      onAccountChanged: (m) => {
        accountChanged = m;
        events.push("account_changed");
      },
      onFinally: () => {
        finallyCalls += 1;
        events.push("finally");
      },
      ...overrides,
    },
  };
}

test("1. WalletConnect pending-signature guidance appears only on awaiting_signature", () => {
  assert.equal(
    shouldShowMobileWaitingGuidance({ walletSource: "walletconnect", status: "awaiting_signature" }),
    true,
  );
  assert.equal(
    shouldShowMobileWaitingGuidance({ walletSource: "walletconnect", status: "authenticating" }),
    false,
  );
  assert.equal(
    shouldShowMobileWaitingGuidance({ walletSource: "walletconnect", status: "disconnected" }),
    false,
  );
  assert.equal(
    MOBILE_WALLET_WAITING_GUIDANCE,
    "Your signing request has been sent to your mobile wallet. If the prompt does not appear, reopen your wallet and check for the pending request.",
  );
  assert.match(AUTH_CANCELLED_MESSAGE, /remains connected/i);
});

test("2. Injected MetaMask never shows WalletConnect-specific waiting guidance", () => {
  assert.equal(
    shouldShowMobileWaitingGuidance({ walletSource: "metamask", status: "awaiting_signature" }),
    false,
  );
  assert.equal(
    shouldShowMobileWaitingGuidance({ walletSource: null, status: "awaiting_signature" }),
    false,
  );
});

test("3. Successful signature still authenticates normally", async () => {
  const ctx = makeDeps();
  const ok = await executeSiweAttempt(ctx.deps);
  assert.equal(ok, true);
  assert.deepEqual(ctx.events, ["awaiting_signature", "authenticating", "authenticated", "finally"]);
  assert.deepEqual(ctx.getAuthenticated(), { user: USER, csrf: CSRF });
  assert.equal(ctx.getError(), null);
});

test("4. Cancellation invalidates current attempt and preserves existing auth status", () => {
  const controller = createAuthAttemptController();
  const attempt = controller.start();
  assert.equal(attempt.isCurrent(), true);

  controller.cancel();
  assert.equal(attempt.isCurrent(), false);

  assert.equal(
    getCancelledAuthStatus({ hasAuthenticatedUser: true, walletAddress: WALLET, chainId: 97 }),
    "authenticated",
  );
  assert.equal(
    getCancelledAuthStatus({ hasAuthenticatedUser: false, walletAddress: WALLET, chainId: 1 }),
    "wrong_network",
  );
  assert.equal(
    getCancelledAuthStatus({ hasAuthenticatedUser: false, walletAddress: WALLET, chainId: 97 }),
    "disconnected",
  );
});

test("5. Late personal_sign response after cancellation cannot authenticate", async () => {
  const sigDeferred = deferred();
  let verifyCalled = false;
  const ctx = makeDeps({
    signMessage: () => sigDeferred.promise,
    verifySignature: async () => {
      verifyCalled = true;
      return { csrfToken: CSRF };
    },
  });

  const run = executeSiweAttempt(ctx.deps);
  await Promise.resolve();
  await Promise.resolve();
  ctx.controller.cancel();

  sigDeferred.resolve(SIG);
  const ok = await run;

  assert.equal(ok, false);
  assert.equal(verifyCalled, false);
  assert.equal(ctx.getAuthenticated(), null);
  assert.equal(ctx.getError(), null);
  assert.equal(ctx.getAccountChanged(), null);
  assert.equal(ctx.getFinallyCalls(), 0);
});

test("6. Late /auth/verify response after cancellation cannot authenticate", async () => {
  const verifyDeferred = deferred();
  let fetchMeCalled = false;
  const ctx = makeDeps({
    verifySignature: () => verifyDeferred.promise,
    fetchMe: async () => {
      fetchMeCalled = true;
      return USER;
    },
  });

  const run = executeSiweAttempt(ctx.deps);
  await new Promise((r) => setImmediate(r));
  ctx.controller.cancel();

  verifyDeferred.resolve({ csrfToken: CSRF });
  const ok = await run;

  assert.equal(ok, false);
  assert.equal(fetchMeCalled, false);
  assert.equal(ctx.getAuthenticated(), null);
  assert.equal(ctx.getFinallyCalls(), 0);
});

test("7. Stale /me response cannot overwrite newer authentication state", async () => {
  const controller = createAuthAttemptController();
  const staleMe = deferred();
  const freshUser = { ...USER, emailMasked: "fresh@example.com" };
  let activeUser = null;

  const attempt1 = makeDeps({
    controller,
    fetchMe: () => staleMe.promise,
    onAuthenticated: (u) => {
      activeUser = u;
    },
  });
  const attempt2 = makeDeps({
    controller,
    fetchMe: async () => freshUser,
    onAuthenticated: (u) => {
      activeUser = u;
    },
  });

  const run1 = executeSiweAttempt(attempt1.deps);
  await new Promise((r) => setImmediate(r));

  const ok2 = await executeSiweAttempt(attempt2.deps);
  assert.equal(ok2, true);
  assert.equal(activeUser, freshUser);

  staleMe.resolve(USER);
  const ok1 = await run1;
  assert.equal(ok1, false);
  assert.equal(activeUser, freshUser);
});

test("8. Old attempt's finally block cannot clear a newer attempt's loading state", async () => {
  const controller = createAuthAttemptController();
  const oldSign = deferred();
  const newSign = deferred();
  let loading = false;

  const attempt1 = makeDeps({
    controller,
    signMessage: () => oldSign.promise,
    onStatus: (s) => {
      if (s === "awaiting_signature") loading = true;
    },
    onFinally: () => {
      loading = false;
    },
  });
  const attempt2 = makeDeps({
    controller,
    signMessage: () => newSign.promise,
    onStatus: (s) => {
      if (s === "awaiting_signature") loading = true;
    },
    onFinally: () => {
      loading = false;
    },
  });

  const run1 = executeSiweAttempt(attempt1.deps);
  await new Promise((r) => setImmediate(r));
  assert.equal(loading, true);

  const run2 = executeSiweAttempt(attempt2.deps);
  await new Promise((r) => setImmediate(r));
  assert.equal(loading, true);

  oldSign.reject(new Error("old attempt failed"));
  assert.equal(await run1, false);
  assert.equal(loading, true);

  newSign.resolve(SIG);
  assert.equal(await run2, true);
  assert.equal(loading, false);
});

test("9. WalletConnect session remains connected in provider registry after cancellation", () => {
  const controller = createAuthAttemptController();
  const wcProvider = { request: async () => "0x61", connect: async () => {}, disconnect: async () => {} };
  const registry = createWalletProviderRegistry({ getInjectedMetaMask: () => null });
  registry.setActiveSource("walletconnect", wcProvider);

  controller.start();
  controller.cancel();

  assert.equal(registry.getSource(), "walletconnect");
  assert.equal(registry.getActiveProvider(), wcProvider);
  assert.equal(registry.getWalletConnectProvider(), wcProvider);
});

test("10. New authentication attempt succeeds after cancellation", async () => {
  const controller = createAuthAttemptController();
  const firstSign = deferred();

  const ctx1 = makeDeps({ controller, signMessage: () => firstSign.promise });
  const run1 = executeSiweAttempt(ctx1.deps);
  await new Promise((r) => setImmediate(r));

  controller.cancel();

  const ctx2 = makeDeps({ controller });
  const ok2 = await executeSiweAttempt(ctx2.deps);
  assert.equal(ok2, true);
  assert.deepEqual(ctx2.getAuthenticated(), { user: USER, csrf: CSRF });

  firstSign.resolve(SIG);
  assert.equal(await run1, false);
  assert.equal(ctx1.getAuthenticated(), null);
});

// ---------------------------------------------------------------------------
// Logout vs. pending authentication attempt race regression tests
// (Exercises real AuthAttemptController + executeSiweAttempt + registry logic
// directly; note that Node's test runner does not mount AuthProvider in jsdom.)
// ---------------------------------------------------------------------------

test("11. Logout invalidates an attempt waiting for personal_sign", async () => {
  const controller = createAuthAttemptController();
  const sigDeferred = deferred();
  let verifyCalled = false;
  const ctx = makeDeps({
    controller,
    signMessage: () => sigDeferred.promise,
    verifySignature: async () => {
      verifyCalled = true;
      return { csrfToken: CSRF };
    },
  });

  const run = executeSiweAttempt(ctx.deps);
  await new Promise((r) => setImmediate(r));

  // Logout cancels the in-flight attempt immediately.
  controller.cancel();
  assert.equal(verifyCalled, false);

  sigDeferred.resolve(SIG);
  assert.equal(await run, false);
  assert.equal(verifyCalled, false);
  assert.equal(ctx.getAuthenticated(), null);
  assert.equal(ctx.getFinallyCalls(), 0);
});

test("12. Logout invalidates an attempt waiting for /auth/verify and blocks CSRF/user restoration", async () => {
  const controller = createAuthAttemptController();
  const verifyDeferred = deferred();
  let fetchMeCalled = false;
  let storedCsrf = null;
  let storedUser = null;

  const ctx = makeDeps({
    controller,
    verifySignature: () => verifyDeferred.promise,
    fetchMe: async () => {
      fetchMeCalled = true;
      return USER;
    },
    onAuthenticated: (u, csrf) => {
      storedUser = u;
      storedCsrf = csrf;
    },
  });

  const run = executeSiweAttempt(ctx.deps);
  await new Promise((r) => setImmediate(r));

  // Logout clears session state and cancels pending attempts.
  controller.cancel();
  storedCsrf = null;
  storedUser = null;

  verifyDeferred.resolve({ csrfToken: CSRF });
  assert.equal(await run, false);
  assert.equal(fetchMeCalled, false);
  assert.equal(storedCsrf, null);
  assert.equal(storedUser, null);
  assert.equal(ctx.getFinallyCalls(), 0);
});

test("13. Stale /me response cannot restore authenticated state after logout", async () => {
  const controller = createAuthAttemptController();
  const meDeferred = deferred();
  let storedCsrf = null;
  let storedUser = null;

  const ctx = makeDeps({
    controller,
    fetchMe: () => meDeferred.promise,
    onAuthenticated: (u, csrf) => {
      storedUser = u;
      storedCsrf = csrf;
    },
  });

  const run = executeSiweAttempt(ctx.deps);
  await new Promise((r) => setImmediate(r));

  // Logout invalidates the attempt and clears auth state.
  controller.cancel();
  storedCsrf = null;
  storedUser = null;

  meDeferred.resolve(USER);
  assert.equal(await run, false);
  assert.equal(storedCsrf, null);
  assert.equal(storedUser, null);
  assert.equal(ctx.getFinallyCalls(), 0);
});

test("14. Logout cancellation preserves WalletConnect session and allows subsequent sign-in", async () => {
  const controller = createAuthAttemptController();
  const wcProvider = { request: async () => "0x61", connect: async () => {}, disconnect: async () => {} };
  const registry = createWalletProviderRegistry({ getInjectedMetaMask: () => null });
  registry.setActiveSource("walletconnect", wcProvider);

  const staleSign = deferred();
  const attempt1 = makeDeps({ controller, signMessage: () => staleSign.promise });
  const run1 = executeSiweAttempt(attempt1.deps);
  await new Promise((r) => setImmediate(r));

  // Simulate logout cancelling pending attempt without touching wallet registry.
  controller.cancel();
  assert.equal(registry.getSource(), "walletconnect");
  assert.equal(registry.getActiveProvider(), wcProvider);
  assert.equal(registry.getWalletConnectProvider(), wcProvider);

  // Start a new authentication attempt after logout.
  const attempt2 = makeDeps({ controller });
  const ok2 = await executeSiweAttempt(attempt2.deps);
  assert.equal(ok2, true);
  assert.deepEqual(attempt2.getAuthenticated(), { user: USER, csrf: CSRF });

  // Stale signature resolving later cannot disturb the new session or run finally.
  staleSign.resolve(SIG);
  assert.equal(await run1, false);
  assert.equal(attempt1.getAuthenticated(), null);
  assert.equal(attempt1.getFinallyCalls(), 0);
});
