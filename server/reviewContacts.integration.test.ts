import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, pool, closeQuoteDatabase } from "./db";
import { users, freshLaunchState, quotes, quoteProspects, clientProspects, authIdentities,
  customerCommercialContacts, quoteActivityLog, quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions } from "@shared/schema";
import { registerRoutes } from "./routes";
import { financeCommand } from "./services/quoteFinance";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";

test("guided review contact preview propagates by durable identity only and protects auth and frozen records", { timeout: 120000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_review_contacts";
  process.env.SESSION_SECRET = "synthetic-review-contact-signing";
  for (const f of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql", "0072_review_entry_ownership.sql",
    "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql"])
    await pool.query(await readFile(`migrations/${f}`, "utf8"));
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: id === "root" ? INITIAL_ADMIN_EMAIL : "contact-customer@example.test", verification: { status: "verified" } }],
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
    const request = (path: string, body?: unknown, actor = "root", method = body ? "POST" : "GET") => fetch(`http://127.0.0.1:${address.port}${path}`, {
    method, headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${address.port}`,
      ...(actor ? { "x-fixture-actor": actor } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const ok = async (r: Response) => { assert.ok(r.ok, await r.clone().text()); return r.json(); };
  try {
    const root = (await ok(await request("/api/impersonate/current"))).user;
    const customer = (await ok(await request("/api/impersonate/current", undefined, "customer"))).user;
    const authBefore = await db.select().from(authIdentities).where(eq(authIdentities.userId, customer.id));
    const make = async (stage: string, data: Record<string, any> = {}) => {
      const [q] = await db.insert(quotes).values({ userId: customer.id, fromAddress: "Origen", toAddress: "Destino",
        homeSize: "studio", isPartial: false, workflowMode: "dispatch", serviceMode: "general_point_to_point", contactName: "Original",
        commercialStage: stage as any, workflowStatus: stage,
        contactEmail: customer.email, contactPhone: "5551112233", createdByAdminId: root.id,
        finalReview: { contactOutcome: "Reviewed", checks: { contact: { fingerprint: "old", actorId: root.id } } }, ...data,
      }).returning().catch((e: any) => { throw e.cause || e; });
      // Intake guards deliberately normalize inserts; exercise the real guarded
      // review/loss transitions after creation. Sent is established below only
      // after its immutable revision and accepted delivery evidence exist.
      if (stage !== "sent") await db.update(quotes).set({ commercialStage: (stage === "lost" ? "under_review" : stage) as any,
        workflowStatus: stage === "lost" ? "under_review" : stage })
        .where(eq(quotes.id, q.id)).catch((e: any) => { throw e.cause || e; });
      if (stage === "lost") await financeCommand(q.id, { action: "lost", reasonCode: "other",
        notes: "Synthetic closed record", evidenceReference: "Synthetic customer no longer needs service" }, root.id);
      return q;
    };
    const source = await make("under_review"), sibling = await make("submitted_new"), sent = await make("sent"),
      closed = await make("lost"), unrelated = await make("under_review", { userId: null, leadCustomerId: null });
    const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: sent.id, version: 1, amount: "1000", currency: "MXN",
      terms: "Frozen terms", deadline: new Date(Date.now() + 86400000), sentBy: root.id,
      snapshot: { quote: { contactEmail: customer.email }, immutable: true }, paymentRequest: { immutable: true },
    }).returning();
    await db.insert(quoteFinalOfferStates).values({ quoteId: sent.id, offerRevisionId: offer.id, sendKey: `synthetic:${offer.id}`,
      acceptedAt: new Date(), deliveryState: "accepted", pdfEs: "frozen-pdf-bytes", pdfEn: "frozen-english-pdf",
      providerEvidence: { recipient: customer.email, offerRevisionId: offer.id } }).catch((e: any) => { throw e.cause || e; });
    await db.insert(quoteCustomerDecisions).values({ quoteId: sent.id, offerRevisionId: offer.id, decision: "offer_sent", actorId: root.id });
    await db.update(quotes).set({ priceProposalVersion: 1, priceProposalAmount: "1000", priceProposalCurrency: "MXN",
      commercialStage: "sent", workflowStatus: "sent" }).where(eq(quotes.id, sent.id)).catch((e: any) => { throw e.cause || e; });
    const offerBefore = await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, offer.id) });
    const stateBefore = await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, offer.id) });
    const base = `/api/admin/quotes/${source.id}/review-contact`;
    const after = { contactName: "Corrected commercial name", contactEmail: "commercial-only@example.test", contactPhone: "5552223344" };
    assert.equal((await request(`${base}/preview`, after, "")).status, 401);
    assert.equal((await request(`${base}/preview`, after, "customer")).status, 403);
    // Schema export masks omissions from a previously prepared preview.
    await pool.query("ALTER TABLE customer_commercial_contacts RENAME TO fixture_contacts_before_rollout");
    const unavailable = await request(`${base}/preview`, after);
    assert.equal(unavailable.status, 503);
    const setupFailure = await unavailable.json();
    assert.equal(setupFailure.code, "CONTACT_SETUP_REQUIRED");
    assert.match(setupFailure.message, /technical setup/);
    assert.equal(setupFailure.fields, undefined);
    assert.ok(setupFailure.supportReference);
    assert.equal((await request(`${base}/save`, { ...after, token: "a".repeat(64), expiresAt: Date.now() + 60000 })).status, 503);
    await pool.query(await readFile("migrations/0078_customer_commercial_contacts.sql", "utf8"));
    await pool.query("ALTER TABLE customer_commercial_contacts RENAME COLUMN updated_by TO fixture_updated_by");
    assert.equal((await (await request(`${base}/preview`, after)).json()).code, "CONTACT_SETUP_REQUIRED");
    await pool.query("ALTER TABLE customer_commercial_contacts RENAME COLUMN fixture_updated_by TO updated_by");
    const badInput = await request(`${base}/preview`, { ...after, contactPhone: "bad" });
    assert.equal(badInput.status, 400);
    assert.deepEqual((await badInput.json()).fields, ["contactPhone"]);
    const preview = await ok(await request(`${base}/preview`, after));
    assert.deepEqual(new Set(preview.affected.map((q: any) => q.id)), new Set([source.id, sibling.id, sent.id]));
    assert.ok(preview.protected.some((q: any) => q.id === closed.id));
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, source.id) }))!.contactName, "Original");
    assert.equal((await request(`${base}/save`, { ...after, contactPhone: "5552223355", token: preview.token, expiresAt: preview.expiresAt })).status, 409);
    await db.update(quotes).set({ quoteReviewVersion: 1 }).where(eq(quotes.id, sibling.id));
    assert.equal((await request(`${base}/save`, { ...after, token: preview.token, expiresAt: preview.expiresAt })).status, 409);
    const fresh = await ok(await request(`${base}/preview`, after));
    assert.equal((await request(`${base}/save`, { ...after, token: fresh.token, expiresAt: Date.now() - 1 })).status, 409);
    // A late write failure rolls back the profile, customer and every quote.
    await pool.query(`CREATE FUNCTION fixture_reject_contact_save() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.contact_name='Corrected commercial name' THEN RAISE EXCEPTION 'synthetic failure' USING ERRCODE='P0001'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fixture_reject_contact_save BEFORE UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION fixture_reject_contact_save()`);
    assert.equal((await request(`${base}/save`, { ...after, token: fresh.token, expiresAt: fresh.expiresAt })).status, 503);
    assert.equal((await db.query.users.findFirst({ where: eq(users.id, customer.id) }))!.fullName, customer.fullName);
    assert.equal(await db.query.customerCommercialContacts.findFirst({ where: eq(customerCommercialContacts.userId, customer.id) }), undefined);
    for (const q of [source, sibling, sent])
      assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!.contactName, "Original");
    await pool.query("DROP TRIGGER fixture_reject_contact_save ON quotes; DROP FUNCTION fixture_reject_contact_save()");
    await ok(await request(`${base}/save`, { ...after, token: fresh.token, expiresAt: fresh.expiresAt }));
    assert.equal((await request(`${base}/save`, { ...after, token: fresh.token, expiresAt: fresh.expiresAt })).status, 409, "replayed preview cannot rewrite newer records");
    for (const q of [source, sibling, sent]) {
      const current = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
      assert.equal(current.contactEmail, after.contactEmail);
      assert.equal(current.finalReview!.checks.contact, undefined);
      assert.equal(current.userId, customer.id);
      assert.equal(current.createdByAdminId, root.id);
    }
    assert.equal((await db.query.customerCommercialContacts.findFirst({ where: eq(customerCommercialContacts.userId, customer.id) }))!.contactEmail, after.contactEmail);
    assert.equal((await db.query.users.findFirst({ where: eq(users.id, customer.id) }))!.email, customer.email);
    assert.deepEqual(await db.select().from(authIdentities).where(eq(authIdentities.userId, customer.id)), authBefore);
    assert.deepEqual(await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, offer.id) }), offerBefore);
    assert.deepEqual(await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, offer.id) }), stateBefore);
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, unrelated.id) }))!.contactName, "Original");
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, closed.id) }))!.contactName, "Original");
    const audits = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.actionType, "quote.customer_contact_propagated"));
    assert.equal(audits.length, 3); assert.ok(audits.every(a => a.actorId === root.id && a.metadata?.before));
    const concurrentChange = { ...after, contactName: "Concurrent approved correction" };
    const concurrentPreview = await ok(await request(`${base}/preview`, concurrentChange));
    const concurrentSaves = await Promise.all([1, 2].map(() => request(`${base}/save`,
      { ...concurrentChange, token: concurrentPreview.token, expiresAt: concurrentPreview.expiresAt })));
    assert.deepEqual(concurrentSaves.map(response => response.status).sort(), [200, 409],
      "only one save of the same approved preview may commit");
    const { quote: reloaded } = await ok(await request(`/api/admin/quotes/${source.id}`));
    assert.equal(reloaded.contactName, concurrentChange.contactName, "HTTP reload reads the persisted correction");
    assert.equal(reloaded.finalReview.checks.contact, undefined, "saving does not approve Cliente");
    const approval = await request(`/api/admin/quotes/${source.id}/final-review`, {
      expectedReviewVersion: reloaded.quoteReviewVersion,
      details: { originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "" },
      validate: ["contact"], guidedStep: "contact",
    }, "root", "PATCH");
    await ok(approval);
    const { quote: approved } = await ok(await request(`/api/admin/quotes/${source.id}`));
    assert.equal(approved.finalReview.checks.contact.actorId, root.id, "Cliente is approved independently");
    assert.equal(approved.contactEmail, after.contactEmail);
    const [other] = await db.insert(users).values({ fullName: "Other identity", email: "collision@example.test", phone: "5553334455" }).returning();
    assert.equal((await request(`${base}/preview`, { ...after, contactEmail: other.email })).status, 409);
    assert.equal((await request(`${base}/preview`, { ...after, contactPhone: other.phone })).status, 409);
    const [formatted] = await db.insert(users).values({ fullName: "Formatted prospect", email: "formatted@example.test" }).returning();
    await db.insert(clientProspects).values({ userId: formatted.id, state: "unclaimed", source: "quote_intake_v1",
      email: formatted.email, phone: "(55) 7777-8888" });
    assert.equal((await request(`${base}/preview`, { ...after, contactPhone: "5577778888" })).status, 409,
      "prospect phone formatting must not hide an identity collision");
    const [prospect] = await db.insert(users).values({ fullName: "Unclaimed", email: "unclaimed@example.test", phone: "5554445566" }).returning();
    await db.insert(clientProspects).values({ userId: prospect.id, state: "unclaimed", source: "quote_intake_v1", email: prospect.email, phone: prospect.phone });
    const pq = await make("under_review", { userId: null, leadCustomerId: prospect.id, contactEmail: prospect.email, contactPhone: prospect.phone });
    await db.insert(quoteProspects).values({ quoteId: pq.id, userId: prospect.id, state: "associated", email: prospect.email });
    const pbase = `/api/admin/quotes/${pq.id}/review-contact`;
    const pafter = { contactName: "Corrected lead", contactEmail: "corrected-lead@example.test", contactPhone: "5556667788" };
    const pp = await ok(await request(`${pbase}/preview`, pafter));
    await ok(await request(`${pbase}/save`, { ...pafter, token: pp.token, expiresAt: pp.expiresAt }));
    assert.equal((await db.query.clientProspects.findFirst({ where: eq(clientProspects.userId, prospect.id) }))!.state, "unclaimed");
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, pq.id) }))!.userId, null);
    await db.update(quotes).set({ leadCustomerId: other.id }).where(eq(quotes.id, pq.id));
    assert.equal((await request(`${pbase}/preview`, pafter)).status, 409, "conflicting identity links never merge");
  } finally {
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeQuoteDatabase();
    await pool.end();
  }
});
