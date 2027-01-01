import {
  Activity,
  Bell,
  HelpCircle,
  LayoutDashboard,
  Settings,
  Shield,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export interface AppNavItem {
  label: string;
  path: string;
  icon: LucideIcon;
  mobilePrimary?: boolean;
  matchPaths?: string[];
}

/**
 * Primary five-item navigation for desktop sidebar and mobile bottom bar.
 */
export const APP_NAV_ITEMS: AppNavItem[] = [
  { label: "Home", path: "/app/dashboard", icon: LayoutDashboard, mobilePrimary: true },
  { label: "Beneficiaries", path: "/app/beneficiaries", icon: Users, mobilePrimary: true },
  {
    label: "Funds",
    path: "/app/deposit",
    icon: Wallet,
    mobilePrimary: true,
    matchPaths: ["/app/deposit", "/app/withdraw"],
  },
  { label: "Activity", path: "/app/activity", icon: Activity, mobilePrimary: true },
  { label: "Settings", path: "/app/settings", icon: Settings, mobilePrimary: false },
];

/**
 * Secondary destinations exposed in the mobile "More" drawer, header bell, and user menu.
 */
export const APP_SECONDARY_NAV_ITEMS: AppNavItem[] = [
  { label: "Notifications", path: "/app/notifications", icon: Bell },
  { label: "Security", path: "/app/security", icon: Shield },
  { label: "Help", path: "/app/help", icon: HelpCircle },
];

export function isNavItemActive(item: AppNavItem, currentPath: string): boolean {
  if (item.path === currentPath) return true;
  if (item.matchPaths && item.matchPaths.includes(currentPath)) return true;
  return false;
}
