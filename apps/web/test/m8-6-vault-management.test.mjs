import assert from "node:assert/strict";
import test from "node:test";
import {
  GRACE_DEFAULT_DAYS,
  INTERVAL_DEFAULT_DAYS,
  MAX_CHECK_IN_SIG_LIFETIME_SECONDS,
  RESERVE_DEFAULT_PERCENT,
  UNDERLYING_USDC_MOCK_ADDRESS,
  WRITE_SELECTORS,
  encodeCheckIn,
  encodeCreateVaultTx,
  encodePauseFlag,
  encodeSetReserveBps,
  encodeSetSchedule,
  isExpectedFactoryAndToken,
  isValidTokenAmountInput,
  validateGraceDays,
  validateIntervalDays,
  validateReservePercent,
} from "../src/lib/contracts/abiEncoding.ts";
import {
  CURRENT_VAULT_FACTORY_ADDRESS,
  CUSDC_MOCK_ADDRESS,
  LEGACY_VAULT_FACTORY_ADDRESS,
} from "../src/lib/contracts/constants.ts";
import { submitMetaMaskTransaction } from "../src/lib/contracts/txLifecycle.ts";
import {
  createBeneficiary,
  removeBeneficiary,
  submitRelayedCheckIn,
  updateBeneficiaryEmail,
} from "../src/lib/api/vaultManagementApi.ts";

const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const BENE = "0x2222222222222222222222222222222222222222";
const CSRF = "ab".repeat(32);
const TX_HASH = "0x" + "cd".repeat(32);

