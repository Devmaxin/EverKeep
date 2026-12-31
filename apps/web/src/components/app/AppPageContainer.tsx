import type { ReactNode } from "react";

interface AppPageContainerProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}

export function AppPageContainer({ title, subtitle, actions, children }: AppPageContainerProps) {
  return (
    <div className="ek-page-enter mx-auto w-full max-w-[1040px] px-4 py-7 pb-24 md:px-8 md:py-9 lg:pb-12">
      <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-[26px] font-semibold tracking-[-0.025em] text-[var(--ek-ink)] sm:text-[30px]">
            {title}
          </h2>
          {subtitle && (
            <p className="mt-1.5 max-w-[600px] text-[14.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
              {subtitle}
            </p>
          )}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2.5">{actions}</div>}
      </div>
      {children}
    </div>
  );
}
