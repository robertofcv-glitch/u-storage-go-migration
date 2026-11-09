import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { dispatchRequest } from "@/components/mover/dispatchApi";
import { useLocation, useSearch } from "wouter";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { runGuardedNavigation } from "@/lib/navigationGuard";
import { PARTNER_ACCESS_PRESETS, partnerPermissionsForRole } from "@shared/partnerAccess";

export type PartnerCompany = { id: string; companyName: string; isInternal?: boolean; partnerStatus?: string; operatingToolsOverride?: boolean; verified?: boolean; operatingTimezone?: string | null; travelBufferMinutes?: number | null; turnaroundBufferMinutes?: number | null };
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
  const [location, navigate] = useLocation();
  const search = useSearch();
  const inMoverDashboard = location.startsWith("/mover/dashboard");
  // A profile re-entry is a new authorization boundary, not a reuse of a
  // previously cached company's permissions while its revalidation is pending.
  const [profileVisit, setProfileVisit] = useState({ mover: inMoverDashboard, revision: 0 });
  if (profileVisit.mover !== inMoverDashboard)
    setProfileVisit({ mover: inMoverDashboard, revision: profileVisit.revision + 1 });
  const [selected, setSelected] = useState(() => new URLSearchParams(window.location.search).get("partnerCompany") || "");
  useEffect(() => {
    const requested = new URLSearchParams(search).get("partnerCompany");
    if (requested && requested !== selected) {
      let accepted = false;
      runGuardedNavigation(() => { accepted = true; setSelected(requested); });
      if (!accepted) {
        const params = new URLSearchParams(search);
        params.set("partnerCompany", selected);
        navigate(`${location}?${params}`, { replace: true });
      }
    }
  }, [search]);
  const identity = useCurrentIdentity();
  const scope = JSON.stringify([identity.sessionId, identity.data?.user?.id, identity.data?.isImpersonated,
    identity.data?.user?.activePlatformRole, profileVisit.revision]);
  const query = useQuery({
    queryKey: ["partner-companies", scope, selected],
    queryFn: async ({ signal }) => {
      const response = await dispatchRequest<CompanyResponse>("/api/partner/companies", {
        signal, headers: selected ? { "X-Partner-Company": selected } : {},
      });
      return { ...response, companies: (response.companies || []).map((item) => {
        const grants = permissionList(item.permissions);
        const permissions = PARTNER_ACCESS_PRESETS.includes(item.membership.role as typeof PARTNER_ACCESS_PRESETS[number])
          ? partnerPermissionsForRole(item.membership.role).filter(permission => grants.includes(permission) || grants.includes("*"))
          : grants;
        return { ...item, permissions };
      }) };
    },
    enabled: inMoverDashboard && !!identity.data?.user && !identity.error,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    refetchInterval: location.startsWith("/mover/dashboard") ? 15000 : false,
  });
  const verifiedScope = useRef<string | undefined>(undefined);
  if (query.isSuccess) verifiedScope.current = scope;
  const initialLoading = query.isLoading && verifiedScope.current !== scope;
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
  useEffect(() => {
    if (!location.startsWith("/mover/dashboard") || !verifiedActive) return;
    const params = new URLSearchParams(search);
    if (!params.has("partnerCompany")) {
      params.set("partnerCompany", verifiedActive.company.id);
      setSelected(verifiedActive.company.id);
      navigate(`${location}?${params}`, { replace: true });
    }
  }, [location, search, verifiedActive?.company.id, navigate]);
  const membershipSignature = JSON.stringify(verifiedCompanies.map(item => [item.company.id, item.membership.role]));
  const lastVerifiedMemberships = useRef<{ scope: string; signature: string } | undefined>(undefined);
  useEffect(() => {
    if (!query.isSuccess) return;
    const previous = lastVerifiedMemberships.current;
    lastVerifiedMemberships.current = { scope, signature: membershipSignature };
    if (previous?.scope === scope && previous.signature !== membershipSignature)
      void queryClient.invalidateQueries({ queryKey: identity.queryKey });
  }, [query.isSuccess, membershipSignature, scope]);
  const authorization = JSON.stringify([scope, verifiedActive?.company.id,
    verifiedActive?.membership.id, verifiedActive?.membership.role, verifiedActive?.membership.status,
    verifiedActive?.company.partnerStatus, verifiedActive?.company.operatingToolsOverride,
    [...(verifiedActive?.permissions || [])].sort()]);
  // Membership polling also revalidates open resource/capability views. In
  // particular, participation may change without changing the member's role.
  // Invalidation preserves ordinary drafts; authorization changes retire them.
  const lastCapabilityRead = useRef(0);
  useEffect(() => {
    if (!query.isSuccess || lastCapabilityRead.current === query.dataUpdatedAt) return;
    lastCapabilityRead.current = query.dataUpdatedAt;
    void queryClient.invalidateQueries({
      predicate: q => isPartnerDataQuery(q.queryKey),
      refetchType: "active",
    });
  }, [query.isSuccess, query.dataUpdatedAt, queryClient]);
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
    onSuccess: async (companyId) => {
      setSelected(companyId);
      const params = new URLSearchParams(search);
      params.set("partnerCompany", companyId);
      navigate(`${location}?${params}`);
    },
    // A failed response can still follow a committed server selection. Keep
    // content retired until the authoritative membership read finishes.
    onError: async () => { await query.refetch(); },
  });
  const value = useMemo<CompanyContextValue>(() => {
    const companies = query.isError ? [] : (query.data?.companies || []).filter(item => item.membership.status === "active");
    const active = companies.find((item) => item.company.id === query.data?.activeCompanyId && item.membership.status === "active");
    const permissions = active?.permissions || [];
    return { companies, active, loading: initialLoading, error: query.isError, can: (permission) => permissions.includes(permission) || permissions.includes("*") || permissions.includes(permission.replace(/-/g, "_")), switchCompany: (id) => {
      if (!switchMutation.isPending && companies.some(item => item.company.id === id) && id !== active?.company.id) runGuardedNavigation(() => switchMutation.mutate(id));
    }, switching: switchMutation.isPending || retiring || query.isLoading, switchError: switchMutation.isError, refetch: () => query.refetch() };
  }, [query.data, query.isLoading, query.isError, switchMutation, retiring, initialLoading]);
  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>;
}

export function isPartnerDataQuery(key: readonly unknown[]) {
  return typeof key[0] === "string" && (
    key[0].startsWith("partner-") && key[0] !== "partner-companies"
    || key[0].startsWith("mover-")
    || key[0] === "document-history"
  );
}

export function usePartnerCompany() {
  const context = useContext(CompanyContext);
  if (!context) throw new Error("usePartnerCompany must be used inside PartnerCompanyProvider");
  return context;
}