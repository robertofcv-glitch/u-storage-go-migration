import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { users, userRoles, platformRoles, platformRoleModules, moverProfiles, companies,
  partnerParticipation, documentTypes, partnerDocuments, moverLifecycleEvents, moverDocumentWaiverEvents,
  partnerCompanyMemberships, companyMemberships, partnerStatusHistory, authIdentities, adminPermissions,
  quotes, quoteInvitations, quoteBids, dispatchAssignments } from "@shared/schema";
import { transitionMover, changeDocumentWaiver as changeScopedDocumentWaiver, moverReadiness, lifecycleHistory,
  companyDocumentCompliance, requireMoverAuthority } from "./moverLifecycle";
import { assertPartnerEligibility, withPartnerEligibility } from "./partnerParticipation";
import { createAdminMover } from "./adminMoverCreation";
import { provisionSelfServiceMover } from "./selfServiceMover";
import { getCompanyMemberships, requireCompanyPermission } from "../companyAuthorization";
import { PLATFORM_CAPABILITIES } from "@shared/platformAdmin";
import { registerOperationsPartnersRouter } from "../operationsPartnersRouter";
import { setWaiverPolicy } from "./moverOnboarding";

// Callers now supply the explicit target, dates and approved policy revision.
const changeDocumentWaiver = (id: string, actor: Parameters<typeof changeScopedDocumentWaiver>[1], input: any) =>
  changeScopedDocumentWaiver(id, actor, { scope: "company", targetId: "company", policyVersion: 1,
    effectiveAt: "2020-01-01T00:00:00Z", ...input });

