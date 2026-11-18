import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { users, userRoles, quotes, quoteActivityLog, quoteFollowupAttempts, platformRoles, platformRoleModules, tokuLinks, quotePaymentReceipts, quoteOfferRevisions } from "@shared/schema";
import { quoteManualActivityRouter } from "./quoteManualActivityRouter";
import { opportunityTimelineRouter } from "./opportunityTimelineRouter";
import { salesStage } from "@shared/quoteSalesWorkspace";
import { commercialQuoteReadProjection } from "./services/quoteLifecycle";
import { registerServiceOperationsRouter } from "./serviceOperationsRouter";
import { storage } from "./storage";

test("historical payment-link references persist without sending, charging or changing quote authority", async () => {
  const [staff, customer, viewer] = await db.insert(users).values([
    { fullName: "Archive operator", userType: "admin" }, { userType: "client" }, { userType: "admin" },
  ]).returning();
  const [role] = await db.insert(platformRoles).values({ slug: `archive_reader_${randomUUID().slice(0, 8)}`, name: "Archive reader", active: true }).returning();
  await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:quotes" });
  await db.insert(userRoles).values([{ userId: staff.id, role: "super_admin" },
    { userId: customer.id, role: "client" }, { userId: viewer.id, role: role.slug }]);
  const [quote] = await db.insert(quotes).values({ leadCustomerId: customer.id, createdByAdminId: staff.id,
    fromAddress: "Historical A", toAddress: "Historical B", homeSize: "studio", serviceMode: "general_move",
    moveDate: new Date("2020-03-05T16:00:00Z"), isPartial: false }).returning();
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.clerkLocalUserId = req.get("x-fixture-user"); req.session = {}; next(); });
  app.use("/api", quoteManualActivityRouter(), registerServiceOperationsRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/admin/quotes/${quote.id}/payment-link-records`;
  // The quote page reads this endpoint for its lifecycle bar and stage workspace.
  const commercial = async () => {
    const response = await fetch(url.replace("payment-link-records", "commercial"), { headers: { "x-fixture-user": staff.id } });
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  const listed = async (status: string) => (await storage.getAdminQuotesList(status)).some(q => q.id === quote.id);
  const call = (body?: object, uid: string | null = staff.id) => fetch(url, {
    method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(uid ? { "x-fixture-user": uid } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  try {
    const body = { key: randomUUID(), provider: "toku", url: "https://pay.example.com/toku/original",
      linkCreatedOn: "2020-02-01", linkExpiresOn: "2020-03-01", state: "expired", reference: "Original historical debt" };
    assert.equal((await call(undefined, null)).status, 401);
    assert.equal((await call(body, customer.id)).status, 403);
    assert.equal((await call(body, viewer.id)).status, 403);
    assert.equal((await (await call(undefined, viewer.id)).json()).canManage, false);
    const before = await db.query.quotes.findFirst({ where: eq(quotes.id, quote.id) });
    const responses = await Promise.all([call(body), call(body)]);
    for (const response of responses) assert.equal(response.status, 201, await response.clone().text());
    const [saved, retried] = await Promise.all(responses.map(response => response.json()));
    assert.equal(saved.id, retried.id);
    assert.equal(saved.recordOnly, true); assert.equal(saved.state, "expired");
    assert.equal(saved.linkCreatedOn, "2020-02-01"); assert.equal(saved.linkExpiresOn, "2020-03-01");
    assert.ok(+new Date(saved.recordedAt) > +new Date("2020-03-01"));
    assert.equal(saved.actorName, "Archive operator");
    assert.equal((await (await call({ ...body, key: randomUUID() })).json()).id, saved.id);
    assert.equal((await call({ ...body, reference: "Changed on same key" })).status, 409);
    for (const patch of [{ paymentVerified: true }, { url: "javascript:alert(1)" },
      { url: "https://127.0.0.1/link" }, { url: "https://user:password@pay.example.com/" },
      { linkCreatedOn: "2020-02-31" }, { linkExpiresOn: "2020-01-01" }])
      assert.equal((await call({ ...body, key: randomUUID(), ...patch })).status, 400);
    const listing = await (await call()).json();
    assert.equal(listing.records.length, 1);
    assert.deepEqual(await db.query.quotes.findFirst({ where: eq(quotes.id, quote.id) }), before);
    for (const table of [tokuLinks, quotePaymentReceipts, quoteOfferRevisions])
      assert.equal((await db.select().from(table).where(eq(table.quoteId, quote.id))).length, 0);
    const advance = (body: object, uid: string = staff.id) => fetch(url.replace("payment-link-records", "administrative-progression"), {
      method: "POST", headers: { "Content-Type": "application/json", "x-fixture-user": uid }, body: JSON.stringify(body),
    });
    const command = { key: randomUUID(), action: "advance", acknowledgeNoSend: true };
    assert.equal((await advance(command, customer.id)).status, 403);
    assert.equal((await advance(command, viewer.id)).status, 403);
    assert.equal((await advance({ ...command, acknowledgeNoSend: false })).status, 400);
    assert.equal((await advance({ ...command, paymentVerified: true })).status, 400);
    const initial = await commercial();
    assert.equal(initial.workQueueStage, initial.stage);
    assert.equal(initial.advancedWithoutSending, false);
    const forwards = await Promise.all([advance(command), advance(command)]);
    for (const response of forwards) assert.equal(response.status, 200, await response.clone().text());
    const progressed = (await db.query.quotes.findFirst({ where: eq(quotes.id, quote.id) }))!;
    assert.equal(progressed.commercialStage, before!.commercialStage, "Administrative placement cannot fabricate a sent commercial commitment");
    assert.equal(progressed.commercialSentAt, before!.commercialSentAt);
    assert.equal(progressed.priceClientResponse, before!.priceClientResponse);
    const projection = await commercialQuoteReadProjection(progressed);
    assert.equal(projection.advancedWithoutSending, true);
    assert.equal(salesStage({ ...progressed, ...projection }), "sent");
    const placed = await commercial();
    assert.equal(placed.workQueueStage, "sent", "quote page uses the same Enviada placement as Sales");
    assert.equal(placed.stage, initial.stage, "stored classification for guards stays unchanged");
    assert.equal(placed.advancedWithoutSending, true);
    assert.equal(placed.safeguards?.currentSend ?? false, false, "placement is not delivery evidence");
    assert.equal(await listed("sent"), true, "server status filter uses the shared placement");
    assert.equal(await listed(initial.stage), false);
    assert.equal((progressed.finalReview as any).administrativeProgression.emailSent, false);
    assert.equal((progressed.finalReview as any).administrativeProgression.paymentVerified, false);
    assert.equal((progressed.finalReview as any).administrativeProgression.acceptanceVerified, false);
    assert.equal((await advance({ ...command, action: "reopen" })).status, 409);
    assert.equal((await advance({ key: randomUUID(), action: "reopen", acknowledgeNoSend: true })).status, 200);
    const reopened = (await db.query.quotes.findFirst({ where: eq(quotes.id, quote.id) }))!;
    assert.equal((await commercialQuoteReadProjection(reopened)).advancedWithoutSending, false);
    const returned = await commercial();
    assert.equal(returned.workQueueStage, initial.stage, "Volver a revisión restores the review placement");
    assert.equal(returned.advancedWithoutSending, false);
    assert.equal(await listed("sent"), false);
    assert.equal(await listed(initial.stage), true);
    assert.equal((await (await call()).json()).records[0].id, saved.id, "Returning to review retains archived link evidence");
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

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
