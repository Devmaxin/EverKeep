import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MemoryStorage } from "@zama-fhe/sdk";
import {
  LEGACY_CREDENTIAL_DB_NAME,
  LEGACY_CREDENTIAL_STORE_NAME,
  clearLegacyCredentialStore,
  isLegacyZamaCredentialKey,
} from "../src/lib/fhe/beneficiaryFhe.ts";
import {
  decryptOwnerCusdcBalance,
  decryptVaultBalancesForOwner,
} from "../src/lib/fhe/confidentialBalance.ts";
import { CONTRACT_SELECTORS, CUSDC_MOCK_ADDRESS } from "../src/lib/contracts/constants.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "../src");

const OWNER = "0x96079047dfa1378a8f36837f119fd23cd9173f48";
const VAULT = "0xb29d2b4b77795516a849da94a5fcdb1396ad18d4";
const H_PROTECTED = "0x" + "11".repeat(32);
const H_AVAILABLE = "0x" + "22".repeat(32);
const H_OWNER = "0x" + "33".repeat(32);

function makeProvider({
  chainId = "0x61",
  accounts = [OWNER],
  protectedHandle = H_PROTECTED,
  availableHandle = H_AVAILABLE,
  ownerHandle = H_OWNER,
} = {}) {
  return {
    async request(args) {
      if (args.method === "eth_chainId") return chainId;
      if (args.method === "eth_accounts") return accounts;
      if (args.method === "eth_call") {
        const data = args.params?.[0]?.data;
        if (data === CONTRACT_SELECTORS.protectedHandle) return protectedHandle;
        if (data === CONTRACT_SELECTORS.availableHandle) return availableHandle;
        if (typeof data === "string" && data.startsWith(CONTRACT_SELECTORS.confidentialBalanceOf)) {
          return ownerHandle;
        }
      }
      throw new Error(`Unexpected RPC method: ${args.method}`);
    },
  };
}

function makeFakeIndexedDb({ databases = [], stores = {} } = {}) {
  const deletedByDb = new Map();
  const openedDbs = [];

  const factory = {
    async databases() {
      return databases.map((name) => ({ name, version: 1 }));
    },
    open(name) {
      openedDbs.push(name);
      const req = {
        result: null,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (!stores[name]) {
          req.transaction = { abort() {} };
          req.onupgradeneeded?.({});
          req.onsuccess?.({});
          return;
        }
        const dbStores = stores[name];
        req.result = {
          objectStoreNames: {
            contains(storeName) {
              return Object.hasOwn(dbStores, storeName);
            },
          },
          close() {},
          transaction(storeName) {
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore() {
                const map = dbStores[storeName];
                return {
                  getAllKeys() {
                    const keysReq = { result: [...map.keys()], onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      keysReq.onsuccess?.({});
                      queueMicrotask(() => tx.oncomplete?.({}));
                    });
                    return keysReq;
                  },
                  delete(key) {
                    map.delete(key);
                    const list = deletedByDb.get(name) ?? [];
                    list.push(key);
                    deletedByDb.set(name, list);
                  },
                };
              },
            };
            return tx;
          },
        };
        req.onsuccess?.({});
      });
      return req;
    },
  };

  return { factory, deletedByDb, openedDbs };
}

// ---------------------------------------------------------------------------
// 1. Source-level guarantees: MemoryStorage for both storage & permitStorage
// ---------------------------------------------------------------------------
test("beneficiaryFhe configures separate MemoryStorage instances for storage and permitStorage", () => {
  const src = fs.readFileSync(path.join(SRC_ROOT, "lib/fhe/beneficiaryFhe.ts"), "utf8");
  assert.match(src, /import\s*\{\s*MemoryStorage,\s*ZamaSDK\s*\}\s*from\s*"@zama-fhe\/sdk"/);
  assert.match(src, /const\s+storage\s*=\s*new\s+MemoryStorage\(\)/);
  assert.match(src, /const\s+permitStorage\s*=\s*new\s+MemoryStorage\(\)/);
  assert.match(src, /storage,\s*\r?\n\s*permitStorage,/);
  assert.match(src, /export\s+async\s+function\s+createFreshDecryptionClient/);
  assert.doesNotMatch(src, /IndexedDBStorage/);
});

test("confidentialBalance decryption always uses createFreshDecryptionClient and clears legacy CredentialStore", () => {
  const src = fs.readFileSync(path.join(SRC_ROOT, "lib/fhe/confidentialBalance.ts"), "utf8");
  const vaultFn = src.slice(src.indexOf("export async function decryptVaultBalancesForOwner"));
  const ownerFn = src.slice(src.indexOf("export async function decryptOwnerCusdcBalance"));

  assert.match(vaultFn, /await\s+clearLegacyCredentialStore\(\)/);
  assert.match(vaultFn, /createFreshDecryptionClient\(params\.ethereum,\s*owner\)/);
  assert.doesNotMatch(
    vaultFn.slice(0, vaultFn.indexOf("export async function decryptOwnerCusdcBalance")),
    /getBeneficiaryFheClient/,
  );
  assert.match(ownerFn, /await\s+clearLegacyCredentialStore\(\)/);
  assert.match(ownerFn, /createFreshDecryptionClient\(params\.ethereum,\s*owner\)/);
  assert.doesNotMatch(
    ownerFn.slice(0, ownerFn.indexOf("export function createBalanceDecryptor")),
    /getBeneficiaryFheClient/,
  );
});

