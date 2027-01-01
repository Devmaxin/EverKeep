import { ArrowLeft, BookOpen, ExternalLink, HelpCircle, Lock, ShieldCheck, Users } from "lucide-react";
import { AppLayout } from "../../components/app/AppLayout";
import { AppPageContainer } from "../../components/app/AppPageContainer";
import { Button } from "../../components/ui/Button";
import { CURRENT_VAULT_FACTORY_ADDRESS, explorerAddressUrl } from "../../lib/contracts/constants";

interface AppPlaceholderPageProps {
  title: string;
  subtitle: string;
  milestoneNote: string;
  currentPath: string;
  onNavigate: (path: string) => void;
}

const HELP_RESOURCES = [
  {
    icon: BookOpen,
    title: "Technical documentation",
    description: "Architecture, verified Chain 97 contracts, Zama FHEVM details, and current limitations.",
    path: "/docs",
    cta: "Open documentation",
  },
  {
    icon: HelpCircle,
    title: "Frequently asked questions",
    description: "Plain answers on vaults, Vault dollars (testnet), beneficiaries, check-ins, grace periods, and release.",
    path: "/faq",
    cta: "Browse FAQ",
  },
  {
    icon: ShieldCheck,
    title: "How Everkeep works",
    description: "Step-by-step walkthrough from vault creation and confidential funding to atomic succession.",
    path: "/how-it-works",
    cta: "View lifecycle",
  },
  {
    icon: Lock,
    title: "Privacy & security boundaries",
    description: "What stays encrypted with Zama FHEVM vs. what remains public on BNB Smart Chain Testnet.",
    path: "/privacy",
    cta: "Review privacy model",
  },
  {
    icon: Users,
    title: "Account-free beneficiary inspection",
    description: "Share /beneficiary so designated recipients can verify succession and decrypt their own cUSDCMock balance.",
    path: "/beneficiary",
    cta: "Open beneficiary tool",
  },
];

export function AppPlaceholderPage({
  title,
  subtitle,
  currentPath,
  onNavigate,
}: AppPlaceholderPageProps) {
  return (
    <AppLayout title={title} currentPath={currentPath} onNavigate={onNavigate}>
      <AppPageContainer title={title} subtitle={subtitle}>
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {HELP_RESOURCES.map((item) => {
              const Icon = item.icon;
              return (
                <section
                  key={item.path}
                  className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-5"
                >
                  <div className="flex items-start gap-3.5">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
                      <Icon size={19} aria-hidden="true" />
                    </span>
                    <div>
                      <h3 className="font-display text-[16px] font-semibold text-[var(--ek-ink)]">{item.title}</h3>
                      <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
                        {item.description}
                      </p>
                    </div>
                  </div>
                  <div>
                    <Button variant="secondary" size="sm" onClick={() => onNavigate(item.path)}>
                      {item.cta}
                    </Button>
                  </div>
                </section>
              );
            })}
          </div>

          <section className="rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-5 text-[13.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
            <h3 className="font-display text-[15.5px] font-semibold text-[var(--ek-ink)]">
              Network &amp; wallet checklist
            </h3>
            <ul className="mt-2.5 space-y-1.5">
              <li>• Supported network: <strong>BNB Smart Chain Testnet (Chain ID 97)</strong> only.</li>
              <li>• Wallet: <strong>MetaMask</strong> is required for signing and client-side Zama FHE operations.</li>
              <li>
                • Verified M7 VaultFactory:{" "}
                <a
                  href={explorerAddressUrl(CURRENT_VAULT_FACTORY_ADDRESS)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all font-mono-tech text-[12.5px] text-[var(--ek-primary)] hover:underline"
                >
                  {CURRENT_VAULT_FACTORY_ADDRESS}
                  <ExternalLink size={12} className="ml-1 inline align-middle" aria-hidden="true" />
                </a>
              </li>
            </ul>
            <div className="mt-4">
              <Button variant="ghost" size="sm" onClick={() => onNavigate("/")}>
                <ArrowLeft size={15} aria-hidden="true" />
                Back to public site
              </Button>
            </div>
          </section>
        </div>
      </AppPageContainer>
    </AppLayout>
  );
}
