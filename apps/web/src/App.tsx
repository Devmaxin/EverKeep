import { useEffect, useState } from "react";
import { LoadingSpinner, ToastBanner } from "./components/ui/Feedback";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { isProtectedRouteAccessible } from "./lib/walletSessionState";
import { ThemeProvider } from "./context/ThemeContext";
import { sanitizeRedirectPath } from "./lib/authApi";
import { ActivityPage } from "./pages/app/ActivityPage";
import { AppPlaceholderPage } from "./pages/app/AppPlaceholderPage";
import { BeneficiariesPage } from "./pages/app/BeneficiariesPage";
import { CheckInPage } from "./pages/app/CheckInPage";
import { ConnectPage } from "./pages/app/ConnectPage";
import { DashboardPage } from "./pages/app/DashboardPage";
import { DepositPage } from "./pages/app/DepositPage";
import { NotificationsPage } from "./pages/app/NotificationsPage";
import { SecurityPage } from "./pages/app/SecurityPage";
import { SettingsPage } from "./pages/app/SettingsPage";
import { VaultSetupPage } from "./pages/app/VaultSetupPage";
import { WithdrawPage } from "./pages/app/WithdrawPage";
import { BeneficiaryInspectPage } from "./pages/BeneficiaryInspectPage";
import { DemoPage } from "./pages/DemoPage";
import { DocsPage } from "./pages/DocsPage";
import { FaqPage } from "./pages/FaqPage";
import { HowItWorksPage } from "./pages/HowItWorksPage";
import { LandingPage } from "./pages/LandingPage";
import { PrivacyPage } from "./pages/PrivacyPage";

interface RouteMeta {
  title: string;
  subtitle: string;
  milestoneNote: string;
}

const PROTECTED_APP_ROUTES: Record<string, RouteMeta> = {
  "/app/dashboard": {
    title: "Overview",
    subtitle: "Your private vault summary, check-in status, and recent activity.",
    milestoneNote: "",
  },
  "/app/setup": {
    title: "My Vault",
    subtitle: "Create, fund, and configure your dedicated FamilyVault on BNB Smart Chain Testnet.",
    milestoneNote: "",
  },
  "/app/beneficiaries": {
    title: "Beneficiaries",
    subtitle: "Manage up to five beneficiaries with encrypted share allocations.",
    milestoneNote: "",
  },
  "/app/deposit": {
    title: "Deposit",
    subtitle: "Fund your FamilyVault using ERC-7984 cUSDCMock.",
    milestoneNote: "",
  },
  "/app/withdraw": {
    title: "Withdraw",
    subtitle: "Withdraw available funds from your FamilyVault.",
    milestoneNote: "",
  },
  "/app/check-in": {
    title: "Check-in",
    subtitle: "Reset your inactivity deadline on BNB Smart Chain Testnet.",
    milestoneNote: "",
  },
  "/app/activity": {
    title: "Activity",
    subtitle: "Review verified on-chain lifecycle events and check-in history.",
    milestoneNote: "",
  },
  "/app/notifications": {
    title: "Notifications",
    subtitle: "Configure check-in reminders and lifecycle email alerts.",
    milestoneNote: "",
  },
  "/app/settings": {
    title: "Settings",
    subtitle: "Manage owner contact details, appearance, and workspace preferences.",
    milestoneNote: "",
  },
  "/app/security": {
    title: "Security",
    subtitle: "Inspect wallet ownership, session status, and privacy boundaries.",
    milestoneNote: "",
  },
  "/app/help": {
    title: "Help",
    subtitle: "Guidance for MetaMask, BNB Smart Chain Testnet, and Everkeep vaults.",
    milestoneNote:
      "See Documentation (/docs) for current BNB Smart Chain Testnet contract details, privacy boundaries, and troubleshooting.",
  },
};

