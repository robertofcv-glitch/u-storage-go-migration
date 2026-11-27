import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { clerkClient } from "@clerk/express";
import { and, eq } from "drizzle-orm";
import { db, pool, inQuoteCommercialTransaction } from "./db";
import { freshLaunchState, quotes, inventoryItems, quoteActivityLog, quoteOfferRevisions, activityLogs } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { storage } from "./storage";
import { DEFAULT_AI_MODEL } from "./aiProvider";
import { renderFinalOfferPreview } from "./services/finalOffers";
import { seedCityTimeFixture, cityAppointmentFixture } from "./testSupport/cityTimeFixture";
import { seedReviewPricingFixture } from "./testSupport/reviewPricingFixture";
import { renderedRouteReview } from "./testSupport/renderedRouteReview";
import { estimateInputs } from "@shared/estimateEvidence";

test("review save, Clara proposals, stale range, deliberate calculation, audit and immutable final preview", { timeout: 120000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_review";
  process.env.SESSION_SECRET = "synthetic_review_session";
  process.env.ANTHROPIC_API_KEY = "synthetic-provider-never-networked";
  await seedCityTimeFixture(pool);
  await seedReviewPricingFixture(pool);
  await pool.query(`INSERT INTO inventory_categories
    (id,key,label_es,label_en,avg_weight_kg,avg_volume_m3)
    VALUES ('review-chair-fixture','chairs','Sillas sintéticas','Synthetic chairs',15,0.4)
    ON CONFLICT (key) DO NOTHING`);
  await pool.query(`INSERT INTO cities (id,country_id,name,timezone)
    VALUES ('review-guadalajara','city-time-country','Guadalajara','America/Mexico_City');
    INSERT INTO city_truck_pricing (city_id,truck_type_id,base_rate,hourly_rate,per_km_rate)
    VALUES ('review-guadalajara','review-fixture-truck',1700,300,10)`);
  for (const f of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql", "0072_review_entry_ownership.sql",
    "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql"])
    await pool.query(await readFile(`migrations/${f}`, "utf8"));
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: id === "root" ? INITIAL_ADMIN_EMAIL : "review-customer@example.test", verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const actor = req.header("x-fixture-actor");
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: actor || null, sessionId: actor || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const originalFetch = globalThis.fetch;
  const request = (url: string, method = "GET", body?: unknown, actor = "root") =>
    originalFetch(`http://127.0.0.1:${address.port}${url}`, { method,
      headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${address.port}`, ...(actor ? { "x-fixture-actor": actor } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const ok = async (r: Response) => { assert.ok(r.ok, await r.clone().text()); return r.json(); };
  let reply: any = { message: "Which chair?", additions: [], updates: [], removals: [] };
  let providerCalls = 0;
  let duringProvider: (() => Promise<void>) | undefined;
  let providerFailure = false;
  try {
    const root = (await ok(await request("/api/impersonate/current"))).user;
     await renderedRouteReview(app, server, root.id);
    await ok(await request("/api/impersonate/current", "GET", undefined, "customer"));
    mock.method(storage, "getAiAgentConfig", async () => ({ active: true, model: DEFAULT_AI_MODEL, maxTokens: 2048 }));
    mock.method(globalThis, "fetch", async (input: any, init?: any) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith("https://api.anthropic.com/"))
        throw new Error("Unexpected external test transport blocked");
      providerCalls++;
      if (duringProvider) await duringProvider();
      if (providerFailure) throw new Error("Synthetic provider failure");
      return new Response(JSON.stringify({ model: DEFAULT_AI_MODEL, stop_reason: "end_turn",
        content: [{ type: "text", text: JSON.stringify(reply) }] }), { headers: { "Content-Type": "application/json" } });
    });
    const [q] = await db.insert(quotes).values({
      quoteNumber: "RK-990001",
      fromAddress: "Ciudad de México, México", toAddress: "Destino Ciudad de México, México", homeSize: "studio",
      contactName: "Synthetic Customer", contactEmail: "review-customer@example.test", contactPhone: "5550000000",
      workflowMode: "dispatch", serviceMode: "general_point_to_point",
      isPartial: false, moveDate: new Date(Date.now() + 86400000 * 5), createdByAdminId: root.id,
      finalPrice: "1160.00", estimatedCost: "1000.00", estimatedCostHigh: "2000.00",
    }).returning().catch((error: any) => { throw error.cause || error; });
    await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, q.id));
    const [chair, duplicate] = await db.insert(inventoryItems).values([
      { quoteId: q.id, itemName: "Silla", category: "chairs", room: "living", quantity: 2, notes: "Customer wording" },
      { quoteId: q.id, itemName: "Silla", category: "chairs", room: "bedroom", quantity: 1 },
    ]).returning();
    await db.insert(activityLogs).values({ action: "estimate.calculated", details: {
      linkedQuoteId: q.id, estimateInputs: estimateInputs(q, [chair, duplicate]),
      result: { estimatedCost: { low: 1000, high: 2000, currency: "MXN" } },
    } });
    // Reproduce the restored application's read-only general connection without
    // giving the routes ambient access to the bounded review writer.
    const clients = await Promise.all(Array.from({ length: pool.options.max || 10 }, () => pool.connect()));
    try { await Promise.all(clients.map(client => client.query("SET default_transaction_read_only=on"))); }
    finally { clients.forEach(client => client.release()); }
    await assert.rejects(db.update(quotes).set({ adminNotes: "Forbidden general write" }).where(eq(quotes.id, q.id)));
    const base = `/api/admin/quotes/${q.id}`;
    const reload = async () => (await ok(await request(base))).quote;
    const review = () => request(`${base}/final-review`).then(ok);
    const chatItems = [
      { id: chair.id, name: chair.itemName, category: "chairs", room: "living", quantity: 2, notes: chair.notes },
      { id: duplicate.id, name: duplicate.itemName, category: "chairs", room: "bedroom", quantity: 1, notes: null },
    ];
    const chat = (version: number, actor = "root", inventory = chatItems) =>
      request(`${base}/review-inventory/chat`, "POST", { expectedReviewVersion: version, message: "Corrige la silla de living y elimina la de bedroom",
        inventory, conversationHistory: [], language: "es" }, actor);
    assert.equal((await chat(0, "")).status, 401);
    assert.equal((await chat(0, "customer")).status, 403);
    assert.equal(providerCalls, 0);
    const question = await ok(await chat(0));
    assert.deepEqual(question.reviewItems, chatItems);
    assert.equal((await reload()).quoteReviewVersion, 0, "conversation is not persistence or pricing");
    reply = { message: "Corregido", additions: [], updates: [{ ...chatItems[0], quantity: 3 }], removals: [duplicate.id] };
    const proposal = await ok(await chat(0));
    assert.equal(proposal.reviewItems.length, 1);
    assert.equal((await reload()).inventoryItems.length, 2, "Clara response alone does not save");
    const saved = await ok(await request(`${base}/review-workspace`, "PATCH", { expectedReviewVersion: 0,
      inventoryItems: proposal.reviewItems.map(({ name, ...item }: any) => ({ ...item, itemName: name })) }));
    assert.equal(saved.quote.quoteReviewVersion, 1);
    const persisted = await reload();
    assert.equal(persisted.inventoryItems.length, 1);
    assert.equal(persisted.inventoryItems[0].quantity, 3);
    assert.equal(persisted.inventoryItems[0].notes, "Customer wording");
    assert.equal(persisted.finalReview.inventoryLoad.totalUnits, 3);
    assert.equal(persisted.finalPrice, "1160.00");
    assert.equal(persisted.estimatedCost, null);
    assert.equal((await review()).calculated, false);
    assert.equal((await chat(0)).status, 409);
    assert.equal((await request(`${base}/review-workspace`, "PATCH", { expectedReviewVersion: 0, inventoryItems: [] })).status, 409);
    assert.equal((await request(`/api/inventory/${chair.id}`, "PATCH", { quantity: 99 })).status, 403);
    assert.equal((await request(`/api/quotes/${q.id}/recalculate`, "POST", {})).status, 409);
    const details = { originAccess: "Piso 0, elevador no aplica, estacionamiento autorizado y acceso libre",
      destinationAccess: "Piso 0, elevador no aplica, estacionamiento autorizado y acceso libre",
      agreedHours: "09:00", specialRequirements: "Sin requerimientos especiales" };
    await ok(await request(`${base}/final-review`, "PATCH", { expectedReviewVersion: 1, details,
      preparationDraft: cityAppointmentFixture, contactOutcome: "Confirmado con el cliente por teléfono", validate: ["inventory", "route", "timing", "contact", "scope"] }));
    const before = await reload();
    const calcBody = { expectedReviewVersion: before.quoteReviewVersion };
    const [first, retry] = await Promise.all([
      request(`${base}/review-workspace/recalculate`, "POST", calcBody).then(ok),
      request(`${base}/review-workspace/recalculate`, "POST", calcBody).then(ok),
    ]);
    assert.deepEqual(first.estimate, retry.estimate);
    const priced = await reload();
    assert.equal(Number(priced.estimatedCost), first.estimate.low);
    assert.equal(Number(priced.estimatedCostHigh), first.estimate.high);
    assert.equal(priced.finalPrice, "1160.00");
    const trace = await review();
    assert.equal(trace.requestedSchedule.requestedDate, null,
      "a historical timestamp without calendar evidence does not invent a requested day");
    assert.equal(trace.requestedSchedule.requestedTime, "09:00");
    assert.equal(trace.requestedSchedule.timezone, "America/Mexico_City");
    assert.equal(trace.requestedSchedule.proposedLocal, null);
    assert.equal(trace.calculationState, "fresh");
    assert.equal(trace.calculationHistory.length, 1);
    assert.equal(Number(trace.estimateHistory.original.low), 1000);
    const evidence = trace.calculationHistory[0].metadata;
    assert.equal(evidence.actorId, root.id);
    assert.equal(evidence.inputs.inventory.length, 1);
    assert.equal(evidence.inputs.inventory[0].quantity, 3);
    assert.ok(evidence.inventoryFingerprint);
    assert.ok(evidence.pricingProvenance.fingerprint);
    const again = await ok(await request(`${base}/review-workspace/recalculate`, "POST", { expectedReviewVersion: priced.quoteReviewVersion }));
    assert.deepEqual(again.estimate, first.estimate, "unchanged amount is still a successful current-inventory calculation");
    assert.equal((await review()).calculationHistory.length, 2, "a refreshed version is a new deliberate request");
    const invalidReview = await request(`${base}/final-review`, "PATCH", {
      expectedReviewVersion: (await reload()).quoteReviewVersion,
      details: { ...details, specialRequirements: 42 }, validate: [],
    });
    assert.equal(invalidReview.status, 400);
    assert.ok((await invalidReview.json()).fields.includes("details.specialRequirements"),
      "adding a withdrawal command preserves ordinary field-level validation errors");
    for (const withdraw of ["contact", "route", "inventory"] as const) {
      const saved = await reload();
      const command = { expectedReviewVersion: saved.quoteReviewVersion, withdraw };
      assert.equal((await request(`${base}/final-review`, "PATCH", command, "")).status, 401);
      assert.equal((await request(`${base}/final-review`, "PATCH", command, "customer")).status, 403);
      await ok(await request(`${base}/final-review`, "PATCH", command));
      const withdrawn = await review();
      assert.equal(withdrawn.checklist[withdraw], false);
      if (withdraw === "inventory") assert.equal(withdrawn.checklist.scope, false);
      assert.deepEqual((await reload()).inventoryItems, saved.inventoryItems);
      assert.deepEqual((await reload()).finalReview.details, saved.finalReview.details);
      assert.equal((await request(`${base}/final-review`, "PATCH", command)).status, 409);
      await ok(await request(`${base}/final-review`, "PATCH", {
        expectedReviewVersion: withdrawn.quoteReviewVersion, details, validate: [], guidedStep: withdraw,
      }));
      assert.equal((await review()).checklist[withdraw], true);
    }
    let confirmation = await review();
    assert.equal(confirmation.checklist.pricing, false, "recalculation is not approval");
    await ok(await request(`${base}/final-review`, "PATCH", { expectedReviewVersion: confirmation.quoteReviewVersion,
      details: confirmation.details, validate: [], estimateConfirmed: true }));
    assert.equal((await review()).checklist.pricing, true);
    for (const quantity of [4, 3]) {
      const saved = await reload();
      await ok(await request(`${base}/review-workspace`, "PATCH", { expectedReviewVersion: saved.quoteReviewVersion,
        reason: "Explicit inventory correction",
        inventoryItems: [{ id: chair.id, itemName: "Silla", quantity, room: "living", category: "chairs", notes: "Customer wording" }] }));
    }
    confirmation = await review();
    assert.equal(confirmation.calculated, true, "restored inputs make the saved calculation eligible again");
    assert.equal(confirmation.checklist.pricing, false, "restoring inputs never resurrects withdrawn approval");
    let current = await reload();
    await ok(await request(`${base}/review-workspace`, "PATCH", { expectedReviewVersion: current.quoteReviewVersion,
      inventoryItems: [{ id: chair.id, itemName: "Silla", quantity: 4, room: "living", category: "chairs", notes: "Customer wording" }] }));
    current = await reload();
    assert.equal(current.finalReview.fingerprintVersion, 5, "inventory saves retain independent address and access-note review authority");
    assert.equal(current.finalReview.inventoryLoad.totalUnits, 4);
    assert.equal((await review()).calculationState, "stale");
    assert.ok((await review()).estimateHistory.staleChanges.includes("inventory"));
    assert.equal((await review()).calculated, false);
    const brokenPricing = mock.method(storage, "getResolvedPricing", async () => { throw new Error("Synthetic pricing outage"); });
    const failed = await request(`${base}/review-workspace/recalculate`, "POST", { expectedReviewVersion: current.quoteReviewVersion });
    assert.ok(failed.status >= 400);
    brokenPricing.mock.restore();
    assert.equal((await reload()).estimatedCost, null);
    assert.equal((await review()).calculationState, "stale");
    assert.equal((await review()).calculationHistory.filter((entry: any) => entry.metadata.outcome === "succeeded").length, 2);
    assert.equal((await review()).calculationHistory.filter((entry: any) => entry.metadata.outcome === "failed").length, 1);
    current = await reload();
    await ok(await request(`${base}/review-workspace/recalculate`, "POST", { expectedReviewVersion: current.quoteReviewVersion }));
    current = await reload();
    await ok(await request(`${base}/final-review`, "PATCH", { expectedReviewVersion: current.quoteReviewVersion,
      details, contactOutcome: "Confirmado con el cliente por teléfono", validate: ["inventory", "pricing"] }));
    current = await reload();
    const offer = await ok(await request(`${base}/final-offers`, "POST", {
      ...cityAppointmentFixture, expectedReviewVersion: current.quoteReviewVersion, amount: "1160.00", currency: "MXN",
      subtotal: "1000.00", taxes: "160.00", fees: "0.00", exclusions: "No incluye renta de bodega",
      pricingAgreement: { baseAmount: "1000.00", maneuverAdjustment: "0", reason: "Precio exacto confirmado con el cliente por teléfono" },
      terms: "Alcance confirmado por el cliente; requiere pago completo.", policyVersion: "approved-commercial-v1",
      agreedServiceStart: new Date(q.moveDate!).toISOString(), serviceTimezone: "America/Mexico_City",
      paymentInstructions: "Método existente autorizado por Finanzas",
      paymentAuthorization: "Finanzas confirmó las instrucciones bancarias existentes",
      deadline: new Date(Date.now() + 86400000).toISOString(),
    }));
    const email = renderFinalOfferPreview(offer, "es");
    assert.match(email, /800 966 0000/);
    assert.match(email, /1160|1,160/);
    assert.match(email, /\/quote-access\?reference=RK-990001/);
    assert.doesNotMatch(email, new RegExp(`/dashboard/quotes/${q.id}`), "customer links use the public reference, not an internal quote ID");
    const outgoingPreview = await ok(await request(`${base}/final-offers/${offer.id}/email-preview`));
    assert.equal(outgoingPreview.html, email, "preview uses the exact outgoing Spanish renderer");
    assert.equal(outgoingPreview.recipient, offer.snapshot.quote.contactEmail);
    assert.equal(outgoingPreview.version, offer.version);
    assert.equal(outgoingPreview.language, "es");
    assert.equal((await request(`${base}/final-offers/${offer.id}/email-preview`, "GET", undefined, "customer")).status, 403);
    assert.equal(outgoingPreview.paymentLinkPending, true, "existing instructions do not fabricate a payment link");
    assert.equal(outgoingPreview.dispatchReady, true, "the quotation may be delivered while collection remains pending");
    assert.equal(offer.paymentRequest.hostedUrl, undefined);
    await mkdir("generated-artifacts", { recursive: true });
    await writeFile("generated-artifacts/review-final-email.html", email);
    assert.equal((await request(`${base}/final-offers/${offer.id}/pdf`)).headers.get("content-type"), "application/pdf");
    assert.equal((await reload()).commercialStage, "under_review");
    assert.equal((await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, q.id))).length, 1);
    // A pending provider result cannot overwrite a newer saved inventory.
    current = await reload();
    duringProvider = async () => {
      await inQuoteCommercialTransaction(tx => tx.update(quotes).set({ quoteReviewVersion: current.quoteReviewVersion + 1 }).where(eq(quotes.id, q.id)));
    };
    assert.equal((await chat(current.quoteReviewVersion, "root", proposal.reviewItems)).status, 409);
    duringProvider = undefined;
    providerFailure = true;
    assert.ok((await chat(current.quoteReviewVersion + 1, "root", proposal.reviewItems)).status >= 400);
    assert.equal((await reload()).inventoryItems.length, 1);
    assert.equal((await db.select().from(quoteActivityLog).where(and(eq(quoteActivityLog.quoteId, q.id),
      eq(quoteActivityLog.actionType, "quote.estimate_recalculated")))).length, 3);
    // Active default-priced trucks are not approval for a reviewed city quote.
    const fallback = await storage.getResolvedPricing("NoMatch-ZZX999");
    assert.equal(fallback.source, "default");
    assert.ok(fallback.truckPricing.length > 0);
    const unpriced = await inQuoteCommercialTransaction(async tx => {
      const [row] = await tx.insert(quotes).values({
        fromAddress: "NoMatch-ZZX999", toAddress: q.toAddress, homeSize: "studio",
        isPartial: false, workflowMode: "dispatch", serviceMode: "general_point_to_point",
        moveDate: q.moveDate, estimatedCost: "5000.00", estimatedCostHigh: "6500.00",
        finalReview: { preparationDraft: { ...cityAppointmentFixture, originCityId: "missing-city" } },
      }).returning();
      await tx.update(quotes).set({ workflowStatus: "under_review", commercialStage: "under_review" }).where(eq(quotes.id, row.id));
      await tx.insert(inventoryItems).values({ quoteId: row.id, itemName: "Silla", quantity: 1, category: "chairs" });
      const originalItems = await tx.select().from(inventoryItems).where(eq(inventoryItems.quoteId, row.id));
      await tx.insert(activityLogs).values({ action: "estimate.calculated", details: { linkedQuoteId: row.id,
        estimateInputs: estimateInputs({ ...row, fromAddress: "Original synthetic pickup" }, originalItems),
        result: { estimatedCost: { low: 5000, high: 6500, currency: "MXN" } } } });
      return row;
    });
    const missingBase = `/api/admin/quotes/${unpriced.id}`;
    assert.equal((await request(`${missingBase}/review-workspace/recalculate`, "POST", { expectedReviewVersion: 0 })).status, 409);
    await inQuoteCommercialTransaction(tx => tx.update(quotes).set({
      finalReview: { preparationDraft: cityAppointmentFixture },
    }).where(eq(quotes.id, unpriced.id)));
    for (const source of ["default", "country"] as const) {
      const fallbackResolver = mock.method(storage, "getResolvedPricing", async () => ({ ...fallback, source }));
      try {
        const latest = (await db.query.quotes.findFirst({ where: eq(quotes.id, unpriced.id) }))!;
        assert.equal((await request(`${missingBase}/review-workspace/recalculate`, "POST", { expectedReviewVersion: latest.quoteReviewVersion })).status, 409);
      } finally { fallbackResolver.mock.restore(); }
    }
    const unpricedReview = await ok(await request(`${missingBase}/final-review`));
    assert.equal(unpricedReview.calculated, false);
    assert.equal(unpricedReview.calculationHistory.filter((entry: any) => entry.metadata.outcome === "succeeded").length, 0);
    const unpricedRow = (await db.query.quotes.findFirst({ where: eq(quotes.id, unpriced.id) }))!;
    assert.equal(unpricedRow.estimatedCost, "5000.00");
    assert.equal(unpricedRow.quoteReviewVersion, 2);
    assert.equal((await request(`${missingBase}/final-review`, "PATCH", { expectedReviewVersion: unpricedRow.quoteReviewVersion,
      details, preparationDraft: cityAppointmentFixture, contactOutcome: "Confirmed synthetic scope", validate: ["pricing"] })).status, 409);
    const movedOrigin = await ok(await request(`${missingBase}/review-workspace`, "PATCH", {
      expectedReviewVersion: unpricedRow.quoteReviewVersion, intake: { fromAddress: "Guadalajara, México", fromPlaceId: "synthetic-guadalajara" },
    }));
    assert.equal(movedOrigin.quote.finalReview.preparationDraft.originCityId, "");
    assert.equal(movedOrigin.quote.finalReview.preparationDraft.destinationCityId, cityAppointmentFixture.destinationCityId);
    assert.equal((await request(`${missingBase}/review-workspace/recalculate`, "POST", {
      expectedReviewVersion: movedOrigin.quote.quoteReviewVersion,
    })).status, 409, "a changed origin cannot reuse the previous city's persisted prices");
    const reconfirmed = await ok(await request(`${missingBase}/final-review`, "PATCH", {
      expectedReviewVersion: movedOrigin.quote.quoteReviewVersion, details, contactOutcome: "Reviewed changed pickup city",
      preparationDraft: { ...cityAppointmentFixture, originCityId: "review-guadalajara" }, validate: [],
    }));
    const reconfirmedQuote = (await db.query.quotes.findFirst({ where: eq(quotes.id, unpriced.id) }))!;
    await ok(await request(`${missingBase}/review-workspace/recalculate`, "POST", { expectedReviewVersion: reconfirmedQuote.quoteReviewVersion }));
    const movedReview = await ok(await request(`${missingBase}/final-review`));
    assert.equal(movedReview.calculated, true);
    assert.equal(movedReview.lastCalculation.pricingProvenance.resolved.cityId, "review-guadalajara");
    assert.equal(movedReview.lastCalculation.pricingProvenance.resolved.truckPricing[0].baseRate, 1700);
    const destinationEdit = await ok(await request(`${missingBase}/review-workspace`, "PATCH", {
      expectedReviewVersion: movedReview.quoteReviewVersion, intake: { toAddress: "Otro destino, México" },
    }));
    assert.equal(destinationEdit.quote.finalReview.preparationDraft.destinationCityId, "");
    assert.equal(destinationEdit.quote.finalReview.preparationDraft.originCityId, "review-guadalajara");
    // Tariff changes alone never trigger repricing; the next deliberate action does.
    current = await reload();
    const previousCalculated = Number(current.estimatedCost);
    await pool.query(`UPDATE city_truck_pricing SET base_rate=base_rate+500 WHERE city_id='city-time-origin'`);
    const tariffRefresh = await ok(await request(`${base}/review-workspace/recalculate`, "POST", { expectedReviewVersion: current.quoteReviewVersion }));
    assert.ok(Number(tariffRefresh.quote.estimatedCost) > previousCalculated);
    assert.equal(tariffRefresh.quote.finalReview.calculation.summary.itemCount,
      current.inventoryItems.reduce((sum: number, item: any) => sum + item.quantity, 0));
    assert.equal(tariffRefresh.quote.finalReview.calculation.actorId, root.id);
    current = await reload();
    await ok(await request(`${base}/final-review`, "PATCH", { expectedReviewVersion: current.quoteReviewVersion,
      details, contactOutcome: "Confirmación de nuevo rango por teléfono", validate: ["pricing"] }));
    current = await reload();
    // A failed refresh retains display, but retires commercial authority.
    await pool.query(`DELETE FROM city_truck_pricing WHERE city_id='city-time-origin'`);
    assert.equal((await request(`${base}/review-workspace/recalculate`, "POST", { expectedReviewVersion: current.quoteReviewVersion })).status, 409);
    const afterFailedRefresh = await reload();
    assert.equal(afterFailedRefresh.finalReview.calculation.invalidationReason, "requested_refresh_failed");
    assert.equal(afterFailedRefresh.finalReview.checks.pricing, undefined);
    const failedReview = await review();
    assert.equal(failedReview.calculated, false);
    assert.equal(Number(failedReview.displayedEstimate.low), Number(current.estimatedCost));
    assert.equal(afterFailedRefresh.estimatedCost, current.estimatedCost);
    await inQuoteCommercialTransaction(tx => tx.update(quotes).set({ finalReview: {
      ...afterFailedRefresh.finalReview, estimateHistory: { ...afterFailedRefresh.finalReview.estimateHistory, original: null },
    } }).where(eq(quotes.id, q.id)));
    await db.insert(activityLogs).values([
      { action: "estimate.calculated", createdAt: new Date(Date.now() - 20000),
        details: { linkedQuoteId: q.id, result: { estimatedCost: { low: 12, high: 24, currency: "MXN" } } } },
      { action: "estimate.calculated", createdAt: new Date(Date.now() - 10000),
        details: { linkedQuoteId: q.id, result: { estimatedCost: { low: 120, high: 240, currency: "MXN" } } } },
    ]);
    const historicalRead = await ok(await request(`${base}/final-review`));
    assert.equal(historicalRead.estimateHistory.original.low, 12, "the newest calculation is not the original");
    await db.update(quotes).set({ finalReview: { ...afterFailedRefresh.finalReview,
      estimateHistory: { original: { low: 9, high: 18, currency: "MXN", at: new Date().toISOString() } },
    } }).where(eq(quotes.id, q.id));
    assert.equal((await ok(await request(`${base}/final-review`))).estimateHistory.original.low, 9,
      "an explicitly preserved original is never overwritten by read-time reconstruction");
  } finally {
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
