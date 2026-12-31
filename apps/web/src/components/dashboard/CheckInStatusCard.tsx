import { CalendarClock } from "lucide-react";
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
}

const BADGE_CLASSES: Record<CheckInSummary["state"], string> = {
  current: "bg-[var(--ek-success-soft)] text-[var(--ek-success)]",
  approaching: "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]",
  due: "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]",
  grace_active: "bg-[var(--ek-error-soft)] text-[var(--ek-error)]",
  succession_eligible: "bg-[var(--ek-error-soft)] text-[var(--ek-error)]",
  paused: "bg-[var(--ek-surface-muted)] text-[var(--ek-ink-secondary)]",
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
}: CheckInStatusCardProps) {
  const intervalLabel =
    intervalSeconds && intervalSeconds > 0 ? `${Math.round(intervalSeconds / 86_400)} days` : "Unavailable";
  const graceLabel =
    graceSeconds && graceSeconds > 0 ? `${Math.round(graceSeconds / 86_400)} days` : "Unavailable";
  const showPauseStates =
    depositsPaused !== undefined || withdrawalsPaused !== undefined || successionPaused !== undefined;

  return (
    <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
            <CalendarClock size={18} aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
              Check-in status
            </h3>
            <p className="text-[12.5px] text-[var(--ek-ink-muted)]">
              Interval: {intervalLabel} · Grace: {graceLabel}
            </p>
          </div>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${BADGE_CLASSES[summary.state]}`}>
          {summary.label}
        </span>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <p className="text-[12px] text-[var(--ek-ink-muted)]">Last check-in</p>
          <p className="mt-1 text-[14px] font-medium text-[var(--ek-ink)]">
            {formatTimestamp(summary.lastCheckInAt)}
          </p>
        </div>
        <div>
          <p className="text-[12px] text-[var(--ek-ink-muted)]">Next deadline</p>
          <p className="mt-1 text-[14px] font-medium text-[var(--ek-ink)]">
            {formatTimestamp(summary.deadlineAt)}
          </p>
        </div>
        <div>
          <p className="text-[12px] text-[var(--ek-ink-muted)]">Remaining time</p>
          <p className="mt-1 font-mono-tech text-[14px] font-semibold text-[var(--ek-ink)]">
            {formatRemainingTime(summary.remainingSeconds)}
          </p>
        </div>
      </div>

      {showPauseStates && (
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[var(--ek-border)] pt-4">
          <PauseStateBadge label="Deposits" paused={depositsPaused} />
          <PauseStateBadge label="Withdrawals" paused={withdrawalsPaused} />
          <PauseStateBadge label="Succession" paused={successionPaused} />
        </div>
      )}
    </section>
  );
}
