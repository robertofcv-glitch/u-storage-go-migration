import { presentationNumberFormatter } from "./numberPresentation";

/**
 * Item and truck dimension data shared by seed data, the reviewed migration,
 * the admin APIs and the admin editors. All values are metres.
 *
 * Suggested values are estimates that administrators can change. They are only
 * ever filled where a row has never been prepared (dimensions_source IS NULL),
 * so administrator-entered (or deliberately cleared) values are never overwritten.
 */

export const DIMENSION_SOURCES = ["suggested", "admin"] as const;
export type DimensionSource = typeof DIMENSION_SOURCES[number];

export type SuggestedCategoryDimensions = {
  lengthM: string; widthM: string; heightM: string; mustStayUpright: boolean;
};
export type SuggestedTruckDimensions = {
  cargoLengthM: string; cargoWidthM: string; cargoHeightM: string;
  doorWidthM: string | null; doorHeightM: string | null;
};

/** Size-specific categories only. Boxes, chairs, other, etc. stay blank (no size limit). */
export const SUGGESTED_CATEGORY_DIMENSIONS: Record<string, SuggestedCategoryDimensions> = {
  sofas_large: { lengthM: "3.00", widthM: "1.00", heightM: "0.90", mustStayUpright: false },
  sofas_medium: { lengthM: "2.20", widthM: "0.95", heightM: "0.90", mustStayUpright: false },
  beds_large: { lengthM: "2.00", widthM: "1.95", heightM: "0.35", mustStayUpright: false },
  beds_medium: { lengthM: "2.00", widthM: "1.55", heightM: "0.35", mustStayUpright: false },
  beds_small: { lengthM: "1.95", widthM: "1.00", heightM: "0.30", mustStayUpright: false },
  tables: { lengthM: "1.80", widthM: "0.90", heightM: "0.76", mustStayUpright: false },
  storage: { lengthM: "1.20", widthM: "0.60", heightM: "2.00", mustStayUpright: false },
  appliances_large: { lengthM: "0.90", widthM: "0.80", heightM: "1.80", mustStayUpright: true },
  outdoor: { lengthM: "1.50", widthM: "0.90", heightM: "1.00", mustStayUpright: false },
  exercise: { lengthM: "2.00", widthM: "0.90", heightM: "1.40", mustStayUpright: false },
  tv_grande: { lengthM: "1.70", widthM: "0.20", heightM: "1.05", mustStayUpright: true },
};

/**
 * Cargo boxes consistent with each type's configured volume (cargo L×W×H is a
 * little below capacity_m3, which also counts cab-over space). Door openings are
 * optional; without them the cargo cross-section is used as the opening.
 */
export const SUGGESTED_TRUCK_DIMENSIONS: Record<string, SuggestedTruckDimensions> = {
  "0.75 Ton": { cargoLengthM: "2.40", cargoWidthM: "1.60", cargoHeightM: "1.50", doorWidthM: null, doorHeightM: null },
  "1.5 Ton": { cargoLengthM: "3.00", cargoWidthM: "1.80", cargoHeightM: "1.90", doorWidthM: null, doorHeightM: null },
  "2.5 Ton": { cargoLengthM: "3.60", cargoWidthM: "2.00", cargoHeightM: "2.00", doorWidthM: null, doorHeightM: null },
  "3.5 Ton": { cargoLengthM: "4.20", cargoWidthM: "2.10", cargoHeightM: "2.20", doorWidthM: null, doorHeightM: null },
  "5 Ton": { cargoLengthM: "5.00", cargoWidthM: "2.30", cargoHeightM: "2.30", doorWidthM: null, doorHeightM: null },
  "10 Ton": { cargoLengthM: "7.20", cargoWidthM: "2.40", cargoHeightM: "2.60", doorWidthM: null, doorHeightM: null },
};

/** Sensible upper bounds (metres) for validation. */
export const DIMENSION_LIMITS = {
  item: { lengthM: 10, widthM: 10, heightM: 10 },
  cargo: { lengthM: 15, widthM: 3.5, heightM: 4.5 },
  door: { widthM: 3.5, heightM: 4.5 },
} as const;

