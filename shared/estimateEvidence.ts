import { canonical } from "./finalOffer";
import { validSubmissionInventory } from "./quoteSubmission";
import { savedSizeConstraint, type SizeConstraintEvidence } from "./truckSizeConstraint";
import { INVENTORY_LOAD_METHODOLOGY } from "./inventoryLoad";

export type EstimateRange = { low: string | number; high: string | number; currency: string };
export type EstimateMetrics = {
  recommendedTruck?: string; truckCount?: number;
  truckBreakdown?: Array<{ name: string; count: number }>;
  includedMovers?: number; estimatedHours?: number; totalItemCount?: number;
  totalWeightKg?: number; totalVolumeM3?: number;
  /** Absent on legacy results; never infer a historical load methodology. */
  loadMethodology?: typeof INVENTORY_LOAD_METHODOLOGY;
  /** Saved size-rule explanation and oversized-review flag, when the calculation recorded one. */
  sizeConstraint?: SizeConstraintEvidence;
};
/** Only persisted metrics from this result; never fill gaps from today's inventory. */
export function savedEstimateMetrics(value: any): EstimateMetrics | undefined {
  if (!value || typeof value !== "object") return undefined;
  const metrics: EstimateMetrics = {};
  if (value.loadMethodology === INVENTORY_LOAD_METHODOLOGY) metrics.loadMethodology = value.loadMethodology;
  if (typeof value.recommendedTruck === "string" && value.recommendedTruck.trim())
    metrics.recommendedTruck = value.recommendedTruck;
  for (const key of ["truckCount", "includedMovers", "estimatedHours", "totalItemCount", "totalWeightKg", "totalVolumeM3"] as const)
    if (typeof value[key] === "number" && Number.isFinite(value[key]) && value[key] > 0) metrics[key] = value[key];
  if (Array.isArray(value.truckBreakdown)) {
    const rows = value.truckBreakdown.filter((row: any) =>
      typeof row?.name === "string" && row.name.trim() && Number.isInteger(row.count) && row.count > 0);
    if (rows.length === value.truckBreakdown.length && rows.length) metrics.truckBreakdown = rows;
  }
  const size = savedSizeConstraint(value.sizeConstraint);
  if (size) metrics.sizeConstraint = size;
  return Object.keys(metrics).length ? metrics : undefined;
}
/** Manual approval is distinct from calculation success and is exact-result bound. */
export function estimateApprovalBinding(applicability: EstimateApplicability, inputs: EstimateInputs | null) {
  return applicability.range && applicability.evidenceId && inputs
    ? canonical({ evidenceId: applicability.evidenceId, inputs, range: applicability.range }) : null;
}
export function estimateIsConfirmed(check: any, applicability: EstimateApplicability, inputs: EstimateInputs | null) {
  const binding = estimateApprovalBinding(applicability, inputs);
  return !!binding && check?.manualEstimateApproval === true && !!check.actorId && !!check.at &&
    check.estimateBinding === binding;
}
export type EstimateInputs = {
  version: 1;
  origin: { address: string; placeId: string; branchId: string };
  destination: { address: string; placeId: string; branchId: string };
  inventory: Array<Record<string, string | number>>;
};
const text = (v: unknown) => String(v ?? "").normalize("NFC").trim().replace(/\s+/g, " ");
/** Only actual calculation inputs; record identity/order and commercial decisions are not inputs. */
export function estimateInputs(q: any, items: any[]): EstimateInputs | null {
  if (!text(q.fromAddress) || !text(q.toAddress) || !validSubmissionInventory(items)) return null;
  const identities = q.finalReview?.endpointIdentities || q;
  const inventory = new Map<string, Record<string, string | number>>();
  for (const item of items) {
    const name = text(item.itemName ?? item.name);
    const quantity = Number(item.quantity);
    if (!name || !Number.isSafeInteger(quantity) || quantity <= 0) return null;
    const row: Record<string, string | number> = { itemName: name, category: text(item.category),
      room: text(item.room), notes: text(item.notes) };
    // Preserve explicit estimate-driving attributes if future inventory sources supply them.
    for (const key of ["weightKg", "volumeM3", "width", "height", "length", "requiresDisassembly",
      "measuredLengthM", "measuredWidthM", "measuredHeightM"])
      if (item[key] != null) row[key] = text(item[key]);
    const key = canonical(row);
    const existing = inventory.get(key);
    if (existing) existing.quantity = Number(existing.quantity) + quantity;
    else inventory.set(key, { ...row, quantity });
  }
  return { version: 1,
    origin: { address: text(q.fromAddress), placeId: text(identities.fromPlaceId), branchId: text(identities.fromBranchId) },
    destination: { address: text(q.toAddress), placeId: text(identities.toPlaceId), branchId: text(identities.toBranchId) },
    inventory: [...inventory.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row) };
}
export function verifiedEstimateInputs(value: any): EstimateInputs | null {
  if (value?.version !== 1 || !value.origin || !value.destination || !Array.isArray(value.inventory)) return null;
  if ([value.origin, value.destination].some(endpoint =>
    ["address", "placeId", "branchId"].some(key => typeof endpoint[key] !== "string")) ||
    value.inventory.some((row: any) => !row ||
      ["itemName", "category", "room", "notes"].some(key => typeof row[key] !== "string"))) return null;
  return estimateInputs({ fromAddress: value.origin.address, toAddress: value.destination.address,
    fromPlaceId: value.origin.placeId, toPlaceId: value.destination.placeId,
    fromBranchId: value.origin.branchId, toBranchId: value.destination.branchId }, value.inventory);
}
export function validEstimateRange(value: any): value is EstimateRange {
  return value?.low != null && value?.high != null && Number.isFinite(Number(value.low)) &&
    String(value.low).trim() !== "" && String(value.high).trim() !== "" &&
    Number.isFinite(Number(value.high)) && Number(value.low) >= 0 &&
    Number(value.high) >= Number(value.low) && /^[A-Z]{3}$/.test(value.currency || "");
}
export function estimateChanges(before: EstimateInputs, after: EstimateInputs): string[] {
  return (["origin", "destination", "inventory"] as const).filter(key => canonical(before[key]) !== canonical(after[key]));
}
export type EstimateApplicability = {
  state: "original_reused" | "recalculated_current" | "changed" | "unverifiable";
  range: EstimateRange | null;
  changes: string[];
  evidenceId: string | null;
  reason?: "original_inputs_unavailable" | "calculation_inputs_unavailable" | "current_inputs_incomplete" | "requested_refresh_failed";
};
/** Display is historical information, not commercial preparation authority. */
export function latestSavedEstimate(original: any, calculation: any, mutable?: any) {
  if (calculation?.outcome === "succeeded" && validEstimateRange(calculation.result))
    return { ...calculation.result as EstimateRange, metrics: savedEstimateMetrics(calculation.metrics),
      at: calculation.at || null, source: "calculation" as const };
  if (validEstimateRange(original))
    return { low: original.low, high: original.high, currency: original.currency, metrics: savedEstimateMetrics((original as any).metrics),
      at: (original as any).at || null, source: "original" as const };
  if (validEstimateRange(mutable))
    return { ...mutable as EstimateRange, at: null, source: "unverified" as const };
  return null;
}
export function estimateApplicability(current: EstimateInputs | null, original: any, calculation: any, refreshFailed = false): EstimateApplicability {
  const baseline = verifiedEstimateInputs(original?.inputs);
  const latest = verifiedEstimateInputs(calculation?.estimateInputs);
  if (refreshFailed || calculation?.invalidationReason === "requested_refresh_failed")
    return { state: "unverifiable", range: null, changes: [], evidenceId: null, reason: "requested_refresh_failed" };
  if (!current) return { state: "unverifiable", range: null, changes: [], evidenceId: null, reason: "current_inputs_incomplete" };
  if (latest && calculation.outcome === "succeeded" && validEstimateRange(calculation.result) &&
      !estimateChanges(latest, current).length && calculation.invalidationReason !== "requested_refresh_failed")
    return { state: "recalculated_current", range: calculation.result, changes: [], evidenceId: calculation.id };
  // Once refreshed, older original evidence must never silently replace it.
  const hasCalculation = calculation?.outcome === "succeeded";
  if (!hasCalculation && baseline && validEstimateRange(original) && !estimateChanges(baseline, current).length)
    return { state: "original_reused", range: { low: original.low, high: original.high, currency: original.currency },
      changes: [], evidenceId: (original as any).evidenceId || null };
  const comparison = hasCalculation ? latest : baseline;
  const changes = comparison ? estimateChanges(comparison, current) : [];
  if (changes.length) return { state: "changed", range: null, changes, evidenceId: null };
  return { state: "unverifiable", range: null, changes: [], evidenceId: null,
    reason: hasCalculation ? "calculation_inputs_unavailable" : "original_inputs_unavailable" };
}

