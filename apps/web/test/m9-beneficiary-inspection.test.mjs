import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { AbiCoder } from "ethers";
import {
  isValidVaultAddress,
  readBeneficiaryVaultInspection,
  verifyBeneficiarySlot,
} from "../src/lib/contracts/beneficiaryInspection.ts";
import {
  CONTRACT_SELECTORS,
  CUSDC_MOCK_ADDRESS,
  ZERO_ADDRESS,
} from "../src/lib/contracts/constants.ts";
import { decryptOwnerCusdcBalance } from "../src/lib/fhe/confidentialBalance.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const BENE_0 = "0xc7ddd2232d746e389b8f8c912b27201430d1c16b";
const BENE_1 = "0x40b59f647d34c446f655808345248e34c8108e12";
const STRANGER = "0x1111111111111111111111111111111111111111";
const VAULT = "0xb29d2b4b77795516a849da94a5fcdb1396ad18d4";
const BENE_HANDLE = "0x" + "77".repeat(32);

const coder = AbiCoder.defaultAbiCoder();

function word(val) {
  return "0x" + BigInt(val).toString(16).padStart(64, "0");
}

function addrWord(addr) {
  return "0x" + addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

function jsonResp(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeRpc({ chainId = 97, status = 2, deadline = 1800285894, beneficiaries = [BENE_0, BENE_1] } = {}) {
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.method === "eth_chainId") return jsonResp(200, { jsonrpc: "2.0", id: 1, result: word(chainId) });
    const data = body.params[0].data;
    const map = {
      [CONTRACT_SELECTORS.owner]: addrWord(OWNER),
      [CONTRACT_SELECTORS.token]: addrWord(CUSDC_MOCK_ADDRESS),
      [CONTRACT_SELECTORS.status]: word(status),
      [CONTRACT_SELECTORS.beneficiaryCount]: word(beneficiaries.length),
      [CONTRACT_SELECTORS.deadline]: word(deadline),
      [CONTRACT_SELECTORS.getBeneficiaries]: coder.encode(["address[]"], [beneficiaries]),
    };
    return jsonResp(200, { jsonrpc: "2.0", id: 1, result: map[data] });
  };
}

// ---------------------------------------------------------------------------
// 1. Address validation & wrong network
// ---------------------------------------------------------------------------
test("isValidVaultAddress rejects invalid and zero addresses", () => {
  assert.equal(isValidVaultAddress(VAULT), true);
  assert.equal(isValidVaultAddress(ZERO_ADDRESS), false);
  assert.equal(isValidVaultAddress("0x1234"), false);
  assert.equal(isValidVaultAddress("not-an-address"), false);
});

test("readBeneficiaryVaultInspection rejects invalid address and wrong network", async () => {
  await assert.rejects(() => readBeneficiaryVaultInspection(ZERO_ADDRESS), /valid non-zero/);
  await assert.rejects(
    () => readBeneficiaryVaultInspection(VAULT, { fetchImpl: makeRpc({ chainId: 1 }) }),
    /chain ID/i,
  );
});

// ---------------------------------------------------------------------------
// 2. Executed vs not-executed state & beneficiary slot verification
// ---------------------------------------------------------------------------
test("readBeneficiaryVaultInspection distinguishes active vs executed and verifies beneficiary slots", async () => {
  const active = await readBeneficiaryVaultInspection(VAULT, { fetchImpl: makeRpc({ status: 1 }) });
  assert.equal(active.status, "active");

  const executed = await readBeneficiaryVaultInspection(VAULT, { fetchImpl: makeRpc({ status: 2 }) });
  assert.equal(executed.status, "executed");
  assert.equal(executed.ownerAddress, OWNER);
  assert.equal(executed.tokenAddress, CUSDC_MOCK_ADDRESS.toLowerCase());
  assert.equal(executed.beneficiaryCount, 2);
  assert.deepEqual(executed.beneficiaries, [BENE_0, BENE_1]);

  assert.deepEqual(verifyBeneficiarySlot(executed, BENE_0.toUpperCase().replace("0X", "0x")), {
    isBeneficiary: true,
    slotIndex: 0,
  });
  assert.deepEqual(verifyBeneficiarySlot(executed, BENE_1), {
    isBeneficiary: true,
    slotIndex: 1,
  });
  assert.deepEqual(verifyBeneficiarySlot(executed, STRANGER), {
    isBeneficiary: false,
    slotIndex: null,
  });
  assert.deepEqual(verifyBeneficiarySlot(executed, OWNER), {
    isBeneficiary: false,
    slotIndex: null,
  });
});

// ---------------------------------------------------------------------------
// 3. Beneficiary decryption success & missing ACL permission
// ---------------------------------------------------------------------------
test("beneficiary balance decryption succeeds with ACL and fails honestly when ACL is missing", async () => {
  const provider = {
    async request(args) {
      if (args.method === "eth_chainId") return "0x61";
      if (args.method === "eth_accounts") return [BENE_0];
      if (args.method === "eth_call") return BENE_HANDLE;
      throw new Error(`Unexpected ${args.method}`);
    },
  };

  const ok = await decryptOwnerCusdcBalance({
    ethereum: provider,
    ownerAddress: BENE_0,
    tokenAddress: CUSDC_MOCK_ADDRESS,
    sdkOverride: {
      decryption: {
        async decryptValues(inputs) {
          assert.deepEqual(inputs, [
            { encryptedValue: BENE_HANDLE, contractAddress: CUSDC_MOCK_ADDRESS.toLowerCase() },
          ]);
          return { [BENE_HANDLE]: 60_000_000n };
        },
      },
    },
  });
  assert.deepEqual(ok, { balanceRaw: 60_000_000n, decimals: 6, handle: BENE_HANDLE });

  // Missing ACL permission rejected cleanly
  await assert.rejects(
    () =>
      decryptOwnerCusdcBalance({
        ethereum: provider,
        ownerAddress: BENE_0,
        tokenAddress: CUSDC_MOCK_ADDRESS,
        sdkOverride: {
          decryption: {
            async decryptValues() {
              throw new Error("NotEntitledError: ACL denied");
            },
          },
        },
      }),
    /ACL|NotEntitled/,
  );
});

// ---------------------------------------------------------------------------
// 4. Privacy & storage & URL leak guards
// ---------------------------------------------------------------------------
test("BeneficiaryInspectPage and helper never leak balances to backend, storage, URLs, or logs", () => {
  const pageSrc = fs.readFileSync(path.join(__dirname, "../src/pages/BeneficiaryInspectPage.tsx"), "utf8");
  const helperSrc = fs.readFileSync(path.join(__dirname, "../src/lib/contracts/beneficiaryInspection.ts"), "utf8");

  for (const src of [pageSrc, helperSrc]) {
    assert.ok(!src.includes("/api/v1/"), "Must not call backend API");
    assert.ok(!src.includes("localStorage"), "Must not persist in localStorage");
    assert.ok(!src.includes("sessionStorage"), "Must not persist in sessionStorage");
    assert.ok(!src.includes("console.log"), "Must not log balances");
    assert.ok(!src.includes("URLSearchParams"), "Must not put balances in URLs");
    assert.ok(!src.includes("pushState"), "Must not push balances to history");
  }
  assert.ok(pageSrc.includes('inspection?.status === "executed"'), "Must gate decryption on executed status");
});
