import { ArrowRight, CalendarClock, HeartHandshake, Lock, ShieldCheck, UserCheck } from "lucide-react";
import heroSky from "../assets/hero-sky.jpg";
import { Footer } from "../components/Footer";
import { HeroDashboardPreview } from "../components/HeroDashboardPreview";
import { Navbar } from "../components/Navbar";
import { ShowcasePlayer } from "../components/ShowcasePlayer";

interface LandingPageProps {
  onNavigate: (path: string) => void;
}

const STEPS = [
  {
    num: "01",
    title: "CREATE",
    body: "Connect your wallet and establish your dedicated family vault with owner-only control.",
  },
  {
    num: "02",
    title: "FUND",
    body: "Add funds using supported confidential ERC-7984 transfers encrypted directly on-chain.",
  },
  {
    num: "03",
    title: "CONFIGURE",
    body: "Add beneficiaries with encrypted shares, set your reserve split, and choose your check-in schedule.",
  },
  {
    num: "04",
    title: "STAY CONNECTED",
    body: "Check in periodically to maintain control of your vault and keep your family prepared.",
  },
];

export function LandingPage({ onNavigate }: LandingPageProps) {
  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div className="min-h-screen bg-[#F5F7FB] text-[#17233B]">
      <main>
      {/* SECTION 1: HERO — Atmospheric sky outer shell + rounded inner surface + overlapping preview */}
      <section className="ek-hero-shell px-3 pt-3 pb-24 sm:px-5 sm:pt-5 md:px-7 md:pt-7 md:pb-32">
        <div className="ek-hero-surface mx-auto max-w-[1360px]">
          {/* Local generated atmospheric sky background */}
          <img
            src={heroSky}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
          />
          {/* Subtle cerulean scrim for crisp white display typography contrast */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#0E3A7A]/55 via-[#174E9B]/35 to-[#123C78]/45"
          />

          <Navbar onNavigate={onNavigate} variant="overlay" />

          <div className="relative z-10 mx-auto max-w-[780px] px-5 pt-14 pb-44 text-center sm:pt-20 md:pt-24 md:pb-56">
            <h1 className="font-display text-[36px] leading-[1.08] font-semibold tracking-[-0.03em] text-white sm:text-[50px] md:text-[64px]">
              Protect what matters.
              <br />
              Prepare for what comes next.
            </h1>

            <p className="mx-auto mt-6 max-w-[590px] text-[15.5px] leading-[1.6] text-white/90 sm:text-[17.5px]">
              A private family vault built to protect your assets and help ensure they reach the people who matter, even when life takes an unexpected turn.
            </p>

            <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => onNavigate("/app")}
                className="ek-btn-press inline-flex w-full items-center justify-center gap-2 rounded-full bg-white px-7 py-3.5 text-[15px] font-semibold text-[#123C78] shadow-md transition-all hover:bg-[#F0F5FF] sm:w-auto"
              >
                Create your vault
                <ArrowRight size={16} />
              </button>
              <button
                type="button"
                onClick={() => scrollTo("how-it-works")}
                className="ek-btn-press inline-flex w-full items-center justify-center rounded-full border border-white/40 bg-white/10 px-7 py-3.5 text-[15px] font-semibold text-white backdrop-blur-xs transition-all hover:bg-white/20 sm:w-auto"
              >
                Explore how it works
              </button>
            </div>
          </div>
        </div>

        {/* Overlapping dashboard preview */}
        <div className="relative z-20 mx-auto -mt-36 max-w-[1080px] px-2 sm:-mt-40 md:-mt-48">
          <HeroDashboardPreview />
        </div>
      </section>

      {/* SECTION 2: TRUST STRIP */}
      <section className="border-b border-[#E2E8F2] bg-white py-12">
        <div className="ek-container grid grid-cols-1 gap-8 md:grid-cols-3">
          {[
            {
              icon: Lock,
              title: "Private by design.",
              body: "Balances and beneficiary shares are encrypted on-chain with Zama FHE.",
            },
            {
              icon: HeartHandshake,
              title: "Family focused.",
              body: "Calm, structured preparation built around the people you care about most.",
            },
            {
              icon: UserCheck,
              title: "Owner controlled.",
              body: "Non-upgradeable vaults with no admin keys, no sweeps, and no hidden custody.",
            },
          ].map((item) => (
            <div key={item.title} className="flex items-start gap-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E8F0FE] text-[#2563EB]">
                <item.icon size={19} />
              </div>
              <div>
                <h2 className="font-display text-[17px] font-semibold text-[#17233B]">{item.title}</h2>
                <p className="mt-1 text-[14px] leading-relaxed text-[#5B6B86]">{item.body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* SECTION 3: THE PROBLEM */}
      <section id="problem" className="py-20 md:py-28">
        <div className="ek-container grid grid-cols-1 items-start gap-12 lg:grid-cols-[1.15fr_1fr]">
          <div>
            <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
              Why Everkeep
            </p>
            <h2 className="mt-3 font-display text-[32px] leading-[1.14] font-semibold text-[#17233B] sm:text-[42px]">
              Your family shouldn&apos;t have to figure everything out alone.
            </h2>
          </div>
          <div className="space-y-5 text-[16px] leading-[1.7] text-[#4A5975]">
            <p>
              Life is unpredictable. When families hold digital assets, access often depends on a single person knowing which wallets exist, where keys live, and what wishes were intended.
            </p>
            <p>
              Without a clear plan, even close loved ones face stress, confusion, and difficult delays during moments that already ask enough of them.
            </p>
            <p className="font-medium text-[#17233B]">
              Everkeep gives you a quiet, private way to prepare — keeping full control while you are active, and a clear path forward if you cannot check in.
            </p>
          </div>
        </div>
      </section>

      {/* SECTION 4: AUTOMATED INTERACTIVE SHOWCASE */}
      <section id="showcase" className="bg-white py-20 md:py-28">
        <div className="ek-container">
          <div className="mb-10 max-w-[640px]">
            <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
              Inside the vault
            </p>
            <h2 className="mt-2 font-display text-[30px] leading-[1.15] font-semibold text-[#17233B] sm:text-[38px]">
              See how Everkeep works, step by step.
            </h2>
            <p className="mt-3 text-[15.5px] leading-relaxed text-[#5B6B86]">
              A silent, self-running walkthrough of the six stages of a family vault. Pause, replay, or jump to any stage at any time.
            </p>
          </div>
          <ShowcasePlayer />
        </div>
      </section>

      {/* SECTION 5: HOW IT WORKS */}
      <section id="how-it-works" className="py-20 md:py-28">
        <div className="ek-container">
          <div className="mb-14 max-w-[600px]">
            <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
              How it works
            </p>
            <h2 className="mt-2 font-display text-[30px] leading-[1.15] font-semibold text-[#17233B] sm:text-[40px]">
              Four calm steps to a prepared family vault.
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step) => (
              <div key={step.num} className="border-t-2 border-[#123C78] pt-5">
                <div className="font-mono-tech text-[13px] font-medium text-[#2563EB]">{step.num}</div>
                <h3 className="mt-2 font-display text-[20px] font-semibold text-[#17233B]">{step.title}</h3>
                <p className="mt-2.5 text-[14.5px] leading-relaxed text-[#5B6B86]">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 6: PRIVACY */}
      <section id="privacy" className="bg-[#123C78] py-20 text-white md:py-28">
        <div className="ek-container grid grid-cols-1 items-center gap-12 lg:grid-cols-2">
          <div>
            <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[#93C5FD]">
              Powered by Zama FHE
            </p>
            <h2 className="mt-3 font-display text-[32px] leading-[1.14] font-semibold sm:text-[42px]">
              Your financial life is yours. Keep it that way.
            </h2>
            <p className="mt-5 text-[16px] leading-[1.7] text-white/85">
              With fully homomorphic encryption on BNB Smart Chain Testnet, your protected balance, available balance, and individual beneficiary share percentages stay encrypted on-chain — even while smart contracts split deposits and verify that allocations add up to 100%.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-white/15 bg-white/8 p-5">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[#93C5FD]">
                <Lock size={15} /> Encrypted on-chain
              </div>
              <ul className="mt-3 space-y-2 text-[14px] text-white/90">
                <li>• Protected &amp; available balances</li>
                <li>• Deposit &amp; withdrawal amounts</li>
                <li>• Individual beneficiary shares</li>
                <li>• Encrypted email records in storage</li>
              </ul>
            </div>

            <div className="rounded-2xl border border-white/15 bg-white/5 p-5">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-white/80">
                <ShieldCheck size={15} /> Remains public
              </div>
              <ul className="mt-3 space-y-2 text-[14px] text-white/75">
                <li>• Wallet &amp; vault addresses</li>
                <li>• Transaction metadata &amp; timestamps</li>
                <li>• Vault lifecycle status &amp; events</li>
                <li>• Reserve ratio &amp; check-in schedule</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 7: FAMILY PROTECTION */}
      <section id="protection" className="py-20 md:py-28">
        <div className="ek-container">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-[1.05fr_1fr]">
            <div>
              <p className="font-mono-tech text-[12px] font-medium uppercase tracking-[0.08em] text-[#2563EB]">
                Family protection
              </p>
              <h2 className="mt-3 font-display text-[32px] leading-[1.14] font-semibold text-[#17233B] sm:text-[40px]">
                Protection is more than holding assets.
                <br />
                It&apos;s preparing for the people you love.
              </h2>
              <p className="mt-5 text-[15.5px] leading-[1.7] text-[#4A5975]">
                Every detail of Everkeep is designed around real human rhythms — giving you predictable controls today and clear, fair rules if succession ever becomes eligible. No system can promise absolute protection, so Everkeep focuses on transparency, owner consent, and atomic on-chain execution.
              </p>
            </div>

            <div className="divide-y divide-[#E2E8F2] border-y border-[#E2E8F2]">
              {[
                {
                  icon: UserCheck,
                  title: "Confidential beneficiary management",
                  body: "Designate up to five recipient wallets with KMS-verified encrypted allocation totals. Beneficiaries do not need Everkeep accounts or mandatory wallet binding to receive funds.",
                },
                {
                  icon: CalendarClock,
                  title: "Check-in intervals & grace periods",
                  body: "Set a 7–90 day interval plus a 3–30 day grace window. Late check-ins are still accepted any time before execution.",
                },
                {
                  icon: ShieldCheck,
                  title: "Atomic distribution on eligibility",
                  body: "If the deadline passes while unpaused, succession executes all-or-nothing across every recipient — if one transfer fails, all roll back.",
                },
              ].map((row) => (
                <div key={row.title} className="flex items-start gap-4 py-5">
                  <row.icon size={19} className="mt-0.5 shrink-0 text-[#2563EB]" />
                  <div>
                    <h3 className="font-display text-[17px] font-semibold text-[#17233B]">{row.title}</h3>
                    <p className="mt-1 text-[14px] leading-relaxed text-[#5B6B86]">{row.body}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 8: FINAL CTA */}
      <section className="px-4 pb-20 md:pb-28">
        <div className="ek-container">
          <div className="overflow-hidden rounded-[28px] bg-gradient-to-br from-[#123C78] via-[#1B4E99] to-[#2563EB] px-6 py-16 text-center text-white shadow-[var(--ek-shadow-lg)] md:px-12 md:py-20">
            <h2 className="mx-auto max-w-[680px] font-display text-[32px] leading-[1.12] font-semibold sm:text-[44px]">
              A little preparation can make a lasting difference.
            </h2>
            <p className="mx-auto mt-4 max-w-[520px] text-[15.5px] leading-relaxed text-white/85">
              Explore the interactive demo or open the Everkeep app to prepare your family vault on BNB Smart Chain Testnet.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => onNavigate("/app")}
                className="ek-btn-press inline-flex w-full items-center justify-center gap-2 rounded-full bg-white px-7 py-3.5 text-[15px] font-semibold text-[#123C78] transition-all hover:bg-[#F0F5FF] sm:w-auto"
              >
                Create your Everkeep vault
                <ArrowRight size={16} />
              </button>
              <button
                type="button"
                onClick={() => onNavigate("/demo")}
                className="ek-btn-press inline-flex w-full items-center justify-center rounded-full border border-white/40 bg-white/10 px-7 py-3.5 text-[15px] font-semibold text-white transition-all hover:bg-white/20 sm:w-auto"
              >
                Explore the demo
              </button>
            </div>
          </div>
        </div>
      </section>
      </main>

      {/* SECTION 9: FOOTER */}
      <Footer onNavigate={onNavigate} />
    </div>
  );
}
