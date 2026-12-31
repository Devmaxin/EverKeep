import { keccak_256 } from "@noble/hashes/sha3";
import { decodeAddressArray, type RpcLog } from "./rpc";

const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

export function eventTopic0(signature: string): string {
  return "0x" + bytesToHex(keccak_256(encoder.encode(signature)));
}

function topicToAddress(topic: string | undefined): string {
  if (!topic || !/^0x[0-9a-fA-F]{64}$/.test(topic)) throw new Error("Malformed indexed address topic");
  return ("0x" + topic.slice(26)).toLowerCase();
}

function topicToUint(topic: string | undefined): bigint {
  if (!topic || !/^0x[0-9a-fA-F]{64}$/.test(topic)) throw new Error("Malformed indexed uint topic");
  return BigInt(topic);
}

function wordHex(data: string, idx: number): string {
  const clean = data.startsWith("0x") ? data.slice(2) : data;
  const start = idx * 64;
  if (clean.length < start + 64) throw new Error(`Missing ABI word ${idx}`);
  return clean.slice(start, start + 64);
}

function wordUint(data: string, idx: number): bigint {
  return BigInt("0x" + wordHex(data, idx));
}

function wordBool(data: string, idx: number): boolean {
  const v = wordUint(data, idx);
  if (v !== 0n && v !== 1n) throw new Error("Malformed ABI bool word");
  return v === 1n;
}

export const PAUSE_FLAG_TOPICS: Record<string, "deposits" | "withdrawals" | "succession"> = {
  [eventTopic0("DEPOSITS")]: "deposits",
  [eventTopic0("WITHDRAWALS")]: "withdrawals",
  [eventTopic0("SUCCESSION")]: "succession",
};

export const TOPICS = Object.freeze({
  VaultCreated: eventTopic0("VaultCreated(address,address,uint256)"),
  VaultActivated: eventTopic0("VaultActivated(uint256,uint256,uint256)"),
  DepositAccepted: eventTopic0("DepositAccepted(address)"),
  // Explicitly excluded from indexing per Stage 2 Option A decision:
  DirectDepositsReconciled: eventTopic0("DirectDepositsReconciled(uint256)"),
  AvailableWithdrawn: eventTopic0("AvailableWithdrawn(uint256)"),
  ReserveUpdated: eventTopic0("ReserveUpdated(uint16)"),
  ScheduleUpdated: eventTopic0("ScheduleUpdated(uint256,uint256,uint256)"),
  PauseFlagUpdated: eventTopic0("PauseFlagUpdated(bytes32,bool)"),
  CheckedIn: eventTopic0("CheckedIn(uint256,uint256,bool)"),
  BeneficiariesProposed: eventTopic0("BeneficiariesProposed(uint64,uint256)"),
  BeneficiariesConfirmed: eventTopic0("BeneficiariesConfirmed(uint64,uint256,address[])"),
  SuccessionExecuted: eventTopic0("SuccessionExecuted(uint256,uint256,address)"),
});

export interface DecodedEvent {
  eventName:
    | "VaultCreated"
    | "VaultActivated"
    | "DepositAccepted"
    | "AvailableWithdrawn"
    | "ReserveUpdated"
    | "ScheduleUpdated"
    | "PauseFlagUpdated"
    | "CheckedIn"
    | "BeneficiariesProposed"
    | "BeneficiariesConfirmed"
    | "SuccessionExecuted";
  /** Strict allowlisted JSON payload — zero amounts, balances, allocation BPS, or handles. */
  payloadSanitized: Record<string, unknown>;
}

/**
 * Decodes a VaultFactory or FamilyVault log using the exact ABI signatures from
 * `contracts/interfaces/IVaultFactory.sol` and `contracts/interfaces/IFamilyVault.sol`.
 * Returns `null` for excluded (`DirectDepositsReconciled`) or unknown topics.
 * Throws on malformed payloads for recognized event topics.
 */
