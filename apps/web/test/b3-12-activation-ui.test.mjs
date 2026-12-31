import assert from "node:assert/strict";
import test from "node:test";
import { Interface } from "ethers";
import {
  WRITE_SELECTORS,
  encodeActivateVaultCalldata,
  parseVaultActivatedReceipt,
} from "../src/lib/contracts/abiEncoding.ts";
import { BENEFICIARY_EVENT_TOPICS } from "../src/lib/contracts/constants.ts";

const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const VAULT = "0xb29d2b4b77795516a849da94a5fcdb1396ad18d4";
const OTHER = "0x1111111111111111111111111111111111111111";

test("B3.12: encodeActivateVaultCalldata returns exact activate() selector 0x0f15f4c0", () => {
  assert.equal(encodeActivateVaultCalldata(), "0x0f15f4c0");
  assert.equal(encodeActivateVaultCalldata(), WRITE_SELECTORS.activate);
});

test("B3.12: parseVaultActivatedReceipt validates status, destination, sender, and VaultActivated event", () => {
  const iface = new Interface([
    "event VaultActivated(uint256 timestamp, uint256 deadline, uint256 beneficiaryCount)",
  ]);
  const log = iface.encodeEventLog(iface.getEvent("VaultActivated"), [1798400000n, 1800214400n, 2n]);
  assert.equal(log.topics[0], BENEFICIARY_EVENT_TOPICS.activated);

  const valid = {
    status: "0x1",
    to: VAULT,
    from: OWNER,
    logs: [{ address: VAULT, topics: log.topics, data: log.data }],
  };
  assert.deepEqual(parseVaultActivatedReceipt(valid, VAULT, OWNER), {
    timestamp: 1798400000n,
    deadline: 1800214400n,
    beneficiaryCount: 2,
  });

  // Failed receipt, wrong destination, wrong sender, missing sender, missing event
  assert.equal(parseVaultActivatedReceipt({ ...valid, status: "0x0" }, VAULT, OWNER), null);
  assert.equal(parseVaultActivatedReceipt({ ...valid, to: OTHER }, VAULT, OWNER), null);
  assert.equal(parseVaultActivatedReceipt({ ...valid, from: OTHER }, VAULT, OWNER), null);
  assert.equal(parseVaultActivatedReceipt({ ...valid, from: undefined }, VAULT, OWNER), null);
  assert.equal(parseVaultActivatedReceipt({ ...valid, logs: [] }, VAULT, OWNER), null);
});
