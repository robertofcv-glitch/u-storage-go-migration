export function useCurrentIdentity() {
  const identity = new URLSearchParams(window.location.search).get("identity") || "super";
  const isImpersonated = identity === "impersonated";
  const superAccess = {
    id: "synthetic-super",
    activePlatformRole: "super_admin",
    platformRoles: ["super_admin"],
    effectivePermissions: ["*"],
  };
  const operationsAccess = {
    id: "synthetic-operations",
    activePlatformRole: "operations",
    platformRoles: ["operations"],
    effectivePermissions: ["module:companies", "action:companies:manage", "capability:movers:lifecycle_manage"],
  };
  const user = identity === "operations" ? operationsAccess : superAccess;
  return {
    data: {
      user,
      isImpersonated,
      operatorAccess: isImpersonated ? superAccess : null,
    },
    isSuccess: true,
    isLoaded: true,
    isSignedIn: true,
    sessionId: `synthetic-${identity}`,
  };
}
export function useAuth() {
  return { sessionData: useCurrentIdentity().data, identityError: null };
}
