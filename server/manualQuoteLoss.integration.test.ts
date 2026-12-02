import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { freshLaunchState, quotes, quoteActivityLog, operationalServices } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { ensureManualLossGuard } from "./manualLossGuardInstall";

test("manual loss API requires auth, category, explanation and version; returns durable closure and replays once", { timeout: 120000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_manual_loss";
  process.env.SESSION_SECRET = "synthetic-manual-loss-signing";
  for (const f of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql", "0072_review_entry_ownership.sql",
    "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql", "0079_manual_quote_loss.sql"])
    await pool.query(await readFile(`migrations/${f}`, "utf8"));
  const originalCommercialGuard = (await pool.query("SELECT pg_get_functiondef('guard_quote_commercial_write()'::regprocedure) AS definition")).rows[0].definition;
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: id === "root" ? INITIAL_ADMIN_EMAIL : "synthetic-loss-client@example.test", verification: { status: "verified" } }],
  }));
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    const actor = req.header("x-fixture-actor");
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: actor || null, sessionId: actor || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app); await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const request = (path: string, body?: unknown, actor = "root") => fetch(`http://127.0.0.1:${address.port}${path}`, {
    method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(actor ? { "x-fixture-actor": actor } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const ok = async (r: Response) => { assert.ok(r.ok, await r.clone().text()); return r.json(); };
  try {
    await ok(await request("/api/impersonate/current"));
    await ok(await request("/api/impersonate/current", undefined, "customer"));
    const [q] = await db.insert(quotes).values({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
      homeSize: "studio", serviceMode: "general_point_to_point", isPartial: false }).returning();
    const path = `/api/admin/quotes/${q.id}/commercial`;
    const booking = { command: "transition", toStage: "confirmed", expectedVersion: q.commercialVersion,
      key: "synthetic-booking-no-evidence", reason: "No payment or sent offer exists" };
    assert.equal((await request(path, booking, "customer")).status, 403);
    const blockedBooking = await request(path, booking);
    assert.equal(blockedBooking.status, 409);
    assert.match((await blockedBooking.json()).message, /offer changed/);
    const stageRead = await ok(await request(path));
    assert.match(stageRead.transitions.find((item: any) => item.toStage === "confirmed").blockedReason, /sent offer/);
    assert.equal(stageRead.service, null);
    assert.equal((await request(`/api/admin/quotes/${q.id}/transition`, {
      toStage: "closed_won", expectedVersion: q.commercialVersion, key: "synthetic-booking-no-reason",
    })).status, 400, "the compatibility stage route cannot synthesize a booking reason");
    const body = { command: "close_lost", reasonCode: "price_declined", reason: "Customer specified a lower budget for this request",
      expectedVersion: q.commercialVersion, key: "synthetic-manual-loss-once" };
    assert.equal((await request(path, body, "")).status, 401);
    assert.equal((await request(path, body, "customer")).status, 403);
    for (const patch of [{ reasonCode: "" }, { reason: "" }, { reasonCode: "invented" }])
      assert.equal((await request(path, { ...body, ...patch })).status, 400);
    assert.equal((await request(path, { ...body, expectedVersion: 900 })).status, 409);
    await pool.query("DROP FUNCTION quote_manual_loss_ready()");
    const missingSetup = await request(path, body);
    assert.equal(missingSetup.status, 503);
    assert.equal((await missingSetup.json()).code, "LOSS_SETUP_REQUIRED");
    assert.deepEqual((await ok(await request(path))).lossSetup, { ready: false, code: "LOSS_SETUP_REQUIRED" });
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))?.commercialStage, "submitted_new");
    assert.equal(await ensureManualLossGuard(), "installed");
    await pool.query("ALTER TABLE quotes DISABLE TRIGGER guard_quote_closure_action");
    const damagedGuard = await request(path, body);
    assert.equal(damagedGuard.status, 503);
    assert.equal((await damagedGuard.json()).code, "LOSS_GUARD_REPAIR_REQUIRED");
    assert.deepEqual((await ok(await request(path))).lossSetup, { ready: false, code: "LOSS_GUARD_REPAIR_REQUIRED" });
    assert.equal(await ensureManualLossGuard(), "installed");
    assert.deepEqual((await ok(await request(path))).lossSetup, { ready: true });
    const first = await ok(await request(path, body));
    assert.equal(first.commercialStage, "lost");
    assert.equal(await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }), undefined,
      "Perdida never creates a service");
    assert.deepEqual(await ok(await request(path, body)), first);
    const closed = await ok(await request(path));
    assert.equal(closed.stage, "lost");
    assert.equal(closed.lossClosure.reasonCode, "price_declined");
    assert.equal(closed.lossClosure.explanation, body.reason);
    assert.equal(closed.lossClosure.previousState, "submitted_new");
    assert.ok(closed.lossClosure.actorId && closed.lossClosure.createdAt);
    assert.equal((await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id)))
      .filter(a => a.actionType === "commercial.lost").length, 1);
    const [draft] = await db.insert(quotes).values({ fromAddress: "Unfinished synthetic origin",
      toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "general_point_to_point", isPartial: true }).returning();
    const draftPath = `/api/admin/quotes/${draft.id}/commercial`;
    const draftBody = { ...body, expectedVersion: draft.commercialVersion, key: "started-loss-once",
      reasonCode: "customer_no_longer_needs", reason: "Customer confirmed the service is no longer needed." };
    assert.equal((await request(draftPath, draftBody, "customer")).status, 403);
    await pool.query(originalCommercialGuard);
    assert.deepEqual((await ok(await request(draftPath))).lossSetup, { ready: false, code: "LOSS_SETUP_REQUIRED" });
    assert.equal((await request(draftPath, draftBody)).status, 503);
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, draft.id) }))?.commercialStage, "draft");
    assert.equal(await ensureManualLossGuard(), "installed");
    const closedDraft = await ok(await request(draftPath, draftBody));
    assert.equal(closedDraft.commercialStage, "lost");
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, draft.id) }))?.isPartial, true);
    assert.deepEqual(await ok(await request(draftPath, draftBody)), closedDraft);
    const draftRead = await ok(await request(draftPath));
    assert.equal(draftRead.stage, "lost");
    assert.equal(draftRead.lossClosure.previousState, "draft");
    assert.equal(draftRead.lossClosure.reasonCode, "customer_no_longer_needs");
    assert.equal(draftRead.lossClosure.explanation, draftBody.reason);
    assert.equal((await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, draft.id)))
      .filter(a => a.actionType === "commercial.lost").length, 1);
  } finally {
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
