import {
  buildOversizedItemRequirements, checkItemFitsTruck, truckFromRow,
  type CategoryDimensionRow, type FitReasonCode, type InventoryDimensionRow, type ItemRequirement, type TruckDimensionRow,
} from "./vehicleFit";
import { formatDimensionTriple } from "./catalogDimensions";

/**
 * Size-aware truck quoting: one constraint shared by every truck-picking path.
 *
 * Each path keeps its own volume/weight approach. This module only answers:
 * - does a candidate fleet include, for every oversized item, a truck it fits in?
 * - which minimal truck sets ("anchors") make a fleet size-valid?
 * - what short explanation and oversized-review flag should be saved?
 *
 * An item that fits no active truck uses the largest eligible truck as a
 * pricing baseline only. Transport is unconfirmed and the estimate is preliminary.
 */

export const SIZE_AWARE_METHODOLOGY = "size-aware-v1" as const;
/** Saved methodology labels for the single-type recalculations (weight-only labels are older evidence). */
export const REVIEW_RECALC_METHODOLOGY = "reviewed-weight-volume-size-formula-v1" as const;
export const LEGACY_RECALC_METHODOLOGY = "inventory-weight-volume-size-formula-v1" as const;

export type SizeTruck = {
  truckTypeId: string; name: string; nameEs?: string | null;
  usableVolume: number; weightCapacity: number;
};

export type SizeConstraintItem = {
  label: string; category: string | null; basis: "measured" | "category" | "mixed";
  dimensions: { lengthM: number | null; widthM: number | null; heightM: number | null };
  reasons: FitReasonCode[];
};
/** Saved evidence. Presentation-only; never used to reprice historical quotes. */
export type SizeConstraintEvidence = {
  version: 1;
  methodology: typeof SIZE_AWARE_METHODOLOGY;
  /** True when the size rule changed the truck choice. */
  changedSelection: boolean;
  /** New calculations only: price baseline, not confirmed transport feasibility. */
  preliminary?: true;
  /** Trucks required by item size, with the items that required them. */
  drivers: Array<{ truck: string; items: SizeConstraintItem[] }>;
  /** Items no selected truck fits; fallbackTruck is a pricing baseline, not a carrier. */
  oversized: Array<SizeConstraintItem & { fallbackTruck: string }>;
};

const truckLabel = (truck: Pick<SizeTruck, "name" | "nameEs">) => truck.nameEs || truck.name;
const bigger = (a: SizeTruck, b: SizeTruck) =>
  a.usableVolume !== b.usableVolume ? a.usableVolume > b.usableVolume : a.weightCapacity > b.weightCapacity;

export type SizeConstraint<T extends SizeTruck> = {
  requirements: ItemRequirement[];
  /** True when at least one item limits which trucks can carry it. */
  active: boolean;
  largest: T | null;
  carries(fleet: T[]): boolean;
  /** Minimal truck sets that carry every oversized item (smallest first). */
  anchors(): T[][];
  explain(selected: T[], unconstrained: T[] | null): SizeConstraintEvidence | null;
};

/**
 * Build the constraint for one quote. Customer-supplied inventory must not
 * carry measured fields (staff-only); callers strip them before calling.
 */
