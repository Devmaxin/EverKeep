import { Users } from "lucide-react";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/Feedback";
import type { DashboardBeneficiary } from "../../lib/api/dashboardApi";
import { MAX_BENEFICIARIES } from "../../lib/contracts/constants";
import { truncateAddress } from "../../lib/wallet";

interface BeneficiaryOverviewCardProps {
  beneficiaries: DashboardBeneficiary[];
  onNavigate: (path: string) => void;
}

export function BeneficiaryOverviewCard({ beneficiaries, onNavigate }: BeneficiaryOverviewCardProps) {
  const active = beneficiaries.filter((b) => b.isActive);

  return (
    <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 sm:p-7">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
            <Users size={18} aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">Beneficiaries</h3>
            <p className="text-[12.5px] text-[var(--ek-ink-muted)]">
              {active.length} of {MAX_BENEFICIARIES} slots configured
            </p>
          </div>
        </div>
        <Button variant="secondary" size="sm" onClick={() => onNavigate("/app/beneficiaries")}>
          Manage
        </Button>
      </div>

      {active.length === 0 ? (
        <EmptyState
          title="No beneficiaries added yet"
          description="You can prepare up to five beneficiaries with encrypted share allocations when beneficiary management opens in the next milestone."
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate("/app/beneficiaries")}>
              Preview beneficiaries
            </Button>
          }
        />
      ) : (
        <ul className="divide-y divide-[var(--ek-border)]">
          {active.map((b, idx) => (
            <li
              key={b.id}
              className="flex flex-col gap-2.5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="text-[14px] font-semibold text-[var(--ek-ink)]">
                  Beneficiary #{b.position + 1 || idx + 1}
                </p>
                <p className="mt-0.5 font-mono-tech text-[12.5px] text-[var(--ek-ink-secondary)]">
                  {truncateAddress(b.walletAddress, 8, 6)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-medium">
                <span
                  className={`rounded-full px-2.5 py-0.5 ${
                    b.emailVerified
                      ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                      : "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]"
                  }`}
                >
                  {b.emailVerified ? "Verified" : "Pending verification"}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 ${
                    b.confirmedOnchain
                      ? "bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]"
                      : "bg-[var(--ek-surface-muted)] text-[var(--ek-ink-secondary)]"
                  }`}
                >
                  {b.confirmedOnchain ? "Confirmed on-chain" : b.lifecycleStatus.replace(/_/g, " ")}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
