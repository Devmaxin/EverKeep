import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Interface } from "ethers";
import {
  MAX_EUINT64,
  WRITE_SELECTORS,
  encodeConfidentialTransferAndCall,
  parseDepositAcceptedReceipt,
  parseTokenAmountToRaw,
} from "../src/lib/contracts/abiEncoding.ts";
import {
  CONTRACT_SELECTORS,
  CUSDC_MOCK_ADDRESS,
  FUNDING_EVENT_TOPICS,
  ZERO_ADDRESS,
} from "../src/lib/contracts/constants.ts";
import {
  ZERO_HANDLE,
  createBalanceDecryptor,
  decryptOwnerCusdcBalance,
  decryptVaultBalancesForOwner,
  encryptDepositAmount,
  readOwnerCusdcBalanceHandle,
  readVaultBalanceHandles,
} from "../src/lib/fhe/confidentialBalance.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const OTHER = "0x1111111111111111111111111111111111111111";
const VAULT = "0xb29d2b4b77795516a849da94a5fcdb1396ad18d4";
const H_PROTECTED = "0x" + "11".repeat(32);
const H_AVAILABLE = "0x" + "22".repeat(32);
const H_DEPOSIT = "0x" + "aa".repeat(32);
const PROOF = "0x" + "cc".repeat(64);

function makeProvider({ chainId = "0x61", accounts = [OWNER], onCall } = {}) {
  return {
    async request(args) {
      if (args.method === "eth_chainId") return chainId;
      if (args.method === "eth_accounts") return accounts;
      if (args.method === "eth_call" && onCall) return onCall(args.params[0]);
      throw new Error(`Unexpected RPC method: ${args.method}`);
    },
  };
}

// ---------------------------------------------------------------------------
// 1. SDK availability detection
// ---------------------------------------------------------------------------
test("createBalanceDecryptor reflects wallet provider availability", () => {
  const unavailable = createBalanceDecryptor({ getProvider: () => null });
  assert.equal(unavailable.isAvailable(), false);

  const available = createBalanceDecryptor({ getProvider: () => makeProvider() });
  assert.equal(available.isAvailable(), true);
});

// ---------------------------------------------------------------------------
// 2. Deposit amount parsing & validation
// ---------------------------------------------------------------------------
test("parseTokenAmountToRaw parses valid 6-decimal amounts without float drift", () => {
  assert.equal(parseTokenAmountToRaw("10"), 10_000_000n);
  assert.equal(parseTokenAmountToRaw("1.234567"), 1_234_567n);
  assert.equal(parseTokenAmountToRaw("0.000001"), 1n);
  assert.equal(parseTokenAmountToRaw(" 25.5 "), 25_500_000n);
});

test("parseTokenAmountToRaw rejects invalid, zero, negative, >6 decimals, and >uint64", () => {
  for (const bad of ["", "0", "0.00", "-5", "1.1234567", "abc", "1e6"]) {
    assert.throws(() => parseTokenAmountToRaw(bad));
  }
  assert.throws(() => parseTokenAmountToRaw("18446744073710")); // > MAX_EUINT64
});

// ---------------------------------------------------------------------------
// 3. Calldata encoding & callback data validation
// ---------------------------------------------------------------------------
test("encodeConfidentialTransferAndCall encodes exact selector 0xde642119 and validates inputs", () => {
  const dataEmpty = encodeConfidentialTransferAndCall(VAULT, H_DEPOSIT, PROOF, "0x");
  assert.equal(dataEmpty.slice(0, 10), WRITE_SELECTORS.confidentialTransferAndCall);
  assert.equal(WRITE_SELECTORS.confidentialTransferAndCall, "0xde642119");

  const dataV1 = encodeConfidentialTransferAndCall(VAULT, H_DEPOSIT, PROOF, "0x01");
  assert.equal(dataV1.slice(0, 10), "0xde642119");

  assert.throws(() => encodeConfidentialTransferAndCall(ZERO_ADDRESS, H_DEPOSIT, PROOF, "0x"));
  assert.throws(() => encodeConfidentialTransferAndCall(VAULT, "0x1234", PROOF, "0x"));
  assert.throws(() => encodeConfidentialTransferAndCall(VAULT, H_DEPOSIT, "0x", "0x"));
  assert.throws(() => encodeConfidentialTransferAndCall(VAULT, H_DEPOSIT, PROOF, "0x02"));
});

