import { useEffect, useMemo, useRef, useState } from "react";
import {
  fetchCheckInHistory,
  fetchDashboardBeneficiaries,
  fetchVaultReadiness,
  fetchVaultTransactions,
  type DashboardBeneficiary,
  type VaultReadiness,
} from "../lib/api/dashboardApi";
import { deriveCheckInSummary, mergeRecentActivity, type ActivityRow, type CheckInSummary } from "../lib/dashboard/status";
import { useVault, type UseVaultResult } from "./useVault";

export interface UseDashboardResult extends UseVaultResult {
  readiness: VaultReadiness | null;
  beneficiaries: DashboardBeneficiary[];
  activity: ActivityRow[];
  checkInSummary: CheckInSummary;
  detailsLoading: boolean;
}

export function useDashboard(ownerAddress: string | null, enabled: boolean): UseDashboardResult {
  const vaultState = useVault(ownerAddress, enabled);
  const [readiness, setReadiness] = useState<VaultReadiness | null>(null);
  const [beneficiaries, setBeneficiaries] = useState<DashboardBeneficiary[]>([]);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (!enabled || !ownerAddress || !vaultState.vault) {
      setReadiness(null);
      setBeneficiaries([]);
      setActivity([]);
      setDetailsLoading(false);
      return;
    }

    const controller = new AbortController();
    const currentReq = ++reqIdRef.current;
    setDetailsLoading(true);

    Promise.allSettled([
      fetchVaultReadiness({ signal: controller.signal }),
      fetchDashboardBeneficiaries({ signal: controller.signal }),
      fetchVaultTransactions({ signal: controller.signal }),
      fetchCheckInHistory({ signal: controller.signal }),
    ]).then(([readyRes, beneRes, txRes, ciRes]) => {
      if (controller.signal.aborted || currentReq !== reqIdRef.current) return;

      if (readyRes.status === "fulfilled") setReadiness(readyRes.value);
      else setReadiness(null);

      if (beneRes.status === "fulfilled") setBeneficiaries(beneRes.value);
      else setBeneficiaries([]);

      const txs = txRes.status === "fulfilled" ? txRes.value : [];
      const cis = ciRes.status === "fulfilled" ? ciRes.value : [];
      setActivity(mergeRecentActivity(txs, cis));
      setDetailsLoading(false);
    });

    return () => {
      controller.abort();
    };
  }, [enabled, ownerAddress, vaultState.vault]);

  const checkInSummary = useMemo(
    () => deriveCheckInSummary(vaultState.vault),
    [vaultState.vault],
  );

  return {
    ...vaultState,
    readiness,
    beneficiaries,
    activity,
    checkInSummary,
    detailsLoading,
  };
}
