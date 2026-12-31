import { Edit3, KeyRound, Plus, Trash2, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AppLayout } from "../../components/app/AppLayout";
import { AppPageContainer } from "../../components/app/AppPageContainer";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog, EmptyState, InlineError, LoadingSpinner } from "../../components/ui/Feedback";
import { ActivateVaultPanel } from "../../components/vault/ActivateVaultPanel";
import { BeneficiaryAllocationPanel } from "../../components/vault/BeneficiaryAllocationPanel";
import { BeneficiaryWalletBindingPanel } from "../../components/vault/BeneficiaryWalletBindingPanel";
import { LocalDevVerificationInbox } from "../../components/vault/LocalDevVerificationInbox";
import { useAuth } from "../../context/AuthContext";
import { useVault } from "../../hooks/useVault";
import {
  createBeneficiary,
  listManagedBeneficiaries,
  removeBeneficiary,
  updateBeneficiaryEmail,
  type ManagedBeneficiaryItem,
} from "../../lib/api/vaultManagementApi";
import { MAX_BENEFICIARIES } from "../../lib/contracts/constants";
import { normalizeAddress, truncateAddress } from "../../lib/wallet";

interface BeneficiariesPageProps {
  onNavigate: (path: string) => void;
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function BeneficiariesPage({ onNavigate }: BeneficiariesPageProps) {
  const { user, walletAddress, chainId, status, switchNetwork } = useAuth();
  const activeWallet = user?.walletAddress ?? walletAddress;
  const vaultState = useVault(activeWallet, status === "authenticated");

  const [items, setItems] = useState<ManagedBeneficiaryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [newWallet, setNewWallet] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editEmail, setEditEmail] = useState("");
  const [bindingId, setBindingId] = useState<string | null>(null);

