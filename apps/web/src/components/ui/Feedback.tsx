import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "./Button";

export function LoadingSpinner({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="flex items-center gap-2.5 text-[14px] text-[var(--ek-ink-secondary)]" role="status">
      <Loader2 size={18} className="animate-spin text-[var(--ek-primary)]" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function InlineError({
  title = "Something went wrong",
  message,
  onRetry,
  onDismiss,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="alert"
      className="ek-panel-enter rounded-xl border border-[var(--ek-error)]/30 bg-[var(--ek-error-soft)] p-4 text-[var(--ek-error)]"
    >
      <div className="flex items-start gap-3">
        <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold">{title}</p>
          <p className="mt-1 text-[13.5px] leading-relaxed opacity-90">{message}</p>
          {(onRetry || onDismiss) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {onRetry && (
                <Button size="sm" variant="secondary" onClick={onRetry}>
                  Try again
                </Button>
              )}
              {onDismiss && (
                <Button size="sm" variant="ghost" onClick={onDismiss}>
                  Dismiss
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--ek-border-strong)] bg-[var(--ek-surface)] px-6 py-14 text-center">
      {icon && (
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]">
          {icon}
        </div>
      )}
      <h3 className="font-display text-[19px] font-semibold text-[var(--ek-ink)]">{title}</h3>
      <p className="mt-2 max-w-[440px] text-[14.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
        {description}
      </p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [busy, onCancel, open]);

  if (!open) return null;
  const dialog = (
    <div
      className="ek-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="ek-modal-card w-full max-w-[420px] rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 shadow-2xl">
        <h3 id="confirm-dialog-title" className="font-display text-[20px] font-semibold text-[var(--ek-ink)]">
          {title}
        </h3>
        <p className="mt-2 text-[14.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
          {description}
        </p>
        <div className="mt-6 flex items-center justify-end gap-2.5">
          <Button ref={cancelBtnRef} variant="secondary" size="sm" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant="danger" size="sm" onClick={onConfirm} disabled={busy}>
            {busy ? "Please wait..." : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(dialog, document.body) : dialog;
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: { id: number; message: string; tone: "info" | "success" | "error" } | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;

  const toneClasses =
    toast.tone === "success"
      ? "border-[var(--ek-success)]/30 bg-[var(--ek-surface)] text-[var(--ek-success)]"
      : toast.tone === "error"
        ? "border-[var(--ek-error)]/30 bg-[var(--ek-surface)] text-[var(--ek-error)]"
        : "border-[var(--ek-border-strong)] bg-[var(--ek-surface)] text-[var(--ek-ink)]";

  const Icon =
    toast.tone === "success" ? CheckCircle2 : toast.tone === "error" ? AlertCircle : Info;

  return (
    <div
      key={toast.id}
      role="status"
      aria-live="polite"
      className={`ek-toast-enter fixed right-4 bottom-20 z-50 flex max-w-[360px] items-center gap-2.5 rounded-xl border px-4 py-3 shadow-lg md:bottom-5 ${toneClasses}`}
    >
      <Icon size={17} className="shrink-0" aria-hidden="true" />
      <span className="text-[13.5px] font-medium text-[var(--ek-ink)]">{toast.message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--ek-ink-muted)] hover:bg-[var(--ek-surface-muted)]"
      >
        <X size={14} />
      </button>
    </div>
  );
}
