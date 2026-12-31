import assert from "node:assert/strict";
import test from "node:test";
import {
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_CHAIN_ID_HEX,
  BSC_TESTNET_NETWORK_PARAMS,
  connectMetaMask,
  detectMetaMaskProvider,
  getChainId,
  getConnectedAccounts,
  parseChainId,
  signPersonalMessage,
  switchToBscTestnet,
  truncateAddress,
  WalletError,
} from "../src/lib/wallet.ts";
import {
  AuthApiError,
  fetchCurrentUser,
  logoutSession,
  requestAuthNonce,
  rotateCsrfToken,
  sanitizeRedirectPath,
  verifyAuthSignature,
} from "../src/lib/authApi.ts";

const VALID_WALLET = "0x96079047dFA1378A8f36837f119fd23cD9173F48";
const VALID_WALLET_LOWER = VALID_WALLET.toLowerCase();
const VALID_SIG = "0x" + "ab".repeat(64) + "1b";
const VALID_NONCE = "cd".repeat(32);
const VALID_CSRF = "ef".repeat(32);

function mockJsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ---------------------------------------------------------------------------
// 1. Wallet provider detection & missing MetaMask
// ---------------------------------------------------------------------------
test("detectMetaMaskProvider returns null when missing or non-MetaMask", () => {
  assert.equal(detectMetaMaskProvider(null), null);
  assert.equal(
    detectMetaMaskProvider({ isMetaMask: false, request: async () => null }),
    null,
  );
});

test("detectMetaMaskProvider selects MetaMask from providers[] array", () => {
  const other = { isMetaMask: false, request: async () => null };
  const mm = { isMetaMask: true, request: async () => null };
  const root = { isMetaMask: false, providers: [other, mm], request: async () => null };
  assert.equal(detectMetaMaskProvider(root), mm);
});

test("truncateAddress and parseChainId handle hex/decimal safely", () => {
  assert.equal(truncateAddress(VALID_WALLET), "0x9607…3F48");
  assert.equal(parseChainId("0x61"), 97);
  assert.equal(parseChainId("97"), 97);
  assert.equal(parseChainId(97), 97);
  assert.equal(parseChainId("invalid"), null);
});

// ---------------------------------------------------------------------------
// 2. Wallet connection, rejection, accounts & wrong chain
// ---------------------------------------------------------------------------
test("connectMetaMask connects and returns lowercase address and chain ID", async () => {
  const provider = {
    isMetaMask: true,
    request: async ({ method }) => {
      if (method === "eth_requestAccounts") return [VALID_WALLET];
      if (method === "eth_chainId") return BSC_TESTNET_CHAIN_ID_HEX;
      throw new Error("unexpected method");
    },
  };
  const result = await connectMetaMask(provider);
  assert.deepEqual(result, { address: VALID_WALLET_LOWER, chainId: BSC_TESTNET_CHAIN_ID });
});

test("connectMetaMask handles user rejection (code 4001)", async () => {
  const provider = {
    isMetaMask: true,
    request: async () => {
      const err = new Error("User rejected");
      err.code = 4001;
      throw err;
    },
  };
  await assert.rejects(
    () => connectMetaMask(provider),
    (err) => err instanceof WalletError && err.code === "USER_REJECTED" && err.rawCode === 4001,
  );
});

test("getConnectedAccounts handles disconnected accounts safely", async () => {
  const provider = {
    isMetaMask: true,
    request: async () => [],
  };
  const accounts = await getConnectedAccounts(provider);
  assert.deepEqual(accounts, []);
});

test("getChainId detects wrong chain (e.g. Ethereum mainnet 0x1)", async () => {
  const provider = {
    isMetaMask: true,
    request: async () => "0x1",
  };
  assert.equal(await getChainId(provider), 1);
});

