import type { VaultReadiness, VaultRecord } from "../api/dashboardApi.ts";
import type { CheckInSummary } from "./status.ts";

export type NextStepTone = "info" | "success" | "warning" | "urgent" | "neutral";

export interface DashboardNextStep {
  tone: NextStepTone;
  eyebrow: string;
  message: string;
  ctaLabel: string;
  ctaPath: string;
}

/**
 * Derives calm, state-accurate next-step guidance for the authenticated Home dashboard.
 * Never marks a step completed unless backed by authoritative vault/readiness state.
 */
export function deriveDashboardNextStep(params: {
  vault: VaultRecord | null;
  readiness: VaultReadiness | null;
  checkInSummary: CheckInSummary;
}): DashboardNextStep {
  const { vault, readiness, checkInSummary } = params;

  if (!vault) {
    return {
      tone: "info",
      eyebrow: "Get started",
      message: "Create your dedicated family vault to protect assets for the people you care about.",
      ctaLabel: "Create your vault",
      ctaPath: "/app/setup",
    };
  }

  if (vault.status === "executed" || checkInSummary.state === "executed") {
    return {
      tone: "neutral",
      eyebrow: "Succession completed",
      message: "Succession has been executed for this vault. No further check-ins are needed.",
      ctaLabel: "View activity",
      ctaPath: "/app/activity",
    };
  }

  if (vault.status === "created") {
    if (readiness) {
      if (readiness.beneficiariesCount === 0) {
        return {
          tone: "info",
          eyebrow: "Next step",
          message: "Add at least one beneficiary so your vault can be activated.",
          ctaLabel: "Add beneficiaries",
          ctaPath: "/app/beneficiaries",
        };
      }
      if (!readiness.allBeneficiariesConfirmedOnchain) {
        return {
          tone: "info",
          eyebrow: "Next step",
          message: "Confirm your beneficiaries' share allocations to prepare your vault for activation.",
          ctaLabel: "Finish beneficiaries",
          ctaPath: "/app/beneficiaries",
        };
      }
      if (readiness.readyToActivate) {
        return {
          tone: "success",
          eyebrow: "Ready to activate",
          message: "Your beneficiaries are confirmed. Activate your vault to start adding funds.",
          ctaLabel: "Activate vault",
          ctaPath: "/app/beneficiaries",
        };
      }
    }

    return {
      tone: "info",
      eyebrow: "Next step",
      message: "Finish setting up your beneficiaries and activate your vault before adding funds.",
      ctaLabel: "Go to beneficiaries",
      ctaPath: "/app/beneficiaries",
    };
  }

  // Vault is active — prioritize check-in urgency over general funding actions.
  switch (checkInSummary.state) {
    case "succession_eligible":
      return {
        tone: "urgent",
        eyebrow: "Action needed",
        message: "Your check-in window and grace period have ended. Check in now to reset your timer and stay in control.",
        ctaLabel: "Check in now",
        ctaPath: "/app/check-in",
      };
    case "grace_active":
      return {
        tone: "urgent",
        eyebrow: "Grace period active",
        message: "Your regular check-in date passed. Check in before your grace period ends to stay in control.",
        ctaLabel: "Check in now",
        ctaPath: "/app/check-in",
      };
    case "due":
      return {
        tone: "warning",
        eyebrow: "Check-in due",
        message: "Your check-in is due today. Reset your timer to keep your vault schedule up to date.",
        ctaLabel: "Check in now",
        ctaPath: "/app/check-in",
      };
    case "approaching":
      return {
        tone: "warning",
        eyebrow: "Check-in approaching",
        message: "Your next check-in is coming up soon. You can check in early at any time.",
        ctaLabel: "Check in now",
        ctaPath: "/app/check-in",
      };
    case "paused":
      return {
        tone: "neutral",
        eyebrow: "Timing paused",
        message: "Succession timing is paused. You can still check in anytime or manage pauses in Settings.",
        ctaLabel: "Review settings",
        ctaPath: "/app/settings",
      };
    case "unavailable":
      return {
        tone: "warning",
        eyebrow: "Status unavailable",
        message: "We could not refresh your check-in schedule right now. Check your connection or try again shortly.",
        ctaLabel: "Open check-in",
        ctaPath: "/app/check-in",
      };
    default:
      if (vault.depositsPaused) {
        return {
          tone: "warning",
          eyebrow: "Deposits paused",
          message: "Your vault is active, and new deposits are currently paused. You can manage pauses in Settings.",
          ctaLabel: "Review settings",
          ctaPath: "/app/settings",
        };
      }
      return {
        tone: "success",
        eyebrow: "Your vault is active",
        message: "Everything is up to date. You can add funds or review your beneficiaries whenever you like.",
        ctaLabel: "Add funds",
        ctaPath: "/app/deposit",
      };
  }
}
