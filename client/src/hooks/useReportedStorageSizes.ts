import { useEffect, useState } from "react";
import type { ReportedStorageSize } from "@shared/existingStorageAssessment";
import { useClientFetch } from "@/components/client/ClientWorkspace";

/** Scoped to the explicitly selected branch, never inventory or rental ranking. */
export function useReportedStorageSizes(branchId: string | null, enabled: boolean) {
  const fetch = useClientFetch();
  const [attempt, setAttempt] = useState(0);
  const [listing, setListing] = useState<{
    branchId: string; options: ReportedStorageSize[]; loading: boolean; failed: boolean;
  } | null>(null);
  useEffect(() => {
    if (!enabled || !branchId) return;
    let active = true;
    const controller = new AbortController();
    setListing({ branchId, options: [], loading: true, failed: false });
    fetch(`/api/ustorage/reported-sizes?${new URLSearchParams({ branchId })}`, {
      credentials: "include", signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error("Branch sizes unavailable");
      const data = await response.json();
      if (data.branchId !== branchId || !["reported", "empty"].includes(data.status) || !Array.isArray(data.options))
        throw new Error("Branch sizes not verified");
      if (active) setListing({ branchId, options: data.options, loading: false, failed: false });
    }).catch(() => {
      if (active) setListing({ branchId, options: [], loading: false, failed: true });
    });
    return () => { active = false; controller.abort(); };
  }, [branchId, enabled, attempt, fetch]);
  return {
    options: listing?.branchId === branchId ? listing.options : [],
    loading: enabled && (listing?.branchId !== branchId || listing.loading),
    failed: enabled && listing?.branchId === branchId && listing.failed,
    retry: () => setAttempt(value => value + 1),
  };
}
