import type { Request, Response } from "express";
import { storage } from "./storage";
import {
  normalizeCategoryDimensionPatch, normalizeTruckDimensionPatch, describeDimensionIssues, dimensionValue,
  CATEGORY_DIMENSION_FIELDS, TRUCK_DIMENSION_FIELDS,
} from "@shared/catalogDimensions";

// Dimension keys are only accepted through their validated normalizers; the
// source marker is never client-controlled.
const CATEGORY_DIMENSION_KEYS = [...CATEGORY_DIMENSION_FIELDS, "mustStayUpright", "dimensionsSource"];
const TRUCK_DIMENSION_KEYS = [...TRUCK_DIMENSION_FIELDS, "dimensionsSource"];

export function stripKeys(body: unknown, keys: readonly string[]): any {
  const copy: Record<string, unknown> = { ...((body && typeof body === "object") ? body as Record<string, unknown> : {}) };
  for (const key of keys) delete copy[key];
  return copy;
}

const sameDimension = (stored: unknown, next: unknown) => {
  const a = dimensionValue(stored), b = dimensionValue(next);
  return a === b || (a !== null && b !== null && Math.abs(a - b) < 0.005);
};

/**
 * Re-saving unchanged values (for example from the weight/volume dialog) keeps
 * the "suggested estimate" label; only a real change marks the row as admin.
 */
function keepSourceWhenUnchanged<T extends { dimensionsSource?: string }>(patch: T, current: Record<string, unknown>, fields: readonly string[]): T {
  const changed = fields.some(field => field in patch && (field === "mustStayUpright"
    ? (current[field] === true) !== ((patch as any)[field] === true)
    : !sameDimension(current[field], (patch as any)[field])));
  if (changed || !current.dimensionsSource) return patch;
  const { dimensionsSource: _source, ...rest } = patch;
  return rest as T;
}

function invalid(res: Response, issues: Parameters<typeof describeDimensionIssues>[0]) {
  return res.status(400).json({ message: describeDimensionIssues(issues), issues });
}

export async function createInventoryCategoryHandler(req: Request, res: Response) {
  try {
    const dimensions = normalizeCategoryDimensionPatch(req.body ?? {});
    if (!dimensions.ok) return invalid(res, dimensions.issues);
    const category = await storage.createInventoryCategory({ ...stripKeys(req.body, CATEGORY_DIMENSION_KEYS), ...dimensions.patch });
    res.json(category);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
}

export async function updateInventoryCategoryHandler(req: Request, res: Response) {
  try {
    const dimensions = normalizeCategoryDimensionPatch(req.body ?? {});
    if (!dimensions.ok) return invalid(res, dimensions.issues);
    let patch = dimensions.patch;
    if (dimensions.touched) {
      const current = (await storage.getInventoryCategories()).find(category => category.id === req.params.id);
      if (!current) return res.status(404).json({ message: "Inventory category not found" });
      patch = keepSourceWhenUnchanged(patch, current as any, [...CATEGORY_DIMENSION_FIELDS, "mustStayUpright"]);
    }
    const category = await storage.updateInventoryCategory(req.params.id, { ...stripKeys(req.body, CATEGORY_DIMENSION_KEYS), ...patch });
    res.json(category);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
}

export async function createTruckTypeHandler(req: Request, res: Response) {
  try {
    const dimensions = normalizeTruckDimensionPatch(req.body ?? {});
    if (!dimensions.ok) return invalid(res, dimensions.issues);
    const truck = await storage.createTruckType({ ...stripKeys(req.body, TRUCK_DIMENSION_KEYS), ...dimensions.patch });
    res.json(truck);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
}

export async function updateTruckTypeHandler(req: Request, res: Response) {
  try {
    const current = await storage.getTruckType(req.params.id);
    if (!current) return res.status(404).json({ message: "Truck type not found" });
    const dimensions = normalizeTruckDimensionPatch(req.body ?? {}, current);
    if (!dimensions.ok) return invalid(res, dimensions.issues);
    const patch = keepSourceWhenUnchanged(dimensions.patch, current as any, TRUCK_DIMENSION_FIELDS);
    const truck = await storage.updateTruckType(req.params.id, { ...stripKeys(req.body, TRUCK_DIMENSION_KEYS), ...patch });
    res.json(truck);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
}
