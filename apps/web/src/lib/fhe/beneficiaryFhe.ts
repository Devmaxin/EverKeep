import { BrowserProvider } from "ethers";
import { ZamaSDK } from "@zama-fhe/sdk";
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

/**
 * Invalidates the cached ZamaSDK client singleton.
 * Must be called immediately on wallet account change, chain change, or disconnect.
 */
export function invalidateFheClient(): void {
  cached = null;
  initPromise = null;
  initKey = null;
}

/**
 * Initializes (or reuses) a ZamaSDK instance strictly bound to BSC Testnet (Chain ID 97)
 * and the active owner account. Prevents concurrent duplicate initializations and avoids
 * stale reuse across account/chain changes.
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
    const provider = new BrowserProvider(ethereum as never);
    const config = createConfig({
      chains: [bscTestnet],
      ethereum: ethereum as never,
      provider,
      relayers: {
        [bscTestnet.id]: web({ offloadEncrypt: "auto" }),
      },
    });
    const sdk = new ZamaSDK(config);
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
