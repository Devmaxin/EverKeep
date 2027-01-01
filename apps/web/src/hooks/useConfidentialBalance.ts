import { useCallback, useEffect, useRef, useState } from "react";
import {
  defaultBalanceDecryptor,
  formatConfidentialAmount,
  maskBalanceValue,
  type ConfidentialBalanceDecryptor,
  type ConfidentialBalanceStatus,
  type DecryptedVaultBalances,
} from "../lib/fhe/confidentialBalance";

export interface UseConfidentialBalanceResult {
  status: ConfidentialBalanceStatus;
  hidden: boolean;
  protectedDisplay: string;
  availableDisplay: string;
  totalDisplay: string;
  protectedRaw: bigint | null;
  availableRaw: bigint | null;
  errorMessage: string | null;
  canDecrypt: boolean;
  toggleVisibility: () => void;
  decrypt: () => Promise<void>;
}

/**
 * Manages client-only confidential balance decryption state.
 * Decrypted balances live strictly in component memory — never sent to backend,
 * never written to localStorage/sessionStorage/IndexedDB, and wiped on account change.
 */
export function useConfidentialBalance(
  vaultAddress: string | null,
  ownerAddress: string | null,
  decryptor: ConfidentialBalanceDecryptor = defaultBalanceDecryptor,
): UseConfidentialBalanceResult {
  const [status, setStatus] = useState<ConfidentialBalanceStatus>(() =>
    !vaultAddress || !decryptor.isAvailable() ? "unavailable" : "encrypted",
  );
  const [hidden, setHidden] = useState<boolean>(true);
  const [balances, setBalances] = useState<DecryptedVaultBalances | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Immediately wipe any in-memory decrypted balance when vault or owner changes.
  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBalances(null);
    setErrorMessage(null);
    setHidden(true);

    if (!vaultAddress || !ownerAddress || !decryptor.isAvailable()) {
      setStatus("unavailable");
    } else {
      setStatus("encrypted");
    }

    return () => {
      abortRef.current?.abort();
    };
  }, [decryptor, ownerAddress, vaultAddress]);

  const decrypt = useCallback(async () => {
    if (!vaultAddress || !ownerAddress) {
      setStatus("unavailable");
      return;
    }
    if (!decryptor.isAvailable()) {
      setStatus("unavailable");
      setErrorMessage("Connect MetaMask on BNB Smart Chain Testnet (Chain ID 97) to decrypt confidential balances.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStatus("decrypting");
    setBalances(null);
    setHidden(true);
    setErrorMessage(null);

    try {
      const result = await decryptor.decryptForOwner({
        vaultAddress,
        ownerAddress,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setBalances(result);
      setHidden(false);
      setStatus("decrypted");
    } catch (err) {
      if (controller.signal.aborted) return;
      setBalances(null);
      setHidden(true);
      const msg = err instanceof Error ? err.message : "";
      const lower = msg.toLowerCase();
      if (msg.includes("RELAYER")) {
        setStatus("relayer_unavailable");
        setErrorMessage("Zama decryption relayer is temporarily unavailable.");
      } else if (msg.includes("CHAIN_MISMATCH")) {
        setStatus("failed");
        setErrorMessage("Switch MetaMask to BNB Smart Chain Testnet (Chain ID 97) before decrypting.");
      } else if (msg.includes("ACL") || msg.includes("UNAUTHORIZED") || msg.includes("NotEntitled")) {
        setStatus("unauthorized");
        setErrorMessage("Connected wallet is not authorized to decrypt this vault balance.");
      } else if (lower.includes("reject") || lower.includes("denied") || msg.includes("4001")) {
        setStatus("encrypted");
        setErrorMessage("Decryption signature was rejected in MetaMask.");
      } else {
        setStatus("failed");
        setErrorMessage("Unable to decrypt confidential balance right now.");
      }
    }
  }, [decryptor, ownerAddress, vaultAddress]);

  const toggleVisibility = useCallback(() => {
    if (status === "decrypted") {
      // Clear decrypted plaintext immediately so any subsequent reveal requires
      // a fresh wallet-authorized EIP-712 signature and relayer decryption.
      abortRef.current?.abort();
      abortRef.current = null;
      setBalances(null);
      setHidden(true);
      setErrorMessage(null);
      setStatus(vaultAddress && ownerAddress && decryptor.isAvailable() ? "encrypted" : "unavailable");
    } else if (status !== "decrypting") {
      void decrypt();
    }
  }, [decrypt, decryptor, ownerAddress, status, vaultAddress]);

  const effectiveStatus: ConfidentialBalanceStatus =
    status === "decrypted" && hidden ? "hidden" : status;

  const masked = maskBalanceValue();
  const protectedDisplay =
    balances && !hidden ? `${formatConfidentialAmount(balances.protectedRaw, balances.decimals)} cUSDC` : masked;
  const availableDisplay =
    balances && !hidden ? `${formatConfidentialAmount(balances.availableRaw, balances.decimals)} cUSDC` : masked;
  const totalDisplay =
    balances && !hidden
      ? `${formatConfidentialAmount(balances.protectedRaw + balances.availableRaw, balances.decimals)} cUSDC`
      : masked;

  return {
    status: effectiveStatus,
    hidden,
    protectedDisplay,
    availableDisplay,
    totalDisplay,
    protectedRaw: balances ? balances.protectedRaw : null,
    availableRaw: balances ? balances.availableRaw : null,
    errorMessage,
    canDecrypt: Boolean(vaultAddress && ownerAddress && decryptor.isAvailable()),
    toggleVisibility,
    decrypt,
  };
}
