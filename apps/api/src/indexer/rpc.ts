import { keccak_256 } from "@noble/hashes/sha3";
import { EXPECTED_CHAIN_ID } from "../env";

const encoder = new TextEncoder();

export const DEFAULT_RPC_TIMEOUT_MS = 4_000;
export const SYNC_REQUIRED_RPC_CALLS = 13;
export const SYNC_MAX_RPC_CALLS = 15;

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function selector(signature: string): string {
  return "0x" + bytesToHex(keccak_256(encoder.encode(signature)).slice(0, 4));
}

function encodeAddressArg(address: string): string {
  const clean = address.trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(clean)) throw new Error("Invalid address argument");
  return clean.padStart(64, "0");
}

function parseHexQuantity(value: unknown, label: string): bigint {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]+$/.test(value)) {
    throw new Error(`Malformed RPC hex quantity for ${label}`);
  }
  return BigInt(value);
}

function parseHexHash(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(`Malformed RPC hash for ${label}`);
  }
  return value.toLowerCase();
}

function decodeWordHex(dataHex: string, wordIndex: number): string {
  const clean = dataHex.startsWith("0x") ? dataHex.slice(2) : dataHex;
  const start = wordIndex * 64;
  if (clean.length < start + 64 || !/^[0-9a-fA-F]+$/.test(clean.slice(start, start + 64))) {
    throw new Error(`Malformed ABI word at index ${wordIndex}`);
  }
  return clean.slice(start, start + 64);
}

function decodeUintWord(dataHex: string, wordIndex = 0): bigint {
  return BigInt("0x" + decodeWordHex(dataHex, wordIndex));
}

function decodeBoolWord(dataHex: string, wordIndex = 0): boolean {
  const v = decodeUintWord(dataHex, wordIndex);
  if (v !== 0n && v !== 1n) throw new Error("Malformed ABI bool word");
  return v === 1n;
}

function decodeAddressWord(dataHex: string, wordIndex = 0): string {
  const w = decodeWordHex(dataHex, wordIndex);
  return ("0x" + w.slice(24)).toLowerCase();
}

export function decodeAddressArray(dataHex: string, offsetWordIndex = 0): string[] {
  const clean = dataHex.startsWith("0x") ? dataHex.slice(2) : dataHex;
  const byteOffset = Number(decodeUintWord(clean, offsetWordIndex));
  if (!Number.isInteger(byteOffset) || byteOffset < 0 || byteOffset % 32 !== 0) {
    throw new Error("Invalid ABI dynamic array offset");
  }
  const lenWordIdx = byteOffset / 32;
  const length = Number(decodeUintWord(clean, lenWordIdx));
  if (!Number.isInteger(length) || length < 0 || length > 64) {
    throw new Error("Invalid ABI address[] length");
  }
  const out: string[] = [];
  for (let i = 0; i < length; i++) {
    out.push(decodeAddressWord(clean, lenWordIdx + 1 + i));
  }
  return out;
}

export interface RpcBlock {
  number: number;
  hash: string;
  timestamp: number;
}

export interface RpcLog {
  address: string;
  topics: string[];
  data: string;
  transactionHash: string;
  logIndex: number;
  blockNumber: number;
  blockHash: string;
}

export interface RpcTxReceipt {
  transactionHash: string;
  from: string;
  to: string | null;
  blockNumber: number;
  blockHash: string;
  status: number;
  logs: RpcLog[];
}

export interface ConcreteFamilyVaultSnapshot {
  status: "created" | "active" | "executed";
  wallets: string[];
  proposalId: string;
  reserveBps: number;
  intervalSeconds: number;
  graceSeconds: number;
  lastCheckInAt: number;
  deadlineAt: number;
  nonce: string;
  depositsPaused: boolean;
  withdrawalsPaused: boolean;
  successionPaused: boolean;
  pendingExists?: boolean;
}

export class RpcBudgetExceededError extends Error {
  constructor(limit: number) {
    super(`RPC call budget exceeded (max ${limit} calls)`);
    this.name = "RpcBudgetExceededError";
  }
}

