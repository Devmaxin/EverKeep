import { BrowserProvider } from "ethers";
import { MemoryStorage, ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet } from "@zama-fhe/sdk/chains";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { web } from "@zama-fhe/sdk/web";
import { BSC_TESTNET_CHAIN_ID, CONTRACT_SELECTORS } from "../contracts/constants.ts";
import { parseChainId, type EthereumProvider } from "../wallet.ts";

type Hex = `0x${string}`;

export interface PendingProposalOnchainState {
  pendingExists: boolean;
  proposalId: bigint;
  validityHandle: Hex | null;
  beneficiaryCount: number;
}

export interface EncryptedBeneficiaryBpsResult {
  handles: Hex[];
  inputProof: Hex;
}

export interface ValidityProofResult {
  abiEncodedClearValues: Hex;
  decryptionProof: Hex;
  isValid: true;
}

interface CachedClient {
  sdk: ZamaSDK;
  chainId: number;
  ownerAddress: string;
}

let cached: CachedClient | null = null;
let initPromise: Promise<ZamaSDK> | null = null;
let initKey: string | null = null;

export const LEGACY_CREDENTIAL_DB_NAME = "CredentialStore";
export const LEGACY_CREDENTIAL_STORE_NAME = "credentials";
const LEGACY_ZAMA_KEY_PREFIXES = [
  "keypair:",
  "permits:",
  "permits-index:",
  "zama:decrypt:",
] as const;

export function isLegacyZamaCredentialKey(key: unknown): key is string {
  return (
    typeof key === "string" &&
    LEGACY_ZAMA_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

/**
 * Removes legacy @zama-fhe/sdk CredentialStore entries created before Everkeep
 * switched to memory-only storage. Deletes only Zama SDK keys inside the
 * CredentialStore/credentials object store; never removes unrelated databases
 * or application keys. Safe no-op in non-browser environments.
 */
export async function clearLegacyCredentialStore(
  idbFactory?: IDBFactory | null,
): Promise<number> {
  const idb =
    idbFactory !== undefined
      ? idbFactory
      : typeof globalThis !== "undefined" && "indexedDB" in globalThis
        ? globalThis.indexedDB
        : null;
  if (!idb || typeof idb.open !== "function") {
    return 0;
  }

  // Avoid creating an empty CredentialStore database if it does not already exist.
  if (typeof idb.databases === "function") {
    try {
      const existing = await idb.databases();
      const hasLegacyDb = existing.some((db) => db?.name === LEGACY_CREDENTIAL_DB_NAME);
      if (!hasLegacyDb) return 0;
    } catch {
      // Fall through to open() check if databases() is unsupported or blocked.
    }
  }

  return new Promise<number>((resolve) => {
    let settled = false;
    const finish = (count: number) => {
      if (!settled) {
        settled = true;
        resolve(count);
      }
    };

    let createdNew = false;
    let request: IDBOpenDBRequest;
    try {
      request = idb.open(LEGACY_CREDENTIAL_DB_NAME);
    } catch {
      finish(0);
      return;
    }

    request.onupgradeneeded = () => {
      // Database did not exist yet — abort so we never create a spurious store.
      createdNew = true;
      try {
        request.transaction?.abort();
      } catch {
        // Ignore abort errors.
      }
    };

    request.onerror = () => {
      finish(0);
    };

    request.onblocked = () => {
      finish(0);
    };

    request.onsuccess = () => {
      if (createdNew) {
        finish(0);
        return;
      }
      const db = request.result;
      try {
        if (!db.objectStoreNames.contains(LEGACY_CREDENTIAL_STORE_NAME)) {
          db.close();
          finish(0);
          return;
        }
        const tx = db.transaction(LEGACY_CREDENTIAL_STORE_NAME, "readwrite");
        const store = tx.objectStore(LEGACY_CREDENTIAL_STORE_NAME);
        let removed = 0;

        tx.oncomplete = () => {
          db.close();
          finish(removed);
        };
        tx.onerror = () => {
          db.close();
          finish(0);
        };
        tx.onabort = () => {
          db.close();
          finish(0);
        };

        if (typeof store.getAllKeys === "function") {
          const keysReq = store.getAllKeys();
          keysReq.onsuccess = () => {
            const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
            for (const key of keys) {
              if (isLegacyZamaCredentialKey(key)) {
                store.delete(key);
                removed += 1;
              }
            }
          };
          keysReq.onerror = () => {
            // Transaction error/complete handler will finish cleanly.
          };
        } else {
          const cursorReq = store.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) return;
            if (isLegacyZamaCredentialKey(cursor.key)) {
              cursor.delete();
              removed += 1;
            }
            cursor.continue();
          };
        }
      } catch {
        try {
          db.close();
        } catch {
          // Ignore close errors.
        }
        finish(0);
      }
    };
  });
}

