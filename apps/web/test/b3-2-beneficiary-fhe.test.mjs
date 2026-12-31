import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  WRITE_SELECTORS,
  encodeConfirmBeneficiariesCalldata,
  encodeProposeBeneficiariesCalldata,
  parseBeneficiariesConfirmedReceipt,
  parseBeneficiariesProposedReceipt,
  validateBeneficiaryAllocations,
} from "../src/lib/contracts/abiEncoding.ts";
import { BENEFICIARY_EVENT_TOPICS, ZERO_ADDRESS } from "../src/lib/contracts/constants.ts";
import {
  encryptBeneficiaryBps,
  fetchPendingValidityProof,
  invalidateFheClient,
  readPendingProposalState,
} from "../src/lib/fhe/beneficiaryFhe.ts";
import { Interface } from "ethers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const VAULT = "0xb29d2b4b77795516a849da94a5fcdb1396ad18d4";
const B1 = "0x1111111111111111111111111111111111111111";
const B2 = "0x2222222222222222222222222222222222222222";
const B3 = "0x3333333333333333333333333333333333333333";
const B4 = "0x4444444444444444444444444444444444444444";
const B5 = "0x5555555555555555555555555555555555555555";
const B6 = "0x6666666666666666666666666666666666666666";

const H1 = "0x" + "aa".repeat(32);
const H2 = "0x" + "bb".repeat(32);
const PROOF = "0x" + "cc".repeat(64);
const TRUE_CLEAR = "0x" + "0".repeat(63) + "1";

