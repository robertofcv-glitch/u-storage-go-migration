import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { users, userRoles, adminPermissions, quotes, quoteActivityLog, activityLogs, platformRoles, platformRoleModules } from "@shared/schema";
import { calculationLogsRouter, readCalculationLogs } from "./calculationLogsRouter";

test("calculation feed merges retained sources, pages globally, enforces permissions and does not write", { timeout: 60_000 }, async () => {
  const app = express();
  app.use((req: any, _res, next) => { req.clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", calculationLogsRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address() as { port: number };
  const request = (userId?: string, page = "") => fetch(`http://127.0.0.1:${address.port}/api/admin/activity-logs/calculations${page}`, {
    headers: userId ? { "x-fixture-user": userId } : {},
  });
  try {
    const [actor, denied] = await db.insert(users).values([
      { fullName: "Calculation reviewer", userType: "admin" }, { fullName: "Activity-only reader", userType: "admin" },
    ]).returning();
    await db.insert(userRoles).values([{ userId: actor.id, role: "super_admin" }, { userId: denied.id, role: "admin" }]);
    await db.insert(adminPermissions).values([{ userId: actor.id, isSuperAdmin: true }, { userId: denied.id, isSuperAdmin: false }]);
    const [role] = await db.insert(platformRoles).values({ slug: "calculation_activity_only", name: "Activity only" }).returning();
    await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:activity" });
    await db.insert(userRoles).values({ userId: denied.id, role: role.slug });
    const [quote, draft] = await db.insert(quotes).values([
      { quoteNumber: "RK-CALC", fromAddress: "Current address is not historical input", toAddress: "Current destination", homeSize: "studio", serviceMode: "general_move", isPartial: false },
      { fromAddress: "Private draft", toAddress: "Private destination", homeSize: "studio", serviceMode: "general_move", isPartial: true },
    ]).returning();
    const start = new Date("2090-01-01T00:00:00.000Z");
    const [initial] = await db.insert(activityLogs).values({
      action: "estimate.calculated", entityType: "calculation", createdAt: start, details: { result: { estimatedCost: { low: 1, high: 2 } } },
    }).returning();
    const [recalc, failed] = await db.insert(quoteActivityLog).values([
      { quoteId: quote.id, description: "Successful recalculation", actionType: "quote.estimate_recalculated", actorType: "admin", actorId: actor.id,
        actorName: "Historical actor name", createdAt: new Date(+start + 1000),
        metadata: { result: { low: 100, high: 130, currency: "MXN" }, pricingProvenance: { key: "DO_NOT_EXPOSE" } } },
      { quoteId: quote.id, description: "Failed recalculation", actionType: "quote.estimate_recalculation_failed", actorType: "admin",
        createdAt: new Date(+start + 2000), metadata: { reason: "DO_NOT_EXPOSE" } },
      { quoteId: draft.id, description: "Private calculation", actionType: "quote.estimate_recalculated", actorType: "admin",
        createdAt: new Date(+start + 3000), metadata: { result: { low: 900, high: 999, currency: "MXN" } } },
      { quoteId: quote.id, description: "Unrelated note", actionType: "note_added", actorType: "admin", createdAt: new Date(+start + 4000) },
    ]).returning();
    await db.insert(activityLogs).values(Array.from({ length: 110 }, () => ({
      action: "unrelated.fixture", createdAt: new Date(+start + 5000),
    })));
    const counts = async () => (await db.execute(sql`select
      (select count(*) from activity_logs) as platform,
      (select count(*) from quote_activity_log) as quote,
      (select count(*) from quote_audit_events) as audit`)).rows;
    const before = await counts();
    assert.equal((await request()).status, 401);
    assert.equal((await request(denied.id)).status, 403, "Activity access alone cannot expose quote evidence");
    for (const page of ["?limit=0", "?limit=101", "?offset=-1", "?offset=nope"]) {
      assert.equal((await request(actor.id, page)).status, 400);
    }
    const response = await request(actor.id, "?limit=2");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const first = await response.json();
    assert.deepEqual(first.logs.map((r: any) => r.id), [`quote:${failed.id}`, `quote:${recalc.id}`]);
    assert.equal(first.nextOffset, 2);
    assert.equal(first.logs[1].quoteNumber, "RK-CALC");
    assert.equal(first.logs[1].actorName, "Historical actor name");
    assert.equal(first.logs[1].origin, null, "never fill evidence from current quote");
    assert.doesNotMatch(JSON.stringify(first), /DO_NOT_EXPOSE|Private draft/);
    const second = await readCalculationLogs(2, 2);
    assert.equal(second.logs[0].id, initial.id, "legacy command identity preserved");
    assert.equal(second.nextOffset, null);
    const again = await readCalculationLogs(2, 0);
    assert.deepEqual(again, first);
    assert.deepEqual(await counts(), before, "reading twice must not duplicate audit events");
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeAccountDatabase();
    await pool.end();
  }
});
