import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import type { LeadGeneratorReport, LeadMetrics, LeadReportFilters } from "@shared/leadGeneratorReport";

const canRead = (permissions: string[]) => permissions.includes("*") || permissions.includes("module:quotes");

function isCount(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
}

function hasMetrics(value: unknown): value is LeadMetrics {
  if (!value || typeof value !== "object") return false;
  const metrics = value as LeadMetrics;
  return isCount(metrics.leads) && typeof metrics.leads === "number" &&
    isCount(metrics.confirmed) && (metrics.conversionRate === null ||
      (Number.isFinite(metrics.conversionRate) && metrics.conversionRate >= 0 && metrics.conversionRate <= 100)) &&
    isCount(metrics.currentConfirmed) && isCount(metrics.performed) &&
    isCount(metrics.cancelledAfterConfirmation) && isCount(metrics.confirmationNeedsReview);
}

function isLeadGeneratorReport(value: unknown): value is LeadGeneratorReport {
  if (!value || typeof value !== "object") return false;
  const report = value as LeadGeneratorReport;
  return typeof report.asOf === "string" && Number.isFinite(Date.parse(report.asOf)) &&
    !!report.cohort && typeof report.cohort === "object" &&
    typeof report.cohort.from === "string" && typeof report.cohort.to === "string" &&
    typeof report.cohort.timezone === "string" &&
    typeof report.cohort.start === "string" && typeof report.cohort.endExclusive === "string" &&
    hasMetrics(report.personal) && hasMetrics(report.team) &&
    Array.isArray(report.employees) && report.employees.every(row =>
      !!row && typeof row.employeeId === "string" && typeof row.name === "string" &&
      hasMetrics(row) && (row.rank === null || Number.isFinite(row.rank)) &&
      typeof row.isCurrentPerson === "boolean") &&
    Array.isArray(report.excluded) && new Set(report.excluded.map(row => row.segment)).size === 3 && report.excluded.every(row =>
      !!row && hasMetrics(row) && ["unattributed", "non_staff", "unresolved_staff"].includes(row.segment)) &&
    !!report.coverage && ["available", "unavailable"].includes(report.coverage.finance) &&
    report.coverage.attribution === "available" &&
    ["available", "unavailable"].includes(report.coverage.outcomes) &&
    Number.isFinite(report.coverage.undatedSubmitted);
}

export function useLeadGeneratorReport(filters: LeadReportFilters) {
  const auth = useAuth();
  const identity = auth.sessionData;
  const access = identity?.isImpersonated ? identity.operatorAccess : identity?.user;
  const userId = identity?.user?.id ?? null;
  const permissions = access?.effectivePermissions ?? [];
  const activeRole = access?.activePlatformRole ?? null;
  const allowed = !!userId && canRead(permissions);
  const period = filters.period ?? "this_month";
  const identityScope = JSON.stringify({
    userId,
    sessionId: auth.sessionId,
    impersonated: identity?.isImpersonated ?? false,
    role: activeRole,
    permissions: [...permissions].sort(),
  });
  const query = useQuery<LeadGeneratorReport>({
    queryKey: ["/api/admin/quotes/lead-generator-report", identityScope, period, filters.from ?? "", filters.to ?? ""],
    enabled: allowed && (period !== "custom" || (!!filters.from && !!filters.to && filters.from <= filters.to)),
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ period });
      if (filters.from) params.set("from", filters.from);
      if (filters.to) params.set("to", filters.to);
      const response = await fetch(`/api/admin/quotes/lead-generator-report?${params}`, {
        credentials: "include",
        cache: "no-store",
        signal,
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        const reason = payload?.reason === "schema_or_access_required" ? payload.reason : "dependency_unavailable";
        const supportReference = typeof payload?.supportReference === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(payload.supportReference)
          ? payload.supportReference : undefined;
        throw Object.assign(new Error("Lead report unavailable"), { status: response.status, reason, supportReference });
      }
      const report: unknown = await response.json();
      if (!isLeadGeneratorReport(report)) throw new Error("Lead report response unavailable");
      return report;
    },
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const createAccessQuery = useQuery<{ canCreate: boolean }>({
    queryKey: ["/api/admin/assisted-quotes/create-access", identityScope],
    enabled: allowed,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/assisted-quotes/create-access", {
        credentials: "include",
        cache: "no-store",
        signal,
      });
      if (!response.ok) throw new Error("Assisted lead creation access unavailable");
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object" || typeof (payload as { canCreate?: unknown }).canCreate !== "boolean") {
        throw new Error("Assisted lead creation access unavailable");
      }
      return { canCreate: (payload as { canCreate: boolean }).canCreate };
    },
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // Never surface cached rows while authorization is unresolved, changing, or refreshing.
  const report = allowed && query.isSuccess && !query.isFetching && !query.isError ? query.data : undefined;
  return {
    ...query,
    report,
    allowed,
    permissions,
    activeRole,
    currentUserId: userId,
    canCreate: allowed && createAccessQuery.isSuccess && !createAccessQuery.isFetching && createAccessQuery.data.canCreate === true,
    isLoading: auth.isLoading || (allowed && (query.isLoading || query.isFetching)),
    isError: !auth.isLoading && (!!auth.identityError || (allowed && query.isError)),
    error: auth.identityError || query.error,
    refetch: () => Promise.all([query.refetch(), createAccessQuery.refetch()]),
  };
}
