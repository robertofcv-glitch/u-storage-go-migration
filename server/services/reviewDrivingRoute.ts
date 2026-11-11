import { createHash } from "node:crypto";
import { calculateDrivingRoute, type DrivingRouteResult } from "./distanceService";

// In-flight coalescing only: route contents are discarded when the request ends.
// A short, bounded hash-only cooldown prevents rapid reopen/retry provider floods.
export function createReviewRouteLookup(lookup = calculateDrivingRoute, now = Date.now) {
  const pending = new Map<string, Promise<DrivingRouteResult>>();
  const cooldown = new Map<string, number>();
  return async (quoteId: string, identity: string, from: string, to: string): Promise<DrivingRouteResult> => {
    const key = createHash("sha256").update(JSON.stringify([quoteId, identity])).digest("hex");
    const existing = pending.get(key);
    if (existing) return existing;
    const time = now();
    for (const [id, until] of cooldown) if (until <= time) cooldown.delete(id);
    if (pending.size >= 20 || cooldown.size >= 1000 || (cooldown.get(key) || 0) > time)
      return { success: false, distanceKm: null, durationMinutes: null, code: "RATE_LIMITED", error: "Retry later." };
    cooldown.set(key, time + 5000);
    const promise = lookup(from, to);
    pending.set(key, promise);
    try { return await promise; }
    finally { pending.delete(key); }
  };
}
export const lookupReviewDrivingRoute = createReviewRouteLookup();