function mockProvider(chainIdHex = "0x61", extraHandler) {
  return {
    async request(args) {
      if (args.method === "eth_chainId") return chainIdHex;
      if (extraHandler) return extraHandler(args);
      throw new Error(`Unexpected method ${args.method}`);
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Pure allocation validation
// ---------------------------------------------------------------------------
test("validateBeneficiaryAllocations accepts valid 1-5 entries summing to 10,000 BPS", () => {
  const res = validateBeneficiaryAllocations(
    [
      { walletAddress: B1, bpsInput: "6000", emailVerified: true },
      { walletAddress: B2, bpsInput: 4000, emailVerified: true },
    ],
    OWNER,
  );
  assert.equal(res.ok, true);
  assert.deepEqual(res.value.addrs, [B1, B2]);
  assert.deepEqual(res.value.bpsValues, [6000, 4000]);
  assert.equal(res.value.totalBps, 10000);
});

test("validateBeneficiaryAllocations rejects invalid totals, zero, decimals, >5, dupes, zero addr, owner, unverified", () => {
  // Below 10,000
  assert.equal(validateBeneficiaryAllocations([{ walletAddress: B1, bpsInput: "9999", emailVerified: true }], OWNER).ok, false);
  // Above 10,000
  assert.equal(validateBeneficiaryAllocations([{ walletAddress: B1, bpsInput: "6000", emailVerified: true }, { walletAddress: B2, bpsInput: "5000", emailVerified: true }], OWNER).ok, false);
  // Zero allocation
  assert.equal(validateBeneficiaryAllocations([{ walletAddress: B1, bpsInput: "10000", emailVerified: true }, { walletAddress: B2, bpsInput: "0", emailVerified: true }], OWNER).ok, false);
  // Decimal BPS
  assert.equal(validateBeneficiaryAllocations([{ walletAddress: B1, bpsInput: "5000.5", emailVerified: true }, { walletAddress: B2, bpsInput: "4999.5", emailVerified: true }], OWNER).ok, false);
  // More than 5 beneficiaries
  const six = [B1, B2, B3, B4, B5, B6].map((w, i) => ({ walletAddress: w, bpsInput: i === 5 ? "1000" : "1800", emailVerified: true }));
  assert.equal(validateBeneficiaryAllocations(six, OWNER).ok, false);
  // Duplicate wallets
  assert.equal(validateBeneficiaryAllocations([{ walletAddress: B1, bpsInput: "5000", emailVerified: true }, { walletAddress: B1.toUpperCase().replace("0X", "0x"), bpsInput: "5000", emailVerified: true }], OWNER).ok, false);
  // Zero address
  assert.equal(validateBeneficiaryAllocations([{ walletAddress: ZERO_ADDRESS, bpsInput: "10000", emailVerified: true }], OWNER).ok, false);
  // Owner as beneficiary
  assert.equal(validateBeneficiaryAllocations([{ walletAddress: OWNER.toUpperCase().replace("0X", "0x"), bpsInput: "10000", emailVerified: true }], OWNER).ok, false);
  // Unverified beneficiary
  assert.equal(validateBeneficiaryAllocations([{ walletAddress: B1, bpsInput: "10000", emailVerified: false }], OWNER).ok, false);
});

// ---------------------------------------------------------------------------
// 2. ABI selectors & receipt event parsing
// ---------------------------------------------------------------------------
test("encodes exact proposeBeneficiaries and confirmBeneficiaries calldata", () => {
  const proposeData = encodeProposeBeneficiariesCalldata([B1, B2], [H1, H2], PROOF);
  assert.equal(proposeData.slice(0, 10), WRITE_SELECTORS.proposeBeneficiaries);
  assert.equal(WRITE_SELECTORS.proposeBeneficiaries, "0xcc653fe6");

  const confirmData = encodeConfirmBeneficiariesCalldata(1n, TRUE_CLEAR, PROOF);
  assert.equal(confirmData.slice(0, 10), WRITE_SELECTORS.confirmBeneficiaries);
  assert.equal(WRITE_SELECTORS.confirmBeneficiaries, "0x94d6bc15");

  assert.throws(() => encodeProposeBeneficiariesCalldata([B1], [H1, H2], PROOF));
  assert.throws(() => encodeConfirmBeneficiariesCalldata(0n, TRUE_CLEAR, PROOF));
  assert.throws(() => encodeConfirmBeneficiariesCalldata(1n, "0x1234", PROOF));
});

test("parses BeneficiariesProposed and BeneficiariesConfirmed receipts strictly", () => {
  const iface = new Interface([
    "event BeneficiariesProposed(uint64 indexed proposalId, uint256 beneficiaryCount)",
    "event BeneficiariesConfirmed(uint64 indexed proposalId, uint256 beneficiaryCount, address[] wallets)",
  ]);

  const proposedLog = iface.encodeEventLog(iface.getEvent("BeneficiariesProposed"), [2n, 2n]);
  const proposedReceipt = {
    status: "0x1",
    to: VAULT,
    from: OWNER,
    logs: [{ address: VAULT, topics: proposedLog.topics, data: proposedLog.data }],
  };
  assert.equal(proposedLog.topics[0], BENEFICIARY_EVENT_TOPICS.proposed);
  assert.deepEqual(parseBeneficiariesProposedReceipt(proposedReceipt, VAULT, OWNER, 2), {
    proposalId: 2n,
    beneficiaryCount: 2,
  });
  assert.equal(parseBeneficiariesProposedReceipt({ ...proposedReceipt, status: "0x0" }, VAULT, OWNER, 2), null);
  assert.equal(parseBeneficiariesProposedReceipt({ ...proposedReceipt, to: B1 }, VAULT, OWNER, 2), null);
  assert.equal(parseBeneficiariesProposedReceipt(proposedReceipt, VAULT, OWNER, 3), null);

  const confirmedLog = iface.encodeEventLog(iface.getEvent("BeneficiariesConfirmed"), [2n, 2n, [B1, B2]]);
  const confirmedReceipt = {
    status: "0x1",
    to: VAULT,
    from: OWNER,
    logs: [{ address: VAULT, topics: confirmedLog.topics, data: confirmedLog.data }],
  };
  assert.equal(confirmedLog.topics[0], BENEFICIARY_EVENT_TOPICS.confirmed);
  assert.deepEqual(parseBeneficiariesConfirmedReceipt(confirmedReceipt, VAULT, OWNER, 2), {
    proposalId: 2n,
    beneficiaryCount: 2,
    wallets: [B1, B2],
  });
  assert.equal(parseBeneficiariesConfirmedReceipt({ ...confirmedReceipt, from: B3 }, VAULT, OWNER, 2), null);
});

// ---------------------------------------------------------------------------
// 3. FHE wrapper guards & KMS proof validation (mocked SDK)
// ---------------------------------------------------------------------------
test("encryptBeneficiaryBps enforces Chain 97 and validates handles/proof", async () => {
  await assert.rejects(
    () =>
      encryptBeneficiaryBps({
        ethereum: mockProvider("0x1"),
        vaultAddress: VAULT,
        ownerAddress: OWNER,
        bpsValues: [10000],
      }),
    /Chain ID 97/,
  );

  await assert.rejects(
    () =>
      encryptBeneficiaryBps({
        ethereum: mockProvider("0x61"),
        vaultAddress: VAULT,
        ownerAddress: OWNER,
        bpsValues: [6000, 4000],
        sdkOverride: {
          async encrypt() {
            return { encryptedValues: [H1], inputProof: PROOF }; // wrong count
          },
        },
      }),
    /unexpected number/,
  );

  await assert.rejects(
    () =>
      encryptBeneficiaryBps({
        ethereum: mockProvider("0x61"),
        vaultAddress: VAULT,
        ownerAddress: OWNER,
        bpsValues: [10000],
        sdkOverride: {
          async encrypt() {
            return { encryptedValues: [H1], inputProof: "0x" }; // missing proof
          },
        },
      }),
    /valid input proof/,
  );

  const ok = await encryptBeneficiaryBps({
    ethereum: mockProvider("0x61"),
    vaultAddress: VAULT,
    ownerAddress: OWNER,
    bpsValues: [6000, 4000],
    sdkOverride: {
      async encrypt() {
        return { encryptedValues: [H1, H2], inputProof: PROOF };
      },
    },
  });
  assert.deepEqual(ok.handles, [H1, H2]);
  assert.equal(ok.inputProof, PROOF);
});

test("fetchPendingValidityProof rejects false cleartext or missing proof and accepts valid true proof", async () => {
  await assert.rejects(
    () =>
      fetchPendingValidityProof({
        ethereum: mockProvider("0x61"),
        ownerAddress: OWNER,
        validityHandle: H1,
        sdkOverride: {
          decryption: {
            async decryptPublicValues() {
              return { clearValues: { [H1]: false }, abiEncodedClearValues: TRUE_CLEAR, decryptionProof: PROOF };
            },
          },
        },
      }),
    /failed encrypted validity/,
  );

  await assert.rejects(
    () =>
      fetchPendingValidityProof({
        ethereum: mockProvider("0x61"),
        ownerAddress: OWNER,
        validityHandle: H1,
        sdkOverride: {
          decryption: {
            async decryptPublicValues() {
              return { clearValues: { [H1]: true }, abiEncodedClearValues: TRUE_CLEAR, decryptionProof: "0x" };
            },
          },
        },
      }),
    /missing a decryption proof/,
  );

  const res = await fetchPendingValidityProof({
    ethereum: mockProvider("0x61"),
    ownerAddress: OWNER,
    validityHandle: H1,
    sdkOverride: {
      decryption: {
        async decryptPublicValues() {
          return { clearValues: { [H1]: true }, abiEncodedClearValues: TRUE_CLEAR, decryptionProof: PROOF };
        },
      },
    },
  });
  assert.equal(res.isValid, true);
  assert.equal(res.abiEncodedClearValues, TRUE_CLEAR);
  assert.equal(res.decryptionProof, PROOF);
});

test("readPendingProposalState reads authoritative on-chain pending state and invalidateFheClient resets cleanly", async () => {
  invalidateFheClient();
  const state = await readPendingProposalState(
    mockProvider("0x61", ({ params }) => {
      const data = params[0].data;
      if (data === "0x3bb2ea81") return "0x" + "0".repeat(63) + "1"; // pendingExists = true
      if (data === "0x2dfca445") return "0x" + "0".repeat(63) + "3"; // proposalId = 3
      if (data === "0x841f31a7") return H1;
      if (data === "0x734b2a7c") return "0x" + "0".repeat(63) + "2"; // beneficiaryCount = 2
      return "0x" + "0".repeat(64);
    }),
    VAULT,
  );
  assert.deepEqual(state, {
    pendingExists: true,
    proposalId: 3n,
    validityHandle: H1,
    beneficiaryCount: 2,
  });
});

test("no plaintext BPS logging or browser storage persistence in B3.2 modules", () => {
  const fheSrc = fs.readFileSync(path.resolve(__dirname, "..", "src", "lib", "fhe", "beneficiaryFhe.ts"), "utf8");
  const panelSrc = fs.readFileSync(
    path.resolve(__dirname, "..", "src", "components", "vault", "BeneficiaryAllocationPanel.tsx"),
    "utf8",
  );
  for (const src of [fheSrc, panelSrc]) {
    assert.doesNotMatch(src, /console\.(log|info|debug|warn|error)/);
    assert.doesNotMatch(src, /localStorage|sessionStorage/);
  }
});

// ---------------------------------------------------------------------------
// 4. B3.4 security remediation regression tests
// ---------------------------------------------------------------------------
test("B3.4 M-1: receipt parsers fail closed on missing, invalid, or mismatched receipt.from", () => {
  const iface = new Interface([
    "event BeneficiariesProposed(uint64 indexed proposalId, uint256 count)",
    "event BeneficiariesConfirmed(uint64 indexed proposalId, uint256 count, address[] wallets)",
  ]);
  const pLog = iface.encodeEventLog(iface.getEvent("BeneficiariesProposed"), [1n, 2n]);
  const cLog = iface.encodeEventLog(iface.getEvent("BeneficiariesConfirmed"), [1n, 2n, [B1, B2]]);

  for (const badFrom of [undefined, null, "", "not-an-address", B3]) {
    assert.equal(
      parseBeneficiariesProposedReceipt(
        { status: "0x1", to: VAULT, from: badFrom, logs: [{ address: VAULT, topics: pLog.topics, data: pLog.data }] },
        VAULT,
        OWNER,
        2,
      ),
      null,
    );
    assert.equal(
      parseBeneficiariesConfirmedReceipt(
        { status: "0x1", to: VAULT, from: badFrom, logs: [{ address: VAULT, topics: cLog.topics, data: cLog.data }] },
        VAULT,
        OWNER,
        2,
      ),
      null,
    );
  }
});

test("B3.4 H-2: resumed confirmation validates 1..5 count without relying on off-chain length", () => {
  const iface = new Interface([
    "event BeneficiariesConfirmed(uint64 indexed proposalId, uint256 count, address[] wallets)",
  ]);
  const cLog = iface.encodeEventLog(iface.getEvent("BeneficiariesConfirmed"), [4n, 2n, [B1, B2]]);
  const receipt = {
    status: "0x1",
    to: VAULT,
    from: OWNER,
    logs: [{ address: VAULT, topics: cLog.topics, data: cLog.data }],
  };

  // Resumed confirmation (expectedCount = null) succeeds even if off-chain list changed from 2 to 3.
  assert.deepEqual(parseBeneficiariesConfirmedReceipt(receipt, VAULT, OWNER, null), {
    proposalId: 4n,
    beneficiaryCount: 2,
    wallets: [B1, B2],
  });

  // In-session confirmation (expectedCount = 3) still enforces strict match.
  assert.equal(parseBeneficiariesConfirmedReceipt(receipt, VAULT, OWNER, 3), null);

  // Rejects out-of-range (>5) count even in resume mode.
  const badLog = iface.encodeEventLog(iface.getEvent("BeneficiariesConfirmed"), [4n, 6n, [B1, B2, B3, B4, B5, B6]]);
  assert.equal(
    parseBeneficiariesConfirmedReceipt(
      { status: "0x1", to: VAULT, from: OWNER, logs: [{ address: VAULT, topics: badLog.topics, data: badLog.data }] },
      VAULT,
      OWNER,
      null,
    ),
    null,
  );
});

test("B3.4 H-1, M-2, M-3, L-1: panel implements generation guard, fresh backend fetch, pre-submit check, and ABI parity", () => {
  const abiSrc = fs.readFileSync(path.resolve(__dirname, "..", "src", "lib", "contracts", "abiEncoding.ts"), "utf8");
  const panelSrc = fs.readFileSync(
    path.resolve(__dirname, "..", "src", "components", "vault", "BeneficiaryAllocationPanel.tsx"),
    "utf8",
  );
  // L-1: event parameter named 'count' matching IFamilyVault.sol
  assert.match(abiSrc, /event BeneficiariesProposed\(uint64 indexed proposalId, uint256 count\)/);
  assert.match(abiSrc, /event BeneficiariesConfirmed\(uint64 indexed proposalId, uint256 count, address\[\] wallets\)/);
  // H-1: generationRef guards async state updates
  assert.match(panelSrc, /generationRef\.current \+= 1/);
  assert.match(panelSrc, /if \(generationRef\.current !== gen\) return/);
  // M-2: fresh backend beneficiary verification before encryption
  assert.match(panelSrc, /await listManagedBeneficiaries\(\)/);
  // M-3: pre-submit proposalId freshness check before opening MetaMask
  assert.match(panelSrc, /!latestPending\.pendingExists \|\| latestPending\.proposalId !== preparedConfirm\.proposalId/);
});
