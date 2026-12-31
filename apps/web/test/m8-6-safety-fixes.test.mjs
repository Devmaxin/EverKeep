import assert from "node:assert/strict";
import test from "node:test";
import {
  CURRENT_VAULT_FACTORY_ADDRESS,
  CUSDC_MOCK_ADDRESS,
  ZERO_ADDRESS,
} from "../src/lib/contracts/constants.ts";
import {
  VAULT_CREATED_TOPIC0,
  createSubmissionGuard,
  decodeVaultCreatedFromReceipt,
  isReceiptSuccessful,
  submitMetaMaskTransaction,
  verifyFactoryPreflight,
  waitForTransactionReceipt,
} from "../src/lib/contracts/txLifecycle.ts";
import { encodeCheckIn } from "../src/lib/contracts/abiEncoding.ts";

const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const OTHER = "0x2222222222222222222222222222222222222222";
const VAULT = "0x3333333333333333333333333333333333333333";
const TX_HASH = "0x" + "aa".repeat(32);

function padAddr(addr) {
  return "0x" + addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

// ---------------------------------------------------------------------------
// 1. Receipt polling: pending, timeout, success, failed
// ---------------------------------------------------------------------------
test("waitForTransactionReceipt polls until receipt arrives", async () => {
  let count = 0;
  const provider = {
    isMetaMask: true,
    request: async () => {
      count += 1;
      return count < 3 ? null : { status: "0x1", to: CURRENT_VAULT_FACTORY_ADDRESS, logs: [] };
    },
  };
  const res = await waitForTransactionReceipt(provider, TX_HASH, {
    maxAttempts: 5,
    intervalMs: 1,
    sleepFn: async () => {},
  });
  assert.equal(res.status, "found");
  assert.equal(count, 3);
  assert.equal(isReceiptSuccessful(res.receipt), true);
});

test("waitForTransactionReceipt times out after maxAttempts", async () => {
  const provider = { isMetaMask: true, request: async () => null };
  const res = await waitForTransactionReceipt(provider, TX_HASH, {
    maxAttempts: 3,
    intervalMs: 1,
    sleepFn: async () => {},
  });
  assert.equal(res.status, "timeout");
});

test("isReceiptSuccessful returns false for reverted status 0x0", () => {
  assert.equal(isReceiptSuccessful({ status: "0x0" }), false);
  assert.equal(isReceiptSuccessful({ status: 0 }), false);
});

// ---------------------------------------------------------------------------
// 2. VaultCreated event decoding & validation
// ---------------------------------------------------------------------------
test("decodeVaultCreatedFromReceipt extracts verified vault address", () => {
  const receipt = {
    status: "0x1",
    to: CURRENT_VAULT_FACTORY_ADDRESS,
    logs: [
      {
        address: CURRENT_VAULT_FACTORY_ADDRESS,
        topics: [VAULT_CREATED_TOPIC0, padAddr(OWNER), padAddr(VAULT), "0x" + "0".repeat(64)],
      },
    ],
  };
  const decoded = decodeVaultCreatedFromReceipt(receipt, CURRENT_VAULT_FACTORY_ADDRESS, OWNER);
  assert.deepEqual(decoded, { ownerAddress: OWNER, vaultAddress: VAULT });
});

test("decodeVaultCreatedFromReceipt rejects wrong destination, missing event, or zero vault address", () => {
  const wrongDest = {
    status: "0x1",
    to: OTHER,
    logs: [
      {
        address: CURRENT_VAULT_FACTORY_ADDRESS,
        topics: [VAULT_CREATED_TOPIC0, padAddr(OWNER), padAddr(VAULT), "0x" + "0".repeat(64)],
      },
    ],
  };
  assert.equal(decodeVaultCreatedFromReceipt(wrongDest, CURRENT_VAULT_FACTORY_ADDRESS, OWNER), null);

  const missingEvent = { status: "0x1", to: CURRENT_VAULT_FACTORY_ADDRESS, logs: [] };
  assert.equal(decodeVaultCreatedFromReceipt(missingEvent, CURRENT_VAULT_FACTORY_ADDRESS, OWNER), null);

  const zeroVault = {
    status: "0x1",
    to: CURRENT_VAULT_FACTORY_ADDRESS,
    logs: [
      {
        address: CURRENT_VAULT_FACTORY_ADDRESS,
        topics: [VAULT_CREATED_TOPIC0, padAddr(OWNER), padAddr(ZERO_ADDRESS), "0x" + "0".repeat(64)],
      },
    ],
  };
  assert.equal(decodeVaultCreatedFromReceipt(zeroVault, CURRENT_VAULT_FACTORY_ADDRESS, OWNER), null);
});

// ---------------------------------------------------------------------------
// 3. Active wallet & chain revalidation before eth_sendTransaction
// ---------------------------------------------------------------------------
test("submitMetaMaskTransaction rejects account change and unauthorized wallet", async () => {
  const changedProvider = {
    isMetaMask: true,
    request: async ({ method }) => {
      if (method === "eth_chainId") return "0x61";
      if (method === "eth_accounts") return [OTHER];
      return TX_HASH;
    },
  };
  await assert.rejects(
    () => submitMetaMaskTransaction(changedProvider, { from: OWNER, to: VAULT, data: encodeCheckIn() }),
    /account changed/i,
  );

  const unauthProvider = {
    isMetaMask: true,
    request: async ({ method }) => {
      if (method === "eth_chainId") return "0x61";
      if (method === "eth_accounts") return [];
      return TX_HASH;
    },
  };
  await assert.rejects(
    () => submitMetaMaskTransaction(unauthProvider, { from: OWNER, to: VAULT, data: encodeCheckIn() }),
    /No authorized/i,
  );
});

// ---------------------------------------------------------------------------
// 4. Factory pre-flight verification
// ---------------------------------------------------------------------------
test("verifyFactoryPreflight validates Chain 97, bytecode, token(), and empty vaultOf()", async () => {
  const okProvider = {
    isMetaMask: true,
    request: async ({ method, params }) => {
      if (method === "eth_chainId") return "0x61";
      if (method === "eth_getCode") return "0x60806040";
      if (method === "eth_call" && params[0].data === "0xfc0c546a") return padAddr(CUSDC_MOCK_ADDRESS);
      return padAddr(ZERO_ADDRESS);
    },
  };
  assert.equal((await verifyFactoryPreflight(okProvider, OWNER)).ok, true);

  const noCodeProvider = {
    isMetaMask: true,
    request: async ({ method }) => (method === "eth_chainId" ? "0x61" : "0x"),
  };
  assert.equal((await verifyFactoryPreflight(noCodeProvider, OWNER)).ok, false);

  const badTokenProvider = {
    isMetaMask: true,
    request: async ({ method, params }) => {
      if (method === "eth_chainId") return "0x61";
      if (method === "eth_getCode") return "0x6080";
      if (method === "eth_call" && params[0].data === "0xfc0c546a") return padAddr(OTHER);
      return padAddr(ZERO_ADDRESS);
    },
  };
  assert.equal((await verifyFactoryPreflight(badTokenProvider, OWNER)).ok, false);
});

// ---------------------------------------------------------------------------
// 5. Synchronous duplicate submission guard
// ---------------------------------------------------------------------------
test("createSubmissionGuard blocks concurrent submissions until released", () => {
  const guard = createSubmissionGuard();
  assert.equal(guard.tryAcquire(), true);
  assert.equal(guard.tryAcquire(), false);
  guard.release();
  assert.equal(guard.tryAcquire(), true);
});
