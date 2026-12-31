import {
  ArrowDownLeft,
  CalendarClock,
  CheckCircle2,
  EyeOff,
  LayoutDashboard,
  Lock,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";
import { Logo } from "./Logo";

const BENEFICIARIES = [
  { name: "Hannah O.", role: "Spouse", initials: "HO", status: "Verified" },
  { name: "Daniel O.", role: "Son", initials: "DO", status: "Verified" },
  { name: "Maya K.", role: "Sister", initials: "MK", status: "Wallet bound" },
];

const ACTIVITY = [
  { label: "Confidential deposit accepted", time: "2 days ago", tone: "success" as const },
  { label: "Owner check-in confirmed", time: "4 days ago", tone: "neutral" as const },
  { label: "Beneficiary verification completed", time: "9 days ago", tone: "neutral" as const },
];

export function HeroDashboardPreview() {
  return (
    <div
      className="relative mx-auto w-full max-w-[1040px] rounded-[22px] border border-white/70 bg-white p-2.5 shadow-[var(--ek-shadow-preview)] md:rounded-[26px] md:p-3.5"
      role="region"
      aria-label="Illustrative Everkeep family vault dashboard preview"
    >
      <div className="overflow-hidden rounded-[16px] border border-[#E6ECF5] bg-[#F8FAFD] md:rounded-[18px]">
        {/* Top bar inside dashboard preview */}
        <div className="flex items-center justify-between border-b border-[#E6ECF5] bg-white px-4 py-3 md:px-6">
          <div className="flex items-center gap-3">
            <div className="md:hidden">
              <Logo compact />
            </div>
            <span className="hidden items-center gap-2 text-[12px] font-medium text-[#4A5975] md:inline-flex">
              <ShieldCheck size={14} className="text-[#15803D]" />
              Family Vault · Active &amp; Protected
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF2F8] px-2.5 py-1 text-[11px] font-medium text-[#4A5975]">
              <Lock size={11} className="text-[#2563EB]" />
              Illustrative preview
            </span>
            <span className="hidden rounded-full bg-[#DCFCE7] px-2.5 py-1 text-[11px] font-semibold text-[#15803D] sm:inline-flex">
              Chain 97
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[190px_1fr]">
          {/* Sidebar — desktop only */}
          <aside className="hidden flex-col justify-between border-r border-[#E6ECF5] bg-white p-4 md:flex">
            <div>
              <div className="mb-6 px-2">
                <Logo compact />
              </div>
              <div className="space-y-1">
                {[
                  { label: "Overview", icon: LayoutDashboard, active: true },
                  { label: "Confidential Balance", icon: Lock, active: false },
                  { label: "Beneficiaries", icon: Users, active: false },
                  { label: "Check-in Schedule", icon: CalendarClock, active: false },
                  { label: "Vault Settings", icon: Settings, active: false },
                ].map((item) => (
                  <div
                    key={item.label}
                    className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium ${
                      item.active ? "bg-[#E8F0FE] text-[#123C78]" : "text-[#5B6B86]"
                    }`}
                  >
                    <item.icon size={15} />
                    <span>{item.label}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-[#E6ECF5] bg-[#F5F7FB] p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#17233B]">
                <EyeOff size={12} className="text-[#2563EB]" />
                Encrypted state
              </div>
              <p className="mt-1 text-[11px] leading-snug text-[#6C7A94]">
                Balances &amp; splits stay encrypted on-chain via Zama FHE.
              </p>
            </div>
          </aside>

          {/* Main preview content */}
          <div className="space-y-4 p-4 md:p-6">
            {/* Top cards grid */}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {/* Confidential balance card */}
              <div className="rounded-2xl bg-gradient-to-br from-[#123C78] to-[#2563EB] p-4 text-white shadow-sm sm:col-span-2 lg:col-span-1">
                <div className="flex items-center justify-between text-[12px] text-white/80">
                  <span>Confidential balance</span>
                  <Lock size={14} />
                </div>
                <div className="mt-3 font-display text-[26px] font-semibold tracking-tight">
                  •••••• <span className="text-[14px] font-normal text-white/80">cUSDC</span>
                </div>
                <div className="mt-3">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                    <div className="h-full w-[70%] rounded-full bg-white" />
                  </div>
                  <div className="mt-1.5 flex justify-between text-[11px] text-white/80">
                    <span>Protected 70%</span>
                    <span>Available 30%</span>
                  </div>
                </div>
              </div>

              {/* Next check-in card */}
              <div className="rounded-2xl border border-[#E6ECF5] bg-white p-4">
                <div className="flex items-center justify-between text-[12px] text-[#5B6B86]">
                  <span>Upcoming check-in</span>
                  <CalendarClock size={14} className="text-[#2563EB]" />
                </div>
                <div className="mt-3 font-display text-[24px] font-semibold text-[#17233B]">
                  11 days left
                </div>
                <p className="mt-1 text-[12px] text-[#6C7A94]">
                  14-day interval · 7-day grace window
                </p>
              </div>

              {/* Vault status card */}
              <div className="rounded-2xl border border-[#E6ECF5] bg-white p-4 sm:col-span-2 lg:col-span-1">
                <div className="flex items-center justify-between text-[12px] text-[#5B6B86]">
                  <span>Vault status</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[11px] font-semibold text-[#15803D]">
                    <CheckCircle2 size={11} /> Active
                  </span>
                </div>
                <div className="mt-3 font-display text-[24px] font-semibold text-[#17233B]">
                  3 beneficiaries
                </div>
                <p className="mt-1 text-[12px] text-[#6C7A94]">
                  Encrypted allocation rules verified
                </p>
              </div>
            </div>

            {/* Bottom row: Beneficiaries & Activity */}
            <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
              <div className="rounded-2xl border border-[#E6ECF5] bg-white p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-[#17233B]">Beneficiaries</h3>
                  <span className="text-[11px] text-[#6C7A94]">Shares encrypted</span>
                </div>
                <div className="space-y-2.5">
                  {BENEFICIARIES.map((b) => (
                    <div key={b.name} className="flex items-center justify-between rounded-xl bg-[#F8FAFD] px-3 py-2">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#E8F0FE] text-[11px] font-semibold text-[#123C78]">
                          {b.initials}
                        </span>
                        <div>
                          <div className="text-[12.5px] font-semibold text-[#17233B]">{b.name}</div>
                          <div className="text-[11px] text-[#6C7A94]">{b.role}</div>
                        </div>
                      </div>
                      <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[10.5px] font-semibold text-[#15803D]">
                        {b.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-[#E6ECF5] bg-white p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-[#17233B]">Recent activity</h3>
                  <span className="text-[11px] text-[#6C7A94]">Sample events</span>
                </div>
                <div className="space-y-2.5">
                  {ACTIVITY.map((a) => (
                    <div key={a.label} className="flex items-center justify-between rounded-xl bg-[#F8FAFD] px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`flex h-7 w-7 items-center justify-center rounded-full ${
                            a.tone === "success" ? "bg-[#DCFCE7] text-[#15803D]" : "bg-[#E8F0FE] text-[#2563EB]"
                          }`}
                        >
                          {a.tone === "success" ? <ArrowDownLeft size={14} /> : <CheckCircle2 size={14} />}
                        </span>
                        <span className="text-[12.5px] font-medium text-[#17233B]">{a.label}</span>
                      </div>
                      <span className="shrink-0 text-[11px] text-[#6C7A94]">{a.time}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