export class BscTestnetRpcClient {
  private readonly endpoints: string[];
  private readonly timeoutMs: number;
  private readonly maxCalls: number;
  private readonly fetcher: typeof fetch;
  public callsMade = 0;

  constructor(opts: {
    primaryUrl: string;
    fallbackUrl?: string;
    timeoutMs?: number;
    maxCalls?: number;
    fetcher?: typeof fetch;
  }) {
    this.endpoints = [opts.primaryUrl, opts.fallbackUrl].filter(
      (u): u is string => typeof u === "string" && u.trim().length > 0,
    );
    if (this.endpoints.length === 0) throw new Error("At least one RPC endpoint is required");
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
    this.maxCalls = opts.maxCalls ?? SYNC_MAX_RPC_CALLS;
    this.fetcher = opts.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  }

  async call<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    if (this.callsMade >= this.maxCalls) {
      throw new RpcBudgetExceededError(this.maxCalls);
    }
    this.callsMade += 1;

    let lastErr: unknown = new Error("RPC call failed");
    for (const url of this.endpoints) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const resp = await this.fetcher(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: this.callsMade, method, params }),
          signal: controller.signal,
        });
        if (!resp.ok) {
          lastErr = new Error(`RPC HTTP ${resp.status}`);
          continue;
        }
        const payload = (await resp.json()) as { result?: T; error?: { message?: string } };
        if (!payload || typeof payload !== "object") {
          lastErr = new Error(`Malformed RPC response for ${method}`);
          continue;
        }
        if (payload.error) {
          const msg = typeof payload.error.message === "string" ? payload.error.message : "unknown RPC error";
          lastErr = new Error(`RPC error for ${method}: ${msg}`);
          continue;
        }
        if (!("result" in payload)) {
          lastErr = new Error(`Malformed RPC response for ${method}`);
          continue;
        }
        return payload.result as T;
      } catch (err) {
        lastErr = err;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error("RPC unavailable");
  }

  async assertChain97(): Promise<number> {
    const raw = await this.call<unknown>("eth_chainId", []);
    const chainId = Number(parseHexQuantity(raw, "eth_chainId"));
    if (chainId !== EXPECTED_CHAIN_ID) {
      throw new Error(`RPC chain mismatch: got ${chainId}, expected ${EXPECTED_CHAIN_ID}`);
    }
    return chainId;
  }

  async getBlockNumber(): Promise<number> {
    return Number(parseHexQuantity(await this.call<unknown>("eth_blockNumber", []), "eth_blockNumber"));
  }

  async getBlockByNumber(blockNumber: number): Promise<RpcBlock | null> {
    const tag = "0x" + blockNumber.toString(16);
    const raw = await this.call<Record<string, unknown> | null>("eth_getBlockByNumber", [tag, false]);
    if (raw === null) return null;
    if (typeof raw !== "object") throw new Error("Malformed block payload");
    return {
      number: Number(parseHexQuantity(raw.number, "block.number")),
      hash: parseHexHash(raw.hash, "block.hash"),
      timestamp: Number(parseHexQuantity(raw.timestamp, "block.timestamp")),
    };
  }

  async getLogs(filter: { address: string; fromBlock: number; toBlock: number; topics?: string[][] }): Promise<RpcLog[]> {
    const raw = await this.call<unknown>("eth_getLogs", [
      {
        address: filter.address.toLowerCase(),
        fromBlock: "0x" + filter.fromBlock.toString(16),
        toBlock: "0x" + filter.toBlock.toString(16),
        ...(filter.topics ? { topics: filter.topics } : {}),
      },
    ]);
    if (!Array.isArray(raw)) throw new Error("Malformed eth_getLogs response");
    return raw.map((item) => {
      if (!item || typeof item !== "object") throw new Error("Malformed log entry");
      const l = item as Record<string, unknown>;
      if (typeof l.address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(l.address)) {
        throw new Error("Malformed log address");
      }
      if (!Array.isArray(l.topics) || l.topics.some((t) => typeof t !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(t))) {
        throw new Error("Malformed log topics");
      }
      if (typeof l.data !== "string" || !/^0x[0-9a-fA-F]*$/.test(l.data)) {
        throw new Error("Malformed log data");
      }
      return {
        address: l.address.toLowerCase(),
        topics: (l.topics as string[]).map((t) => t.toLowerCase()),
        data: l.data.toLowerCase(),
        transactionHash: parseHexHash(l.transactionHash, "log.transactionHash"),
        logIndex: Number(parseHexQuantity(l.logIndex, "log.logIndex")),
        blockNumber: Number(parseHexQuantity(l.blockNumber, "log.blockNumber")),
        blockHash: parseHexHash(l.blockHash, "log.blockHash"),
      };
    });
  }

  async getTransactionReceipt(txHash: string): Promise<RpcTxReceipt | null> {
    const raw = await this.call<Record<string, unknown> | null>("eth_getTransactionReceipt", [txHash]);
    if (raw === null) return null;
    if (typeof raw !== "object") throw new Error("Malformed receipt payload");
    const logsRaw = Array.isArray(raw.logs) ? raw.logs : [];
    const logs: RpcLog[] = logsRaw.map((item) => {
      const l = item as Record<string, unknown>;
      return {
        address: String(l.address || "").toLowerCase(),
        topics: Array.isArray(l.topics) ? (l.topics as string[]).map((t) => t.toLowerCase()) : [],
        data: String(l.data || "0x").toLowerCase(),
        transactionHash: parseHexHash(l.transactionHash, "receipt.log.transactionHash"),
        logIndex: Number(parseHexQuantity(l.logIndex, "receipt.log.logIndex")),
        blockNumber: Number(parseHexQuantity(l.blockNumber, "receipt.log.blockNumber")),
        blockHash: parseHexHash(l.blockHash, "receipt.log.blockHash"),
      };
    });
    return {
      transactionHash: parseHexHash(raw.transactionHash, "receipt.transactionHash"),
      from: String(raw.from || "").toLowerCase(),
      to: raw.to ? String(raw.to).toLowerCase() : null,
      blockNumber: Number(parseHexQuantity(raw.blockNumber, "receipt.blockNumber")),
      blockHash: parseHexHash(raw.blockHash, "receipt.blockHash"),
      status: Number(parseHexQuantity(raw.status, "receipt.status")),
      logs,
    };
  }

  async getTransactionCount(address: string, blockTag: "pending" | "latest" = "pending"): Promise<number> {
    const raw = await this.call<unknown>("eth_getTransactionCount", [address.toLowerCase(), blockTag]);
    return Number(parseHexQuantity(raw, "eth_getTransactionCount"));
  }

  async getGasPrice(): Promise<bigint> {
    const raw = await this.call<unknown>("eth_gasPrice", []);
    const price = parseHexQuantity(raw, "eth_gasPrice");
    if (price <= 0n) throw new Error("RPC returned zero gas price");
    return price;
  }

  async sendRawTransaction(rawTxHex: string): Promise<string> {
    if (!/^0x[0-9a-fA-F]+$/.test(rawTxHex)) {
      throw new Error("Malformed raw transaction hex");
    }
    const raw = await this.call<unknown>("eth_sendRawTransaction", [rawTxHex]);
    return parseHexHash(raw, "eth_sendRawTransaction");
  }

  private async ethCall(to: string, data: string, blockTag = "latest"): Promise<string> {
    const res = await this.call<unknown>("eth_call", [{ to: to.toLowerCase(), data }, blockTag]);
    if (typeof res !== "string" || !/^0x[0-9a-fA-F]*$/.test(res) || res.length < 66) {
      throw new Error("Malformed eth_call return data");
    }
    return res.toLowerCase();
  }

  /** Separate lookup used only on POST /api/v1/vaults/register (not repeated on /sync). */
  async readFactoryVaultOf(factoryAddress: string, ownerAddress: string): Promise<string> {
    const data = selector("vaultOf(address)") + encodeAddressArg(ownerAddress);
    return decodeAddressWord(await this.ethCall(factoryAddress, data), 0);
  }

  /**
   * Lightweight authoritative read of `FamilyVault.status()` on Chain 97.
   * Rejects any status outside `0..2` (`created | active | executed`).
   */
  async readFamilyVaultStatus(
    vaultAddress: string,
    blockTag = "latest",
  ): Promise<"created" | "active" | "executed"> {
    const statusRaw = decodeUintWord(await this.ethCall(vaultAddress, selector("status()"), blockTag), 0);
    const statusMap = ["created", "active", "executed"] as const;
    if (statusRaw < 0n || statusRaw > 2n) throw new Error("Invalid FamilyVault status enum");
    return statusMap[Number(statusRaw)];
  }

  /**
   * Concrete `FamilyVault` ABI sync reads (11 required calls, NO redundant beneficiaryCount(),
   * NO Multicall assumed). Combined with eth_blockNumber + eth_getBlockByNumber = 13 required calls.
   * Optional `deadline()` / `pendingExists()` bring the maximum to 15 calls.
   */
  async readConcreteFamilyVault(
    vaultAddress: string,
    blockTag: string,
    opts: { includeOptional?: boolean } = {},
  ): Promise<ConcreteFamilyVaultSnapshot> {
    const statusRaw = decodeUintWord(await this.ethCall(vaultAddress, selector("status()"), blockTag), 0);
    const statusMap = ["created", "active", "executed"] as const;
    if (statusRaw < 0n || statusRaw > 2n) throw new Error("Invalid FamilyVault status enum");

    const wallets = decodeAddressArray(await this.ethCall(vaultAddress, selector("getBeneficiaries()"), blockTag), 0);
    const proposalId = decodeUintWord(await this.ethCall(vaultAddress, selector("proposalId()"), blockTag), 0).toString();
    const reserveBps = Number(decodeUintWord(await this.ethCall(vaultAddress, selector("reserveBps()"), blockTag), 0));
    const intervalSeconds = Number(
      decodeUintWord(await this.ethCall(vaultAddress, selector("intervalSeconds()"), blockTag), 0),
    );
    const graceSeconds = Number(
      decodeUintWord(await this.ethCall(vaultAddress, selector("graceSeconds()"), blockTag), 0),
    );
    const lastCheckInAt = Number(
      decodeUintWord(await this.ethCall(vaultAddress, selector("lastCheckIn()"), blockTag), 0),
    );
    const nonce = decodeUintWord(await this.ethCall(vaultAddress, selector("nonce()"), blockTag), 0).toString();
    const depositsPaused = decodeBoolWord(await this.ethCall(vaultAddress, selector("depositsPaused()"), blockTag), 0);
    const withdrawalsPaused = decodeBoolWord(
      await this.ethCall(vaultAddress, selector("withdrawalsPaused()"), blockTag),
      0,
    );
    const successionPaused = decodeBoolWord(
      await this.ethCall(vaultAddress, selector("successionPaused()"), blockTag),
      0,
    );

    let deadlineAt = lastCheckInAt + intervalSeconds + graceSeconds;
    let pendingExists: boolean | undefined;

    if (opts.includeOptional) {
      deadlineAt = Number(decodeUintWord(await this.ethCall(vaultAddress, selector("deadline()"), blockTag), 0));
      pendingExists = decodeBoolWord(await this.ethCall(vaultAddress, selector("pendingExists()"), blockTag), 0);
    }

    return {
      status: statusMap[Number(statusRaw)],
      wallets,
      proposalId,
      reserveBps,
      intervalSeconds,
      graceSeconds,
      lastCheckInAt,
      deadlineAt,
      nonce,
      depositsPaused,
      withdrawalsPaused,
      successionPaused,
      ...(pendingExists !== undefined ? { pendingExists } : {}),
    };
  }
}
