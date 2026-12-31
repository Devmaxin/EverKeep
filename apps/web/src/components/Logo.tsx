interface LogoProps {
  variant?: "light" | "dark";
  compact?: boolean;
}

export function Logo({ variant = "dark", compact = false }: LogoProps) {
  const isLight = variant === "light";
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={compact ? 26 : 30}
        height={compact ? 26 : 30}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <rect
          width="32"
          height="32"
          rx="9"
          fill={isLight ? "rgba(255,255,255,0.18)" : "#123C78"}
          stroke={isLight ? "rgba(255,255,255,0.38)" : "none"}
        />
        <path
          d="M16 7.5L23.5 10.7V16.1C23.5 20.6 20.3 23.6 16 25C11.7 23.6 8.5 20.6 8.5 16.1V10.7L16 7.5Z"
          stroke="#FFFFFF"
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
        <circle cx="16" cy="15.2" r="2.2" fill="#FFFFFF" />
        <path d="M16 17.4V20.1" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <span
        className={`font-display font-semibold tracking-tight ${
          compact ? "text-[17px]" : "text-[19px]"
        } ${isLight ? "text-white" : "text-[#17233B]"}`}
      >
        Everkeep
      </span>
    </span>
  );
}