export const CATEGORY_DIMENSION_FIELDS = ["estLengthM", "estWidthM", "estHeightM"] as const;
export const TRUCK_DIMENSION_FIELDS = ["cargoLengthM", "cargoWidthM", "cargoHeightM", "doorWidthM", "doorHeightM"] as const;
export const MEASURED_ITEM_FIELDS = ["measuredLengthM", "measuredWidthM", "measuredHeightM"] as const;

/** Null-safe read of a stored dimension: positive finite metres or null ("no limit"). */
export function dimensionValue(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/** `message`/`messageEs` describe the problem without the field name; prefix a label. */
export type DimensionIssue = { field: string; message: string; messageEs: string };

export function describeDimensionIssues(issues: DimensionIssue[]): string {
  return issues.map(issue => `${issue.field} ${issue.message}`).join("; ");
}

/**
 * Parses one dimension input. Blank/null clears it (no limit). Anything else
 * must be a positive number of metres not above `max`. Returns a normalized
 * 2-decimal string for decimal columns.
 */
export function parseDimensionInput(field: string, value: unknown, max: number):
  { ok: true; value: string | null } | { ok: false; issue: DimensionIssue } {
  if (value === null || value === undefined || (typeof value === "string" && !value.trim())) return { ok: true, value: null };
  const number = typeof value === "number" ? value : typeof value === "string" && /^\s*\d*(?:\.\d+)?\s*$/.test(value) && /\d/.test(value) ? Number(value) : NaN;
  if (!Number.isFinite(number) || number <= 0) {
    return { ok: false, issue: { field, message: "must be a positive number of metres", messageEs: "debe ser un número positivo en metros" } };
  }
  const rounded = Math.round(number * 100) / 100;
  if (rounded <= 0) {
    return { ok: false, issue: { field, message: "must be at least 0.01 m", messageEs: "debe ser al menos 0.01 m" } };
  }
  if (rounded > max) {
    return { ok: false, issue: { field, message: `must be at most ${max} m`, messageEs: `debe ser como máximo ${max} m` } };
  }
  return { ok: true, value: rounded.toFixed(2) };
}

type PatchResult<T> = { ok: true; patch: Partial<T>; touched: boolean } | { ok: false; issues: DimensionIssue[] };

type CategoryDimensionPatch = {
  estLengthM: string | null; estWidthM: string | null; estHeightM: string | null;
  mustStayUpright: boolean; dimensionsSource: DimensionSource;
};
/** Validates only the dimension keys present in an admin category body. */
export function normalizeCategoryDimensionPatch(body: Record<string, unknown>): PatchResult<CategoryDimensionPatch> {
  const issues: DimensionIssue[] = [];
  const patch: Partial<CategoryDimensionPatch> = {};
  const limits: Record<typeof CATEGORY_DIMENSION_FIELDS[number], number> = {
    estLengthM: DIMENSION_LIMITS.item.lengthM, estWidthM: DIMENSION_LIMITS.item.widthM, estHeightM: DIMENSION_LIMITS.item.heightM,
  };
  let touched = false;
  for (const field of CATEGORY_DIMENSION_FIELDS) {
    if (!(field in body)) continue;
    touched = true;
    const parsed = parseDimensionInput(field, body[field], limits[field]);
    if (parsed.ok) patch[field] = parsed.value; else issues.push(parsed.issue);
  }
  if ("mustStayUpright" in body) {
    touched = true;
    const value = body.mustStayUpright;
    if (value === null || value === undefined) patch.mustStayUpright = false;
    else if (typeof value === "boolean") patch.mustStayUpright = value;
    else issues.push({ field: "mustStayUpright", message: "must be true or false", messageEs: "debe ser verdadero o falso" });
  }
  if (issues.length) return { ok: false, issues };
  if (touched) patch.dimensionsSource = "admin";
  return { ok: true, patch, touched };
}

type TruckDimensionPatch = {
  cargoLengthM: string | null; cargoWidthM: string | null; cargoHeightM: string | null;
  doorWidthM: string | null; doorHeightM: string | null; dimensionsSource: DimensionSource;
};
/**
 * Validates only the dimension keys present in an admin truck body. `current`
 * supplies stored values so a door is never larger than the cargo opening.
 */
export function normalizeTruckDimensionPatch(body: Record<string, unknown>, current: Partial<Record<typeof TRUCK_DIMENSION_FIELDS[number], unknown>> = {}): PatchResult<TruckDimensionPatch> {
  const issues: DimensionIssue[] = [];
  const patch: Partial<TruckDimensionPatch> = {};
  const limits: Record<typeof TRUCK_DIMENSION_FIELDS[number], number> = {
    cargoLengthM: DIMENSION_LIMITS.cargo.lengthM, cargoWidthM: DIMENSION_LIMITS.cargo.widthM, cargoHeightM: DIMENSION_LIMITS.cargo.heightM,
    doorWidthM: DIMENSION_LIMITS.door.widthM, doorHeightM: DIMENSION_LIMITS.door.heightM,
  };
  let touched = false;
  for (const field of TRUCK_DIMENSION_FIELDS) {
    if (!(field in body)) continue;
    touched = true;
    const parsed = parseDimensionInput(field, body[field], limits[field]);
    if (parsed.ok) patch[field] = parsed.value; else issues.push(parsed.issue);
  }
  if (!issues.length && touched) {
    const effective = (field: typeof TRUCK_DIMENSION_FIELDS[number]) =>
      dimensionValue(field in patch ? patch[field] : current[field]);
    const doorW = effective("doorWidthM"), cargoW = effective("cargoWidthM");
    const doorH = effective("doorHeightM"), cargoH = effective("cargoHeightM");
    if (doorW !== null && cargoW !== null && doorW > cargoW + 1e-9) {
      issues.push({ field: "doorWidthM", message: "cannot exceed the cargo width", messageEs: "no puede ser mayor que el ancho de carga" });
    }
    if (doorH !== null && cargoH !== null && doorH > cargoH + 1e-9) {
      issues.push({ field: "doorHeightM", message: "cannot exceed the cargo height", messageEs: "no puede ser mayor que el alto de carga" });
    }
  }
  if (issues.length) return { ok: false, issues };
  if (touched) patch.dimensionsSource = "admin";
  return { ok: true, patch, touched };
}

type MeasuredPatch = { measuredLengthM: string | null; measuredWidthM: string | null; measuredHeightM: string | null };
/** Staff-entered real measurements for one quote inventory row. */
export function normalizeMeasuredItemPatch(body: Record<string, unknown>): PatchResult<MeasuredPatch> {
  const issues: DimensionIssue[] = [];
  const patch: Partial<MeasuredPatch> = {};
  const limits: Record<typeof MEASURED_ITEM_FIELDS[number], number> = {
    measuredLengthM: DIMENSION_LIMITS.item.lengthM, measuredWidthM: DIMENSION_LIMITS.item.widthM, measuredHeightM: DIMENSION_LIMITS.item.heightM,
  };
  let touched = false;
  for (const field of MEASURED_ITEM_FIELDS) {
    if (!(field in body)) continue;
    touched = true;
    const parsed = parseDimensionInput(field, body[field], limits[field]);
    if (parsed.ok) patch[field] = parsed.value; else issues.push(parsed.issue);
  }
  if (issues.length) return { ok: false, issues };
  return { ok: true, patch, touched };
}

export function hasMeasuredItemFields(body: unknown): boolean {
  return !!body && typeof body === "object" && MEASURED_ITEM_FIELDS.some(field => field in (body as object));
}

/** "3.0 × 1.8 × 1.9 m", or null when no dimension is set. Presentation only. */
export function formatDimensionTriple(values: unknown[], locale = "es"): string | null {
  if (!values.some(value => dimensionValue(value) !== null)) return null;
  const formatter = presentationNumberFormatter(locale, { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  return `${values.map(value => dimensionValue(value) === null ? "—" : formatter.format(dimensionValue(value))).join(" × ")} m`;
}
