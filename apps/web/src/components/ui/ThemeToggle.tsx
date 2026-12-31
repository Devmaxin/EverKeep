import { Moon, Sun } from "lucide-react";
import { useTheme } from "../../context/ThemeContext";

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      title={isDark ? "Light theme" : "Dark theme"}
      className={`inline-flex items-center justify-center rounded-full border border-[var(--ek-border)] bg-[var(--ek-surface)] text-[var(--ek-ink-secondary)] transition-colors hover:bg-[var(--ek-surface-muted)] hover:text-[var(--ek-ink)] ${
        compact ? "h-9 w-9" : "h-9 gap-2 px-3 text-[13px] font-medium"
      }`}
    >
      {isDark ? <Sun size={16} /> : <Moon size={16} />}
      {!compact && <span>{isDark ? "Light" : "Dark"}</span>}
    </button>
  );
}
