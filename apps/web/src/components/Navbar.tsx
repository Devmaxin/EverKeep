import { useEffect, useState } from "react";
import { Menu, X } from "lucide-react";
import { Logo } from "./Logo";

interface NavbarProps {
  onNavigate: (path: string) => void;
  variant?: "overlay" | "solid";
}

const NAV_LINKS = [
  { label: "How it works", href: "/how-it-works" },
  { label: "Privacy", href: "/privacy" },
  { label: "FAQ", href: "/faq" },
  { label: "Docs", href: "/docs" },
  { label: "Demo", href: "/demo" },
  { label: "Beneficiary", href: "/beneficiary" },
];

export function Navbar({ onNavigate, variant = "overlay" }: NavbarProps) {
  const [open, setOpen] = useState(false);
  const isOverlay = variant === "overlay";

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    setOpen(false);
    if (href.startsWith("/#")) {
      const id = href.slice(2);
      const el = document.getElementById(id);
      if (el) {
        e.preventDefault();
        el.scrollIntoView({ behavior: "smooth" });
        return;
      }
      e.preventDefault();
      onNavigate("/");
      setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }), 80);
      return;
    }
    e.preventDefault();
    onNavigate(href);
  };

  return (
    <header className={`relative z-30 w-full ${isOverlay ? "" : "border-b border-[#E2E8F2] bg-white"}`}>
      <div className="mx-auto flex max-w-[1160px] items-center justify-between px-5 py-4 md:px-8 md:py-5">
        <a
          href="/"
          onClick={(e) => handleLink(e, "/")}
          className="rounded-lg focus-visible:outline-white"
          aria-label="Everkeep home"
        >
          <Logo variant={isOverlay ? "light" : "dark"} compact />
        </a>

        {/* Desktop navigation */}
        <nav aria-label="Primary navigation" className="hidden items-center gap-8 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.label}
              href={link.href}
              onClick={(e) => handleLink(e, link.href)}
              className={`text-[14px] font-medium transition-opacity hover:opacity-100 ${
                isOverlay
                  ? "text-white/90 hover:text-white focus-visible:outline-white"
                  : "text-[#4A5975] hover:text-[#17233B]"
              }`}
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-3 md:flex">
          <a
            href="/app"
            onClick={(e) => handleLink(e, "/app")}
            className={`ek-btn-press inline-flex items-center justify-center rounded-full px-5 py-2.5 text-[14px] font-semibold transition-all ${
              isOverlay
                ? "bg-white text-[#123C78] shadow-sm hover:bg-[#F0F5FF] focus-visible:outline-white"
                : "bg-[#2563EB] text-white hover:bg-[#1D4ED8]"
            }`}
          >
            Open App
          </a>
        </div>

        {/* Mobile actions */}
        <div className="flex items-center gap-2 md:hidden">
          <a
            href="/app"
            onClick={(e) => handleLink(e, "/app")}
            className={`ek-btn-press inline-flex items-center rounded-full px-3.5 py-1.5 text-[13px] font-semibold ${
              isOverlay ? "bg-white text-[#123C78]" : "bg-[#2563EB] text-white"
            }`}
          >
            Open App
          </a>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="mobile-nav-panel"
            aria-label={open ? "Close navigation menu" : "Open navigation menu"}
            className={`ek-btn-press inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
              isOverlay
                ? "border-white/30 bg-white/10 text-white hover:bg-white/20"
                : "border-[#E2E8F2] bg-[#F5F7FB] text-[#17233B]"
            }`}
          >
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </div>

      {/* Mobile drawer */}
      {open && (
        <div
          id="mobile-nav-panel"
          className="ek-drawer-enter absolute inset-x-4 top-[66px] z-50 rounded-2xl border border-[#DCE4F0] bg-white p-3.5 shadow-2xl md:hidden"
        >
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {NAV_LINKS.map((link) => (
              <a
                key={link.label}
                href={link.href}
                onClick={(e) => handleLink(e, link.href)}
                className="rounded-xl px-4 py-3 text-[15px] font-medium text-[#17233B] transition-colors hover:bg-[#F5F7FB]"
              >
                {link.label}
              </a>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
}
