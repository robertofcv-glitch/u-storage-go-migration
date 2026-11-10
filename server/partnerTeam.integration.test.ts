import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { registerCompanyRouter } from "./companyRouter";
import { registerDispatchRouter } from "./dispatchRouter";
import { partnerDocumentRouter } from "./partnerDocumentRouter";
import { enforcePartnerSurface, personnelJobCapability } from "./partnerTeamRouter";
import { companies, companyMemberships, partnerCompanyMemberships, moverProfiles, users, authIdentities,
  partnerCrews, dispatchAssignments, assignmentCrews, crewAssignmentReservations, operationalServices, quotes, activityLogs } from "@shared/schema";
import { partnerCan, partnerPermissionsForRole, PARTNER_ACCESS_PRESETS, partnerLanding, partnerPathAllowed } from "@shared/partnerAccess";

test("partner access matrix is shared, bounded and non-stackable", () => {
  assert.deepEqual(PARTNER_ACCESS_PRESETS, ["owner", "admin", "operative"]);
  assert.equal(partnerCan("owner", "members:manage"), true);
  assert.equal(partnerCan("admin", "members:manage"), true);
  assert.deepEqual(partnerPermissionsForRole("admin"), partnerPermissionsForRole("owner"));
  assert.equal(partnerCan("admin", "fleet:manage"), true);
  for (const role of ["operative", "driver", "helper", "admin,operative", "unknown"]) {
    assert.equal(partnerCan(role, "company:read"), false);
    assert.equal(partnerCan(role, "members:manage"), false);
  }
  assert.equal(partnerLanding("operative"), "/mover/dashboard/my-jobs");
  assert.equal(partnerPathAllowed("operative", "/mover/dashboard/company"), false);
  assert.equal(partnerPathAllowed("operative", "/mover/dashboard/my-jobs/assigned"), true);
});

