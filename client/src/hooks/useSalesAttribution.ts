import { useQuery } from "@tanstack/react-query";

type Attribution = { mine: string[]; unknown: string[]; scope: "all_available_history" };

export function useSalesAttribution(enabled = true) {
  return useQuery<Attribution>({
    queryKey: ["/api/admin/quotes/sales-attribution"],
    enabled,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/quotes/sales-attribution", { credentials: "include", signal });
      if (!response.ok) throw Object.assign(new Error("Sales attribution unavailable"), { status: response.status });
      const body = await response.json();
      const payload = body?.data || body;
      if (!payload || !Array.isArray(payload.mine) || !Array.isArray(payload.unknown) ||
        !payload.mine.every((id: unknown) => typeof id === "string") ||
        !payload.unknown.every((id: unknown) => typeof id === "string") ||
        payload.scope !== "all_available_history") throw new Error("Sales attribution response is unavailable or malformed");
      return payload;
    },
  });
}