export function buildSizeConstraint<T extends SizeTruck>(
  items: InventoryDimensionRow[], categories: CategoryDimensionRow[], trucks: T[], dimensionRows: TruckDimensionRow[],
): SizeConstraint<T> {
  const rows = new Map(dimensionRows.map(row => [row.id, row]));
  const fitTrucks = new Map(trucks.map(truck => {
    const row = rows.get(truck.truckTypeId);
    return [truck.truckTypeId, truckFromRow(row ?? { id: truck.truckTypeId, name: truck.name })];
  }));
  const requirements = trucks.length ? buildOversizedItemRequirements(items, categories) : [];
  const largest = trucks.reduce<T | null>((best, truck) => !best || bigger(truck, best) ? truck : best, null);
  const fits = (requirement: ItemRequirement, truck: T) => checkItemFitsTruck(requirement, fitTrucks.get(truck.truckTypeId)!);
  const allowed = requirements.map(requirement => {
    const ids = new Set(trucks.filter(truck => fits(requirement, truck).fits).map(truck => truck.truckTypeId));
    // Fits nowhere: require the largest eligible truck as a pricing baseline.
    return ids.size ? ids : new Set(largest ? [largest.truckTypeId] : []);
  });
  const active = allowed.some(ids => ids.size < trucks.length);
  const carries = (fleet: T[]) => {
    const ids = new Set(fleet.map(truck => truck.truckTypeId));
    return allowed.every(set => [...set].some(id => ids.has(id)));
  };
  const anchors = () => {
    if (!active) return [];
    const bySize = [...trucks].sort((a, b) => a.usableVolume - b.usableVolume || a.weightCapacity - b.weightCapacity);
    const singles = bySize.filter(truck => carries([truck])).map(truck => [truck]);
    if (singles.length) return singles;
    // No single type carries everything: greedy cover, most constrained item first.
    const cover: T[] = [];
    for (const index of allowed.map((_, i) => i).sort((a, b) => allowed[a].size - allowed[b].size)) {
      if (cover.some(truck => allowed[index].has(truck.truckTypeId))) continue;
      const pick = bySize.find(truck => allowed[index].has(truck.truckTypeId));
      if (pick) cover.push(pick);
    }
    return cover.length ? [cover] : [];
  };
  const describe = (requirement: ItemRequirement, against: T | null): SizeConstraintItem => ({
    label: requirement.label, category: requirement.category, basis: requirement.basis,
    dimensions: requirement.dimensions,
    reasons: against ? [...new Set(fits(requirement, against).reasons.map(reason => reason.code))] : [],
  });
  const explain = (selected: T[], unconstrained: T[] | null): SizeConstraintEvidence | null => {
    if (!requirements.length || !selected.length) return null;
    const fleetLargest = selected.reduce((best, truck) => bigger(truck, best) ? truck : best, selected[0]);
    const oversized = requirements.filter(requirement => !selected.some(truck => fits(requirement, truck).fits))
      .map(requirement => ({ ...describe(requirement, fleetLargest), fallbackTruck: truckLabel(fleetLargest) }));
    const changedSelection = !!unconstrained && unconstrained.length > 0 &&
      (unconstrained.length !== selected.length ||
        unconstrained.map(truck => truck.truckTypeId).sort().join() !== selected.map(truck => truck.truckTypeId).sort().join());
    const drivers: SizeConstraintEvidence["drivers"] = [];
    if (changedSelection && unconstrained) {
      const unconstrainedLargest = unconstrained.reduce((best, truck) => bigger(truck, best) ? truck : best, unconstrained[0]);
      for (const requirement of requirements) {
        if (unconstrained.some(truck => fits(requirement, truck).fits)) continue;
        const carrier = [...selected].sort((a, b) => a.usableVolume - b.usableVolume)
          .find(truck => fits(requirement, truck).fits);
        if (!carrier) continue; // reported as oversized instead
        const label = truckLabel(carrier);
        const entry = drivers.find(driver => driver.truck === label) ?? (drivers.push({ truck: label, items: [] }), drivers.at(-1)!);
        entry.items.push(describe(requirement, unconstrainedLargest));
      }
    }
    if (!drivers.length && !oversized.length) return null;
    return { version: 1, methodology: SIZE_AWARE_METHODOLOGY, changedSelection, drivers, oversized,
      ...(oversized.length ? { preliminary: true } : {}) };
  };
  return { requirements, active, largest, carries, anchors, explain };
}

/**
 * Complete a fleet from an anchor set: after the anchor's capacity, use the
 * smallest truck that covers the remainder, otherwise add `primary`. Bounded so
 * a zero-capacity truck can never loop forever.
 */
export function fillFromAnchor<T extends SizeTruck>(
  anchor: T[], primary: T, totals: { volume: number; weight: number }, trucksAsc: T[], maxTrucks = 25,
): T[] | null {
  const fleet = [...anchor];
  let remVol = totals.volume - anchor.reduce((sum, truck) => sum + truck.usableVolume, 0);
  let remWeight = totals.weight - anchor.reduce((sum, truck) => sum + truck.weightCapacity, 0);
  while ((remVol > 1e-9 || remWeight > 1e-9) && fleet.length < maxTrucks) {
    const finisher = trucksAsc.find(truck => truck.usableVolume >= remVol && truck.weightCapacity >= remWeight);
    if (finisher) { fleet.push(finisher); return fleet; }
    if ((remVol > 0 && primary.usableVolume <= 0) || (remWeight > 0 && primary.weightCapacity <= 0)) return null;
    fleet.push(primary);
    remVol -= primary.usableVolume;
    remWeight -= primary.weightCapacity;
  }
  return remVol > 1e-9 || remWeight > 1e-9 ? null : fleet;
}

/** Candidate-fleet paths: drop size-invalid fleets, then add anchor-based fleets. */
export function sizeAwareCandidates<T extends SizeTruck>(
  candidates: T[][], size: SizeConstraint<T>, totals: { volume: number; weight: number }, trucksAsc: T[], trucksDesc: T[],
): T[][] {
  if (!size.active) return candidates;
  const valid = candidates.filter(fleet => size.carries(fleet));
  for (const anchor of size.anchors()) for (const primary of trucksDesc) {
    const fleet = fillFromAnchor(anchor, primary, totals, trucksAsc);
    if (fleet && size.carries(fleet)) valid.push(fleet);
  }
  return valid;
}

