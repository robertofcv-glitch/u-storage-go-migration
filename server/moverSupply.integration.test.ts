import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { users, userRoles, authIdentities, companies, moverProfiles, partnerCompanyMemberships,
  partnerParticipation, documentTypes, partnerVehicles, partnerCrews, quotes, sourcingLaunch,
  sourcingCommitments, dispatchAssignments, assignmentReservations, operationalServices } from "@shared/schema";
import { provisionSelfServiceMover } from "./services/selfServiceMover";
import { lifecycleHistory, moverReadiness, transitionMover } from "./services/moverLifecycle";
import { onboardingProjection, scopedDocumentWaiver, setWaiverPolicy } from "./services/moverOnboarding";
import { uploadLibraryDocument, reviewLibraryDocument, listLibrary } from "./services/partnerDocuments";
import { assertPartnerEligibility } from "./services/partnerParticipation";
import { selectDirect, respondDirect } from "./services/quoteSourcing";
import { moverWork } from "./services/moverWork";
import { readMoverFinance } from "./services/moverFinance";
import { directCapacityFixture } from "./testSupport/directCapacityFixture";

test.after(async () => { await closeAccountDatabase(); await pool.end(); });

test("one internal/external supply identity survives application, review, waiver, sourcing and deliberate reactivation", async t => {
  // Only the isolated runner's marker-verified disposable database is used.
  for (const file of ["admin_deletion_operations.sql", "0017_quote_commercial_foundation.sql",
    "0027_partner_document_library.sql", "0060_operational_personnel.sql",
    "0064_direct_sourcing.sql", "0065_sourcing_bidding.sql",
    "0069_mover_lifecycle.sql", "0070_mover_document_review.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  const [root, reviewer] = await db.insert(users).values(["root", "reviewer"].map(name =>
    ({ email: `supply-${name}-${randomUUID()}@example.test`, isActive: true }))).returning();
  await db.insert(userRoles).values([{ userId: root.id, role: "super_admin" }, { userId: reviewer.id, role: "operations" }]);
  const actor = { userId: root.id, role: "super_admin" };
  const [required] = await db.insert(documentTypes).values({ key: `supply-${randomUUID()}`,
    nameEs: "Requisito de empresa", nameEn: "Company requirement", scope: "company", isRequired: true,
    handlingMode: "review" }).returning();
  const [exception] = await db.insert(documentTypes).values({ key: `exception-${randomUUID()}`,
    nameEs: "Excepción acotada", nameEn: "Scoped exception", scope: "company", isRequired: true,
    handlingMode: "review" }).returning();
  await setWaiverPolicy(exception.id, actor, { expectedVersion: 0, waivability: "allowed", reason: "Synthetic reviewed policy" });
  await db.insert(sourcingLaunch).values({ id: "direct", directEnabled: true, reviewedBy: root.id, evidenceReference: "Synthetic only" });

  for (const internal of [false, true]) await t.test(internal ? "internal" : "external", async () => {
    const [owner] = await db.insert(users).values({ email: `applicant-${randomUUID()}@example.test`, isActive: true }).returning();
    await db.insert(authIdentities).values({ userId: owner.id, subject: `synthetic-${owner.id}`, initialVerifiedEmail: owner.email! });
    const key = randomUUID(), profile = { companyName: internal ? "Synthetic internal supply" : "Synthetic external supply" };
    const attempts = await Promise.all([1, 2].map(() => provisionSelfServiceMover(owner.id, key, profile)));
    const id = attempts[0].companyId;
    assert.equal(attempts[1].companyId, id, "duplicate application does not copy company/financial identity");
    if (internal) await db.update(moverProfiles).set({ isInternal: true }).where(eq(moverProfiles.id, id));
    const memberships = await db.select().from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.companyId, id));
    assert.equal(memberships.length, 1);
    assert.equal((await db.select().from(companies).where(eq(companies.moverProfileId, id))).length, 1);
    assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.userId, owner.id))).length, 1);
    assert.equal((await moverReadiness(id)).lifecycle, "applied");
    const transition = async (action: string) => transitionMover(id, actor, {
      action, expectedVersion: (await lifecycleHistory(id)).version, reason: `Synthetic ${action}`,
    });
    await assert.rejects(transitionMover(id, { userId: reviewer.id, role: "operations" }, {
      action: "start_review", expectedVersion: (await lifecycleHistory(id)).version, reason: "Module alone is insufficient",
    }), /permission|authority/i);
    await transition("start_review");
    await transition("request_changes");
    await transition("start_review");
    const upload = () => uploadLibraryDocument(id, owner.id, { documentTypeId: required.id,
      fileName: "synthetic.pdf", fileType: "application/pdf", fileSize: 29,
      fileData: Buffer.from("%PDF-1.4\nsynthetic\n%%EOF").toString("base64") });
    const original = await upload();
    await reviewLibraryDocument(original.id, reviewer.id, { status: "changes_requested", reviewNote: "Replace unreadable page" });
    assert.equal((await onboardingProjection(id)).requirements.find(r => r.documentTypeId === required.id)?.state, "changes_requested");
    const renewal = await upload();
    await assert.rejects(reviewLibraryDocument(original.id, reviewer.id, { status: "approved" }), /current|review/i);
    await reviewLibraryDocument(renewal.id, reviewer.id, { status: "approved" });
    const waiver = { documentTypeId: exception.id, scope: "company", targetId: "company", action: "grant",
      expectedVersion: 0, policyVersion: 1, effectiveAt: new Date(Date.now() - 1000).toISOString(),
      reason: "Synthetic bounded exception" };
    await assert.rejects(scopedDocumentWaiver(id, { userId: reviewer.id, role: "operations" }, waiver), /superadmin/i);
    await scopedDocumentWaiver(id, actor, waiver);
    await transition("activate");
    let ready = await moverReadiness(id);
    assert.equal(ready.lifecycle, "active");
    assert.equal(ready.dispatchable, false);
    assert.equal(ready.resources.activeVehicles, 0);
    assert.equal(ready.resources.activeStaff, 0);
    assert.equal(ready.documents.requirements.find(r => r.documentTypeId === exception.id)?.approved, false);
    await db.insert(partnerParticipation).values({ moverProfileId: id, enabled: true,
      directAllocation: true, bidding: true, reviewedBy: root.id });
    for (const method of ["directAllocation", "bidding"] as const) await assertPartnerEligibility(id, method);
    const [vehicle] = await db.insert(partnerVehicles).values({ moverProfileId: id, name: "Declared truck" }).returning();
    const [person] = await db.insert(partnerCrews).values({ moverProfileId: id, name: "Declared driver", role: "driver", identityKind: "individual" }).returning();
    ready = await moverReadiness(id);
    assert.equal(ready.resources.activeVehicles, 1);
    assert.equal(ready.resources.activeStaff, 1);
    assert.equal(ready.dimensions.technicalReadiness.state, "unknown", "presence does not promise job fit");
    const [q] = await db.insert(quotes).values({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
      homeSize: "studio", serviceMode: "general_point_to_point", workflowMode: "dispatch",
      estimatedCost: "1000", estimatedCostHigh: "1600", estimatedCurrency: "MXN", sourcingRequired: true }).returning();
    await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, q.id));
    const startsAt = new Date(Date.now() + 10 * 86400000);
    await directCapacityFixture(q.id, [id], root.id, startsAt, new Date(+startsAt + 3600000));
    const live = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    const commitment = await selectDirect(q.id, { key: randomUUID(), expectedVersion: live.sourcingVersion,
      expectedReviewVersion: live.quoteReviewVersion, expectedCommercialVersion: live.commercialVersion,
      moverProfileId: id, reason: "Explicit synthetic selection", terms: "Separate reviewed terms",
      compensation: "700", currency: "MXN", startsAt, endsAt: new Date(+startsAt + 3600000),
      timezone: "America/Mexico_City", validUntil: new Date(+startsAt + 86400000), validityEvidence: "Explicit synthetic validity" }, root.id);
    const selected = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    await respondDirect(q.id, { key: randomUUID(), expectedVersion: selected.sourcingVersion,
      expectedReviewVersion: selected.quoteReviewVersion, expectedCommercialVersion: selected.commercialVersion,
      commitmentId: commitment.id, response: "accepted", expectedCompanyId: id }, owner.id, id, memberships[0].id);
    const before = (await db.select().from(sourcingCommitments).where(eq(sourcingCommitments.id, commitment.id)))[0];
    const selfWork = await moverWork(id), adminWork = await moverWork(id, true);
    assert.deepEqual(selfWork.facts, adminWork.facts, "admin/self-service share canonical supply facts");
    assert.deepEqual(selfWork.items.map(row => row.id), adminWork.items.map(row => row.id));
    assert.equal((await moverWork(id)).facts.acceptedCommitments, 1);
    const finance = await readMoverFinance(id, {});
    assert.equal(finance.rows.filter(row => row.sourceId === commitment.id).length, 1);
    assert.equal(finance.totals, null);
    for (const row of finance.rows) for (const field of ["earned", "due", "settled", "commission", "net"] as const)
      assert.equal(row[field], null);
    assert.equal((await listLibrary(id)).filter(d => d.isCurrent).length, 1, "renewal is one current version, not a second requirement");
    await transition("deactivate");
    for (const method of ["directAllocation", "bidding"] as const) await assert.rejects(assertPartnerEligibility(id, method), /active|reviewed/i);
    assert.equal((await moverWork(id)).facts.acceptedCommitments, 1);
    await scopedDocumentWaiver(id, actor, { ...waiver, action: "revoke", expectedVersion: 1 });
    await assert.rejects(transition("reactivate"), /documents/i);
    await scopedDocumentWaiver(id, actor, { ...waiver, expectedVersion: 2 });
    await transition("reactivate");
    assert.equal((await moverReadiness(id)).lifecycle, "active");
    for (const method of ["directAllocation", "bidding"] as const) await assertPartnerEligibility(id, method);
    assert.deepEqual((await db.select().from(sourcingCommitments).where(eq(sourcingCommitments.id, commitment.id)))[0], before);
    assert.equal((await db.select().from(partnerVehicles).where(and(eq(partnerVehicles.id, vehicle.id), eq(partnerVehicles.moverProfileId, id)))).length, 1);
    assert.equal((await db.select().from(partnerCrews).where(and(eq(partnerCrews.id, person.id), eq(partnerCrews.moverProfileId, id)))).length, 1);
    for (const table of [dispatchAssignments, assignmentReservations, operationalServices])
      assert.equal((await db.select().from(table)).length, 0, "selection/reactivation never invents a booking or hold");
  });
});