test("verified personnel invitation, lifecycle and assigned-job isolation", async t => {
  // Explicitly install the reviewed guards; ORM schema generation is not enough.
  await db.execute(sql.raw(await readFile("migrations/0061_partner_team_access.sql", "utf8")));
  const owner = randomUUID(), admin = randomUUID(), operative = randomUUID(), other = randomUUID(), helper = randomUUID();
  const company = randomUUID(), elsewhere = randomUUID();
  const memberOwner = randomUUID(), memberAdmin = randomUUID(), person = randomUUID(), person2 = randomUUID(), team = randomUUID();
  for (const [id, name] of [[owner, "Owner"], [admin, "Administrator"], [operative, "Driver"], [other, "Other"], [helper, "Helper"]]) {
    await db.insert(users).values({ id, email: `${id}@example.test`, fullName: name, userType: "client", isActive: true });
    await db.insert(authIdentities).values({ subject: `clerk-test-${id}`, userId: id, initialVerifiedEmail: `${id}@example.test` });
  }
  await db.insert(moverProfiles).values([
    { id: company, userId: owner, companyName: "Partner A", partnerStatus: "active", onboardingComplete: true },
    { id: elsewhere, userId: other, companyName: "Partner B", partnerStatus: "active", onboardingComplete: true },
  ]);
  await db.insert(companies).values([
    { id: company, name: "Partner A", classification: "partner", moverProfileId: company, ownerUserId: owner },
    { id: elsewhere, name: "Partner B", classification: "partner", moverProfileId: elsewhere, ownerUserId: other },
  ]);
  for (const row of [
    { id: memberOwner, companyId: company, userId: owner, role: "owner", status: "active" },
    { id: memberAdmin, companyId: company, userId: admin, role: "admin", status: "active" },
    { id: randomUUID(), companyId: elsewhere, userId: operative, role: "viewer", status: "active" },
  ]) {
    await db.insert(partnerCompanyMemberships).values(row);
    await db.insert(companyMemberships).values(row);
  }
  await db.insert(partnerCrews).values([
    { id: person, moverProfileId: company, name: "Existing driver", role: "driver", identityKind: "individual", licenseClass: "preserved", operationalNotes: "PRIVATE" },
    { id: person2, moverProfileId: company, name: "Existing helper", role: "helper", identityKind: "individual" },
    { id: team, moverProfileId: company, name: "Shared crew", role: "crew", identityKind: "legacy_team" },
  ]);
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.headers["x-test-user"] || owner;
    req.session = { activePartnerCompanyId: req.headers["x-test-company"] || company, save: (cb: any) => cb() };
    next();
  });
  app.use(enforcePartnerSurface);
  app.use("/api", registerCompanyRouter());
  app.use("/api", registerDispatchRouter());
  app.use(partnerDocumentRouter);
  // Represents legacy mover-only exports; the global boundary must catch these.
  app.get("/api/mover/legacy-export", (_req, res) => res.json({ secret: "never-operative" }));
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ message: err.message }));
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address() as { port: number };
  const request = async (path: string, user = owner, method = "GET", body?: object, context = company) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api${path}`, { method,
      headers: { "Content-Type": "application/json", "x-test-user": user, "x-test-company": context },
      body: body ? JSON.stringify({ ...body, expectedCompanyId: context }) : undefined });
    const data = await response.json().catch(() => ({}));
    return { status: response.status, data };
  };
  let membershipId: string, token: string;
  try {
    await t.test("owners and admins manage access; operatives cannot grant access", async () => {
      for (const role of ["admin", "operative", "dispatcher", "owner", "driver", "helper"]) {
        assert.equal((await request("/partner/company/invitations", operative, "POST", { email: `${operative}@example.test`, role, personnelId: person })).status, 403);
      }
      assert.equal((await request("/partner/company/team", admin)).status, 200);
      assert.equal((await request("/partner/dispatch/personnel", admin)).status, 200);
      assert.equal((await request("/partner/company/invitations", owner, "POST", { email: `${operative}@example.test`, role: "dispatcher" })).status, 400);
      assert.equal((await request("/partner/company/invitations", owner, "POST", { email: `${operative}@example.test`, role: "operative", personnelId: team })).status, 409);
      assert.equal((await request("/partner/company/invitations", owner, "POST", { email: `${operative}@example.test`, role: "operative" })).status, 400);
      assert.equal((await request(`/partner/company/members/${memberOwner}`, owner, "PATCH", { role: "admin" })).status, 409);
      const foreignPerson = randomUUID();
      await db.insert(partnerCrews).values({ id: foreignPerson, moverProfileId: elsewhere, name: "Other company person", identityKind: "individual", role: "driver" });
      assert.equal((await request("/partner/company/invitations", owner, "POST",
        { email: `${operative}@example.test`, role: "operative", personnelId: foreignPerson })).status, 409);
      assert.equal((await request(`/partner/company/personnel/${foreignPerson}/link`, owner, "POST",
        { membershipId: memberAdmin, confirmed: true })).status, 409);
    });
    await t.test("duplicate and concurrent invitations preserve a single personnel record", async () => {
      const invitations = await Promise.all([1, 2].map(() => request("/partner/company/invitations", owner, "POST",
        { email: `${operative}@example.test`, role: "operative", personnelId: person })));
      assert.deepEqual(invitations.map(r => r.status).sort(), [201, 409]);
      const result = invitations.find(r => r.status === 201)!;
      token = result.data.inviteToken;
      membershipId = result.data.membership.id;
      assert.equal((await request("/partner/company/invitations", owner, "POST", { email: `${helper}@example.test`, role: "operative", personnelId: person })).status, 409);
      const rows = await db.select().from(partnerCrews).where(eq(partnerCrews.moverProfileId, company));
      assert.equal(rows.length, 3);
      assert.equal(rows.find(r => r.id === person)?.memberUserId, null);
    });
    await t.test("verified matching acceptance is atomic, does not provision businesses, and cannot replay", async () => {
      await db.update(moverProfiles).set({ onboardingComplete: false, operatingToolsOverride: false }).where(eq(moverProfiles.id, company));
      assert.equal((await request(`/partner/company/invitations/${token}/accept`, operative, "POST")).status, 403);
      await db.update(moverProfiles).set({ operatingToolsOverride: true, partnerStatus: "pending" }).where(eq(moverProfiles.id, company));
      assert.equal((await request(`/partner/company/invitations/${token}/accept`, operative, "POST")).status, 403,
        "the exception never activates a pending company");
      await db.update(moverProfiles).set({ partnerStatus: "active" }).where(eq(moverProfiles.id, company));
      assert.equal((await request(`/partner/company/invitations/${token}/accept`, other, "POST")).status, 403);
      // Canonical invitation URLs cannot bypass the personnel acceptance contract.
      assert.equal((await request(`/companies/invitations/${token}/accept`, operative, "POST")).status, 403);
      const accepted = await Promise.all([1, 2].map(() => request(`/partner/company/invitations/${token}/accept`, operative, "POST")));
      assert.equal(accepted.filter(r => r.status === 200).length, 1);
      assert.ok(accepted.some(r => r.status === 410));
      const [linked] = await db.select().from(partnerCrews).where(eq(partnerCrews.id, person));
      assert.equal(linked.memberUserId, operative);
      assert.equal(linked.licenseClass, "preserved");
      const [mirror] = await db.select().from(companyMemberships).where(eq(companyMemberships.id, membershipId));
      assert.equal(mirror.userId, operative);
      assert.equal(mirror.status, "active");
      assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.userId, operative))).length, 0);
      assert.equal((await request(`/partner/company/invitations/${token}/accept`, operative, "POST")).status, 410);
      await db.update(moverProfiles).set({ onboardingComplete: true, operatingToolsOverride: false }).where(eq(moverProfiles.id, company));
    });
    await t.test("empty work state and own profile never fall back to company reads", async () => {
      const profile = await request("/partner/operational/profile", operative);
      assert.equal(profile.status, 200);
      assert.deepEqual(Object.keys(profile.data.personnel).sort(), ["id", "isActive", "name", "role"]);
      assert.deepEqual((await request("/partner/operational/jobs", operative)).data.jobs, []);
      for (const path of ["/partner/company", "/partner/company/team", "/partner/company/members",
        "/partner/dispatch/assignments", "/partner/dispatch/personnel", "/partner/dispatch/crews",
        "/partner/dispatch/fleet", "/partner/dispatch/calendar", "/partner/dispatch/crew-availability",
        "/partner/dispatch/personnel-allocations", "/mover/profile", "/mover/legacy-export",
        "/partner/documents", "/partner/documents/guessed/download", "/MoVeR/legacy-export/"]) {
        assert.equal((await request(path, operative)).status, 403, path);
      }
      const listing = (await request("/partner/companies", operative)).data;
      const limited = listing.companies.find((r: any) => r.company.id === company);
      assert.equal(limited.company.taxId, undefined);
      assert.equal((await request(`/partner/company/personnel/${person2}/link`, operative, "POST", { membershipId: memberAdmin, confirmed: true })).status, 403);
      for (const [path, method, body] of [
        ["/partner/dispatch/crews", "POST", { name: "Forged", memberUserId: operative }],
        [`/partner/dispatch/crews/${person2}`, "PATCH", { memberUserId: operative, identityKind: "individual" }],
        [`/partner/company/members/${membershipId}`, "PATCH", { role: "owner" }],
        ["/partner/company/invitations", "POST", { email: `${other}@example.test`, role: "admin" }],
      ] as const) assert.equal((await request(path, operative, method, body)).status, 403, `${method} ${path}`);
    });
    const quote = randomUUID(), assignment = randomUUID(), unassigned = randomUUID(), service = randomUUID();
    await t.test("only confirmed current explicit service assignments authorize a minimal projection", async () => {
      await db.insert(quotes).values({ id: quote, userId: owner, contactName: "PRIVATE CUSTOMER", workflowStatus: "closed_won",
        fromAddress: "Origin", toAddress: "Destination", homeSize: "apartment", serviceMode: "general_point_to_point" });
      await db.insert(dispatchAssignments).values([
        { id: assignment, quoteId: quote, moverProfileId: company, startsAt: new Date(Date.now() + 3600000), endsAt: new Date(Date.now() + 7200000), status: "accepted" },
        { id: unassigned, quoteId: quote, moverProfileId: company, startsAt: new Date(Date.now() + 3600000), endsAt: new Date(Date.now() + 7200000), status: "proposed" },
      ]);
      await db.insert(operationalServices).values({ id: service, quoteId: quote, assignmentId: assignment, stage: "scheduled",
        snapshot: { addresses: { from: "Origin", to: "Destination" }, timezone: "America/Mexico_City", price: "PRIVATE MARGIN", contact: "PRIVATE CUSTOMER", attachments: ["PRIVATE DOC"] } });
      await db.insert(assignmentCrews).values({ assignmentId: assignment, crewId: person, source: "manual" });
      const reservation = { assignmentId: assignment, crewId: person, startsAt: new Date(Date.now() + 3600000), endsAt: new Date(Date.now() + 7200000) };
      await db.insert(crewAssignmentReservations).values({ ...reservation, status: "tentative" });
      assert.deepEqual((await request("/partner/operational/jobs", operative)).data.jobs, []);
      await db.update(crewAssignmentReservations).set({ status: "confirmed" }).where(eq(crewAssignmentReservations.assignmentId, assignment));
      const result = await request("/partner/operational/jobs", operative);
      assert.equal(result.status, 200);
      assert.equal(result.data.jobs.length, 1);
      assert.equal(result.data.jobs[0].originAddress, "Origin");
      assert.deepEqual(Object.keys(result.data.jobs[0]).sort(), ["agreedServiceStart", "destinationAddress", "destinationCity", "destinationTimezone", "endsAt", "id", "originAddress", "originCity", "serviceId", "serviceNumber", "serviceTimezone", "startsAt"]);
      const serviceRecord = await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, result.data.jobs[0].serviceId) });
      assert.match(result.data.jobs[0].serviceNumber, /^USG-\d{6,}$/);
      assert.equal(result.data.jobs[0].serviceNumber, serviceRecord?.serviceNumber);
      assert.equal((await request(`/partner/operational/jobs/${assignment}`, operative)).data.job.serviceNumber, serviceRecord?.serviceNumber);
      assert.equal(JSON.stringify(result.data).includes("PRIVATE"), false);
      assert.equal((await request(`/partner/operational/jobs/${unassigned}`, operative)).status, 404);
      assert.equal((await request(`/partner/operational/jobs/${assignment}`, helper)).status, 403);
      assert.equal((await request(`/partner/operational/jobs/${assignment}`, operative, "GET", undefined, elsewhere)).status, 403);
      const capability = await personnelJobCapability({ clerkLocalUserId: operative, session: { activePartnerCompanyId: company } }, assignment);
      assert.equal(capability?.personnelId, person);
      assert.equal(capability?.canReportProgress, false);
      await db.update(moverProfiles).set({ onboardingComplete: false, operatingToolsOverride: true }).where(eq(moverProfiles.id, company));
      assert.equal((await request("/partner/operational/jobs", operative)).data.jobs.length, 1,
        "active override unlocks only current confirmed personnel assignments");
      assert.equal((await request(`/partner/operational/jobs/${unassigned}`, operative)).status, 404);
      assert.equal((await personnelJobCapability({ clerkLocalUserId: operative, session: { activePartnerCompanyId: company } }, assignment))?.personnelId, person);
      await db.update(crewAssignmentReservations).set({ status: "tentative" }).where(eq(crewAssignmentReservations.assignmentId, assignment));
      assert.deepEqual((await request("/partner/operational/jobs", operative)).data.jobs, []);
      await db.update(crewAssignmentReservations).set({ status: "confirmed" }).where(eq(crewAssignmentReservations.assignmentId, assignment));
      await db.update(moverProfiles).set({ operatingToolsOverride: false }).where(eq(moverProfiles.id, company));
      assert.equal((await request("/partner/operational/jobs", operative)).status, 403);
      await db.update(moverProfiles).set({ operatingToolsOverride: true }).where(eq(moverProfiles.id, company));
      // Retain the incomplete-profile override for the suspension, personnel
      // deactivation and removed-assignment checks in the following subtest.
    });
    await t.test("membership suspension and personnel deactivation immediately remove operational access without losing reservations", async () => {
      assert.equal((await request(`/partner/company/members/${membershipId}`, owner, "PATCH", { status: "suspended" })).status, 200);
      assert.equal((await request("/partner/operational/profile", operative)).status, 403);
      assert.equal((await request(`/partner/operational/jobs/${assignment}`, operative)).status, 403);
      assert.equal((await request("/partner/companies", operative)).data.activeCompanyId, null);
      assert.equal((await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, assignment))).length, 1);
      assert.equal((await request(`/partner/company/members/${membershipId}`, owner, "PATCH", { status: "active" })).status, 200);
      await db.update(partnerCrews).set({ isActive: false }).where(eq(partnerCrews.id, person));
      assert.equal((await request("/partner/operational/profile", operative)).status, 403);
      assert.equal((await request("/partner/operational/jobs", operative)).status, 403);
      await db.update(partnerCrews).set({ isActive: true }).where(eq(partnerCrews.id, person));
      assert.equal((await request("/partner/operational/jobs", operative)).data.jobs.length, 1);
      const commitments = (await request("/partner/company/team", owner)).data.commitments;
      assert.equal(commitments[0].crewId, person);
      await db.delete(assignmentCrews).where(eq(assignmentCrews.assignmentId, assignment));
      assert.equal((await request(`/partner/operational/jobs/${assignment}`, operative)).status, 404);
      assert.equal(await personnelJobCapability({ clerkLocalUserId: operative, session: { activePartnerCompanyId: company } }, assignment), undefined);
      await db.update(moverProfiles).set({ onboardingComplete: true, operatingToolsOverride: false }).where(eq(moverProfiles.id, company));
    });
    await t.test("controlled member links require confirmation, same company and immutable individual history", async () => {
      assert.equal((await request(`/partner/company/personnel/${person2}/link`, admin, "POST", { membershipId: memberAdmin })).status, 400);
      assert.equal((await request(`/partner/company/personnel/${person2}/link`, owner, "POST", { membershipId: memberAdmin })).status, 400);
      assert.equal((await request(`/partner/company/personnel/${person2}/link`, admin, "POST", { membershipId: memberAdmin, confirmed: true })).status, 200);
      assert.equal((await request(`/partner/company/personnel/${person2}/link`, owner, "POST", { membershipId, confirmed: true })).status, 409);
      assert.equal((await request(`/partner/company/personnel/${team}/link`, owner, "POST", { membershipId: memberOwner, confirmed: true })).status, 409);
      assert.equal((await request("/partner/company/team", admin)).status, 200, "administrator who also works retains company-wide authority");
      await assert.rejects(db.update(partnerCrews).set({ memberUserId: helper }).where(eq(partnerCrews.id, person)));
      await assert.rejects(db.update(partnerCrews).set({ memberUserId: operative }).where(eq(partnerCrews.id, person2)));
      assert.equal((await request(`/partner/company/members/${membershipId}`, owner, "DELETE", {})).status, 200);
      assert.equal((await request("/partner/operational/profile", operative)).status, 403);
      const [linked] = await db.select().from(partnerCrews).where(eq(partnerCrews.id, person));
      assert.equal(linked.memberUserId, operative, "revocation retains historical identity");
    });
    await t.test("expiry, cancellation, unverified accounts and pending-company acceptance fail safely", async () => {
      const invited = await request("/partner/company/invitations", owner, "POST", { email: `${helper}@example.test`, role: "admin" });
      assert.equal(invited.status, 201);
      const path = `/partner/company/invitations/${invited.data.inviteToken}/accept`;
      await db.delete(authIdentities).where(eq(authIdentities.userId, helper));
      assert.equal((await request(path, helper, "POST")).status, 403);
      await db.insert(authIdentities).values({ subject: `clerk-test-${helper}`, userId: helper, initialVerifiedEmail: `${helper}@example.test` });
      await db.update(moverProfiles).set({ partnerStatus: "pending" }).where(eq(moverProfiles.id, company));
      assert.equal((await request(path, helper, "POST")).status, 403);
      await db.update(moverProfiles).set({ partnerStatus: "active" }).where(eq(moverProfiles.id, company));
      await db.update(partnerCompanyMemberships).set({ invitationExpiresAt: new Date(0) }).where(eq(partnerCompanyMemberships.id, invited.data.membership.id));
      assert.equal((await request(path, helper, "POST")).status, 410);
      assert.equal((await request(`/partner/company/members/${invited.data.membership.id}`, owner, "DELETE", {})).status, 200);
      assert.equal((await request(path, helper, "POST")).status, 410);
      const history = await db.select().from(activityLogs).where(eq(activityLogs.companyId, company));
      assert.ok(history.some(r => r.action === "company.personnel.linked"));
      assert.ok(history.some(r => r.action === "company.member.access_changed"));
    });
    await t.test("legacy account references need administrator confirmation and concurrent links cannot create two identities", async () => {
      const legacyUser = randomUUID(), legacyMember = randomUUID(), legacyPerson = randomUUID(), conflictingPerson = randomUUID();
      await db.insert(users).values({ id: legacyUser, email: `${legacyUser}@example.test`, isActive: true });
      await db.insert(authIdentities).values({ userId: legacyUser, subject: `clerk-${legacyUser}`, initialVerifiedEmail: `${legacyUser}@example.test` });
      const member = { id: legacyMember, companyId: company, userId: legacyUser, role: "operative", status: "active" };
      await db.insert(partnerCompanyMemberships).values(member);
      await db.insert(companyMemberships).values(member);
      await db.insert(partnerCrews).values([
        { id: legacyPerson, name: "Legacy mapping", moverProfileId: company, identityKind: "individual", role: "driver", memberUserId: legacyUser },
        { id: conflictingPerson, name: "Different individual", moverProfileId: company, identityKind: "individual", role: "helper" },
      ]);
      assert.equal((await request("/partner/operational/profile", legacyUser)).status, 403);
      const listing = (await request("/partner/company/team", owner)).data.personnel.find((p: any) => p.id === legacyPerson);
      assert.equal(listing.accountLinked, false);
      assert.equal((await request(`/partner/company/personnel/${legacyPerson}/link`, admin, "POST", { membershipId: legacyMember })).status, 400);
      const results = await Promise.all([legacyPerson, conflictingPerson].map(id =>
        request(`/partner/company/personnel/${id}/link`, admin, "POST", { membershipId: legacyMember, confirmed: true })));
      assert.deepEqual(results.map(r => r.status), [200, 409]);
      assert.equal((await request("/partner/operational/profile", legacyUser)).status, 200);
      const people = await db.select().from(partnerCrews).where(and(eq(partnerCrews.moverProfileId, company), eq(partnerCrews.memberUserId, legacyUser)));
      assert.equal(people.length, 1);
      assert.equal(people[0].accountBindingId, legacyUser);
    });
    await t.test("compatibility sync triggers preserve atomic acceptance and explicit same-identity reinstatement", async () => {
      await db.execute(sql.raw(await readFile("migrations/0003_generalized_companies.sql", "utf8")));
      await db.execute(sql.raw(await readFile("migrations/0061_partner_team_access.sql", "utf8")));
      const result = await request("/partner/company/invitations", owner, "POST",
        { email: `${helper}@example.test`, role: "admin" });
      assert.equal(result.status, 201);
      const accepted = await request(`/partner/company/invitations/${result.data.inviteToken}/accept`, helper, "POST");
      assert.equal(accepted.status, 200);
      const [canonical] = await db.select().from(companyMemberships).where(eq(companyMemberships.id, result.data.membership.id));
      assert.equal(canonical.userId, helper);
      assert.equal(canonical.invitationTokenHash, null);
      assert.equal((await request(`/partner/company/members/${membershipId}`, owner, "PATCH", { status: "active" })).status, 200);
      const [reinstated] = await db.select().from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.id, membershipId));
      assert.equal(reinstated.userId, operative);
      assert.equal(reinstated.personnelId, person);
      assert.equal((await request("/partner/operational/profile", operative)).status, 200);
      await db.update(users).set({ isActive: false }).where(eq(users.id, operative));
      assert.equal((await request("/partner/operational/profile", operative)).status, 403);
      await db.update(users).set({ isActive: true }).where(eq(users.id, operative));
      assert.equal((await request(`/partner/company/members/${membershipId}`, owner, "DELETE", {})).status, 200);
      assert.equal((await request("/partner/company/team", operative, "GET", undefined, elsewhere)).status, 200,
        "a separate legitimate viewer membership remains independent");
    });
    await t.test("verified account deletion cannot allow a different account to claim retired personnel history", async () => {
      // No attribution rows are deleted or reassigned. This fixture account has
      // never acted, so existing account cleanup can remove it independently.
      const retired = randomUUID(), resource = randomUUID();
      await db.insert(users).values({ id: retired, email: `${retired}@example.test`, isActive: true });
      await db.insert(partnerCompanyMemberships).values({ companyId: company, userId: retired, role: "admin", status: "active" });
      await db.insert(partnerCrews).values({ id: resource, moverProfileId: company, name: "Retired identity", role: "helper",
        identityKind: "individual", memberUserId: retired });
      await db.delete(users).where(eq(users.id, retired));
      const [retained] = await db.select().from(partnerCrews).where(eq(partnerCrews.id, resource));
      assert.equal(retained.memberUserId, null);
      assert.equal(retained.accountBindingId, retired);
      assert.equal(retained.isActive, false);
      await assert.rejects(db.update(partnerCrews).set({ memberUserId: helper, isActive: true }).where(eq(partnerCrews.id, resource)));
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    // The disposable database is destroyed by run-isolated-tests; identities and
    // immutable history deliberately are not weakened for test cleanup.
  }
});