// ---------------------------------------------------------------------------
// 4. Receipt validation (DepositAccepted)
// ---------------------------------------------------------------------------
test("parseDepositAcceptedReceipt accepts only matching confirmed DepositAccepted event", () => {
  const iface = new Interface(["event DepositAccepted(address indexed from)"]);
  const log = iface.encodeEventLog(iface.getEvent("DepositAccepted"), [OWNER]);
  assert.equal(log.topics[0], FUNDING_EVENT_TOPICS.depositAccepted);

  const validReceipt = {
    status: "0x1",
    to: CUSDC_MOCK_ADDRESS,
    from: OWNER,
    logs: [{ address: VAULT, topics: log.topics, data: log.data }],
  };
  assert.deepEqual(parseDepositAcceptedReceipt(validReceipt, CUSDC_MOCK_ADDRESS, VAULT, OWNER), {
    from: OWNER,
  });

  // Wrong status
  assert.equal(parseDepositAcceptedReceipt({ ...validReceipt, status: "0x0" }, CUSDC_MOCK_ADDRESS, VAULT, OWNER), null);
  // Wrong token destination
  assert.equal(parseDepositAcceptedReceipt({ ...validReceipt, to: VAULT }, CUSDC_MOCK_ADDRESS, VAULT, OWNER), null);
  // Wrong sender
  assert.equal(parseDepositAcceptedReceipt({ ...validReceipt, from: OTHER }, CUSDC_MOCK_ADDRESS, VAULT, OWNER), null);
  // Log emitted by wrong contract
  assert.equal(
    parseDepositAcceptedReceipt(
      { ...validReceipt, logs: [{ address: OTHER, topics: log.topics, data: log.data }] },
      CUSDC_MOCK_ADDRESS,
      VAULT,
      OWNER,
    ),
    null,
  );
});

// ---------------------------------------------------------------------------
// 5. Wrong chain & wrong wallet guards + encryption
// ---------------------------------------------------------------------------
test("encryptDepositAmount binds euint64 to (cUSDCMock, owner) and validates chain/account", async () => {
  let captured = null;
  const sdkOverride = {
    async encrypt(input) {
      captured = input;
      return { encryptedValues: [H_DEPOSIT], inputProof: PROOF };
    },
  };

  const enc = await encryptDepositAmount({
    ethereum: makeProvider(),
    ownerAddress: OWNER,
    amountRaw: 5_000_000n,
    sdkOverride,
  });
  assert.deepEqual(enc, { handle: H_DEPOSIT, inputProof: PROOF });
  assert.equal(captured.contractAddress, CUSDC_MOCK_ADDRESS.toLowerCase());
  assert.equal(captured.userAddress, OWNER);
  assert.deepEqual(captured.values, [{ value: 5_000_000n, type: "euint64" }]);

  // Wrong chain
  await assert.rejects(
    () => encryptDepositAmount({ ethereum: makeProvider({ chainId: "0x1" }), ownerAddress: OWNER, amountRaw: 1n, sdkOverride }),
    /CHAIN_MISMATCH/,
  );

  // Wrong wallet
  await assert.rejects(
    () => encryptDepositAmount({ ethereum: makeProvider({ accounts: [OTHER] }), ownerAddress: OWNER, amountRaw: 1n, sdkOverride }),
    /UNAUTHORIZED/,
  );

  // Out-of-range uint64
  await assert.rejects(
    () => encryptDepositAmount({ ethereum: makeProvider(), ownerAddress: OWNER, amountRaw: MAX_EUINT64 + 1n, sdkOverride }),
    /uint64/,
  );
});