export function decodeContractLog(log: RpcLog): DecodedEvent | null {
  const topic0 = log.topics[0]?.toLowerCase();
  if (!topic0) return null;

  if (topic0 === TOPICS.DirectDepositsReconciled) {
    return null;
  }

  const vault = log.address.toLowerCase();

  switch (topic0) {
    case TOPICS.VaultCreated: {
      if (log.topics.length < 4) throw new Error("Invalid VaultCreated topics");
      return {
        eventName: "VaultCreated",
        payloadSanitized: {
          eventName: "VaultCreated",
          owner: topicToAddress(log.topics[1]),
          vault: topicToAddress(log.topics[2]),
          vaultIndex: topicToUint(log.topics[3]).toString(),
        },
      };
    }

    case TOPICS.VaultActivated: {
      return {
        eventName: "VaultActivated",
        payloadSanitized: {
          eventName: "VaultActivated",
          vault,
          timestamp: Number(wordUint(log.data, 0)),
          deadlineAt: Number(wordUint(log.data, 1)),
          count: Number(wordUint(log.data, 2)),
        },
      };
    }

    case TOPICS.DepositAccepted: {
      if (log.topics.length < 2) throw new Error("Invalid DepositAccepted topics");
      return {
        eventName: "DepositAccepted",
        payloadSanitized: {
          eventName: "DepositAccepted",
          vault,
          sender: topicToAddress(log.topics[1]),
        },
      };
    }

    case TOPICS.AvailableWithdrawn: {
      return {
        eventName: "AvailableWithdrawn",
        payloadSanitized: {
          eventName: "AvailableWithdrawn",
          vault,
          timestamp: Number(wordUint(log.data, 0)),
        },
      };
    }

    case TOPICS.ReserveUpdated: {
      const reserveBps = Number(wordUint(log.data, 0));
      if (reserveBps < 1000 || reserveBps > 9000) throw new Error("Invalid ReserveUpdated reserveBps");
      return {
        eventName: "ReserveUpdated",
        payloadSanitized: {
          eventName: "ReserveUpdated",
          vault,
          reserveBps,
        },
      };
    }

    case TOPICS.ScheduleUpdated: {
      const intervalSeconds = Number(wordUint(log.data, 0));
      const graceSeconds = Number(wordUint(log.data, 1));
      const deadlineAt = Number(wordUint(log.data, 2));
      return {
        eventName: "ScheduleUpdated",
        payloadSanitized: {
          eventName: "ScheduleUpdated",
          vault,
          intervalSeconds,
          graceSeconds,
          deadlineAt,
        },
      };
    }

    case TOPICS.PauseFlagUpdated: {
      if (log.topics.length < 2) throw new Error("Invalid PauseFlagUpdated topics");
      const flagName = PAUSE_FLAG_TOPICS[log.topics[1].toLowerCase()];
      if (!flagName) throw new Error("Unknown PauseFlagUpdated flag topic");
      return {
        eventName: "PauseFlagUpdated",
        payloadSanitized: {
          eventName: "PauseFlagUpdated",
          vault,
          flagName,
          paused: wordBool(log.data, 0),
        },
      };
    }

    case TOPICS.CheckedIn: {
      const timestamp = Number(wordUint(log.data, 0));
      const deadlineAt = Number(wordUint(log.data, 1));
      const viaRelayer = wordBool(log.data, 2);
      return {
        eventName: "CheckedIn",
        payloadSanitized: {
          eventName: "CheckedIn",
          vault,
          timestamp,
          deadlineAt,
          mode: viaRelayer ? "relayed" : "direct",
        },
      };
    }

    case TOPICS.BeneficiariesProposed: {
      if (log.topics.length < 2) throw new Error("Invalid BeneficiariesProposed topics");
      return {
        eventName: "BeneficiariesProposed",
        payloadSanitized: {
          eventName: "BeneficiariesProposed",
          vault,
          proposalId: topicToUint(log.topics[1]).toString(),
          count: Number(wordUint(log.data, 0)),
        },
      };
    }

    case TOPICS.BeneficiariesConfirmed: {
      if (log.topics.length < 2) throw new Error("Invalid BeneficiariesConfirmed topics");
      const proposalId = topicToUint(log.topics[1]).toString();
      const count = Number(wordUint(log.data, 0));
      const wallets = decodeAddressArray(log.data, 1);
      if (count !== wallets.length) {
        throw new Error("BeneficiariesConfirmed count does not match wallets length");
      }
      // Canonical raw event shape required by Stage 2 specification:
      return {
        eventName: "BeneficiariesConfirmed",
        payloadSanitized: {
          eventName: "BeneficiariesConfirmed",
          vault,
          proposalId,
          count,
          wallets,
        },
      };
    }

    case TOPICS.SuccessionExecuted: {
      if (log.topics.length < 2) throw new Error("Invalid SuccessionExecuted topics");
      return {
        eventName: "SuccessionExecuted",
        payloadSanitized: {
          eventName: "SuccessionExecuted",
          vault,
          recipientCount: Number(wordUint(log.data, 0)),
          timestamp: Number(wordUint(log.data, 1)),
          executor: topicToAddress(log.topics[1]),
        },
      };
    }

    default:
      return null;
  }
}
