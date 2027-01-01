import { ArrowRight, CalendarClock, Lock, ShieldCheck, Users } from "lucide-react";
import { Button } from "../ui/Button";
import { CURRENT_VAULT_FACTORY_ADDRESS, explorerAddressUrl } from "../../lib/contracts/constants";
import { truncateAddress } from "../../lib/wallet";

interface NoVaultOnboardingProps {
  onNavigate: (path: string) => void;
  onChainVaultCount: number | null;
  rpcUnavailable: boolean;
}

const STEPS = [
  {
    icon: ShieldCheck,
    title: "Dedicated family vault",
    description:
      "Create your own vault on BNB Testnet that only your wallet controls — separate from every other user.",
  },
  {
    icon: Lock,
    title: "Private funding",
    description:
      "Add Vault dollars (testnet) split into Protected for family and Available to withdraw using private encryption.",
  },
  {
    icon: Users,
    title: "Beneficiaries & shares",
    description:
      "Add up to five beneficiaries and set their share percentages without revealing individual amounts publicly.",
  },
  {
    icon: CalendarClock,
    title: "Periodic check-ins",
    description:
      "Stay active with simple check-ins. If you miss both the check-in window and grace period, succession becomes eligible.",
  },
];

export function NoVaultOnboarding({
  onNavigate,
  onChainVaultCount,
  rpcUnavailable,
}: NoVaultOnboardingProps) {
  return (
    <div className="space-y-8">
      <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-7 shadow-sm sm:p-10">
        <div className="max-w-[680px]">
          <span className="inline-flex items-center gap-2 rounded-full bg-[var(--ek-primary-soft)] px-3 py-1 font-mono-tech text-[11.5px] font-medium text-[var(--ek-primary)]">
            No vault yet
          </span>
          <h3 className="mt-4 font-display text-[28px] leading-[1.15] font-semibold tracking-[-0.03em] text-[var(--ek-ink)] sm:text-[36px]">
            Your family&apos;s protection starts here.
          </h3>
          <p className="mt-3.5 text-[15.5px] leading-[1.68] text-[var(--ek-ink-secondary)]">
            Your wallet is signed in on BNB Testnet. No family vault is linked to this account yet. Review every
            setting before approving the creation transaction in your wallet.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Button size="lg" onClick={() => onNavigate("/app/setup")}>
              Create your vault
              <ArrowRight size={17} aria-hidden="true" />
            </Button>
            <Button variant="secondary" size="lg" onClick={() => onNavigate("/how-it-works")}>
              How Everkeep works
            </Button>
          </div>

          <p className="mt-4 text-[12.5px] text-[var(--ek-ink-muted)]">
            Testnet mode — mock assets have no real monetary value.
          </p>
        </div>

        <div className="mt-9 grid grid-cols-1 gap-6 border-t border-[var(--ek-border)] pt-8 sm:grid-cols-2">
          {STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <div key={step.title} className="flex items-start gap-3.5">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
                  <Icon size={18} aria-hidden="true" />
                </span>
                <div>
                  <h4 className="text-[14.5px] font-semibold text-[var(--ek-ink)]">{step.title}</h4>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
                    {step.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="flex flex-col items-start justify-between gap-3 rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-surface)] px-5 py-4 text-[13px] text-[var(--ek-ink-secondary)] sm:flex-row sm:items-center">
        <div>
          <span className="font-medium text-[var(--ek-ink)]">Vault creator contract:</span>{" "}
          <a
            href={explorerAddressUrl(CURRENT_VAULT_FACTORY_ADDRESS)}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono-tech text-[12.5px] text-[var(--ek-primary)] hover:underline"
          >
            {truncateAddress(CURRENT_VAULT_FACTORY_ADDRESS, 8, 6)}
          </a>
        </div>
        <span className="font-mono-tech text-[12px] text-[var(--ek-ink-muted)]">
          {rpcUnavailable
            ? "BNB Testnet check unavailable"
            : onChainVaultCount !== null
              ? `BNB Testnet · ${onChainVaultCount} vaults created`
              : "BNB Testnet"}
        </span>
      </div>
    </div>
  );
}