  const [removeTarget, setRemoveTarget] = useState<ManagedBeneficiaryItem | null>(null);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setError(null);
    try {
      const list = await listManagedBeneficiaries();
      setItems(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load beneficiaries.");
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === "authenticated") void load();
  }, [load, status]);

  const activeItems = items.filter((i) => i.isActive);
  const remainingSlots = Math.max(0, MAX_BENEFICIARIES - activeItems.length);
  const usedPositions = new Set(activeItems.map((i) => i.position));
  const nextPosition = [0, 1, 2, 3, 4].find((p) => !usedPositions.has(p)) ?? 0;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const normalized = normalizeAddress(newWallet);
    if (!normalized) {
      setFormError("Enter a valid Ethereum wallet address (0x...).");
      return;
    }
    if (activeWallet && normalized === activeWallet.toLowerCase()) {
      setFormError("You cannot add your own owner wallet as a beneficiary.");
      return;
    }
    if (activeItems.some((b) => b.walletAddress.toLowerCase() === normalized)) {
      setFormError("This wallet address is already an active beneficiary.");
      return;
    }
    if (!SIMPLE_EMAIL_RE.test(newEmail.trim())) {
      setFormError("Enter a valid email address for verification.");
      return;
    }
    if (activeItems.length >= MAX_BENEFICIARIES) {
      setFormError("Maximum of 5 active beneficiaries reached.");
      return;
    }

    setSaving(true);
    try {
      await createBeneficiary({
        walletAddress: normalized,
        email: newEmail.trim(),
        position: nextPosition,
      });
      setNewWallet("");
      setNewEmail("");
      setFormOpen(false);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Unable to save beneficiary.");
    } finally {
      setSaving(false);
    }
  };

  const handleEditSave = async (id: string) => {
    setFormError(null);
    if (!SIMPLE_EMAIL_RE.test(editEmail.trim())) {
      setFormError("Enter a valid email address.");
      return;
    }
    setSaving(true);
    try {
      await updateBeneficiaryEmail(id, editEmail.trim());
      setEditingId(null);
      setEditEmail("");
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Unable to update beneficiary email.");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    setRemoving(true);
    try {
      await removeBeneficiary(removeTarget.id);
      setRemoveTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove beneficiary.");
    } finally {
      setRemoving(false);
    }
  };

  return (
    <AppLayout title="Beneficiaries" currentPath="/app/beneficiaries" onNavigate={onNavigate}>
      <AppPageContainer
        title="Beneficiaries"
        subtitle="Designate up to five family members. Emails are encrypted off-chain with AES-256-GCM and never written to the blockchain."
        actions={
          vaultState.vault && remainingSlots > 0 ? (
            <Button size="sm" onClick={() => setFormOpen((v) => !v)}>
              <Plus size={15} aria-hidden="true" />
              Add beneficiary
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-6">
          {!vaultState.loading && !vaultState.vault && (
            <EmptyState
              icon={<Users size={22} aria-hidden="true" />}
              title="Create a FamilyVault first"
              description="Beneficiary registration is attached to your dedicated FamilyVault. Set up your vault before adding beneficiaries."
              action={
                <Button size="sm" onClick={() => onNavigate("/app/setup")}>
                  Go to vault setup
                </Button>
              }
            />
          )}

          {error && <InlineError message={error} onRetry={() => void load()} />}
          {formError && <InlineError message={formError} onDismiss={() => setFormError(null)} />}

          {formOpen && vaultState.vault && (
            <form
              onSubmit={handleAdd}
              className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6 space-y-4"
            >
              <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
                Add beneficiary (slot #{nextPosition + 1} of {MAX_BENEFICIARIES})
              </h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-[13px] font-medium text-[var(--ek-ink)]">Wallet address</span>
                  <input
                    type="text"
                    required
                    value={newWallet}
                    onChange={(e) => setNewWallet(e.target.value)}
                    placeholder="0x..."
                    className="mt-1.5 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-bg)] px-3.5 py-2.5 font-mono-tech text-[13.5px] text-[var(--ek-ink)]"
                  />
                </label>
                <label className="block">
                  <span className="text-[13px] font-medium text-[var(--ek-ink)]">Notification email</span>
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="family@example.com"
                    className="mt-1.5 w-full rounded-xl border border-[var(--ek-border-strong)] bg-[var(--ek-bg)] px-3.5 py-2.5 text-[14px] text-[var(--ek-ink)]"
                  />
                </label>
              </div>
              <p className="text-[12.5px] text-[var(--ek-ink-muted)]">
                Saving sends an off-chain verification email. Beneficiary shares require separate encrypted on-chain
                proposal and KMS confirmation via the Zama browser SDK.
              </p>
              <div className="flex flex-wrap gap-2.5">
                <Button type="submit" size="sm" disabled={saving}>
                  {saving ? "Saving..." : "Save beneficiary"}
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => setFormOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}

          {loading ? (
            <div className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-8">
              <LoadingSpinner label="Loading beneficiaries..." />
            </div>
          ) : vaultState.vault ? (
            <section className="rounded-3xl border border-[var(--ek-border)] bg-[var(--ek-surface)] p-6">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="font-display text-[17px] font-semibold text-[var(--ek-ink)]">
                  Active beneficiaries ({activeItems.length}/{MAX_BENEFICIARIES})
                </h3>
                <span className="text-[12.5px] text-[var(--ek-ink-muted)]">
                  {remainingSlots} slot{remainingSlots === 1 ? "" : "s"} remaining
                </span>
              </div>

              {activeItems.length === 0 ? (
                <EmptyState
                  icon={<Users size={22} aria-hidden="true" />}
                  title="No beneficiaries added yet"
                  description="Add up to five family wallets and verify their notification emails to prepare for vault activation."
                  action={
                    <Button size="sm" onClick={() => setFormOpen(true)}>
                      <Plus size={15} aria-hidden="true" /> Add beneficiary
                    </Button>
                  }
                />
              ) : (
                <ul className="divide-y divide-[var(--ek-border)]">
                  {activeItems.map((b) => (
                    <li key={b.id} className="py-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <p className="text-[14px] font-semibold text-[var(--ek-ink)]">
                            Beneficiary #{b.position + 1}
                          </p>
                          <p className="mt-0.5 font-mono-tech text-[12.5px] text-[var(--ek-ink-secondary)]">
                            {truncateAddress(b.walletAddress, 10, 8)}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5 text-[11.5px] font-medium">
                            <span
                              className={`rounded-full px-2.5 py-0.5 ${
                                b.emailVerified
                                  ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                                  : "bg-[var(--ek-warning-soft)] text-[var(--ek-warning)]"
                              }`}
                            >
                              {b.emailVerified ? "Email: Verified" : "Email: Verification pending"}
                            </span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 ${
                                b.confirmedOnchain
                                  ? "bg-[var(--ek-primary-soft)] text-[var(--ek-primary)]"
                                  : "bg-[var(--ek-surface-muted)] text-[var(--ek-ink-secondary)]"
                              }`}
                            >
                              {b.confirmedOnchain ? "On-chain slot: Confirmed" : "On-chain slot: Not confirmed"}
                            </span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 ${
                                b.walletBound
                                  ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                                  : "bg-[var(--ek-surface-muted)] text-[var(--ek-ink-secondary)]"
                              }`}
                            >
                              {b.walletBound ? "Wallet ownership: Verified (optional)" : "Wallet ownership: Optional (not verified)"}
                            </span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 ${
                                b.confirmedOnchain
                                  ? "bg-[var(--ek-success-soft)] text-[var(--ek-success)]"
                                  : "bg-[var(--ek-surface-muted)] text-[var(--ek-ink-secondary)]"
                              }`}
                            >
                              {b.confirmedOnchain
                                ? "Activation: Ready"
                                : "Activation: Not ready"}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {b.emailVerified && !b.walletBound && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => setBindingId((prev) => (prev === b.id ? null : b.id))}
                            >
                              <KeyRound size={14} aria-hidden="true" />
                              Bind wallet
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setEditingId(b.id);
                              setEditEmail("");
                            }}
                          >
                            <Edit3 size={14} aria-hidden="true" />
                            Update email
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => setRemoveTarget(b)}
                            aria-label={`Remove beneficiary ${b.position + 1}`}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </Button>
                        </div>
                      </div>

                      {bindingId === b.id && b.emailVerified && !b.walletBound && (
                        <BeneficiaryWalletBindingPanel
                          beneficiary={b}
                          onBound={() => {
                            setBindingId(null);
                            void load();
                          }}
                          onClose={() => setBindingId(null)}
                        />
                      )}

                      {editingId === b.id && (
                        <div className="mt-3 flex flex-col gap-2.5 rounded-xl bg-[var(--ek-bg)] p-3.5 sm:flex-row sm:items-center">
                          <input
                            type="email"
                            value={editEmail}
                            onChange={(e) => setEditEmail(e.target.value)}
                            placeholder="New verification email"
                            className="flex-1 rounded-lg border border-[var(--ek-border-strong)] bg-[var(--ek-surface)] px-3 py-2 text-[13.5px] text-[var(--ek-ink)]"
                          />
                          <Button size="sm" disabled={saving} onClick={() => void handleEditSave(b.id)}>
                            Save email
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                            Cancel
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          {import.meta.env.DEV && !loading && vaultState.vault && (
            <LocalDevVerificationInbox onVerified={() => void load()} />
          )}

          {!loading && vaultState.vault && (
            <ActivateVaultPanel
              vaultAddress={vaultState.vault.vaultAddress}
              vaultStatus={vaultState.vault.status}
              ownerAddress={activeWallet}
              chainId={chainId}
              onSwitchNetwork={() => void switchNetwork()}
              onActivated={() => {
                vaultState.reload();
                void load();
              }}
            />
          )}

          {!loading && vaultState.vault && (
            <BeneficiaryAllocationPanel
              vaultAddress={vaultState.vault.vaultAddress}
              ownerAddress={activeWallet}
              chainId={chainId}
              beneficiaries={activeItems}
              onSwitchNetwork={() => void switchNetwork()}
              onConfirmed={() => void load({ silent: true })}
            />
          )}

          <ConfirmDialog
            open={Boolean(removeTarget)}
            title="Remove beneficiary?"
            description="This deactivates the beneficiary off-chain and invalidates pending verification links. Any previously confirmed on-chain allocation requires a separate on-chain update."
            confirmLabel="Remove"
            busy={removing}
            onConfirm={() => void handleConfirmRemove()}
            onCancel={() => setRemoveTarget(null)}
          />
        </div>
      </AppPageContainer>
    </AppLayout>
  );
}
