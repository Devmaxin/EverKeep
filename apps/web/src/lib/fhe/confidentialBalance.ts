import {
  BSC_TESTNET_CHAIN_ID,
  CONTRACT_SELECTORS,
  CUSDC_MOCK_ADDRESS,
  CUSDC_MOCK_DECIMALS,
  ZERO_ADDRESS,
} from "../contracts/constants.ts";
import { MAX_EUINT64 } from "../contracts/abiEncoding.ts";
import { normalizeAddress, parseChainId, type EthereumProvider } from "../wallet.ts";
import { getActiveWalletProvider } from "../walletConnect.ts";
import {
  clearLegacyCredentialStore,
  createFreshDecryptionClient,
  getBeneficiaryFheClient,
  invalidateFheClient,
} from "./beneficiaryFhe.ts";

type Hex = `0x${string}`;

export const ZERO_HANDLE: Hex = "0x0000000000000000000000000000000000000000000000000000000000000000";

export type ConfidentialBalanceStatus =
  | "unavailable"
  | "encrypted"
  | "decrypting"
  | "decrypted"
  | "failed"
  | "relayer_unavailable"
  | "unauthorized"
  | "hidden";

export interface DecryptedVaultBalances {
  protectedRaw: bigint;
  availableRaw: bigint;
  decimals: number;
}

export interface DecryptedOwnerTokenBalance {
  balanceRaw: bigint;
  decimals: number;
  handle: Hex;
}

export interface ConfidentialBalanceDecryptor {
  isAvailable: () => boolean;
  decryptForOwner: (params: {
    vaultAddress: string;
    ownerAddress: string;
    signal?: AbortSignal;
  }) => Promise<DecryptedVaultBalances>;
}

export interface OwnerCusdcHandleState {
  handle: Hex;
  isZero: boolean;
}

export interface VaultBalanceHandlesState {
  protectedHandle: Hex;
  availableHandle: Hex;
}

export interface EncryptedDepositAmountResult {
  handle: Hex;
  inputProof: Hex;
}

export interface EncryptDepositSdkLike {
  encrypt(input: {
    values: Array<{ value: bigint; type: "euint64" }>;
    contractAddress: Hex;
    userAddress: Hex;
  }): Promise<{ encryptedValues: readonly string[]; inputProof: string }>;
}

export interface DecryptValuesSdkLike {
  decryption: {
    decryptValues(
      encryptedInput: Array<{ encryptedValue: Hex; contractAddress: Hex }>,
      options?: { signal?: AbortSignal },
    ): Promise<Record<string, unknown>>;
  };
  dispose?: () => void;
}

/**
 * Formats a uint64 raw token balance (6 decimals for cUSDCMock) for memory-only display.
 * Never persisted, logged, or sent to any backend endpoint.
 */
export function formatConfidentialAmount(raw: bigint, decimals = CUSDC_MOCK_DECIMALS): string {
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = (abs % base).toString().padStart(decimals, "0").slice(0, 2);
  return `${negative ? "-" : ""}${whole.toLocaleString("en-US")}.${frac}`;
}

export function maskBalanceValue(): string {
  return "••••••";
}

function isZeroHandleHex(handle: string): boolean {
  return /^0x0{64}$/i.test(handle);
}

function isValidBytes32Hex(value: unknown): value is Hex {
  return typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value);
}

function encodeAddressWord(address: string): string {
  const clean = address.trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(clean)) {
    throw new Error("Invalid Ethereum wallet address.");
  }
  return clean.padStart(64, "0");
}

function parseClearUint64(raw: unknown, handle: Hex): bigint {
  if (isZeroHandleHex(handle) && raw === undefined) return 0n;
  if (typeof raw === "bigint") {
    if (raw < 0n) throw new Error("Decrypted balance cannot be negative.");
    return raw;
  }
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) {
    return BigInt(raw);
  }
  if (typeof raw === "string" && /^\d+$/.test(raw)) {
    return BigInt(raw);
  }
  throw new Error("Zama decryption did not return a valid balance integer.");
}

