import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Interface } from "ethers";
import {
  MAX_EUINT64,
  WRITE_SELECTORS,
  encodeWithdrawAvailableCalldata,
  parseAvailableWithdrawnReceipt,
  validateWithdrawalAgainstAvailable,
} from "../src/lib/contracts/abiEncoding.ts";
import {
  CUSDC_MOCK_ADDRESS,
  FUNDING_EVENT_TOPICS,
  ZERO_ADDRESS,
} from "../src/lib/contracts/constants.ts";
import { encryptWithdrawalAmount } from "../src/lib/fhe/confidentialBalance.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const OTHER = "0x1111111111111111111111111111111111111111";
const VAULT = "0xb29d2b4b77795516a849da94a5fcdb1396ad18d4";
const H_WITHDRAW = "0x" + "55".repeat(32);
const PROOF = "0x" + "dd".repeat(64);

function makeProvider({ chainId = "0x61", accounts = [OWNER] } = {}) {
  return {
    async request(args) {
      if (args.method === "eth_chainId") return chainId;
      if (args.method === "eth_accounts") return accounts;
      throw new Error(`Unexpected RPC method: ${args.method}`);
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Reserve / available balance guard
// ---------------------------------------------------------------------------
test("validateWithdrawalAgainstAvailable blocks exceeding available balance and invalid amounts", () => {
  const availableRaw = 30_000_000n; // 30 cUSDC available (70 cUSDC protected)

  assert.equal(validateWithdrawalAgainstAvailable(10_000_000n, availableRaw).ok, true);
  assert.equal(validateWithdrawalAgainstAvailable(30_000_000n, availableRaw).ok, true);
  assert.equal(validateWithdrawalAgainstAvailable(10_000_000n, null).ok, true); // not yet decrypted — on-chain clamps

  const over = validateWithdrawalAgainstAvailable(30_000_001n, availableRaw);
  assert.equal(over.ok, false);
  assert.match(over.error, /Protected reserve/i);

  assert.equal(validateWithdrawalAgainstAvailable(0n, availableRaw).ok, false);
  assert.equal(validateWithdrawalAgainstAvailable(MAX_EUINT64 + 1n, availableRaw).ok, false);
});

// ---------------------------------------------------------------------------
// 2. Calldata encoding
// ---------------------------------------------------------------------------
test("encodeWithdrawAvailableCalldata encodes exact selector 0x613cecb4 and validates inputs", () => {
  const data = encodeWithdrawAvailableCalldata(H_WITHDRAW, PROOF);
  assert.equal(data.slice(0, 10), WRITE_SELECTORS.withdrawAvailable);
  assert.equal(WRITE_SELECTORS.withdrawAvailable, "0x613cecb4");

  assert.throws(() => encodeWithdrawAvailableCalldata("0x1234", PROOF));
  assert.throws(() => encodeWithdrawAvailableCalldata(H_WITHDRAW, "0x"));
});

// ---------------------------------------------------------------------------
// 3. Receipt validation (AvailableWithdrawn)
// ---------------------------------------------------------------------------
test("parseAvailableWithdrawnReceipt accepts only matching confirmed AvailableWithdrawn event", () => {
  const iface = new Interface(["event AvailableWithdrawn(uint256 timestamp)"]);
  const log = iface.encodeEventLog(iface.getEvent("AvailableWithdrawn"), [1798462000n]);
  assert.equal(log.topics[0], FUNDING_EVENT_TOPICS.availableWithdrawn);

  const validReceipt = {
    status: "0x1",
    to: VAULT,
    from: OWNER,
    logs: [{ address: VAULT, topics: log.topics, data: log.data }],
  };
  assert.deepEqual(parseAvailableWithdrawnReceipt(validReceipt, VAULT, OWNER), {
    timestamp: 1798462000n,
  });

  // Reverted status
  assert.equal(parseAvailableWithdrawnReceipt({ ...validReceipt, status: "0x0" }, VAULT, OWNER), null);
  // Wrong destination vault
  assert.equal(parseAvailableWithdrawnReceipt({ ...validReceipt, to: CUSDC_MOCK_ADDRESS }, VAULT, OWNER), null);
  // Wrong owner sender
  assert.equal(parseAvailableWithdrawnReceipt({ ...validReceipt, from: OTHER }, VAULT, OWNER), null);
  // Log emitted by wrong contract
  assert.equal(
    parseAvailableWithdrawnReceipt(
      { ...validReceipt, logs: [{ address: OTHER, topics: log.topics, data: log.data }] },
      VAULT,
      OWNER,
    ),
    null,
  );
  // Missing event
  assert.equal(parseAvailableWithdrawnReceipt({ ...validReceipt, logs: [] }, VAULT, OWNER), null);
});

// ---------------------------------------------------------------------------
// 4. Encryption binding, chain & owner enforcement
// ---------------------------------------------------------------------------
test("encryptWithdrawalAmount binds euint64 to (FamilyVault, owner) and enforces chain/owner", async () => {
  let captured = null;
  const sdkOverride = {
    async encrypt(input) {
      captured = input;
      return { encryptedValues: [H_WITHDRAW], inputProof: PROOF };
    },
  };

  const enc = await encryptWithdrawalAmount({
    ethereum: makeProvider(),
    vaultAddress: VAULT,
    ownerAddress: OWNER,
    amountRaw: 5_000_000n,
    sdkOverride,
  });
  assert.deepEqual(enc, { handle: H_WITHDRAW, inputProof: PROOF });
  assert.equal(captured.contractAddress, VAULT);
  assert.notEqual(captured.contractAddress, CUSDC_MOCK_ADDRESS.toLowerCase());
  assert.equal(captured.userAddress, OWNER);
  assert.deepEqual(captured.values, [{ value: 5_000_000n, type: "euint64" }]);

  // Wrong chain
  await assert.rejects(
    () =>
      encryptWithdrawalAmount({
        ethereum: makeProvider({ chainId: "0x1" }),
        vaultAddress: VAULT,
        ownerAddress: OWNER,
        amountRaw: 1n,
        sdkOverride,
      }),
    /CHAIN_MISMATCH/,
  );

  // Wrong owner
  await assert.rejects(
    () =>
      encryptWithdrawalAmount({
        ethereum: makeProvider({ accounts: [OTHER] }),
        vaultAddress: VAULT,
        ownerAddress: OWNER,
        amountRaw: 1n,
        sdkOverride,
      }),
    /UNAUTHORIZED/,
  );

  // Zero vault address
  await assert.rejects(
    () =>
      encryptWithdrawalAmount({
        ethereum: makeProvider(),
        vaultAddress: ZERO_ADDRESS,
        ownerAddress: OWNER,
        amountRaw: 1n,
        sdkOverride,
      }),
    /Invalid FamilyVault/,
  );

  // Out-of-range amount
  await assert.rejects(
    () =>
      encryptWithdrawalAmount({
        ethereum: makeProvider(),
        vaultAddress: VAULT,
        ownerAddress: OWNER,
        amountRaw: MAX_EUINT64 + 1n,
        sdkOverride,
      }),
    /uint64/,
  );
});

// ---------------------------------------------------------------------------
// 5. Privacy guard
// ---------------------------------------------------------------------------
test("WithdrawPage never sends plaintext amounts or balances to backend or browser storage", () => {
  const src = fs.readFileSync(path.join(__dirname, "../src/pages/app/WithdrawPage.tsx"), "utf8");
  assert.ok(!src.includes("/api/v1/"), "Must not call backend API with withdrawal or balance data");
  assert.ok(!src.includes("localStorage"), "Must not persist amounts in localStorage");
  assert.ok(!src.includes("sessionStorage"), "Must not persist amounts in sessionStorage");
  assert.ok(!src.includes("console.log"), "Must not log withdrawal amounts or balances");
});