// ---------------------------------------------------------------------------
// 6. Client-side balance handles & decryption
// ---------------------------------------------------------------------------
test("readOwnerCusdcBalanceHandle and readVaultBalanceHandles query exact selectors", async () => {
  const provider = makeProvider({
    onCall: (tx) => {
      if (tx.data.startsWith(CONTRACT_SELECTORS.confidentialBalanceOf)) return H_DEPOSIT;
      if (tx.data === CONTRACT_SELECTORS.protectedHandle) return H_PROTECTED;
      if (tx.data === CONTRACT_SELECTORS.availableHandle) return H_AVAILABLE;
      throw new Error(`Unexpected calldata: ${tx.data}`);
    },
  });

  const ownerHandle = await readOwnerCusdcBalanceHandle(provider, OWNER);
  assert.deepEqual(ownerHandle, { handle: H_DEPOSIT, isZero: false });

  const vaultHandles = await readVaultBalanceHandles(provider, VAULT);
  assert.deepEqual(vaultHandles, { protectedHandle: H_PROTECTED, availableHandle: H_AVAILABLE });
});

test("decryptVaultBalancesForOwner decrypts protected/available handles client-side and enforces chain/owner", async () => {
  const provider = makeProvider({
    onCall: (tx) => {
      if (tx.data === CONTRACT_SELECTORS.protectedHandle) return H_PROTECTED;
      if (tx.data === CONTRACT_SELECTORS.availableHandle) return H_AVAILABLE;
      throw new Error(`Unexpected calldata: ${tx.data}`);
    },
  });

  let capturedInputs = null;
  const sdkOverride = {
    decryption: {
      async decryptValues(inputs) {
        capturedInputs = inputs;
        return {
          [H_PROTECTED]: 70_000_000n,
          [H_AVAILABLE]: 30_000_000n,
        };
      },
    },
  };

  const res = await decryptVaultBalancesForOwner({
    ethereum: provider,
    vaultAddress: VAULT,
    ownerAddress: OWNER,
    sdkOverride,
  });
  assert.deepEqual(res, { protectedRaw: 70_000_000n, availableRaw: 30_000_000n, decimals: 6 });
  assert.deepEqual(capturedInputs, [
    { encryptedValue: H_PROTECTED, contractAddress: VAULT },
    { encryptedValue: H_AVAILABLE, contractAddress: VAULT },
  ]);

  // Zero handles short-circuit cleanly without invoking relayer
  const zeroProvider = makeProvider({ onCall: () => ZERO_HANDLE });
  const zeroRes = await decryptVaultBalancesForOwner({
    ethereum: zeroProvider,
    vaultAddress: VAULT,
    ownerAddress: OWNER,
    sdkOverride: {
      decryption: {
        async decryptValues() {
          throw new Error("Should not call relayer for zero handles");
        },
      },
    },
  });
  assert.deepEqual(zeroRes, { protectedRaw: 0n, availableRaw: 0n, decimals: 6 });

  // Wrong chain rejected
  await assert.rejects(
    () => decryptVaultBalancesForOwner({ ethereum: makeProvider({ chainId: "0x38" }), vaultAddress: VAULT, ownerAddress: OWNER, sdkOverride }),
    /CHAIN_MISMATCH/,
  );

  // Wrong owner rejected
  await assert.rejects(
    () => decryptVaultBalancesForOwner({ ethereum: makeProvider({ accounts: [OTHER] }), vaultAddress: VAULT, ownerAddress: OWNER, sdkOverride }),
    /UNAUTHORIZED/,
  );
});

