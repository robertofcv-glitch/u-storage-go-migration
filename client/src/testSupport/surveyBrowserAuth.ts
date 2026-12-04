export function useCurrentIdentity() {
  let permissions = ["*"];
  try {
    const stored = window.localStorage.getItem("survey-test-permissions");
    if (stored) permissions = JSON.parse(stored);
  } catch { /* fixture remains fail-closed */ }
  const user = { id: "survey-fixture-staff", fullName: "Survey Fixture", email: "fixture@example.test",
    activePlatformRole: "custom", effectivePermissions: permissions };
  return {
    data: { user, isImpersonated: false }, sessionId: "isolated-survey-browser",
    isSuccess: true, isPending: false, isLoading: false, isError: false, isFetching: false,
    refetch: async () => ({ data: { user, isImpersonated: false } }),
  } as any;
}
