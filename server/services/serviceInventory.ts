import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { operationalServices, quotes, cityTruckPricing } from "@shared/schema";
import { serviceInventorySummary } from "@shared/serviceInventorySummary";
import { serviceWorkingSchemas } from "@shared/serviceWorkingDetails";
import { authorizeServiceCommand } from "./serviceExecution";
import { readServicePreparation, serviceWorkingView } from "./serviceWorkingDetails";
import { proposeReviewInventoryChanges, reviewConversationInput } from "./reviewInventoryConversation";
import { calculateReviewedInventoryRange, ServiceOperationError } from "./serviceOperations";
import { routeCityReview } from "./routeCityReview";
import { storage } from "../storage";

export const serviceInventoryChatInput = reviewConversationInput.omit({ expectedReviewVersion: true }).extend({
  expectedPreparationVersion: z.number().int().nonnegative(),
}).strict();
export const serviceInventoryEstimateInput = z.object({
  expectedPreparationVersion: z.number().int().nonnegative(),
}).strict();

/** Same active-role, preparation-stage and version boundary as save_details.
 * Proposals and previews never mutate the accepted quote or bypass its locks. */
export async function serviceInventoryContext(serviceId: string, expectedVersion: number, actorId: string, activeRole?: string | null) {
  return db.transaction(async tx => {
    await authorizeServiceCommand(tx, actorId, activeRole, "save_details");
    const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.id, serviceId) });
    if (!service) throw new ServiceOperationError("Service not found", 404);
    const state = await readServicePreparation(tx, serviceId);
    if (!state?.workingDetails)
      throw new ServiceOperationError("Primero pasa el servicio a preparación para editar su copia de inventario.", 409);
    if (!["preparing", "operations_preparing", "ready_for_service"].includes(service.stage) || state.departedAt || service.startedAt)
      throw new ServiceOperationError("El inventario editable solo está disponible antes de iniciar la ejecución.", 409);
    if (state.version !== expectedVersion)
      throw new ServiceOperationError("La preparación cambió. Recarga antes de continuar; tus cambios locales se conservan.", 409);
    const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, service.quoteId) });
    if (!quote) throw new ServiceOperationError("Quote not found", 404);
    if (["cancelled", "lost"].includes(quote.commercialStage || "") || quote.workflowStatus === "cancelled")
      throw new ServiceOperationError("La cotización está cancelada o perdida.", 409);
    return { service, quote, state, working: serviceWorkingView(service, quote, state) };
  });
}

export async function serviceInventoryConversation(serviceId: string, raw: unknown, actorId: string, activeRole?: string | null) {
  const { expectedPreparationVersion, ...body } = serviceInventoryChatInput.parse(raw);
  return proposeReviewInventoryChanges({ ...body, expectedReviewVersion: expectedPreparationVersion },
    () => serviceInventoryContext(serviceId, expectedPreparationVersion, actorId, activeRole));
}

/** An explicit read-only preview from SAVED operational inputs and configured
 * city rates. No route API calls, repricing, new payment or automatic charge. */
export async function previewServiceInventoryRange(serviceId: string, raw: unknown, actorId: string, activeRole?: string | null) {
  const { expectedPreparationVersion } = serviceInventoryEstimateInput.parse(raw);
  const context = await serviceInventoryContext(serviceId, expectedPreparationVersion, actorId, activeRole);
  const inventory = serviceWorkingSchemas.inventory.parse(context.working.inventory);
  const route = context.working.route;
  // Do not let an unrelated later quote edit or a retained branch snapshot
  // override the actual saved operational route.
  const cities = await routeCityReview(db, { fromAddress: route.fromAddress, toAddress: route.toAddress });
  if (cities.classification !== "local" || !cities.pickup.cityId || !cities.pickup.city)
    throw new ServiceOperationError("Confirma una ruta local con ciudad identificable para calcular este rango. Puedes guardar y revisar el inventario sin calcularlo.", 409);
  const pricing = await storage.getResolvedPricing(cities.pickup.city);
  if (pricing.source !== "city" || pricing.cityId !== cities.pickup.cityId)
    throw new ServiceOperationError("No hay tarifas verificadas de la ciudad para este rango. Revisa la configuración de precios.", 409);
  const cityRates = await db.select().from(cityTruckPricing).where(eq(cityTruckPricing.cityId, cities.pickup.cityId));
  if (pricing.truckPricing.some(truck => {
    const rate = cityRates.find(row => row.truckTypeId === truck.truckTypeId);
    return !rate || (["baseRate", "hourlyRate", "perKmRate", "baseServiceHours"] as const)
      .some(key => Number(rate[key]) !== truck[key]);
  })) throw new ServiceOperationError("Las tarifas de ciudad cambiaron. Reintenta para usar los precios vigentes.", 409);
  const categories = await storage.getInventoryCategories();
  const { load } = serviceInventorySummary(inventory.items, categories, []);
  if (!load.weightComplete || !load.volumeComplete || !load.weightKg || !load.volumeM3)
    throw new ServiceOperationError("Faltan estimaciones de peso o volumen en categorías del inventario. Puedes guardar sus cambios; completa el catálogo antes de calcular.", 409);
  const calculation = await calculateReviewedInventoryRange(db, inventory.items, pricing, categories,
    { weight: load.weightKg, volume: load.volumeM3 });
  await serviceInventoryContext(serviceId, expectedPreparationVersion, actorId, activeRole);
  return {
    version: expectedPreparationVersion, city: cities.pickup.city, calculatedAt: new Date().toISOString(),
    estimate: { low: calculation.lowEstimate, high: calculation.highEstimate, currency: pricing.currency },
    metrics: { recommendedTruck: calculation.recommendedTruck, truckCount: calculation.truckCount,
      totalItemCount: load.totalUnits, totalWeightKg: load.weightKg, totalVolumeM3: load.volumeM3,
      ...(calculation.sizeEvidence ? { sizeConstraint: calculation.sizeEvidence } : {}) },
  };
}