// ---------------------------------------------------------------------------
// 3. Network switching (including error 4902 add chain)
// ---------------------------------------------------------------------------
test("switchToBscTestnet calls wallet_switchEthereumChain with 0x61 and rechecks", async () => {
  const calls = [];
  let switched = false;
  const provider = {
    isMetaMask: true,
    request: async (args) => {
      calls.push(args);
      if (args.method === "wallet_switchEthereumChain") {
        switched = true;
        return null;
      }
      if (args.method === "eth_chainId") {
        return switched ? "0x61" : "0x1";
      }
      throw new Error("unexpected");
    },
  };

  const chain = await switchToBscTestnet(provider);
  assert.equal(chain, 97);
  assert.deepEqual(calls[0], {
    method: "wallet_switchEthereumChain",
    params: [{ chainId: "0x61" }],
  });
});

test("switchToBscTestnet handles error 4902 by calling wallet_addEthereumChain", async () => {
  const calls = [];
  let added = false;
  const provider = {
    isMetaMask: true,
    request: async (args) => {
      calls.push(args);
      if (args.method === "wallet_switchEthereumChain") {
        const err = new Error("Unrecognized chain");
        err.code = 4902;
        throw err;
      }
      if (args.method === "wallet_addEthereumChain") {
        added = true;
        return null;
      }
      if (args.method === "eth_chainId") {
        return added ? "0x61" : "0x1";
      }
      throw new Error("unexpected");
    },
  };

  const chain = await switchToBscTestnet(provider);
  assert.equal(chain, 97);
  assert.deepEqual(calls[1], {
    method: "wallet_addEthereumChain",
    params: [BSC_TESTNET_NETWORK_PARAMS],
  });
});

// ---------------------------------------------------------------------------
// 4. Exact SIWE message signing flow
// ---------------------------------------------------------------------------
test("signPersonalMessage passes hex-encoded exact backend SIWE message to personal_sign", async () => {
  const exactMessage =
    "everkeep.local wants you to sign in with your Ethereum account:\n" +
    VALID_WALLET_LOWER +
    "\n\nSign in to Everkeep (BNB Smart Chain Testnet).";
  let captured = null;
  const provider = {
    isMetaMask: true,
    request: async (args) => {
      captured = args;
      return VALID_SIG;
    },
  };

  const sig = await signPersonalMessage(provider, exactMessage, VALID_WALLET_LOWER);
  assert.equal(sig, VALID_SIG);
  assert.equal(captured.method, "personal_sign");
  assert.equal(captured.params.length, 2);
  assert.match(captured.params[0], /^0x[0-9a-f]+$/);
  const decoded = Buffer.from(captured.params[0].slice(2), "hex").toString("utf8");
  assert.equal(decoded, exactMessage);
  assert.equal(captured.params[1], VALID_WALLET_LOWER);
});

// ---------------------------------------------------------------------------
// 5. Backend M2 auth endpoints (nonce, verify, csrf, logout, /api/v1/me)
// ---------------------------------------------------------------------------
test("requestAuthNonce sends POST /api/v1/auth/nonce with credentials: include", async () => {
  let captured = null;
  const mockFetch = async (url, init) => {
    captured = { url, init };
    return mockJsonResponse(200, {
      nonce: VALID_NONCE,
      message: "SIWE challenge",
      chainId: 97,
      expiresAt: 1999999999,
    });
  };

  const res = await requestAuthNonce(VALID_WALLET_LOWER, mockFetch);
  assert.equal(res.nonce, VALID_NONCE);
  assert.equal(captured.url, "/api/v1/auth/nonce");
  assert.equal(captured.init.method, "POST");
  assert.equal(captured.init.credentials, "include");
  assert.deepEqual(JSON.parse(captured.init.body), {
    walletAddress: VALID_WALLET_LOWER,
    chainId: 97,
  });
});

test("verifyAuthSignature sends POST /api/v1/auth/verify with exact payload", async () => {
  let captured = null;
  const mockFetch = async (url, init) => {
    captured = { url, init };
    return mockJsonResponse(200, {
      user: { id: "u1", walletAddress: VALID_WALLET_LOWER, emailVerified: false },
      csrfToken: VALID_CSRF,
    });
  };

  const res = await verifyAuthSignature(
    { walletAddress: VALID_WALLET_LOWER, nonce: VALID_NONCE, signature: VALID_SIG },
    mockFetch,
  );
  assert.equal(res.csrfToken, VALID_CSRF);
  assert.equal(captured.url, "/api/v1/auth/verify");
  assert.deepEqual(JSON.parse(captured.init.body), {
    walletAddress: VALID_WALLET_LOWER,
    nonce: VALID_NONCE,
    signature: VALID_SIG,
    chainId: 97,
  });
});

