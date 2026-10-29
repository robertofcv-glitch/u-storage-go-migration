import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentIdentity } from "@/hooks/useAuth";
import type { MoverFinanceFilters, MoverFinanceView } from "@shared/moverFinance";
import type { CommitmentsResponse, DetailResponse, DirectoryResponse, ProfileResponse, Readiness } from "./types";

export function useMoverScope() {
  const identity = useCurrentIdentity();
  const access = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  return JSON.stringify([identity.sessionId, identity.data?.user?.id, identity.data?.isImpersonated,
    access?.activePlatformRole, [...(access?.effectivePermissions || [])].sort()]);
}

function useScopedResource<T>(url: string, scope: string, enabled = true) {
  const client = useQueryClient();
  const queryKey = [url, scope] as const;
  const query = useQuery<T>({
    queryKey, enabled, retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(url, { signal, credentials: "include" });
      if (!response.ok) throw new Error(String(response.status));
      return response.json() as Promise<T>;
    },
  });
  useEffect(() => () => {
    void client.cancelQueries({ queryKey });
    client.removeQueries({ queryKey });
  }, [client, scope, url]);
  return query;
}

export const useMoverDirectory = (scope: string) =>
  useScopedResource<DirectoryResponse>("/api/admin/operations/partners", scope);
export const useMoverDetail = (id: string, scope: string) =>
  useScopedResource<DetailResponse>(`/api/admin/operations/partners/${encodeURIComponent(id)}`, scope, !!id);
export const useMoverProfile = (id: string, scope: string, enabled: boolean) =>
  useScopedResource<ProfileResponse>(`/api/admin/operations/partners/${encodeURIComponent(id)}/profile`, scope, !!id && enabled);
export const useMoverReadiness = (id: string, scope: string, enabled = true) =>
  useScopedResource<Readiness>(`/api/admin/operations/partners/${encodeURIComponent(id)}/readiness`, scope, !!id && enabled);
export const useMoverCommitments = (id: string, scope: string, enabled: boolean) =>
  useScopedResource<CommitmentsResponse>(`/api/admin/operations/partners/${encodeURIComponent(id)}/commitments`, scope, !!id && enabled);

export function useMoverFinance(id: string, scope: string, filters: MoverFinanceFilters, enabled: boolean) {
  const client = useQueryClient();
  const params = new URLSearchParams();
  for (const key of ["from", "to", "currency", "stage", "exception"] as const) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
  const query = params.toString();
  const url = `/api/admin/operations/partners/${encodeURIComponent(id)}/finance${query ? `?${query}` : ""}`;
  const queryKey = [url, scope] as const;
  const result = useQuery<MoverFinanceView>({
    queryKey,
    enabled: !!id && enabled,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(url, { signal, credentials: "include" });
      if (!response.ok) throw new Error(String(response.status));
      return response.json() as Promise<MoverFinanceView>;
    },
  });
  useEffect(() => () => {
    void client.cancelQueries({ queryKey });
    client.removeQueries({ queryKey });
  }, [client, scope, url]);
  return result;
}

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", ...init });
  if (!response.ok) throw new Error(`${response.status}`);
  return response.json() as Promise<T>;
}
