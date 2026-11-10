export function useCurrentIdentity() {
  return {
    data: {
      isImpersonated: false,
      user: { id: "activity-staff-fixture", effectivePermissions: [] },
    },
    isLoading: false,
    isError: false,
  };
}
