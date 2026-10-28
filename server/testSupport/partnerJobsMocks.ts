import React from "react";

export function usePartnerCompany() {
  const readonly = new URLSearchParams(window.location.search).has("readonly");
  return { active: { company: { id: "fixture-company" }, membership: { id: "fixture-membership", role: readonly ? "viewer" : "admin", status: "active" } }, can: (permission: string) => permission === "company:read" || permission === "dispatch:manage" && !readonly };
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
