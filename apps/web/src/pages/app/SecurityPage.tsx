import { AlertTriangle, Lock, LogOut, ShieldCheck, Unplug, Wallet } from "lucide-react";
import { useState } from "react";
import { AppLayout } from "../../components/app/AppLayout";
import { AppPageContainer } from "../../components/app/AppPageContainer";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog } from "../../components/ui/Feedback";
import { useAuth } from "../../context/AuthContext";
import { BSC_TESTNET_CHAIN_ID } from "../../lib/contracts/constants";
import { formatTimestamp } from "../../lib/dashboard/status";
import { truncateAddress } from "../../lib/wallet";

interface SecurityPageProps {
  onNavigate: (path: string) => void;
}

export function SecurityPage({ onNavigate }: SecurityPageProps) {
  const { user, walletAddress, walletSource, chainId, status, logout, disconnectWallet } = useAuth();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const activeAddress = user?.walletAddress ?? walletAddress;
  const isAuthenticated = status === "authenticated";

  const handleConfirmLogout = async () => {
    setSigningOut(true);
    const ok = await logout();
    setSigningOut(false);
    setConfirmLogout(false);
    if (ok) onNavigate("/");
  };

  const handleDisconnectWallet = async () => {
    await disconnectWallet();
    onNavigate("/app/connect");
  };

  return (
    <AppLayout title="Security" currentPath="/app/security" onNavigate={onNavigate}>
      <AppPageContainer
        title="Security & privacy"
        subtitle="Plain summary of what stays private, what is public on BNB Testnet, and how your session is protected."
      >
        <div className="space-y-6 max-w-[820px]">
          {/* A. Wallet authentication */}
          <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Wallet size={19} className="text-[var(--ek-primary)]" aria-hidden="true" />
              <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
                Wallet authentication
              </h3>
            </div>
            <dl className="divide-y divide-[var(--ek-border)] text-[13.5px]">
              <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-[var(--ek-ink-muted)]">Connected wallet</dt>
                <dd className="font-mono-tech text-[13px] text-[var(--ek-ink)]">
                  {activeAddress ? truncateAddress(activeAddress, 10, 8) : "Not connected"}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-[var(--ek-ink-muted)]">Network enforcement</dt>
                <dd className="text-[var(--ek-ink)]">
                  {chainId === BSC_TESTNET_CHAIN_ID
                    ? "BNB Smart Chain Testnet (Chain ID 97)"
                    : `Chain ${chainId ?? "unknown"} (Chain 97 required)`}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-[var(--ek-ink-muted)]">Authentication method</dt>
                <dd className="text-[var(--ek-ink)]">EIP-4361 SIWE signature via MetaMask</dd>
              </div>
              <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-[var(--ek-ink-muted)]">Status</dt>
                <dd className="font-semibold text-[var(--ek-ink)]">
                  {isAuthenticated ? "Authenticated" : status.replace(/_/g, " ")}
                </dd>
              </div>
            </dl>
          </section>

          {/* B. Session security */}
          <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <ShieldCheck size={19} className="text-[var(--ek-primary)]" aria-hidden="true" />
              <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
                Session security
              </h3>
            </div>
            <p className="text-[14px] leading-relaxed text-[var(--ek-ink-secondary)]">
              Everkeep authenticates your browser using a backend-issued HttpOnly session cookie (
              <code className="font-mono-tech text-[12.5px]">SameSite=Lax</code>) and rotates a CSRF token in memory
              before every state-changing request. No session or CSRF tokens are written to{" "}
              <code className="font-mono-tech text-[12.5px]">localStorage</code>.
            </p>
            <dl className="divide-y divide-[var(--ek-border)] text-[13.5px]">
              <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:justify-between">
                <dt className="text-[var(--ek-ink-muted)]">Session expires</dt>
                <dd className="font-mono-tech text-[12.5px] text-[var(--ek-ink)]">
                  {typeof user?.sessionExpiresAt === "number"
                    ? formatTimestamp(user.sessionExpiresAt)
                    : "Unavailable"}
                </dd>
              </div>
            </dl>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" variant="danger" onClick={() => setConfirmLogout(true)}>
                <LogOut size={15} aria-hidden="true" />
                Sign out of session
              </Button>
              {activeAddress && (
                <Button size="sm" variant="secondary" onClick={() => void handleDisconnectWallet()}>
                  <Unplug size={15} aria-hidden="true" />
                  Disconnect wallet
                </Button>
              )}
            </div>
            {walletSource !== "walletconnect" && (
              <p className="text-[12.5px] leading-relaxed text-[var(--ek-ink-muted)]">
                Disconnecting clears Everkeep&apos;s app connection so you can reconnect another account. Manage
                extension-level site permissions directly in MetaMask.
              </p>
            )}
          </section>

          {/* C. Privacy architecture */}
          <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 space-y-3">
            <div className="flex items-center gap-2.5">
              <Lock size={19} className="text-[var(--ek-primary)]" aria-hidden="true" />
              <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
                Privacy architecture
              </h3>
            </div>
            <ul className="space-y-2 text-[14px] leading-relaxed text-[var(--ek-ink-secondary)]">
              <li>• Confidential balances and beneficiary shares are stored as Zama FHE encrypted handles on-chain.</li>
              <li>• Email addresses are encrypted with AES-256-GCM before D1 database storage.</li>
              <li>• Wallet addresses, transaction hashes, timestamps, and lifecycle events remain public on BNB Smart Chain.</li>
              <li>• Client-side decryption keeps plaintext balances strictly in browser memory — never sent to the backend.</li>
            </ul>
          </section>

          {/* D. Security limitations */}
          <section className="rounded-3xl border border-[var(--ek-warning)]/35 bg-[var(--ek-warning-soft)] p-6 space-y-2.5 text-[13.5px] leading-relaxed text-[var(--ek-warning)]">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle size={18} aria-hidden="true" />
              <span>Current security limitations</span>
            </div>
            <ul className="space-y-1.5 opacity-95">
              <li>• Runs strictly on BNB Smart Chain Testnet (Chain ID 97) with mock assets.</li>
              <li>• No external third-party security audit has been completed yet.</li>
              <li>• No fabricated security scores, threat feeds, or device-history lists are displayed.</li>
            </ul>
          </section>

          <ConfirmDialog
            open={confirmLogout}
            title="Sign out of Everkeep?"
            description="Your backend session will be revoked using CSRF protection. You can sign in again anytime with MetaMask."
            confirmLabel="Sign out"
            busy={signingOut}
            onConfirm={() => void handleConfirmLogout()}
            onCancel={() => setConfirmLogout(false)}
          />
        </div>
      </AppPageContainer>
    </AppLayout>
  );
}