function ProtectedRouteGuard({
  pathname,
  meta,
  onNavigate,
}: {
  pathname: string;
  meta: RouteMeta;
  onNavigate: (path: string) => void;
}) {
  const { status, user } = useAuth();
  const allowed = isProtectedRouteAccessible({ status, user });

  useEffect(() => {
    if (status === "initializing" || allowed) return;
    const encoded = encodeURIComponent(pathname);
    onNavigate(`/app/connect?redirect=${encoded}`);
  }, [allowed, onNavigate, pathname, status]);

  // Never render private workspace content before authentication is confirmed.
  if (!allowed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--ek-bg)] text-[var(--ek-ink)]">
        <LoadingSpinner
          label={
            status === "initializing"
              ? "Verifying your session..."
              : "Redirecting to wallet sign-in..."
          }
        />
      </div>
    );
  }

  if (pathname === "/app/dashboard") {
    return <DashboardPage onNavigate={onNavigate} />;
  }
  if (pathname === "/app/beneficiaries") {
    return <BeneficiariesPage onNavigate={onNavigate} />;
  }
  if (pathname === "/app/setup") {
    return <VaultSetupPage onNavigate={onNavigate} />;
  }
  if (pathname === "/app/deposit") {
    return <DepositPage onNavigate={onNavigate} />;
  }
  if (pathname === "/app/withdraw") {
    return <WithdrawPage onNavigate={onNavigate} />;
  }
  if (pathname === "/app/check-in") {
    return <CheckInPage onNavigate={onNavigate} />;
  }
  if (pathname === "/app/settings") {
    return <SettingsPage onNavigate={onNavigate} />;
  }
  if (pathname === "/app/activity") {
    return <ActivityPage onNavigate={onNavigate} />;
  }
  if (pathname === "/app/notifications") {
    return <NotificationsPage onNavigate={onNavigate} />;
  }
  if (pathname === "/app/security") {
    return <SecurityPage onNavigate={onNavigate} />;
  }

  return (
    <AppPlaceholderPage
      title={meta.title}
      subtitle={meta.subtitle}
      milestoneNote={meta.milestoneNote}
      currentPath={pathname}
      onNavigate={onNavigate}
    />
  );
}

function AppRouter() {
  const [locationState, setLocationState] = useState(() => ({
    pathname: typeof window !== "undefined" ? window.location.pathname : "/",
    search: typeof window !== "undefined" ? window.location.search : "",
  }));
  const { status, toast, dismissToast } = useAuth();

  useEffect(() => {
    const onPop = () =>
      setLocationState({
        pathname: window.location.pathname,
        search: window.location.search,
      });
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = (path: string) => {
    const url = new URL(path, window.location.origin);
    if (url.pathname === locationState.pathname && url.search === locationState.search) return;
    window.history.pushState({}, "", url.pathname + url.search);
    setLocationState({ pathname: url.pathname, search: url.search });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const { pathname, search } = locationState;

  // Bare /app entry redirects cleanly based on session state.
  useEffect(() => {
    if (pathname !== "/app" || status === "initializing") return;
    navigate(status === "authenticated" ? "/app/dashboard" : "/app/connect");
  });

  const renderPage = () => {
    if (pathname === "/app") {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[var(--ek-bg)]">
          <LoadingSpinner label="Opening Everkeep..." />
        </div>
      );
    }

    if (pathname === "/app/connect") {
      const params = new URLSearchParams(search);
      const redirectParam = sanitizeRedirectPath(params.get("redirect"), "/app/dashboard");
      return <ConnectPage onNavigate={navigate} redirectTo={redirectParam} />;
    }

    const protectedMeta = PROTECTED_APP_ROUTES[pathname];
    if (protectedMeta) {
      return (
        <ProtectedRouteGuard
          pathname={pathname}
          meta={protectedMeta}
          onNavigate={navigate}
        />
      );
    }

    if (pathname === "/how-it-works") {
      return <HowItWorksPage onNavigate={navigate} />;
    }
    if (pathname === "/privacy") {
      return <PrivacyPage onNavigate={navigate} />;
    }
    if (pathname === "/faq") {
      return <FaqPage onNavigate={navigate} />;
    }
    if (pathname === "/docs") {
      return <DocsPage onNavigate={navigate} />;
    }
    if (pathname === "/demo") {
      return <DemoPage onNavigate={navigate} />;
    }
    if (pathname === "/beneficiary") {
      return <BeneficiaryInspectPage onNavigate={navigate} />;
    }

    return <LandingPage onNavigate={navigate} />;
  };

  const isAppWorkspace = Boolean(PROTECTED_APP_ROUTES[pathname]);

  return (
    <>
      {isAppWorkspace ? (
        renderPage()
      ) : (
        <div key={pathname} className="ek-page-enter">
          {renderPage()}
        </div>
      )}
      <ToastBanner toast={toast} onDismiss={dismissToast} />
    </>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
