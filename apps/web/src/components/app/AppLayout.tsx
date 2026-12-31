import type { ReactNode } from "react";
import { AppHeader } from "./AppHeader";
import { AppSidebar } from "./AppSidebar";
import { MobileAppNavigation } from "./MobileAppNavigation";

interface AppLayoutProps {
  title: string;
  currentPath: string;
  onNavigate: (path: string) => void;
  children: ReactNode;
}

export function AppLayout({ title, currentPath, onNavigate, children }: AppLayoutProps) {
  return (
    <div className="flex min-h-screen w-full bg-[var(--ek-bg)] text-[var(--ek-ink)] overflow-x-hidden">
      <AppSidebar currentPath={currentPath} onNavigate={onNavigate} />
      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader title={title} onNavigate={onNavigate} />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
      <MobileAppNavigation currentPath={currentPath} onNavigate={onNavigate} />
    </div>
  );
}