test("fetchCurrentUser uses exact M2 endpoint GET /api/v1/me for session restoration", async () => {
  let capturedUrl = null;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    assert.equal(init.credentials, "include");
    return mockJsonResponse(200, {
      walletAddress: VALID_WALLET_LOWER,
      emailMasked: null,
      emailVerified: false,
      vaultAddress: null,
    });
  };

  const me = await fetchCurrentUser(mockFetch);
  assert.equal(capturedUrl, "/api/v1/me");
  assert.equal(me.walletAddress, VALID_WALLET_LOWER);
});

test("fetchCurrentUser surfaces expired session (401 UNAUTHENTICATED)", async () => {
  const mockFetch = async () =>
    mockJsonResponse(401, {
      error: { code: "UNAUTHENTICATED", message: "Valid session required.", requestId: "r1" },
    });

  await assert.rejects(
    () => fetchCurrentUser(mockFetch),
    (err) => err instanceof AuthApiError && err.status === 401 && err.code === "UNAUTHENTICATED",
  );
});

test("logoutSession sends X-CSRF-Token header and handles CSRF_INVALID", async () => {
  let capturedHeaders = null;
  const okFetch = async (url, init) => {
    assert.equal(url, "/api/v1/auth/logout");
    assert.equal(init.method, "POST");
    capturedHeaders = init.headers;
    return mockJsonResponse(200, { ok: true });
  };
  const ok = await logoutSession(VALID_CSRF, okFetch);
  assert.equal(ok.ok, true);
  assert.equal(capturedHeaders["X-CSRF-Token"], VALID_CSRF);

  const csrfFailFetch = async () =>
    mockJsonResponse(403, {
      error: { code: "CSRF_INVALID", message: "CSRF token mismatch.", requestId: "r2" },
    });
  await assert.rejects(
    () => logoutSession(VALID_CSRF, csrfFailFetch),
    (err) => err instanceof AuthApiError && err.status === 403 && err.code === "CSRF_INVALID",
  );
});

test("rotateCsrfToken calls GET /api/v1/auth/csrf", async () => {
  const mockFetch = async (url, init) => {
    assert.equal(url, "/api/v1/auth/csrf");
    assert.equal(init.method, "GET");
    return mockJsonResponse(200, { csrfToken: VALID_CSRF });
  };
  const res = await rotateCsrfToken(mockFetch);
  assert.equal(res.csrfToken, VALID_CSRF);
});

test("auth client maps network failure cleanly when API is unavailable", async () => {
  const downFetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  await assert.rejects(
    () => requestAuthNonce(VALID_WALLET_LOWER, downFetch),
    (err) => err instanceof AuthApiError && err.status === 0 && err.code === "NETWORK_ERROR",
  );
});

// ---------------------------------------------------------------------------
// 6. Protected route redirect sanitization (prevents open redirects)
// ---------------------------------------------------------------------------
test("sanitizeRedirectPath permits only internal /app/* destinations", () => {
  assert.equal(sanitizeRedirectPath("/app/beneficiaries"), "/app/beneficiaries");
  assert.equal(sanitizeRedirectPath("/app/setup"), "/app/setup");
  assert.equal(sanitizeRedirectPath("/app/connect"), "/app/dashboard");
  assert.equal(sanitizeRedirectPath("https://evil.example/steal"), "/app/dashboard");
  assert.equal(sanitizeRedirectPath("//evil.example"), "/app/dashboard");
  assert.equal(sanitizeRedirectPath("/docs"), "/app/dashboard");
  assert.equal(sanitizeRedirectPath(null), "/app/dashboard");
});
