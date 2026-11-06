import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { currentIdentityQueryKey } from "./useAuth";

/** Mounted once at the identity boundary. Stream messages are invalidations,
 * never permission grants. Ordinary identity reads remain authoritative. */
export function usePlatformPolicyStream(sessionId: string | null) {
  const client = useQueryClient();
  useEffect(() => {
    if (!sessionId) return;
    const queryKey = currentIdentityQueryKey(sessionId);
    let previous: string | undefined;
    const refresh = () => { void client.invalidateQueries({ queryKey, exact: true }); };
    const source = new EventSource(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/platform-policy/stream`);
    source.addEventListener("policy", (event: MessageEvent) => {
      try {
        const { revision } = JSON.parse(event.data);
        if (typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision)) return;
        if (revision !== previous) { previous = revision; refresh(); }
      } catch { refresh(); }
    });
    source.addEventListener("unavailable", refresh);
    source.onopen = refresh;
    // Browser reconnect, focus and the bounded identity poll recover gaps.
    window.addEventListener("online", refresh);
    return () => {
      source.close();
      window.removeEventListener("online", refresh);
    };
  }, [sessionId, client]);
}