/**
 * Size-valid fleet when ordinary candidates offer none: the minimal anchor set
 * that carries every oversized item, completed for weight and volume. Trucks
 * of different types may be needed when items fit only complementary trucks.
 * The default bound scales with the load: the search's ordinary 200-truck
 * limit must not suppress an estimate for an otherwise feasible large move.
 * An explicit bound is still supported for callers testing a bounded search.
 * Null means configured trucks lack the capacity needed to price this load.
 */
export function sizeCoverFleet<T extends SizeTruck>(
  size: SizeConstraint<T>, totals: { volume: number; weight: number }, trucksAsc: T[], maxTrucks?: number,
): T[] | null {
  const anchors = size.anchors();
  const options = (anchors.length ? anchors : [[]]).flatMap(anchor => [...trucksAsc].reverse()
    .map(primary => {
      const volumeCount = totals.volume > 0 && primary.usableVolume > 0 ? Math.ceil(totals.volume / primary.usableVolume) : 0;
      const weightCount = totals.weight > 0 && primary.weightCapacity > 0 ? Math.ceil(totals.weight / primary.weightCapacity) : 0;
      return fillFromAnchor(anchor, primary, totals, trucksAsc,
        maxTrucks ?? anchor.length + Math.max(volumeCount, weightCount, 1));
    }))
    .filter((fleet): fleet is T[] => !!fleet && fleet.length > 0 && size.carries(fleet))
    .sort((a, b) => a.length - b.length ||
      a.reduce((sum, truck) => sum + truck.usableVolume, 0) - b.reduce((sum, truck) => sum + truck.usableVolume, 0));
  return options[0] ?? null;
}

/** Thrown when no active truck combination can carry the inventory; never replaced by an undersized fleet. */
export class NoSizeValidFleetError extends Error {
  readonly code = "NO_SIZE_VALID_FLEET" as const;
  constructor() { super("No active truck combination can carry this inventory; review city trucks."); }
}

/** Size-valid fleet or an explicit failure. */
export function requireSizeCoverFleet<T extends SizeTruck>(
  size: SizeConstraint<T>, totals: { volume: number; weight: number }, trucksAsc: T[],
): T[] {
  const fleet = sizeCoverFleet(size, totals, trucksAsc);
  if (!fleet) throw new NoSizeValidFleetError();
  return fleet;
}

/** "1.5 Ton" for one type, "1x 0.75 Ton + 1x 1.5 Ton" (smallest first) for a mixed fleet. */
export function fleetLabel<T extends { truckTypeId: string; name: string; usableVolume?: number }>(fleet: T[]): string {
  const groups: Array<{ name: string; id: string; count: number }> = [];
  for (const truck of [...fleet].sort((a, b) => (a.usableVolume ?? 0) - (b.usableVolume ?? 0))) {
    const group = groups.find(entry => entry.id === truck.truckTypeId);
    if (group) group.count++; else groups.push({ name: truck.name, id: truck.truckTypeId, count: 1 });
  }
  return groups.length === 1 ? groups[0].name : groups.map(group => `${group.count}x ${group.name}`).join(" + ");
}

/**
 * Recalculations (En revisión and the inventory editor): the smallest truck
 * type that carries weight AND usable volume AND every oversized item, else
 * the largest such type counted by the stricter of weight and volume. When no
 * single type can carry every oversized item (items needing complementary
 * trucks), a mixed size-valid fleet is used. The largest-truck fallback applies
 * only to items that fit no available truck. Null means no valid fleet exists
 * and the caller must stop with an explicit error.
 */