function buildMemoryOnlyZamaSdk(ethereum: EthereumProvider): ZamaSDK {
  const provider = new BrowserProvider(ethereum as never);
  const storage = new MemoryStorage();
  const permitStorage = new MemoryStorage();
  const config = createConfig({
    chains: [bscTestnet],
    ethereum: ethereum as never,
    provider,
    storage,
    permitStorage,
    relayers: {
      [bscTestnet.id]: web({ offloadEncrypt: "auto" }),
    },
  });
  return new ZamaSDK(config);
}

/**
 * Invalidates the cached ZamaSDK client singleton and disposes it if present.
 * Must be called immediately on wallet account change, chain change, or disconnect.
 */
export function invalidateFheClient(): void {
  const prev = cached?.sdk;
  cached = null;
  initPromise = null;
  initKey = null;
  try {
    prev?.dispose?.();
  } catch {
    // Ignore disposal errors during invalidation.
  }
}

/**
 * Creates a brand-new, non-cached ZamaSDK instance backed exclusively by fresh
 * MemoryStorage instances for both `storage` and `permitStorage`.
 *
 * Every explicit user decryption must use a fresh client so no previously
 * cached plaintext values, TKMS transport keypairs, or EIP-712 permits can
 * ever bypass wallet authorization or the Zama relayer.
 */
export async function createFreshDecryptionClient(
  ethereum: EthereumProvider,
  ownerAddress: string,
): Promise<ZamaSDK> {
  const normalizedOwner = ownerAddress.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(normalizedOwner)) {
    throw new Error("A valid owner wallet address is required to initialize Zama FHE.");
  }

  const chainRaw = await ethereum.request({ method: "eth_chainId" });
  const chainId = parseChainId(chainRaw);
  if (chainId !== BSC_TESTNET_CHAIN_ID) {
    invalidateFheClient();
    throw new Error("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) before using Zama FHE.");
  }

  await clearLegacyCredentialStore();

  try {
    return buildMemoryOnlyZamaSdk(ethereum);
  } catch (err) {
    throw err instanceof Error
      ? new Error(`Zama FHE SDK initialization failed: ${err.message}`)
      : new Error("Zama FHE SDK initialization failed.");
  }
}

/**
 * Initializes (or reuses) a memory-only ZamaSDK instance strictly bound to
 * BSC Testnet (Chain ID 97) and the active owner account for encryption and
 * public-validity-proof operations.
 */
export async function getBeneficiaryFheClient(
  ethereum: EthereumProvider,
  ownerAddress: string,
): Promise<ZamaSDK> {
  const normalizedOwner = ownerAddress.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(normalizedOwner)) {
    throw new Error("A valid owner wallet address is required to initialize Zama FHE.");
  }

  const chainRaw = await ethereum.request({ method: "eth_chainId" });
  const chainId = parseChainId(chainRaw);
  if (chainId !== BSC_TESTNET_CHAIN_ID) {
    invalidateFheClient();
    throw new Error("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) before using Zama FHE.");
  }

  if (cached && cached.chainId === chainId && cached.ownerAddress === normalizedOwner) {
    return cached.sdk;
  }

  const nextKey = `${chainId}:${normalizedOwner}`;
  if (initPromise && initKey === nextKey) {
    return initPromise;
  }

  invalidateFheClient();
  initKey = nextKey;
  initPromise = (async () => {
    await clearLegacyCredentialStore();
    const sdk = buildMemoryOnlyZamaSdk(ethereum);
    cached = { sdk, chainId, ownerAddress: normalizedOwner };
    return sdk;
  })();

  try {
    return await initPromise;
  } catch (err) {
    invalidateFheClient();
    throw err instanceof Error
      ? new Error(`Zama FHE SDK initialization failed: ${err.message}`)
      : new Error("Zama FHE SDK initialization failed.");
  }
}

/**
 * Encrypts integer BPS allocations as externalEuint16 values bound to
 * (vaultAddress, ownerAddress). Plaintext values are never logged or sent to the backend.
 */