test("decryptOwnerCusdcBalance decrypts owner cUSDCMock handle and enforces auth, chain, zero, and error handling", async () => {
  const provider = makeProvider({
    onCall: (tx) => {
      if (tx.to.toLowerCase() === CUSDC_MOCK_ADDRESS.toLowerCase() && tx.data.startsWith(CONTRACT_SELECTORS.confidentialBalanceOf)) {
        return H_DEPOSIT;
      }
      throw new Error(`Unexpected call: ${tx.to} ${tx.data}`);
    },
  });

  let capturedInputs = null;
  const sdkOverride = {
    decryption: {
      async decryptValues(inputs) {
        capturedInputs = inputs;
        return { [H_DEPOSIT]: 250_000_000n };
      },
    },
  };

  const res = await decryptOwnerCusdcBalance({
    ethereum: provider,
    ownerAddress: OWNER,
    sdkOverride,
  });
  assert.deepEqual(res, { balanceRaw: 250_000_000n, decimals: 6, handle: H_DEPOSIT });
  assert.deepEqual(capturedInputs, [
    { encryptedValue: H_DEPOSIT, contractAddress: CUSDC_MOCK_ADDRESS.toLowerCase() },
  ]);

  // Zero handle short-circuits cleanly without invoking relayer
  const zeroProvider = makeProvider({ onCall: () => ZERO_HANDLE });
  const zeroRes = await decryptOwnerCusdcBalance({
    ethereum: zeroProvider,
    ownerAddress: OWNER,
    sdkOverride: {
      decryption: {
        async decryptValues() {
          throw new Error("Should not call relayer for zero handle");
        },
      },
    },
  });
  assert.deepEqual(zeroRes, { balanceRaw: 0n, decimals: 6, handle: ZERO_HANDLE });

  // Wrong chain rejected
  await assert.rejects(
    () => decryptOwnerCusdcBalance({ ethereum: makeProvider({ chainId: "0x1", onCall: () => H_DEPOSIT }), ownerAddress: OWNER, sdkOverride }),
    /CHAIN_MISMATCH/,
  );

  // Wrong account rejected
  await assert.rejects(
    () => decryptOwnerCusdcBalance({ ethereum: makeProvider({ accounts: [OTHER], onCall: () => H_DEPOSIT }), ownerAddress: OWNER, sdkOverride }),
    /UNAUTHORIZED/,
  );

  // Relayer failure propagated
  await assert.rejects(
    () =>
      decryptOwnerCusdcBalance({
        ethereum: provider,
        ownerAddress: OWNER,
        sdkOverride: {
          decryption: {
            async decryptValues() {
              throw new Error("RELAYER_ERROR");
            },
          },
        },
      }),
    /RELAYER_ERROR/,
  );

  // Malformed non-integer cleartext rejected
  await assert.rejects(
    () =>
      decryptOwnerCusdcBalance({
        ethereum: provider,
        ownerAddress: OWNER,
        sdkOverride: {
          decryption: {
            async decryptValues() {
              return { [H_DEPOSIT]: "not-a-number" };
            },
          },
        },
      }),
    /valid balance integer/,
  );
});

// ---------------------------------------------------------------------------
// 7. Backend privacy guard (no plaintext balances/amounts leaked)
// ---------------------------------------------------------------------------
test("DepositPage and confidentialBalance never send plaintext amounts to backend or browser storage", () => {
  const depositSrc = fs.readFileSync(path.join(__dirname, "../src/pages/app/DepositPage.tsx"), "utf8");
  const balanceSrc = fs.readFileSync(path.join(__dirname, "../src/lib/fhe/confidentialBalance.ts"), "utf8");

  for (const src of [depositSrc, balanceSrc]) {
    assert.ok(!src.includes("/api/v1/"), "Must not call backend API with deposit or balance data");
    assert.ok(!src.includes("localStorage"), "Must not store amounts or handles in localStorage");
    assert.ok(!src.includes("sessionStorage"), "Must not store amounts or handles in sessionStorage");
    assert.ok(!src.includes("console.log"), "Must not log amounts or handles");
  }
});
