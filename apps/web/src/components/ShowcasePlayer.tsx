import { useEffect, useRef, useState } from "react";
import {
  CalendarClock,
  CheckCircle2,
  GitBranch,
  Lock,
  Pause,
  Play,
  RotateCcw,
  Shield,
  Sliders,
  Users,
} from "lucide-react";

const SCENE_DURATION_MS = 6000; // 6 scenes * 6s = 36s total sequence

interface SceneDef {
  id: string;
  step: string;
  title: string;
  summary: string;
  icon: typeof Shield;
}

const SCENES: SceneDef[] = [
  {
    id: "create",
    step: "01",
    title: "CREATE",
    summary: "Establish a dedicated, non-upgradeable family vault bound to your wallet.",
    icon: Shield,
  },
  {
    id: "protect",
    step: "02",
    title: "PROTECT",
    summary: "Fund your vault with confidential ERC-7984 transfers encrypted on-chain.",
    icon: Lock,
  },
  {
    id: "allocate",
    step: "03",
    title: "ALLOCATE",
    summary: "Designate up to five beneficiaries with encrypted allocation shares.",
    icon: Users,
  },
  {
    id: "connect",
    step: "04",
    title: "STAY CONNECTED",
    summary: "Check in on your schedule with optional reminders and a grace window.",
    icon: CalendarClock,
  },
  {
    id: "control",
    step: "05",
    title: "MAINTAIN CONTROL",
    summary: "Adjust reserve ratios, schedules, or pause flags whenever life shifts.",
    icon: Sliders,
  },
  {
    id: "succession",
    step: "06",
    title: "SUCCESSION",
    summary: "If eligibility is reached, funds distribute atomically to verified recipients.",
    icon: GitBranch,
  },
];

