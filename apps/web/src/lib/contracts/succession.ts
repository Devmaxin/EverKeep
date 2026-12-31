import { CONTRACT_SELECTORS } from "./constants.ts";
import { normalizeAddress, type EthereumProvider } from "../wallet.ts";

export interface SuccessionOnchainState {
  status: number; // 0 = Created, 1 = Active, 2 = Executed
  deadline: number;
  successionPaused: boolean;
  beneficiaryCount: number;
}

export type SuccessionEligibility =
  | "created"
  | "not_eligible"
  | "paused"
  | "no_beneficiaries"
  | "eligible"
  | "executed";

export function deriveSuccessionEligibility(
  state: SuccessionOnchainState,
  nowSeconds = Math.floor(Date.now() / 1000),
): SuccessionEligibility {
  if (state.status === 2) return "executed";
  if (state.status !== 1) return "created";
  if (state.successionPaused) return "paused";
  if (state.beneficiaryCount <= 0) return "no_beneficiaries";
  if (nowSeconds < state.deadline) return "not_eligible";
  return "eligible";
}

export async function readSuccessionOnchainState(
  provider: EthereumProvider,
  vaultAddress: string,
): Promise<SuccessionOnchainState> {
  const vault = normalizeAddress(vaultAddress);
  if (!vault) throw new Error("Invalid FamilyVault address.");

  const [statusHex, deadlineHex, pausedHex, countHex] = await Promise.all([
    provider.request({ method: "eth_call", params: [{ to: vault, data: CONTRACT_SELECTORS.status }, "latest"] }),
    provider.request({ method: "eth_call", params: [{ to: vault, data: CONTRACT_SELECTORS.deadline }, "latest"] }),
    provider.request({
      method: "eth_call",
      params: [{ to: vault, data: CONTRACT_SELECTORS.successionPaused }, "latest"],
    }),
    provider.request({
      method: "eth_call",
      params: [{ to: vault, data: CONTRACT_SELECTORS.beneficiaryCount }, "latest"],
    }),
  ]);

  const toNum = (v: unknown): number => {
    if (typeof v !== "string" || !/^0x[0-9a-fA-F]+$/.test(v)) {
      throw new Error("Malformed on-chain succession response.");
    }
    return Number(BigInt(v));
  };

  return {
    status: toNum(statusHex),
    deadline: toNum(deadlineHex),
    successionPaused: toNum(pausedHex) === 1,
    beneficiaryCount: toNum(countHex),
  };
}
