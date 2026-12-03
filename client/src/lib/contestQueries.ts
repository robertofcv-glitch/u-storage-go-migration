import type { QueryClient } from "@tanstack/react-query";

/** Invalidate live data in each existing identity scope, never frozen photos,
 * email evidence, query keys or local configuration drafts. */
export function invalidateLiveContestNames(queryClient: QueryClient) {
  return queryClient.invalidateQueries({
    predicate: ({ queryKey }) => queryKey[0] === "/api/admin/contests" && queryKey[2] === "live",
  });
}