export async function encryptBeneficiaryBps(params: {
  ethereum: EthereumProvider;
  vaultAddress: string;
  ownerAddress: string;
  bpsValues: number[];
  sdkOverride?: {
    encrypt(input: {
      values: Array<{ value: bigint; type: "euint16" }>;
      contractAddress: Hex;
      userAddress: Hex;
    }): Promise<{ encryptedValues: string[]; inputProof: string }>;
  };
}): Promise<EncryptedBeneficiaryBpsResult> {
  const vault = params.vaultAddress.trim().toLowerCase();
  const owner = params.ownerAddress.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(vault) || !/^0x[0-9a-f]{40}$/.test(owner)) {
    throw new Error("Invalid vault or owner address for FHE encryption.");
  }

  const chainRaw = await params.ethereum.request({ method: "eth_chainId" });
  if (parseChainId(chainRaw) !== BSC_TESTNET_CHAIN_ID) {
    invalidateFheClient();
    throw new Error("Wrong network: switch MetaMask to BNB Smart Chain Testnet (Chain ID 97).");
  }

  const sdk = params.sdkOverride ?? (await getBeneficiaryFheClient(params.ethereum, owner));
  const result = await sdk.encrypt({
    values: params.bpsValues.map((bps) => ({ value: BigInt(bps), type: "euint16" as const })),
    contractAddress: vault as Hex,
    userAddress: owner as Hex,
  });

  if (!Array.isArray(result.encryptedValues) || result.encryptedValues.length !== params.bpsValues.length) {
    throw new Error("Zama SDK returned an unexpected number of encrypted allocation handles.");
  }
  if (typeof result.inputProof !== "string" || !/^0x[0-9a-fA-F]+$/.test(result.inputProof) || result.inputProof.length <= 2) {
    throw new Error("Zama SDK did not return a valid input proof.");
  }

  return {
    handles: result.encryptedValues.map((h) => h as Hex),
    inputProof: result.inputProof as Hex,
  };
}

/**
 * Requests KMS public decryption of FamilyVault._pending.validity (which is marked
 * FHE.makePubliclyDecryptable on-chain). Requires NO owner EIP-712 signature.
 * Strictly fails if the decrypted boolean is false or proof material is missing.
 */
export async function fetchPendingValidityProof(params: {
  ethereum: EthereumProvider;
  ownerAddress: string;
  validityHandle: string;
  sdkOverride?: {
    decryption: {
      decryptPublicValues(
        handles: Hex[],
        options?: { proof?: true },
      ): Promise<{
        clearValues: Record<string, unknown>;
        abiEncodedClearValues: string;
        decryptionProof: string;
      }>;
    };
  };
}): Promise<ValidityProofResult> {
  const handle = params.validityHandle.trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(handle) || /^0x0+$/.test(handle)) {
    throw new Error("Pending validity handle is missing or empty.");
  }

  const sdk = params.sdkOverride ?? (await getBeneficiaryFheClient(params.ethereum, params.ownerAddress));
  const res = await sdk.decryption.decryptPublicValues([handle as Hex], { proof: true });

  const clearMap = res?.clearValues as Record<string, unknown> | undefined;
  const clearVal = clearMap?.[handle] ?? clearMap?.[params.validityHandle];
  if (clearVal !== true) {
    throw new Error("On-chain beneficiary allocations failed encrypted validity verification (must all be > 0 and sum to 10,000 BPS).");
  }

  if (typeof res.abiEncodedClearValues !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(res.abiEncodedClearValues)) {
    throw new Error("KMS response is missing valid ABI-encoded cleartext.");
  }
  if (typeof res.decryptionProof !== "string" || !/^0x[0-9a-fA-F]+$/.test(res.decryptionProof) || res.decryptionProof.length <= 2) {
    throw new Error("KMS response is missing a decryption proof.");
  }

  return {
    abiEncodedClearValues: res.abiEncodedClearValues as Hex,
    decryptionProof: res.decryptionProof as Hex,
    isValid: true,
  };
}

/**
 * Reads authoritative pending proposal state directly from FamilyVault on Chain 97.
 * Never trusts React state for pending proposal recovery.
 */
export async function readPendingProposalState(
  provider: EthereumProvider,
  vaultAddress: string,
): Promise<PendingProposalOnchainState> {
  const vault = vaultAddress.trim().toLowerCase();
  const [existsRaw, idRaw, handleRaw, countRaw] = await Promise.all([
    provider.request({ method: "eth_call", params: [{ to: vault, data: CONTRACT_SELECTORS.pendingExists }, "latest"] }),
    provider.request({ method: "eth_call", params: [{ to: vault, data: CONTRACT_SELECTORS.proposalId }, "latest"] }),
    provider.request({ method: "eth_call", params: [{ to: vault, data: CONTRACT_SELECTORS.pendingValidityHandle }, "latest"] }),
    provider.request({ method: "eth_call", params: [{ to: vault, data: CONTRACT_SELECTORS.beneficiaryCount }, "latest"] }),
  ]);

  const pendingExists = typeof existsRaw === "string" && BigInt(existsRaw) === 1n;
  const proposalId = typeof idRaw === "string" && /^0x[0-9a-fA-F]+$/.test(idRaw) ? BigInt(idRaw) : 0n;
  const validityHandle =
    typeof handleRaw === "string" && /^0x[0-9a-fA-F]{64}$/.test(handleRaw) && !/^0x0+$/.test(handleRaw)
      ? (handleRaw.toLowerCase() as Hex)
      : null;
  const beneficiaryCount = typeof countRaw === "string" && /^0x[0-9a-fA-F]+$/.test(countRaw) ? Number(BigInt(countRaw)) : 0;

  return { pendingExists, proposalId, validityHandle, beneficiaryCount };
}
