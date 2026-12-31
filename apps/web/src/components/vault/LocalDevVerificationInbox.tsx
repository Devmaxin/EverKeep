import { CheckCircle2, MailOpen, RefreshCw } from "lucide-react";
import { useCallback, useState } from "react";
import { Button } from "../ui/Button";
import { InlineError } from "../ui/Feedback";
import { rotateCsrfToken } from "../../lib/authApi";

interface LocalInboxItem {
  beneficiaryId: string;
  position: number;
  walletAddress: string;
  emailMasked: string | null;
  expiresAt: number;
  token: string;
}

interface LocalDevVerificationInboxProps {
  onVerified: () => void;
}

/**
 * STRICTLY LOCAL DEVELOPMENT ONLY (rendered behind `import.meta.env.DEV`).
 * Tree-shaken out of production Vite builds. Uses the authoritative
 * POST /api/v1/email-verifications/confirm endpoint — never bypasses verification.
 */
export function LocalDevVerificationInbox({ onVerified }: LocalDevVerificationInboxProps) {
  const [items, setItems] = useState<LocalInboxItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);

  const loadInbox = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const { csrfToken } = await rotateCsrfToken();
      const res = await fetch("/api/v1/dev/local-verification-inbox", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "X-CSRF-Token": csrfToken,
        },
      });
      if (!res.ok) {
        setError("Local verification inbox is unavailable.");
        return;
      }
      const json = (await res.json()) as { items?: LocalInboxItem[] };
      setItems(Array.isArray(json.items) ? json.items : []);
      setLoadedOnce(true);
    } catch {
      setError("Unable to load local verification inbox.");
    } finally {
      setLoading(false);
    }
  }, []);

  const handleConfirm = async (item: LocalInboxItem) => {
    setVerifyingId(item.beneficiaryId);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/email-verifications/confirm", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: item.token }),
      });
      if (!res.ok) {
        setError("Verification token is invalid, expired, or already used.");
        return;
      }
      setNotice(`Verified beneficiary #${item.position + 1} via confirmation endpoint.`);
      setItems((prev) => prev.filter((i) => i.beneficiaryId !== item.beneficiaryId));
      onVerified();
    } catch {
      setError("Unable to confirm verification token.");
    } finally {
      setVerifyingId(null);
    }
  };

  return (
    <section className="rounded-3xl border border-dashed border-[var(--ek-border-strong)] bg-[var(--ek-surface)] p-5 space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 font-display text-[15.5px] font-semibold text-[var(--ek-ink)]">
            <MailOpen size={15} className="text-[var(--ek-primary)]" aria-hidden="true" />
            Local Dev Verification Inbox
            <span className="rounded-full bg-[var(--ek-primary-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--ek-primary)]">
              local only
            </span>
          </h3>
          <p className="mt-0.5 text-[12px] text-[var(--ek-ink-muted)]">
            Development convenience only (not bundled in production). Consumes the real single-use confirmation endpoint.
          </p>
        </div>
        <Button size="sm" variant="secondary" disabled={loading} onClick={() => void loadInbox()}>
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} aria-hidden="true" />
          {loadedOnce ? "Refresh inbox" : "Load pending links"}
        </Button>
      </div>

      {error && <InlineError message={error} onDismiss={() => setError(null)} />}
      {notice && (
        <div className="flex items-center gap-2 rounded-xl bg-[var(--ek-success-soft)] px-3.5 py-2.5 text-[12.5px] font-medium text-[var(--ek-success)]">
          <CheckCircle2 size={15} aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {loadedOnce && items.length === 0 && (
        <p className="text-[12.5px] text-[var(--ek-ink-muted)]">No pending beneficiary verification links.</p>
      )}

      {items.length > 0 && (
        <ul className="divide-y divide-[var(--ek-border)]">
          {items.map((item) => (
            <li key={item.beneficiaryId} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-[13px] font-semibold text-[var(--ek-ink)]">
                  Beneficiary #{item.position + 1}{" "}
                  <span className="font-normal text-[var(--ek-ink-secondary)]">
                    ({item.emailMasked ?? "encrypted email"})
                  </span>
                </p>
                <p className="text-[11.5px] text-[var(--ek-ink-muted)]">
                  Expires {new Date(item.expiresAt * 1000).toLocaleString()}
                </p>
              </div>
              <Button
                size="sm"
                disabled={verifyingId === item.beneficiaryId}
                onClick={() => void handleConfirm(item)}
              >
                {verifyingId === item.beneficiaryId ? "Verifying..." : "Verify email now"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
