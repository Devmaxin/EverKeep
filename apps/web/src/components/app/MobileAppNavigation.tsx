import { Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { APP_NAV_ITEMS, APP_SECONDARY_NAV_ITEMS, isNavItemActive } from "./navItems";

interface MobileAppNavigationProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

export function MobileAppNavigation({ currentPath, onNavigate }: MobileAppNavigationProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (moreOpen) {
      wasOpenRef.current = true;
      closeBtnRef.current?.focus();
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      moreBtnRef.current?.focus();
    }
  }, [moreOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [moreOpen]);

  const primaryItems = APP_NAV_ITEMS.filter((item) => item.mobilePrimary);
  const secondaryItems = [
    ...APP_NAV_ITEMS.filter((item) => !item.mobilePrimary),
    ...APP_SECONDARY_NAV_ITEMS,
  ];

  const go = (path: string) => {
    setMoreOpen(false);
    onNavigate(path);
  };

  return (
    <>
      {moreOpen && (
        <div
          className="ek-modal-backdrop fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={() => setMoreOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="More navigation options"
            onClick={(e) => e.stopPropagation()}
            className="ek-panel-enter absolute inset-x-0 bottom-0 max-h-[80vh] overflow-y-auto rounded-t-3xl border-t border-[var(--ek-border)] bg-[var(--ek-surface)] p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <p className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">More</p>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--ek-surface-muted)] text-[var(--ek-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ek-primary)]"
              >
                <X size={18} />
              </button>
            </div>
            <ul className="space-y-1">
              {secondaryItems.map((item) => {
                const active = isNavItemActive(item, currentPath);
                const Icon = item.icon;
                return (
                  <li key={item.path}>
                    <a
                      href={item.path}
                      onClick={(e) => {
                        e.preventDefault();
                        go(item.path);
                      }}
                      className={`flex items-center gap-3 rounded-xl px-4 py-3 text-[15px] font-medium ${
                        active
                          ? "bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]"
                          : "text-[var(--ek-ink)] hover:bg-[var(--ek-surface-muted)]"
                      }`}
                    >
                      <Icon size={18} aria-hidden="true" />
                      <span>{item.label}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      <nav
        aria-label="Mobile app navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--ek-border)] bg-[var(--ek-surface)]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm lg:hidden"
      >
        <div className="grid grid-cols-5">
          {primaryItems.map((item) => {
            const active = isNavItemActive(item, currentPath);
            const Icon = item.icon;
            return (
              <a
                key={item.path}
                href={item.path}
                aria-current={active ? "page" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  go(item.path);
                }}
                className={`flex min-h-[60px] flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium ${
                  active ? "text-[var(--ek-primary)]" : "text-[var(--ek-ink-muted)]"
                }`}
              >
                <Icon size={19} aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </a>
            );
          })}
          <button
            ref={moreBtnRef}
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            aria-label="More navigation"
            className={`flex min-h-[60px] flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium ${
              secondaryItems.some((s) => isNavItemActive(s, currentPath))
                ? "text-[var(--ek-primary)]"
                : "text-[var(--ek-ink-muted)]"
            }`}
          >
            <Menu size={19} aria-hidden="true" />
            <span>More</span>
          </button>
        </div>
      </nav>
    </>
  );
}
