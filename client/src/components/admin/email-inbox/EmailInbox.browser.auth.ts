export function useCurrentIdentity() {
  return {
    data: { user: { effectivePermissions: ["module:users", "module:quotes"] } },
    isLoading: false,
  };
}
export function useAuth() {
  return { identityError: null, sessionData: { user: { effectivePermissions: [
    "module:users", "module:quotes", "module:communications_inbox", "action:communications_inbox:manage",
  ] } } };
}
