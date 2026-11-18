import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { registerServiceOperationsRouter } from "./serviceOperationsRouter";
import { registerDispatchRouter } from "./dispatchRouter";
import { quoteCommand, QuoteLifecycleError } from "./services/quoteLifecycle";
import { seedCityTimeFixture, cityAppointmentFixture } from "./testSupport/cityTimeFixture";
import { users, userRoles, adminPermissions, quotes, quoteActivityLog, quoteAuditEvents, quoteStatusHistory,
  quoteBusinessActions, moverProfiles, partnerVehicles, truckTypes, vehicleAvailabilityWindows, dispatchAssignments,
  assignmentReservations, platformRoles, platformRoleModules } from "@shared/schema";

test("intake claim is atomic, versioned, permission-bound, audited and isolated from dispatch writes", { timeout: 90_000 }, async () => {
  await seedCityTimeFixture(pool);
  await db.execute(sql.raw(await readFile("migrations/0017_quote_commercial_foundation.sql", "utf8")));
  await db.execute(sql.raw(await readFile("migrations/0064_unresolved_quote_intake.sql", "utf8")));
   await db.execute(sql.raw(await readFile("migrations/0072_review_entry_ownership.sql", "utf8")));
  // Current role-owned policy, not the historical canManageQuotes flag,
  // authorizes claims. Give positive and negative fixtures explicit roles.
  const [managerRole, readonlyRole] = await db.insert(platformRoles).values([
    { slug: "intake_manager_fixture", name: "Intake manager fixture" },
    { slug: "intake_reader_fixture", name: "Intake reader fixture" },
  ]).returning();
  await db.insert(platformRoleModules).values([
    { roleId: managerRole.id, moduleKey: "module:quotes" },
    { roleId: managerRole.id, moduleKey: "action:quotes:manage" },
    { roleId: readonlyRole.id, moduleKey: "module:quotes" },
  ]);
  const makeActor = async (name: string, role: string, manage = true) => {
    const [user] = await db.insert(users).values({ fullName: name, userType: "admin", isActive: true }).returning();
    await db.insert(userRoles).values({ userId: user.id, role: manage ? managerRole.slug : readonlyRole.slug, isActive: true });
    await db.insert(adminPermissions).values({ userId: user.id, isSuperAdmin: role === "admin", canManageQuotes: manage });
    return user;
  };
  const alice = await makeActor("Synthetic Alice", "admin");
  const bob = await makeActor("Synthetic Bob", "admin");
  const sales = await makeActor("Synthetic Commercial", "commercial");
  const denied = await makeActor("Synthetic Readonly", "commercial", false);
  const create = async (partial = false) => (await db.insert(quotes).values({
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio",
    serviceMode: "general_point_to_point", workflowMode: "dispatch", isPartial: partial,
    createdByAdminId: alice.id, actingEmployeeId: alice.id, followUpOwnerId: alice.id,
    moveAvailabilityStart: "2027-01-01", moveAvailabilityEnd: "2027-01-02",
    preferredMoveDates: ["2027-01-02"], blockedMoveDates: [], requiredVehicleVolumeM3: "10",
    requiredVehicleWeightKg: 500,
  }).returning())[0];
  const command = (quote: typeof quotes.$inferSelect, actorId: string, key: string) => ({
    quoteId: quote.id, actorId, command: "claim_review" as const, expectedVersion: quote.commercialVersion, key, reason: "claim_to_review",
  });
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.get("x-fixture-user");
    req.session = req.get("x-fixture-role") ? { activePlatformRole: req.get("x-fixture-role") } : {};
    next();
  });
  app.use("/api", registerServiceOperationsRouter());
  app.use("/api", registerDispatchRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/admin/quotes`;
  try {
    const q = await create();
    const results = await Promise.allSettled([
      quoteCommand(command(q, alice.id, "alice-claim")),
      quoteCommand(command(q, bob.id, "bob-claim")),
    ]);
    const successes = results.filter(r => r.status === "fulfilled");
    const failures = results.filter(r => r.status === "rejected") as PromiseRejectedResult[];
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    assert.equal(saved.commercialStage, "under_review");
    assert.equal(saved.createdByAdminId, alice.id);
    assert.equal(saved.actingEmployeeId, alice.id);
    const error = failures[0].reason as QuoteLifecycleError;
    assert.equal(error.status, 409);
    assert.equal((error.details?.currentOwner as any).id, saved.followUpOwnerId);
    const winnerCommand = command(q, saved.followUpOwnerId!, saved.followUpOwnerId === alice.id ? "alice-claim" : "bob-claim");
    const replay = await quoteCommand(winnerCommand);
    assert.equal(replay.commercialVersion, saved.commercialVersion);
    const [retry1, retry2] = await Promise.all([quoteCommand(winnerCommand), quoteCommand(winnerCommand)]);
    assert.deepEqual(retry1, retry2);
    assert.equal((await db.select().from(quoteBusinessActions).where(eq(quoteBusinessActions.quoteId, q.id))).length, 1);
    const activity = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id));
    assert.equal(activity.filter(a => a.actionType === "claim_to_review").length, 1);
    assert.equal((activity.find(a => a.actionType === "claim_to_review")!.metadata as any).previousOwnerId, alice.id);
    assert.equal((await db.select().from(quoteStatusHistory).where(eq(quoteStatusHistory.quoteId, q.id))).length, 1);
    const audit = await db.select().from(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, q.id));
    assert.ok(audit.some(a => a.actorId === saved.followUpOwnerId));
    const draft = await create(true);
    await assert.rejects(quoteCommand(command(draft, bob.id, "draft-claim")), /Only a verified/);
    const closed = await create();
    await db.update(quotes).set({ commercialStage: "lost", workflowStatus: "lost", commercialClosedReason: "synthetic outcome" }).where(eq(quotes.id, closed.id));
    const terminal = (await db.query.quotes.findFirst({ where: eq(quotes.id, closed.id) }))!;
    await assert.rejects(quoteCommand(command(terminal, alice.id, "terminal-claim")), /Only a verified/);
    const fresh = await create();
    await assert.rejects(quoteCommand(command(fresh, denied.id, "denied-claim")), /capability/);
    await assert.rejects(quoteCommand({ ...command(fresh, alice.id, "generic-bypass"), command: "transition", toStage: "under_review" }), /claim-to-review/);
    await assert.rejects(quoteCommand(command(fresh, alice.id, "inactive-role-denied"), "does_not_exist"), /capability/);
    const historical = await create();
    // Represent an imported, unverified record without rewriting its provenance.
    await db.execute(sql`alter table quotes disable trigger guard_quote_commercial`);
    try {
      await db.update(quotes).set({ commercialStage: null }).where(eq(quotes.id, historical.id));
    } finally { await db.execute(sql`alter table quotes enable trigger guard_quote_commercial`); }
    const unverified = (await db.query.quotes.findFirst({ where: eq(quotes.id, historical.id) }))!;
    assert.equal((await quoteCommand(command(unverified, alice.id, "unverified-claim"))).commercialStage, "under_review",
      "successfully verified unresolved legacy requests can enter normal review");
    const headers = (actorId: string) => ({ "Content-Type": "application/json", "x-fixture-user": actorId });
    const dispatchBase = base.replace("/quotes", "/dispatch");
    const dispatchAccessBefore = (await fetch(`${dispatchBase}/fleet`, { headers: headers(sales.id) })).status;
    const post = (actorId: string, body: any, quoteId = fresh.id) => fetch(`${base}/${quoteId}/commercial`, {
      method: "POST", headers: headers(actorId), body: JSON.stringify(body),
    });
    assert.equal((await post(denied.id, command(fresh, denied.id, "http-denied"))).status, 403);
    const { actorId: _actor, quoteId: _id, ...payload } = command(fresh, sales.id, "http-claim-review");
    const claimed = await post(sales.id, payload);
    assert.equal(claimed.status, 200, await claimed.clone().text());
    assert.equal((await claimed.json()).followUpOwnerId, sales.id);
    const stale = await post(bob.id, { ...payload, key: "http-stale-claim" });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).currentOwner.id, sales.id);
    assert.equal((await post(sales.id, { ...payload, actorId: alice.id, key: "http-spoofed-actor" })).status, 400);
     const optional = await create();
     await db.execute(sql`ALTER TABLE quote_finance_events RENAME TO fixture_retained_finance_events`);
     try {
       const read = await fetch(`${base}/${optional.id}/commercial`, { headers: headers(sales.id) });
       assert.equal(read.status, 200);
       const projection = await read.json();
       assert.equal(projection.stage, "submitted_new");
       assert.equal(projection.version, optional.commercialVersion);
       assert.equal(projection.owner.id, alice.id);
       assert.equal(projection.intakeBlockedReason, null);
       const { actorId, quoteId, ...body } = command(optional, sales.id, "missing-optional-table");
       const save = await post(sales.id, body, optional.id);
       assert.equal(save.status, 200, await save.clone().text());
       const reload = await (await fetch(`${base}/${optional.id}/commercial`, { headers: headers(sales.id) })).json();
       assert.equal(reload.stage, "under_review");
       assert.equal(reload.owner.id, sales.id);
     } finally {
       await db.execute(sql`ALTER TABLE fixture_retained_finance_events RENAME TO quote_finance_events`);
     }
     const rollback = await create();
     await db.execute(sql.raw(`CREATE FUNCTION fixture_reject_claim_audit() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN IF NEW.action_type='claim_to_review' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$;
       CREATE TRIGGER fixture_reject_claim_audit BEFORE INSERT ON quote_activity_log
       FOR EACH ROW EXECUTE FUNCTION fixture_reject_claim_audit()`));
     const { actorId: rollbackActor, quoteId: rollbackId, ...rollbackBody } = command(rollback, sales.id, "retry-audit-failure");
     try {
       const failed = await post(sales.id, rollbackBody, rollback.id);
       assert.equal(failed.status, 500, "failed saving/auditing must not report success");
       const afterFailure = (await db.query.quotes.findFirst({ where: eq(quotes.id, rollback.id) }))!;
       assert.equal(afterFailure.commercialStage, "submitted_new");
       assert.equal(afterFailure.followUpOwnerId, alice.id);
       assert.equal(afterFailure.commercialVersion, rollback.commercialVersion);
       assert.equal((await db.select().from(quoteBusinessActions).where(eq(quoteBusinessActions.quoteId, rollback.id))).length, 0);
     } finally {
       await db.execute(sql.raw("DROP TRIGGER fixture_reject_claim_audit ON quote_activity_log; DROP FUNCTION fixture_reject_claim_audit()"));
     }
     assert.equal((await post(sales.id, rollbackBody, rollback.id)).status, 200, "same key remains retryable after rollback");
    // Commercial access permits only this minimal read, not dispatch APIs.
    const freshSaved = (await db.query.quotes.findFirst({ where: eq(quotes.id, fresh.id) }))!;
    await db.update(quotes).set({ finalReview: { ...freshSaved.finalReview, preparationDraft: cityAppointmentFixture } }).where(eq(quotes.id, fresh.id));
    const [partnerUser] = await db.insert(users).values({ fullName: "Synthetic partner" }).returning();
    const [partner] = await db.insert(moverProfiles).values({ userId: partnerUser.id, companyName: "Synthetic mover", partnerStatus: "active" }).returning();
    const type = (await db.select().from(truckTypes))[0];
    const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: partner.id, name: "Synthetic truck", registration: "PRIVATE-PLATE", truckTypeId: type.id }).returning();
    await db.insert(vehicleAvailabilityWindows).values({ vehicleId: vehicle.id, startsAt: new Date("2027-01-01T14:00:00Z"), endsAt: new Date("2027-01-01T19:00:00Z") });
    const beforeAssignments = await db.select().from(dispatchAssignments);
    const beforeReservations = await db.select().from(assignmentReservations);
    assert.equal((await fetch(`${base}/${fresh.id}/intake-availability`)).status, 401);
    assert.equal((await fetch(`${base}/${fresh.id}/intake-availability`, { headers: headers(denied.id) })).status, 403);
    const available = await fetch(`${base}/${fresh.id}/intake-availability`, { headers: headers(sales.id) });
    assert.equal(available.status, 200);
    assert.equal(available.headers.get("cache-control"), "no-store");
    const projection = await available.json();
    assert.equal(projection.windows[0].candidates[0].availability, "available");
    assert.equal(projection.windows[1].candidates[0].availability, "unknown");
    assert.equal(projection.windows[0].candidates[0].suitability, "unknown",
      "operational requirement fields without load evidence cannot establish suitability");
    const { inventoryCategories, inventoryItems } = await import("@shared/schema");
    const categoryKey = `intake-load-${crypto.randomUUID()}`;
    await db.insert(inventoryCategories).values({
      key: categoryKey, labelEs: "Carga de prueba", labelEn: "Fixture load", avgVolumeM3: "10", avgWeightKg: "500",
    });
    await db.insert(inventoryItems).values({ quoteId: fresh.id, itemName: "Fixture load", category: categoryKey, quantity: 1 });
    const measured = await (await fetch(`${base}/${fresh.id}/intake-availability`, { headers: headers(sales.id) })).json();
    assert.equal(measured.windows[0].candidates[0].suitability, "suitable");
    // Oversized items: the shared fit rule marks too-small vehicles; unknown truck sizes stay neutral.
    const originalType = { cargoLengthM: type.cargoLengthM, cargoWidthM: type.cargoWidthM, cargoHeightM: type.cargoHeightM,
      doorWidthM: type.doorWidthM, doorHeightM: type.doorHeightM };
    await db.update(inventoryCategories).set({ estLengthM: "0.80", estWidthM: "0.70", estHeightM: "1.90", mustStayUpright: true })
      .where(eq(inventoryCategories.key, categoryKey));
    try {
      await db.update(truckTypes).set({ cargoLengthM: "3.00", cargoWidthM: "1.80", cargoHeightM: "1.50", doorWidthM: null, doorHeightM: null }).where(eq(truckTypes.id, type.id));
      const small = (await (await fetch(`${base}/${fresh.id}/intake-availability`, { headers: headers(sales.id) })).json()).windows[0].candidates[0];
      assert.equal(small.sizeFit, "not_fit");
      assert.equal(small.suitability, "insufficient");
      assert.deepEqual(small.sizeBlockers, [{ label: "Fixture load", codes: ["too_tall"] }]);
      await db.update(truckTypes).set({ cargoLengthM: null, cargoWidthM: null, cargoHeightM: null }).where(eq(truckTypes.id, type.id));
      const unconfirmed = (await (await fetch(`${base}/${fresh.id}/intake-availability`, { headers: headers(sales.id) })).json()).windows[0].candidates[0];
      assert.equal(unconfirmed.sizeFit, "unknown");
      assert.equal(unconfirmed.suitability, "suitable", "unconfirmed truck dimensions are not a fail");
    } finally {
      await db.update(truckTypes).set(originalType).where(eq(truckTypes.id, type.id));
      await db.update(inventoryCategories).set({ estLengthM: null, estWidthM: null, estHeightM: null, mustStayUpright: null })
        .where(eq(inventoryCategories.key, categoryKey));
    }
    await db.insert(inventoryItems).values({ quoteId: fresh.id, itemName: "Unmatched load", category: "not-configured", quantity: 1 });
    const partialLoad = await (await fetch(`${base}/${fresh.id}/intake-availability`, { headers: headers(sales.id) })).json();
    assert.equal(partialLoad.windows[0].candidates[0].suitability, "unknown",
      "partial load totals must not establish suitability");
    assert.ok(!JSON.stringify(projection).includes("PRIVATE-PLATE"));
    assert.equal((await fetch(`${dispatchBase}/fleet`, { headers: headers(sales.id) })).status, dispatchAccessBefore,
      "reading candidates does not change existing dispatch permissions");
    assert.equal((await fetch(`${dispatchBase}/quotes/${fresh.id}/assignments`, {
      method: "POST", headers: headers(denied.id), body: JSON.stringify({}),
    })).status, 403);
    assert.equal((await fetch(`${base}/${fresh.id}/intake-availability`, {
      method: "POST", headers: headers(sales.id), body: JSON.stringify({}),
    })).status, 404, "the projection has no write operation");
    assert.deepEqual(await db.select().from(dispatchAssignments), beforeAssignments);
    assert.deepEqual(await db.select().from(assignmentReservations), beforeReservations);
    const unknown = await create();
    await db.update(quotes).set({ moveAvailabilityStart: null, moveAvailabilityEnd: null, moveDate: null }).where(eq(quotes.id, unknown.id));
    const unknownRead = await fetch(`${base}/${unknown.id}/intake-availability`, { headers: headers(sales.id) });
    assert.equal((await unknownRead.json()).status, "unknown");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeAccountDatabase();
    await pool.end();
  }
});
