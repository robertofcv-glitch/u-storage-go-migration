import { dimensionValue, formatDimensionTriple } from "./catalogDimensions";

/**
 * The one shared "does this item fit this truck?" rule.
 *
 * - An item fits when it passes the door opening (or the cargo opening when no
 *   door size is set) and fits inside the cargo area.
 * - Items may be rotated freely unless marked upright; upright items keep their
 *   height vertical, so it must fit under the cargo and door height.
 * - Measured item dimensions take priority over the category estimate.
 * - A missing dimension on either side means "no limit" for that dimension.
 *
 * This is a per-item geometric check, not 3D packing; total volume and weight
 * remain separate checks.
 */

const EPSILON = 1e-9;

export type ItemDimensions = { lengthM: number | null; widthM: number | null; heightM: number | null };
export type DimensionBasis = "measured" | "category" | "mixed";

export type FitItem = {
  label: string;
  dimensions: ItemDimensions;
  mustStayUpright: boolean;
  basis?: DimensionBasis;
};

export type FitTruck = {
  id: string;
  name: string;
  cargo: { lengthM: number | null; widthM: number | null; heightM: number | null };
  door: { widthM: number | null; heightM: number | null };
};

export type FitReasonCode = "too_long" | "too_wide" | "too_tall" | "does_not_pass_door";
export type FitReason = {
  code: FitReasonCode;
  /** The item measurement that exceeds the limit (metres). */
  itemM: number;
  /** The truck limit it exceeds (metres). */
  limitM: number;
  /** Only for door reasons: the opening used. */
  opening?: { widthM: number | null; heightM: number | null; basis: "door" | "cargo_opening" };
};

export type FitNote = "item_dimensions_unknown" | "truck_dimensions_unknown";

export type FitResult = {
  fits: boolean;
  reasons: FitReason[];
  notes: FitNote[];
};

const limit = (value: number | null) => value ?? Infinity;
const size = (value: number | null) => value ?? 0;

function permutations<T>(values: T[]): T[][] {
  if (values.length <= 1) return [values];
  return values.flatMap((value, index) =>
    permutations([...values.slice(0, index), ...values.slice(index + 1)]).map(rest => [value, ...rest]));
}

function hasAny(values: Array<number | null>) { return values.some(value => value !== null); }

/** Does one item fit one truck type? Includes reasons when it does not. */
export function checkItemFitsTruck(item: FitItem, truck: FitTruck): FitResult {
  const { lengthM, widthM, heightM } = item.dimensions;
  const notes: FitNote[] = [];
  if (!hasAny([lengthM, widthM, heightM])) notes.push("item_dimensions_unknown");
  const cargo = [truck.cargo.lengthM, truck.cargo.widthM, truck.cargo.heightM];
  const doorSet = truck.door.widthM !== null || truck.door.heightM !== null;
  if (!hasAny(cargo) && !doorSet) notes.push("truck_dimensions_unknown");
  if (notes.length) return { fits: true, reasons: [], notes };

  // Cargo: try every allowed orientation and keep the one with the fewest (then
  // smallest) violations, so the reasons describe the closest placement.
  // Orientation tuple = [along truck length, along truck width, vertical].
  const orientations: Array<[number | null, number | null, number | null]> = item.mustStayUpright
    ? [[lengthM, widthM, heightM], [widthM, lengthM, heightM]]
    : permutations([lengthM, widthM, heightM]) as Array<[number | null, number | null, number | null]>;
  const codes: FitReasonCode[] = ["too_long", "too_wide", "too_tall"];
  let best: FitReason[] | null = null;
  let bestOvershoot = Infinity;
  for (const orientation of orientations) {
    const violations: FitReason[] = [];
    let overshoot = 0;
    orientation.forEach((value, axis) => {
      const max = limit(cargo[axis]);
      if (size(value) > max + EPSILON) {
        violations.push({ code: codes[axis], itemM: size(value), limitM: max });
        overshoot += size(value) - max;
      }
    });
    if (best === null || violations.length < best.length ||
      (violations.length === best.length && overshoot < bestOvershoot - EPSILON)) {
      best = violations; bestOvershoot = overshoot;
    }
    if (!violations.length) break;
  }
  const reasons: FitReason[] = [...(best ?? [])];

  // Door (or cargo opening). The item travels through along one dimension; its
  // cross-section must fit the opening. Upright items keep height vertical.
  const opening = {
    widthM: truck.door.widthM ?? truck.cargo.widthM,
    heightM: truck.door.heightM ?? truck.cargo.heightM,
    basis: doorSet ? "door" as const : "cargo_opening" as const,
  };
  const ow = limit(opening.widthM), oh = limit(opening.heightM);
  let passes: boolean;
  let doorReason: FitReason | null = null;
  if (item.mustStayUpright) {
    const narrowest = Math.min(size(lengthM), size(widthM));
    const tallOk = size(heightM) <= oh + EPSILON;
    const wideOk = narrowest <= ow + EPSILON;
    passes = tallOk && wideOk;
    if (!passes) doorReason = tallOk
      ? { code: "does_not_pass_door", itemM: narrowest, limitM: ow, opening }
      : { code: "does_not_pass_door", itemM: size(heightM), limitM: oh, opening };
  } else {
    const [a, b] = [size(lengthM), size(widthM), size(heightM)].sort((x, y) => x - y);
    const [o1, o2] = [ow, oh].sort((x, y) => x - y);
    passes = a <= o1 + EPSILON && b <= o2 + EPSILON;
    if (!passes) doorReason = a > o1 + EPSILON
      ? { code: "does_not_pass_door", itemM: a, limitM: o1, opening }
      : { code: "does_not_pass_door", itemM: b, limitM: o2, opening };
  }
  // Without a door size, an opening failure always implies a cargo failure
  // already reported above; only explicit doors add their own reason.
  if (!passes && opening.basis === "door" && doorReason) reasons.push(doorReason);
  return { fits: reasons.length === 0 && passes, reasons, notes: [] };
}