function SceneVisual({ index }: { index: number }) {
  switch (index) {
    case 0:
      return (
        <div key="s0" className="ek-scene-enter space-y-4">
          <div className="flex items-center justify-between border-b border-[#E6ECF5] pb-3">
            <span className="text-[13px] font-semibold text-[#17233B]">New Family Vault</span>
            <span className="rounded-full bg-[#E8F0FE] px-2.5 py-0.5 text-[11px] font-semibold text-[#123C78]">
              Draft → Created
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-[#F5F7FB] p-3.5">
              <div className="text-[11px] text-[#6C7A94]">Owner Wallet</div>
              <div className="mt-1 font-mono-tech text-[12px] font-medium text-[#17233B]">0x9607...3F48</div>
            </div>
            <div className="rounded-xl bg-[#F5F7FB] p-3.5">
              <div className="text-[11px] text-[#6C7A94]">Default Reserve Split</div>
              <div className="mt-1 font-display text-[15px] font-semibold text-[#17233B]">70% Protected / 30% Available</div>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-[#DCFCE7] bg-[#F0FDF4] px-3.5 py-2.5 text-[12.5px] text-[#15803D]">
            <CheckCircle2 size={15} />
            <span>Dedicated vault contract prepared — owner-only control, zero admin keys.</span>
          </div>
        </div>
      );
    case 1:
      return (
        <div key="s1" className="ek-scene-enter space-y-4">
          <div className="flex items-center justify-between border-b border-[#E6ECF5] pb-3">
            <span className="text-[13px] font-semibold text-[#17233B]">Confidential Deposit Flow</span>
            <span className="rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-[#15803D]">
              Encrypted on-chain
            </span>
          </div>
          <div className="rounded-2xl bg-gradient-to-br from-[#123C78] to-[#2563EB] p-4 text-white">
            <div className="text-[11px] text-white/75">Vault Protected &amp; Available Buckets</div>
            <div className="mt-2 font-display text-[26px] font-semibold">•••••• cUSDCMock</div>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/20">
              <div className="h-full w-[70%] rounded-full bg-white transition-all duration-700" />
            </div>
            <div className="mt-2 flex justify-between text-[11px] text-white/80">
              <span>Protected bucket (encrypted)</span>
              <span>Available bucket (encrypted)</span>
            </div>
          </div>
          <p className="text-[12px] text-[#6C7A94]">
            Transfer amounts are encrypted client-side before submission; only the owner can decrypt their balance handles.
          </p>
        </div>
      );
    case 2:
      return (
        <div key="s2" className="ek-scene-enter space-y-3">
          <div className="flex items-center justify-between border-b border-[#E6ECF5] pb-3">
            <span className="text-[13px] font-semibold text-[#17233B]">Beneficiary Set</span>
            <span className="text-[11px] font-medium text-[#6C7A94]">Sum verified = 100% (encrypted)</span>
          </div>
          {[
            { name: "Hannah O.", note: "Email verified · Wallet bound" },
            { name: "Daniel O.", note: "Email verified · Wallet bound" },
            { name: "Maya K.", note: "Email verified · Wallet bound" },
          ].map((b) => (
            <div key={b.name} className="flex items-center justify-between rounded-xl bg-[#F5F7FB] px-3.5 py-2.5">
              <div>
                <div className="text-[13px] font-semibold text-[#17233B]">{b.name}</div>
                <div className="text-[11px] text-[#6C7A94]">{b.note}</div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-[#123C78] shadow-xs">
                <Lock size={11} /> •••%
              </span>
            </div>
          ))}
        </div>
      );
    case 3:
      return (
        <div key="s3" className="ek-scene-enter space-y-4">
          <div className="flex items-center justify-between border-b border-[#E6ECF5] pb-3">
            <span className="text-[13px] font-semibold text-[#17233B]">Check-in Schedule &amp; Reminders</span>
            <span className="rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-[#15803D]">
              Active
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="rounded-xl bg-[#F5F7FB] p-3">
              <div className="font-display text-[20px] font-semibold text-[#17233B]">14d</div>
              <div className="text-[11px] text-[#6C7A94]">Interval</div>
            </div>
            <div className="rounded-xl bg-[#F5F7FB] p-3">
              <div className="font-display text-[20px] font-semibold text-[#17233B]">7d</div>
              <div className="text-[11px] text-[#6C7A94]">Grace period</div>
            </div>
            <div className="rounded-xl bg-[#E8F0FE] p-3">
              <div className="font-display text-[20px] font-semibold text-[#123C78]">11d</div>
              <div className="text-[11px] text-[#123C78]">Remaining</div>
            </div>
          </div>
          <div className="rounded-xl border border-[#E6ECF5] bg-white px-3.5 py-2.5 text-[12.5px] text-[#4A5975]">
            Automated email reminders trigger before the deadline. Check in directly with your wallet or via a short-lived signed relay.
          </div>
        </div>
      );
    case 4:
      return (
        <div key="s4" className="ek-scene-enter space-y-3">
          <div className="flex items-center justify-between border-b border-[#E6ECF5] pb-3">
            <span className="text-[13px] font-semibold text-[#17233B]">Owner Controls &amp; Safety Flags</span>
            <span className="text-[11px] font-medium text-[#2563EB]">Owner-only</span>
          </div>
          {[
            { label: "Reserve ratio (future deposits)", value: "70% Protected" },
            { label: "Deposits", value: "Enabled" },
            { label: "Available withdrawals", value: "Enabled" },
            { label: "Succession pause flag", value: "Off" },
          ].map((item) => (
            <div key={item.label} className="flex items-center justify-between rounded-xl bg-[#F5F7FB] px-3.5 py-2.5">
              <span className="text-[12.5px] text-[#4A5975]">{item.label}</span>
              <span className="text-[12.5px] font-semibold text-[#17233B]">{item.value}</span>
            </div>
          ))}
        </div>
      );
    default:
      return (
        <div key="s5" className="ek-scene-enter space-y-4">
          <div className="flex items-center justify-between border-b border-[#E6ECF5] pb-3">
            <span className="text-[13px] font-semibold text-[#17233B]">Illustrative Succession Execution</span>
            <span className="rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-semibold text-[#B45309]">
              Simulated
            </span>
          </div>
          <div className="rounded-xl bg-[#F5F7FB] p-3.5 text-[12.5px] leading-relaxed text-[#4A5975]">
            Once the check-in interval and grace period expire with succession unpaused, anyone may trigger atomic on-chain distribution across all verified beneficiaries.
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {["Hannah O.", "Daniel O.", "Maya K."].map((name) => (
              <div key={name} className="flex items-center gap-2 rounded-xl border border-[#DCFCE7] bg-[#F0FDF4] px-3 py-2 text-[12px] font-medium text-[#15803D]">
                <CheckCircle2 size={14} />
                <span>{name}</span>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-[#6C7A94]">
            All-or-nothing transaction: if any recipient transfer reverts, the entire succession rolls back.
          </p>
        </div>
      );
  }
}

export function ShowcasePlayer() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [hasEntered, setHasEntered] = useState(false);
  const [progress, setProgress] = useState(0);

  // Respect prefers-reduced-motion
  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  // Auto-start when section enters the viewport
  useEffect(() => {
    const el = containerRef.current;
    if (!el || reducedMotion) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !hasEntered) {
          setHasEntered(true);
          setPlaying(true);
        }
      },
      { threshold: 0.25 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasEntered, reducedMotion]);

  // Smooth progress timer across all 6 scenes (~36s total)
  useEffect(() => {
    if (!playing || reducedMotion) return;
    const tickMs = 100;
    const timer = window.setInterval(() => {
      setProgress((prev) => {
        const next = prev + (tickMs / SCENE_DURATION_MS) * 100;
        if (next >= 100) {
          setActive((curr) => (curr + 1) % SCENES.length);
          return 0;
        }
        return next;
      });
    }, tickMs);
    return () => window.clearInterval(timer);
  }, [playing, reducedMotion]);

  const selectScene = (idx: number) => {
    setActive(idx);
    setProgress(0);
  };

  const replay = () => {
    setActive(0);
    setProgress(0);
    if (!reducedMotion) setPlaying(true);
  };

  const current = SCENES[active];

  return (
    <div
      ref={containerRef}
      className="overflow-hidden rounded-[24px] border border-[#E2E8F2] bg-white shadow-[var(--ek-shadow-md)]"
    >
      {/* Top control bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6ECF5] bg-[#F8FAFD] px-5 py-3.5 md:px-7">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-2 w-2 rounded-full bg-[#2563EB]" aria-hidden="true" />
          <span className="text-[12.5px] font-semibold text-[#17233B]">
            Interactive Product Showcase
          </span>
          <span className="rounded-full bg-[#EEF2F8] px-2.5 py-0.5 text-[11px] font-medium text-[#5B6B86]">
            Simulated · Illustrative data
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pause showcase" : "Play showcase"}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE4F0] bg-white px-3.5 py-1.5 text-[12px] font-semibold text-[#17233B] hover:bg-[#F5F7FB]"
          >
            {playing ? <Pause size={13} /> : <Play size={13} />}
            {playing ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            onClick={replay}
            aria-label="Replay showcase from step 1"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE4F0] bg-white px-3.5 py-1.5 text-[12px] font-semibold text-[#17233B] hover:bg-[#F5F7FB]"
          >
            <RotateCcw size={13} />
            Replay
          </button>
        </div>
      </div>

      {/* Main split content */}
      <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr]">
        {/* Stage selector */}
        <div className="border-b border-[#E6ECF5] p-3 lg:border-r lg:border-b-0 lg:p-5" role="tablist" aria-label="Showcase stages">
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-1">
            {SCENES.map((scene, idx) => {
              const Icon = scene.icon;
              const isActive = idx === active;
              return (
                <button
                  key={scene.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => selectScene(idx)}
                  className={`group relative overflow-hidden rounded-xl px-3.5 py-3 text-left transition-colors ${
                    isActive ? "bg-[#E8F0FE] text-[#123C78]" : "text-[#4A5975] hover:bg-[#F5F7FB]"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Icon size={15} className={isActive ? "text-[#2563EB]" : "text-[#8A97AE]"} />
                    <span className="font-mono-tech text-[11px] font-medium opacity-70">{scene.step}</span>
                    <span className="text-[12.5px] font-semibold tracking-tight">{scene.title}</span>
                  </div>
                  {isActive && (
                    <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/80">
                      <div
                        className="h-full rounded-full bg-[#2563EB] transition-[width] duration-100 ease-linear"
                        style={{ width: `${reducedMotion ? 100 : progress}%` }}
                      />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Visual stage */}
        <div className="flex flex-col justify-between p-6 md:p-8 lg:p-10">
          <div className="mb-6">
            <div className="font-mono-tech text-[12px] font-medium text-[#2563EB]">
              STEP {current.step} · {current.title}
            </div>
            <h3 className="mt-1.5 font-display text-[22px] font-semibold text-[#17233B] md:text-[26px]">
              {current.summary}
            </h3>
          </div>

          <div className="rounded-2xl border border-[#E6ECF5] bg-white p-5 shadow-xs md:p-6">
            <SceneVisual index={active} />
          </div>
        </div>
      </div>
    </div>
  );
}
