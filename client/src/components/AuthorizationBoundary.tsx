import { Fragment, useLayoutEffect, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { usePlatformPolicyStream } from "@/hooks/usePlatformPolicyStream";
import { useRetireAuthorizationCache } from "./SessionQueries";
import { IdentityAccessStatus } from "./IdentityAccessStatus";
import { SectionLoading } from "./DashboardSection";
import { PlatformAuthorityReview } from "./admin/PlatformAuthorityReview";
import { PlatformPolicyContext } from "./PlatformActionAuthorization";

export function IdentityGate({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { clerkSignedIn, identityError, sessionData, sessionId, identityQueryKey } = useAuth();
  usePlatformPolicyStream(identityError ? null : sessionId);
  const retireCache = useRetireAuthorizationCache();
  const client = useQueryClient();
  const access = sessionData?.isImpersonated ? sessionData.operatorAccess : sessionData?.user;
  const scope = JSON.stringify([sessionData?.user?.id, sessionData?.isImpersonated, access?.activePlatformRole,
    [...(access?.effectivePermissions || [])].sort(), [...(access?.platformRoles || [])].sort(),
    (sessionData?.user?.roles || []).map(role => `${role.role}:${role.isActive !== false}`).sort()]);
  const [readyScope, setReadyScope] = useState(scope);
  useLayoutEffect(() => {
    if (scope === readyScope) return;
    if (retireCache && sessionData) {
      retireCache(identityQueryKey, sessionData);
      return;
    }
    const filter = { predicate: (q: { queryKey: readonly unknown[] }) => q.queryKey[0] !== "/api/impersonate/current" };
    void client.cancelQueries(filter);
    client.removeQueries(filter);
    setReadyScope(scope);
  }, [scope, readyScope, client, retireCache, sessionData, identityQueryKey]);
  const isAccountManagement = location === "/account" || location.startsWith("/account/") || location === "/admin-invitation";
  const accountUnavailable = (identityError as { code?: string } | null)?.code === "ACCOUNT_UNAVAILABLE";
  if (clerkSignedIn && identityError && location !== "/" && (accountUnavailable || !isAccountManagement)) return <IdentityAccessStatus />;
  if (scope !== readyScope) return <SectionLoading />;
  return <Fragment key={scope}><PlatformPolicyContext.Provider value={{
    verified: !!sessionData?.user && !identityError, permissions: access?.effectivePermissions || [],
  }}>
    {(location === "/account" || location.startsWith("/account/")) && sessionData?.user && <PlatformAuthorityReview self />}
    {children}
  </PlatformPolicyContext.Provider></Fragment>;
}
