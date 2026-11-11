import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { addOns, ancillaryServiceConfig, quotes, users, userRoles, adminPermissions, inventoryItems, quoteAddOns, quoteOfferRevisions, truckTypes, cityTruckPricing, services, quoteServices } from "@shared/schema";
import { ancillaryCatalog, ancillaryReviewCatalog, resolveAncillarySelection, saveAncillaryConfiguration, persistAncillaryLinks, ancillaryReviewContext, validateAncillarySubmission } from "./ancillaryServices";
import { fallbackAncillaryServices } from "@shared/ancillaryServices";
import { prepareFinalOffer, saveFinalReview, finalReviewContext, assertFinalOfferCurrent, sendFinalOffer } from "./finalOffers";
import { recalculateReviewedQuoteEstimate } from "./serviceOperations";
import { seedChangedEstimateEvidence } from "../testSupport/estimateEvidenceFixture";
import { storage } from "../storage";
import { ancillaryReadiness } from "./ancillaryReadiness";

import { cityAppointmentFixture, seedCityTimeFixture } from "../testSupport/cityTimeFixture";
before(async () => {
  await seedCityTimeFixture(pool);
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
});
after(() => pool.end());
let actor: string;
const configBody = (s: any, patch: any = {}) => {
  const { id, version, ...config } = s;
  return { ...config, expectedVersion: version, ...patch };
};
test("additive rollout, atomic capture, permissions boundary, money and frozen historical offers", { timeout: 120000 }, async t => {
  const [a] = await db.insert(users).values({ email: `ancillary-${crypto.randomUUID()}@example.test`, userType: "admin" }).returning();
  actor = a.id;
  await db.insert(userRoles).values({ userId: actor, role: "admin" });
  await db.insert(adminPermissions).values({ userId: actor, isSuperAdmin: true, canManageQuotes: true, canManageSettings: true });
  const get = async (id: string) => (await ancillaryCatalog()).addOns.find(s => s.id === id)!;
  const update = async (id: string, patch: any) => saveAncillaryConfiguration(id, configBody(await get(id), patch), actor);
  let fixed: any, staff: any, percent: any, itemCatalog: any;
  await t.test("missing optional capability does not block legacy quote reads/capture", async () => {
    assert.equal((await ancillaryCatalog()).ready, false);
    const diagnostics = await ancillaryReadiness(db);
    assert.equal(diagnostics.ready, false);
    assert.ok(diagnostics.missingRequirements.includes("canonical configuration: ancillary-insurance"));
    await assert.rejects(db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: ["ancillary-disassembly-packing"] })), /Inactive/);
    const patch: any = await db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [] }));
    assert.equal(patch.needsPacking, false);
    assert.deepEqual(patch.finalReview.ancillarySelections, []);
    await assert.rejects(saveAncillaryConfiguration(null, configBody(fallbackAncillaryServices()[0]), actor), /rollout|legacy identities/);
  });
  await t.test("reviewed migration retries preserve old sample prices and configured prices", async () => {
    const [sample] = await db.insert(addOns).values({ name: "Not a translated identity", description: "Seed sample", price: "50.00" }).returning();
    const migration = await readFile("migrations/0025_ancillary_service_config.sql", "utf8");
    await pool.query(migration);
    await pool.query(migration);
    await pool.query(await readFile("migrations/0026_simplified_ancillary_services.sql", "utf8"));
    const readiness = await ancillaryReadiness(db);
    assert.equal(readiness.ready, true);
    assert.ok(readiness.potentialDuplicateLegacyIds.includes(sample.id));
    const legacy = await get(sample.id);
    assert.equal(legacy.pricingMode, "review");
    assert.equal(legacy.fixedAmount, null);
    assert.equal(legacy.customerVisible, false);
    assert.equal((await db.query.addOns.findFirst({ where: eq(addOns.id, sample.id) }))!.price, "50.00");
    fixed = await update("ancillary-boxes", { pricingMode: "fixed", fixedAmount: "125.10", active: true, customerVisible: true });
    await update("ancillary-insurance", { pricingMode: "fixed", fixedAmount: "0.20", active: true, customerVisible: true });
    await pool.query(migration);
    assert.equal((await get(fixed.id)).fixedAmount, "125.10");
    staff = await saveAncillaryConfiguration(null, {
      identity: "staff-special", name: "Staff scope", nameEs: "Alcance interno", description: "Staff only",
      descriptionEs: "Solo personal", active: true, customerVisible: false, sortOrder: 8,
      pricingMode: "fixed", currency: "MXN", fixedAmount: "49.98", legacyFlag: null,
    }, actor);
    const transition = await readFile("migrations/0026_simplified_ancillary_services.sql", "utf8");
    const before = await db.select().from(ancillaryServiceConfig);
    await pool.query(transition);
    assert.deepEqual(await db.select().from(ancillaryServiceConfig), before, "transition retry does not reset prices, names, visibility, versions or custom services");
    assert.deepEqual((await ancillaryCatalog()).addOns.filter(s => s.active && s.customerVisible).map(s => s.nameEs),
       ["Seguro adicional", "Cajas"]);
    await assert.rejects(update("ancillary-packing", { active: true }), /Historical/);
  });
  await t.test("versioned catalog edits serialize and reject stale writers", async () => {
    const body = configBody(await get(fixed.id), { sortOrder: 2 });
    const writes = await Promise.allSettled([saveAncillaryConfiguration(fixed.id, body, actor), saveAncillaryConfiguration(fixed.id, body, actor)]);
    assert.equal(writes.filter(x => x.status === "fulfilled").length, 1);
    await assert.rejects(update(fixed.id, { fixedAmount: "1.234" }));
  });
  await t.test("readiness identifies exact mapping conflicts without modifying data", async () => {
    const [sample] = await db.insert(addOns).values({ name: "Not an identity", description: "Unclassified" }).returning();
    const original = await get("ancillary-insurance");
    const boxes = await get("ancillary-boxes");
    // Strip expectedVersion because configuration validation is strict.
    const { expectedVersion: _a, ...a } = configBody(original, { legacyAliases: [sample.id] });
    const { expectedVersion: _b, ...b } = configBody(boxes, { legacyAliases: [sample.id] });
    await db.update(ancillaryServiceConfig).set({ configuration: a }).where(eq(ancillaryServiceConfig.id, original.id));
    await db.update(ancillaryServiceConfig).set({ configuration: b }).where(eq(ancillaryServiceConfig.id, boxes.id));
    const diagnostic = await ancillaryReadiness(db);
    assert.equal(diagnostic.ready, false);
    assert.deepEqual(diagnostic.aliasConflicts, [sample.id]);
    await assert.rejects(ancillaryCatalog(), /Conflicting/);
    const { expectedVersion: _c, ...c } = configBody(original);
    const { expectedVersion: _d, ...d } = configBody(boxes);
    await db.update(ancillaryServiceConfig).set({ configuration: c }).where(eq(ancillaryServiceConfig.id, original.id));
    await db.update(ancillaryServiceConfig).set({ configuration: d }).where(eq(ancillaryServiceConfig.id, boxes.id));
  });
  let q: any;
  await t.test("atomic draft scope deduplicates flags and catalog and rejects staff-only/intake tampering", async () => {
    q = await storage.createQuote({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "medium", isPartial: true,
      needsBox: true, addOnIds: [fixed.id, fixed.id, "ancillary-insurance"] }, { deferEligibility: true });
    assert.equal(q.finalReview.ancillarySelections.length, 2);
    assert.equal(q.needsBox, true);
    assert.equal((await db.select().from(quoteAddOns).where(eq(quoteAddOns.quoteId, q.id))).length, 2);
    await assert.rejects(storage.updateQuote(q.id, { addOnIds: [staff.id], needsInsurance: false }), /authorized sales review/);
    assert.equal((await storage.getQuote(q.id))!.needsInsurance, true, "failed selections roll back flag changes");
    const patch: any = await db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [staff.id] }, q, true));
    assert.equal(patch.finalReview.ancillarySelections[0].id, staff.id);
    await assert.rejects(storage.updateQuote(q.id, { addOnIds: ["nonexistent"] }), /unavailable/);
    await update(fixed.id, { currency: "USD" });
    await assert.rejects(storage.updateQuote(q.id, { addOnIds: [fixed.id] }), /different currency/);
    await update(fixed.id, { currency: "MXN" });
  });
  await t.test("inactive retained requests require explicit authorized reconfirmation or removal", async () => {
    await update(fixed.id, { active: false });
    await assert.rejects(storage.updateQuote(q.id, { addOnIds: [fixed.id] }), /Inactive/);
    await assert.rejects(db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [fixed.id] }, q, true)), /Inactive/);
    const patch: any = await db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [fixed.id] }, q, true, [fixed.id]));
    assert.equal(patch.finalReview.ancillarySelections[0].unavailable, true);
    const [other] = await db.insert(quotes).values({ fromAddress: "Other origin", toAddress: "Other destination", homeSize: "medium", serviceMode: "general_point_to_point" }).returning();
    await assert.rejects(db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [fixed.id] }, other, true, [fixed.id])), /Inactive/);
    await storage.updateQuote(q.id, { addOnIds: ["ancillary-insurance"] });
    assert.equal((await storage.getQuote(q.id))!.needsBox, false);
    await update(fixed.id, { active: true });
  });
  await t.test("explicit alias mapping deduplicates legacy flags/catalog without name guessing or rewriting quotes", async () => {
    const [alias] = await db.insert(addOns).values({ name: "Arbitrary reviewed alias", description: "Old request", price: "50" }).returning();
    const { expectedVersion: _version, ...mappingConfig } = configBody(await get("ancillary-insurance"));
    await db.update(ancillaryServiceConfig).set({ configuration: { ...mappingConfig, legacyAliases: [alias.id] } as any })
      .where(eq(ancillaryServiceConfig.id, "ancillary-insurance"));
    await db.insert(quoteAddOns).values({ quoteId: q.id, addOnId: alias.id });
    const scope = await db.transaction(tx => ancillaryReviewContext(tx, q));
    assert.equal(scope.selected.filter(s => s.identity === "insurance").length, 1);
    assert.equal((await db.select().from(quoteAddOns).where(eq(quoteAddOns.quoteId, q.id))).length, 2, "read never rewrites historical links");
    const directory = await mkdtemp(join(tmpdir(), "ancillary-mapping-preview-"));
    try {
      const [nextAlias] = await db.insert(addOns).values({ name: "Exact ID pending approval", description: "Sample", price: "222" }).returning();
      const file = join(directory, "mapping.json");
      await writeFile(file, JSON.stringify({ insurance: [nextAlias.id] }));
      const before = await db.select().from(ancillaryServiceConfig);
      const preview = execFileSync(process.execPath, ["--import", "tsx", "scripts/preview-ancillary-mapping.ts", file], { encoding: "utf8" });
      assert.match(preview, /PREVIEW ONLY/);
      assert.ok(preview.includes(alias.id) && preview.includes(nextAlias.id));
      assert.match(preview, /No aliases are removed/);
      assert.match(preview, /Mapping target changed or migration missing/);
      assert.deepEqual(await db.select().from(ancillaryServiceConfig), before, "preview never applies aliases or touches versions");
      await writeFile(file, JSON.stringify({ boxes: [alias.id] }));
      assert.throws(() => execFileSync(process.execPath, ["--import", "tsx", "scripts/preview-ancillary-mapping.ts", file], { encoding: "utf8", stdio: "pipe" }), /Command failed/);
    } finally { await rm(directory, { recursive: true, force: true }); }
    await storage.updateQuote(q.id, { addOnIds: ["ancillary-insurance", fixed.id] });
  });
  await t.test("catalog quantities persist atomically, reject tampering and stale items, and explicit empty selections win", async () => {
    percent = await saveAncillaryConfiguration(null, {
      ...configBody(fallbackAncillaryServices()[0]), identity: "percentage-test", legacyFlag: null,
      pricingMode: "percentage", percentageRate: "2.5",
    }, actor);
    itemCatalog = await saveAncillaryConfiguration(null, {
      ...configBody(fallbackAncillaryServices()[1]), identity: "catalog-test", legacyFlag: null,
      pricingMode: "catalog", items: [
        { id: "s", name: "Small", nameEs: "Chica", unitPrice: "0.10", active: true },
        { id: "l", name: "Large", nameEs: "Grande", unitPrice: "12.34", active: true },
      ],
    }, actor);
    let draft = await storage.createQuote({ fromAddress: "Quantity origin", toAddress: "Quantity destination", homeSize: "small", isPartial: true,
      addOnIds: [itemCatalog.id], addOnQuantities: { [itemCatalog.id]: { s: 3, l: 2 } } }, { deferEligibility: true });
    const quantities = () => (draft.finalReview as any).ancillarySelections[0]?.itemQuantities;
    assert.deepEqual(quantities(), { s: 3, l: 2 });
    draft = (await storage.getQuote(draft.id))!;
    assert.deepEqual(quantities(), { s: 3, l: 2 });
    for (const invalid of [{ x: 1 }, { s: -1 }, { s: 1.5 }, { s: 10000 }, { s: "2" }])
      await assert.rejects(storage.updateQuote(draft.id, { addOnQuantities: { [itemCatalog.id]: invalid as any } }));
    assert.deepEqual((await storage.getQuote(draft.id))!.finalReview!.ancillarySelections[0].itemQuantities, { s: 3, l: 2 });
    await assert.rejects(storage.updateQuote(draft.id, { addOnQuantities: { forged: { s: 1 } } }), /Unexpected/);
    await assert.rejects(storage.updateQuote(draft.id, { addOnIds: [percent.id], addOnQuantities: { [percent.id]: { s: 1 } } }), /Only catalog/);
    itemCatalog = await update(itemCatalog.id, { items: itemCatalog.items.map((i: any) => ({ ...i, active: i.id !== "l" })) });
    await assert.rejects(db.transaction(tx => validateAncillarySubmission(tx, draft)), /available catalog/);
    await assert.rejects(storage.updateQuote(draft.id, { addOnIds: [itemCatalog.id] }), /unavailable/);
    itemCatalog = await update(itemCatalog.id, { items: itemCatalog.items.map((i: any) => ({ ...i, active: true })) });
    draft = await storage.updateQuote(draft.id, { addOnIds: [], addOnQuantities: {} });
    assert.deepEqual(draft.finalReview!.ancillarySelections, []);
    assert.equal((await db.transaction(tx => ancillaryReviewContext(tx, { ...draft, needsBox: true }))).selected.length, 0);
    draft = await storage.updateQuote(draft.id, { addOnIds: [itemCatalog.id] });
    assert.deepEqual(quantities(), {}, "reselecting does not restore removed quantities");
    await assert.rejects(db.transaction(tx => validateAncillarySubmission(tx, draft)), /Select available/);
    draft = await storage.updateQuote(draft.id, { addOnQuantities: { [itemCatalog.id]: { s: 2 } } });
    await db.transaction(tx => validateAncillarySubmission(tx, draft));
    await update(percent.id, { currency: "USD" });
    await assert.rejects(storage.updateQuote(draft.id, { addOnIds: [percent.id], addOnQuantities: {} }), /different currency/);
    percent = await update(percent.id, { currency: "MXN" });
    q = await storage.updateQuote(q.id, { addOnIds: ["ancillary-insurance", fixed.id, percent.id, itemCatalog.id],
      addOnQuantities: { [itemCatalog.id]: { s: 3, l: 2 } } });
  });
  await t.test("review choices use stored active configuration and retain unavailable exact-ID evidence separately", async () => {
    let service = await saveAncillaryConfiguration(null, {
      identity: "review-live-choice", name: "Live service", nameEs: "Servicio vigente",
      description: "Configured English", descriptionEs: "Descripción configurada", active: true,
      customerVisible: false, sortOrder: 99, pricingMode: "fixed", currency: "MXN",
      fixedAmount: "37.25", legacyFlag: null,
    }, actor);
    const draft = await storage.createQuote({ fromAddress: "Review origin", toAddress: "Review destination",
      homeSize: "small", isPartial: true, addOnIds: [] }, { deferEligibility: true });
    const project = (quote = draft) => db.transaction(tx => ancillaryReviewCatalog(tx, quote));
    let projection = await project();
    assert.ok(projection.addOns.some(s => s.id === service.id && s.nameEs === "Servicio vigente" && s.priceReady));
    assert.ok(!projection.addOns.some(s => s.retired || !s.active));
    assert.ok(!projection.addOns.some(s => s.id === "ancillary-arranging" && s.priceReady),
      "Stored activation without pricing does not become a priced choice");
    service = await update(service.id, { name: "Renamed service", nameEs: "Servicio renombrado", sortOrder: 0, fixedAmount: "48.50" });
    projection = await project();
    assert.ok(projection.addOns.findIndex(s => s.id === service.id) < projection.addOns.length - 1);
    assert.equal(projection.addOns.find(s => s.id === service.id)?.fixedAmount, "48.50");
    assert.equal(projection.addOns.find(s => s.id === service.id)?.descriptionEs, "Descripción configurada");
    const patch: any = await db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [service.id] }, draft, true));
    const selectedQuote = { ...draft, ...patch };
    service = await update(service.id, { active: false, name: "Do not rewrite saved name", fixedAmount: "99.00" });
    projection = await project(selectedQuote);
    assert.ok(!projection.addOns.some(s => s.id === service.id));
    assert.equal(projection.retainedSelections[0].name, "Renamed service");
    assert.equal(projection.retainedSelections[0].fixedAmount, "48.50");
    assert.equal(projection.retainedSelections[0].id, service.id);
    await assert.rejects(db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [service.id] }, draft, true, [service.id])), /Inactive/);
    const retained: any = await db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [service.id] }, selectedQuote, true, [service.id]));
    assert.equal(retained.finalReview.ancillarySelections[0].fixedAmount, "48.50");
    await db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [service.id] }, { ...selectedQuote, ...retained }, true));
    const unknown = { id: "unknown-exact-id", identity: "historical-identity", name: "Historical saved name",
      nameEs: "Nombre histórico", pricingMode: "review", fixedAmount: null, currency: "MXN", itemQuantities: { old: 2 } };
    const historical = { ...draft, needsBox: true, finalReview: { ancillarySelections: [unknown] } };
    const history = await project(historical as any);
    assert.equal(history.retainedSelections[0].id, unknown.id);
    assert.equal(history.retainedSelections[0].nameEs, unknown.nameEs);
    const kept: any = await db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [unknown.id] }, historical, true, [unknown.id]));
    assert.deepEqual(kept.finalReview.ancillarySelections[0].itemQuantities, { old: 2 });
    const removed: any = await db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [], needsBox: true }, historical, true));
    assert.deepEqual(removed.finalReview.ancillarySelections, []);
    assert.equal(removed.needsBox, false);
    assert.equal((await project({ ...historical, ...removed } as any)).retainedSelections.length, 0);
    // A configured active service can still lack price readiness; do not rewrite its activation.
    service = await update(service.id, { active: true, pricingMode: "review", fixedAmount: null });
    projection = await project();
    assert.equal(projection.addOns.find(s => s.id === service.id)?.active, true);
    assert.equal(projection.addOns.find(s => s.id === service.id)?.priceReady, false);
    await assert.rejects(db.transaction(tx => resolveAncillarySelection(tx, { addOnIds: [service.id] }, draft, true)), /unavailable/);
    // Currency and setup availability are separate from stored activation.
    assert.ok(!(await project({ ...draft, estimatedCurrency: "USD" })).addOns.some(s => s.id === service.id));
  });
  await t.test("base recalculation excludes add-ons; fixed charges included once and request-only requires explicit amount", async () => {
    const [legacyService] = await db.insert(services).values({
      name: "Previously agreed packing", nameEs: "Empaque acordado anteriormente",
      description: "Historical base scope, not a newly priced extra", active: false, basePrice: "999.99",
    }).returning();
    const [legacyLink] = await db.insert(quoteServices).values({
      quoteId: q.id, serviceId: legacyService.id, createdByAdminId: actor,
    }).returning();
    // A reviewed calculation uses configured pricing, never an invented truck.
    const [truck] = await db.insert(truckTypes).values({ name: "Synthetic ancillary truck", nameEs: "Camión sintético",
      capacityTons: "3.5", capacityKg: 3500, capacityM3: "25", baseRate: "1500",
      hourlyRate: "300", perKmRate: "10", baseServiceHours: "3" }).returning();
    await db.insert(cityTruckPricing).values({ cityId: cityAppointmentFixture.originCityId,
      truckTypeId: truck.id, baseRate: "1500", hourlyRate: "300", perKmRate: "10", baseServiceHours: "3" });
    [q] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review", isPartial: false,
      moveDate: new Date(Date.now() + 10 * 86400000), contactName: "Synthetic customer", contactEmail: "synthetic@example.test", contactPhone: "5550000000" })
      .where(eq(quotes.id, q.id)).returning();
    await db.insert(inventoryItems).values({ quoteId: q.id, itemName: "Chair", quantity: 1 });
    await seedChangedEstimateEvidence(db, q);
    const details = { originAccess: "Floor 1, elevator yes, parking reserved, entry unrestricted",
      destinationAccess: "Floor 0, elevator none, parking loading zone, entry unrestricted", agreedHours: "09:00-13:00",
      specialRequirements: "Reviewed insurance and boxes" };
    const validate = async (keys: any) => {
      q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
      await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details, preparationDraft: cityAppointmentFixture, contactOutcome: "Customer confirmed by telephone", validate: keys }, actor);
      q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    };
    await validate(["inventory", "route", "timing", "contact", "scope"]);
    await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: actor });
    const firstBase = (await storage.getQuote(q.id))!.estimatedCost;
    q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: actor });
    assert.equal((await storage.getQuote(q.id))!.estimatedCost, firstBase);
    await validate(["pricing"]);
    const offerInput = {
      ...cityAppointmentFixture,
      expectedReviewVersion: q.quoteReviewVersion, amount: "1175.28", currency: "MXN", subtotal: "1175.28",
      baseSubtotal: "1000.00", addOnAmounts: {}, taxes: "0", fees: "0",
      pricingAgreement: { baseAmount: "1000.00", maneuverAdjustment: "0", reason: "Exact base confirmed with synthetic customer during review call" },
      exclusions: "No storage rental", terms: "Explicit reviewed scope and full payment terms",
      policyVersion: "approved-commercial-v1", paymentInstructions: "Use existing approved bank instructions",
      paymentAuthorization: "Finance approved the bank instructions for this synthetic offer",
      agreedServiceStart: new Date(q.moveDate).toISOString(), serviceTimezone: "America/Mexico_City",
      deadline: new Date(Date.now() + 24 * 3600000),
    };
    await assert.rejects(prepareFinalOffer(q.id, { ...offerInput, addOnAmounts: { "ancillary-insurance": "0.20" } }, actor), /Unexpected/);
    await assert.rejects(prepareFinalOffer(q.id, { ...offerInput, subtotal: "1000", amount: "1000" }, actor), /exactly once/);
    await assert.rejects(prepareFinalOffer(q.id, { ...offerInput, currency: "USD" }, actor), /currency/);
    const offer = await prepareFinalOffer(q.id, offerInput, actor);
    assert.equal(offer.snapshot!.ancillaryBreakdown.addOnTotal, "175.28");
    assert.equal(offer.snapshot!.ancillaryBreakdown.lines.length, 4);
    assert.equal(offer.snapshot!.ancillaryBreakdown.lines.find((s: any) => s.id === percent.id).percentageBase, "1000.00");
    assert.deepEqual(offer.snapshot!.ancillaryBreakdown.lines.find((s: any) => s.id === itemCatalog.id).itemQuantities, { s: 3, l: 2 });
    const original = JSON.stringify(offer.snapshot);
    assert.deepEqual(offer.snapshot!.services, [{ id: legacyService.id, name: legacyService.name, nameEs: legacyService.nameEs }]);
    assert.ok(!offer.snapshot!.ancillaryBreakdown.lines.some((line: any) => line.id === legacyService.id),
      "Saved base services never acquire new ancillary charges");
    await sendFinalOffer(q.id, offer.id, actor, "en", (async () => ({ state: "accepted", id: "synthetic-provider-id" })) as any);
    await update(fixed.id, { active: false, fixedAmount: "999.99", name: "Changed after send" });
    await update(percent.id, { percentageRate: "99" });
    await update(itemCatalog.id, { items: itemCatalog.items.map((i: any) => ({ ...i, unitPrice: "999.99", name: "Changed frozen item" })) });
    const beforeTransition = await db.select().from(ancillaryServiceConfig);
    const evidence = JSON.parse(execFileSync(process.execPath,
      ["--import", "tsx", "scripts/preview-ancillary-transition.ts", "isolated-test-target"], { encoding: "utf8" }));
    assert.equal(evidence.mode, "PREVIEW ONLY");
    assert.equal(evidence.target, "isolated-test-target");
    assert.deepEqual(evidence.reviewedRetirementSet, ["ancillary-packing", "ancillary-unpacking"]);
    assert.ok(evidence.proposedAfter.some((s: any) => s.id === itemCatalog.id), "preview preserves administrator services");
    await pool.query(await readFile("migrations/0026_simplified_ancillary_services.sql", "utf8"));
    assert.deepEqual(await db.select().from(ancillaryServiceConfig), beforeTransition, "preview is read-only and retry preserves changed item prices and historical evidence");
    q = (await storage.getQuote(q.id))!;
    await db.transaction(tx => assertFinalOfferCurrent(tx, q, offer.id));
    const saved = await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, offer.id) });
    assert.equal(JSON.stringify(saved!.snapshot), original, "sent historical commitment remains immutable");
    assert.deepEqual(await db.select().from(quoteServices).where(eq(quoteServices.quoteId, q.id)), [legacyLink]);
    assert.equal(saved!.amount, offer.amount);
    assert.equal(saved!.deadline!.getTime(), offer.deadline!.getTime());
    const freshContext = await db.transaction(tx => finalReviewContext(tx, q));
    assert.equal(freshContext.checklist.scope, false, "new review detects changed catalog");
    await assert.rejects(storage.updateQuote(q.id, { addOnIds: [] }), /authorized versioned/);
  });
});
