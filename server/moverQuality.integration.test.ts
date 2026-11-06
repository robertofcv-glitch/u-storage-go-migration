import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { users, userRoles, adminPermissions, moverProfiles, partnerVehicles, partnerCrews, quotes, dispatchAssignments,
  operationalServices, serviceTimelineEvents, servicePhysicalCompletions, personnelEvents, partnerStatusHistory,
  documentTypes, partnerDocuments, partnerDocumentEvents, moverIncidentEvents, vehicleScheduleEvents,
  moverLifecycleEvents, moverDocumentWaiverEvents } from "@shared/schema";
import { registerMoverQualityRouter } from "./moverQualityRouter";
import { readMoverActivity } from "./services/moverQuality";
import { quoteAuditContext } from "./quoteAuditContext";
import { grantFixtureRolePermissions } from "./testSupport/currentRoleFixtures";

test.after(() => pool.end());
test("internal Mover quality: evidence denominators, scoped source history, issue lifecycle and concurrent authorization", async t => {
  await grantFixtureRolePermissions("quality_manager", ["module:companies", "action:companies:manage"]);
  await db.execute(sql.raw(await readFile("migrations/0076_current_platform_role_authority.sql", "utf8")));
  const [root, operator, reader, owner, inactive] = await db.insert(users).values(
    ["root", "operator", "reader", "owner", "inactive"].map(n => ({ email: `quality-${n}@example.test`, fullName: n, isActive: n !== "inactive" })),
  ).returning();
  await db.insert(userRoles).values([
    { userId: root.id, role: "super_admin" }, { userId: operator.id, role: "quality_manager" },
    { userId: reader.id, role: "operations" }, { userId: owner.id, role: "mover" },
    { userId: inactive.id, role: "operations" },
    { userId: operator.id, role: "client" },
  ]);
  await db.insert(adminPermissions).values({ userId: operator.id, canManageMovers: true });
  const [a, b, empty] = await db.insert(moverProfiles).values(
    ["A", "B", "Empty"].map(companyName => ({ userId: owner.id, companyName, partnerStatus: "pending" })),
  ).returning();
  const [va, vb] = await db.insert(partnerVehicles).values([
    { moverProfileId: a.id, name: "Truck A" }, { moverProfileId: b.id, name: "Truck B" },
  ]).returning();
  const [person] = await db.insert(partnerCrews).values({ moverProfileId: a.id, name: "Driver", notes: "EMPLOYEE PRIVATE NOTE" }).returning();
  const now = Date.now();
  const [q1, q2, q3, qb] = await db.insert(quotes).values(["one", "two", "three", "foreign"].map(n => ({
    contactName: `CUSTOMER ${n}`, fromAddress: "PRIVATE ADDRESS", toAddress: "PRIVATE DESTINATION", homeSize: "studio", serviceMode: "general",
  }))).returning();
  const assignments = await db.insert(dispatchAssignments).values([q1, q2, q3, qb].map((q, i) => ({
    quoteId: q.id, moverProfileId: i === 3 ? b.id : a.id, status: "accepted",
    startsAt: new Date(now - 3 * 86400000), endsAt: new Date(now - 2 * 86400000),
    createdAt: new Date(now - 4 * 86400000),
  }))).returning();
  const services = await db.insert(operationalServices).values([q1, q2, q3, qb].map((q, i) => ({
    quoteId: q.id, assignmentId: assignments[i].id, stage: i === 0 ? "service_performed" : "completed",
    snapshot: { contactName: "PRIVATE SNAPSHOT", addresses: "PRIVATE ROUTE" },
  }))).returning();
  await db.insert(servicePhysicalCompletions).values({ serviceId: services[0].id, quoteId: q1.id,
    actorId: root.id, evidenceReference: "PRIVATE EVIDENCE", completedAt: new Date(now - 86400000), outstandingItems: [], incidents: [] });
  await db.insert(serviceTimelineEvents).values([
    { serviceId: services[0].id, type: "partner_job.report", actorId: owner.id, note: "PRIVATE PARTNER REPORT",
      metadata: { companyId: a.id, assignmentId: assignments[0].id, kind: "incident", private: "PRIVATE METADATA" } },
    { serviceId: services[0].id, type: "partner_job.report", actorId: owner.id,
      metadata: { companyId: a.id, assignmentId: assignments[0].id, kind: "incident" } },
    { serviceId: services[1].id, type: "partner_job.report", actorId: owner.id,
      metadata: { companyId: a.id, assignmentId: assignments[1].id, kind: "completion" } },
    { serviceId: services[1].id, type: "partner_job.report", actorId: owner.id,
      metadata: { companyId: b.id, assignmentId: assignments[3].id, kind: "incident" } },
  ]);
  await db.insert(partnerStatusHistory).values({ moverProfileId: a.id, toStatus: "pending", actorId: root.id, note: "Applied with evidence" });
  await db.insert(moverLifecycleEvents).values({ moverProfileId: a.id, version: 1, fromState: "unknown", toState: "applied",
    actorId: root.id, action: "apply", reason: "Reviewed application" });
  const [type] = await db.insert(documentTypes).values({ key: "quality-review", nameEs: "Documento", nameEn: "Document" }).returning();
  await db.insert(moverDocumentWaiverEvents).values({ moverProfileId: a.id, documentTypeId: type.id, version: 1,
    action: "grant", actorId: root.id, reason: "Recorded waiver decision" });
  const [publicDoc, privateDoc] = await db.insert(partnerDocuments).values([
    { moverProfileId: a.id, documentTypeId: type.id, fileName: "review.pdf", fileData: "PRIVATE FILE", handlingMode: "review" },
    { moverProfileId: a.id, documentTypeId: type.id, fileName: "PRIVATE EMPLOYEE FILE", fileData: "PRIVATE FILE", handlingMode: "private" },
  ]).returning();
  await db.insert(partnerDocumentEvents).values([
    { documentId: publicDoc.id, actorId: root.id, action: "approved", note: "Reviewed source evidence" },
    { documentId: privateDoc.id, actorId: owner.id, action: "saved", note: "PRIVATE EMPLOYEE DOCUMENT" },
  ]);
  await db.insert(personnelEvents).values({ companyId: a.id, crewId: person.id, actorId: operator.id, action: "profile.updated",
    reason: "PRIVATE PERSONNEL REASON", evidence: { notes: "PRIVATE PERSONNEL EVIDENCE" } });
  await db.insert(vehicleScheduleEvents).values({ vehicleId: va.id, revision: 1, kind: "window.changed", evidence: { private: "PRIVATE VEHICLE" } });

  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-user") || operator.id;
    req.session = { activePlatformRole: req.header("x-role") || (req.clerkLocalUserId === operator.id ? "quality_manager" : "operations"),
      ...(req.header("x-impersonate") ? { impersonatedUser: { id: owner.id }, originalAdminUser: { id: root.id } } : {}) };
    quoteAuditContext.run({ actorId: req.clerkLocalUserId }, next);
  });
  app.use("/api", registerMoverQualityRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/admin/operations/partners`;
  const request = (company: string, suffix: string, method = "GET", body?: any, headers = {}) => fetch(`${base}/${company}/${suffix}`, {
    method, headers: { "Content-Type": "application/json", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const create = { expectedCompanyId: a.id, title: "Review damaged equipment", reason: "STAFF INTERNAL incident",
    serviceId: services[0].id, vehicleId: va.id, personnelId: person.id, assigneeId: operator.id };
  let incident: any;
  try {
    await t.test("audit guards are required; ordinary quality reads remain available", async () => {
      const r = await request(a.id, "quality");
      assert.equal(r.status, 200, await r.clone().text());
      assert.equal((await r.json()).incidentsAvailable, false);
      assert.equal((await request(a.id, "incidents", "POST", create)).status, 409);
      for (let i = 0; i < 2; i++) await pool.query(await readFile("migrations/0071_mover_quality.sql", "utf8"));
    });
    await t.test("distinct service denominator, legacy evidence gaps and unsupported metrics are explicit", async () => {
      const r = await request(a.id, "quality"); const view = await r.json();
      assert.equal(r.status, 200); assert.match(r.headers.get("cache-control")!, /no-store/);
      assert.equal(view.indicators[0].denominator, 3);
      assert.equal(view.indicators[0].numerator, 1);
      assert.equal(view.indicators[1].numerator, 1); // two reports are one service
      assert.match(view.indicators[1].coverage, /2\/3/);
      assert.equal(view.indicators[2].numerator, null);
      const noJobs = await (await request(empty.id, "quality")).json();
      assert.equal(noJobs.indicators[0].numerator, null);
      assert.equal(noJobs.indicators[1].numerator, null);
      assert.equal(noJobs.indicators[0].denominator, 0);
      assert.ok(view.assignees.some((u: any) => u.id === operator.id));
      assert.ok(!view.assignees.some((u: any) => [owner.id, inactive.id].includes(u.id)));
      const serialized = JSON.stringify(view);
      for (const secret of ["PRIVATE", "CUSTOMER", "EMPLOYEE"]) assert.ok(!serialized.includes(secret), serialized);
    });
    await t.test("source-linked lifecycle, waiver, document and resource history retains actors without private payloads", async () => {
      const r = await request(a.id, "activity"); const view = await r.json();
      for (const source of ["lifecycle", "legacy_lifecycle", "waiver", "document", "personnel", "vehicle", "service"])
        assert.ok(view.activity.some((e: any) => e.source === source), source);
      const source = view.activity.find((e: any) => e.source === "document");
      const response = await fetch(new URL(source.href, base));
      assert.equal(response.status, 200);
      assert.equal((await response.json()).sourceId, source.sourceId);
      assert.equal((await request(b.id, `activity/document/${source.sourceId}`)).status, 404);
      assert.ok(!JSON.stringify(view).includes("PRIVATE"));
    });
    await t.test("creation, assignment, updates, resolution and reopening append exact histories", async () => {
      const r = await request(a.id, "incidents", "POST", create);
      assert.equal(r.status, 200, await r.clone().text()); incident = await r.json();
      assert.equal(incident.version, 1);
      const patch = (version: number, status: string, reason: string) => ({ ...create, expectedVersion: version, status, reason });
      assert.equal((await request(a.id, `incidents/${incident.id}`, "PATCH", patch(1, "in_progress", "Investigating source"))).status, 200);
      assert.equal((await request(a.id, `incidents/${incident.id}`, "PATCH", { ...patch(2, "resolved", "Evidence reviewed"), assigneeId: null })).status, 200);
      assert.equal((await request(a.id, `incidents/${incident.id}`, "PATCH", patch(3, "open", "New evidence requires follow-up"))).status, 200);
      const view = await (await request(a.id, "quality")).json();
      const saved = view.incidents[0];
      assert.equal(saved.version, 4); assert.equal(saved.status, "open");
      assert.deepEqual(saved.history.map((h: any) => h.action), ["reopened", "resolved", "status_changed", "created"]);
      assert.ok(saved.history.every((h: any) => h.actorId === operator.id && h.recordedAt && h.reason));
      assert.equal(saved.history[1].incidentState.assigneeId, null);
      assert.equal(saved.history[2].incidentState.assigneeId, operator.id);
      const exactRevision = await (await fetch(new URL(saved.history[1].href, base))).json();
      assert.equal(exactRevision.version, 3);
      assert.equal(exactRevision.incidentState.status, "resolved");
      const [profile] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, a.id));
      assert.equal(profile.partnerStatus, "pending"); // no automatic sanction
      const [service] = await db.select().from(operationalServices).where(eq(operationalServices.id, services[0].id));
      assert.equal(service.stage, "service_performed"); // no customer commitment edit
    });
    await t.test("parallel revisions have exactly one winner and retain both historical facts", async () => {
      const body = { ...create, expectedVersion: 4, status: "in_progress" };
      const results = await Promise.all(["first review", "second review"].map(reason =>
        request(a.id, `incidents/${incident.id}`, "PATCH", { ...body, reason })));
      assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
      const view = await (await request(a.id, "quality")).json();
      assert.equal(view.incidents[0].history.length, 5);
    });
    await t.test("cross-company links, stale envelopes, arbitrary fields and inactive assignees fail closed", async () => {
      for (const change of [{ vehicleId: vb.id }, { serviceId: services[3].id }, { expectedCompanyId: b.id },
        { assigneeId: owner.id }, { assigneeId: inactive.id }, { privateNotes: "not an allowed field" }]) {
        const r = await request(a.id, "incidents", "POST", { ...create, ...change });
        assert.ok([400, 403, 409].includes(r.status), await r.text());
      }
      assert.equal((await request(b.id, `incidents/${incident.id}`, "PATCH", {
        ...create, expectedCompanyId: b.id, expectedVersion: 5, status: "open",
      })).status, 404);
    });
    await t.test("historical follow-up survives reassignment without inheriting successor job evidence", async () => {
      const [successor] = await db.insert(dispatchAssignments).values({
        quoteId: q1.id, moverProfileId: b.id, status: "accepted",
        startsAt: new Date(now - 86400000), endsAt: new Date(now - 1000),
      }).returning();
      await db.update(operationalServices).set({ assignmentId: successor.id }).where(eq(operationalServices.id, services[0].id));
      const r = await request(a.id, `incidents/${incident.id}`, "PATCH", { ...create, expectedVersion: 5,
        status: "resolved", reason: "Historical issue resolved after reassignment" });
      assert.equal(r.status, 200, await r.clone().text());
      // Retaining an existing reference does not authorize a new link.
      assert.equal((await request(a.id, "incidents", "POST", create)).status, 400);
      const bv = await (await request(b.id, "quality")).json();
      assert.equal(bv.indicators[0].numerator, 0, "physical completion predating the assignment cannot become successor performance");
      assert.equal(bv.indicators[1].numerator, null, "no successor reports means unknown, not zero incidents");
      const av = await (await request(a.id, "activity")).json();
      assert.ok(av.activity.some((e: any) => e.source === "service"), "original assignment-scoped reports remain visible");
      assert.ok(!JSON.stringify(bv).includes("STAFF INTERNAL"));
    });
    await t.test("missing optional outcomes stay unavailable instead of looking like a perfect record", async () => {
      await pool.query("ALTER TABLE service_physical_completions RENAME TO fixture_absent_completions");
      try {
        const view = await (await request(a.id, "quality")).json();
        assert.equal(view.indicators[0].numerator, null);
        assert.match(view.indicators[0].coverage, /unavailable/);
        assert.equal(view.indicators[1].numerator, null);
      } finally { await pool.query("ALTER TABLE fixture_absent_completions RENAME TO service_physical_completions"); }
    });
    await t.test("selected roles and live authority protect notes, writes and history after session changes", async () => {
      assert.equal((await request(a.id, "quality", "GET", undefined, { "x-user": owner.id, "x-role": "mover" })).status, 403);
      assert.equal((await request(a.id, "quality", "GET", undefined, { "x-role": "client" })).status, 403);
      assert.equal((await request(a.id, "quality", "GET", undefined, { "x-impersonate": "yes", "x-role": "super_admin", "x-user": root.id })).status, 403);
      const readView = await (await request(a.id, "quality", "GET", undefined, { "x-user": reader.id })).json();
      assert.equal(readView.canWrite, false);
      assert.equal((await request(a.id, "incidents", "POST", create, { "x-user": reader.id })).status, 403);
      await db.update(userRoles).set({ isActive: false }).where(eq(userRoles.userId, operator.id));
      assert.equal((await request(a.id, "quality")).status, 403);
      await assert.rejects(readMoverActivity(a.id, { userId: operator.id, role: "operations" }), /permission/);
    });
    await t.test("append-only storage refuses audit erasure", async () => {
      await assert.rejects(pool.query("DELETE FROM mover_incident_events WHERE company_id=$1", [a.id]), /append-only/);
      const rows = await db.select().from(moverIncidentEvents).where(eq(moverIncidentEvents.companyId, a.id));
      assert.equal(rows.length, 6);
    });
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
