import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth as useClerkAuth, useClerk } from "@clerk/react";

export interface UserWithRoles {
  id: string;
  email: string;
  fullName?: string;
  userType?: string;
  roles: { role: string; isActive?: boolean }[];
  platformRoles?: string[];
  effectivePermissions?: string[];
  activePlatformRole?: string | null;
  availablePlatformRoles?: string[];
}

export interface CurrentIdentity {
  user: UserWithRoles | null;
  isImpersonated: boolean;
  operatorAccess?: {
    platformRoles?: string[];
    effectivePermissions?: string[];
    activePlatformRole?: string | null;
    availablePlatformRoles?: string[];
  } | null;
}

export const currentIdentityQueryKey = (sessionId: string | null) =>
  ["/api/impersonate/current", sessionId ?? "signed-out"] as const;

let lastObservedSessionId: string | null | undefined;

async function fetchCurrentIdentity(): Promise<CurrentIdentity> {
  let response: Response;
  try {
    response = await fetch("/api/impersonate/current", { credentials: "include" });
  } catch {
    const error = new Error("The account connection is temporarily unavailable.") as Error & { status: number; code: string };
    error.status = 503;
    error.code = "IDENTITY_BRIDGE_UNAVAILABLE";
    throw error;
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as {
      message?: string;
      error?: string | { code?: string; message?: string };
      code?: string;
      errorCode?: string;
    };
    const payloadMessage = payload.message || (typeof payload.error === "string" ? payload.error : payload.error?.message);
    const error = new Error(payloadMessage || `Account connection failed (${response.status}).`) as Error & {
      status: number;
      code: string;
      requestId?: string;
    };
    error.status = response.status;
    const requestId = response.headers.get("X-Request-ID");
    if (requestId && /^[0-9a-f-]{36}$/.test(requestId)) error.requestId = requestId;
    error.code = payload.code || payload.errorCode || (typeof payload.error === "string" ? payload.error : payload.error?.code) || (response.status === 403 ? "EMAIL_VERIFICATION_REQUIRED" : "IDENTITY_BRIDGE_UNAVAILABLE");
    throw error;
  }

  const identity = await response.json() as CurrentIdentity;
  if (!identity?.user) {
    const error = new Error("The signed-in account is not available to the app yet.") as Error & { status: number; code: string };
    error.status = 503;
    error.code = "IDENTITY_BRIDGE_UNAVAILABLE";
    throw error;
  }
  return identity;
}

export function useCurrentIdentity() {
  const queryClient = useQueryClient();
  const { isLoaded, isSignedIn, sessionId } = useClerkAuth();
  const activeSessionId = isSignedIn ? (sessionId ?? null) : null;
  const queryKey = currentIdentityQueryKey(activeSessionId);
  const identityQuery = useQuery({
    queryKey,
    queryFn: fetchCurrentIdentity,
    retry: false,
    // Error/status screens also observe this query. Retrying on their mount
    // clears the error, unmounts the screen, and creates an endless retry loop.
    // Recovery is explicit via refetch, or a new Clerk-session query key.
    retryOnMount: false,
    staleTime: 30000,
    enabled: isLoaded && !!isSignedIn,
  });

  useEffect(() => {
    if (!isLoaded) return;
    const nextSessionId = sessionId ?? null;
    if (lastObservedSessionId === undefined) {
      lastObservedSessionId = nextSessionId;
      return;
    }
    if (lastObservedSessionId === nextSessionId) return;
    lastObservedSessionId = nextSessionId;
    queryClient.clear();
    if (isSignedIn) void identityQuery.refetch();
  }, [isLoaded, isSignedIn, sessionId, queryClient, identityQuery.refetch]);

  return {
    ...identityQuery,
    data: isSignedIn ? identityQuery.data : undefined,
    isLoaded,
    isSignedIn: !!isSignedIn,
    sessionId: activeSessionId,
    queryKey,
  };
}

export function useAuth() {
  const queryClient = useQueryClient();
  const { signOut } = useClerk();
  const identity = useCurrentIdentity();
  const user = identity.data?.user || null;

  const logout = async () => {
    queryClient.clear();
    await signOut({ redirectUrl: "/" });
    queryClient.clear();
  };

  return {
    user,
    sessionData: identity.data,
    isLoading: !identity.isLoaded || (identity.isSignedIn && identity.isLoading),
    isAuthenticated: !!user,
    clerkSignedIn: identity.isSignedIn,
    isImpersonated: identity.data?.isImpersonated || false,
    error: identity.error,
    identityError: identity.error,
    retryIdentity: identity.refetch,
    identityQueryKey: identity.queryKey,
    logout,
    refetch: identity.refetch,
  };
}
