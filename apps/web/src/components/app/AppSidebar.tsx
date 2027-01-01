import { ExternalLink } from "lucide-react";
import { useTheme } from "../../context/ThemeContext";
import { Logo } from "../Logo";
import { APP_NAV_ITEMS, isNavItemActive } from "./navItems";

interface AppSidebarProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

export function AppSidebar({ currentPath, onNavigate }: AppSidebarProps) {
  const { theme } = useTheme();

  return (
    <aside className="hidden w-[252px] shrink-0 flex-col border-r border-[var(--ek-border)] bg-[var(--ek-surface)] lg:flex lg:sticky lg:top-0 lg:h-screen">
      <div className="flex h-[68px] items-center border-b border-[var(--ek-border)] px-6">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onNavigate("/");
          }}
          aria-label="Everkeep public home"
          className="rounded-lg"
        >
          <Logo variant={theme === "dark" ? "light" : "dark"} compact />
        </a>
      </div>

      <nav aria-label="Application navigation" className="flex-1 overflow-y-auto px-3 py-5">
        <p className="mb-2 px-3 font-mono-tech text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ek-ink-muted)]">
          Workspace
        </p>
        <ul className="space-y-1">
          {APP_NAV_ITEMS.map((item) => {
            const active = isNavItemActive(item, currentPath);
            const Icon = item.icon;
            return (
              <li key={item.path}>
                <a
                  href={item.path}
                  aria-current={active ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate(item.path);
                  }}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-medium transition-colors ${
                    active
                      ? "bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]"
                      : "text-[var(--ek-ink-secondary)] hover:bg-[var(--ek-surface-muted)] hover:text-[var(--ek-ink)]"
                  }`}
                >
                  <Icon size={18} aria-hidden="true" />
                  <span>{item.label}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="border-t border-[var(--ek-border)] p-4">
        <div className="rounded-xl bg-[var(--ek-bg)] p-3.5">
          <p className="text-[12px] font-semibold text-[var(--ek-ink)]">BNB Testnet</p>
          <p className="mt-0.5 text-[11.5px] text-[var(--ek-ink-muted)]">
            Testnet mode · Mock assets only
          </p>
          <a
            href="/docs"
            onClick={(e) => {
              e.preventDefault();
              onNavigate("/docs");
            }}
            className="mt-2.5 inline-flex items-center gap-1 text-[12px] font-medium text-[var(--ek-primary)] hover:underline"
          >
            Help &amp; docs <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
      </div>
    </aside>
  );
}
