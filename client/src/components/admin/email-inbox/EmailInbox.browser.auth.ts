export function useCurrentIdentity() {
  return {
    data: { user: { effectivePermissions: ["module:users", "module:quotes"] } },
    isLoading: false,
  };
}