async function assertChain97AndOwner(
  ethereum: EthereumProvider,
  ownerAddress: string,
): Promise<string> {
  const normalizedOwner = normalizeAddress(ownerAddress);
  if (!normalizedOwner || normalizedOwner === ZERO_ADDRESS) {
    throw new Error("A valid owner wallet address is required.");
  }

  const chainRaw = await ethereum.request({ method: "eth_chainId" });
  const chainId = parseChainId(chainRaw);
  if (chainId !== BSC_TESTNET_CHAIN_ID) {
    invalidateFheClient();
    throw new Error("CHAIN_MISMATCH: Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97).");
  }

  const accountsRaw = await ethereum.request({ method: "eth_accounts" });
  const accounts = Array.isArray(accountsRaw)
    ? accountsRaw.map(normalizeAddress).filter((a): a is string => a !== null)
    : [];
  if (accounts.length === 0) {
    throw new Error("UNAUTHORIZED: No authorized MetaMask account detected.");
  }
  if (accounts[0] !== normalizedOwner) {
    invalidateFheClient();
    throw new Error("UNAUTHORIZED: Connected MetaMask account does not match the vault owner.");
  }

  return normalizedOwner;
}

/**
 * Reads the owner's encrypted cUSDCMock ERC-7984 balance handle on-chain (read-only).
 * Never exposes any plaintext balance.
 */
export async function readOwnerCusdcBalanceHandle(
  provider: EthereumProvider,
  ownerAddress: string,
  tokenAddress: string = CUSDC_MOCK_ADDRESS,
): Promise<OwnerCusdcHandleState> {
  const owner = normalizeAddress(ownerAddress);
  const token = normalizeAddress(tokenAddress);
  if (!owner || !token || token === ZERO_ADDRESS) {
    throw new Error("Invalid owner or cUSDCMock address.");
  }

  const raw = await provider.request({
    method: "eth_call",
    params: [
      { to: token, data: `${CONTRACT_SELECTORS.confidentialBalanceOf}${encodeAddressWord(owner)}` },
      "latest",
    ],
  });

  if (!isValidBytes32Hex(raw)) {
    throw new Error("Failed to read encrypted cUSDCMock balance handle.");
  }
  const handle = raw.toLowerCase() as Hex;
  return { handle, isZero: isZeroHandleHex(handle) };
}

/**
 * Reads FamilyVault's encrypted protectedHandle() and availableHandle() on-chain (read-only).
 */
export async function readVaultBalanceHandles(
  provider: EthereumProvider,
  vaultAddress: string,
): Promise<VaultBalanceHandlesState> {
  const vault = normalizeAddress(vaultAddress);
  if (!vault || vault === ZERO_ADDRESS) {
    throw new Error("Invalid FamilyVault address.");
  }

  const [protectedRaw, availableRaw] = await Promise.all([
    provider.request({
      method: "eth_call",
      params: [{ to: vault, data: CONTRACT_SELECTORS.protectedHandle }, "latest"],
    }),
    provider.request({
      method: "eth_call",
      params: [{ to: vault, data: CONTRACT_SELECTORS.availableHandle }, "latest"],
    }),
  ]);

  if (!isValidBytes32Hex(protectedRaw) || !isValidBytes32Hex(availableRaw)) {
    throw new Error("Failed to read encrypted FamilyVault balance handles.");
  }

  return {
    protectedHandle: protectedRaw.toLowerCase() as Hex,
    availableHandle: availableRaw.toLowerCase() as Hex,
  };
}

/**
 * Encrypts a uint64 deposit amount as externalEuint64 bound to (cUSDCMock, ownerAddress)
 * using @zama-fhe/sdk@3.10.0. Plaintext amounts stay strictly in browser memory.
 */
export async function encryptDepositAmount(params: {
  ethereum: EthereumProvider;
  ownerAddress: string;
  amountRaw: bigint;
  tokenAddress?: string;
  sdkOverride?: EncryptDepositSdkLike;
}): Promise<EncryptedDepositAmountResult> {
  if (params.amountRaw <= 0n || params.amountRaw > MAX_EUINT64) {
    throw new Error("Deposit amount must be a positive uint64 integer.");
  }
  const token = normalizeAddress(params.tokenAddress ?? CUSDC_MOCK_ADDRESS);
  if (!token || token === ZERO_ADDRESS) {
    throw new Error("Invalid confidential token address.");
  }

  const owner = await assertChain97AndOwner(params.ethereum, params.ownerAddress);
  const sdk = params.sdkOverride ?? (await getBeneficiaryFheClient(params.ethereum, owner));

  const result = await sdk.encrypt({
    values: [{ value: params.amountRaw, type: "euint64" }],
    contractAddress: token as Hex,
    userAddress: owner as Hex,
  });

  if (!Array.isArray(result.encryptedValues) || result.encryptedValues.length !== 1) {
    throw new Error("Zama SDK returned an unexpected number of encrypted deposit handles.");
  }
  const handle = result.encryptedValues[0];
  if (!isValidBytes32Hex(handle)) {
    throw new Error("Zama SDK returned an invalid encrypted deposit handle.");
  }
  if (typeof result.inputProof !== "string" || !/^0x[0-9a-fA-F]+$/.test(result.inputProof) || result.inputProof.length <= 2) {
    throw new Error("Zama SDK did not return a valid deposit input proof.");
  }

  return {
    handle: handle.toLowerCase() as Hex,
    inputProof: result.inputProof as Hex,
  };
}