export function estimateStatusText(evidence: EstimateApplicability, lang: "es" | "en"): string {
  const es = lang === "es";
  if (evidence.reason === "requested_refresh_failed") return es
    ? "Falló la actualización. Se conserva el último rango; recalcula antes de preparar una oferta."
    : "Refresh failed. The last range is retained; recalculate before preparing an offer.";
  if (evidence.reason === "calculation_inputs_unavailable") return es
    ? "Faltan los datos históricos del último cálculo; el rango se conserva sin verificar."
    : "The latest calculation's historical inputs are missing; its range is retained but unverified.";
  if (evidence.state === "original_reused") return es ? "Sin cambios; se conserva el rango original" : "No changes; original range retained";
  if (evidence.state === "recalculated_current") return es ? "El rango recalculado corresponde a las direcciones y al inventario guardados." : "Recalculated range matches saved addresses and inventory.";
  if (evidence.state === "unverifiable") return evidence.reason === "current_inputs_incomplete"
    ? es ? "Faltan direcciones o inventario válidos guardados para verificar el rango." : "Valid saved addresses or inventory are missing to verify the range."
    : es ? "No están disponibles los datos originales de direcciones e inventario; no se puede verificar el rango histórico." : "Original address and inventory inputs are unavailable; the historical range cannot be verified.";
  const labels: Record<string, string> = es ? { origin: "origen", destination: "destino", inventory: "inventario" }
    : { origin: "origin", destination: "destination", inventory: "inventory" };
  return `${es ? "Cambió" : "Changed"}: ${evidence.changes.map(key => labels[key]).join(", ")}. ${es ? "Recalcula el rango con los datos guardados." : "Recalculate the range using saved inputs."}`;
}
