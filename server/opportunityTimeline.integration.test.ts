import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { users, userRoles, adminPermissions, quotes, quoteActivityLog, quoteAuditEvents, platformRoles, platformRoleModules, operationalServices, serviceTimelineEvents } from "@shared/schema";
import { opportunityTimelineRouter } from "./opportunityTimelineRouter";
import { quoteCommand } from "./services/quoteLifecycle";

test("authorized timeline uses quote-scoped evidence, preserves audits and reports missing sources", { timeout: 60_000 }, async () => {
  const app = express();
  // Synthetic identity is confined to this test server; the production router's
  // real role, module and fine-grained permission middleware still runs.
  app.use((req: any, _res, next) => { req.clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", opportunityTimelineRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address() as { port: number };
  const request = (quoteId: string, userId?: string) => fetch(`http://127.0.0.1:${address.port}/api/admin/quotes/${quoteId}/timeline`, {
    headers: userId ? { "x-fixture-user": userId } : {},
  });
  try {
    const [actor, customer, partner, denied] = await db.insert(users).values([
      { fullName: "Fixture operator", userType: "admin" }, { fullName: "Fixture customer", userType: "client" },
      { fullName: "Fixture partner", userType: "mover" }, { fullName: "Restricted employee", userType: "admin" },
    ]).returning();
    await db.insert(userRoles).values([
      { userId: actor.id, role: "super_admin" }, { userId: customer.id, role: "client" }, { userId: partner.id, role: "mover" },
      { userId: denied.id, role: "admin" },
    ]);
    await db.insert(adminPermissions).values([
      { userId: actor.id, isSuperAdmin: true, canManageQuotes: true },
      { userId: denied.id, isSuperAdmin: false, canManageQuotes: false },
    ]);
    const [restricted] = await db.insert(platformRoles).values({ slug: "fixture_timeline_reader", name: "Fixture reader" }).returning();
    await db.insert(platformRoleModules).values({ roleId: restricted.id, moduleKey: "module:quotes" });
    await db.insert(userRoles).values({ userId: denied.id, role: restricted.slug });
    await db.execute(sql.raw(await readFile("migrations/0017_quote_commercial_foundation.sql", "utf8")));
    const [quote, other] = await db.insert(quotes).values([
      { userId: customer.id, fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio",
        serviceMode: "general_move", quoteOrigin: "assisted", createdByAdminId: actor.id, workflowMode: "dispatch", isPartial: false },
      { fromAddress: "Other origin", toAddress: "Other destination", homeSize: "studio", serviceMode: "general_move", isPartial: true },
    ]).returning();
    await quoteCommand({ quoteId: quote.id, actorId: actor.id, command: "claim_review",
      expectedVersion: quote.commercialVersion, key: "timeline-review-fixture", reason: "Reviewed inventory with customer" });
    const current = (await db.select().from(quotes).where(eq(quotes.id, quote.id)))[0];
    await quoteCommand({ quoteId: quote.id, actorId: actor.id, command: "assign", ownerId: actor.id,
      expectedVersion: current.commercialVersion, key: "timeline-assign-fixture", reason: "Fixture handoff" });
    await db.insert(quoteActivityLog).values([
      { quoteId: quote.id, actionType: "note_added", actorType: "admin", actorId: "deleted-user",
        description: "Historical note", metadata: { secret: "NEVER_RETURN_THIS" } },
      { quoteId: other.id, actionType: "note_added", actorType: "client", actorId: customer.id, description: "FOREIGN_QUOTE_MARKER" },
    ]);
    const [service, otherService] = await db.insert(operationalServices).values([
      { quoteId: quote.id, customerId: customer.id, snapshot: {} },
      { quoteId: other.id, snapshot: {} },
    ]).returning();
    const [serviceEvent] = await db.insert(serviceTimelineEvents).values([
      { serviceId: service.id, actorId: actor.id, type: "service.save_details",
        metadata: { section: "inventory", activeRole: "super_admin", before: { privateValue: "NEVER_RETURN_THIS" } } },
      { serviceId: otherService.id, actorId: actor.id, type: "service.begin_preparation", note: "FOREIGN_SERVICE_MARKER" },
    ]).returning();
    const before = await db.select().from(quoteAuditEvents);
    assert.equal((await request(quote.id)).status, 401);
    for (const identity of [customer.id, partner.id]) assert.equal((await request(quote.id, identity)).status, 403);
    assert.equal((await request(quote.id, denied.id)).status, 200, "current quote read authority is independent of legacy management flags");
    assert.equal((await request("not-found", actor.id)).status, 404);
    const response = await request(quote.id, actor.id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const timeline = await response.json();
    assert.equal(timeline.events.filter((event: any) => event.id === `activity:service:${serviceEvent.id}`).length, 1);
    assert.equal(timeline.events.find((event: any) => event.id === `activity:service:${serviceEvent.id}`)?.title.en, "Updated service preparation");
    assert.equal(JSON.stringify(timeline).includes("FOREIGN_SERVICE_MARKER"), false);
    assert.ok(Object.values(timeline.sources).every(s => s === "ok"));
    assert.equal(timeline.events.filter((e: any) => e.category === "commercial").length, 1);
    const stage = timeline.events.find((e: any) => e.category === "commercial");
    assert.equal(stage.actor.name, actor.fullName);
    assert.equal(stage.actor.kind, "staff");
    assert.ok(stage.details.some((d: any) => d.en === "New → In review"));
    assert.ok(stage.details.some((d: any) => d.en.includes("Reviewed inventory with customer")));
    assert.ok(timeline.events.some((e: any) => e.actor.availability === "unavailable"));
    assert.equal(timeline.events.filter((e: any) => e.title.en === "Assigned follow-up ownership").length, 0,
      "claim combines ownership with the stage event; assigning the same owner again is a no-op");
    assert.ok(stage.details.some((d: any) => d.en.includes(actor.fullName)), "claim history retains the resulting owner");
    const output = JSON.stringify(timeline);
    for (const forbidden of ["FOREIGN_QUOTE_MARKER", "NEVER_RETURN_THIS", "Synthetic origin", '"metadata"', '"changes"', "password"])
      assert.ok(!output.includes(forbidden), forbidden);
    assert.deepEqual(await db.select().from(quoteAuditEvents), before, "timeline must not rewrite/backfill audit evidence");
    await db.execute(sql`ALTER TABLE quote_audit_events RENAME TO fixture_unavailable_audit`);
    const partial = await (await request(quote.id, actor.id)).json();
    assert.equal(partial.sources.audit, "unavailable");
    assert.equal(partial.sources.activity, "ok");
    assert.ok(partial.events.some((e: any) => e.category === "commercial"), "history still identifies unambiguous commercial stages");
    assert.ok(!JSON.stringify(partial).includes("does not exist"));
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await closeAccountDatabase();
    await pool.end();
  }
});
