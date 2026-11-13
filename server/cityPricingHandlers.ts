import type { RequestHandler, Response } from "express";
import { insertCitySchema } from "@shared/schema";
import { storage } from "./storage";
import { logEvent, safeErrorMetadata } from "./privateLogging";
import { persistCityPricing } from "./db";
import { cityGeneralPricingSchema, cityTruckPricingSchema, cityTruckActivationSchema } from "@shared/cityPricing";

export function cityPricingFailure(res: Response, error: unknown, route: string) {
  const statusCode = (error as { status?: number })?.status;
  if (statusCode && [401, 403, 404, 409].includes(statusCode))
    return res.status(statusCode).json({ message: (error as Error).message });
  const readOnly = safeErrorMetadata(error).code === "25006";
  const status = readOnly ? 423 : 500;
  logEvent("pricing.configuration_write_failed", { error, route, status }, readOnly ? "warn" : "error");
  return res.status(status).json(readOnly
    ? { code: "CONFIGURATION_READ_ONLY", message: "La base de datos no acepta cambios en este momento. Esta solicitud no guardó cambios; inténtalo de nuevo en unos minutos." }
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

export const saveCityGeneralPricing: RequestHandler = async (req, res) => {
  const parsed = cityGeneralPricingSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: "Precios no válidos. Solo se permiten campos de precios.", issues: parsed.error.issues }); return; }
  try { res.json(await persistCityPricing(req, req.params.id, "general", parsed.data)); }
  catch (error) { cityPricingFailure(res, error, "/api/admin/cities/:id/pricing"); }
};

export const saveCityTruckPricing: RequestHandler = async (req, res) => {
  const parsed = cityTruckPricingSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: "Tarifas de camión no válidas.", issues: parsed.error.issues }); return; }
  try {
    const pricing = await persistCityPricing(req, req.params.cityId, "truck", parsed.data);
    res.json(pricing);
  } catch (error) { cityPricingFailure(res, error, "/api/admin/cities/:cityId/truck-pricing"); }
};

export const saveCityTruckActivation: RequestHandler = async (req, res) => {
  const parsed = cityTruckActivationSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: "Selección de camiones no válida." }); return; }
  try { res.json(await persistCityPricing(req, req.params.cityId, "activation", parsed.data)); }
  catch (error) { cityPricingFailure(res, error, "/api/admin/cities/:cityId/truck-activation"); }
};
