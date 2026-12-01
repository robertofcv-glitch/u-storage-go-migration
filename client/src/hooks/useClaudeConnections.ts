import { useMutation, useQuery, useQueryClient, useInfiniteQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

export const claudeConnectionsKey = ["/api/claude-connections"] as const;
const safeError = "No se pudo completar la solicitud. Revisa tu conexión e inténtalo de nuevo.";

export interface ClaudeConnection {
  id: string;
  application: string;
  role: string;
  categories: string[];
  createdAt: string;
  lastAccessAt: string | null;
  revokedAt: string | null;
  expiresAt?: string;
}

export interface ClaudeConnectionsResponse {
  ready: boolean;
  error?: string;
  environment: "production" | "preview";
  mcpUrl: string | null;
  selectedRole: string | null;
  categories: string[];
  connections: ClaudeConnection[];
  nextCursor?: string | null;
}

export interface ClaudeConsent {
  request: string;
  csrf: string;
  application: string;
  redirectUri: string;
  selectedRole: string | null;
  categories: string[];
  roles: Array<{ slug: string; name: string; categories?: string[] }>;
}

async function requestJson<T>(method: string, url: string, body?: unknown): Promise<T> {
  try {
    return await (await apiRequest(method, url, body)).json() as T;
  } catch {
    throw new Error(safeError);
  }
}

export function useClaudeConnections() {
  const query = useInfiniteQuery({
    queryKey: claudeConnectionsKey,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => requestJson<ClaudeConnectionsResponse>("GET",
      `${claudeConnectionsKey[0]}${pageParam ? `?after=${encodeURIComponent(pageParam)}` : ""}`),
    getNextPageParam: last => last.nextCursor || undefined,
  });
  const first = query.data?.pages[0];
  return { ...query, data: first ? { ...first, connections: query.data!.pages.flatMap(page => page.connections) } : undefined };
}

export function useClaudeConsent(request: string | null) {
  return useQuery<ClaudeConsent>({
    queryKey: [...claudeConnectionsKey, "consent", request],
    queryFn: () => requestJson("GET", `${claudeConnectionsKey[0]}/consent?request=${encodeURIComponent(request!)}`),
    enabled: !!request,
  });
}

export function useRevokeClaudeConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { id: string | "all" }) =>
      requestJson("POST", `${claudeConnectionsKey[0]}/revoke`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: claudeConnectionsKey }),
  });
}

export function useSubmitClaudeConsent() {
  return useMutation({
    mutationFn: (data: {
      request: string;
      csrf: string;
      role: string;
      categories: string[];
      approve: boolean;
    }) => requestJson<{ redirect: string }>("POST", `${claudeConnectionsKey[0]}/consent`, data),
    onSuccess: result => window.location.assign(result.redirect),
  });
}

