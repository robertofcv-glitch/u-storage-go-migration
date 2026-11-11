import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { cities, countries, moverProfiles, partnerVehicles, partnerCrews, personnelAllocations,
  vehicleAvailabilityWindows, crewAvailabilityWindows, truckTypes, quotes } from "@shared/schema";

/** Real synthetic supply, not a mocked ready result. Does not activate a company
 * or its sourcing method. Call before preparing review fingerprints. */
export async function directCapacityFixture(quoteId: string, companyIds: string[], actorId: string, start: Date, end: Date) {
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) }))!;
  const draft = q.finalReview?.preparationDraft || {};
  let originId = draft.originCityId, destinationId = draft.destinationCityId;
  if (!originId || !destinationId) {
    let country = await db.query.countries.findFirst({ where: eq(countries.code, "XT") });
    if (!country) [country] = await db.insert(countries).values({ name: "Capacity fixture", nameEs: "País de prueba", code: "XT", currency: "MXN" }).returning();
    const [city] = await db.insert(cities).values({ name: `Capacity ${randomUUID()}`, countryId: country.id, timezone: "America/Mexico_City" }).returning();
    originId = destinationId = city.id;
  }
  await db.update(quotes).set({ requiredVehicleWeightKg: 500, requiredVehicleVolumeM3: "5", requiredCrewCount: 1,
    finalReview: { ...q.finalReview, details: { ...q.finalReview?.details, specialRequirements: "None" },
      preparationDraft: { ...draft, originCityId: originId, destinationCityId: destinationId } } }).where(eq(quotes.id, quoteId));
  const [type] = await db.insert(truckTypes).values({ name: `Capacity ${randomUUID()}`, nameEs: "Camión de prueba",
    capacityTons: "1", capacityKg: 1000, capacityM3: "10", baseRate: "1", hourlyRate: "1", perKmRate: "1" }).returning();
  const from = new Date(+start - 86400000), to = new Date(+end + 86400000);
  const resources = [];
  for (const id of companyIds) {
    await db.update(moverProfiles).set({ travelBufferMinutes: 0, turnaroundBufferMinutes: 0,
      operatingTimezone: "America/Mexico_City", serviceAreas: [originId!, destinationId!] }).where(eq(moverProfiles.id, id));
    const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: id, name: "Reviewed capacity unit",
      truckTypeId: type.id, legacyCapacityNeedsReview: false }).returning();
    const [driver] = await db.insert(partnerCrews).values({ moverProfileId: id, name: "Reviewed synthetic driver",
      role: "driver", identityKind: "individual", licenseClass: "B", licenseExpiresOn: "2099-12-31" }).returning();
    await db.insert(vehicleAvailabilityWindows).values({ vehicleId: vehicle.id, startsAt: from, endsAt: to, isAvailable: true });
    await db.insert(crewAvailabilityWindows).values({ crewId: driver.id, startsAt: from, endsAt: to, isAvailable: true });
    await db.insert(personnelAllocations).values({ companyId: id, crewId: driver.id, vehicleId: vehicle.id,
      kind: "regular", startsAt: from, actorId, reason: "Explicit synthetic capacity" });
    resources.push({ vehicle, driver });
  }
  return resources;
}
