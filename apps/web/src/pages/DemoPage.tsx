import { useState } from "react";
import { Footer } from "../components/Footer";
import { PageHero } from "../components/PageHero";
import { GuidedPreviewMode } from "../components/demo/GuidedPreviewMode";
import { LiveTestnetMode } from "../components/demo/LiveTestnetMode";
import { DEMO_MODE_LABELS, type DemoMode } from "../lib/demo/demoState";

interface DemoPageProps {
  onNavigate: (path: string) => void;
}

export function DemoPage({ onNavigate }: DemoPageProps) {
  const [mode, setMode] = useState<DemoMode>("guided_preview");

  return (
    <div className="min-h-screen bg-[var(--ek-bg)] text-[var(--ek-ink)]">
      <PageHero
        eyebrow="Interactive demo"
        title="Explore Everkeep before connecting a wallet."
        subtitle="Switch cleanly between an interactive Guided Preview simulation and read-only Live BNB Smart Chain Testnet (Chain ID 97) contract inspection."
        onNavigate={onNavigate}
      />

      <main className="ek-container py-12 md:py-16 space-y-8">
        {/* Explicit mode separation */}
        <div
          role="tablist"
          aria-label="Demo mode"
          className="inline-flex flex-wrap gap-2 rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-1.5"
        >
          {(["guided_preview", "live_testnet"] as DemoMode[]).map((m) => {
            const active = mode === m;
            return (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMode(m)}
                className={`ek-btn-press rounded-xl px-4 py-2.5 text-[13.5px] font-semibold transition-colors ${
                  active
                    ? "bg-[#2563EB] text-white shadow-sm"
                    : "text-[var(--ek-ink-secondary)] hover:bg-[var(--ek-surface-muted)] hover:text-[var(--ek-ink)]"
                }`}
              >
                {DEMO_MODE_LABELS[m]}
              </button>
            );
          })}
        </div>

        <div key={mode} className="ek-panel-enter">
          {mode === "guided_preview" ? (
            <GuidedPreviewMode />
          ) : (
            <LiveTestnetMode onNavigate={onNavigate} />
          )}
        </div>
      </main>

      <Footer onNavigate={onNavigate} />
    </div>
  );
}
