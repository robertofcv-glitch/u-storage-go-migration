import test, { mock } from "node:test";
import { SALES_SECTIONS, SECTION_SPLITS } from "@shared/sectionPermissions";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { adminPermissions, freshLaunchState, platformRoles, platformRoleModules, quotes, users, userRoles, quoteOfferRevisions, quoteFinalOfferStates, quoteDocuments, quoteActivityLog, quotePriceAdjustments } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { storage } from "./storage";
import { generateQuotePdf } from "./pdfService";
import { PDFParse } from "pdf-parse";
import { quoteVehicleSelections } from "@shared/serviceAllocationSchema";

test("restricted custom Operaciones reads Sales without acquiring action or customer authority", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_viewing_test_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const emails: Record<string, string> = { root: INITIAL_ADMIN_EMAIL, viewer: "view-only@u-storagelogistics.com", client: "view-client@example.test" };
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: emails[subject], verification: { status: "verified" } }],
  }));
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app); await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const cookies: Record<string, string> = {};
  const request = async (path: string, actor = "viewer", method = "GET", body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method, headers: { "Content-Type": "application/json", Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  try {
    const identities: Record<string, string> = {};
    for (const actor of Object.keys(emails)) {
      const response = await request("/api/impersonate/current", actor);
      assert.equal(response.status, 200); identities[actor] = (await response.json()).user.id;
    }
    const [role, excluded] = await db.insert(platformRoles).values([
      { slug: "operaciones_view_fixture", name: "Operaciones" },
      { slug: "excluded_view_fixture", name: "Excluded" },
    ]).returning();
    await db.insert(platformRoleModules).values([
      { roleId: role.id, moduleKey: "module:quotes" },
      { roleId: excluded.id, moduleKey: "module:dashboard" },
    ]);
    await db.insert(userRoles).values(["admin", role.slug, excluded.slug].map(role => ({ userId: identities.viewer, role })));
    await db.insert(adminPermissions).values({ userId: identities.viewer, canManageUsers: false, canManageMovers: false,
      canManageQuotes: false, canManageSettings: false, canAccessDatabase: false, canManageAdmins: false, isSuperAdmin: false });
    const [submitted, draft] = await db.insert(quotes).values([
      { userId: identities.client, quoteOrigin: "public", isPartial: false, fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "general_point_to_point" },
      { userId: identities.client, quoteOrigin: "public", isPartial: true, fromAddress: "Private customer start", toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "general_point_to_point" },
    ]).returning();
    const activate = (role: string) => request("/api/admin/active-platform-role", "viewer", "POST", { role });
    assert.equal((await activate(role.slug)).status, 200);
    await db.update(quotes).set({ finalReview: {
      details: { originAccess: "Distinct saved pickup access", destinationAccess: "Distinct saved destination access", agreedHours: "4", specialRequirements: "Distinct saved access requirement" },
      calculation: { id: "distinct-saved-calculation", at: "2030-01-01T12:00:00Z", outcome: "distinct-calculation-outcome", summary: { truckCount: 2, loaders: 5, hours: 7 } },
      callSummary: { text: "Distinct saved call conversation", actorName: "Distinct saved actor", at: "2030-01-02T12:00:00Z" },
      preparationDraft: { serviceDisambiguation: "later" },
    } }).where(eq(quotes.id, submitted.id));
    await db.insert(quoteVehicleSelections).values({ quoteId: submitted.id, version: 3,
      selection: { vehicleIds: ["distinct-selected-unit"], moverProfileId: "distinct-selection-mover",
        startsAt: "2030-01-03T12:00:00Z", endsAt: "2030-01-03T16:00:00Z", reason: "Distinct saved selection reason",
        actorId: identities.root, at: "2030-01-02T12:00:00Z", jobKey: "PRIVATE_JOB_KEY", resourceKey: "PRIVATE_RESOURCE_KEY" } });
    const base = `/api/admin/quotes/${submitted.id}`;
    const reads = ["/api/admin/quotes", "/api/admin/quotes/viewing-access", base,
      `${base}/summary.pdf`, `${base}/record-evidence`,
      `${base}/history`, `${base}/activity-log`, `${base}/documents`, `${base}/attachments`, `${base}/timeline`, `${base}/commercial`,
      `/api/quotes/${submitted.id}`, `/api/quotes/${submitted.id}/pdf`];
    for (const path of reads) assert.equal((await request(path)).status, 200, path);
    const [overviewOnly] = await db.insert(platformRoles).values({ slug: "overview_only_fixture", name: "Overview only" }).returning();
    await db.insert(platformRoleModules).values(["module:quotes", SECTION_SPLITS[0].marker, SALES_SECTIONS.overview]
      .map(moduleKey => ({ roleId: overviewOnly.id, moduleKey })));
    await db.insert(userRoles).values({ userId: identities.viewer, role: overviewOnly.slug });
    assert.equal((await activate(overviewOnly.slug)).status, 200);
    for (const path of reads) assert.equal((await request(path)).status, 403, `revoked Quotes access: ${path}`);
    assert.equal((await request(`/api/quotes/${submitted.id}`, "client")).status, 200, "real customer ownership is independent");
    assert.equal((await activate(role.slug)).status, 200);
    const beforeSummary = await db.query.quotes.findFirst({ where: eq(quotes.id, submitted.id) });
    const readRecord = await request(`${base}/record-evidence?language=es`);
    assert.equal(readRecord.status, 200);
    assert.equal(readRecord.headers.get("cache-control"), "no-store");
    const record = await readRecord.json();
    assert.equal(record.review.state, "available");
    assert.equal(record.documents.state, "available");
    assert.equal(record.outcomes.state, "available");
    assert.equal(record.ledger.state, "available");
    assert.equal(record.review.data.details.originAccess, "Distinct saved pickup access");
    assert.equal(record.review.data.callSummary.text, "Distinct saved call conversation");
    assert.deepEqual(record.review.data.lastCalculation.summary, { truckCount: 2, loaders: 5, hours: 7 });
    assert.equal(record.review.data.preparationDraft.serviceDisambiguation, "later");
    assert.equal(record.vehicleSelection.data.reason, "Distinct saved selection reason");
    assert.deepEqual(record.vehicleSelection.data.vehicleIds, ["distinct-selected-unit"]);
    assert.equal(record.rosters.state, "restricted", "quote reading alone does not acquire service roster authority");
    assert.equal(record.rosters.data, null);
    assert.doesNotMatch(JSON.stringify(record), /PRIVATE_JOB_KEY|PRIVATE_RESOURCE_KEY/);
    const operatorRecord = await request(`${base}/record-evidence`, "root");
    assert.equal(operatorRecord.status, 200);
    assert.equal((await operatorRecord.json()).rosters.state, "available");
    assert.deepEqual(record.outcomes.data.services, []);
    assert.equal((await request(`${base}/record-evidence?language=fr`)).status, 400);
    assert.equal((await request(`/api/admin/quotes/${draft.id}/record-evidence`, "client")).status, 403);
    for (const language of ["es", "en"]) {
      const response = await request(`${base}/summary.pdf?language=${language}`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("Content-Type")!, /application\/pdf/);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      assert.match(response.headers.get("Content-Disposition")!, /^attachment; filename="(Resumen|Summary)_[a-zA-Z0-9_-]+\.pdf"$/);
      assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
    }
    assert.deepEqual(await db.query.quotes.findFirst({ where: eq(quotes.id, submitted.id) }), beforeSummary);
    assert.equal((await request(`${base}/summary.pdf?language=fr`)).status, 400);
    assert.equal((await request(`/api/admin/quotes/${draft.id}/summary.pdf`, "client")).status, 403);
    const [frozen] = await db.insert(quoteOfferRevisions).values({ quoteId: submitted.id, version: 1,
      amount: "4500", currency: "MXN", preparedAt: new Date(), deadline: new Date("2040-01-01T00:00:00Z"),
      snapshot: { quote: { ...submitted, fromAddress: "Frozen pickup" }, inventory: [], services: [], addOns: [],
        details: {}, terms: "Frozen terms unchanged", subtotal: "4000", taxes: "500", fees: "0" } }).returning();
    await db.insert(quoteFinalOfferStates).values({ quoteId: submitted.id, offerRevisionId: frozen.id,
      sendKey: "summary-frozen-fixture", pdfEs: "CONTRACT_ES_UNCHANGED", pdfEn: "CONTRACT_EN_UNCHANGED" });
    await db.update(quotes).set({ priceProposalVersion: 1, estimatedCost: "1800", estimatedCostHigh: "2200",
      finalReview: { estimateHistory: { original: { low: "1000", high: "1200", currency: "MXN" } } } }).where(eq(quotes.id, submitted.id));
    const documentsBefore = await db.select().from(quoteDocuments).where(eq(quoteDocuments.quoteId, submitted.id));
    const activityBefore = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, submitted.id));
    const frozenResponse = await request(`${base}/summary.pdf?language=en`);
    assert.equal(frozenResponse.status, 200);
    const parser = new PDFParse({ data: Buffer.from(await frozenResponse.arrayBuffer()) });
    try {
      const text = (await parser.getText()).text;
      assert.match(text, /Frozen pickup/); assert.match(text, /Synthetic origin/);
      assert.match(text, /4,500.00 MXN/); assert.match(text, /1,000.00 MXN/); assert.match(text, /1,800.00 MXN/);
    } finally { await parser.destroy(); }
    assert.deepEqual(await db.select().from(quoteDocuments).where(eq(quoteDocuments.quoteId, submitted.id)), documentsBefore);
    assert.deepEqual(await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, submitted.id)), activityBefore);
    const stored = await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, frozen.id) });
    assert.equal(stored?.pdfEs, "CONTRACT_ES_UNCHANGED"); assert.equal(stored?.pdfEn, "CONTRACT_EN_UNCHANGED");
    await assert.rejects(() => generateQuotePdf(submitted.id), (error: any) => error.status === 409);
    // A failed essential source is unavailable, not a summary falsely claiming no charges.
    await db.execute(sql`ALTER TABLE quote_additional_charges RENAME TO summary_unavailable_fixture`);
    try {
      assert.equal((await request(`${base}/summary.pdf`)).status, 503);
      const unavailableRecord = await request(`${base}/record-evidence`);
      assert.equal(unavailableRecord.status, 200);
      const body = await unavailableRecord.json();
      assert.equal(body.documents.state, "unavailable");
      assert.equal(body.documents.data, null, "missing financial evidence is not an empty or retained current ledger");
    }
    finally { await db.execute(sql`ALTER TABLE summary_unavailable_fixture RENAME TO quote_additional_charges`); }
    assert.equal((await request(`${base}/summary.pdf`)).status, 200, "retry recovers without mutation");
    const frozenRecordResponse = await request(`${base}/record-evidence?language=en`);
    assert.equal(frozenRecordResponse.status, 200);
    const frozenRecord = await frozenRecordResponse.json();
    assert.equal(frozenRecord.review.data.offers[0].snapshot.quote.fromAddress, "Frozen pickup");
    assert.equal(frozenRecord.review.data.offers[0].snapshot.terms, "Frozen terms unchanged");
    assert.ok(frozenRecord.documents.data.some((section: any) => section.lines.some((line: string) => line.includes("Frozen pickup"))));
    assert.doesNotMatch(JSON.stringify(frozenRecord), /CONTRACT_ES_UNCHANGED|CONTRACT_EN_UNCHANGED|summary-frozen-fixture/);
    // Amendment documents are exact, owned, and undisclosed until actually sent.
    const exactAmendmentPdf = Buffer.from("%PDF-1.4 synthetic frozen amendment");
    const [amendment] = await db.insert(quotePriceAdjustments).values({
      quoteId: submitted.id, baseOfferRevisionId: frozen.id, key: "owned-amendment-fixture", fingerprint: "synthetic",
      status: "proposed", reviewVersion: 1, reason: "Synthetic customer change", changes: "Packing changed",
      currency: "MXN", originalTotal: "4500", agreedTotal: "4500", revisedTotal: "5000", difference: "500",
      kind: "increase", amountDue: "500", actorId: identities.root,
      preparedDocument: { pdf: exactAmendmentPdf.toString("base64"), html: "Exact proposed terms", reference: "Synthetic v2" },
    }).returning();
    const amendmentPath = `/api/client/quotes/${submitted.id}/price-adjustments/${amendment.id}/pdf`;
    assert.equal((await request(amendmentPath, "client")).status, 404);
    assert.equal((await request(`${base}/price-adjustments/${amendment.id}/pdf`, "viewer")).status, 403);
    await db.update(quotePriceAdjustments).set({ sentAt: new Date(), sentBy: identities.root, status: "awaiting_settlement" })
      .where(eq(quotePriceAdjustments.id, amendment.id));
    const amendmentPdf = await request(amendmentPath, "client");
    assert.equal(amendmentPdf.status, 200); assert.equal(amendmentPdf.headers.get("cache-control"), "no-store");
    assert.deepEqual(Buffer.from(await amendmentPdf.arrayBuffer()), exactAmendmentPdf);
    assert.equal((await request(amendmentPath, "root")).status, 403, "admin workspace access does not grant the customer document role");
    assert.equal((await request(`/api/client/quotes/${draft.id}/price-adjustments/${amendment.id}/pdf`, "client")).status, 404,
      "an amendment cannot be read under a different quote, even when the same customer owns both");
    await db.update(quoteFinalOfferStates).set({ acceptedAt: new Date(), supersededAt: new Date() })
      .where(eq(quoteFinalOfferStates.offerRevisionId, frozen.id));
    const retainedPdf = await request(`/api/client/quotes/${submitted.id}/final-offers/${frozen.id}/pdf`, "client");
    assert.equal(retainedPdf.status, 200);
    assert.deepEqual(Buffer.from(await retainedPdf.arrayBuffer()), Buffer.from("CONTRACT_ES_UNCHANGED", "base64"));
    assert.equal((await request(`/api/client/quotes/${submitted.id}/final-offers/${frozen.id}/checkout`, "client")).status, 409);
    assert.deepEqual(await (await request("/api/admin/quotes/viewing-access")).json(), { canManage: false });
    const list = await (await request("/api/admin/quotes")).json();
    assert.ok(list.quotes.some((q: any) => q.id === submitted.id));
    // Public/assisted starts retain the separately reviewed team collaboration
    // policy. An account outside Sales cannot use a direct URL to a private start.
    assert.equal((await request(`/api/admin/quotes/${draft.id}`, "client")).status, 403);
    assert.equal((await request(`/api/quotes/${draft.id}`, "root")).status, 200, "superadmin wildcard");
    for (const [path, method] of [
      [base + "/workflow", "PATCH"], [base + "/reassign", "PATCH"], [base + "/review-workspace", "PATCH"],
      [base + "/commercial", "POST"], [base + "/finance", "POST"], [base + "/price-adjustments", "POST"], [base + "/final-review", "PATCH"],
      [base + "/attachments", "POST"], ["/api/admin/quotes/eligible-owners", "GET"],
      [`/api/admin/dispatch/quotes/${submitted.id}/assignments`, "POST"],
      [base + "/sourcing/select", "POST"], ["/api/admin/services/nonexistent/transition", "POST"],
    ]) assert.equal((await request(path, "viewer", method, method === "GET" ? undefined : {})).status, 403, `${method} ${path}`);
    assert.equal((await request(`/api/quotes/${submitted.id}`, "viewer", "PATCH", { notes: "must not edit" })).status, 403);
    for (const path of [`/api/quotes/${submitted.id}/pdf`, `/api/quotes/${submitted.id}/pdf/send`,
      `/api/quotes/${submitted.id}/recalculate`])
      assert.equal((await request(path, "viewer", "POST", {})).status, 403, path);
    assert.equal((await activate(excluded.slug)).status, 200);
    for (const path of reads) assert.equal((await request(path)).status, 403, `excluded ${path}`);
    for (const suffix of ["history", "documents", "timeline", "attachments"]) {
      assert.equal((await request(`/api/admin/quotes/${draft.id}/${suffix}`)).status, 403);
    }
    assert.equal((await activate(role.slug)).status, 200);
    await db.update(platformRoles).set({ isActive: false }).where(eq(platformRoles.id, role.id));
    for (const path of reads) assert.equal((await request(path)).status, 403, `stale selected role ${path}`);
    await db.update(platformRoles).set({ isActive: true }).where(eq(platformRoles.id, role.id));
    assert.equal((await activate(role.slug)).status, 200);
    await db.update(users).set({ isActive: false }).where(eq(users.id, identities.viewer));
    for (const path of reads) assert.ok([401, 403].includes((await request(path)).status), `inactive ${path}`);
    await db.update(users).set({ isActive: true }).where(eq(users.id, identities.viewer));
    // Storage outages must not become fabricated permission denials or empty data.
    const original = storage.getQuoteWithDetails;
    mock.method(storage, "getQuoteWithDetails", async () => { throw new Error("synthetic unavailable schema"); });
    assert.equal((await request(base)).status, 503);
    mock.method(storage, "getQuoteWithDetails", original);
    assert.equal((await request("/api/admin/quotes/nonexistent")).status, 404);
    assert.equal((await request(base, "root")).status, 200);
    assert.deepEqual(await (await request("/api/admin/quotes/viewing-access", "root")).json(), { canManage: true });
    const [unchanged] = await db.select().from(adminPermissions).where(eq(adminPermissions.userId, identities.viewer));
    assert.equal(unchanged.canManageQuotes, false); assert.equal(unchanged.isSuperAdmin, false);
  } catch (error) {
    console.error("Fixture failure cause:", (error as any)?.cause?.message);
    throw error;
  } finally {
    mock.restoreAll(); await new Promise<void>(resolve => server.close(() => resolve())); await pool.end();
  }
});