/**
 * Encrypts a uint64 withdrawal amount as externalEuint64 bound to (vaultAddress, ownerAddress)
 * for FamilyVault.withdrawAvailable(encAmount, inputProof).
 * Plaintext amounts stay strictly in browser memory.
 */
export async function encryptWithdrawalAmount(params: {
  ethereum: EthereumProvider;
  vaultAddress: string;
  ownerAddress: string;
  amountRaw: bigint;
  sdkOverride?: EncryptDepositSdkLike;
}): Promise<EncryptedDepositAmountResult> {
  if (params.amountRaw <= 0n || params.amountRaw > MAX_EUINT64) {
    throw new Error("Withdrawal amount must be a positive uint64 integer.");
  }
  const vault = normalizeAddress(params.vaultAddress);
  if (!vault || vault === ZERO_ADDRESS) {
    throw new Error("Invalid FamilyVault address.");
  }

  const owner = await assertChain97AndOwner(params.ethereum, params.ownerAddress);
  const sdk = params.sdkOverride ?? (await getBeneficiaryFheClient(params.ethereum, owner));

  const result = await sdk.encrypt({
    values: [{ value: params.amountRaw, type: "euint64" }],
    contractAddress: vault as Hex,
    userAddress: owner as Hex,
  });

  if (!Array.isArray(result.encryptedValues) || result.encryptedValues.length !== 1) {
    throw new Error("Zama SDK returned an unexpected number of encrypted withdrawal handles.");
  }
  const handle = result.encryptedValues[0];
  if (!isValidBytes32Hex(handle)) {
    throw new Error("Zama SDK returned an invalid encrypted withdrawal handle.");
  }
  if (typeof result.inputProof !== "string" || !/^0x[0-9a-fA-F]+$/.test(result.inputProof) || result.inputProof.length <= 2) {
    throw new Error("Zama SDK did not return a valid withdrawal input proof.");
  }

  return {
    handle: handle.toLowerCase() as Hex,
    inputProof: result.inputProof as Hex,
  };
}

/**
 * Performs a fresh, owner-authorized client-side EIP-712 user decryption of
 * FamilyVault's protectedHandle() and availableHandle() via @zama-fhe/sdk@3.10.0.
 *
 * Uses a brand-new memory-only ZamaSDK instance per call (no IndexedDB storage,
 * no reused permits, no reused TKMS keypair, no cached plaintext values) so every
 * explicit decrypt prompts MetaMask `eth_signTypedData_v4` and calls Zama's
 * relayer directly. Zero plaintext balances are ever sent to the backend.
 */
