import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import type { ContestView } from "@shared/contest";

export function contestScopeKey(identityScope: string) {
  return ["/api/admin/contests", identityScope] as const;
}

export async function contestRequest<T>(path = "", init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`/api/admin/contests${path}`, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const error = Object.assign(new Error("Contest request failed"), {
      status: response.status,
      reason: payload?.reason === "schema_or_access_required" ? payload.reason : undefined,
      messageFromServer: typeof payload?.message === "string" ? payload.message : undefined,
      supportReference: typeof payload?.supportReference === "string" ? payload.supportReference : undefined,
      existingBranch: payload?.existingBranch && typeof payload.existingBranch.key === "string" &&
        typeof payload.existingBranch.name === "string" ? payload.existingBranch : undefined,
    });
    throw error;
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function useContest() {
  const auth = useAuth();
  const identity = auth.sessionData;
  const access = identity?.isImpersonated ? identity.operatorAccess : identity?.user;
  const userId = identity?.user?.id ?? null;
  const permissions = access?.effectivePermissions ?? [];
  const activeRole = access?.activePlatformRole ?? null;
  const identityScope = JSON.stringify({
    userId,
    sessionId: auth.sessionId,
    impersonated: identity?.isImpersonated ?? false,
    role: activeRole,
    permissions: [...permissions].sort(),
  });
  const query = useQuery<ContestView>({
    queryKey: [...contestScopeKey(identityScope), "live"],
    enabled: !!userId && !auth.isLoading,
    queryFn: ({ signal }) => contestRequest<ContestView>("", { signal }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const view = !auth.isLoading && !auth.identityError && query.isSuccess && !query.isError ? query.data : undefined;
  return {
    ...query,
    view,
    identityScope,
    currentUserId: userId,
    isLoading: auth.isLoading || (!!userId && query.isLoading),
    isError: !auth.isLoading && (!!auth.identityError || query.isError),
    error: auth.identityError || query.error,
  };
}
