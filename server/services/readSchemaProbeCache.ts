/**
 * Deduplicate read-only schema probes and briefly retain unavailable outcomes.
 * Positive results stay fresh: losing schema must not be hidden by this cache.
 * Never use this wrapper to authorize writes or cache account/quote data.
 */
export function cacheUnavailableReadSchemaProbe(
  probe: () => Promise<boolean>,
  ttlMs = 5_000,
  now: () => number = Date.now,
): (() => Promise<boolean>) & { invalidate: () => void } {
  let unavailable: { expiresAt: number; failed: boolean; error?: unknown } | undefined;
  let inFlight: Promise<boolean> | undefined;
  let generation = 0;
  const read = () => {
    if (unavailable && now() < unavailable.expiresAt) {
      return unavailable.failed ? Promise.reject(unavailable.error) : Promise.resolve(false);
    }
    if (inFlight) return inFlight;
    const startedGeneration = generation;
    inFlight = Promise.resolve().then(probe).then(
      ready => {
        if (generation === startedGeneration) {
          unavailable = ready ? undefined : { expiresAt: now() + ttlMs, failed: false };
        }
        return ready;
      },
      error => {
        if (generation === startedGeneration) {
          unavailable = { expiresAt: now() + ttlMs, failed: true, error };
        }
        throw error;
      },
    ).finally(() => {
      if (generation === startedGeneration) inFlight = undefined;
    });
    return inFlight;
  };
  return Object.assign(read, { invalidate() {
    generation++;
    unavailable = undefined;
    inFlight = undefined;
  } });
}
