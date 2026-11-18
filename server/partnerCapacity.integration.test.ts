import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { users, userRoles, adminPermissions, moverProfiles, companies, partnerParticipation, partnerVehicles,
  partnerCrews, truckTypes, personnelAllocations, quotes, countries, cities, vehicleAvailabilityWindows,
  crewAvailabilityWindows, partnerCalendarExceptions, dispatchAssignments, assignmentReservations,
  crewAssignmentReservations, documentTypes, partnerDocuments, inventoryCategories, inventoryItems } from "@shared/schema";
import { assessPartnerCapacity } from "./services/partnerCapacity";
import { localBoundary } from "@shared/vehicleAvailability";
import { registerOperationsPartnersRouter } from "./operationsPartnersRouter";
import { registerSourcingRouter } from "./sourcingRouter";
import { quoteAuditContext } from "./quoteAuditContext";
import { effectiveAvailability } from "./services/vehicleAvailability";
import { effectivePersonnel } from "./services/personnel";
import { scopedDocumentWaiver, setWaiverPolicy } from "./services/moverOnboarding";
import { transitionMover } from "./services/moverLifecycle";
import { grantFixtureRolePermissions } from "./testSupport/currentRoleFixtures";

test("capacity evidence is explicit, company-local, staffed, bounded and never reserves resources", { timeout: 120000 }, async t => {
  for (const path of ["migrations/0069_mover_lifecycle.sql", "migrations/0070_mover_document_review.sql"])
    await pool.query(await readFile(path, "utf8"));
  const actors: Record<string, string> = {};
  for (const [name, role] of Object.entries({ ops: "operations", sales: "commercial", client: "client", root: "super_admin" })) {
    const [u] = await db.insert(users).values({ email: `capacity-${name}@example.test`, fullName: `Synthetic ${name}` }).returning();
    actors[name] = u.id;
    await db.insert(userRoles).values({ userId: u.id, role, isActive: true });
  }
  await db.insert(adminPermissions).values([actors.ops, actors.sales].map(userId => ({ userId, canManageQuotes: true })));
  await grantFixtureRolePermissions("operations", ["action:quotes:manage", "action:companies:manage"]);
  await grantFixtureRolePermissions("commercial", ["action:quotes:manage"]);
  const [company] = await db.insert(moverProfiles).values({ userId: actors.client, companyName: "Capacity synthetic",
    partnerStatus: "active", onboardingComplete: true, operatingTimezone: "America/Tijuana", travelBufferMinutes: 60, turnaroundBufferMinutes: 30 }).returning();
  await db.insert(companies).values({ id: company.id, name: company.companyName, moverProfileId: company.id, ownerUserId: actors.client, classification: "partner" });
  const [type] = await db.insert(truckTypes).values({ name: "Capacity truck", nameEs: "Camión", capacityTons: "1",
    capacityKg: 1000, capacityM3: "10", baseRate: "1", hourlyRate: "1", perKmRate: "1" }).returning();
  const [vehicle, second] = await db.insert(partnerVehicles).values(["One", "Two"].map(name => ({
    moverProfileId: company.id, name, truckTypeId: type.id, legacyCapacityNeedsReview: false }))).returning();
  const [driver, helper] = await db.insert(partnerCrews).values([
    { moverProfileId: company.id, name: "Driver", role: "driver", identityKind: "individual", licenseClass: "B", licenseExpiresOn: "2040-01-01" },
    { moverProfileId: company.id, name: "Helper", role: "helper", identityKind: "individual" },
  ]).returning();
  const day = "2030-01-07", zone = "America/Tijuana";
  const at = (time: string) => localBoundary(day, time, zone);
  const from = at("10:00"), to = at("12:00");
  // Staffing is opt-in (vehicle-only is the default); these checks cover staffed capacity.
  const get = (more: any = {}) => assessPartnerCapacity({ companyId: company.id, from, to, vehicleOnly: false, ...more });
  await t.test("activation and creation never configure available time", async () => {
    const evidence = await quoteAuditContext.run({ actorId: actors.ops }, () => get());
    assert.equal(evidence.companyApproval.state, "ready");
    assert.equal(evidence.methodEligibility.directAllocation.state, "unknown");
    assert.notEqual(evidence.genericCapacity.state, "ready");
    assert.ok(evidence.vehicles[0].reasons.some(r => r.code === "schedule_not_configured"));
    assert.equal(evidence.holdsResources, false);
    assert.equal(evidence.quoteSuitability.state, "unknown");
  });
  await db.insert(partnerParticipation).values({ moverProfileId: company.id, enabled: true, directAllocation: true, bidding: false, reviewedBy: actors.root });
  await db.insert(vehicleAvailabilityWindows).values([vehicle, second].map(v => ({
    vehicleId: v.id, startsAt: at("08:00"), endsAt: at("18:00"), isAvailable: true })));
  await db.insert(crewAvailabilityWindows).values([driver, helper].map(p => ({
    crewId: p.id, startsAt: at("08:00"), endsAt: at("18:00"), isAvailable: true })));
  await db.insert(personnelAllocations).values([driver, helper].map(p => ({
    companyId: company.id, crewId: p.id, vehicleId: vehicle.id, kind: "regular", startsAt: at("08:00"), actorId: actors.ops, reason: "Synthetic roster" })));
  const [country] = await db.insert(countries).values({ name: "Synthetic capacity country",
    nameEs: "País sintético", code: "XC", currency: "MXN" }).returning();
  const [origin, destination] = await db.insert(cities).values([
    { name: "Pickup", countryId: country.id, timezone: zone },
    { name: "Delivery", countryId: country.id, timezone: "America/Cancun" },
  ]).returning();
  await db.update(moverProfiles).set({ serviceAreas: [origin.id, destination.id], serviceCapabilities: [] }).where(eq(moverProfiles.id, company.id));
  const [quote] = await db.insert(quotes).values({ fromAddress: "Synthetic pickup", toAddress: "Synthetic delivery", homeSize: "small",
    serviceMode: "general_point_to_point", workflowMode: "dispatch", requiredVehicleWeightKg: 900, requiredVehicleVolumeM3: "9", requiredCrewCount: 2,
    moveAvailabilityStart: day, moveAvailabilityEnd: day, finalReview: {
      preparationDraft: { originCityId: origin.id, destinationCityId: destination.id },
      details: { specialRequirements: "none" },
    } }).returning();
  await t.test("generic supply, method eligibility and quote feasibility remain distinct", async () => {
    const evidence = await get({ quoteId: quote.id });
    assert.equal(evidence.timezone, zone);
    assert.equal(evidence.serviceTimezones?.origin.timezone, zone);
    assert.equal(evidence.serviceTimezones?.destination.timezone, "America/Cancun");
    assert.equal(evidence.window.occupiedStartsAt, at("09:00").toISOString());
    assert.equal(evidence.window.occupiedEndsAt, at("12:30").toISOString());
    assert.equal(evidence.genericCapacity.state, "ready");
    assert.equal(evidence.quoteSuitability.state, "ready");
    assert.equal(evidence.methodEligibility.bidding.state, "blocked");
    assert.equal((await get({ quoteId: quote.id, method: "bidding" })).quoteSuitability.state, "blocked");
    assert.equal(evidence.combinations[0].roster.length, 2);
    assert.equal((await db.select().from(assignmentReservations)).length, 0);
    assert.equal((await db.select().from(crewAssignmentReservations)).length, 0);
    assert.equal((await db.select().from(dispatchAssignments)).length, 0);
  });
  await t.test("coverage, capabilities, unknown capacity, local customer dates and selected groups explain exclusions", async () => {
    await db.update(quotes).set({ requiredVehicleWeightKg: 1500 }).where(eq(quotes.id, quote.id));
    assert.ok((await get({ quoteId: quote.id })).combinations[0].reasons.some(r => r.code === "capacity_insufficient"));
    const group = await get({ quoteId: quote.id, vehicleIds: [vehicle.id, second.id] });
    assert.ok(group.combinations.at(-1)?.reasons.some(r => r.code === "drivers_required"), "two trucks cannot share one driver");
    await db.update(quotes).set({ requiredVehicleWeightKg: null, needsPacking: true, blockedMoveDates: [day] }).where(eq(quotes.id, quote.id));
    let evidence = await get({ quoteId: quote.id });
    for (const code of ["quote_requirements_missing", "capability_not_verified", "customer_date_excluded"])
      assert.ok(evidence.combinations[0].reasons.some(r => r.code === code), code);
    await db.update(moverProfiles).set({ serviceAreas: [origin.id] }).where(eq(moverProfiles.id, company.id));
    evidence = await get({ quoteId: quote.id });
    assert.ok(evidence.combinations[0].reasons.some(r => r.code === "coverage_mismatch"));
    await db.update(moverProfiles).set({ serviceAreas: [origin.id, destination.id] }).where(eq(moverProfiles.id, company.id));
    await db.update(quotes).set({ requiredVehicleWeightKg: 900, needsPacking: false, blockedMoveDates: [] }).where(eq(quotes.id, quote.id));
  });
  await t.test("exact-service temporary staffing remains valid without relaxing buffered personnel availability", async () => {
    const [cover] = await db.insert(partnerCrews).values({ moverProfileId: company.id, name: "Temporary cover", role: "driver",
      identityKind: "individual", licenseClass: "B", licenseExpiresOn: "2040-01-01" }).returning();
    const [window] = await db.insert(crewAvailabilityWindows).values({ crewId: cover.id,
      startsAt: at("08:00"), endsAt: at("18:00"), isAvailable: true }).returning();
    const [allocation] = await db.insert(personnelAllocations).values({ companyId: company.id, crewId: cover.id,
      vehicleId: vehicle.id, kind: "temporary", startsAt: from, endsAt: to, replacesCrewId: driver.id,
      actorId: actors.ops, reason: "Synthetic exact-service substitute" }).returning();
    const valid = await get({ quoteId: quote.id, vehicleIds: [vehicle.id] });
    assert.equal(valid.quoteSuitability.state, "ready", "temporary assignment covers service, not travel/turnaround time");
    const combination = valid.combinations.at(-1)!;
    assert.ok(combination.roster.some(r => r.crewId === cover.id && r.source === "temporary"));
    assert.ok(!combination.roster.some(r => r.crewId === driver.id));
    assert.ok(!combination.reasons.some(r => r.code === "staff_allocation_conflict"));
    await db.update(crewAvailabilityWindows).set({ startsAt: from, endsAt: to }).where(eq(crewAvailabilityWindows.id, window.id));
    const unavailable = await get({ quoteId: quote.id, vehicleIds: [vehicle.id] });
    assert.notEqual(unavailable.quoteSuitability.state, "ready", "the substitute must still be available during buffers");
    assert.ok(unavailable.combinations.at(-1)!.reasons.some(r => r.code === "staff_time_not_available" && r.resourceId === cover.id));
    await db.update(crewAvailabilityWindows).set({ startsAt: at("08:00"), endsAt: at("18:00") }).where(eq(crewAvailabilityWindows.id, window.id));
    await db.update(personnelAllocations).set({ removedAt: new Date() }).where(eq(personnelAllocations.id, allocation.id));
  });
  await t.test("negative windows, company closures, buffers and shared personnel conflicts are live evidence", async () => {
    const [negative] = await db.insert(vehicleAvailabilityWindows).values({ vehicleId: vehicle.id,
      startsAt: at("09:00"), endsAt: at("09:30"), isAvailable: false }).returning();
    assert.ok((await get()).vehicles[0].reasons.some(r => r.code === "buffer_conflict"));
    await db.delete(vehicleAvailabilityWindows).where(eq(vehicleAvailabilityWindows.id, negative.id));
    const [closure] = await db.insert(partnerCalendarExceptions).values({ moverProfileId: company.id,
      startsAt: at("11:00"), endsAt: at("12:00"), timezone: zone, kind: "blackout" }).returning();
    assert.notEqual((await get()).genericCapacity.state, "ready");
    await db.delete(partnerCalendarExceptions).where(eq(partnerCalendarExceptions.id, closure.id));
    const [assignment] = await db.insert(dispatchAssignments).values({ quoteId: quote.id, moverProfileId: company.id,
      startsAt: at("08:00"), endsAt: at("09:00"), proposedBy: actors.ops }).returning();
    await db.insert(assignmentReservations).values({ assignmentId: assignment.id, vehicleId: vehicle.id,
      startsAt: at("08:00"), endsAt: at("09:00"), status: "confirmed" });
    await db.insert(crewAssignmentReservations).values({ assignmentId: assignment.id, crewId: driver.id,
      startsAt: at("08:00"), endsAt: at("09:00"), status: "confirmed" });
    assert.notEqual((await get({ quoteId: quote.id })).quoteSuitability.state, "ready", "buffer overlaps occupied window");
    assert.equal((await effectiveAvailability(at("09:00"), at("09:15"), company.id)).vehicles[0].intervals.length, 0);
    assert.equal((await effectivePersonnel(db, company.id, at("09:00"), at("09:15")))[0].intervals.length, 0);
    await db.update(assignmentReservations).set({ status: "released" }).where(eq(assignmentReservations.assignmentId, assignment.id));
    await db.update(crewAssignmentReservations).set({ status: "released" }).where(eq(crewAssignmentReservations.assignmentId, assignment.id));
    assert.equal((await get({ quoteId: quote.id })).quoteSuitability.state, "ready");
  });
  await t.test("resource documents expire in company-local time and scoped waiver revocation affects only new checks", async () => {
    await db.update(moverProfiles).set({ onboardingComplete: false, operatingToolsOverride: true }).where(eq(moverProfiles.id, company.id));
    const [required] = await db.insert(documentTypes).values({ key: "capacity-synthetic-doc", nameEs: "Permiso", nameEn: "Permit",
      scope: "vehicle", handlingMode: "review", requiresExpiry: true, isRequired: true }).returning();
    await db.insert(partnerDocuments).values({ moverProfileId: company.id, documentTypeId: required.id, vehicleId: vehicle.id,
      scope: "vehicle", handlingMode: "review", fileName: "synthetic.txt", status: "approved", expiresOn: "2029-12-31" });
    let evidence = await get({ quoteId: quote.id });
    assert.ok(evidence.vehicles[0].reasons.some(r => r.code === "document_expired"));
    assert.equal(evidence.companyApproval.state, "ready", "company activation never supplies a vehicle's safety document");
    const actor = { userId: actors.root, role: "super_admin" };
    await setWaiverPolicy(required.id, actor, { expectedVersion: 0, waivability: "allowed", reason: "Synthetic allowed requirement" });
    const waiver = { documentTypeId: required.id, scope: "vehicle", targetId: vehicle.id, policyVersion: 1,
      effectiveAt: "2020-01-01T00:00:00Z", expiresAt: "2031-01-01T00:00:00Z", reason: "Synthetic waiver" };
    await scopedDocumentWaiver(company.id, actor, { ...waiver, action: "grant", expectedVersion: 0 });
    assert.equal((await get({ quoteId: quote.id })).quoteSuitability.state, "ready");
    await scopedDocumentWaiver(company.id, actor, { ...waiver, action: "revoke", expectedVersion: 1 });
    assert.notEqual((await get({ quoteId: quote.id })).quoteSuitability.state, "ready");
    assert.equal((await db.select().from(dispatchAssignments)).length, 1, "history remains intact");
    await db.execute(sql`ALTER TABLE mover_document_waiver_events RENAME TO capacity_hidden_waivers`);
    try {
      const unverified = await get({ quoteId: quote.id });
      assert.equal(unverified.vehicles[0].state, "unavailable", "missing waiver evidence is not definitive noncompliance");
      assert.ok(unverified.vehicles[0].reasons.some(r => r.code === "waivers_unavailable"));
    } finally { await db.execute(sql`ALTER TABLE capacity_hidden_waivers RENAME TO mover_document_waiver_events`); }
    await db.update(partnerDocuments).set({ expiresOn: day }).where(eq(partnerDocuments.documentTypeId, required.id));
    assert.equal((await get({ quoteId: quote.id })).quoteSuitability.state, "ready", "expiry day remains valid locally");
    assert.equal(at("17:15").toISOString().slice(0, 10), "2030-01-08");
    assert.equal((await get({ quoteId: quote.id, from: at("17:00"), to: at("17:15") })).quoteSuitability.state,
      "ready", "expiry uses the company day even when the UTC date is already tomorrow");
    await db.update(partnerCrews).set({ licenseExpiresOn: "2029-12-31" }).where(eq(partnerCrews.id, driver.id));
    assert.ok((await get({ quoteId: quote.id })).combinations[0].reasons.some(r => r.code === "driver_license_expired"));
    await db.update(partnerCrews).set({ licenseExpiresOn: "2040-01-01" }).where(eq(partnerCrews.id, driver.id));
  });
  await t.test("oversized items: unconfirmed truck dimensions warn, a misfit blocks with the item and reason, a fit passes", async () => {
    await db.insert(inventoryCategories).values({ key: "capacity_fridge", labelEs: "Refrigeradores", labelEn: "Fridges",
      estLengthM: "0.80", estWidthM: "0.70", estHeightM: "1.90", mustStayUpright: true });
    const baseline = await get({ quoteId: quote.id });
    assert.equal(baseline.sizeFit, undefined, "no oversized items, no size verdict");
    await db.insert(inventoryItems).values({ quoteId: quote.id, itemName: "Refrigerador", category: "capacity_fridge", quantity: 1 });
    let evidence = await get({ quoteId: quote.id });
    assert.equal(evidence.sizeRequirements?.[0]?.label, "Refrigerador");
    assert.equal(evidence.vehicles[0].sizeFit?.state, "unknown", "no truck dimensions: neither a pass nor a fail");
    assert.equal(evidence.sizeFit?.state, "unknown");
    assert.equal(evidence.quoteSuitability.state, baseline.quoteSuitability.state, "unconfirmed dimensions are a warning only");
    assert.equal(evidence.combinations[0].state, baseline.combinations[0].state);
    assert.ok(evidence.combinations[0].reasons.some(r => r.code === "vehicle_dimensions_unconfirmed"));
    await db.update(truckTypes).set({ cargoLengthM: "3.00", cargoWidthM: "1.80", cargoHeightM: "1.50" }).where(eq(truckTypes.id, type.id));
    evidence = await get({ quoteId: quote.id });
    assert.equal(evidence.vehicles[0].sizeFit?.state, "not_fit");
    assert.deepEqual(evidence.sizeFit?.blockers, [{ label: "Refrigerador", codes: ["too_tall"] }]);
    assert.notEqual(evidence.quoteSuitability.state, "ready", "a partner whose vehicles cannot carry the item is not a capacity match");
    const reason = evidence.combinations[0].reasons.find(r => r.code === "item_does_not_fit");
    assert.equal(reason?.detail, "Refrigerador no cabe (alto)");
    assert.equal(evidence.supplySummary?.readyCombinations, 0);
    const group = await get({ quoteId: quote.id, vehicleIds: [vehicle.id, second.id] });
    assert.equal(group.combinations.at(-1)?.sizeFit?.state, "not_fit", "a selected group needs at least one vehicle that fits");
    await db.update(truckTypes).set({ cargoHeightM: "2.20" }).where(eq(truckTypes.id, type.id));
    evidence = await get({ quoteId: quote.id });
    assert.equal(evidence.sizeFit?.state, "fit");
    assert.equal(evidence.quoteSuitability.state, baseline.quoteSuitability.state);
    assert.ok(!evidence.combinations[0].reasons.some(r => r.code === "item_does_not_fit"));
  });
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.clerkLocalUserId = actors[req.header("x-actor") || "ops"]; req.session = {}; next(); });
  app.use("/api", registerOperationsPartnersRouter(), registerSourcingRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api`;
  try {
    await t.test("API authority and bounded explicit windows are shared by Operations and Commercial", async () => {
      const path = `/admin/quotes/${quote.id}/sourcing/suitability`;
      const request = (actor: string, body: any) => fetch(url + path, { method: "POST",
        headers: { "content-type": "application/json", "x-actor": actor, origin: url }, body: JSON.stringify(body) });
      const body = { moverProfileId: company.id, startsAt: from.toISOString(), endsAt: to.toISOString(), method: "directAllocation" };
      for (const actor of ["ops", "sales"]) {
        const response = await request(actor, body);
        assert.equal(response.status, 200, await response.clone().text());
        assert.equal(response.headers.get("cache-control"), "no-store");
        const dto = await response.json();
        assert.equal(dto.quoteSuitability.state, "ready");
        assert.deepEqual(dto.vehicles, []);
        assert.deepEqual(dto.combinations, []);
        assert.equal(dto.personnel, undefined, "quote authority never exposes a personnel directory");
        for (const privateValue of [vehicle.id, driver.id, helper.id, driver.name, helper.name])
          assert.ok(!JSON.stringify(dto).includes(privateValue), "no private resource identities in Commercial evidence");
      }
      await db.update(truckTypes).set({ cargoHeightM: "1.50" }).where(eq(truckTypes.id, type.id));
      const tooSmall = await (await request("sales", body)).json();
      assert.notEqual(tooSmall.quoteSuitability.state, "ready");
      assert.deepEqual(tooSmall.sizeFit, { state: "not_fit", blockers: [{ label: "Refrigerador", codes: ["too_tall"] }], unconfirmed: [] });
      assert.ok(tooSmall.quoteSuitability.reasons.every((r: any) => Object.keys(r).length === 1 && r.code), "commercial reasons stay code-only");
      assert.ok(!JSON.stringify(tooSmall).includes(vehicle.id) && !JSON.stringify(tooSmall).includes(type.id), "size evidence names items, never vehicles");
      await db.update(truckTypes).set({ cargoHeightM: "2.20" }).where(eq(truckTypes.id, type.id));
      assert.equal((await request("sales", { ...body, vehicleIds: [vehicle.id] })).status, 403);
      assert.equal((await request("sales", { ...body, crewIds: [driver.id] })).status, 403);
      const detailPath = `/admin/operations/partners/${company.id}/capacity/suitability`;
      const resourceRequest = (actor: string, override = {}) => fetch(url + detailPath, {
        method: "POST", headers: { "content-type": "application/json", "x-actor": actor, origin: url },
        body: JSON.stringify({ ...body, quoteId: quote.id, vehicleIds: [vehicle.id], ...override }),
      });
      const operationsResponse = await resourceRequest("ops");
      assert.equal(operationsResponse.status, 200, await operationsResponse.clone().text());
      const operationsEvidence = await operationsResponse.json();
      assert.ok(operationsEvidence.personnel.some((p: any) => p.id === driver.id && p.name === driver.name));
      assert.deepEqual(operationsEvidence.combinations.at(-1).vehicleIds, [vehicle.id]);
      assert.equal((await resourceRequest("sales")).status, 403, "Quotes alone is not company/resource authority");
      assert.equal((await resourceRequest("client")).status, 403);
      assert.equal((await resourceRequest("ops", { moverProfileId: "different-company" })).status, 409);
      await db.update(partnerCrews).set({ licenseExpiresOn: "2029-12-31" }).where(eq(partnerCrews.id, driver.id));
      // Sourcing suitability is vehicle-first; staffing credentials are judged at service allocation.
      const vehicleFirst = await (await request("sales", body)).json();
      assert.equal(vehicleFirst.quoteSuitability.state, "ready");
      assert.ok(!vehicleFirst.quoteSuitability.reasons.some((r: any) => r.code === "driver_license_expired"));
      assert.ok(!JSON.stringify(vehicleFirst).includes(driver.id));
      const staffed = await get({ quoteId: quote.id });
      assert.ok(staffed.combinations[0].reasons.some(r => r.code === "driver_license_expired"), "explicit staffed checks still exclude");
      await db.update(partnerCrews).set({ licenseExpiresOn: "2040-01-01" }).where(eq(partnerCrews.id, driver.id));
      assert.equal((await request("client", body)).status, 403);
      assert.equal((await request("ops", { ...body, startsAt: "2030-01-07T10:00" })).status, 400);
      assert.equal((await request("ops", { ...body, endsAt: "2030-02-01T12:00:00Z" })).status, 400);
      assert.equal((await request("ops", { ...body, vehicleIds: Array(7).fill(vehicle.id) })).status, 400);
      const generic = `/admin/operations/partners/${company.id}/capacity?from=${encodeURIComponent(body.startsAt)}&to=${encodeURIComponent(body.endsAt)}`;
      assert.equal((await fetch(url + generic, { headers: { "x-actor": "ops" } })).status, 200);
      assert.equal((await fetch(url + generic, { headers: { "x-actor": "sales" } })).status, 403);
    });
    await t.test("deactivation and technical unavailability never masquerade as available or empty", async () => {
      await transitionMover(company.id, { userId: actors.root, role: "super_admin" },
        { action: "deactivate", expectedVersion: 0, reason: "Synthetic capacity deactivation" });
      const evidence = await get({ quoteId: quote.id });
      assert.equal(evidence.genericCapacity.state, "ready");
      assert.equal(evidence.companyApproval.state, "blocked");
      assert.notEqual(evidence.quoteSuitability.state, "ready");
      await db.execute(sql`ALTER TABLE personnel_allocations RENAME TO capacity_hidden_allocations`);
      try {
        const missing = await get({ quoteId: quote.id });
        assert.equal(missing.genericCapacity.state, "unavailable");
        assert.equal(missing.quoteSuitability.state, "unavailable");
      }
      finally { await db.execute(sql`ALTER TABLE capacity_hidden_allocations RENAME TO personnel_allocations`); }
      await db.execute(sql`ALTER TABLE crew_availability_windows RENAME TO capacity_hidden_windows`);
      try {
        const missing = await get({ quoteId: quote.id });
        assert.equal(missing.genericCapacity.state, "unavailable");
        assert.equal(missing.quoteSuitability.state, "unavailable");
      } finally { await db.execute(sql`ALTER TABLE capacity_hidden_windows RENAME TO crew_availability_windows`); }
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
