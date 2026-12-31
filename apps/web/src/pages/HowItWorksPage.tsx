import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  GitBranch,
  Lock,
  Shield,
  Sliders,
  Users,
  Wallet,
} from "lucide-react";
import { Footer } from "../components/Footer";
import { PageHero } from "../components/PageHero";

interface HowItWorksPageProps {
  onNavigate: (path: string) => void;
}

const WALKTHROUGH = [
  {
    num: "01",
    icon: Wallet,
    title: "Create your vault",
    summary: "Connect MetaMask on BNB Smart Chain Testnet (Chain ID 97), authenticate with a one-time wallet signature, and deploy your dedicated FamilyVault through VaultFactory.",
    points: [
      "Strictly one dedicated, non-upgradeable FamilyVault per owner wallet.",
      "VaultFactory always assigns msg.sender as the immutable vault owner.",
      "Zero admin keys, zero rescue backdoors, and zero upgradeability.",
    ],
  },
  {
    num: "02",
    icon: Lock,
    title: "Fund your vault",
    summary: "Everkeep's testnet deployment uses two distinct mock tokens — an underlying standard token and a confidential ERC-7984 wrapper.",
    points: [
      "USDCMock (underlying mock asset) is wrapped into cUSDCMock (confidential ERC-7984 token, 6 decimals, Zama protocol ID 10001).",
      "Ordinary USDC is NOT used on this testnet build.",
      "Supported confidentialTransferAndCall deposits split balances on-chain into encrypted Protected and Available buckets.",
    ],
  },
  {
    num: "03",
    icon: Users,
    title: "Add beneficiaries",
    summary: "Designate up to five unique recipient wallets with KMS-verified encrypted allocation shares and optional encrypted email records.",
    points: [
      "Each beneficiary needs a unique wallet address — no Everkeep account or mandatory wallet binding is required to receive funds or inspect payouts.",
      "Optional emails are stored encrypted with AES-256-GCM in D1 (never in plaintext); live outbound email delivery is deferred until a sending domain is configured.",
      "Individual share percentages stay encrypted on-chain; a KMS proof confirms all shares are nonzero and sum to exactly 100% (10,000 BPS).",
    ],
  },
  {
    num: "04",
    icon: Sliders,
    title: "Configure protection",
    summary: "Set how your vault balances accessibility with long-term family protection — adjustable anytime before execution.",
    points: [
      "Reserve ratio (10%–90%, default 70%) applies strictly to future deposits and reconciliations.",
      "Check-in interval (7–90 days, default 14 days) and grace period (3–30 days, default 7 days).",
      "Independent owner pause flags for deposits, available withdrawals, and succession.",
    ],
  },
  {
    num: "05",
    icon: CalendarClock,
    title: "Stay connected",
    summary: "Confirm you are active on your chosen schedule with direct wallet check-ins on BNB Smart Chain Testnet.",
    points: [
      "Direct checkIn() is live in the app; EIP-712 gas-sponsored checkInBySig() (900-second expiry cap) is enforced in the contract while its relayer UI remains deferred.",
      "Reminder and lifecycle events are tracked in the backend notification ledger (live outbound Resend email delivery is deferred until a sending domain is configured).",
      "Late check-ins remain accepted at any time while Active and before succession executes.",
    ],
  },
  {
    num: "06",
    icon: GitBranch,
    title: "Atomic succession",
    summary: "Triggered strictly by owner inactivity — if both the check-in interval and grace period expire with succession unpaused, anyone may trigger distribution.",
    points: [
      "Inactivity-based execution only (not a legal will or legal death verification) — permissionless on-chain so beneficiaries never depend on Everkeep servers.",
      "All-or-nothing atomic distribution across every confirmed recipient (final recipient receives any rounding remainder).",
      "After execution, any designated beneficiary can visit /beneficiary (account-free) to decrypt their own received cUSDCMock balance client-side.",
    ],
  },
];

