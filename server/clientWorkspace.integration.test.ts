import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { companies, companyMemberships, freshLaunchState, moverProfiles, partnerCompanyMemberships, quotes, userRoles, users } from "@shared/schema";
import { storage } from "./storage";
import { registerRoutes } from "./routes";
import { applyRelationship, previewRelationship } from "./services/organizationRelationships";
import { buildOrganizationReconciliationReport } from "./services/organizationReconciliation";

test("optional companies, verified workspace isolation and reviewed relationship maintenance", { timeout: 120_000 }, async t => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.MIGRATION_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_workspace_session_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  // Only install compatibility function/trigger definitions, never historical backfill.
  const migration = await readFile("migrations/0003_generalized_companies.sql", "utf8");
  const guards = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION sync_legacy_partner_membership_to_generalized"));
  await db.execute(sql.raw(guards));
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary", emailAddresses: [{ id: "primary", emailAddress: `${subject}@example.test`, verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const request = (path: string, method = "GET", body?: unknown, workspace = "personal", subject = "owner") =>
    fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json",
      Cookie: `fixture_provider=${subject}`, "X-Client-Workspace": workspace },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const json = async (response: Response, expected = 200) => {
    assert.equal(response.status, expected, await response.clone().text());
    return response.json();
  };
  try {
    const owner = await json(await request("/api/auth/user"));
    const other = await json(await request("/api/auth/user", "GET", undefined, "personal", "other"));
    const viewer = await json(await request("/api/auth/user", "GET", undefined, "personal", "viewer"));
    assert.ok(owner.id && other.id && viewer.id);
    await t.test("sign-in, reads, placeholders and personal addresses create zero companies", async () => {
      await json(await request("/api/client/dashboard"));
      await json(await request("/api/client/quotes"));
      await json(await request("/api/client/companies"));
      const address = await json(await request("/api/addresses", "POST", { label: "Personal home", fullAddress: "Synthetic private home" }));
      assert.equal(address.address.companyId, null);
      await storage.findOrCreatePlaceholderUser("intake@example.test", "5550000000", "Intake");
      assert.equal((await db.select().from(companies)).length, 0);
      assert.equal((await db.select().from(companyMemberships)).length, 0);
    });
    const personalQuote = await storage.createQuote({ userId: owner.id, fromAddress: "Private origin", toAddress: "Private destination", homeSize: "medium", isPartial: true });
    assert.equal(personalQuote.companyId, null);
    let companyId = "", secondId = "";
    await t.test("explicit creation is confirmed, atomic, idempotent and never moves personal records", async () => {
      assert.equal((await request("/api/client/companies", "POST", { name: "x", requestId: randomUUID(), confirmed: true })).status, 400);
      assert.equal((await request("/api/client/companies", "POST", { name: "Unconfirmed company", requestId: randomUUID(), confirmed: false })).status, 400);
      assert.equal((await db.select().from(companies)).length, 0, "A valid name without confirmation must not provision a company");
      const body = { name: "First company", requestId: randomUUID(), confirmed: true };
      const results = await Promise.all(Array.from({ length: 6 }, async () => json(await request("/api/client/companies", "POST", body), 201)));
      companyId = results[0].company.id;
      assert.ok(results.every(result => result.company.id === companyId));
      secondId = (await json(await request("/api/client/companies", "POST", { ...body, name: "Second company", requestId: randomUUID() }), 201)).company.id;
      assert.equal((await db.select().from(companies)).length, 2);
      assert.equal((await storage.getQuote(personalQuote.id))?.companyId, null);
      const groups = await json(await request("/api/client/companies"));
      assert.equal(groups.activeCompanyId, null, "Personal remains default even with existing memberships");
      assert.equal(groups.companies.length, 2);
    });
    const companyQuote = await storage.createQuote({ userId: owner.id, companyId, fromAddress: "Company origin", toAddress: "Company destination", homeSize: "medium", isPartial: true });
    const secondQuote = await storage.createQuote({ userId: owner.id, companyId: secondId, fromAddress: "Second origin", toAddress: "Second destination", homeSize: "medium", isPartial: true });
    await t.test("lists, totals, details and addresses obey the same explicit context", async () => {
      for (const [workspace, expectedId] of [["personal", personalQuote.id], [companyId, companyQuote.id], [secondId, secondQuote.id]]) {
        const list = await json(await request("/api/client/quotes", "GET", undefined, workspace));
        assert.deepEqual(list.quotes.map((q: any) => q.id), [expectedId]);
        const overview = await json(await request("/api/client/dashboard", "GET", undefined, workspace));
        assert.equal(overview.stats.totalQuotes, 1);
        await json(await request(`/api/client/quotes/${expectedId}`, "GET", undefined, workspace));
      }
      assert.equal((await request(`/api/client/quotes/${companyQuote.id}`)).status, 403);
      assert.equal((await request(`/api/client/quotes/${personalQuote.id}`, "GET", undefined, companyId)).status, 403);
      const address = (await json(await request("/api/addresses", "POST", { label: "Company office", fullAddress: "Synthetic office" }, companyId))).address;
      assert.equal(address.companyId, companyId);
      assert.equal((await json(await request("/api/addresses", "GET", undefined, secondId))).addresses.length, 0);
      assert.equal((await request("/api/addresses", "POST", { label: "Bad", fullAddress: "Bad", companyId: secondId }, companyId)).status, 403);
      assert.equal((await request("/api/client/quotes", "GET", undefined, companyId, "other")).status, 403);
      const navigation = await fetch(`${base}/api/client/quotes/${companyQuote.id}?workspace=${companyId}`, { headers: { Cookie: "fixture_provider=owner" } });
      assert.equal(navigation.status, 200, "document navigations validate explicit query scope");
      const deniedNavigation = await fetch(`${base}/api/client/quotes/${companyQuote.id}?workspace=${companyId}`, { headers: { Cookie: "fixture_provider=other" } });
      assert.equal(deniedNavigation.status, 403);
      assert.equal((await request("/api/admin/organization/relationships/preview", "POST", { change: { operation: "remove", companyId } })).status, 403);
    });
    await db.insert(companyMemberships).values({ companyId, userId: viewer.id, role: "viewer", status: "active" });
    await db.insert(companyMemberships).values({ companyId, userId: other.id, role: "member", status: "active" });
    await t.test("viewer cannot mutate and membership alone grants no commercial authority", async () => {
      const detail = await json(await request(`/api/client/quotes/${companyQuote.id}`, "GET", undefined, companyId, "viewer"));
      assert.equal(detail.quote.canAct, false);
      assert.equal((await request("/api/addresses", "POST", { label: "Denied", fullAddress: "Denied" }, companyId, "viewer")).status, 403);
      assert.equal((await request(`/api/client/quotes/${companyQuote.id}/preferences`, "PUT", { bidRankings: [] }, companyId, "other")).status, 403);
      assert.equal((await request(`/api/client/dispatch/quotes/${companyQuote.id}/price-response`, "POST", { response: "accepted" }, companyId, "other")).status, 403);
      await db.update(companyMemberships).set({ status: "suspended" }).where(eq(companyMemberships.userId, viewer.id));
      assert.equal((await request("/api/client/quotes", "GET", undefined, companyId, "viewer")).status, 403);
      await db.update(companies).set({ isActive: false }).where(eq(companies.id, companyId));
      assert.equal((await request("/api/client/quotes", "GET", undefined, companyId)).status, 403);
      await json(await request("/api/client/quotes"));
      await db.update(companies).set({ isActive: true }).where(eq(companies.id, companyId));
    });
    await t.test("joining uses an invitation without creating another group", async () => {
      const invite = await json(await request("/api/client/companies/memberships", "POST", { email: "invitee@example.test", role: "member" }, companyId), 201);
      const accepted = await json(await request(`/api/companies/invitations/${invite.inviteToken}/accept`, "POST", {}, "personal", "invitee"));
      assert.equal(accepted.company.id, companyId);
      assert.equal((await db.select().from(companies)).length, 2);
      assert.equal((await request(`/api/companies/invitations/${invite.inviteToken}/accept`, "POST", {}, "personal", "invitee")).status, 403);
    });
    await t.test("preview/apply changes are atomic, concurrent-safe and preserve historical organization identity", async () => {
      const [otherMembership] = await db.select().from(companyMemberships).where(eq(companyMemberships.userId, other.id));
      const move = { operation: "move" as const, companyId, membershipId: otherMembership.id, targetCompanyId: secondId, role: "member" };
      const preview = await previewRelationship(move);
      await db.update(companyMemberships).set({ role: "admin" }).where(eq(companyMemberships.id, otherMembership.id));
      await assert.rejects(applyRelationship(move, preview.fingerprint, owner.id), /changed after preview/);
      const refreshed = await previewRelationship(move);
      const simultaneous = await Promise.allSettled([
        applyRelationship(move, refreshed.fingerprint, owner.id), applyRelationship(move, refreshed.fingerprint, owner.id),
      ]);
      assert.equal(simultaneous.filter(result => result.status === "fulfilled").length, 1);
      const [moved] = await db.select().from(companyMemberships).where(eq(companyMemberships.id, otherMembership.id));
      assert.equal(moved.companyId, secondId);
      assert.equal((await storage.getQuote(companyQuote.id))?.companyId, companyId);
      const [currentOwner] = await db.select().from(companyMemberships).where(eq(companyMemberships.companyId, secondId));
      const transfer = { operation: "transfer" as const, companyId: secondId, membershipId: currentOwner.id, userId: other.id };
      const impact = await previewRelationship(transfer);
      await applyRelationship(transfer, impact.fingerprint, owner.id);
      const [company] = await db.select().from(companies).where(eq(companies.id, secondId));
      assert.equal(company.ownerUserId, other.id);
      await assert.rejects(previewRelationship({ operation: "remove", companyId: secondId, membershipId: moved.id }), /Transfer ownership/);
    });
    await t.test("existing mover membership and ownership transfer create no new businesses", async () => {
      const [profile] = await db.insert(moverProfiles).values({ userId: owner.id, companyName: "Existing mover", partnerStatus: "active" }).returning();
      await db.insert(companies).values({ id: profile.id, name: profile.companyName, classification: "partner", moverProfileId: profile.id, ownerUserId: owner.id });
      const [ownerMembership] = await db.insert(partnerCompanyMemberships).values({ companyId: profile.id, userId: owner.id, role: "owner", status: "active" }).returning();
      const addition = { operation: "add" as const, companyId: profile.id, userId: other.id, role: "admin" };
      const preview = await previewRelationship(addition);
      await applyRelationship(addition, preview.fingerprint, owner.id);
      const transfer = { operation: "transfer" as const, companyId: profile.id, membershipId: ownerMembership.id, userId: other.id };
      await applyRelationship(transfer, (await previewRelationship(transfer)).fingerprint, owner.id);
      const [saved] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, profile.id));
      assert.equal(saved.userId, other.id);
      assert.equal((await db.select().from(moverProfiles)).length, 1);
      const report = await buildOrganizationReconciliationReport();
      assert.equal(report.readOnly, true);
      assert.equal(report.missingGeneralizedMemberships.length, 0);
      assert.equal(report.missingLegacyMemberships.length, 0, "Client-only memberships are not missing operational records");
    });
    await t.test("one account keeps two client contexts and two Mover contexts with live profile eligibility", async () => {
      const [first] = await db.select().from(moverProfiles);
      await db.update(moverProfiles).set({ partnerStatus: "active", onboardingComplete: true }).where(eq(moverProfiles.id, first.id));
      const [second] = await db.insert(moverProfiles).values({ userId: other.id, companyName: "Both capabilities",
        partnerStatus: "active", onboardingComplete: true }).returning();
      await db.insert(companies).values({ id: second.id, moverProfileId: second.id, name: second.companyName,
        classification: "both", ownerUserId: other.id });
      // Explicit operational membership: no conversion or new global profile.
      const [member] = await db.insert(partnerCompanyMemberships).values({ companyId: second.id,
        userId: owner.id, role: "viewer", status: "active" }).returning();
      await db.insert(partnerCompanyMemberships).values({ companyId: second.id, userId: other.id, role: "owner", status: "active" });
      const mover = (path: string, companyId: string, method = "GET", body?: object, subject = "owner") =>
        fetch(`${base}${path}`, { method, headers: { Cookie: `fixture_provider=${subject}`,
          "Content-Type": "application/json", "X-Partner-Company": companyId },
          body: body ? JSON.stringify(body) : undefined });
      const identity = async () => json(await requestIdentity());
      const requestIdentity = () => request("/api/impersonate/current");
      const effective = await identity();
      assert.ok(effective.user.roles.some((r: any) => r.role === "mover" && r.source === "membership"));
      assert.equal((await storage.getUserRoles(owner.id)).some(r => r.role === "mover"), false, "No durable mover grant is manufactured");
      const listing = await json(await mover("/api/partner/companies", second.id));
      assert.equal(listing.companies.length, 2);
      assert.equal(listing.activeCompanyId, second.id);
      assert.equal(listing.companies.find((x: any) => x.company.id === first.id).membership.role, "admin");
      assert.equal(listing.companies.find((x: any) => x.company.id === second.id).membership.role, "viewer");
      const clients = await json(await request("/api/client/companies"));
      assert.ok(clients.companies.some((x: any) => x.company.id === second.id), "Both company retains its existing identity on the client side");
      assert.equal((await mover("/api/partner/company", second.id, "PATCH", { description: "Denied" })).status, 403);
      assert.equal((await mover("/api/partner/company", first.id, "PATCH", { description: "Company A only" })).status, 200);
      assert.equal((await mover("/api/partner/company", companyId)).status, 403, "Client-only membership grants no Mover access");
      assert.equal((await mover("/api/partner/company", second.id, "PATCH", { expectedCompanyId: first.id, description: "Mismatch" })).status, 409);
      // A shared session's selection cannot retarget overlapping request scopes.
      const results = await Promise.all([
        mover("/api/partner/company", first.id, "PATCH", { description: "First scoped write" }, "other"),
        mover("/api/partner/company", second.id, "PATCH", { description: "Second scoped write" }, "other"),
      ]);
      assert.deepEqual(results.map(r => r.status), [200, 200]);
      assert.equal((await storage.getMoverProfileById(first.id))?.description, "First scoped write");
      assert.equal((await storage.getMoverProfileById(second.id))?.description, "Second scoped write");
      await db.update(partnerCompanyMemberships).set({ status: "invited" }).where(eq(partnerCompanyMemberships.id, member.id));
      assert.equal((await json(await mover("/api/partner/companies", second.id))).activeCompanyId, null);
      assert.equal((await mover("/api/partner/company", second.id)).status, 403);
      await db.update(partnerCompanyMemberships).set({ status: "active" }).where(eq(partnerCompanyMemberships.id, member.id));
      await db.update(moverProfiles).set({ partnerStatus: "suspended" }).where(eq(moverProfiles.id, first.id));
      assert.equal((await json(await mover("/api/partner/companies", second.id))).companies.length, 1);
      await db.update(partnerCompanyMemberships).set({ status: "suspended" }).where(eq(partnerCompanyMemberships.id, member.id));
      assert.equal((await identity()).user.roles.some((r: any) => r.role === "mover"), false, "Last eligible membership removal retires derived profile");
      await storage.addUserRole({ userId: owner.id, role: "mover" });
      assert.equal((await identity()).user.roles.some((r: any) => r.role === "mover"), true, "Independent onboarding grant survives");
      assert.equal((await mover("/api/partner/company", first.id)).status, 403, "Global grant does not bypass company suspension");
      await db.update(users).set({ isActive: false }).where(eq(users.id, owner.id));
      assert.equal((await mover("/api/partner/companies", second.id)).status, 401);
    });
  } finally {
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