export async function decryptVaultBalancesForOwner(params: {
  ethereum: EthereumProvider;
  vaultAddress: string;
  ownerAddress: string;
  signal?: AbortSignal;
  sdkOverride?: DecryptValuesSdkLike;
}): Promise<DecryptedVaultBalances> {
  const vault = normalizeAddress(params.vaultAddress);
  if (!vault || vault === ZERO_ADDRESS) {
    throw new Error("Invalid FamilyVault address.");
  }

  const owner = await assertChain97AndOwner(params.ethereum, params.ownerAddress);
  const { protectedHandle, availableHandle } = await readVaultBalanceHandles(params.ethereum, vault);

  if (isZeroHandleHex(protectedHandle) && isZeroHandleHex(availableHandle)) {
    return { protectedRaw: 0n, availableRaw: 0n, decimals: CUSDC_MOCK_DECIMALS };
  }

  await clearLegacyCredentialStore();
  const isFreshClient = !params.sdkOverride;
  const sdk = params.sdkOverride ?? (await createFreshDecryptionClient(params.ethereum, owner));
  let decrypted: Record<string, unknown>;
  try {
    decrypted = await sdk.decryption.decryptValues(
      [
        { encryptedValue: protectedHandle, contractAddress: vault as Hex },
        { encryptedValue: availableHandle, contractAddress: vault as Hex },
      ],
      params.signal ? { signal: params.signal } : undefined,
    );
  } finally {
    if (isFreshClient) {
      try {
        sdk.dispose?.();
      } catch {
        // Ignore disposal errors.
      }
    }
  }

  const decryptedMap = decrypted as Record<string, unknown>;
  const protectedRaw = parseClearUint64(
    decryptedMap[protectedHandle] ?? decryptedMap[protectedHandle.toLowerCase()],
    protectedHandle,
  );
  const availableRaw = parseClearUint64(
    decryptedMap[availableHandle] ?? decryptedMap[availableHandle.toLowerCase()],
    availableHandle,
  );

  return {
    protectedRaw,
    availableRaw,
    decimals: CUSDC_MOCK_DECIMALS,
  };
}

/**
 * Performs a fresh, owner-authorized client-side EIP-712 user decryption of the
 * owner's spendable cUSDCMock ERC-7984 balance handle via @zama-fhe/sdk@3.10.0.
 *
 * Uses a brand-new memory-only ZamaSDK instance per call so cached permits,
 * keypairs, or plaintext values never bypass wallet authorization.
 */
export async function decryptOwnerCusdcBalance(params: {
  ethereum: EthereumProvider;
  ownerAddress: string;
  tokenAddress?: string;
  signal?: AbortSignal;
  sdkOverride?: DecryptValuesSdkLike;
}): Promise<DecryptedOwnerTokenBalance> {
  const token = normalizeAddress(params.tokenAddress ?? CUSDC_MOCK_ADDRESS);
  if (!token || token === ZERO_ADDRESS) {
    throw new Error("Invalid cUSDCMock token address.");
  }

  const owner = await assertChain97AndOwner(params.ethereum, params.ownerAddress);
  const { handle, isZero } = await readOwnerCusdcBalanceHandle(params.ethereum, owner, token);

  if (isZero) {
    return { balanceRaw: 0n, decimals: CUSDC_MOCK_DECIMALS, handle };
  }

  await clearLegacyCredentialStore();
  const isFreshClient = !params.sdkOverride;
  const sdk = params.sdkOverride ?? (await createFreshDecryptionClient(params.ethereum, owner));
  let decrypted: Record<string, unknown>;
  try {
    decrypted = await sdk.decryption.decryptValues(
      [{ encryptedValue: handle, contractAddress: token as Hex }],
      params.signal ? { signal: params.signal } : undefined,
    );
  } finally {
    if (isFreshClient) {
      try {
        sdk.dispose?.();
      } catch {
        // Ignore disposal errors.
      }
    }
  }

  const decryptedMap = decrypted as Record<string, unknown>;
  const balanceRaw = parseClearUint64(
    decryptedMap[handle] ?? decryptedMap[handle.toLowerCase()],
    handle,
  );

  return {
    balanceRaw,
    decimals: CUSDC_MOCK_DECIMALS,
    handle,
  };
}

/**
 * Creates a client-side confidential balance decryptor backed by @zama-fhe/sdk@3.10.0.
 * Uses the injected browser wallet provider when available; reports unavailable cleanly
 * in non-browser/SSR environments or when no wallet provider is detected.
 */
export function createBalanceDecryptor(options: {
  getProvider?: () => EthereumProvider | null;
  sdkOverride?: DecryptValuesSdkLike;
} = {}): ConfidentialBalanceDecryptor {
  const resolveProvider = options.getProvider ?? getActiveWalletProvider;
  return {
    isAvailable: () => resolveProvider() !== null,
    decryptForOwner: async ({ vaultAddress, ownerAddress, signal }) => {
      const ethereum = resolveProvider();
      if (!ethereum) {
        throw new Error("WALLET_UNAVAILABLE: Connect MetaMask on Chain ID 97 to decrypt balances.");
      }
      return decryptVaultBalancesForOwner({
        ethereum,
        vaultAddress,
        ownerAddress,
        signal,
        sdkOverride: options.sdkOverride,
      });
    },
  };
}

export const defaultBalanceDecryptor: ConfidentialBalanceDecryptor = createBalanceDecryptor();
