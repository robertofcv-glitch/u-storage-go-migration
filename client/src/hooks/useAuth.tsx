import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth as useClerkAuth, useClerk } from "@clerk/react";
import { sessionLogout } from "@/lib/sessionRecovery";
import { identityRetryDelays, transientIdentityFailure } from "@/lib/identityReadRecovery";

export interface UserWithRoles {
  partnerProfileSuspended?: boolean;
  id: string;
  email: string;
  fullName?: string;
  userType?: string;
  roles: { role: string; isActive?: boolean }[];
  platformRoles?: string[];
  effectivePermissions?: string[];
  activePlatformRole?: string | null;
  availablePlatformRoles?: { slug: string; name: string }[];
}

export interface CurrentIdentity {
  user: UserWithRoles | null;
  isImpersonated: boolean;
  operatorAccess?: {
    platformRoles?: string[];
    effectivePermissions?: string[];
    activePlatformRole?: string | null;
    availablePlatformRoles?: { slug: string; name: string }[];
  } | null;
}

export const currentIdentityQueryKey = (sessionId: string | null) =>
  ["/api/impersonate/current", sessionId ?? "signed-out"] as const;

async function fetchCurrentIdentity({ signal }: { signal: AbortSignal }): Promise<CurrentIdentity> {
  const readFailure = (error?: unknown): never => {
    if (signal.aborted) throw new DOMException("Identity read cancelled", "AbortError");
    const malformed = error instanceof SyntaxError;
    throw Object.assign(new Error(malformed ? "Invalid account response." : "The account connection is temporarily unavailable."), {
      status: 503, code: malformed ? "IDENTITY_BRIDGE_UNAVAILABLE" : "IDENTITY_NETWORK_UNAVAILABLE",
    });
  };
  let response: Response;
  try {
    response = await fetch(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/impersonate/current`, {
      credentials: "include", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
  } catch (error) { return readFailure(error); }

  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as {
      message?: string;
      error?: string | { code?: string; message?: string };
      code?: string;
      errorCode?: string;
      retryable?: boolean;
    };
    // Provider/HTTP bodies are untrusted and can contain credentials or PII.
    const error = new Error("Account verification unavailable.") as Error & {
      status: number;
      code: string;
      requestId?: string;
      retryable?: boolean;
    };
    error.status = response.status;
    if (typeof payload.retryable === "boolean") error.retryable = payload.retryable;
    const requestId = response.headers.get("X-Request-ID");
    if (requestId && /^[0-9a-f-]{36}$/.test(requestId)) error.requestId = requestId;
    const code = payload.code || payload.errorCode || (typeof payload.error === "string" ? payload.error : payload.error?.code);
    error.code = typeof code === "string" && [
      // SOURCE_READ_ONLY is the retired name of ACCOUNT_MODE_DISABLED (older servers).
      "ACCOUNT_MODE_DISABLED", "SOURCE_READ_ONLY", "ACCOUNT_SCHEMA_NOT_READY", "ACCOUNT_UNAVAILABLE", "ACCOUNT_RESTRICTED",
      "ACCOUNT_LINK_REVIEW_REQUIRED", "EMAIL_VERIFICATION_REQUIRED", "STAFF_SIGNUP_REQUIRED",
      "IDENTITY_UNAVAILABLE_provider-session", "IDENTITY_UNAVAILABLE_provider-user",
      "IDENTITY_UNAVAILABLE_local-identity", "IDENTITY_UNAVAILABLE_preferences", "IDENTITY_UNAVAILABLE_account-response",
    ].includes(code) ? code : "IDENTITY_REQUEST_FAILED";
    throw error;
  }

  const identity = await response.json().catch(readFailure) as CurrentIdentity;
  if (!identity?.user) {
    const error = new Error("The signed-in account is not available to the app yet.") as Error & { status: number; code: string };
    error.status = 503;
    error.code = "IDENTITY_BRIDGE_UNAVAILABLE";
    throw error;
  }
  return identity;
}

export function useCurrentIdentity() {
  const { isLoaded, isSignedIn, sessionId } = useClerkAuth();
  const activeSessionId = isSignedIn ? (sessionId ?? null) : null;
  const queryKey = currentIdentityQueryKey(activeSessionId);
  const identityQuery = useQuery({
    queryKey,
    queryFn: fetchCurrentIdentity,
    retry: (count, error) => count < identityRetryDelays.length && transientIdentityFailure(error),
    retryDelay: count => identityRetryDelays[Math.min(count, identityRetryDelays.length - 1)],
    networkMode: "always",
    // Error/status screens also observe this query. Retrying on their mount
    // clears the error, unmounts the screen, and creates an endless retry loop.
    // Recovery is explicit via refetch, or a new Clerk-session query key.
    retryOnMount: false,
    refetchOnMount: false,
    staleTime: 30000,
    refetchOnWindowFocus: query => query.state.error || query.state.fetchFailureCount ? false : "always",
    refetchOnReconnect: query => !query.state.error && !query.state.fetchFailureCount,
    refetchInterval: query => query.state.error || query.state.fetchFailureCount ? false : 15000,
    enabled: isLoaded && !!activeSessionId,
  });
  const failed = identityQuery.failureCount > 0 || !!identityQuery.error;
  const failure = identityQuery.error || identityQuery.failureReason;
  const reconnecting = failed && identityQuery.isFetching && transientIdentityFailure(failure);
  const recoveryState = reconnecting ? "reconnecting" : failed ? "exhausted" : "ready";
  const retryIdentity = () => identityQuery.refetch({ cancelRefetch: false });

  return {
    ...identityQuery,
    // Cached identity is not authorization while the current read is failing.
    data: isSignedIn && !failed ? identityQuery.data : undefined,
    error: failed ? failure : null,
    isLoading: identityQuery.isLoading && !failed,
    recoveryState,
    refetch: retryIdentity,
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
    const recovery = sessionLogout();
    if (recovery) return recovery;
    // Isolated consumers without the app-wide boundary still use Clerk.
    queryClient.clear();
    await signOut({ redirectUrl: `${import.meta.env.BASE_URL.replace(/\/$/, "")}/` });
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
    identityRecoveryState: identity.recoveryState,
    retryIdentity: identity.refetch,
    identityQueryKey: identity.queryKey,
    sessionId: identity.sessionId,
    logout,
    refetch: identity.refetch,
  };
}
