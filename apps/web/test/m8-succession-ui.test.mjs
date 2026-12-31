import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Interface } from "ethers";
import {
  FAMILY_VAULT_SUCCESSION_ABI,
  WRITE_SELECTORS,
  encodeExecuteSuccessionCalldata,
  parseSuccessionExecutedReceipt,
} from "../src/lib/contracts/abiEncoding.ts";
import { SUCCESSION_EVENT_TOPICS } from "../src/lib/contracts/constants.ts";
import {
  createSubmissionGuard,
  submitMetaMaskTransaction,
} from "../src/lib/contracts/txLifecycle.ts";
import { deriveSuccessionEligibility } from "../src/lib/contracts/succession.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const KEEPER = "0x2222222222222222222222222222222222222222";
const OTHER = "0x3333333333333333333333333333333333333333";
const VAULT = "0xb29d2b4b77795516a849da94a5fcdb1396ad18d4";

const iface = new Interface(FAMILY_VAULT_SUCCESSION_ABI);

// ---------------------------------------------------------------------------
// 1. Selector & calldata
// ---------------------------------------------------------------------------
test("encodeExecuteSuccessionCalldata returns exact selector 0x64cf5878", () => {
  assert.equal(WRITE_SELECTORS.executeSuccession, "0x64cf5878");
  assert.equal(encodeExecuteSuccessionCalldata(), "0x64cf5878");
});

// ---------------------------------------------------------------------------
// 2. Receipt validation (SuccessionExecuted)
// ---------------------------------------------------------------------------
test("parseSuccessionExecutedReceipt validates event, accepts non-owner executor, rejects invalid receipts", () => {
  const log = iface.encodeEventLog(iface.getEvent("SuccessionExecuted"), [2n, 1798500000n, KEEPER]);
  assert.equal(log.topics[0], SUCCESSION_EVENT_TOPICS.successionExecuted);

  const valid = {
    status: "0x1",
    to: VAULT,
    from: KEEPER, // permissionless non-owner executor
    logs: [{ address: VAULT, topics: log.topics, data: log.data }],
  };
  assert.deepEqual(parseSuccessionExecutedReceipt(valid, VAULT, KEEPER), {
    recipientCount: 2,
    timestamp: 1798500000n,
    executor: KEEPER,
  });

  // Also valid when expectedExecutor omitted (any valid sender accepted)
  assert.deepEqual(parseSuccessionExecutedReceipt(valid, VAULT), {
    recipientCount: 2,
    timestamp: 1798500000n,
    executor: KEEPER,
  });

  // Reverted receipt rejected
  assert.equal(parseSuccessionExecutedReceipt({ ...valid, status: "0x0" }, VAULT, KEEPER), null);
  // Wrong destination contract rejected
  assert.equal(parseSuccessionExecutedReceipt({ ...valid, to: OTHER }, VAULT, KEEPER), null);
  // Log emitted by wrong contract rejected
  assert.equal(
    parseSuccessionExecutedReceipt(
      { ...valid, logs: [{ address: OTHER, topics: log.topics, data: log.data }] },
      VAULT,
      KEEPER,
    ),
    null,
  );
  // Missing event rejected
  assert.equal(parseSuccessionExecutedReceipt({ ...valid, logs: [] }, VAULT, KEEPER), null);
  // Mismatched executor when expectedExecutor is passed
  assert.equal(parseSuccessionExecutedReceipt(valid, VAULT, OWNER), null);
});

// ---------------------------------------------------------------------------
// 3. Eligibility rules (deadline, grace period, pause, executed)
// ---------------------------------------------------------------------------
test("deriveSuccessionEligibility enforces deadline, grace period, pause, and executed states", () => {
  const dl = 1_800_000_000;
  const active = { status: 1, deadline: dl, successionPaused: false, beneficiaryCount: 2 };

  // Before deadline (covers both interval and grace period)
  assert.equal(deriveSuccessionEligibility(active, dl - 86_400), "not_eligible");
  assert.equal(deriveSuccessionEligibility(active, dl - 1), "not_eligible");
  // Exact deadline and after
  assert.equal(deriveSuccessionEligibility(active, dl), "eligible");
  assert.equal(deriveSuccessionEligibility(active, dl + 1), "eligible");
  // Succession paused blocks execution even past deadline
  assert.equal(deriveSuccessionEligibility({ ...active, successionPaused: true }, dl + 100), "paused");
  // Executed state
  assert.equal(deriveSuccessionEligibility({ ...active, status: 2 }, dl + 100), "executed");
  // Created state
  assert.equal(deriveSuccessionEligibility({ ...active, status: 0 }, dl + 100), "created");
  // No beneficiaries
  assert.equal(deriveSuccessionEligibility({ ...active, beneficiaryCount: 0 }, dl + 100), "no_beneficiaries");
});

// ---------------------------------------------------------------------------
// 4. Duplicate submission guard & Chain 97 enforcement
// ---------------------------------------------------------------------------
test("submission guard blocks duplicate executeSuccession calls and Chain 97 is enforced", async () => {
  const guard = createSubmissionGuard();
  assert.equal(guard.tryAcquire(), true);
  assert.equal(guard.tryAcquire(), false);
  guard.release();
  assert.equal(guard.tryAcquire(), true);

  const wrongChain = {
    async request(args) {
      if (args.method === "eth_chainId") return "0x1";
      return [KEEPER];
    },
  };
  await assert.rejects(
    () => submitMetaMaskTransaction(wrongChain, { from: KEEPER, to: VAULT, data: encodeExecuteSuccessionCalldata() }),
    /Chain ID 97/,
  );

  // Non-owner executor accepted on Chain 97
  const okChain = {
    async request(args) {
      if (args.method === "eth_chainId") return "0x61";
      if (args.method === "eth_accounts") return [KEEPER];
      if (args.method === "eth_sendTransaction") return "0x" + "aa".repeat(32);
      throw new Error("unexpected");
    },
  };
  const hash = await submitMetaMaskTransaction(okChain, {
    from: KEEPER,
    to: VAULT,
    data: encodeExecuteSuccessionCalldata(),
  });
  assert.equal(hash, "0x" + "aa".repeat(32));
});

// ---------------------------------------------------------------------------
// 5. Privacy & no-fabricated-payout check
// ---------------------------------------------------------------------------
test("SuccessionPanel leaks no confidential amounts to backend/storage/logs and gates execution with review", () => {
  const src = fs.readFileSync(path.join(__dirname, "../src/components/vault/SuccessionPanel.tsx"), "utf8");
  assert.ok(!src.includes("/api/v1/"), "Must not send succession data to backend API");
  assert.ok(!src.includes("localStorage"), "Must not persist state in localStorage");
  assert.ok(!src.includes("sessionStorage"), "Must not persist state in sessionStorage");
  assert.ok(!src.includes("console.log"), "Must not log succession payloads");
  assert.ok(src.includes("<TransactionReview"), "Must show explicit TransactionReview before MetaMask");
  assert.ok(src.includes("WRITE_SELECTORS.executeSuccession"), "Must display exact selector");
  assert.ok(src.includes("0 tBNB"), "Must display zero transaction value");
});
