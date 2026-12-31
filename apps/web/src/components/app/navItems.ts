import {
  Activity,
  Bell,
  HelpCircle,
  LayoutDashboard,
  Settings,
  Shield,
  Users,
  Vault,
  type LucideIcon,
} from "lucide-react";

export interface AppNavItem {
  label: string;
  path: string;
  icon: LucideIcon;
  mobilePrimary?: boolean;
}

export const APP_NAV_ITEMS: AppNavItem[] = [
  { label: "Overview", path: "/app/dashboard", icon: LayoutDashboard, mobilePrimary: true },
  { label: "My Vault", path: "/app/setup", icon: Vault, mobilePrimary: true },
  { label: "Beneficiaries", path: "/app/beneficiaries", icon: Users, mobilePrimary: true },
  { label: "Activity", path: "/app/activity", icon: Activity, mobilePrimary: true },
  { label: "Notifications", path: "/app/notifications", icon: Bell },
  { label: "Settings", path: "/app/settings", icon: Settings },
  { label: "Security", path: "/app/security", icon: Shield },
  { label: "Help", path: "/app/help", icon: HelpCircle },
];
