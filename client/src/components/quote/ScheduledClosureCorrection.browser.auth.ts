// Synthetic component-only identity. Never imported by application code.
export function useAuth() {
  const params = new URLSearchParams(location.search);
  const role = params.get("role") || "super_admin";
  return { user: { id: "correction-fixture", activePlatformRole: role,
    effectivePermissions: role === "super_admin" ? ["*"] : ["module:quotes", "action:quotes:manage"] },
    sessionData: { isImpersonated: params.has("impersonating") } };
}
export function useCurrentIdentity() {
  return { data: useAuth().sessionData, isLoading: false };
}
