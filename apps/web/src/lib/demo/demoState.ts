export type DemoMode = "guided_preview" | "live_testnet";

export interface DemoBeneficiary {
  id: string;
  label: string;
  sharePercent: number;
}

export interface GuidedDemoState {
  stepIndex: number;
  reservePercent: number;
  intervalDays: number;
  graceDays: number;
  illustrativeDeposit: number;
  beneficiaries: DemoBeneficiary[];
  timelineStage: "active" | "approaching" | "grace" | "eligible";
  revealIllustrativeBalance: boolean;
}

export const DEMO_MODE_LABELS = {
  guided_preview: "Guided Preview (Simulation)",
  live_testnet: "Live BNB Testnet (Chain 97)",
} as const;

export const DEMO_SIMULATION_BADGE =
  "Simulation only · Illustrative data · No wallet or blockchain transactions";

export const DEMO_STEPS = [
  {
    id: "vault",
    number: "01",
    title: "Create a family vault",
    summary: "Configure reserve protection, check-in interval, and grace period inside an isolated vault.",
  },
  {
    id: "reserve",
    number: "02",
    title: "Reserve allocation",
    summary: "See how every future confidential deposit splits automatically into Protected and Available buckets.",
  },
  {
    id: "beneficiaries",
    number: "03",
    title: "Add beneficiaries",
    summary: "Assign up to five family members whose encrypted percentage shares sum to 100%.",
  },
  {
    id: "checkin",
    number: "04",
    title: "Check-in & grace period",
    summary: "Explore how periodic check-ins and the grace window protect against accidental triggers.",
  },
  {
    id: "succession",
    number: "05",
    title: "Atomic succession",
    summary: "Understand what happens if both the check-in interval and grace period expire.",
  },
  {
    id: "privacy",
    number: "06",
    title: "Confidential balances & privacy",
    summary: "Compare what Zama FHE keeps encrypted versus what remains public on BNB Smart Chain.",
  },
] as const;

export const INITIAL_DEMO_STATE: GuidedDemoState = {
  stepIndex: 0,
  reservePercent: 70,
  intervalDays: 14,
  graceDays: 7,
  illustrativeDeposit: 1000,
  beneficiaries: [
    { id: "sim-1", label: "Partner (Illustrative)", sharePercent: 60 },
    { id: "sim-2", label: "Child (Illustrative)", sharePercent: 40 },
  ],
  timelineStage: "active",
  revealIllustrativeBalance: false,
};

export function createFreshDemoState(): GuidedDemoState {
  return {
    ...INITIAL_DEMO_STATE,
    beneficiaries: INITIAL_DEMO_STATE.beneficiaries.map((b) => ({ ...b })),
  };
}

export function computeIllustrativeSplit(depositAmount: number, reservePercent: number): {
  protectedAmount: number;
  availableAmount: number;
} {
  const safeDeposit = Number.isFinite(depositAmount) && depositAmount > 0 ? depositAmount : 0;
  const safeReserve = Math.min(90, Math.max(10, Math.round(reservePercent)));
  const protectedAmount = Math.round((safeDeposit * safeReserve) / 100);
  const availableAmount = Math.max(0, safeDeposit - protectedAmount);
  return { protectedAmount, availableAmount };
}

export function computeBeneficiaryTotal(beneficiaries: DemoBeneficiary[]): number {
  return beneficiaries.reduce((sum, b) => sum + (Number.isFinite(b.sharePercent) ? b.sharePercent : 0), 0);
}

/**
 * Ensures demo state never contains real-looking transaction hashes or receipts.
 */
export function hasNoFakeTxIdentifiers(value: string): boolean {
  return !/0x[0-9a-fA-F]{64}/.test(value);
}