/* ---------- Building inputs from stored rows (null-safe) ---------- */

export type CategoryDimensionRow = {
  key: string;
  estLengthM?: unknown; estWidthM?: unknown; estHeightM?: unknown;
  mustStayUpright?: boolean | null;
};
export type InventoryDimensionRow = {
  itemName: string;
  category?: string | null;
  quantity?: number | null;
  measuredLengthM?: unknown; measuredWidthM?: unknown; measuredHeightM?: unknown;
};
export type TruckDimensionRow = {
  id: string; name: string; nameEs?: string | null;
  cargoLengthM?: unknown; cargoWidthM?: unknown; cargoHeightM?: unknown;
  doorWidthM?: unknown; doorHeightM?: unknown;
};

export function truckFromRow(row: TruckDimensionRow): FitTruck {
  return {
    id: row.id, name: row.name,
    cargo: { lengthM: dimensionValue(row.cargoLengthM), widthM: dimensionValue(row.cargoWidthM), heightM: dimensionValue(row.cargoHeightM) },
    door: { widthM: dimensionValue(row.doorWidthM), heightM: dimensionValue(row.doorHeightM) },
  };
}

export type ItemRequirement = FitItem & {
  rowIndex: number;
  category: string | null;
  quantity: number;
  basis: DimensionBasis;
};

/**
 * A quote's oversized-item requirements: one per inventory row with any known
 * dimension (measured value first, then the category estimate, per dimension).
 * Rows without any dimension impose no size limit and are omitted.
 */
export function buildOversizedItemRequirements(items: InventoryDimensionRow[], categories: CategoryDimensionRow[]): ItemRequirement[] {
  const byKey = new Map(categories.map(category => [category.key, category]));
  const requirements: ItemRequirement[] = [];
  items.forEach((item, rowIndex) => {
    const category = item.category ? byKey.get(item.category) : undefined;
    const measured = [dimensionValue(item.measuredLengthM), dimensionValue(item.measuredWidthM), dimensionValue(item.measuredHeightM)];
    const estimate = [dimensionValue(category?.estLengthM), dimensionValue(category?.estWidthM), dimensionValue(category?.estHeightM)];
    const merged = measured.map((value, index) => value ?? estimate[index]);
    if (!hasAny(merged)) return;
    const usedMeasured = measured.some(value => value !== null);
    const usedEstimate = merged.some((value, index) => value !== null && measured[index] === null);
    const basis: DimensionBasis = usedMeasured && usedEstimate ? "mixed" : usedMeasured ? "measured" : "category";
    requirements.push({
      rowIndex, label: item.itemName, category: category?.key ?? item.category ?? null,
      quantity: Number.isSafeInteger(item.quantity) && Number(item.quantity) > 0 ? Number(item.quantity) : 1,
      dimensions: { lengthM: merged[0], widthM: merged[1], heightM: merged[2] },
      mustStayUpright: category?.mustStayUpright === true, basis,
    });
  });
  return requirements;
}

export type TruckEligibility = {
  truck: FitTruck;
  eligible: boolean;
  blockers: Array<{ requirement: ItemRequirement; reasons: FitReason[] }>;
  notes: FitNote[];
};

/** Which truck types can carry every oversized item, with reasons for the rest. */
export function evaluateTruckEligibility(requirements: ItemRequirement[], trucks: TruckDimensionRow[]): {
  trucks: TruckEligibility[]; eligibleTruckIds: string[]; noTruckFits: boolean;
} {
  const evaluated = trucks.map(row => {
    const truck = truckFromRow(row);
    const blockers: TruckEligibility["blockers"] = [];
    const notes = new Set<FitNote>();
    for (const requirement of requirements) {
      const result = checkItemFitsTruck(requirement, truck);
      result.notes.forEach(note => notes.add(note));
      if (!result.fits) blockers.push({ requirement, reasons: result.reasons });
    }
    if (!requirements.length && !hasAny([truck.cargo.lengthM, truck.cargo.widthM, truck.cargo.heightM])) notes.add("truck_dimensions_unknown");
    return { truck, eligible: blockers.length === 0, blockers, notes: [...notes] };
  });
  const eligibleTruckIds = evaluated.filter(entry => entry.eligible).map(entry => entry.truck.id);
  return { trucks: evaluated, eligibleTruckIds, noTruckFits: trucks.length > 0 && eligibleTruckIds.length === 0 };
}