// ---------------------------------------------------------------------------
// 2. Legacy CredentialStore selective cleanup
// ---------------------------------------------------------------------------
test("isLegacyZamaCredentialKey matches only Zama SDK keys", () => {
  assert.equal(isLegacyZamaCredentialKey("keypair:0x9607"), true);
  assert.equal(isLegacyZamaCredentialKey("permits:0x9607:97:0x9607"), true);
  assert.equal(isLegacyZamaCredentialKey("permits-index:0x9607"), true);
  assert.equal(isLegacyZamaCredentialKey("zama:decrypt:0x9607:0xb29d:0x11"), true);
  assert.equal(isLegacyZamaCredentialKey("everkeep:theme"), false);
  assert.equal(isLegacyZamaCredentialKey("wc@2:client:0.3//session"), false);
  assert.equal(isLegacyZamaCredentialKey(123), false);
});

test("clearLegacyCredentialStore removes only Zama keys and preserves unrelated data and DBs", async () => {
  const credentialMap = new Map([
    [`zama:decrypt:${OWNER}:${VAULT}:${H_PROTECTED}`, { value: 70_000_000n, tag: "0x01" }],
    [`permits:${OWNER}:97:${OWNER}`, [{ signature: "0xdeadbeef" }]],
    [`permits-index:${OWNER}`, [`permits:${OWNER}:97:${OWNER}`]],
    [`keypair:${OWNER}`, { publicKey: "0xaa", privateKey: "0xbb" }],
    ["custom:app-key", "keep-me"],
  ]);
  const unrelatedMap = new Map([["session", "preserve"]]);

  const { factory, deletedByDb, openedDbs } = makeFakeIndexedDb({
    databases: [LEGACY_CREDENTIAL_DB_NAME, "UnrelatedAppDB"],
    stores: {
      [LEGACY_CREDENTIAL_DB_NAME]: { [LEGACY_CREDENTIAL_STORE_NAME]: credentialMap },
      UnrelatedAppDB: { state: unrelatedMap },
    },
  });

  const removed = await clearLegacyCredentialStore(factory);
  assert.equal(removed, 4);
  assert.deepEqual(openedDbs, [LEGACY_CREDENTIAL_DB_NAME]);
  assert.equal(credentialMap.size, 1);
  assert.equal(credentialMap.get("custom:app-key"), "keep-me");
  assert.equal(unrelatedMap.get("session"), "preserve");
  assert.equal(deletedByDb.get("UnrelatedAppDB"), undefined);
});

test("clearLegacyCredentialStore is a safe no-op when CredentialStore does not exist or indexedDB is missing", async () => {
  assert.equal(await clearLegacyCredentialStore(null), 0);

  const { factory, openedDbs } = makeFakeIndexedDb({
    databases: ["OtherDB"],
    stores: { OtherDB: { data: new Map([["a", 1]]) } },
  });
  assert.equal(await clearLegacyCredentialStore(factory), 0);
  assert.deepEqual(openedDbs, []);
});

// ---------------------------------------------------------------------------
// 3. MemoryStorage isolation (simulating page reload / new decrypt client)
// ---------------------------------------------------------------------------
test("separate MemoryStorage instances never leak cached plaintext or permits across reloads", async () => {
  const firstSession = new MemoryStorage();
  await firstSession.set(`zama:decrypt:${OWNER}:${VAULT}:${H_PROTECTED}`, 70_000_000n);
  await firstSession.set(`permits:${OWNER}:97:${OWNER}`, [{ signature: "0xabc" }]);

  const reloadedSession = new MemoryStorage();
  assert.equal(await reloadedSession.get(`zama:decrypt:${OWNER}:${VAULT}:${H_PROTECTED}`), null);
  assert.equal(await reloadedSession.get(`permits:${OWNER}:97:${OWNER}`), null);
});

