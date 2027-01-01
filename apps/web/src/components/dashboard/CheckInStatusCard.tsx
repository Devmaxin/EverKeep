import { CalendarClock } from "lucide-react";
import { Button } from "../ui/Button";
import {
  formatRemainingTime,
  formatTimestamp,
  type CheckInSummary,
} from "../../lib/dashboard/status";

interface CheckInStatusCardProps {
  summary: CheckInSummary;
  intervalSeconds: number | null;
  graceSeconds: number | null;
  depositsPaused?: boolean;
  withdrawalsPaused?: boolean;
  successionPaused?: boolean;
  onNavigate?: (path: string) => void;
}

const BADGE_CLASSES: Record<CheckInSummary["state"], string> = {
  current: "bg-[var(--ek-success-soft)] text-[var(--ek-success)]",
  approaching: "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]",
  due: "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]",
  grace_active: "bg-[var(--ek-error-soft)] text-[var(--ek-error)]",
  succession_eligible: "bg-[var(--ek-error-soft)] text-[var(--ek-error)]",
  paused: "bg-[var(--ek-surface-muted)] text-[var(--ek-ink-secondary)]",
  not_started: "bg-[var(--ek-surface-muted)] text-[var(--ek-ink-secondary)]",
  executed: "bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]",
  unavailable: "bg-[var(--ek-surface-muted)] text-[var(--ek-ink-muted)]",
};

function PauseStateBadge({ label, paused }: { label: string; paused: boolean | undefined }) {
  if (paused === undefined) {
    return (
      <span className="rounded-full px-2.5 py-1 text-[11.5px] font-medium bg-[var(--ek-surface-muted)] text-[var(--ek-ink-muted)]">
        {label}: Unavailable
      </span>
    );
  }
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium ${
        paused
          ? "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]"
          : "bg-[var(--ek-surface-muted)] text-[var(--ek-ink-secondary)]"
      }`}
    >
      {label}: {paused ? "Paused" : "Active"}
    </span>
  );
}

export function CheckInStatusCard({
  summary,
  intervalSeconds,
  graceSeconds,
  depositsPaused,
  withdrawalsPaused,
  successionPaused,
  onNavigate,
}: CheckInStatusCardProps) {
  const intervalLabel =
    intervalSeconds && intervalSeconds > 0 ? `${Math.round(intervalSeconds / 86_400)} days` : "Unavailable";
  const graceLabel =
    graceSeconds && graceSeconds > 0 ? `${Math.round(graceSeconds / 86_400)} days` : "Unavailable";
  const showPauseStates =
    depositsPaused !== undefined || withdrawalsPaused !== undefined || successionPaused !== undefined;
  const showCheckInAction =
    Boolean(onNavigate) &&
    summary.state !== "not_started" &&
    summary.state !== "executed" &&
    summary.state !== "unavailable";
  const isUrgent =
    summary.state === "due" ||
    summary.state === "grace_active" ||
    summary.state === "succession_eligible";

  return (
    <section className="flex flex-col justify-between rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-7">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
              <CalendarClock size={18} aria-hidden="true" />
            </span>
            <div>
              <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
                Check-in
              </h3>
              <p className="text-[12.5px] text-[var(--ek-ink-muted)]">
                Every {intervalLabel} · {graceLabel} grace period
              </p>
            </div>
          </div>
          <span className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${BADGE_CLASSES[summary.state]}`}>
            {summary.label}
          </span>
        </div>

        {summary.state === "not_started" ? (
          <p className="mt-5 rounded-xl bg-[var(--ek-bg)] px-4 py-3.5 text-[13.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
            Your check-in schedule starts when your vault is activated.
          </p>
        ) : (
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <p className="text-[12px] text-[var(--ek-ink-muted)]">Regular due</p>
              <p className="mt-1 text-[13.5px] font-medium text-[var(--ek-ink)]">
                {formatTimestamp(summary.regularDueAt)}
              </p>
            </div>
            <div>
              <p className="text-[12px] text-[var(--ek-ink-muted)]">Grace period ends</p>
              <p className="mt-1 text-[13.5px] font-medium text-[var(--ek-ink)]">
                {formatTimestamp(summary.graceEndsAt)}
              </p>
            </div>
            <div>
              <p className="text-[12px] text-[var(--ek-ink-muted)]">Remaining time</p>
              <p className="mt-1 font-mono-tech text-[14px] font-semibold text-[var(--ek-ink)]">
                {formatRemainingTime(summary.remainingSeconds)}
              </p>
            </div>
          </div>
        )}

        {summary.state === "grace_active" && (
          <p className="mt-4 rounded-xl bg-[var(--ek-error-soft)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--ek-error)]">
            Your regular check-in date passed, but you can still check in before your grace period ends.
          </p>
        )}

        {summary.state === "succession_eligible" && (
          <p className="mt-4 rounded-xl bg-[var(--ek-error-soft)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--ek-error)]">
            Your check-in window and grace period have ended. Check in now to reset your timer and stay in control.
          </p>
        )}
      </div>

      <div className="mt-5 space-y-4 border-t border-[var(--ek-border)] pt-4">
        {showPauseStates && (
          <div className="flex flex-wrap items-center gap-2">
            <PauseStateBadge label="Deposits" paused={depositsPaused} />
            <PauseStateBadge label="Withdrawals" paused={withdrawalsPaused} />
            <PauseStateBadge label="Succession" paused={successionPaused} />
          </div>
        )}

        {showCheckInAction && (
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              size="sm"
              variant={isUrgent ? "primary" : "secondary"}
              onClick={() => onNavigate?.("/app/check-in")}
            >
              Check in now
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
