import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { users, userRoles, quotes, quoteActivityLog, quoteFollowupAttempts, platformRoles, platformRoleModules } from "@shared/schema";
import { quoteManualActivityRouter } from "./quoteManualActivityRouter";
import { opportunityTimelineRouter } from "./opportunityTimelineRouter";

test("manual activity preserves backdated evidence, retry identity, customer provenance, corrections and authority", async () => {
  const [staff, customer, viewer] = await db.insert(users).values([
    { fullName: "Activity operator", userType: "admin" }, { fullName: "Unclaimed customer", userType: "client" },
    { fullName: "Activity read-only", userType: "admin" },
  ]).returning();
  const [role] = await db.insert(platformRoles).values({ slug: `activity_reader_${randomUUID().slice(0, 8)}`, name: "Activity reader", active: true }).returning();
  await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:quotes" });
  await db.insert(userRoles).values([{ userId: staff.id, role: "super_admin" }, { userId: customer.id, role: "client" }, { userId: viewer.id, role: role.slug }]);
  const [quote, other, draft] = await db.insert(quotes).values([
    { leadCustomerId: customer.id, createdByAdminId: staff.id, fromAddress: "A", toAddress: "B", homeSize: "studio", serviceMode: "general_move", isPartial: false },
    { fromAddress: "C", toAddress: "D", homeSize: "studio", serviceMode: "general_move", isPartial: false },
    { fromAddress: "E", toAddress: "F", homeSize: "studio", serviceMode: "general_move", isPartial: true },
  ]).returning();
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", quoteManualActivityRouter(), opportunityTimelineRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const root = `http://127.0.0.1:${(server.address() as any).port}/api/admin/quotes`;
  const call = (qid: string, body?: object, uid: string | null = staff.id) => fetch(`${root}/${qid}/manual-activities`, {
    method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(uid ? { "x-fixture-user": uid } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  try {
    const before = await db.select().from(quoteFollowupAttempts).where(eq(quoteFollowupAttempts.quoteId, quote.id));
    const activity = { type: "unanswered_call", classification: "commercial", channel: "phone", outcome: "no_answer",
      notes: "Called twice; customer requested earlier callback.", occurredAt: "2025-01-01T10:00:00Z" };
    const command = { key: randomUUID(), operation: "record", activity };
    assert.equal((await call(quote.id, undefined, null)).status, 401);
    assert.equal((await call(quote.id, command, customer.id)).status, 403);
    assert.equal((await call(quote.id, command, viewer.id)).status, 403);
    const readOnly = await call(quote.id, undefined, viewer.id);
    assert.equal(readOnly.status, 200);
    assert.equal((await readOnly.json()).canManage, false);
    assert.equal((await call(quote.id, { ...command, expectedCustomerId: randomUUID() })).status, 409);
    assert.equal((await call(draft.id, command)).status, 409);
    const response = await call(quote.id, command);
    assert.equal(response.status, 201, await response.clone().text());
    const saved = await response.json();
    assert.equal(saved.metadata.customerId, customer.id, "lead profile is the customer, not assisting staff");
    assert.equal(saved.actorId, staff.id);
    assert.equal(saved.actorName, "Activity operator");
    assert.ok(+new Date(saved.createdAt) > +new Date(activity.occurredAt));
    assert.equal((await (await call(quote.id, command)).json()).id, saved.id);
    assert.equal((await call(quote.id, { ...command, activity: { ...activity, notes: "Different content on the same key" } })).status, 409);
    const correction = await call(quote.id, { key: randomUUID(), operation: "correct", targetId: saved.id, reason: "Corrected call occurrence details",
      activity: { ...activity, notes: "Corrected: only one unanswered call occurred." } });
    assert.equal(correction.status, 201);
    const corrected = await correction.json();
    assert.equal((await call(quote.id, { key: randomUUID(), operation: "void", targetId: saved.id, reason: "A stale second correction" })).status, 409);
    assert.equal((await call(other.id, { key: randomUUID(), operation: "void", targetId: corrected.id, reason: "Wrong quote must not change" })).status, 404);
    assert.equal((await call(quote.id, { key: randomUUID(), operation: "void", targetId: corrected.id, reason: "The call was logged on the wrong quote" })).status, 201);
    const listing = await (await call(quote.id)).json();
    assert.equal(listing.customerId, customer.id);
    assert.equal(listing.activities.find((row: any) => row.id === saved.id).state, "superseded");
    assert.equal(listing.activities.find((row: any) => row.id === corrected.id).state, "voided");
    assert.equal(listing.activities.find((row: any) => row.id === saved.id).metadata.notes, activity.notes);
    const timelineResponse = await fetch(`${root}/${quote.id}/timeline`, { headers: { "x-fixture-user": staff.id } });
    assert.equal(timelineResponse.status, 200);
    const timeline = await timelineResponse.json();
    const entry = timeline.events.find((row: any) => row.id === `activity:${saved.id}`);
    assert.equal(entry.occurredAt, "2025-01-01T10:00:00.000Z");
    assert.ok(entry.details.some((row: any) => row.en.includes("Recorded:")));
    assert.ok(entry.details.some((row: any) => row.en.includes("SUPERSEDED")));
    assert.deepEqual(await db.select().from(quoteFollowupAttempts).where(eq(quoteFollowupAttempts.quoteId, quote.id)), before);
    assert.equal((await db.select().from(quotes).where(eq(quotes.id, quote.id)))[0].commercialStage, quote.commercialStage);
    assert.equal((await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, quote.id))).filter(row => row.actionType === "quote.manual_activity").length, 3);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
