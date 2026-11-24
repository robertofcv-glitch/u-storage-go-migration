/** Read-only projection of retained calculation evidence, never a second audit log. */
export interface RecalculationLog {
  id: string;
  source: "quote";
  action: string;
  createdAt: string;
  quoteId: string;
  quoteNumber: string | null;
  actorId: string | null;
  actorName: string | null;
  failed: boolean;
  estimate: { low: number; high: number; currency: string } | null;
  previous: { low: number; high: number; currency: string } | null;
  itemCount: number | null;
  weightKg: number | null;
  volumeM3: number | null;
  truck: string | null;
  truckCount: number | null;
  origin: string | null;
  destination: string | null;
}

const record = (value: any): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};
const text = (value: any): string | null => typeof value === "string" && value.trim() ? value.trim().slice(0, 600) : null;
const number = (value: any): number | null =>
  value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0
    ? Number(value) : null;
function range(value: any): RecalculationLog["estimate"] {
  const r = record(value), low = number(r.low), high = number(r.high);
  return low !== null && high !== null && high >= low && /^[A-Z]{3}$/.test(r.currency || "")
    ? { low, high, currency: r.currency } : null;
}

export function projectRecalculation(row: {
  id: string; action: string; createdAt: string; quoteId: string; quoteNumber: string | null;
  actorId: string | null; actorName: string | null; details: any;
}): RecalculationLog {
  const m = record(row.details), metrics = record(m.metrics), summary = record(m.summary);
  const inputs = record(m.estimateInputs);
  const failed = row.action === "quote.estimate_recalculation_failed";
  return {
    id: row.id, source: "quote", action: row.action, createdAt: row.createdAt,
    quoteId: row.quoteId, quoteNumber: row.quoteNumber,
    actorId: row.actorId, actorName: text(row.actorName), failed,
    estimate: failed ? null : range(m.result) || range(m.estimate),
    previous: range(m.previous),
    itemCount: number(metrics.totalItemCount ?? summary.itemCount),
    weightKg: number(metrics.totalWeightKg ?? m.totalWeightKg ?? summary.weightKg),
    volumeM3: number(metrics.totalVolumeM3 ?? m.totalVolumeM3 ?? summary.volumeM3),
    truck: text(metrics.recommendedTruck ?? m.recommendedTruck),
    truckCount: number(metrics.truckCount ?? m.truckCount ?? summary.truckCount),
    origin: text(record(inputs.origin).address),
    destination: text(record(inputs.destination).address),
  };
}