function mockFetchWithCsrf(handler) {
  return async (url, init) => {
    if (url === "/api/v1/auth/csrf") {
      return new Response(JSON.stringify({ csrfToken: CSRF }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return handler(url, init);
  };
}

// ---------------------------------------------------------------------------
// 1. Vault creation validation & ABI encoding
// ---------------------------------------------------------------------------
test("vault creation defaults match accepted specification and encode exact createDefaultVault() calldata", () => {
  assert.equal(RESERVE_DEFAULT_PERCENT, 70);
  assert.equal(INTERVAL_DEFAULT_DAYS, 14);
  assert.equal(GRACE_DEFAULT_DAYS, 7);
  assert.equal(MAX_CHECK_IN_SIG_LIFETIME_SECONDS, 900);

  const tx = encodeCreateVaultTx({ reservePercent: 70, intervalDays: 14, graceDays: 7 });
  assert.equal(tx.to, CURRENT_VAULT_FACTORY_ADDRESS);
  assert.equal(tx.reserveBps, 7000);
  assert.equal(tx.functionName, "createDefaultVault()");
  assert.equal(tx.selector, WRITE_SELECTORS.createDefaultVault);
  assert.equal(tx.selector, "0x193a3022");
  assert.equal(tx.data, "0x193a3022");
  assert.equal(tx.value, "0x0");
});

test("vault creation custom settings retain createVault(uint16,uint256,uint256) calldata and ABI arguments", () => {
  const tx = encodeCreateVaultTx({ reservePercent: 60, intervalDays: 30, graceDays: 10 });
  assert.equal(tx.to, CURRENT_VAULT_FACTORY_ADDRESS);
  assert.equal(tx.reserveBps, 6000);
  assert.equal(tx.functionName, "createVault(uint16,uint256,uint256)");
  assert.equal(tx.selector, WRITE_SELECTORS.createVault);
  assert.equal(tx.selector, "0x0286445c");
  assert.equal(tx.value, "0x0");
  // selector (10 chars) + 3 * 64-char uint words = 202 chars
  assert.equal(tx.data.length, 202);
  assert.equal(tx.data.slice(0, 10), "0x0286445c");
  assert.equal(tx.data.slice(10, 74), (6000).toString(16).padStart(64, "0"));
  assert.equal(tx.data.slice(74, 138), (30).toString(16).padStart(64, "0"));
  assert.equal(tx.data.slice(138, 202), (10).toString(16).padStart(64, "0"));
});

test("rejects invalid reserve, check-in interval, and grace period values", () => {
  assert.ok(validateReservePercent(9));
  assert.ok(validateReservePercent(91));
  assert.equal(validateReservePercent(10), null);
  assert.equal(validateReservePercent(90), null);

  assert.ok(validateIntervalDays(6));
  assert.ok(validateIntervalDays(91));
  assert.equal(validateIntervalDays(7), null);
  assert.equal(validateIntervalDays(90), null);

  assert.ok(validateGraceDays(2));
  assert.ok(validateGraceDays(31));
  assert.equal(validateGraceDays(3), null);
  assert.equal(validateGraceDays(30), null);

  assert.throws(() => encodeCreateVaultTx({ reservePercent: 5, intervalDays: 14, graceDays: 7 }));
  assert.throws(() => encodeSetReserveBps(95));
  assert.throws(() => encodeSetSchedule(5, 7));
});

test("isExpectedFactoryAndToken accepts only M7 Factory and cUSDCMock", () => {
  assert.equal(isExpectedFactoryAndToken(CURRENT_VAULT_FACTORY_ADDRESS, CUSDC_MOCK_ADDRESS), true);
  assert.equal(isExpectedFactoryAndToken(LEGACY_VAULT_FACTORY_ADDRESS, CUSDC_MOCK_ADDRESS), false);
  assert.equal(isExpectedFactoryAndToken(CURRENT_VAULT_FACTORY_ADDRESS, UNDERLYING_USDC_MOCK_ADDRESS), false);
});

// ---------------------------------------------------------------------------
// 2. Settings, pause flags & check-in calldata encoding
// ---------------------------------------------------------------------------
test("encodes setReserveBps, setSchedule, pause flags, and checkIn accurately", () => {
  assert.ok(encodeSetReserveBps(60).startsWith(WRITE_SELECTORS.setReserveBps));
  assert.ok(encodeSetSchedule(30, 10).startsWith(WRITE_SELECTORS.setSchedule));
  assert.ok(encodePauseFlag("deposits", true).endsWith("1"));
  assert.ok(encodePauseFlag("withdrawals", false).endsWith("0"));
  assert.ok(encodePauseFlag("succession", true).startsWith(WRITE_SELECTORS.setSuccessionPaused));
  assert.equal(encodeCheckIn(), WRITE_SELECTORS.checkIn);
});

// ---------------------------------------------------------------------------
// 3. Token amount validation
// ---------------------------------------------------------------------------
test("isValidTokenAmountInput validates positive up to 6 decimals", () => {
  assert.equal(isValidTokenAmountInput("100.123456").valid, true);
  assert.equal(isValidTokenAmountInput("0").valid, false);
  assert.equal(isValidTokenAmountInput("-5").valid, false);
  assert.equal(isValidTokenAmountInput("1.1234567").valid, false);
  assert.equal(isValidTokenAmountInput("abc").valid, false);
});

// ---------------------------------------------------------------------------
// 4. MetaMask transaction submission guards Chain 97 & rejection
// ---------------------------------------------------------------------------
test("submitMetaMaskTransaction blocks wrong chain and propagates rejection", async () => {
  const wrongChainProvider = {
    isMetaMask: true,
    request: async ({ method }) => (method === "eth_chainId" ? "0x1" : TX_HASH),
  };
  await assert.rejects(
    () =>
      submitMetaMaskTransaction(wrongChainProvider, {
        from: OWNER,
        to: CURRENT_VAULT_FACTORY_ADDRESS,
        data: encodeCheckIn(),
      }),
    /Chain ID 97/,
  );

  const rejectProvider = {
    isMetaMask: true,
    request: async ({ method }) => {
      if (method === "eth_chainId") return "0x61";
      if (method === "eth_accounts") return [OWNER];
      const err = new Error("User rejected");
      err.code = 4001;
      throw err;
    },
  };
  await assert.rejects(
    () =>
      submitMetaMaskTransaction(rejectProvider, {
        from: OWNER,
        to: CURRENT_VAULT_FACTORY_ADDRESS,
        data: encodeCheckIn(),
      }),
    (err) => err.code === "USER_REJECTED",
  );
});

// ---------------------------------------------------------------------------
// 5. Beneficiary & Check-in API integration with CSRF rotation
// ---------------------------------------------------------------------------
test("createBeneficiary, updateBeneficiaryEmail, and removeBeneficiary send exact M3 payloads with CSRF", async () => {
  const seen = [];
  const mockFetch = mockFetchWithCsrf(async (url, init) => {
    seen.push({ url, method: init.method, csrf: init.headers["X-CSRF-Token"], body: init.body });
    return new Response(JSON.stringify({ ok: true, id: "b1" }), {
      status: init.method === "POST" ? 201 : 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  await createBeneficiary({ walletAddress: BENE, email: "Family@Example.com", position: 0 }, mockFetch);
  await updateBeneficiaryEmail("b1", "Updated@Example.com", mockFetch);
  await removeBeneficiary("b1", mockFetch);

  assert.equal(seen[0].url, "/api/v1/vaults/mine/beneficiaries");
  assert.equal(seen[0].csrf, CSRF);
  assert.deepEqual(JSON.parse(seen[0].body), {
    walletAddress: BENE,
    email: "family@example.com",
    position: 0,
  });

  assert.equal(seen[1].url, "/api/v1/vaults/mine/beneficiaries/b1");
  assert.equal(seen[1].method, "PUT");
  assert.deepEqual(JSON.parse(seen[1].body), { email: "updated@example.com" });

  assert.equal(seen[2].method, "DELETE");
});

test("submitRelayedCheckIn posts exact M5 payload with X-CSRF-Token", async () => {
  let captured = null;
  const mockFetch = mockFetchWithCsrf(async (url, init) => {
    captured = { url, method: init.method, csrf: init.headers["X-CSRF-Token"], body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ checkInId: "ci1", status: "pending" }), {
      status: 202,
      headers: { "Content-Type": "application/json" },
    });
  });

  const res = await submitRelayedCheckIn(
    { expiry: 1999999999, nonce: "0", signature: "0x" + "aa".repeat(65) },
    mockFetch,
  );
  assert.equal(res.status, "pending");
  assert.equal(captured.url, "/api/v1/vaults/mine/check-in/relay");
  assert.equal(captured.csrf, CSRF);
  assert.equal(captured.body.nonce, "0");
});
