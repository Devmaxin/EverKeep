import { ChevronDown, HelpCircle, LogOut, Shield, Unplug, User } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { truncateAddress } from "../../lib/wallet";
import { ConfirmDialog } from "../ui/Feedback";
import { ThemeToggle } from "../ui/ThemeToggle";

interface UserMenuProps {
  onNavigate: (path: string) => void;
}

export function UserMenu({ onNavigate }: UserMenuProps) {
  const { user, walletAddress, walletSource, logout, disconnectWallet } = useAuth();
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const displayAddress = user?.walletAddress ?? walletAddress;

  const handleConfirmLogout = async () => {
    setSigningOut(true);
    const ok = await logout();
    setSigningOut(false);
    setConfirmOpen(false);
    setOpen(false);
    if (ok) {
      onNavigate("/");
    }
  };

  const handleDisconnectWallet = async () => {
    setOpen(false);
    await disconnectWallet();
    onNavigate("/app/connect");
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Account menu"
        className="inline-flex h-9 items-center gap-2 rounded-full border border-[var(--ek-border)] bg-[var(--ek-surface)] px-2.5 text-[13px] font-medium text-[var(--ek-ink)] transition-colors hover:bg-[var(--ek-surface-muted)]"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
          <User size={14} aria-hidden="true" />
        </span>
        <ChevronDown size={14} className="text-[var(--ek-ink-muted)]" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          className="ek-drawer-enter absolute right-0 z-40 mt-2 w-[264px] rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-2 shadow-xl"
        >
          <div className="border-b border-[var(--ek-border)] px-3 py-2.5">
            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--ek-ink-muted)]">
              Signed-in wallet
            </p>
            <p className="mt-1 font-mono-tech text-[13px] font-medium text-[var(--ek-ink)]">
              {displayAddress ? truncateAddress(displayAddress, 8, 6) : "—"}
            </p>
            {user?.emailMasked && (
              <p className="mt-1 text-[12px] text-[var(--ek-ink-secondary)]">
                {user.emailMasked} {user.emailVerified ? "(verified)" : "(unverified)"}
              </p>
            )}
          </div>

          <div className="py-1.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onNavigate("/app/security");
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] text-[var(--ek-ink-secondary)] hover:bg-[var(--ek-surface-muted)] hover:text-[var(--ek-ink)]"
            >
              <Shield size={16} />
              Security settings
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onNavigate("/app/help");
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] text-[var(--ek-ink-secondary)] hover:bg-[var(--ek-surface-muted)] hover:text-[var(--ek-ink)]"
            >
              <HelpCircle size={16} />
              Help &amp; guides
            </button>
            <div className="flex items-center justify-between px-3 py-2 text-[13.5px] text-[var(--ek-ink-secondary)]">
              <span>Appearance</span>
              <ThemeToggle />
            </div>
          </div>

          <div className="border-t border-[var(--ek-border)] pt-1.5 space-y-0.5">
            {displayAddress && (
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleDisconnectWallet()}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] text-[var(--ek-ink-secondary)] hover:bg-[var(--ek-surface-muted)] hover:text-[var(--ek-ink)]"
              >
                <Unplug size={16} />
                Disconnect wallet
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                setConfirmOpen(true);
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-medium text-[var(--ek-error)] hover:bg-[var(--ek-error-soft)]"
            >
              <LogOut size={16} />
              Sign out
            </button>
            {walletSource !== "walletconnect" && (
              <p className="px-3 pb-1.5 pt-1 text-[11px] leading-snug text-[var(--ek-ink-muted)]">
                Disconnecting clears Everkeep&apos;s app connection. Manage extension-level permissions in MetaMask.
              </p>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title="Sign out of Everkeep?"
        description="Your Everkeep session will end and sensitive in-memory state will be cleared. You will return to the landing page and can sign back in anytime."
        confirmLabel="Sign out"
        busy={signingOut}
        onConfirm={handleConfirmLogout}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