// ---------------------------------------------------------------------------
// 4. Explicit decrypt, rejection, relayer failure, and success paths
// ---------------------------------------------------------------------------
test("decryptVaultBalancesForOwner calls decryptValues fresh every time and returns actual values", async () => {
  let decryptCalls = 0;
  const sdkOverride = {
    decryption: {
      async decryptValues(inputs) {
        decryptCalls += 1;
        assert.equal(inputs.length, 2);
        return {
          [H_PROTECTED]: decryptCalls === 1 ? 70_000_000n : 77_000_000n,
          [H_AVAILABLE]: decryptCalls === 1 ? 20_000_000n : 23_000_000n,
        };
      },
    },
  };

  const first = await decryptVaultBalancesForOwner({
    ethereum: makeProvider(),
    vaultAddress: VAULT,
    ownerAddress: OWNER,
    sdkOverride,
  });
  assert.equal(first.protectedRaw, 70_000_000n);
  assert.equal(first.availableRaw, 20_000_000n);

  const second = await decryptVaultBalancesForOwner({
    ethereum: makeProvider(),
    vaultAddress: VAULT,
    ownerAddress: OWNER,
    sdkOverride,
  });
  assert.equal(decryptCalls, 2);
  assert.equal(second.protectedRaw, 77_000_000n);
  assert.equal(second.availableRaw, 23_000_000n);
});

test("rejected signature and relayer failure propagate without returning plaintext", async () => {
  const rejectedSdk = {
    decryption: {
      async decryptValues() {
        const err = new Error("User rejected the request.");
        err.code = 4001;
        throw err;
      },
    },
  };
  await assert.rejects(
    () =>
      decryptVaultBalancesForOwner({
        ethereum: makeProvider(),
        vaultAddress: VAULT,
        ownerAddress: OWNER,
        sdkOverride: rejectedSdk,
      }),
    /rejected/i,
  );

  const relayerDownSdk = {
    decryption: {
      async decryptValues() {
        throw new Error("RELAYER: 503 Service Unavailable");
      },
    },
  };
  await assert.rejects(
    () =>
      decryptOwnerCusdcBalance({
        ethereum: makeProvider(),
        ownerAddress: OWNER,
        tokenAddress: CUSDC_MOCK_ADDRESS,
        sdkOverride: relayerDownSdk,
      }),
    /RELAYER/,
  );
});

// ---------------------------------------------------------------------------
// 5. UI & hook clear-on-hide guarantees (Dashboard, Deposit, Withdraw, Beneficiary)
// ---------------------------------------------------------------------------
test("useConfidentialBalance clears plaintext on Hide and never restores cached React balances", () => {
  const src = fs.readFileSync(path.join(SRC_ROOT, "hooks/useConfidentialBalance.ts"), "utf8");
  // Inside toggleVisibility, hiding must clear balances back to null and status to encrypted
  const toggleSection = src.slice(src.indexOf("const toggleVisibility"));
  assert.match(toggleSection, /if\s*\(status === "decrypted"\)/);
  assert.match(toggleSection, /setBalances\(null\)/);
  assert.match(toggleSection, /setHidden\(true\)/);
  assert.doesNotMatch(toggleSection, /else if \(status === "hidden" && balances\)/);
  // Errors must always wipe balances
  const catchSection = src.slice(src.indexOf("} catch (err) {"), src.indexOf("const toggleVisibility"));
  assert.match(catchSection, /setBalances\(null\)/);
  assert.match(catchSection, /setHidden\(true\)/);
});

test("Dashboard, Deposit, Withdraw, and Beneficiary interfaces all clear plaintext on hide/error", () => {
  const depositSrc = fs.readFileSync(path.join(SRC_ROOT, "pages/app/DepositPage.tsx"), "utf8");
  const withdrawSrc = fs.readFileSync(path.join(SRC_ROOT, "pages/app/WithdrawPage.tsx"), "utf8");
  const panelSrc = fs.readFileSync(
    path.join(SRC_ROOT, "components/dashboard/ConfidentialBalancePanel.tsx"),
    "utf8",
  );
  const beneSrc = fs.readFileSync(path.join(SRC_ROOT, "pages/BeneficiaryInspectPage.tsx"), "utf8");

  // Shared hook consumers
  assert.match(depositSrc, /onClick=\{balance\.toggleVisibility\}/);
  assert.match(withdrawSrc, /onClick=\{balance\.toggleVisibility\}/);
  assert.match(panelSrc, /onClick=\{toggleVisibility\}/);

  // Deposit owner cUSDCMock balance clears on hide and error
  const depToggle = depositSrc.slice(
    depositSrc.indexOf("const handleToggleOwnerBalance"),
    depositSrc.indexOf("const refreshOwnerHandle"),
  );
  assert.match(depToggle, /setOwnerBalance\(null\)/);
  assert.match(depToggle, /setOwnerBalanceHidden\(true\)/);
  assert.doesNotMatch(depToggle, /setOwnerBalanceHidden\(\(prev\) => !prev\)/);

  // BeneficiaryInspectPage clears on hide and error
  const beneToggle = beneSrc.slice(
    beneSrc.indexOf("const handleToggleBalance"),
    beneSrc.indexOf("return (", beneSrc.indexOf("const handleToggleBalance")),
  );
  assert.match(beneToggle, /setBalance\(null\)/);
  assert.match(beneToggle, /setBalanceHidden\(true\)/);
  assert.doesNotMatch(beneToggle, /setBalanceHidden\(\(prev\) => !prev\)/);
});
