import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Lock,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/Button";
import {
  DEMO_SIMULATION_BADGE,
  DEMO_STEPS,
  computeBeneficiaryTotal,
  computeIllustrativeSplit,
  createFreshDemoState,
  type GuidedDemoState,
} from "../../lib/demo/demoState";

export function GuidedPreviewMode() {
  const [state, setState] = useState<GuidedDemoState>(createFreshDemoState);
  const step = DEMO_STEPS[state.stepIndex];
  const split = computeIllustrativeSplit(state.illustrativeDeposit, state.reservePercent);
  const totalShare = computeBeneficiaryTotal(state.beneficiaries);

  const reset = () => setState(createFreshDemoState());

  const addIllustrativeBeneficiary = () => {
    if (state.beneficiaries.length >= 5) return;
    const nextIdx = state.beneficiaries.length + 1;
    setState((prev) => ({
      ...prev,
      beneficiaries: [
        ...prev.beneficiaries,
        { id: `sim-${Date.now()}`, label: `Family Member ${nextIdx} (Illustrative)`, sharePercent: 0 },
      ],
    }));
  };

  const removeBeneficiary = (id: string) => {
    setState((prev) => ({
      ...prev,
      beneficiaries: prev.beneficiaries.filter((b) => b.id !== id),
    }));
  };

  const updateShare = (id: string, share: number) => {
    const safe = Math.max(0, Math.min(100, Math.round(Number.isFinite(share) ? share : 0)));
    setState((prev) => ({
      ...prev,
      beneficiaries: prev.beneficiaries.map((b) => (b.id === id ? { ...b, sharePercent: safe } : b)),
    }));
  };

  return (
    <div className="space-y-6">
      {/* Persistent simulation disclosure banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF] px-5 py-3.5 text-[13px] font-medium text-[#123C78]">
        <span>{DEMO_SIMULATION_BADGE}</span>
        <Button size="sm" variant="secondary" onClick={reset}>
          <RotateCcw size={14} aria-hidden="true" />
          Reset &amp; replay
        </Button>
      </div>

      {/* Step selector strip */}
      <div className="flex flex-wrap gap-2">
        {DEMO_STEPS.map((s, idx) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setState((prev) => ({ ...prev, stepIndex: idx }))}
            className={`ek-btn-press rounded-full border px-4 py-2 text-[13px] font-medium transition-colors ${
              idx === state.stepIndex
                ? "border-[#2563EB] bg-[#2563EB] text-white"
                : "border-[var(--ek-border)] bg-[var(--ek-surface)] text-[var(--ek-ink-secondary)] hover:text-[var(--ek-ink)]"
            }`}
          >
            {s.number} · {s.title}
          </button>
        ))}
      </div>

      {/* Active step panel */}
      <section key={step.id} className="ek-panel-enter rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-9 space-y-6">
        <div>
          <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[var(--ek-primary)]">
            Step {step.number} of 06 · Guided simulation
          </p>
          <h2 className="mt-2 font-display text-[26px] font-semibold text-[var(--ek-ink)] sm:text-[30px]">
            {step.title}
          </h2>
          <p className="mt-2 max-w-[660px] text-[15px] leading-[1.68] text-[var(--ek-ink-secondary)]">
            {step.summary}
          </p>
        </div>

        {/* Step 1: Create vault */}
        {step.id === "vault" && (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            <label className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4">
              <span className="text-[12.5px] font-medium text-[var(--ek-ink-muted)]">Reserve ratio (10–90%)</span>
              <input
                type="number"
                min={10}
                max={90}
                value={state.reservePercent}
                onChange={(e) =>
                  setState((prev) => ({
                    ...prev,
                    reservePercent: Math.max(10, Math.min(90, Number(e.target.value) || 70)),
                  }))
                }
                className="mt-2 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-surface)] px-3 py-2 font-mono-tech text-[15px] text-[var(--ek-ink)]"
              />
            </label>
            <label className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4">
              <span className="text-[12.5px] font-medium text-[var(--ek-ink-muted)]">Check-in interval (7–90d)</span>
              <input
                type="number"
                min={7}
                max={90}
                value={state.intervalDays}
                onChange={(e) =>
                  setState((prev) => ({
                    ...prev,
                    intervalDays: Math.max(7, Math.min(90, Number(e.target.value) || 14)),
                  }))
                }
                className="mt-2 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-surface)] px-3 py-2 font-mono-tech text-[15px] text-[var(--ek-ink)]"
              />
            </label>
            <label className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4">
              <span className="text-[12.5px] font-medium text-[var(--ek-ink-muted)]">Grace period (3–30d)</span>
              <input
                type="number"
                min={3}
                max={30}
                value={state.graceDays}
                onChange={(e) =>
                  setState((prev) => ({
                    ...prev,
                    graceDays: Math.max(3, Math.min(30, Number(e.target.value) || 7)),
                  }))
                }
                className="mt-2 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-surface)] px-3 py-2 font-mono-tech text-[15px] text-[var(--ek-ink)]"
              />
            </label>
          </div>
        )}

        {/* Step 2: Reserve allocation */}
        {step.id === "reserve" && (
          <div className="space-y-5">
            <label className="block max-w-[320px]">
              <span className="text-[13px] font-medium text-[var(--ek-ink)]">
                Illustrative deposit (mock units)
              </span>
              <input
                type="number"
                min={0}
                value={state.illustrativeDeposit}
                onChange={(e) =>
                  setState((prev) => ({ ...prev, illustrativeDeposit: Math.max(0, Number(e.target.value) || 0) }))
                }
                className="mt-1.5 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-bg)] px-3.5 py-2.5 font-mono-tech text-[15px] text-[var(--ek-ink)]"
              />
            </label>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF] p-5">
                <p className="text-[12.5px] font-medium text-[#123C78]">
                  Protected bucket ({state.reservePercent}%)
                </p>
                <p className="mt-1 font-display text-[32px] font-semibold text-[#123C78]">
                  {split.protectedAmount.toLocaleString()}
                </p>
                <p className="mt-1.5 text-[12.5px] text-[#4A5975]">
                  Reserved strictly for beneficiaries. Owner withdrawals cannot touch this bucket.
                </p>
              </div>
              <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-5">
                <p className="text-[12.5px] font-medium text-[var(--ek-ink-muted)]">
                  Available bucket ({100 - state.reservePercent}%)
                </p>
                <p className="mt-1 font-display text-[32px] font-semibold text-[var(--ek-ink)]">
                  {split.availableAmount.toLocaleString()}
                </p>
                <p className="mt-1.5 text-[12.5px] text-[var(--ek-ink-secondary)]">
                  Accessible to the owner while the vault remains active and unpaused.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Step 3: Beneficiaries */}
        {step.id === "beneficiaries" && (
          <div className="space-y-4">
            <ul className="divide-y divide-[var(--ek-border)] rounded-2xl border border-[var(--ek-border)]">
              {state.beneficiaries.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <span className="text-[14px] font-medium text-[var(--ek-ink)]">{b.label}</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={b.sharePercent}
                      onChange={(e) => updateShare(b.id, Number(e.target.value))}
                      aria-label={`Share percentage for ${b.label}`}
                      className="w-20 rounded-lg border border-[var(--ek-border-strong)] bg-[var(--ek-bg)] px-2.5 py-1.5 font-mono-tech text-[13.5px] text-right text-[var(--ek-ink)]"
                    />
                    <span className="text-[13px] text-[var(--ek-ink-muted)]">%</span>
                    {state.beneficiaries.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeBeneficiary(b.id)}
                        aria-label={`Remove ${b.label}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ek-error)] hover:bg-[var(--ek-error-soft)]"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button
                size="sm"
                variant="secondary"
                disabled={state.beneficiaries.length >= 5}
                onClick={addIllustrativeBeneficiary}
              >
                <Plus size={14} aria-hidden="true" />
                Add illustrative beneficiary ({state.beneficiaries.length}/5)
              </Button>
              <span
                className={`rounded-full px-3 py-1 text-[12.5px] font-semibold ${
                  totalShare === 100
                    ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                    : "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]"
                }`}
              >
                Total: {totalShare}% {totalShare === 100 ? "(valid)" : "(must equal 100%)"}
              </span>
            </div>
          </div>
        )}

        {/* Step 4: Check-in timeline */}
        {step.id === "checkin" && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {[
                { id: "active" as const, label: "Active" },
                { id: "approaching" as const, label: "Approaching deadline" },
                { id: "grace" as const, label: "Grace period active" },
                { id: "eligible" as const, label: "Succession eligible" },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setState((prev) => ({ ...prev, timelineStage: st.id }))}
                  className={`ek-btn-press rounded-full border px-4 py-1.5 text-[13px] font-medium transition-colors ${
                    state.timelineStage === st.id
                      ? "border-[var(--ek-primary)] bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]"
                      : "border-[var(--ek-border)] text-[var(--ek-ink-secondary)]"
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
            <div key={state.timelineStage} className="ek-panel-enter rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-5 text-[14.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
              {state.timelineStage === "active" &&
                `Your vault is healthy. Next check-in is due within ${state.intervalDays} days.`}
              {state.timelineStage === "approaching" &&
                "Reminder events are recorded ahead of the deadline so you can check in comfortably (live outbound email delivery is deferred until a sending domain is configured)."}
              {state.timelineStage === "grace" &&
                `The check-in deadline passed, so the ${state.graceDays}-day grace period is active. Late check-ins are still accepted during this window.`}
              {state.timelineStage === "eligible" &&
                "Both the check-in interval and grace period have expired without a check-in. Succession becomes eligible on-chain (no accelerated demo shortcut exists in production contracts)."}
            </div>
          </div>
        )}

        {/* Step 5: Atomic succession */}
        {step.id === "succession" && (
          <div className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-5 space-y-3 text-[14.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
            <p className="font-semibold text-[var(--ek-ink)]">Illustrative atomic distribution preview</p>
            <p>
              Once both the {state.intervalDays}-day check-in interval and {state.graceDays}-day grace period expire
              (and succession is not paused), anyone may trigger atomic succession on-chain. The smart contract sweeps
              100% of the confidential token balance directly to the confirmed beneficiaries according to their
              encrypted shares — with zero manual custodian intervention.
            </p>
            <ul className="space-y-1.5 pt-2 text-[13.5px]">
              {state.beneficiaries.map((b) => (
                <li key={b.id} className="flex justify-between">
                  <span>{b.label}</span>
                  <span className="font-mono-tech font-medium text-[var(--ek-ink)]">
                    {b.sharePercent}% (encrypted on-chain)
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Step 6: Confidential balances & privacy */}
        {step.id === "privacy" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-5">
              <div className="flex items-center gap-3">
                <Lock size={20} className="text-[var(--ek-primary)]" aria-hidden="true" />
                <div>
                  <p className="text-[12.5px] text-[var(--ek-ink-muted)]">Illustrative encrypted vault balance</p>
                  <p className="font-display text-[28px] font-semibold text-[var(--ek-ink)]">
                    {state.revealIllustrativeBalance
                      ? `${state.illustrativeDeposit.toLocaleString()} (illustrative)`
                      : "••••••"}
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setState((prev) => ({
                    ...prev,
                    revealIllustrativeBalance: !prev.revealIllustrativeBalance,
                  }))
                }
              >
                {state.revealIllustrativeBalance ? <EyeOff size={14} /> : <Eye size={14} />}
                {state.revealIllustrativeBalance ? "Hide" : "Reveal illustrative"}
              </Button>
            </div>
            <p className="text-[13.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
              On-chain, Zama FHEVM keeps balances, deposit/withdrawal amounts, and individual beneficiary shares
              encrypted. Wallet addresses, timestamps, gas usage, and lifecycle events remain public on BNB Smart Chain.
            </p>
          </div>
        )}

        {/* Step navigation */}
        <div className="flex items-center justify-between border-t border-[var(--ek-border)] pt-5">
          <Button
            size="sm"
            variant="secondary"
            disabled={state.stepIndex === 0}
            onClick={() => setState((prev) => ({ ...prev, stepIndex: Math.max(0, prev.stepIndex - 1) }))}
          >
            <ArrowLeft size={14} aria-hidden="true" /> Previous
          </Button>
          <Button
            size="sm"
            onClick={() =>
              setState((prev) => ({
                ...prev,
                stepIndex: prev.stepIndex < DEMO_STEPS.length - 1 ? prev.stepIndex + 1 : 0,
              }))
            }
          >
            {state.stepIndex < DEMO_STEPS.length - 1 ? "Next step" : "Replay demo"}
            <ArrowRight size={14} aria-hidden="true" />
          </Button>
        </div>
      </section>
    </div>
  );
}
