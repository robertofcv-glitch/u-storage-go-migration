/** Synthetic authority for the component-only harness; never used by the app. */
export function useAuth() {
  return { user: { id: "commercial-stage-fixture", effectivePermissions: ["module:quotes", "action:quotes:manage"] },
    sessionData: { isImpersonated: false } };
}
export function useCurrentIdentity() {
  return { data: { isImpersonated: false, user: useAuth().user }, isLoading: false, isError: false };
}
