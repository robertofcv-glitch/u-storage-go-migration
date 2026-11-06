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
    // Connections are deliberately short and reconnect every few seconds. The
    // first policy notice on each connection is compared with the last revision
    // seen, so a reconnect refreshes identity only when policy actually changed.
    // Focus, online and the bounded identity poll recover any other gaps.
    window.addEventListener("online", refresh);
    return () => {
      source.close();
      window.removeEventListener("online", refresh);
    };
  }, [sessionId, client]);
}
