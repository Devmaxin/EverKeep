import { Bell } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { Logo } from "../Logo";
import { ThemeToggle } from "../ui/ThemeToggle";
import { NetworkStatus } from "./NetworkStatus";
import { UserMenu } from "./UserMenu";
import { WalletStatus } from "./WalletStatus";

interface AppHeaderProps {
  title: string;
  onNavigate: (path: string) => void;
}

export function AppHeader({ title, onNavigate }: AppHeaderProps) {
  const { chainId, walletAddress, user, status, switchNetwork } = useAuth();
  const { theme } = useTheme();
  const activeAddress = user?.walletAddress ?? walletAddress;

  return (
    <header className="sticky top-0 z-20 flex h-[68px] w-full items-center justify-between gap-3 border-b border-[var(--ek-border)] bg-[var(--ek-surface)]/95 px-4 backdrop-blur-sm md:px-7">
      <div className="flex min-w-0 items-center gap-3">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onNavigate("/");
          }}
          className="shrink-0 lg:hidden"
          aria-label="Everkeep home"
        >
          <Logo variant={theme === "dark" ? "light" : "dark"} compact />
        </a>
        <h1 className="hidden truncate font-display text-[19px] font-semibold text-[var(--ek-ink)] lg:block">
          {title}
        </h1>
      </div>

      <div className="flex items-center gap-2 sm:gap-2.5">
        <NetworkStatus chainId={chainId} onSwitchNetwork={() => void switchNetwork()} />
        <div className="hidden md:block">
          <WalletStatus address={activeAddress} connected={status === "authenticated"} />
        </div>
        <button
          type="button"
          onClick={() => onNavigate("/app/notifications")}
          aria-label="Notifications"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--ek-border)] bg-[var(--ek-surface)] text-[var(--ek-ink-secondary)] transition-colors hover:bg-[var(--ek-surface-muted)] hover:text-[var(--ek-ink)]"
        >
          <Bell size={16} aria-hidden="true" />
        </button>
        <div className="hidden sm:block">
          <ThemeToggle compact />
        </div>
        <UserMenu onNavigate={onNavigate} />
      </div>
    </header>
  );
}
