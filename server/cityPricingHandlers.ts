import type { RequestHandler, Response } from "express";
import { insertCitySchema } from "@shared/schema";
import { storage } from "./storage";
import { logEvent, safeErrorMetadata } from "./privateLogging";

export function cityPricingFailure(res: Response, error: unknown, route: string) {
  const readOnly = safeErrorMetadata(error).code === "25006";
  const status = readOnly ? 423 : 500;
  logEvent("pricing.configuration_write_failed", { error, route, status }, readOnly ? "warn" : "error");
  return res.status(status).json(readOnly
    ? { code: "CONFIGURATION_READ_ONLY", message: "La configuración está en modo de solo lectura. Esta solicitud no guardó cambios." }
    : { code: "CONFIGURATION_SAVE_FAILED", message: "No se pudo guardar la configuración." });
}

export const updateCityPricing: RequestHandler = async (req, res) => {
  const parsed = insertCitySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.issues.map(issue => issue.message).join("; ") });
    return;
  }
  try {
    const city = await storage.updateCity(req.params.id, parsed.data);
    if (!city) { res.status(404).json({ message: "Ciudad no encontrada." }); return; }
    res.json(city);
  } catch (error) { cityPricingFailure(res, error, "/api/admin/cities/:id"); }
};

export const saveCityTruckPricing: RequestHandler = async (req, res) => {
  try {
    const { truckTypeId, baseRate, hourlyRate, perKmRate, baseServiceHours, includedMovers } = req.body;
    const pricing = await storage.upsertCityTruckPricing({
      cityId: req.params.cityId, truckTypeId, baseRate, hourlyRate, perKmRate,
      baseServiceHours: baseServiceHours || "3.0", includedMovers: includedMovers || 2,
    });
    res.json(pricing);
  } catch (error) { cityPricingFailure(res, error, "/api/admin/cities/:cityId/truck-pricing"); }
};