export function HowItWorksPage({ onNavigate }: HowItWorksPageProps) {
  return (
    <div className="min-h-screen bg-[#F5F7FB] text-[#17233B]">
      <PageHero
        eyebrow="How it works"
        title="A clearer way to prepare for your family's future."
        subtitle="From creating a dedicated FamilyVault to confidential funding, encrypted beneficiaries, check-ins, and atomic succession — here is how Everkeep works on BNB Smart Chain Testnet."
        onNavigate={onNavigate}
      />

      {/* Overall concept */}
      <main>
      <section className="border-b border-[#E2E8F2] bg-white py-16 md:py-20">
        <div className="ek-container grid grid-cols-1 items-start gap-10 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
              The core concept
            </p>
            <h2 className="mt-2 font-display text-[28px] font-semibold leading-[1.18] sm:text-[36px]">
              One dedicated FamilyVault, built around clear rules.
            </h2>
          </div>
          <div className="space-y-4 text-[15.5px] leading-[1.7] text-[#4A5975]">
            <p>
              A <strong className="text-[#17233B]">FamilyVault</strong> is a non-upgradeable smart contract created exclusively for your wallet. While you check in regularly, you remain in complete control of your available funds, reserve ratio, schedule, and beneficiary list.
            </p>
            <p>
              If life prevents you from checking in beyond both your interval and grace period, the vault follows the exact encrypted distribution rules you confirmed on-chain — without needing Everkeep servers or any custodian to approve a release.
            </p>
          </div>
        </div>
      </section>

      {/* Visual timeline */}
      <section className="py-16 md:py-24">
        <div className="ek-container">
          <div className="mb-12 flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-[600px]">
              <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                Step-by-step lifecycle
              </p>
              <h2 className="mt-2 font-display text-[28px] font-semibold sm:text-[36px]">
                Six straightforward stages.
              </h2>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE4F0] bg-white px-3.5 py-1.5 text-[12px] font-medium text-[#4A5975]">
              <Shield size={14} className="text-[#2563EB]" />
              Testnet preview · Mock tokens only
            </span>
          </div>

          <ol className="relative space-y-6 border-l-2 border-[#D4DFEE] pl-6 md:pl-10">
            {WALKTHROUGH.map((step) => {
              const Icon = step.icon;
              return (
                <li key={step.num} className="relative rounded-2xl border border-[#E2E8F2] bg-white p-6 shadow-xs md:p-7">
                  <span
                    aria-hidden="true"
                    className="absolute -left-[35px] top-7 flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#2563EB] bg-white md:-left-[51px]"
                  >
                    <span className="h-2 w-2 rounded-full bg-[#2563EB]" />
                  </span>

                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#E8F0FE] text-[#2563EB]">
                      <Icon size={18} />
                    </span>
                    <span className="font-mono-tech text-[12px] font-medium text-[#2563EB]">STEP {step.num}</span>
                    <h3 className="font-display text-[22px] font-semibold text-[#17233B]">{step.title}</h3>
                  </div>

                  <p className="mt-3 max-w-[740px] text-[15px] leading-[1.65] text-[#4A5975]">{step.summary}</p>
                  <ul className="mt-4 space-y-2">
                    {step.points.map((pt) => (
                      <li key={pt} className="flex items-start gap-2.5 text-[14px] text-[#4A5975]">
                        <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[#15803D]" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ol>

          <div className="mt-10 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-5 text-[14px] leading-relaxed text-[#92400E]">
            <strong>Normal configuration vs. testnet demo:</strong> Normal vault settings enforce 7–90 day check-in intervals and 3–30 day grace periods on-chain using mock tokens (<code className="font-mono-tech text-[12.5px]">USDCMock</code> / <code className="font-mono-tech text-[12.5px]">cUSDCMock</code>) on BNB Smart Chain Testnet (Chain ID 97). Any short-duration demo scenario runs strictly as a simulation or clearly labeled testnet walkthrough — never real assets or mainnet.
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="px-4 pb-20 md:pb-24">
        <div className="ek-container">
          <div className="flex flex-col items-start justify-between gap-6 rounded-[24px] bg-[#123C78] px-7 py-12 text-white md:flex-row md:items-center md:px-12">
            <div>
              <h2 className="font-display text-[28px] font-semibold sm:text-[34px]">Ready to explore further?</h2>
              <p className="mt-2 max-w-[520px] text-[15px] text-white/85">
                Try the interactive demo or open the Everkeep app to manage a FamilyVault on BNB Smart Chain Testnet.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onNavigate("/app")}
                className="ek-btn-press inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-[14px] font-semibold text-[#123C78] hover:bg-[#F0F5FF]"
              >
                Create your vault <ArrowRight size={15} />
              </button>
              <button
                type="button"
                onClick={() => onNavigate("/demo")}
                className="ek-btn-press inline-flex items-center rounded-full border border-white/40 bg-white/10 px-6 py-3 text-[14px] font-semibold text-white hover:bg-white/20"
              >
                Explore demo
              </button>
            </div>
          </div>
        </div>
      </section>
      </main>

      <Footer onNavigate={onNavigate} />
    </div>
  );
}
