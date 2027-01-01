import { useCallback, useEffect, useRef, useState } from "react";
import { AuthApiError } from "../lib/authApi";
import { fetchMyVault, type VaultRecord } from "../lib/api/dashboardApi";
import {
  mergeLiveVaultState,
  readFactoryVaultForOwner,
  readFamilyVaultLiveState,
  type OnChainFactorySummary,
  type OnChainVaultLiveState,
} from "../lib/contracts/readOnlyRpc";

export interface UseVaultResult {
  vault: VaultRecord | null;
  onChainSummary: OnChainFactorySummary | null;
  liveState: OnChainVaultLiveState | null;
  loading: boolean;
  rpcUnavailable: boolean;
  backendUnavailable: boolean;
  sessionExpired: boolean;
  errorMessage: string | null;
  reload: () => void;
}

export function useVault(ownerAddress: string | null, enabled: boolean): UseVaultResult {
  const [vault, setVault] = useState<VaultRecord | null>(null);
  const [onChainSummary, setOnChainSummary] = useState<OnChainFactorySummary | null>(null);
  const [liveState, setLiveState] = useState<OnChainVaultLiveState | null>(null);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [rpcUnavailable, setRpcUnavailable] = useState<boolean>(false);
  const [backendUnavailable, setBackendUnavailable] = useState<boolean>(false);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const reqIdRef = useRef(0);

  const reload = useCallback(() => setReloadTick((n) => n + 1), []);

  useEffect(() => {
    if (!enabled || !ownerAddress) {
      setVault(null);
      setOnChainSummary(null);
      setLiveState(null);
      setLoading(false);
      setRpcUnavailable(false);
      setBackendUnavailable(false);
      setSessionExpired(false);
      setErrorMessage(null);
      return;
    }

    const controller = new AbortController();
    const currentReq = ++reqIdRef.current;

    // Immediately clear previous account's vault data so it never flashes under a new account.
    setVault(null);
    setOnChainSummary(null);
    setLiveState(null);
    setLoading(true);
    setRpcUnavailable(false);
    setBackendUnavailable(false);
    setSessionExpired(false);
    setErrorMessage(null);

    (async () => {
      const [apiRes, rpcRes] = await Promise.allSettled([
        fetchMyVault({ signal: controller.signal }),
        readFactoryVaultForOwner(ownerAddress, { signal: controller.signal }),
      ]);
      if (controller.signal.aborted || currentReq !== reqIdRef.current) return;

      let apiVault: VaultRecord | null = null;
      if (apiRes.status === "fulfilled") {
        apiVault = apiRes.value;
      } else {
        const err = apiRes.reason;
        if (err instanceof AuthApiError && err.status === 401) {
          setSessionExpired(true);
          setErrorMessage(err.message);
        } else {
          setBackendUnavailable(true);
          setErrorMessage(
            err instanceof Error ? err.message : "Unable to reach Everkeep backend.",
          );
        }
      }

      let factoryVaultAddr: string | null = null;
      let rpcFailed = false;
      if (rpcRes.status === "fulfilled") {
        setOnChainSummary(rpcRes.value);
        factoryVaultAddr = rpcRes.value.vaultAddress;
      } else {
        rpcFailed = true;
      }

      const targetVaultAddr = apiVault?.vaultAddress ?? factoryVaultAddr;
      let live: OnChainVaultLiveState | null = null;
      if (targetVaultAddr) {
        try {
          live = await readFamilyVaultLiveState(targetVaultAddr, { signal: controller.signal });
        } catch {
          rpcFailed = true;
        }
      }

      if (controller.signal.aborted || currentReq !== reqIdRef.current) return;

      setRpcUnavailable(rpcFailed);
      setLiveState(live);
      if (apiVault) {
        setVault(mergeLiveVaultState(apiVault, live));
      } else {
        setVault(null);
      }
      setLoading(false);
    })();

    return () => {
      controller.abort();
    };
  }, [enabled, ownerAddress, reloadTick]);

  return {
    vault,
    onChainSummary,
    liveState,
    loading,
    rpcUnavailable,
    backendUnavailable,
    sessionExpired,
    errorMessage,
    reload,
  };
}
