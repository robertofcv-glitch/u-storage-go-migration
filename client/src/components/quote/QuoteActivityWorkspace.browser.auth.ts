export function useCurrentIdentity() {
  return {
    data: {
      isImpersonated: false,
      user: { id: "activity-staff-fixture", effectivePermissions: new URLSearchParams(location.search).has("inbox")
        ? ["module:communications_inbox", "action:communications_inbox:manage"] : [] },
    },
    isLoading: false,
    isError: false,
  };
}
export function useAuth() {
  return { identityError: null, sessionData: useCurrentIdentity().data };
}
