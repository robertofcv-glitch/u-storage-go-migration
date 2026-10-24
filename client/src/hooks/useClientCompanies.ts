import { useQuery } from "@tanstack/react-query";
import { useCurrentIdentity } from "@/hooks/useAuth";

export function useClientCompanies(enabled = true) {
  const identity = useCurrentIdentity();
  return useQuery<{ companies: any[]; activeCompanyId: string | null }>({
    queryKey: ["/api/client/companies", identity.sessionId, identity.data?.user?.id],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/client/companies", { credentials: "include", signal });
      if (!response.ok) throw new Error("Could not verify company access.");
      return response.json();
    },
    enabled: enabled && !!identity.data?.user && !identity.error,
    retry: false,
    staleTime: 30000,
    refetchInterval: 15000,
    refetchOnWindowFocus: true,
  });
}