/* ---------- Plain-language reasons ---------- */

export function describeFitReason(reason: FitReason, language: "es" | "en" = "es"): string {
  const locale = language;
  const m = (value: number) => formatDimensionTriple([value], locale) ?? "—";
  const pair = `${m(reason.itemM)} > ${m(reason.limitM)}`;
  switch (reason.code) {
    case "too_long": return language === "es" ? `Demasiado largo (${pair})` : `Too long (${pair})`;
    case "too_wide": return language === "es" ? `Demasiado ancho (${pair})` : `Too wide (${pair})`;
    case "too_tall": return language === "es" ? `Demasiado alto (${pair})` : `Too tall (${pair})`;
    case "does_not_pass_door": {
      const opening = reason.opening ? formatDimensionTriple([reason.opening.widthM, reason.opening.heightM], locale) : null;
      const suffix = opening ? (language === "es" ? `; puerta ${opening}` : `; door ${opening}`) : "";
      return language === "es" ? `No pasa por la puerta (${pair}${suffix})` : `Does not pass the door (${pair}${suffix})`;
    }
  }
}

export function describeFitNote(note: FitNote, language: "es" | "en" = "es"): string {
  if (note === "item_dimensions_unknown") return language === "es" ? "Sin medidas del artículo: sin límite de tamaño" : "No item dimensions: no size limit";
  return language === "es" ? "Camión sin medidas de carga: sin límite de tamaño" : "Truck has no cargo dimensions: no size limit";
}

/* ---------- Vehicle groups (partner capacity, intake, service allocation) ---------- */

export type SizeFitState = "fit" | "not_fit" | "unknown";
export type SizeFitBlocker = { label: string; codes: FitReasonCode[] };
/**
 * Size fit for a group of vehicles that will carry the quote together.
 * - An item is carried when at least one vehicle with known dimensions fits it.
 * - If no measured vehicle fits it but a vehicle has no dimensions (or no truck
 *   type), the item is "unconfirmed": neither a pass nor a fail.
 * - Otherwise the item is a blocker, with the closest vehicle's reasons.
 */
export type SizeFit = { state: SizeFitState; blockers: SizeFitBlocker[]; unconfirmed: string[] };

export function evaluateGroupSizeFit(requirements: ItemRequirement[], trucks: Array<TruckDimensionRow | null | undefined>): SizeFit {
  const fitTrucks = trucks.map(row => row ? truckFromRow(row) : null);
  const blockers: SizeFitBlocker[] = [];
  const unconfirmed: string[] = [];
  for (const requirement of requirements) {
    let carried = false, unknown = false;
    let closest: FitReason[] | null = null;
    for (const truck of fitTrucks) {
      if (!truck) { unknown = true; continue; }
      const result = checkItemFitsTruck(requirement, truck);
      if (result.notes.includes("truck_dimensions_unknown")) { unknown = true; continue; }
      if (result.fits) { carried = true; break; }
      if (!closest || result.reasons.length < closest.length) closest = result.reasons;
    }
    if (carried) continue;
    if (unknown) unconfirmed.push(requirement.label);
    else blockers.push({ label: requirement.label, codes: [...new Set((closest ?? []).map(reason => reason.code))] });
  }
  return { state: blockers.length ? "not_fit" : unconfirmed.length ? "unknown" : "fit", blockers, unconfirmed };
}

const shortCodeNames: Record<FitReasonCode, { es: string; en: string }> = {
  too_long: { es: "largo", en: "length" },
  too_wide: { es: "ancho", en: "width" },
  too_tall: { es: "alto", en: "height" },
  does_not_pass_door: { es: "puerta", en: "door" },
};
/** Short warning such as "Refrigerador no cabe (alto)". */
export function describeSizeBlocker(blocker: SizeFitBlocker, language: "es" | "en" = "es"): string {
  const codes = blocker.codes.map(code => shortCodeNames[code]?.[language] ?? code).join(", ");
  const suffix = codes ? ` (${codes})` : "";
  return language === "es" ? `${blocker.label} no cabe${suffix}` : `${blocker.label} does not fit${suffix}`;
}
export function describeSizeFit(fit: SizeFit, language: "es" | "en" = "es"): string {
  return fit.blockers.map(blocker => describeSizeBlocker(blocker, language)).join("; ");
}
/** Best group first: fit, then unconfirmed, then fewest blockers. */
export function bestSizeFit(fits: SizeFit[]): SizeFit | null {
  const rank = (fit: SizeFit) => fit.state === "fit" ? 0 : fit.state === "unknown" ? 1 : 2;
  return [...fits].sort((a, b) => rank(a) - rank(b) || a.blockers.length - b.blockers.length)[0] ?? null;
}