test("Mover lifecycle: audited transitions, independent readiness, permissions, compatibility and races", async t => {
  await db.execute(sql.raw(await readFile("migrations/0069_mover_lifecycle.sql", "utf8")));
  await db.execute(sql.raw(await readFile("migrations/0070_mover_document_review.sql", "utf8")));
  // Idempotent reviewed migration, no row updates/backfill.
  await db.execute(sql.raw(await readFile("migrations/0069_mover_lifecycle.sql", "utf8")));
  await db.execute(sql.raw(await readFile("migrations/admin_deletion_operations.sql", "utf8")));
  const [root, operator, owner, legacyRoot] = await db.insert(users).values(
    ["root", "operator", "owner", "legacy"].map(name => ({ email: `${name}-${randomUUID()}@example.test`, fullName: name })),
  ).returning();
  await db.insert(userRoles).values([
    { userId: root.id, role: "super_admin" }, { userId: operator.id, role: "operations" },
    { userId: owner.id, role: "client" }, { userId: legacyRoot.id, role: "admin" },
  ]);
  await db.insert(adminPermissions).values({ userId: legacyRoot.id, isSuperAdmin: true, canManageMovers: true });
  await db.insert(authIdentities).values({ userId: owner.id, subject: `synthetic-${owner.id}`, initialVerifiedEmail: owner.email! });
  const rootActor = { userId: root.id, role: "super_admin" };
  const operatorActor = { userId: operator.id, role: "operations" };
  const [profile] = await db.insert(moverProfiles).values({ userId: owner.id, companyName: "Lifecycle Mover", partnerStatus: "pending", onboardingComplete: true }).returning();
  await db.insert(companies).values({ id: profile.id, moverProfileId: profile.id, ownerUserId: owner.id, name: profile.companyName, classification: "partner" });
  await db.insert(partnerParticipation).values({ moverProfileId: profile.id, enabled: true, directAllocation: true, reviewedBy: root.id });
  const id = profile.id;
  const command = (action: string, expectedVersion: number) => ({ action, expectedVersion, reason: `Reviewed ${action}` });

  await t.test("legacy company history is explicit, version zero and non-mutating", async () => {
    const before = await lifecycleHistory(id);
    assert.equal(before.version, 0);
    assert.deepEqual(before.events, []);
    assert.equal((await moverReadiness(id)).lifecycle, "applied");
    assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.id, id)))[0].partnerStatus, "pending");
  });
  await t.test("module/document review grants do not confer lifecycle or waiver authority", async () => {
    await assert.rejects(transitionMover(id, operatorActor, command("start_review", 0)), /Lifecycle permission/);
    await assert.rejects(transitionMover(id, { userId: legacyRoot.id }, command("start_review", 0)), /authority/);
    await assert.rejects(transitionMover(id, { ...rootActor, impersonating: true }, command("start_review", 0)), /Non-impersonating/);
    await assert.rejects(transitionMover(id, rootActor, { ...command("start_review", 0), reason: " " }));
    assert.equal((await lifecycleHistory(id)).version, 0);
  });
  await t.test("permission-checked review, changes, stale version, activation without fleet", async () => {
    await transitionMover(id, rootActor, command("start_review", 0));
    await assert.rejects(transitionMover(id, rootActor, command("activate", 0)), /changed/);
    await transitionMover(id, rootActor, command("request_changes", 1));
    await transitionMover(id, rootActor, command("start_review", 2));
    await transitionMover(id, rootActor, command("activate", 3));
    const ready = await moverReadiness(id);
    assert.equal(ready.lifecycle, "active");
    assert.equal(ready.dispatchable, false);
    assert.equal(ready.dimensions.companyApproval.state, "ready");
    assert.equal(ready.dimensions.technicalReadiness.state, "blocked");
    assert.equal(ready.dimensions.jobFit.state, "unknown");
    assert.equal(ready.history.events.length, 4);
    for (const event of ready.history.events) {
      assert.equal(event.actorId, root.id);
      assert.ok(event.createdAt);
      assert.ok(event.reason.startsWith("Reviewed"));
    }
  });
  let typeId: string;
  await t.test("superadmin waivers are independent evidence and required documents gate reactivation", async () => {
    const [type] = await db.insert(documentTypes).values({ key: `required-${randomUUID()}`, nameEs: "Documento obligatorio",
      nameEn: "Required document", isRequired: true, scope: "company", requiresExpiry: true }).returning();
    typeId = type.id;
    await setWaiverPolicy(typeId, rootActor, { expectedVersion: 0, waivability: "allowed", reason: "Explicit synthetic waiver policy" });
    await transitionMover(id, rootActor, command("suspend", 4));
    await assert.rejects(transitionMover(id, rootActor, command("reactivate", 5)), /documents/);
    await assert.rejects(changeDocumentWaiver(id, operatorActor, { documentTypeId: typeId, action: "grant", expectedVersion: 0, reason: "Reviewed exception" }), /superadmin/);
    await assert.rejects(changeDocumentWaiver(id, { ...rootActor, impersonating: true }, { documentTypeId: typeId, action: "grant", expectedVersion: 0, reason: "Reviewed exception" }), /Non-impersonating/);
    await changeDocumentWaiver(id, rootActor, { documentTypeId: typeId, action: "grant", expectedVersion: 0, reason: "Reviewed exception" });
    const compliance = await companyDocumentCompliance(id);
    assert.equal(compliance.compliant, true);
    assert.equal(compliance.requirements[0].approved, false);
    assert.equal(compliance.requirements[0].waived, true);
    await transitionMover(id, rootActor, command("reactivate", 5));
    await assert.rejects(changeDocumentWaiver(id, rootActor, { documentTypeId: typeId, action: "revoke", expectedVersion: 0, reason: "Changed" }), /changed/);
    await changeDocumentWaiver(id, rootActor, { documentTypeId: typeId, action: "revoke", expectedVersion: 1, reason: "Exception ended" });
    assert.equal((await companyDocumentCompliance(id)).compliant, false);
    assert.equal((await moverReadiness(id)).lifecycle, "active", "revocation reduces readiness, not recorded company approval");
    await db.insert(partnerDocuments).values({ moverProfileId: id, documentTypeId: typeId, fileName: "reviewed.pdf",
      status: "approved", scope: "company", isCurrent: true, expiresOn: "2000-01-01" });
    assert.equal((await companyDocumentCompliance(id)).compliant, false, "expired approval is not compliance");
    await assert.rejects(assertPartnerEligibility(id, "directAllocation"), /documents/);
    await db.update(partnerDocuments).set({ expiresOn: "2099-01-01" }).where(eq(partnerDocuments.moverProfileId, id));
    assert.equal((await companyDocumentCompliance(id)).compliant, true);
  });
  await t.test("concurrent transition commands commit only one version", async () => {
    const results = await Promise.allSettled([
      transitionMover(id, rootActor, command("deactivate", 6)),
      transitionMover(id, rootActor, command("suspend", 6)),
    ]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal((await lifecycleHistory(id)).version, 7);
    await assert.rejects(assertPartnerEligibility(id, "directAllocation"), /not reviewed/);
    await transitionMover(id, rootActor, command("reactivate", 7));
  });
  await t.test("sourcing and deactivation serialize without deleting accepted evidence", async () => {
    const [quote] = await db.insert(quotes).values({ fromAddress: "Origin", toAddress: "Destination", homeSize: "small",
      serviceMode: "general_point_to_point" }).returning();
    const [invitation] = await db.insert(quoteInvitations).values({ quoteId: quote.id, moverProfileId: id }).returning();
    const [bid] = await db.insert(quoteBids).values({ quoteId: quote.id, moverProfileId: id,
      invitationId: invitation.id, amount: "1200", status: "accepted" }).returning();
    const [assignment] = await db.insert(dispatchAssignments).values({
      quoteId: quote.id, moverProfileId: id, status: "accepted", proposedBy: root.id,
      startsAt: new Date("2099-01-01T12:00:00Z"), endsAt: new Date("2099-01-01T16:00:00Z"),
    }).returning();
    let unlock!: () => void;
    const released = new Promise<void>(resolve => { unlock = resolve; });
    let acquired!: () => void;
    const locked = new Promise<void>(resolve => { acquired = resolve; });
    const sourcing = withPartnerEligibility(id, "directAllocation", async tx => {
      acquired(); await released;
      return (await tx.select().from(moverProfiles).where(eq(moverProfiles.id, id)))[0].partnerStatus;
    });
    await locked;
    let finished = false;
    const deactivation = transitionMover(id, rootActor, command("deactivate", 8)).then(result => { finished = true; return result; });
    await new Promise(resolve => setTimeout(resolve, 70));
    assert.equal(finished, false);
    unlock();
    assert.equal(await sourcing, "active");
    await deactivation;
    assert.equal((await db.select().from(partnerParticipation).where(eq(partnerParticipation.moverProfileId, id))).length, 1);
    assert.equal((await lifecycleHistory(id)).version, 9);
    assert.equal((await db.select().from(quoteBids).where(eq(quoteBids.id, bid.id)))[0].status, "accepted");
    assert.equal((await db.select().from(dispatchAssignments).where(eq(dispatchAssignments.id, assignment.id)))[0].status, "accepted");
  });
  await t.test("authority cannot be revoked between the locked check and commit; later commands fail", async () => {
    let unlock!: () => void; let acquired!: () => void;
    const release = new Promise<void>(r => { unlock = r; });
    const ready = new Promise<void>(r => { acquired = r; });
    const checked = db.transaction(async tx => { await requireMoverAuthority(tx, rootActor); acquired(); await release; });
    await ready;
    let finished = false;
    const revoked = db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, root.id), eq(userRoles.role, "super_admin"))).then(() => { finished = true; });
    await new Promise(r => setTimeout(r, 70));
    assert.equal(finished, false);
    unlock(); await checked; await revoked;
    await assert.rejects(transitionMover(id, rootActor, command("reactivate", 9)), /authority/);
    await db.update(userRoles).set({ isActive: true }).where(eq(userRoles.userId, root.id));
  });
  await t.test("missing role definitions fail closed, narrow lifecycle permission never grants waivers", async () => {
    const [definition] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "operations"));
    await db.insert(platformRoleModules).values([PLATFORM_CAPABILITIES.MOVER_LIFECYCLE_MANAGE, "action:companies:manage"]
      .map(moduleKey => ({ roleId: definition.id, moduleKey })));
    await transitionMover(id, operatorActor, command("reactivate", 9));
    await assert.rejects(changeDocumentWaiver(id, operatorActor, { documentTypeId: typeId, action: "grant", expectedVersion: 2, reason: "No authority" }), /superadmin/);
    await db.update(platformRoles).set({ isActive: false }).where(eq(platformRoles.slug, "super_admin"));
    await assert.rejects(changeDocumentWaiver(id, rootActor, { documentTypeId: typeId, action: "grant", expectedVersion: 2, reason: "No definition" }), /definition/);
    await db.update(platformRoles).set({ isActive: true }).where(eq(platformRoles.slug, "super_admin"));
  });
  await t.test("admin/public creation start Applied with one identity; applicants may complete onboarding", async () => {
    const adminCreated = await createAdminMover("Admin applied Mover", owner.id, root.id);
    const self = await provisionSelfServiceMover(owner.id, `request-${randomUUID()}`, { companyName: "Public applied Mover" });
    for (const created of [adminCreated, self.company]) {
      const readiness = await moverReadiness(created.id);
      assert.equal(readiness.lifecycle, "applied");
      assert.equal(readiness.history.version, 1);
      assert.equal(readiness.history.events[0].action, "apply");
      assert.equal((await getCompanyMemberships(owner.id)).some(m => m.company.id === created.id), true);
    }
    const app = express(); app.use(express.json());
    app.use((req: any, _res, next) => { req.clerkLocalUserId = owner.id; req.session = {}; next(); });
    app.patch("/onboarding", requireCompanyPermission("company:manage"), (_req, res) => res.sendStatus(204));
    app.get("/dispatch", requireCompanyPermission("dispatch:manage"), (_req, res) => res.sendStatus(204));
    const server = app.listen(0, "127.0.0.1"); await new Promise<void>(r => server.once("listening", r));
    const url = `http://127.0.0.1:${(server.address() as any).port}`;
    try {
      const headers = { "X-Partner-Company": adminCreated.id };
      assert.equal((await fetch(url + "/onboarding", { method: "PATCH", headers })).status, 204);
      assert.equal((await fetch(url + "/dispatch", { headers })).status, 403);
    } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); }
  });
  await t.test("guarded audit history cannot be rewritten; direct status writes are blocked", async () => {
    await assert.rejects(db.update(moverProfiles).set({ partnerStatus: "inactive" }).where(eq(moverProfiles.id, id)), /query|lifecycle/i);
    await assert.rejects(db.update(moverLifecycleEvents).set({ reason: "rewrite" }).where(eq(moverLifecycleEvents.moverProfileId, id)), /query|append/i);
    await assert.rejects(db.delete(moverDocumentWaiverEvents).where(eq(moverDocumentWaiverEvents.moverProfileId, id)), /query|append/i);
  });
  await t.test("unavailable waiver support means no waiver, not implied approval", async () => {
    await db.execute(sql`ALTER TABLE mover_document_waiver_events RENAME TO isolated_waiver_events`);
    try {
      const result = await companyDocumentCompliance(id);
      assert.equal(result.waiverAvailable, false);
      assert.equal(result.requirements[0].waived, false);
      await assert.rejects(changeDocumentWaiver(id, rootActor, { documentTypeId: typeId, action: "grant", expectedVersion: 2, reason: "Unavailable" }), /unavailable/);
      assert.equal((await moverReadiness(id)).documents.waiverAvailable, false);
    } finally { await db.execute(sql`ALTER TABLE isolated_waiver_events RENAME TO mover_document_waiver_events`); }
  });
  await t.test("rejection and withdrawal are explicit reasoned deactivations; profile completion remains independent", async () => {
    for (const action of ["reject", "withdraw"]) {
      const [applicant] = await db.insert(moverProfiles).values({ userId: owner.id, companyName: action, partnerStatus: "pending" }).returning();
      const result = await transitionMover(applicant.id, rootActor, command(action, 0));
      assert.equal(result.lifecycle, "deactivated");
      assert.equal((await lifecycleHistory(applicant.id)).events[0].action, action);
      await assert.rejects(transitionMover(applicant.id, rootActor, command("reactivate", 1)), /profile/);
    }
  });
  await t.test("missing guards and optional schema are explicit unavailable prerequisites, with no writes", async () => {
    await db.execute(sql`ALTER TABLE mover_lifecycle_events DISABLE TRIGGER mover_lifecycle_retain`);
    try {
      assert.equal((await lifecycleHistory(id)).commandsAvailable, false);
      await assert.rejects(transitionMover(id, rootActor, command("deactivate", 10)), /guards unavailable/);
    } finally { await db.execute(sql`ALTER TABLE mover_lifecycle_events ENABLE TRIGGER mover_lifecycle_retain`); }
    await db.execute(sql`ALTER TABLE partner_participation RENAME TO isolated_participation`);
    await db.execute(sql`ALTER TABLE partner_crews RENAME TO isolated_crews`);
    await db.execute(sql`ALTER TABLE partner_documents RENAME TO isolated_documents`);
    try {
      const ready = await moverReadiness(id);
      assert.equal(ready.dimensions.methodParticipation.state, "unavailable");
      assert.equal(ready.dimensions.technicalReadiness.state, "unavailable");
      assert.equal(ready.dimensions.documentCompliance.state, "unavailable");
      assert.equal(ready.dispatchable, false);
    } finally {
      await db.execute(sql`ALTER TABLE isolated_participation RENAME TO partner_participation`);
      await db.execute(sql`ALTER TABLE isolated_crews RENAME TO partner_crews`);
      await db.execute(sql`ALTER TABLE isolated_documents RENAME TO partner_documents`);
    }
  });
  await t.test("API enforces current actor, expected version and company-module boundaries", async () => {
    const app = express(); app.use(express.json());
    app.use((req: any, _res, next) => {
      req.clerkLocalUserId = req.get("x-actor") || root.id;
      req.session = req.get("x-impersonating") ? { originalAdminUser: { id: root.id }, impersonatedUser: { id: owner.id } } : {};
      next();
    });
    app.use("/api", registerOperationsPartnersRouter());
    const server = app.listen(0, "127.0.0.1"); await new Promise<void>(r => server.once("listening", r));
    const url = `http://127.0.0.1:${(server.address() as any).port}/api/admin/operations/partners/${id}`;
    const post = (path: string, body: unknown, headers = {}) => fetch(url + path, {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
    });
    try {
      assert.equal((await fetch(url + "/readiness")).status, 200);
      assert.equal((await post("/lifecycle", command("deactivate", 0))).status, 409);
      assert.equal((await post("/lifecycle", { action: "activate" })).status, 400);
      assert.equal((await post("/lifecycle", command("deactivate", 10), { "x-impersonating": "true" })).status, 403);
      assert.equal((await post("/document-waivers", { documentTypeId: typeId, action: "grant", expectedVersion: 2, reason: "Denied" },
        { "x-actor": operator.id })).status, 403);
      assert.equal((await fetch(url + "/readiness", { headers: { "x-actor": owner.id } })).status, 403);
    } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); }
  });
});
