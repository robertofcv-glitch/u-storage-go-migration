/** Collapse only explicitly identical schema causes, never all HTTP 503s. */
export function sameResourceFailure(first: unknown, second: unknown) {
  const a = first as { status?: number; code?: string; problemKey?: string } | null;
  const b = second as typeof a;
  return !!a && !!b && a.status === 503 && b.status === 503
    && a.code === "DISPATCH_SCHEMA_UNAVAILABLE" && b.code === a.code
    && typeof a.problemKey === "string" && /^[a-f0-9]{24}$/.test(a.problemKey)
    && a.problemKey === b.problemKey;
}