export function selectSingleTypeFleet<T extends SizeTruck & { capacityKg: number }>(
  trucks: T[], totals: { weight: number; volume: number }, size?: SizeConstraint<T>,
): { fleet: T[]; unconstrained: T[] } | null {
  const sorted = [...trucks].sort((a, b) => a.capacityKg - b.capacityKg || a.usableVolume - b.usableVolume);
  // A truck carries only the capacity it has: zero usable volume (unset cargo
  // volume) carries no volume, and zero weight capacity carries no weight.
  const covers = (fleet: T[]) =>
    fleet.reduce((sum, truck) => sum + Math.max(0, truck.weightCapacity), 0) >= totals.weight &&
    fleet.reduce((sum, truck) => sum + Math.max(0, truck.usableVolume), 0) >= totals.volume;
  const pick = (pool: T[]): T[] | null => {
    const one = pool.find(truck => covers([truck]));
    if (one) return [one];
    const able = pool.filter(truck => (totals.weight <= 0 || truck.weightCapacity > 0) && (totals.volume <= 0 || truck.usableVolume > 0));
    if (!able.length) return null;
    const big = able.at(-1)!;
    const byWeight = totals.weight > 0 ? Math.ceil(totals.weight / big.weightCapacity) : 1;
    const byVolume = totals.volume > 0 ? Math.ceil(totals.volume / big.usableVolume) : 1;
    return Array(Math.max(1, byWeight, byVolume)).fill(big);
  };
  const unconstrained = pick(sorted);
  if (!unconstrained) return null;
  if (!size?.active) return { fleet: unconstrained, unconstrained };
  const eligible = sorted.filter(truck => size.carries([truck]));
  const constrained = (eligible.length ? pick(eligible) : null)
    ?? sizeCoverFleet(size, totals, [...trucks].sort((a, b) => a.usableVolume - b.usableVolume || a.weightCapacity - b.weightCapacity));
  return constrained && size.carries(constrained) && covers(constrained) ? { fleet: constrained, unconstrained } : null;
}

const REASON_WORDS: Record<FitReasonCode, [string, string]> = {
  too_long: ["largo", "length"], too_wide: ["ancho", "width"], too_tall: ["alto", "height"],
  does_not_pass_door: ["puerta", "door"],
};
const itemText = (item: SizeConstraintItem, lang: "es" | "en") => {
  const words = item.reasons.map(code => REASON_WORDS[code]?.[lang === "es" ? 0 : 1]).filter(Boolean);
  return words.length ? `${item.label} (${words.join(", ")})` : item.label;
};

/** "Se requiere camión de 2.5 Ton por: Sofá grande (largo)". */
export function sizeDriverLines(evidence: SizeConstraintEvidence | null | undefined, lang: "es" | "en" = "es"): string[] {
  return (evidence?.drivers ?? []).map(driver => lang === "es"
    ? `Se requiere camión de ${driver.truck} por: ${driver.items.map(item => itemText(item, lang)).join(", ")}`
    : `${driver.truck} truck required for: ${driver.items.map(item => itemText(item, lang)).join(", ")}`);
}

/** "Artículo sobredimensionado: revisar · Ropero (alto) · 2.4 × 1.0 × 2.9 m". */
export function oversizedLines(evidence: SizeConstraintEvidence | null | undefined, lang: "es" | "en" = "es"): string[] {
  return (evidence?.oversized ?? []).map(item => {
    const size = formatDimensionTriple([item.dimensions.lengthM, item.dimensions.widthM, item.dimensions.heightM], lang);
    const fallback = lang === "es" ? `se cotizó con ${item.fallbackTruck}` : `quoted with ${item.fallbackTruck}`;
    return `${itemText(item, lang)}${size ? ` · ${size}` : ""} · ${fallback}`;
  });
}

const reasonCodes = new Set<string>(Object.keys(REASON_WORDS));
const validItem = (item: any) => !!item && typeof item.label === "string" && item.label.trim() &&
  Array.isArray(item.reasons) && item.reasons.every((code: unknown) => typeof code === "string" && reasonCodes.has(code)) &&
  item.dimensions && typeof item.dimensions === "object";

/** Read saved evidence defensively; anything malformed is treated as absent. */
export function savedSizeConstraint(value: unknown): SizeConstraintEvidence | null {
  const evidence = value as SizeConstraintEvidence | undefined;
  if (!evidence || evidence.version !== 1 || evidence.methodology !== SIZE_AWARE_METHODOLOGY ||
    !Array.isArray(evidence.drivers) || !Array.isArray(evidence.oversized)) return null;
  if (!evidence.drivers.every(driver => typeof driver?.truck === "string" && Array.isArray(driver.items) && driver.items.every(validItem)) ||
    !evidence.oversized.every(item => validItem(item) && typeof item.fallbackTruck === "string")) return null;
  if (!evidence.drivers.length && !evidence.oversized.length) return null;
  return evidence;
}

/** Inventory rows as the fit rule needs them; `staffMeasured` keeps real measurements. */
export function sizeInventoryRows(items: any[], staffMeasured = false): InventoryDimensionRow[] {
  return (items || []).map(item => ({
    itemName: String(item?.itemName ?? item?.name ?? "").trim() || "—",
    category: item?.category ?? null,
    quantity: Number(item?.quantity) || 1,
    ...(staffMeasured ? {
      measuredLengthM: item?.measuredLengthM ?? null, measuredWidthM: item?.measuredWidthM ?? null,
      measuredHeightM: item?.measuredHeightM ?? null,
    } : {}),
  }));
}
