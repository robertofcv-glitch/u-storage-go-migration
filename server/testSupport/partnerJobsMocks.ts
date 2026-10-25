import React from "react";

export function usePartnerCompany() {
  return { active: { company: { id: "fixture-company" } }, can: (permission: string) => permission === "dispatch:manage" && !new URLSearchParams(window.location.search).has("readonly") };
}
export function useCurrentIdentity() {
  return { data: { user: { effectivePermissions: ["capability:services:operations_prepare", "capability:services:operations_execute"] }, isImpersonated: false } };
}
export function useAuth() {
  return { isSignedIn: true, clerkSignedIn: true, userId: "fixture-user", identityError: false, sessionData: { user: { id: "fixture-user", effectivePermissions: [] } } };
}
export function PartnerCompanyProvider({ children }: { children: React.ReactNode }) {
  return React.createElement(React.Fragment, null, children);
}
export const currentIdentityQueryKey = (sessionId: string | null) => ["/api/impersonate/current", sessionId || "fixture"];
