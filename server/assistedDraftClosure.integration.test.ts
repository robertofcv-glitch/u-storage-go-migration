import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool, inDatabaseTransaction } from "./db";
import { freshLaunchState, users, userRoles, adminPermissions, quotes, inventoryItems, assistedDraftClosures, quoteActivityLog, operationalServices, quotePaymentReceipts, platformRoles, platformRoleModules, guestQuoteSubmissions, preQuoteNotifications } from "@shared/schema";
import { storage } from "./storage";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { assistedDiscardReady, discardAssistedDraft, withActiveAssistedDraft } from "./services/assistedDraftClosure";
import { ASSISTED_DISCARD_APPROVAL } from "./quotePersistenceContext";

test("real assisted routes: retained discard, authorization, rollout, stale and concurrent writers", { timeout: 120_000 }, async t => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.ASSISTED_DISCARD_APPROVAL = ASSISTED_DISCARD_APPROVAL;
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_assisted_session_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const emails: Record<string, string> = { root: INITIAL_ADMIN_EMAIL, sales: "synthetic-sales@u-storagelogistics.com", other: "synthetic-other@u-storagelogistics.com", viewer: "synthetic-viewer@u-storagelogistics.com", client: "synthetic-client@example.test" };
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: emails[subject], verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const request = (path: string, method = "GET", body?: unknown, actor: string | null = "root") => fetch(`${base}${path}`, {
    method, headers: { "Content-Type": "application/json", ...(actor ? { Cookie: `fixture_provider=${actor}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const prefixes = ["/api/admin/assisted-quotes/drafts", "/api/admin/quotes/assisted/drafts"];
  const errorMatches = (re: RegExp) => (error: any) => re.test(error.cause?.message || error.message);
  try {
    const identities: Record<string, string> = {};
    for (const subject of Object.keys(emails)) {
      const response = await request("/api/impersonate/current", "GET", undefined, subject);
      assert.equal(response.status, 200, await response.clone().text());
      identities[subject] = (await response.json()).user.id;
    }
    for (const subject of ["sales", "other", "viewer"]) {
      await db.insert(userRoles).values({ userId: identities[subject], role: subject !== "viewer" ? "ventas" : "admin" }).onConflictDoNothing();
      await db.insert(adminPermissions).values({ userId: identities[subject], canManageQuotes: subject === "viewer" }).onConflictDoNothing();
    }
    // The actual managed sales definition, not an invented permission fallback.
    const [salesRole] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "ventas"));
    assert.ok(salesRole);
    await db.insert(platformRoleModules).values([
      { roleId: salesRole.id, moduleKey: "module:quotes" },
      { roleId: salesRole.id, moduleKey: "capability:quotes:assisted" },
    ]).onConflictDoNothing();
    const [customer] = await db.insert(users).values({ fullName: "Synthetic retained customer", userType: "client" }).returning();
    const create = async (overrides: Partial<typeof quotes.$inferInsert> = {}) => {
      const [quote] = await db.insert(quotes).values({
        quoteOrigin: "assisted", createdByAdminId: identities.root, actingEmployeeId: identities.root,
        followUpOwnerId: identities.root, userId: customer.id, leadCustomerId: customer.id,
        isPartial: true, commercialStage: "draft", workflowStatus: "intake", status: "pending",
        fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio",
        moveAvailabilityStart: "2035-01-01", moveAvailabilityEnd: "2035-01-03",
        contactName: "Synthetic customer", contactEmail: "synthetic@example.test",
        serviceMode: "general_point_to_point", ...overrides,
      }).returning();
      await db.insert(inventoryItems).values({ quoteId: quote.id, itemName: "Retained chair", room: "living", quantity: 3 });
      return quote;
    };
    await t.test("Sales continues public Iniciada on the same identity; only valid submission establishes Nueva once", async () => {
      await storage.updateUstorageSettings({ generalMovesEnabled: true });
      for (const owner of [customer.id, null]) {
        const started = await create({ quoteOrigin: "public", userId: owner, leadCustomerId: null,
          actingEmployeeId: null, createdByAdminId: null, followUpOwnerId: null,
          moveAvailabilityStart: null, moveAvailabilityEnd: null });
        const endpoint = `${prefixes[0]}/${started.id}`;
        const listResponse = await request("/api/admin/quotes", "GET", undefined, "sales");
        assert.equal(listResponse.status, 200, await listResponse.clone().text());
        const list = await listResponse.json();
        const initial = list.quotes.find((q: any) => q.id === started.id);
        assert.equal(initial.commercialState, "draft");
        assert.equal((await request(`${endpoint}/resume`, "POST", {}, "sales")).status, 200);
        assert.equal((await request(`${prefixes[1]}/${started.id}`, "GET", undefined, "other")).status, 200);
        for (const denied of [null, "client", "viewer"]) {
          assert.ok([401, 403].includes((await request(`${endpoint}/resume`, "POST", {}, denied)).status));
        }
        assert.equal((await request(`${endpoint}/finalize`, "POST", {}, "sales")).status, 400);
        assert.equal((await storage.getQuote(started.id))?.isPartial, true, "invalid intake remains Iniciada");
        const saved = await request(endpoint, "PATCH", {
          customerName: "Phone-verified synthetic customer",
          moveAvailabilityStart: "2035-01-01", moveAvailabilityEnd: "2035-01-03",
          preferredMoveDates: ["2035-01-02"], blockedMoveDates: [],
        }, "sales");
        assert.equal(saved.status, 200, await saved.clone().text());
        const afterSave = await storage.getQuote(started.id);
        assert.equal(afterSave?.userId, owner);
        assert.equal(afterSave?.quoteOrigin, "public");
        assert.equal(afterSave?.actingEmployeeId, null, "collaboration is not original employee provenance");
        assert.equal(afterSave?.createdByAdminId, null);
        assert.equal(afterSave?.isPartial, true, "autosave does not submit");
        const responses = await Promise.all(["sales", "other"].map(actor =>
          request(`${endpoint}/finalize`, "POST", {}, actor)));
        for (const response of responses) assert.equal(response.status, 200, await response.clone().text());
        const submitted = await storage.getQuote(started.id);
        assert.equal(submitted?.id, started.id);
        assert.equal(submitted?.quoteNumber, started.quoteNumber);
        assert.equal(submitted?.isPartial, false);
        assert.equal(submitted?.commercialStage, "submitted_new");
        assert.equal(submitted?.userId, owner);
        assert.equal(submitted?.quoteOrigin, "public");
        assert.equal(submitted?.commercialSentAt, null);
        assert.equal(submitted?.commercialConfirmedAt, null);
        const events = await storage.getQuoteActivityLog(started.id);
        assert.equal(events.filter(event => event.actionType === "quote_submitted").length, 1);
        const receipts = await db.select().from(guestQuoteSubmissions).where(eq(guestQuoteSubmissions.quoteId, started.id));
        assert.equal(receipts.length, owner ? 0 : 1, "real guest submission remains claimable, without assigning the employee");
        if (receipts.length) assert.equal(receipts[0].claimedAt, null);
        assert.equal((await db.select().from(preQuoteNotifications).where(eq(preQuoteNotifications.quoteId, started.id))).length, 0,
          "phone completion does not enable customer messaging");
        const finalList = await (await request("/api/admin/quotes", "GET", undefined, "sales")).json();
        assert.equal(finalList.quotes.filter((q: any) => q.id === started.id).length, 1);
        assert.equal(finalList.quotes.find((q: any) => q.id === started.id).commercialState, "submitted_new");
        assert.equal((await request(endpoint, "PATCH", { customerName: "Stale draft" }, "sales")).status, 409);
        assert.equal((await request(`${endpoint}/discard`, "POST", { confirm: true }, "root")).status, 404,
          "public records never acquire assisted-only discard authority");
      }
      const unresolved = await create({ quoteOrigin: "unknown", createdByAdminId: null, actingEmployeeId: null });
      const unresolvedList = await (await request("/api/admin/quotes", "GET", undefined, "sales")).json();
      assert.equal(unresolvedList.quotes.filter((q: any) => q.id === unresolved.id).length, 1,
        "all saved drafts are visible, including legacy starts requiring source review");
      assert.equal((await request(`${prefixes[0]}/${unresolved.id}/resume`, "POST", {}, "sales")).status, 404,
        "visibility cannot invent missing source authority");
    });
    const draft = await create({ createdByAdminId: identities.sales, actingEmployeeId: identities.sales, followUpOwnerId: identities.other });
    await t.test("missing table or guards disables only discard, not quote visibility", async () => {
      assert.equal(await assistedDiscardReady(), false, "ORM export does not install guards");
      await db.execute(sql`DROP TABLE assisted_draft_closures`);
      for (const prefix of prefixes) {
        const list = await request(prefix);
        assert.equal(list.status, 200);
        const payload = await list.json();
        assert.equal(payload.discard.available, false);
        assert.ok(payload.drafts.some((q: any) => q.id === draft.id));
        const response = await request(`${prefix}/${draft.id}/discard`, "POST", { confirm: true });
        assert.equal(response.status, 503);
        assert.equal((await response.json()).code, "ASSISTED_DISCARD_UNAVAILABLE");
      }
      assert.ok((await storage.getAdminQuotesList()).some(q => q.id === draft.id));
      await db.execute(sql.raw(await readFile("migrations/0022_assisted_draft_closure.sql", "utf8")));
      assert.equal(await assistedDiscardReady(), false, "creator immutability requires its separate narrow guard");
      await db.execute(sql.raw(await readFile("migrations/0026_assisted_discard_creator.sql", "utf8")));
      assert.equal(await assistedDiscardReady(), true);
      await inDatabaseTransaction(async () => {
        await db.execute(sql`SET LOCAL transaction_read_only=on`);
        assert.equal(await assistedDiscardReady(), false, "read-only safeguards must not be relaxed by discard");
      });
    });
    await t.test("fresh preview still requires independent operation approval through both aliases", async () => {
      delete process.env.ASSISTED_DISCARD_APPROVAL;
      try {
        assert.equal(await assistedDiscardReady(), false);
        for (const prefix of prefixes) {
          const payload = await (await request(prefix)).json();
          assert.equal(payload.discard.available, false);
          assert.equal(payload.discard.reason, "approval_required");
          const response = await request(`${prefix}/${draft.id}/discard`, "POST", { confirm: true });
          assert.equal(response.status, 503);
          assert.equal((await response.json()).reason, "approval_required");
        }
        assert.equal((await db.select().from(assistedDraftClosures)).length, 0);
      } finally {
        process.env.ASSISTED_DISCARD_APPROVAL = ASSISTED_DISCARD_APPROVAL;
      }
      assert.equal((await (await request(prefixes[0])).json()).discard.available, true);
    });
    await t.test("original creator needs no management grant; follow-up assignee, other sales and ordinary manager are denied", async () => {
      for (const prefix of prefixes) {
        for (const [actor, expected] of [[null, 401], ["client", 403], ["viewer", 403], ["other", 403]] as const) {
          const response = await request(`${prefix}/${draft.id}/discard`, "POST", { confirm: true }, actor);
          assert.equal(response.status, expected, `${prefix}/${actor}: ${await response.text()}`);
        }
        assert.equal((await request(`${prefix}/${draft.id}/discard`, "POST", {})).status, 400);
      }
      const list = await request(prefixes[0], "GET", undefined, "sales");
      assert.equal(list.status, 200, await list.clone().text());
      const payload = await list.json();
      assert.equal(payload.drafts.find((q: any) => q.id === draft.id).discard.allowed, true);
      const otherList = await (await request(prefixes[1], "GET", undefined, "other")).json();
      assert.equal(otherList.drafts.find((q: any) => q.id === draft.id)?.discard.allowed, false,
        "Sales can continue another creator's started quote, but cannot discard it");
      const noCreator = await create({ createdByAdminId: null, followUpOwnerId: identities.sales });
      assert.equal((await request(`${prefixes[0]}/${noCreator.id}/discard`, "POST", { confirm: true }, "sales")).status, 403);
      assert.equal((await request(`${prefixes[1]}/${noCreator.id}/discard`, "POST", { confirm: true }, "root")).status, 200);
      await assert.rejects(db.update(quotes).set({ createdByAdminId: identities.other }).where(eq(quotes.id, draft.id)), errorMatches(/immutable/));
      await assert.rejects(db.update(quotes).set({ actingEmployeeId: identities.other }).where(eq(quotes.id, draft.id)), errorMatches(/immutable/));
    });
    await t.test("duplicate confirmations retain exact quote, customer, inventory, provenance and one event", async () => {
      await db.execute(sql`INSERT INTO quote_client_intakes(quote_id) VALUES(${draft.id})`);
      await db.execute(sql`INSERT INTO quote_prospects(quote_id,user_id,state) VALUES(${draft.id},${identities.sales},'associated')`);
      const intakeBefore = (await db.execute(sql`SELECT * FROM quote_client_intakes WHERE quote_id=${draft.id}`)).rows;
      const linksBefore = (await db.execute(sql`SELECT * FROM quote_prospects WHERE quote_id=${draft.id}`)).rows;
      const before = await storage.getQuote(draft.id);
      const inventory = await storage.getInventoryByQuote(draft.id);
      const metricsBefore = await (await request("/api/admin/assisted-quotes/metrics")).json();
      const outboundBefore = await db.execute(sql`SELECT
        (SELECT count(*) FROM pre_quote_notifications) AS notifications,
        (SELECT count(*) FROM toku_links) AS payments,
        (SELECT count(*) FROM operational_services) AS services`);
      const responses = await Promise.all(Array.from({ length: 8 }, (_, i) =>
        request(`${prefixes[i % 2]}/${draft.id}/discard`, "POST", { confirm: true }, "sales")));
      for (const response of responses) assert.equal(response.status, 200, await response.clone().text());
      const results = await Promise.all(responses.map(response => response.json()));
      assert.ok(results.every(r => r.closure.discardedAt === results[0].closure.discardedAt));
      assert.equal(results[0].closure.discardedBy, identities.sales);
      assert.deepEqual(await storage.getQuote(draft.id), before);
      assert.deepEqual(await storage.getInventoryByQuote(draft.id), inventory);
      assert.deepEqual((await db.execute(sql`SELECT * FROM quote_client_intakes WHERE quote_id=${draft.id}`)).rows, intakeBefore);
      assert.deepEqual((await db.execute(sql`SELECT * FROM quote_prospects WHERE quote_id=${draft.id}`)).rows, linksBefore);
      assert.equal((await db.execute(sql`SELECT count(*) n FROM admin_deletion_operations WHERE target_id=${draft.id}`)).rows[0].n, "0");
      const events = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, draft.id));
      assert.equal(events.filter(e => e.actionType === "assisted_draft_discarded").length, 1);
      assert.equal(events.filter(e => /submitted|cancelled|lost/.test(e.actionType)).length, 0);
      assert.deepEqual(await (await request("/api/admin/assisted-quotes/metrics")).json(), metricsBefore);
      assert.deepEqual((await db.execute(sql`SELECT
        (SELECT count(*) FROM pre_quote_notifications) AS notifications,
        (SELECT count(*) FROM toku_links) AS payments,
        (SELECT count(*) FROM operational_services) AS services`)).rows, outboundBefore.rows);
      for (const prefix of prefixes) {
        assert.ok(!(await (await request(prefix)).json()).drafts.some((q: any) => q.id === draft.id));
      }
      assert.ok(!(await storage.getAdminQuotesList()).some(q => q.id === draft.id));
      assert.ok(!(await storage.getQuotesByUser(customer.id)).some(q => q.id === draft.id));
      for (const prefix of prefixes) {
        assert.equal((await request(`${prefix}/${draft.id}/discard`, "POST", { confirm: true }, "other")).status, 403);
        assert.equal((await request(`${prefix}/${draft.id}/discard`, "POST", { confirm: true }, "root")).status, 200);
      }
      await assert.rejects(discardAssistedDraft(draft.id, identities.other), (e: any) => e.code === "ASSISTED_DISCARD_FORBIDDEN");
    });
    await t.test("stale aliases, generic writes, relinks and direct SQL cannot resume or change closed history", async () => {
      for (const prefix of prefixes) {
        for (const [suffix, method, body] of [
          ["", "GET", undefined], ["/resume", "POST", {}], ["", "PATCH", { contactName: "Stale tab" }], ["/finalize", "POST", {}],
        ] as const) {
          const response = await request(`${prefix}/${draft.id}${suffix}`, method, body);
          assert.equal(response.status, 410, await response.clone().text());
          assert.equal((await response.json()).code, "ASSISTED_DRAFT_DISCARDED");
        }
      }
      await assert.rejects(storage.updateQuote(draft.id, { isPartial: false }), errorMatches(/ASSISTED_DRAFT_DISCARDED/));
      await assert.rejects(storage.updateQuote(draft.id, { adminNotes: "Stale generic write" }), errorMatches(/ASSISTED_DRAFT_DISCARDED/));
      await assert.rejects(storage.deleteInventoryByQuote(draft.id), errorMatches(/ASSISTED_DRAFT_DISCARDED/));
      await assert.rejects(db.insert(operationalServices).values({ quoteId: draft.id, snapshot: {} }), errorMatches(/ASSISTED_DRAFT_DISCARDED/));
      await assert.rejects(db.update(assistedDraftClosures).set({ discardedAt: new Date() }).where(eq(assistedDraftClosures.quoteId, draft.id)), errorMatches(/immutable/));
      await assert.rejects(db.delete(quoteActivityLog).where(eq(quoteActivityLog.quoteId, draft.id)), errorMatches(/ASSISTED_DRAFT_DISCARDED/));
      const generic = await request(`/api/quotes/${draft.id}`, "PATCH", { contactName: "Generic stale mutation" });
      assert.ok(generic.status >= 400);
      assert.equal((await request(`/api/admin/quotes/${draft.id}`)).status, 410);
      assert.equal((await storage.getQuote(draft.id))?.contactName, "Synthetic customer");
      const other = await create();
      await assert.rejects(db.update(inventoryItems).set({ quoteId: draft.id }).where(eq(inventoryItems.quoteId, other.id)), errorMatches(/ASSISTED_DRAFT_DISCARDED/));
      await assert.rejects(db.update(inventoryItems).set({ quoteId: other.id }).where(eq(inventoryItems.quoteId, draft.id)), errorMatches(/ASSISTED_DRAFT_DISCARDED/));
    });
    await t.test("submitted, public, financial and operational records cannot be discarded", async () => {
      const blocked = [
        await create({ isPartial: false, commercialStage: "submitted_new" }),
        await create({ quoteOrigin: "public" }),
        await create({ finalPrice: "100" }),
        await create({ storageReservationStatus: "confirmed" }),
        await create({ workflowStatus: "cancelled" }),
      ];
      const operational = await create();
      await db.insert(operationalServices).values({ quoteId: operational.id, snapshot: {} });
      blocked.push(operational);
      const financial = await create();
      await db.insert(quotePaymentReceipts).values({
        quoteId: financial.id, offerRevisionId: "synthetic", key: "synthetic", fingerprint: "synthetic",
        amount: "100", currency: "MXN", status: "awaiting_validation", evidenceReference: "synthetic",
        actorId: identities.root, effectiveAt: new Date(), reference: "synthetic", transactionFee: "0", feeEvidence: "synthetic",
      });
      blocked.push(financial);
      for (const row of blocked) {
        const response = await request(`${prefixes[0]}/${row.id}/discard`, "POST", { confirm: true });
        assert.ok([404, 409].includes(response.status), await response.text());
        assert.equal((await db.select().from(assistedDraftClosures).where(eq(assistedDraftClosures.quoteId, row.id))).length, 0);
      }
    });
    await t.test("superadmin may discard customer drafts only after separately reviewed safeguards", async () => {
      const customerDraft = await create({
        quoteOrigin: "public", createdByAdminId: null, actingEmployeeId: null,
        userId: customer.id, leadCustomerId: customer.id, quoteSessionId: "synthetic-customer-draft-session-293",
      });
      const generic = `/api/admin/quotes/drafts/${customerDraft.id}/discard`;
      assert.equal((await request("/api/admin/quotes/drafts/discard-capability")).status, 200);
      assert.equal((await (await request("/api/admin/quotes/drafts/discard-capability")).json()).available, false);
      assert.equal((await request(generic, "POST", { confirm: true }, "sales")).status, 403);
      assert.equal((await request(generic, "POST", { confirm: true }, "client")).status, 403);
      assert.equal((await request(generic, "POST", {})).status, 400);
      assert.equal((await request(generic, "POST", { confirm: true })).status, 503);
      assert.ok((await storage.getAdminQuotesList()).some(q => q.id === customerDraft.id));
      await db.execute(sql.raw(await readFile("migrations/0067_all_user_draft_discard.sql", "utf8")));
      assert.equal(await assistedDiscardReady(true), true);
      const ready = await (await request("/api/admin/quotes/drafts/discard-capability")).json();
      assert.equal(ready.available, true, JSON.stringify(ready.diagnostics));
      assert.equal((await request("/api/admin/quotes/drafts/discard-capability", "GET", undefined, "sales")).status, 403);
      assert.equal((await request(`${prefixes[0]}/${customerDraft.id}/discard`, "POST", { confirm: true })).status, 404,
        "assisted alias does not acquire customer authority");
      const before = await storage.getQuote(customerDraft.id);
      const stock = await storage.getInventoryByQuote(customerDraft.id);
      for (let i = 0; i < 2; i++) assert.equal((await request(generic, "POST", { confirm: true })).status, 200);
      assert.deepEqual(await storage.getQuote(customerDraft.id), before);
      assert.deepEqual(await storage.getInventoryByQuote(customerDraft.id), stock);
      const events = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, customerDraft.id));
      assert.equal(events.filter(e => e.actionType === "assisted_draft_discarded" && e.actorId === identities.root).length, 1);
      assert.ok(!(await storage.getAdminQuotesList()).some(q => q.id === customerDraft.id));
      assert.ok(!(await storage.getQuotesByUser(customer.id)).some(q => q.id === customerDraft.id));
      const staleRead = await request(`/api/quotes/${customerDraft.id}`);
      assert.equal(staleRead.status, 410, await staleRead.clone().text());
      assert.equal((await staleRead.json()).code, "ASSISTED_DRAFT_DISCARDED");
      await assert.rejects(storage.updateQuote(customerDraft.id, { isPartial: false }), errorMatches(/ASSISTED_DRAFT_DISCARDED/));
      await assert.rejects(db.delete(inventoryItems).where(eq(inventoryItems.quoteId, customerDraft.id)), errorMatches(/ASSISTED_DRAFT_DISCARDED/));
      await db.execute(sql`INSERT INTO quote_client_intakes(quote_id) VALUES(${customerDraft.id}) ON CONFLICT DO NOTHING`).then(
        () => assert.fail("closed customer intake cannot be reopened"),
        error => assert.match(error.cause?.message || error.message, /ASSISTED_DRAFT_DISCARDED/),
      );
      await assert.rejects(db.delete(assistedDraftClosures).where(eq(assistedDraftClosures.quoteId, customerDraft.id)), errorMatches(/immutable/));
      const committed = await create({ quoteOrigin: "public", createdByAdminId: null, finalPrice: "100" });
      assert.equal((await request(`/api/admin/quotes/drafts/${committed.id}/discard`, "POST", { confirm: true })).status, 409);
      const submitted = await create({ quoteOrigin: "public", createdByAdminId: null, isPartial: false });
      assert.equal((await request(`/api/admin/quotes/drafts/${submitted.id}/discard`, "POST", { confirm: true })).status, 409);
      assert.equal((await db.select().from(assistedDraftClosures).where(eq(assistedDraftClosures.quoteId, committed.id))).length, 0);
    });
    await t.test("discard/finalize and commitment races serialize under the same parent lock", async () => {
      for (let i = 0; i < 5; i++) {
        const quote = await create();
        const results = await Promise.allSettled([
          discardAssistedDraft(quote.id, identities.root),
          withActiveAssistedDraft(quote.id, q => storage.updateQuote(q.id, { isPartial: false })),
        ]);
        assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
        const closed = await db.select().from(assistedDraftClosures).where(eq(assistedDraftClosures.quoteId, quote.id));
        assert.equal((await storage.getQuote(quote.id))?.isPartial, closed.length === 1);
        const commitment = await create();
        const race = await Promise.allSettled([
          discardAssistedDraft(commitment.id, identities.root),
          db.insert(operationalServices).values({ quoteId: commitment.id, snapshot: {} }),
        ]);
        assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
      }
    });
    await t.test("multi-write save rollback and discard wait for each other, including failed inventory saves", async () => {
      const quote = await create();
      let release!: () => void, locked!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const acquired = new Promise<void>(resolve => { locked = resolve; });
      const edit = withActiveAssistedDraft(quote.id, async q => {
        await storage.updateQuote(q.id, { contactName: "Must roll back" });
        await storage.deleteInventoryByQuote(q.id);
        locked(); await gate;
        throw new Error("Synthetic interrupted save");
      });
      await acquired;
      const discard = discardAssistedDraft(quote.id, identities.root);
      release();
      await assert.rejects(edit, /Synthetic interrupted/);
      await discard;
      assert.equal((await storage.getQuote(quote.id))?.contactName, "Synthetic customer");
      assert.equal((await storage.getInventoryByQuote(quote.id))[0].quantity, 3);
    });
    await t.test("closure guards coexist with the reviewed commercial foundation without reclassifying discard", async () => {
      await db.execute(sql.raw(await readFile("migrations/0017_quote_commercial_foundation.sql", "utf8")));
      const quote = await create();
      await discardAssistedDraft(quote.id, identities.root);
      assert.equal((await storage.getQuote(quote.id))?.commercialStage, "draft");
      await assert.rejects(storage.updateQuote(quote.id, { isPartial: false }), errorMatches(/ASSISTED_DRAFT_DISCARDED/));
    });
    await t.test("actual save/finalize routes preserve normal submission and idempotent metrics", async () => {
      const quote = await create();
      const response = await request(`${prefixes[1]}/${quote.id}`, "PATCH", {
        contactName: "Updated synthetic customer",
        inventoryItems: [{ name: "Updated chair", room: "living", quantity: 4 }],
      });
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal((await storage.getInventoryByQuote(quote.id))[0].quantity, 4);
      const resumed = await request(`${prefixes[0]}/${quote.id}/resume`, "POST", {});
      assert.equal(resumed.status, 200, await resumed.clone().text());
      assert.equal((await resumed.json()).quote.contactName, "Updated synthetic customer");
      for (const prefix of prefixes) {
        const finalized = await request(`${prefix}/${quote.id}/finalize`, "POST", {});
        assert.equal(finalized.status, 200, await finalized.clone().text());
        assert.equal((await finalized.json()).quote.isPartial, false);
      }
      const events = await storage.getQuoteActivityLog(quote.id);
      assert.equal(events.filter(e => e.actionType === "quote_submitted").length, 1);
      assert.equal((await request(`${prefixes[0]}/${quote.id}/discard`, "POST", { confirm: true })).status, 409);
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end(); mock.restoreAll();
  }
});
