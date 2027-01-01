import { Lock, MessageSquare, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteBeneficiaryMessage,
  fetchBeneficiaryProfile,
  saveBeneficiaryMessage,
  updateBeneficiaryName,
  type ManagedBeneficiaryItem,
} from "../../lib/api/vaultManagementApi";
import { Button } from "../ui/Button";
import { InlineError, LoadingSpinner } from "../ui/Feedback";

export const MAX_BENEFICIARY_NAME_CHARS = 80;
export const MAX_PERSONAL_MESSAGE_CHARS = 2_000;
export const PERSONAL_MESSAGE_DISCLOSURE =
  "This message is private and will only become available to the beneficiary after the vault's authorised succession process. It will not be sent immediately.";

interface BeneficiaryProfileEditorProps {
  beneficiary: ManagedBeneficiaryItem;
  vaultStatus?: string;
  onSaved: () => void;
  onClose: () => void;
}

export function BeneficiaryProfileEditor({
  beneficiary,
  vaultStatus,
  onSaved,
  onClose,
}: BeneficiaryProfileEditorProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [nameInput, setNameInput] = useState(beneficiary.fullName ?? "");
  const [savedName, setSavedName] = useState(beneficiary.fullName ?? "");
  const [nameUnavailable, setNameUnavailable] = useState(false);

  const [messageInput, setMessageInput] = useState("");
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [hasSavedMessage, setHasSavedMessage] = useState(Boolean(beneficiary.hasMessage));
  const [messageUnavailable, setMessageUnavailable] = useState(false);
  const [messageUpdatedAt, setMessageUpdatedAt] = useState<number | null>(
    beneficiary.messageUpdatedAt ?? null,
  );
  const [editingLocked, setEditingLocked] = useState(vaultStatus === "executed");

  const [savingName, setSavingName] = useState(false);
  const [savingMessage, setSavingMessage] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [confirmDeleteMsg, setConfirmDeleteMsg] = useState(false);
  const loadGenRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadGenRef.current += 1;
    };
  }, []);

  const loadProfile = useCallback(async () => {
    const gen = ++loadGenRef.current;
    setLoading(true);
    setLoadError(null);
    setActionError(null);
    setNotice(null);
    setConfirmOverwrite(false);
    setConfirmDeleteMsg(false);
    try {
      const profile = await fetchBeneficiaryProfile(beneficiary.id);
      if (!mountedRef.current || gen !== loadGenRef.current) return;
      const nextName = profile.fullName ?? "";
      setNameInput(nextName);
      setSavedName(nextName);
      setNameUnavailable(profile.nameUnavailable);
      setHasSavedMessage(profile.hasMessage);
      setSavedMessage(profile.message ?? null);
      setMessageInput(profile.message ?? "");
      setMessageUnavailable(profile.messageUnavailable);
      setMessageUpdatedAt(profile.messageUpdatedAt);
      setEditingLocked(profile.editingLocked);
    } catch (err) {
      if (!mountedRef.current || gen !== loadGenRef.current) return;
      setLoadError(
        err instanceof Error ? err.message : "Unable to load beneficiary profile and message.",
      );
    } finally {
      if (mountedRef.current && gen === loadGenRef.current) {
        setLoading(false);
      }
    }
  }, [beneficiary.id]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const trimmedName = nameInput.trim();
  const nameInvalid = trimmedName.length < 1 || trimmedName.length > MAX_BENEFICIARY_NAME_CHARS;
  const messageTooLong = messageInput.length > MAX_PERSONAL_MESSAGE_CHARS;
  const messageChanged = messageInput !== (savedMessage ?? "");

  const handleSaveName = async () => {
    setActionError(null);
    setNotice(null);
    if (nameInvalid) {
      setActionError(`Full name must be between 1 and ${MAX_BENEFICIARY_NAME_CHARS} characters.`);
      return;
    }
    setSavingName(true);
    try {
      const res = await updateBeneficiaryName(beneficiary.id, trimmedName);
      setSavedName(res.fullName);
      setNameInput(res.fullName);
      setNameUnavailable(false);
      setNotice("Beneficiary name saved.");
      onSaved();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to save beneficiary name.");
    } finally {
      setSavingName(false);
    }
  };

  const commitSaveMessage = async (opts?: { confirmOverwrite?: boolean }) => {
    setActionError(null);
    setNotice(null);
    if (messageTooLong) {
      setActionError(`Personal message cannot exceed ${MAX_PERSONAL_MESSAGE_CHARS} characters.`);
      return;
    }
    if (hasSavedMessage && messageUnavailable && messageInput.trim().length === 0) {
      setActionError(
        "A saved message exists that cannot currently be decrypted. Use Delete message to remove it explicitly.",
      );
      return;
    }
    setSavingMessage(true);
    setConfirmOverwrite(false);
    try {
      const res = await saveBeneficiaryMessage(beneficiary.id, messageInput, opts);
      if (!mountedRef.current) return;
      setHasSavedMessage(res.hasMessage);
      setMessageUpdatedAt(res.messageUpdatedAt);
      setMessageUnavailable(false);
      setSavedMessage(res.hasMessage ? messageInput : null);
      setNotice(
        res.hasMessage ? "Personal message encrypted and saved." : "Saved personal message removed.",
      );
      onSaved();
    } catch (err) {
      if (!mountedRef.current) return;
      setActionError(err instanceof Error ? err.message : "Unable to save personal message.");
    } finally {
      if (mountedRef.current) setSavingMessage(false);
    }
  };

  const handleSaveMessageClick = () => {
    if (messageTooLong) {
      setActionError(`Personal message cannot exceed ${MAX_PERSONAL_MESSAGE_CHARS} characters.`);
      return;
    }
    if (hasSavedMessage && messageUnavailable && messageInput.trim().length === 0) {
      setActionError(
        "A saved message exists that cannot currently be decrypted. Use Delete message to remove it explicitly.",
      );
      return;
    }
    if (hasSavedMessage && (messageChanged || messageUnavailable) && messageInput.trim().length > 0 && !confirmOverwrite) {
      setConfirmOverwrite(true);
      return;
    }
    void commitSaveMessage(messageUnavailable ? { confirmOverwrite: true } : undefined);
  };

  const handleDeleteMessage = async () => {
    setActionError(null);
    setNotice(null);
    setSavingMessage(true);
    try {
      await deleteBeneficiaryMessage(beneficiary.id);
      setHasSavedMessage(false);
      setSavedMessage(null);
      setMessageInput("");
      setMessageUnavailable(false);
      setMessageUpdatedAt(null);
      setConfirmDeleteMsg(false);
      setConfirmOverwrite(false);
      setNotice("Saved personal message deleted.");
      onSaved();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to delete personal message.");
    } finally {
      setSavingMessage(false);
    }
  };

  if (loading) {
    return (
      <div className="mt-3 rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4">
        <LoadingSpinner label="Loading beneficiary profile..." />
      </div>
    );
  }

  return (
    <div className="mt-3 space-y-5 rounded-2xl border border-[var(--ek-border)] bg-[var(--ek-bg)] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare size={16} className="text-[var(--ek-primary)]" aria-hidden="true" />
          <h4 className="text-[14px] font-semibold text-[var(--ek-ink)]">
            Profile &amp; private message
          </h4>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>

      {editingLocked && (
        <div className="flex items-start gap-2 rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-surface-muted)] px-3.5 py-2.5 text-[12.5px] text-[var(--ek-ink-secondary)]">
          <Lock size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Vault succession has been executed. Beneficiary names and personal messages are locked
            and shown as read-only.
          </span>
        </div>
      )}

      {loadError && <InlineError message={loadError} onRetry={() => void loadProfile()} />}
      {actionError && <InlineError message={actionError} onDismiss={() => setActionError(null)} />}
      {notice && (
        <p className="rounded-xl bg-[var(--ek-success-soft)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--ek-success)]">
          {notice}
        </p>
      )}

      {/* Full name */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={`bene-name-${beneficiary.id}`}
            className="text-[13px] font-medium text-[var(--ek-ink)]"
          >
            Full name
          </label>
          <span className="text-[11.5px] tabular-nums text-[var(--ek-ink-muted)]">
            {nameInput.length}/{MAX_BENEFICIARY_NAME_CHARS}
          </span>
        </div>
        {nameUnavailable && (
          <p className="text-[12px] text-[var(--ek-warning)]">
            Saved name cannot currently be read. You can wait until the encryption key is restored
            or save a new name once available.
          </p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            id={`bene-name-${beneficiary.id}`}
            type="text"
            value={nameInput}
            maxLength={MAX_BENEFICIARY_NAME_CHARS + 5}
            disabled={editingLocked || savingName}
            onChange={(e) => {
              setNameInput(e.target.value);
              setNotice(null);
            }}
            placeholder="e.g. Amara Okafor"
            className="flex-1 rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-surface)] px-3.5 py-2 text-[13.5px] text-[var(--ek-ink)] disabled:opacity-60"
          />
          {!editingLocked && (
            <Button
              size="sm"
              disabled={savingName || nameInvalid || trimmedName === savedName}
              onClick={() => void handleSaveName()}
            >
              {savingName ? "Saving..." : "Save name"}
            </Button>
          )}
        </div>
        {!editingLocked && nameInput.length > 0 && nameInvalid && (
          <p className="text-[12px] text-[var(--ek-danger)]">
            Enter between 1 and {MAX_BENEFICIARY_NAME_CHARS} characters.
          </p>
        )}
      </div>

      {/* Personal message */}
      <div className="space-y-2 border-t border-[var(--ek-border)] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor={`bene-msg-${beneficiary.id}`}
            className="text-[13px] font-medium text-[var(--ek-ink)]"
          >
            Personal message (optional)
          </label>
          <div className="flex items-center gap-2 text-[11.5px]">
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${
                hasSavedMessage
                  ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                  : "bg-[var(--ek-surface-muted)] text-[var(--ek-ink-muted)]"
              }`}
            >
              {hasSavedMessage ? "Message saved" : "No saved message"}
            </span>
            <span
              className={`tabular-nums ${
                messageTooLong ? "font-semibold text-[var(--ek-danger)]" : "text-[var(--ek-ink-muted)]"
              }`}
            >
              {messageInput.length}/{MAX_PERSONAL_MESSAGE_CHARS}
            </span>
          </div>
        </div>

        <p className="rounded-xl border border-[var(--ek-border)] bg-[var(--ek-surface)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--ek-ink-secondary)]">
          {PERSONAL_MESSAGE_DISCLOSURE}
        </p>

        {messageUnavailable && (
          <p className="text-[12px] text-[var(--ek-warning)]">
            A saved message exists, but it cannot currently be decrypted. Contact support or check
            key availability before replacing it.
          </p>
        )}

        <textarea
          id={`bene-msg-${beneficiary.id}`}
          rows={5}
          value={messageInput}
          disabled={editingLocked || savingMessage}
          onChange={(e) => {
            setMessageInput(e.target.value);
            setConfirmOverwrite(false);
            setNotice(null);
          }}
          placeholder="Write a private message to be shared after the authorised succession process."
          className="w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-surface)] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[var(--ek-ink)] disabled:opacity-60"
        />

        {messageTooLong && (
          <p className="text-[12px] text-[var(--ek-danger)]">
            Personal message cannot exceed {MAX_PERSONAL_MESSAGE_CHARS} characters.
          </p>
        )}

        {hasSavedMessage && messageUpdatedAt && (
          <p className="text-[11.5px] text-[var(--ek-ink-muted)]">
            Last saved {new Date(messageUpdatedAt * 1000).toLocaleString()}
          </p>
        )}

        {confirmOverwrite && !editingLocked && (
          <div className="rounded-xl border border-[var(--ek-warning)] bg-[var(--ek-warning-soft)] p-3 text-[12.5px] text-[var(--ek-ink)]">
            <p className="font-medium">
              {messageUnavailable
                ? "Replace an unreadable saved message?"
                : "Replace your previously saved message?"}
            </p>
            <p className="mt-1 text-[12px] text-[var(--ek-ink-secondary)]">
              {messageUnavailable
                ? "The previously saved message could not be decrypted with the current key configuration. Confirming will permanently overwrite that ciphertext."
                : "Saving will overwrite the existing encrypted message stored for this beneficiary."}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={savingMessage}
                onClick={() => void commitSaveMessage({ confirmOverwrite: true })}
              >
                {savingMessage ? "Saving..." : "Confirm overwrite"}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={savingMessage}
                onClick={() => setConfirmOverwrite(false)}
              >
                Keep existing
              </Button>
            </div>
          </div>
        )}

        {confirmDeleteMsg && !editingLocked && (
          <div className="rounded-xl border border-[var(--ek-danger)] bg-[var(--ek-surface)] p-3 text-[12.5px] text-[var(--ek-ink)]">
            <p className="font-medium">Delete this saved personal message?</p>
            <p className="mt-1 text-[12px] text-[var(--ek-ink-secondary)]">
              This removes the message from live storage immediately. Automated database backups
              expire according to retention policy.
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="danger"
                disabled={savingMessage}
                onClick={() => void handleDeleteMessage()}
              >
                {savingMessage ? "Deleting..." : "Delete message"}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={savingMessage}
                onClick={() => setConfirmDeleteMsg(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        {!editingLocked && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              size="sm"
              disabled={
                savingMessage ||
                messageTooLong ||
                !messageChanged ||
                (hasSavedMessage && messageUnavailable && messageInput.trim().length === 0)
              }
              onClick={handleSaveMessageClick}
            >
              {savingMessage
                ? "Saving..."
                : hasSavedMessage
                  ? "Replace message"
                  : "Save message"}
            </Button>

            {hasSavedMessage && !confirmDeleteMsg && (
              <Button
                size="sm"
                variant="ghost"
                disabled={savingMessage}
                onClick={() => setConfirmDeleteMsg(true)}
              >
                <Trash2 size={14} aria-hidden="true" />
                Delete message
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
