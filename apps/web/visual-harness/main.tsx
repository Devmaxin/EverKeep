import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./harness.css";
import { ThemeProvider } from "../src/context/ThemeContext";
import { AuthProvider, useAuth } from "../src/context/AuthContext";
import { ToastBanner } from "../src/components/ui/Feedback";
import { ActivityPage } from "../src/pages/app/ActivityPage";
import { AppPlaceholderPage } from "../src/pages/app/AppPlaceholderPage";
import { BeneficiariesPage } from "../src/pages/app/BeneficiariesPage";
import { CheckInPage } from "../src/pages/app/CheckInPage";
import { DashboardPage } from "../src/pages/app/DashboardPage";
import { DepositPage } from "../src/pages/app/DepositPage";
import { NotificationsPage } from "../src/pages/app/NotificationsPage";
import { SecurityPage } from "../src/pages/app/SecurityPage";
import { SettingsPage } from "../src/pages/app/SettingsPage";
import { VaultSetupPage } from "../src/pages/app/VaultSetupPage";
import { WithdrawPage } from "../src/pages/app/WithdrawPage";
import { installIsolatedMocks } from "./mocks/fixtures";

// Apply initial theme query param before ThemeProvider mounts.
const initialTheme = new URLSearchParams(window.location.search).get("theme");
if (initialTheme === "dark") {
  window.localStorage.setItem("everkeep_theme", "dark");
  document.documentElement.setAttribute("data-theme", "dark");
} else if (initialTheme === "light") {
  window.localStorage.setItem("everkeep_theme", "light");
  document.documentElement.removeAttribute("data-theme");
}

// Install static fabricated API/RPC/wallet mocks before any component renders.
installIsolatedMocks();

function VisualHarnessRouter() {
  const [pathname, setPathname] = useState<string>(() => {
    const p = window.location.pathname;
    return p.startsWith("/app/") ? p : "/app/dashboard";
  });
  const { toast, dismissToast } = useAuth();

  useEffect(() => {
    const onPop = () => {
      const p = window.location.pathname;
      setPathname(p.startsWith("/app/") ? p : "/app/dashboard");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = (path: string) => {
    const url = new URL(path, window.location.origin);
    const target = url.pathname.startsWith("/app/") ? url.pathname : "/app/dashboard";
    const nextSearch = url.search || window.location.search;
    window.history.pushState({}, "", target + nextSearch);
    setPathname(target);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const renderRoute = () => {
    if (pathname === "/app/dashboard") return <DashboardPage onNavigate={navigate} />;
    if (pathname === "/app/setup") return <VaultSetupPage onNavigate={navigate} />;
    if (pathname === "/app/beneficiaries") return <BeneficiariesPage onNavigate={navigate} />;
    if (pathname === "/app/deposit") return <DepositPage onNavigate={navigate} />;
    if (pathname === "/app/withdraw") return <WithdrawPage onNavigate={navigate} />;
    if (pathname === "/app/check-in") return <CheckInPage onNavigate={navigate} />;
    if (pathname === "/app/activity") return <ActivityPage onNavigate={navigate} />;
    if (pathname === "/app/notifications") return <NotificationsPage onNavigate={navigate} />;
    if (pathname === "/app/settings") return <SettingsPage onNavigate={navigate} />;
    if (pathname === "/app/security") return <SecurityPage onNavigate={navigate} />;
    if (pathname === "/app/help") {
      return (
        <AppPlaceholderPage
          title="Help"
          subtitle="Guidance for MetaMask, BNB Smart Chain Testnet, and Everkeep vaults."
          milestoneNote=""
          currentPath="/app/help"
          onNavigate={navigate}
        />
      );
    }
    return <DashboardPage onNavigate={navigate} />;
  };

  return (
    <>
      {renderRoute()}
      <ToastBanner toast={toast} onDismiss={dismissToast} />
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <AuthProvider>
        <VisualHarnessRouter />
      </AuthProvider>
    </ThemeProvider>
  </StrictMode>,
);
