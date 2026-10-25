import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { dispatchRequest } from "@/components/mover/dispatchApi";
import { useLocation } from "wouter";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { runGuardedNavigation } from "@/lib/navigationGuard";
import { PARTNER_ACCESS_PRESETS, partnerPermissionsForRole } from "@shared/partnerAccess";

export type PartnerCompany = { id: string; companyName: string; isInternal?: boolean; partnerStatus?: string; verified?: boolean; operatingTimezone?: string | null; travelBufferMinutes?: number | null; turnaroundBufferMinutes?: number | null };
export type CompanyMembership = { id: string; role: string; status: string };
export type CompanyAccess = { company: PartnerCompany; membership: CompanyMembership; permissions: string[] };
type CompanyResponse = { companies: CompanyAccess[]; activeCompanyId?: string | null };
type CompanyContextValue = { companies: CompanyAccess[]; active?: CompanyAccess; loading: boolean; error: boolean; can: (permission: string) => boolean; switchCompany: (id: string) => void; switching: boolean; switchError: boolean; refetch: () => void };

const CompanyContext = createContext<CompanyContextValue | null>(null);

const permissionList = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.map(String);
  if (value && typeof value === "object") return Object.entries(value as Record<string, unknown>).filter(([, enabled]) => Boolean(enabled)).map(([key]) => key);
  return [];
};

export function PartnerCompanyProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [location] = useLocation();
  const identity = useCurrentIdentity();
  const scope = `${identity.sessionId}:${identity.data?.user?.id}:${identity.data?.isImpersonated}`;
  const query = useQuery({
    queryKey: ["partner-companies", scope],
    queryFn: async ({ signal }) => {
      const response = await dispatchRequest<CompanyResponse>("/api/partner/companies", { signal });
      return { ...response, companies: (response.companies || []).map((item) => {
        const grants = permissionList(item.permissions);
        const permissions = PARTNER_ACCESS_PRESETS.includes(item.membership.role as typeof PARTNER_ACCESS_PRESETS[number])
          ? partnerPermissionsForRole(item.membership.role).filter(permission => grants.includes(permission) || grants.includes("*"))
          : grants;
        return { ...item, permissions };
      }) };
    },
    enabled: (location.startsWith("/mover/dashboard") || location.startsWith("/dashboard")) && !!identity.data?.user && !identity.error,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    refetchInterval: location.startsWith("/mover/dashboard") ? 15000 : false,
  });
  const deniedRef = useRef(new Set<string>());
  useEffect(() => {
    const onAccessDenied = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string; status?: number }>).detail;
      if (!detail?.path || !detail.status || detail.path === "/api/partner/companies") return;
      const denialKey = `${scope}:${detail.path}:${detail.status}`;
      if (deniedRef.current.has(denialKey)) return;
      deniedRef.current.add(denialKey);
      window.setTimeout(() => deniedRef.current.delete(denialKey), 2000);
      void (async () => {
        const filters = { predicate: (q: { queryKey: readonly unknown[] }) => isPartnerDataQuery(q.queryKey) };
        await queryClient.cancelQueries(filters);
        queryClient.removeQueries(filters);
        await queryClient.refetchQueries({ queryKey: ["partner-companies", scope], type: "active" });
      })();
    };
    window.addEventListener("partner:access-denied", onAccessDenied);
    return () => window.removeEventListener("partner:access-denied", onAccessDenied);
  }, [queryClient, scope]);
  const verifiedCompanies = query.isError ? [] : (query.data?.companies || []).filter(item => item.membership.status === "active");
  const verifiedActive = verifiedCompanies.find(item => item.company.id === query.data?.activeCompanyId && item.membership.status === "active");
  const authorization = JSON.stringify([scope, verifiedActive?.company.id,
    verifiedActive?.membership.id, verifiedActive?.membership.role, verifiedActive?.membership.status,
    [...(verifiedActive?.permissions || [])].sort()]);
  const [retiredAuthorization, setRetiredAuthorization] = useState(authorization);
  const retiring = authorization !== retiredAuthorization;
  useLayoutEffect(() => {
    if (!retiring) return;
    const filters = { predicate: (q: { queryKey: readonly unknown[] }) => isPartnerDataQuery(q.queryKey) };
    void queryClient.cancelQueries(filters);
    queryClient.removeQueries(filters);
    setRetiredAuthorization(authorization);
  }, [authorization, retiring, queryClient]);
  const switchMutation = useMutation({
    mutationFn: async (companyId: string) => {
      // Unmount content while switching and retire old observers before the
      // server changes its active-company context. Late responses cannot win.
      const filters = { predicate: (q: { queryKey: readonly unknown[] }) => isPartnerDataQuery(q.queryKey) };
      await queryClient.cancelQueries(filters);
      queryClient.removeQueries(filters);
      await dispatchRequest("/api/partner/companies/active", { method: "PUT", body: JSON.stringify({ companyId }) });
      return companyId;
    },
    onSuccess: async () => {
      await query.refetch();
    },
    // A failed response can still follow a committed server selection. Keep
    // content retired until the authoritative membership read finishes.
    onError: async () => { await query.refetch(); },
  });
  const value = useMemo<CompanyContextValue>(() => {
    const companies = query.isError ? [] : (query.data?.companies || []).filter(item => item.membership.status === "active");
    const active = companies.find((item) => item.company.id === query.data?.activeCompanyId && item.membership.status === "active");
    const permissions = active?.permissions || [];
    return { companies, active, loading: query.isLoading, error: query.isError, can: (permission) => permissions.includes(permission) || permissions.includes("*") || permissions.includes(permission.replace(/-/g, "_")), switchCompany: (id) => {
      if (!switchMutation.isPending && companies.some(item => item.company.id === id) && id !== active?.company.id) runGuardedNavigation(() => switchMutation.mutate(id));
    }, switching: switchMutation.isPending || retiring, switchError: switchMutation.isError, refetch: () => query.refetch() };
  }, [query.data, query.isLoading, query.isError, switchMutation, retiring]);
  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>;
}

export function isPartnerDataQuery(key: readonly unknown[]) {
  return typeof key[0] === "string" && (
    key[0].startsWith("partner-") && key[0] !== "partner-companies"
    || key[0].startsWith("mover-")
  );
}

export function usePartnerCompany() {
  const context = useContext(CompanyContext);
  if (!context) throw new Error("usePartnerCompany must be used inside PartnerCompanyProvider");
  return context;
}