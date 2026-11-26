import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, pool, closePricingDatabase, closeQuoteDatabase, closeAccountDatabase } from "./db";
import {
  aiAgentConfig, cities, cityTruckPricing, countries, freshLaunchState, inventoryCategories, inventoryItems, quotes, truckTypes,
} from "@shared/schema";
import { registerRoutes } from "./routes";
import { storage } from "./storage";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { recalculateReviewedQuoteEstimate } from "./services/serviceOperations";
import { cityAppointmentFixture, seedCityTimeFixture } from "./testSupport/cityTimeFixture";
import { seedChangedEstimateEvidence } from "./testSupport/estimateEvidenceFixture";
import { LEGACY_RECALC_METHODOLOGY, REVIEW_RECALC_METHODOLOGY, sizeDriverLines } from "@shared/truckSizeConstraint";

/**
 * Size-aware truck quoting across every path: public/assisted estimate, the
 * partial-save server check, Clara chat, the inventory-editor recalculation
 * and En revisión recalculation. Synthetic fleet: rates differ only by base
 * rate (0.75 Ton 1000, 1.5 Ton 2000, 2.5 Ton 3000) so cost reveals the truck.
 */
test("oversized items never ride in trucks they do not fit, in every quoting path", { timeout: 120000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_size_quoting";
  process.env.SESSION_SECRET = "synthetic_size_session";
  process.env.GOOGLE_PLACES_API_KEY = "synthetic_size_route";
  process.env.ANTHROPIC_API_KEY = "synthetic_size_provider";
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql", "0072_review_entry_ownership.sql",
    "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: INITIAL_ADMIN_EMAIL, verification: { status: "verified" } }],
  }));
  await seedCityTimeFixture(pool);
  const [country] = await db.insert(countries).values({ code: "MX", name: "Mexico", nameEs: "México", currency: "MXN" }).returning();
  const [city] = await db.insert(cities).values({ countryId: country.id, name: "Mexico City", nameEs: "Ciudad de México" }).returning();
  const fleet = await db.insert(truckTypes).values([
    { name: "0.75 Ton", nameEs: "0.75 Ton", capacityTons: "0.75", capacityKg: 750, capacityM3: "7", baseRate: "1000",
      cargoLengthM: "2.40", cargoWidthM: "1.60", cargoHeightM: "1.50", dimensionsSource: "admin" },
    { name: "1.5 Ton", nameEs: "1.5 Ton", capacityTons: "1.5", capacityKg: 1500, capacityM3: "12", baseRate: "2000",
      cargoLengthM: "3.00", cargoWidthM: "1.80", cargoHeightM: "1.90", dimensionsSource: "admin" },
    { name: "2.5 Ton", nameEs: "2.5 Ton", capacityTons: "2.5", capacityKg: 2500, capacityM3: "18", baseRate: "3000",
      cargoLengthM: "3.60", cargoWidthM: "2.00", cargoHeightM: "2.00", dimensionsSource: "admin" },
  ].map(truck => ({ ...truck, includedMovers: 2, baseServiceHours: "3", hourlyRate: "0", perKmRate: "0" }))).returning();
  for (const cityId of [city.id, cityAppointmentFixture.originCityId])
    await db.insert(cityTruckPricing).values(fleet.map(truck => ({ cityId, truckTypeId: truck.id, quotingEnabled: true,
      baseRate: truck.baseRate, hourlyRate: "0", perKmRate: "0", baseServiceHours: "3", includedMovers: 2 })));
  await db.insert(inventoryCategories).values([
    { key: "sofas_large", labelEs: "Salas grandes", labelEn: "Large sofas", avgWeightKg: "80", avgVolumeM3: "1.5",
      estLengthM: "3.00", estWidthM: "1.00", estHeightM: "0.90", dimensionsSource: "admin" },
    { key: "chairs", labelEs: "Sillas", labelEn: "Chairs", avgWeightKg: "5", avgVolumeM3: "0.2" },
    { key: "boxes", labelEs: "Cajas", labelEn: "Boxes", avgWeightKg: "10", avgVolumeM3: "0.5" },
    { key: "sculptures", labelEs: "Esculturas", labelEn: "Sculptures", avgWeightKg: "100", avgVolumeM3: "1",
      estLengthM: "9.00", estWidthM: "3.00", estHeightM: "3.00", dimensionsSource: "admin" },
    // Complementary-truck items (used once the 2.5 Ton gets a narrow door below).
    { key: "poles", labelEs: "Postes", labelEn: "Poles", avgWeightKg: "20", avgVolumeM3: "0.3",
      estLengthM: "3.40", estWidthM: "0.30", estHeightM: "0.30", dimensionsSource: "admin" },
    { key: "safes", labelEs: "Cajas fuertes", labelEn: "Safes", avgWeightKg: "150", avgVolumeM3: "1.7",
      estLengthM: "1.20", estWidthM: "1.20", estHeightM: "1.20", dimensionsSource: "admin" },
  ]);
  await db.insert(aiAgentConfig).values({ active: true, greeting: "Hola", greetingEs: "Hola",
    systemPrompt: "Synthetic size test", systemPromptEs: "Prueba de tamaño" });
  let additions: any[] = [];
  const localFetch = globalThis.fetch;
  const transport = mock.method(globalThis, "fetch", async (input: any, init: any) => {
    const url = String(input);
    if (url.includes("routes.googleapis.com")) return Response.json({ routes: [{ distanceMeters: 10000, duration: "1200s" }] });
    if (url === "https://api.anthropic.com/v1/messages")
      return Response.json({ id: "fixture", type: "message", role: "assistant", model: "claude-sonnet-4-6",
        content: [{ type: "text", text: JSON.stringify({ message: "Inventario revisado.", newItems: additions, removeItems: [],
          isComplete: false, truckRecommendation: null, estimatedCost: null }) }],
        stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 10 } });
    if (url.startsWith("http://127.0.0.1:")) return localFetch(input, init);
    throw new Error("Unexpected external request blocked in size fixture");
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const actor = req.header("x-fixture-actor") || null;
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: actor, sessionId: actor }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  const cookies = new Map<string, string>();
  try {
    await registerRoutes(server, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    const request = async (path: string, method = "GET", body?: unknown, actor: string | null = "root") => {
      const response = await localFetch(base + path, { method, headers: { "Content-Type": "application/json", Origin: base,
        cookie: [...cookies.values()].join("; "), ...(actor ? { "x-fixture-actor": actor } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      for (const value of response.headers.getSetCookie()) { const part = value.split(";")[0]; cookies.set(part.split("=")[0], part); }
      return response;
    };
    const ok = async (response: Response) => { assert.equal(response.status, 200, await response.clone().text()); return response.json(); };
    const root = (await ok(await request("/api/impersonate/current"))).user;

    const origin = "Calle de prueba 10, Colonia de prueba, Ciudad de México, México";
    const sofa = { name: "Sofá grande", itemName: "Sofá grande", category: "sofas_large", room: "sala", quantity: 1, weight: 80, volume: 1.5 };
    const chairs = { name: "Silla", itemName: "Silla", category: "chairs", room: "comedor", quantity: 4, weight: 5, volume: 0.2 };
    const [guest] = await db.insert(quotes).values({ isPartial: true, quoteSessionId: "qs_size_public", fromAddress: origin,
      toAddress: "Destino de prueba", homeSize: "medium", serviceMode: "general_point_to_point" }).returning();
    const estimate = (items: unknown[], actor: string | null = null) => request("/api/quotes/calculate-estimate", "POST", {
      items, quoteId: guest.id, quoteSessionId: guest.quoteSessionId, fromAddress: origin, toAddress: guest.toAddress,
      originCity: origin, originCountry: "MX" }, actor).then(ok);

    // Small items: weight/volume alone pick the 0.75 Ton and no size note is added.
    const light = await estimate([chairs]);
    assert.equal(light.truckRecommendation.recommendedTruck, "1x 0.75 Ton");
    assert.equal(light.truckRecommendation.sizeConstraint, undefined);
    // Public estimate: the 3.0 m sofa does not fit the 2.4 m cargo of the 0.75 Ton.
    for (const actor of [null, "root"]) {
      const sized = await estimate([sofa, chairs], actor);
      assert.equal(sized.truckRecommendation.recommendedTruck, "1x 1.5 Ton", `public/assisted (${actor})`);
      assert.equal(sized.estimatedCost.low, 2000);
      assert.deepEqual(sizeDriverLines(sized.truckRecommendation.sizeConstraint),
        ["Se requiere camión de 1.5 Ton por: Sofá grande (largo)"]);
      assert.deepEqual(sized.truckRecommendation.sizeConstraint.oversized, []);
    }
    // Customers cannot inject measurements to shrink the truck.
    const injected = await estimate([{ ...sofa, measuredLengthM: "1.00", measuredWidthM: "0.50", measuredHeightM: "0.50" }]);
    assert.equal(injected.truckRecommendation.recommendedTruck, "1x 1.5 Ton");
    // No truck fits a 9 m sculpture: largest eligible truck plus an oversized flag.
    const giantItem = { name: "Escultura", itemName: "Escultura", category: "sculptures", quantity: 1, weight: 100, volume: 1 };
    const giant = await estimate([giantItem]);
    assert.equal(giant.truckRecommendation.recommendedTruck, "1x 2.5 Ton");
    assert.equal(giant.truckRecommendation.sizeConstraint.oversized[0].label, "Escultura");
    assert.equal(giant.truckRecommendation.sizeConstraint.oversized[0].fallbackTruck, "2.5 Ton");
    assert.equal(giant.truckRecommendation.sizeConstraint.preliminary, true);
    assert.ok(giant.estimatedCost.low > 0);
    const giantChat = await ok(await request("/api/clara/chat", "POST", { message: "Revisa el inventario.", inventory: [giantItem],
      originCity: origin, originCountry: "MX", language: "es" }, null));
    assert.ok(giantChat.estimatedCost.low > 0);
    assert.equal(giantChat.truckRecommendation.sizeConstraint.preliminary, true);

    // Partial save: the server-side check uses the same rule for the saved amount.
    const partialInput = { quoteSessionId: "qs_size_partial_session_0001", fromAddress: origin, toAddress: "Destino de prueba",
      homeSize: "medium", contactEmail: "size-partial@example.test", contactName: "Synthetic client",
      moveAvailabilityStart: "2035-02-01", moveAvailabilityEnd: "2035-02-03", preferredMoveDates: ["2035-02-02"], blockedMoveDates: [],
      inventoryItems: [sofa, chairs].map(({ itemName: _n, weight: _w, volume: _v, ...item }) => item) };
    const created = (await ok(await request("/api/quotes/partial", "POST", partialInput, null))).quote;
    await ok(await request("/api/quotes/partial", "POST", { ...partialInput, id: created.id }, null));
    const partialSaved = (await storage.getQuote(created.id))!;
    assert.equal(Number(partialSaved.estimatedCost), 2000, "a 0.75 Ton-only amount (1000) would ignore the sofa's size");

    // Clara chat never suggests a fleet the saved quote would reject.
    const chat = await ok(await request("/api/clara/chat", "POST", { message: "Revisa el inventario.", inventory: [sofa, chairs],
      originCity: origin, originCountry: "MX", language: "es" }, null));
    assert.equal(chat.truckRecommendation.recommendedTruck, "1x 1.5 Ton");
    assert.deepEqual(sizeDriverLines(chat.truckRecommendation.sizeConstraint), ["Se requiere camión de 1.5 Ton por: Sofá grande (largo)"]);

    // Hidden overrides must never affect public/assisted estimates or Clara additions.
    const hidden = { ...sofa, estimatedWeightKg: 999, estimatedVolumeM3: .0001 };
    for (const actor of [null, "root"]) {
      const clean = await estimate([sofa, chairs], actor);
      const dirty = await estimate([hidden, { ...chairs, estimatedWeightKg: 200, estimatedVolumeM3: .0001 }], actor);
      assert.equal(dirty.truckRecommendation.totalWeightKg, 100);
      assert.equal(dirty.truckRecommendation.totalVolumeM3, 2.3);
      assert.deepEqual(dirty.estimatedCost, clean.estimatedCost);
    }
    additions = [hidden];
    const added = await ok(await request("/api/clara/chat", "POST", { message: "Agrega un sofá grande.",
      inventory: [chairs], originCity: origin, originCountry: "MX", language: "es" }, null));
    additions = [];
    assert.equal(added.newItems[0].estimatedWeightKg, undefined);
    assert.equal(added.newItems[0].estimatedVolumeM3, undefined);
    assert.equal(added.truckRecommendation.totalWeightKg, 100);
    assert.equal(added.truckRecommendation.totalVolumeM3, 2.3);
    const mixedEdits = [{ ...hidden, quantity: 2 }, { ...chairs, quantity: 3 }];
    const beforeSave = await estimate(mixedEdits);
    const editedSaved = (await ok(await request("/api/quotes/partial", "POST", { ...partialInput,
      id: created.id, inventoryItems: mixedEdits }, null))).quote;
    const reopenedRows = await storage.getInventoryByQuote(editedSaved.id);
    const reopenedEstimate = await estimate(reopenedRows);
    assert.equal(beforeSave.truckRecommendation.totalWeightKg, 175);
    assert.equal(beforeSave.truckRecommendation.totalVolumeM3, 3.6);
    assert.deepEqual(reopenedEstimate.estimatedCost, beforeSave.estimatedCost);
    assert.equal(reopenedEstimate.truckRecommendation.totalVolumeM3, beforeSave.truckRecommendation.totalVolumeM3);
    // Restore this synthetic draft for the unchanged saved-price assertions below.
    await ok(await request("/api/quotes/partial", "POST", { ...partialInput, id: created.id }, null));
    const missing = await request("/api/quotes/calculate-estimate", "POST", {
      items: [{ ...chairs, category: "missing", estimatedWeightKg: 1, estimatedVolumeM3: .001 }],
      fromAddress: origin, toAddress: "Destino de prueba", originCity: origin }, null);
    assert.equal(missing.status, 409);
    assert.equal((await missing.json()).code, "ESTIMATE_LOAD_UNAVAILABLE");
    const noCategoryChat = await ok(await request("/api/clara/chat", "POST", { message: "Revisa el inventario.",
      inventory: [{ ...chairs, category: "missing", estimatedWeightKg: 1, estimatedVolumeM3: .001 }],
      originCity: origin, originCountry: "MX", language: "es" }, null));
    assert.equal(noCategoryChat.estimatedCost, null);
    assert.equal(noCategoryChat.truckRecommendation, null);
    assert.equal(noCategoryChat.estimateUnavailable.code, "ESTIMATE_LOAD_UNAVAILABLE");
    // The reuse fingerprint includes current category values, not just the visible inventory.
    await db.update(inventoryCategories).set({ avgVolumeM3: ".3", avgWeightKg: "6" }).where(eq(inventoryCategories.key, "chairs"));
    const changedCatalog = await estimate([chairs]);
    assert.equal(changedCatalog.truckRecommendation.totalWeightKg, 24);
    assert.equal(changedCatalog.truckRecommendation.totalVolumeM3, 1.2);
    await db.update(inventoryCategories).set({ avgVolumeM3: ".2", avgWeightKg: "5" }).where(eq(inventoryCategories.key, "chairs"));
    const invalidSave = await request("/api/quotes/partial", "POST", { ...partialInput, id: created.id,
      inventoryItems: [{ ...chairs, category: "missing" }], estimatedCost: 123, estimatedCostHigh: 456 }, null);
    assert.equal(invalidSave.status, 409);
    assert.equal((await invalidSave.json()).code, "ESTIMATE_LOAD_UNAVAILABLE");
    assert.equal((await storage.getQuote(created.id))!.estimatedCost, null);
    await ok(await request("/api/quotes/partial", "POST", { ...partialInput, id: created.id }, null));

    // Inventory-editor recalculation: weight, usable volume and size together.
    const [draft] = await db.insert(quotes).values({ isPartial: true, quoteSessionId: "qs_size_legacy", fromAddress: origin,
      toAddress: "Destino de prueba", homeSize: "medium", serviceMode: "general_point_to_point", createdByAdminId: root.id,
      quoteOrigin: "assisted", userId: root.id }).returning();
    // 14 boxes: 140 kg (0.75 Ton by weight) but 7 m³ > 5.95 usable m³, so volume needs the 1.5 Ton.
    const [boxes] = await db.insert(inventoryItems).values({ quoteId: draft.id, itemName: "Cajas", category: "boxes", quantity: 14 }).returning();
    const byVolume = await ok(await request(`/api/quotes/${draft.id}/recalculate`, "POST", {}));
    assert.equal(byVolume.truckRecommendation.recommendedTruck, "1.5 Ton");
    assert.equal(byVolume.truckRecommendation.totalVolumeM3, 7);
    assert.equal(byVolume.truckRecommendation.totalWeightKg, 140);
    const persistedLoad = await estimate(await storage.getInventoryByQuote(draft.id));
    assert.equal(persistedLoad.truckRecommendation.totalVolumeM3, byVolume.truckRecommendation.totalVolumeM3);
    assert.equal(byVolume.truckRecommendation.sizeConstraint, undefined);
    await db.update(inventoryItems).set({ quantity: 1 }).where(eq(inventoryItems.id, boxes.id));
    const [legacySofa] = await db.insert(inventoryItems).values({ quoteId: draft.id, itemName: "Sofá grande", category: "sofas_large", quantity: 1 }).returning();
    const bySize = await ok(await request(`/api/quotes/${draft.id}/recalculate`, "POST", {}));
    assert.equal(bySize.truckRecommendation.recommendedTruck, "1.5 Ton");
    assert.deepEqual(sizeDriverLines(bySize.truckRecommendation.sizeConstraint), ["Se requiere camión de 1.5 Ton por: Sofá grande (largo)"]);
    const activity = await storage.getQuoteActivityLog(draft.id);
    const recalcLog = activity.find((entry: any) => entry.actionType === "quote.estimate_recalculated" && entry.metadata?.sizeConstraint);
    assert.equal((recalcLog as any)?.metadata.methodology, LEGACY_RECALC_METHODOLOGY);
    // Staff-measured real size (2.2 m) fits the 0.75 Ton: the measurement overrides the category estimate.
    await db.update(inventoryItems).set({ measuredLengthM: "2.20", measuredWidthM: "0.90", measuredHeightM: "0.80" })
      .where(eq(inventoryItems.id, legacySofa.id));
    const measured = await ok(await request(`/api/quotes/${draft.id}/recalculate`, "POST", {}));
    assert.equal(measured.truckRecommendation.recommendedTruck, "0.75 Ton");
    assert.equal(measured.truckRecommendation.sizeConstraint, undefined);
    assert.equal(measured.truckRecommendation.totalWeightKg, 90, "staff size affects fit, not configured weight");
    assert.equal(measured.truckRecommendation.totalVolumeM3, 2, "staff size affects fit, not configured volume");

    // En revisión: staff save real measurements through the authorised review workspace.
    const [reviewed] = await db.insert(quotes).values({ fromAddress: "Origin test address", toAddress: "Destination test address",
      homeSize: "medium", serviceMode: "general_point_to_point", workflowMode: "dispatch", isPartial: false,
      createdByAdminId: root.id, quoteReviewVersion: 0, finalReview: { preparationDraft: cityAppointmentFixture } })
      .returning().catch((error: any) => { throw error.cause || error; });
    await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, reviewed.id));
    const [reviewSofa] = await db.insert(inventoryItems).values({ quoteId: reviewed.id, itemName: "Sofá grande", category: "sofas_large", quantity: 1 }).returning();
    await seedChangedEstimateEvidence(db, (await db.query.quotes.findFirst({ where: eq(quotes.id, reviewed.id) }))!);
    const recalc = async (version: number) => {
      const result = await recalculateReviewedQuoteEstimate({ quoteId: reviewed.id, expectedReviewVersion: version, actorId: root.id });
      return (result.quote.finalReview as any).calculation;
    };
    const first = await recalc(0);
    assert.equal(first.metrics.recommendedTruck, "1.5 Ton");
    assert.equal(first.pricingProvenance.methodology, REVIEW_RECALC_METHODOLOGY);
    assert.deepEqual(sizeDriverLines(first.metrics.sizeConstraint), ["Se requiere camión de 1.5 Ton por: Sofá grande (largo)"]);
    assert.ok(first.inputs.totalVolumeM3 > 0);
    assert.equal(first.inputs.totalWeightKg, 80);
    assert.equal(first.inputs.totalVolumeM3, 1.5);
    assert.equal(first.inputs.loadMethodology, "configured-category-load-v2");
    assert.equal(first.result.low, Math.round(2000 * 0.9));

    const workspace = `/api/admin/quotes/${reviewed.id}/review-workspace`;
    const rejected = await request(workspace, "PATCH", { expectedReviewVersion: 1, inventoryItems: [{ id: reviewSofa.id,
      itemName: "Sofá grande", category: "sofas_large", room: null, quantity: 1, notes: null, measuredLengthM: "-1" }] });
    assert.equal(rejected.status, 400, await rejected.clone().text());
    await ok(await request(workspace, "PATCH", { expectedReviewVersion: 1, inventoryItems: [{ id: reviewSofa.id,
      itemName: "Sofá grande", category: "sofas_large", room: null, quantity: 1, notes: null,
      measuredLengthM: "2.2", measuredWidthM: "0.9", measuredHeightM: "0.8" }] }));
    const [savedSofa] = await db.select().from(inventoryItems).where(eq(inventoryItems.quoteId, reviewed.id));
    assert.deepEqual([savedSofa.measuredLengthM, savedSofa.measuredWidthM, savedSofa.measuredHeightM].map(Number), [2.2, 0.9, 0.8]);
    const afterSave = (await storage.getQuote(reviewed.id))!;
    const second = await recalc(afterSave.quoteReviewVersion!);
    assert.equal(second.metrics.recommendedTruck, "0.75 Ton", "the next recalculation uses the real measurement");
    assert.equal(second.metrics.sizeConstraint, undefined);
    // Omitting measurement keys keeps them; null clears them.
    const keepVersion = (await storage.getQuote(reviewed.id))!.quoteReviewVersion!;
    await ok(await request(workspace, "PATCH", { expectedReviewVersion: keepVersion, inventoryItems: [{ id: savedSofa.id,
      itemName: "Sofá grande", category: "sofas_large", room: null, quantity: 2, notes: null }] }));
    assert.equal(Number((await db.select().from(inventoryItems).where(eq(inventoryItems.quoteId, reviewed.id)))[0].measuredLengthM), 2.2);
    await ok(await request(workspace, "PATCH", { expectedReviewVersion: keepVersion + 1, inventoryItems: [{ id: savedSofa.id,
      itemName: "Sofá grande", category: "sofas_large", room: null, quantity: 2, notes: null,
      measuredLengthM: null, measuredWidthM: null, measuredHeightM: null }] }));
    assert.equal((await db.select().from(inventoryItems).where(eq(inventoryItems.quoteId, reviewed.id)))[0].measuredLengthM, null);

    // Complementary trucks: with a 1.0 × 1.0 m door on the 2.5 Ton, a 3.4 m pole
    // fits only the 2.5 Ton and a 1.2 m safe only the smaller trucks. Every
    // path must use a mixed fleet, never the largest truck alone, and must not
    // flag either item as oversized.
    await db.update(truckTypes).set({ doorWidthM: "1.00", doorHeightM: "1.00" }).where(eq(truckTypes.name, "2.5 Ton"));
    const pole = { name: "Poste", itemName: "Poste", category: "poles", quantity: 1, weight: 20, volume: 0.3 };
    const safe = { name: "Caja fuerte", itemName: "Caja fuerte", category: "safes", quantity: 1, weight: 150, volume: 1.7 };
    const mixedEstimate = await estimate([pole, safe]);
    assert.match(mixedEstimate.truckRecommendation.recommendedTruck, /2\.5 Ton/);
    assert.match(mixedEstimate.truckRecommendation.recommendedTruck, /(0\.75|1\.5) Ton/);
    assert.deepEqual(mixedEstimate.truckRecommendation.sizeConstraint?.oversized ?? [], []);
    const mixedChat = await ok(await request("/api/clara/chat", "POST", { message: "Revisa el inventario.", inventory: [pole, safe],
      originCity: origin, originCountry: "MX", language: "es" }, null));
    assert.match(mixedChat.truckRecommendation.recommendedTruck, /2\.5 Ton/);
    assert.match(mixedChat.truckRecommendation.recommendedTruck, /(0\.75|1\.5) Ton/);
    // A search bound is not an impossible move. Continue calculating an
    // authoritative mixed fleet instead of suppressing the customer's estimate.
    const hugeBoxes = { name: "Cajas", itemName: "Cajas", category: "boxes", quantity: 6200, weight: 10, volume: 0.5 };
    const infeasible = await request("/api/clara/chat", "POST", { message: "Revisa el inventario.", inventory: [pole, safe, hugeBoxes],
      originCity: origin, originCountry: "MX", language: "es" }, null);
    const infeasibleBody = await ok(infeasible);
    assert.ok(infeasibleBody.truckRecommendation.truckCount > 200);
    assert.ok(infeasibleBody.estimatedCost.low > 0);
    assert.match(infeasibleBody.truckRecommendation.recommendedTruck, /2\.5 Ton/);
    assert.match(infeasibleBody.truckRecommendation.recommendedTruck, /(0\.75|1\.5) Ton/);
    // Saved amounts are never recalculated retroactively by later edits elsewhere
    // (truck door change, other quotes' recalculations).
    assert.equal(Number((await storage.getQuote(created.id))!.estimatedCost), 2000);
    // Partial save also prices the large inventory; never retain a caller's
    // unverified price merely because the ordinary search bound was exceeded.
    const infeasibleSave = await request("/api/quotes/partial", "POST", { ...partialInput, id: created.id,
      quoteSessionId: partialInput.quoteSessionId, estimatedCost: 999, estimatedCostHigh: 1299,
      // Every ordinary candidate misses a required truck; a size-valid cover
      // exceeds the ordinary search bound.
      inventoryItems: [pole, safe, { ...hugeBoxes, quantity: 6108 }].map(({ itemName: _n, weight: _w, volume: _v, ...item }) => ({ ...item, room: "sala" })) }, null);
    await ok(infeasibleSave);
    const afterInfeasible = (await storage.getQuote(created.id))!;
    assert.ok(Number(afterInfeasible.estimatedCost) > 999, "the server saves a calculated price");
    assert.ok(Number(afterInfeasible.estimatedCostHigh) >= Number(afterInfeasible.estimatedCost));
    const savedRows = await db.select().from(inventoryItems).where(eq(inventoryItems.quoteId, created.id));
    assert.deepEqual(savedRows.map(row => row.category).sort(), ["boxes", "poles", "safes"]);
    const [mixedDraft] = await db.insert(quotes).values({ isPartial: true, quoteSessionId: "qs_size_mixed", fromAddress: origin,
      toAddress: "Destino de prueba", homeSize: "medium", serviceMode: "general_point_to_point", createdByAdminId: root.id,
      quoteOrigin: "assisted", userId: root.id }).returning();
    await db.insert(inventoryItems).values([
      { quoteId: mixedDraft.id, itemName: "Poste", category: "poles", quantity: 1 },
      { quoteId: mixedDraft.id, itemName: "Caja fuerte", category: "safes", quantity: 1 }]);
    const mixedLegacy = await ok(await request(`/api/quotes/${mixedDraft.id}/recalculate`, "POST", {}));
    assert.equal(mixedLegacy.truckRecommendation.recommendedTruck, "1x 0.75 Ton + 1x 2.5 Ton");
    assert.equal(mixedLegacy.truckRecommendation.truckCount, 2);
    // Base rates of both trucks; labour keeps this path's existing default (a 0 hourly rate falls back to 200 × 3 h).
    assert.equal(mixedLegacy.estimate.low, Math.round((1000 + 3000 + 200 * 3) * 0.9));
    assert.deepEqual(mixedLegacy.truckRecommendation.sizeConstraint?.oversized ?? [], []);
    const [mixedReview] = await db.insert(quotes).values({ fromAddress: "Origin test address", toAddress: "Destination test address",
      homeSize: "medium", serviceMode: "general_point_to_point", workflowMode: "dispatch", isPartial: false,
      createdByAdminId: root.id, quoteReviewVersion: 0, finalReview: { preparationDraft: cityAppointmentFixture } }).returning();
    await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, mixedReview.id));
    await db.insert(inventoryItems).values([
      { quoteId: mixedReview.id, itemName: "Poste", category: "poles", quantity: 1 },
      { quoteId: mixedReview.id, itemName: "Caja fuerte", category: "safes", quantity: 1 }]);
    await seedChangedEstimateEvidence(db, (await db.query.quotes.findFirst({ where: eq(quotes.id, mixedReview.id) }))!);
    const mixedCalc = ((await recalculateReviewedQuoteEstimate({ quoteId: mixedReview.id, expectedReviewVersion: 0, actorId: root.id }))
      .quote.finalReview as any).calculation;
    assert.equal(mixedCalc.metrics.recommendedTruck, "1x 0.75 Ton + 1x 2.5 Ton");
    assert.equal(mixedCalc.metrics.truckCount, 2);
    assert.equal(mixedCalc.result.low, Math.round((1000 + 3000) * 0.9));
    assert.deepEqual(mixedCalc.metrics.sizeConstraint?.oversized ?? [], []);
    // Both staff recalculations still return prices for an item that fits
    // nowhere, retain the preliminary flag and require fresh scope review.
    await db.update(inventoryItems).set({ itemName: "Escultura", category: "sculptures" })
      .where(eq(inventoryItems.quoteId, mixedDraft.id));
    const giantLegacy = await ok(await request(`/api/quotes/${mixedDraft.id}/recalculate`, "POST", {}));
    assert.ok(giantLegacy.estimate.low > 0);
    assert.equal(giantLegacy.truckRecommendation.sizeConstraint.preliminary, true);
    await db.update(inventoryItems).set({ itemName: "Escultura", category: "sculptures" })
      .where(eq(inventoryItems.quoteId, mixedReview.id));
    const beforeGiant = (await storage.getQuote(mixedReview.id))!;
    await db.update(quotes).set({ finalReview: { ...beforeGiant.finalReview,
      checks: { inventory: { fingerprint: "previous" }, scope: { fingerprint: "previous" } } } as any })
      .where(eq(quotes.id, mixedReview.id));
    const giantReviewed = (await recalculateReviewedQuoteEstimate({ quoteId: mixedReview.id,
      expectedReviewVersion: beforeGiant.quoteReviewVersion!, actorId: root.id })).quote;
    assert.ok(Number(giantReviewed.estimatedCost) > 0);
    assert.equal((giantReviewed.finalReview as any).calculation.metrics.sizeConstraint.preliminary, true);
    assert.equal((giantReviewed.finalReview as any).checks.inventory, undefined);
    assert.equal((giantReviewed.finalReview as any).checks.scope, undefined);
    // Save-time fallback persists both the standard estimate and its warning.
    await ok(await request("/api/quotes/partial", "POST", { ...partialInput, id: created.id,
      inventoryItems: [{ itemName: "Escultura", name: "Escultura", category: "sculptures", room: "sala", quantity: 1 }] }, null));
    const fallbackSaved = (await storage.getQuote(created.id))!;
    assert.ok(Number(fallbackSaved.estimatedCost) > 0);
    const fallbackLogs = await storage.getCalculationLogsBySessionId(partialInput.quoteSessionId);
    assert.ok(fallbackLogs.some((log: any) => log.details?.linkedQuoteId === created.id &&
      log.details?.result?.sizeConstraint?.preliminary === true));

  } finally {
    transport.mock.restore();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closePricingDatabase(); await closeQuoteDatabase(); await closeAccountDatabase(); await pool.end();
  }
});
