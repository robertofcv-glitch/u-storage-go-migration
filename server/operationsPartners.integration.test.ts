import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { activityLogs, adminPermissions, companies, dispatchAssignments, moverProfiles, partnerParticipation, partnerVehicles, platformRoles, platformRoleModules, quoteBids, quoteInvitations, quotes, users, userRoles, operationalServices, partnerCompanyMemberships } from "@shared/schema";
import { registerOperationsPartnersRouter } from "./operationsPartnersRouter";
import { grantFixtureRolePermissions } from "./testSupport/currentRoleFixtures";
import { registerDispatchRouter } from "./dispatchRouter";
import { registerCompanyRouter } from "./companyRouter";
import { configurePartnerParticipation, assertPartnerEligibility } from "./services/partnerParticipation";
import { proposeAssignment, respondToAssignment } from "./services/dispatchService";
import { storage } from "./storage";

test("isolated partner configuration, authorization, migration, sourcing and commitment preservation", { timeout: 120000 }, async () => {
  // Reviewed migration is idempotent; it does not activate or backfill accounts.
  const ddl = await readFile("migrations/0028_partner_participation.sql", "utf8");
  await pool.query(ddl);
  await pool.query(ddl);
  const actors: Record<string, string> = {};
  for (const [name, roles] of Object.entries({
    operator: ["operations"], commercial: ["commercial"], root: ["super_admin"],
    owner: ["mover"], outsider: ["mover"], usersOnly: ["customer_service"],
    custom: ["admin", "partner-fixture-custom"],
  })) {
    const [user] = await db.insert(users).values({ email: `partner-${name}@example.test`, fullName: name, isActive: true }).returning();
    actors[name] = user.id;
    await db.insert(userRoles).values(roles.map(role => ({ userId: user.id, role, isActive: true })));
  }
  const [customRole] = await db.insert(platformRoles).values({ slug: "partner-fixture-custom", name: "Private custom policy" }).returning();
  // Historical flags deliberately contradict management; current policy rules.
  await db.insert(adminPermissions).values({ userId: actors.operator, canManageQuotes: true, canManageMovers: false });
  await db.insert(platformRoleModules).values({ roleId: customRole.id, moduleKey: "module:quotes" });
  const [partner, other] = await db.insert(moverProfiles).values([
    { userId: actors.owner, companyName: "Internal real identity", partnerStatus: "active", onboardingComplete: true, isInternal: true, businessEmail: "private@example.test", contactPhone: "private-phone", serviceAreas: ["CDMX"] },
    { userId: actors.outsider, companyName: "Other company", partnerStatus: "active", onboardingComplete: true },
  ]).returning();
  await db.insert(companies).values([partner, other].map(p => ({ id: p.id, name: p.companyName, ownerUserId: p.userId, moverProfileId: p.id, classification: "partner" })));
  await db.insert(partnerCompanyMemberships).values([partner, other].map(p => ({ companyId: p.id, userId: p.userId, role: "owner", status: "active" })));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).clerkLocalUserId = actors[req.header("x-fixture-actor") || "operator"];
    (req as any).session = { activePartnerCompanyId: req.header("x-fixture-company") || partner.id };
    next();
  });
  app.use("/api", registerOperationsPartnersRouter());
  app.use("/api", registerCompanyRouter());
  app.use("/api", registerDispatchRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const request = (path: string, actor = "operator", method = "GET", body?: unknown) => fetch(`http://127.0.0.1:${address.port}/api${path}`, {
    method, headers: { "content-type": "application/json", "x-fixture-actor": actor },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const ok = async (response: Response) => { assert.equal(response.status, 200, await response.clone().text()); return response.json(); };
  const base = "/admin/operations/partners";
  const settings = { enabled: true, directAllocation: true, bidding: false, isInternal: true, version: 0 };
  try {
    assert.equal((await request(base, "missing")).status, 401);
    assert.equal((await ok(await request(`${base}/${partner.id}`))).legacyProfileAccess, false, "A view-only policy cannot manage profiles despite old flags");
    assert.equal((await ok(await request(`${base}/${partner.id}`, "root"))).legacyProfileAccess, true, "explicit Super Admin wildcard permits management");
    await grantFixtureRolePermissions("operations", ["action:companies:manage", "action:quotes:manage"]);
    const first = await ok(await request(base));
    assert.equal(first.partners.find((p: any) => p.id === partner.id).participation.reviewed, false);
    assert.equal((await ok(await request("/admin/quote-sourcing/partners", "commercial"))).partners.length, 0);
    for (const actor of ["commercial", "custom", "owner", "outsider", "usersOnly"]) {
      for (const path of [base, `${base}/${partner.id}`, `${base}/${other.id}/resources/fleet`, `${base}/${partner.id}/resources/calendar`])
        assert.equal((await request(path, actor)).status, 403, `${actor} cannot read ${path}`);
      assert.equal((await request(`${base}/${other.id}/participation`, actor, "PUT", settings)).status, 403);
    }
    assert.equal((await request(`${base}/missing`, "operator")).status, 404);
    assert.equal((await request(`${base}/${partner.id}/participation`, "operator", "PUT", { ...settings, bidding: "yes" })).status, 400);
    await assert.rejects(() => assertPartnerEligibility(partner.id, "directAllocation"), /not reviewed/);
    await assert.rejects(() => storage.createQuoteInvitation({ quoteId: "none", moverProfileId: partner.id }), /read-only/);
    const [unreviewedQuote] = await db.insert(quotes).values({ fromAddress: "Unreviewed origin", toAddress: "Unreviewed destination",
      homeSize: "small", serviceMode: "general_point_to_point", workflowMode: "dispatch" }).returning();
    await assert.rejects(() => proposeAssignment({ quoteId: unreviewedQuote.id, moverProfileId: partner.id, vehicleIds: ["fake"], startsAt: new Date("2040-01-01"), endsAt: new Date("2040-01-02"), actorId: actors.operator }), /not reviewed/);
    assert.equal((await request(`/admin/dispatch/quotes/${unreviewedQuote.id}/assignments`, "operator", "POST", {
      moverProfileId: partner.id, vehicleIds: ["fake"], startsAt: "2040-01-01", endsAt: "2040-01-02",
    })).status, 409, "allocation API enforces reviewed participation");
    const saved = await ok(await request(`${base}/${partner.id}/participation`, "operator", "PUT", settings));
    assert.equal(saved.participation.version, 1);
    assert.equal(saved.participation.reviewed, true);
    assert.equal((await ok(await request(`${base}/${partner.id}`))).partner.participation.directAllocation, true, "reload reads persisted settings");
    assert.equal((await request(`${base}/${partner.id}/participation`, "operator", "PUT", settings)).status, 409);
    const sourcing = (await ok(await request("/admin/quote-sourcing/partners", "commercial"))).partners;
    assert.deepEqual(Object.keys(sourcing[0]).sort(), ["id", "companyName", "isInternal", "serviceAreas", "directAllocation", "bidding"].sort());
    assert.equal(sourcing[0].id, partner.id);
    assert.equal(sourcing[0].bidding, false);
    for (const actor of ["commercial", "custom"]) {
      assert.equal((await request("/admin/companies", actor)).status, 403);
      assert.equal((await request(`/admin/companies/${partner.id}`, actor)).status, 403);
    }
    await assert.rejects(() => assertPartnerEligibility(partner.id, "bidding"), /not reviewed/);
    // An internal flag is not resource/price acceptance authority.
    await assert.rejects(() => proposeAssignment({ quoteId: "none", moverProfileId: partner.id, vehicleIds: ["fake"], startsAt: new Date("2040-01-01"), endsAt: new Date("2040-01-02"), actorId: actors.operator }), /Quote not found/);
    await configurePartnerParticipation(partner.id, actors.root, { ...settings, bidding: true, version: 1 });
    const [quote] = await db.insert(quotes).values({ fromAddress: "Origin", toAddress: "Destination", homeSize: "small", serviceMode: "general_point_to_point", workflowMode: "bidding" }).returning();
    // Historical rows are fixture data, not permission to reopen retired bidding
    // adapters. Production mutations remain restricted to reviewed new rounds.
    const [invitation] = await db.insert(quoteInvitations).values({ quoteId: quote.id, moverProfileId: partner.id, status: "invited" }).returning();
    const [bid] = await db.insert(quoteBids).values({ quoteId: quote.id, moverProfileId: partner.id, invitationId: invitation.id, amount: "1000", status: "submitted" }).returning();
    await assert.rejects(storage.clientSelectBid(quote.id, bid.id), /read-only/);
    const [assignment] = await db.insert(dispatchAssignments).values({ quoteId: quote.id, moverProfileId: partner.id, status: "accepted", startsAt: new Date("2040-01-01"), endsAt: new Date("2040-01-02"), proposedBy: actors.operator }).returning();
    const [pendingAssignment] = await db.insert(dispatchAssignments).values({ quoteId: quote.id, moverProfileId: partner.id, status: "proposed", startsAt: new Date("2040-01-03"), endsAt: new Date("2040-01-04"), proposedBy: actors.operator }).returning();
    const [service] = await db.insert(operationalServices).values({ quoteId: quote.id, assignmentId: assignment.id, stage: "confirmed", snapshot: {} }).returning();
    const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: partner.id, name: "Actual vehicle" }).returning();
    const [otherVehicle] = await db.insert(partnerVehicles).values({ moverProfileId: other.id, name: "Other private vehicle" }).returning();
    const resources = await ok(await request(`${base}/${partner.id}/resources/fleet`));
    assert.deepEqual(resources.map((row: any) => row.id), [vehicle.id]);
    assert.ok(!JSON.stringify(resources).includes(otherVehicle.id));
    await ok(await request(`${base}/${partner.id}/participation`, "root", "PUT", { ...settings, enabled: false, bidding: false, version: 2 }));
    for (const command of [
      () => storage.createQuoteInvitation({ quoteId: quote.id, moverProfileId: partner.id }),
      () => storage.createBulkQuoteInvitations([{ quoteId: quote.id, moverProfileId: partner.id }, { quoteId: quote.id, moverProfileId: other.id }]),
      () => storage.createQuoteBid({ quoteId: quote.id, moverProfileId: partner.id, invitationId: invitation.id, amount: "1200" }),
      () => storage.clientSelectBid(quote.id, bid.id),
      () => storage.acceptBid(bid.id, quote.id),
      () => storage.adminFinalApproval(quote.id, actors.operator),
      () => respondToAssignment({ assignmentId: pendingAssignment.id, moverProfileId: partner.id, actorId: actors.owner, response: "accepted" }),
    ]) await assert.rejects(command, /read-only|not reviewed/);
    const detail = await ok(await request(`${base}/${partner.id}/commitments`));
    assert.equal(detail.bids[0].id, bid.id);
    assert.equal(detail.assignments[0].status, "accepted");
    assert.equal(detail.services[0].id, service.id);
    assert.equal((await db.select().from(quoteInvitations)).length, 1);
    assert.equal((await db.select().from(quoteBids).where(eq(quoteBids.id, bid.id)))[0].status, "submitted");
    assert.equal((await ok(await request("/admin/quote-sourcing/partners", "commercial"))).partners.length, 0);
    const events = await db.select().from(activityLogs).where(eq(activityLogs.action, "partner.participation_changed"));
    assert.equal(events.length, 3);
    assert.equal(events[0].userId, actors.operator);
    assert.equal((await db.select().from(moverProfiles)).length, 2, "no automatic profiles created");
    assert.equal((await db.select().from(partnerParticipation)).length, 1, "no historical backfill");
    // Generalized company deactivation also prevents sourcing after settings are enabled.
    await configurePartnerParticipation(partner.id, actors.operator, { ...settings, bidding: true, version: 3 });
    await db.update(companies).set({ isActive: false }).where(eq(companies.id, partner.id));
    await assert.rejects(() => assertPartnerEligibility(partner.id, "directAllocation"), /not reviewed/);
    assert.equal((await ok(await request("/admin/quote-sourcing/partners", "commercial"))).partners.length, 0);
    // Optional participation rollout must not break core directory or history.
    // Keep the existing reviewed row so absence cannot silently authorize it.
    await db.execute(sql`ALTER TABLE partner_participation RENAME TO fixture_partner_participation`);
    try {
      const unavailable = await ok(await request(base));
      assert.equal(unavailable.partners.length, 2);
      for (const row of unavailable.partners) {
        assert.equal(row.participationAvailable, false);
        assert.equal(row.participation.reviewed, false);
        assert.equal(row.participation.enabled, false);
        assert.equal(row.eligibleDirectAllocation, false);
        assert.equal(row.eligibleBidding, false);
      }
      const detail = await ok(await request(`${base}/${partner.id}`));
      assert.equal(detail.partner.participationAvailable, false);
      const commitments = await ok(await request(`${base}/${partner.id}/commitments`));
      assert.ok(commitments.assignments.some((row: any) => row.id === assignment.id), "existing commitments remain readable");
      assert.equal((await ok(await request("/admin/quote-sourcing/partners", "commercial"))).partners.length, 0);
      assert.equal((await request(`${base}/${partner.id}/participation`, "operator", "PUT", { ...settings, version: 4 })).status, 409);
      await assert.rejects(() => assertPartnerEligibility(partner.id, "directAllocation"), /setup is unavailable/);
      assert.equal((await request(base, "commercial")).status, 403, "fallback preserves directory permission checks");
      const unchanged = await db.execute(sql`SELECT version FROM fixture_partner_participation WHERE mover_profile_id=${partner.id}`);
      assert.equal(unchanged.rows[0].version, 4, "blocked writes cannot alter retained settings");
    } finally {
      await db.execute(sql`ALTER TABLE fixture_partner_participation RENAME TO partner_participation`);
    }
    // Partially applied schema is unavailable too; never query absent columns.
    await db.execute(sql`ALTER TABLE partner_participation RENAME COLUMN reviewed_at TO fixture_reviewed_at`);
    try {
      const partial = await ok(await request(base));
      assert.ok(partial.partners.every((row: any) => row.participationAvailable === false));
      assert.equal((await request(`${base}/${partner.id}/participation`, "operator", "PUT", { ...settings, version: 4 })).status, 409);
    } finally {
      await db.execute(sql`ALTER TABLE partner_participation RENAME COLUMN fixture_reviewed_at TO reviewed_at`);
    }
    assert.ok((await ok(await request(base))).partners.every((row: any) => row.participationAvailable === true), "schema availability is rechecked without a process restart");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
