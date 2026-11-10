import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { registerPartnerJobsRouter } from "./partnerJobsRouter";
import { registerServiceOperationsRouter } from "./serviceOperationsRouter";
import { registerDispatchRouter } from "./dispatchRouter";
import { registerPartnerTeamRouter } from "./partnerTeamRouter";
import { partnerJobCommand, partnerJobDetail } from "./services/partnerJobs";
import { users, userRoles, adminPermissions, moverProfiles, companies, partnerCompanyMemberships,
  quotes, operationalServices, dispatchAssignments, assignmentVehicles, partnerVehicles,
  serviceTimelineEvents, partnerServiceEvidence, serviceChecklistItems } from "@shared/schema";

test("partner-to-Operations reports are scoped, nonblocking, versioned, private and retry-safe", { timeout: 120_000 }, async () => {
  const ddl = await readFile("migrations/0061_partner_service_evidence.sql", "utf8");
  await pool.query(ddl); await pool.query(ddl);
  const actors: Record<string, string> = {};
  for (const name of ["root", "owner", "partnerAdmin", "dispatcher", "viewer", "fleet", "outsider", "cx"]) {
    const [u] = await db.insert(users).values({ email: `jobs-${name}@example.test`, userType: name === "root" || name === "cx" ? "admin" : "mover", fullName: name }).returning();
    actors[name] = u.id;
    await db.insert(userRoles).values({ userId: u.id, role: name === "root" ? "super_admin" : name === "cx" ? "customer_service" : "mover" });
  }
  await db.insert(adminPermissions).values({ userId: actors.root, isSuperAdmin: true });
  const [p, other] = await db.insert(moverProfiles).values([
    { userId: actors.owner, companyName: "Partner one", onboardingComplete: true, partnerStatus: "active" },
    { userId: actors.outsider, companyName: "Partner two", onboardingComplete: true, partnerStatus: "active" },
  ]).returning();
  await db.insert(companies).values([p, other].map(row => ({ id: row.id, name: row.companyName, classification: "partner", moverProfileId: row.id, ownerUserId: row.userId, isActive: true })));
  const memberships: Record<string, string> = {};
  for (const [name, role] of Object.entries({ owner: "owner", partnerAdmin: "admin", dispatcher: "dispatcher", viewer: "viewer", fleet: "fleet_manager", outsider: "owner" })) {
    const [m] = await db.insert(partnerCompanyMemberships).values({ companyId: name === "outsider" ? other.id : p.id, userId: actors[name], role, status: "active" }).returning();
    memberships[name] = m.id;
  }
  // Membership-only accounts do not need an invented platform partner profile.
  await db.delete(userRoles).where(eq(userRoles.userId, actors.dispatcher));
  await db.update(users).set({ userType: "client" }).where(eq(users.id, actors.dispatcher));
  const snapshot = { quoteNumber: "JOB-001", addresses: { from: "Assigned origin", to: "Assigned destination" },
    timezone: "America/Mexico_City", inventory: [{ name: "Sofa", quantity: 2, cost: "PRIVATE_MARKER" }],
    storage: { storageBranchName: "Storage branch", storageAreaM2: 12, staffNote: "PRIVATE_MARKER" },
    details: { originAccess: "Floor 2, elevator, reserved parking", internal: "PRIVATE_MARKER" },
    ancillaryBreakdown: { lines: [{ name: "Packing", nameEs: "Empaque", quantity: 3, amount: "PRIVATE_MARKER" }] },
    clientNotes: "Protect walls", price: { amount: "PRIVATE_MARKER" }, commercialTerms: { secret: "PRIVATE_MARKER" } };
  const [q] = await db.insert(quotes).values({ userId: actors.viewer, fromAddress: "From", toAddress: "To", homeSize: "small", serviceMode: "general_point_to_point",
    commercialStage: "confirmed", workflowStatus: "closed_won", contactPhone: "PRIVATE_MARKER" }).returning().catch((e: any) => { throw e.cause || e; });
  const [a] = await db.insert(dispatchAssignments).values({ quoteId: q.id, moverProfileId: p.id, status: "accepted",
    startsAt: new Date("2026-11-01T14:00:00Z"), endsAt: new Date("2026-11-01T20:00:00Z"), responseNote: "PRIVATE_MARKER" }).returning();
  const [s] = await db.insert(operationalServices).values({ quoteId: q.id, assignmentId: a.id, stage: "confirmed",
    exceptionReason: "PRIVATE_MARKER", snapshot }).returning();
  const [v] = await db.insert(partnerVehicles).values({ moverProfileId: p.id, name: "Assigned truck" }).returning();
  await db.insert(assignmentVehicles).values({ assignmentId: a.id, vehicleId: v.id });
  const [unpaid] = await db.insert(quotes).values({ homeSize: "small", serviceMode: "general_point_to_point", fromAddress: "Pre-sale", toAddress: "To", commercialStage: "sent" }).returning();
  const [ua] = await db.insert(dispatchAssignments).values({ quoteId: unpaid.id, moverProfileId: p.id, status: "accepted", startsAt: a.startsAt, endsAt: a.endsAt }).returning();
  const [us] = await db.insert(operationalServices).values({ quoteId: unpaid.id, assignmentId: ua.id, snapshot: {} }).returning();
  const [paidNoAssignment] = await db.insert(quotes).values({ homeSize: "small", serviceMode: "general_point_to_point", fromAddress: "Unassigned", toAddress: "To", commercialStage: "confirmed" }).returning();
  const [nas] = await db.insert(operationalServices).values({ quoteId: paidNoAssignment.id, snapshot: {} }).returning();
  const app = express();
  app.use(express.json({ limit: "3mb" }));
  app.use((req, _res, next) => {
    const name = req.header("x-fixture-actor") || "owner";
    (req as any).clerkLocalUserId = actors[name];
    (req as any).session = { activePartnerCompanyId: name === "outsider" ? other.id : p.id };
    next();
  });
  app.use("/api", registerPartnerJobsRouter());
  app.use("/api", registerPartnerTeamRouter());
  app.use("/api", registerDispatchRouter());
  app.use("/api", registerServiceOperationsRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const addr = server.address(); assert.ok(addr && typeof addr !== "string");
  const api = (path: string, actor = "owner", method = "GET", body?: unknown) => fetch(`http://127.0.0.1:${addr.port}/api${path}`,
    { method, headers: { "Content-Type": "application/json", "x-fixture-actor": actor }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const ok = async (r: Response) => { const b = await r.json(); assert.equal(r.status, 200, JSON.stringify(b)); return b; };
  const path = `/partner/services/${s.id}`;
  const admin = `/admin/services/${s.id}/partner-workspace`;
  const detail = () => api(path).then(ok);
  let key = 0;
  const envelope = (job: any) => ({ key: `stable-key-${++key}`, expectedCompanyId: job.companyId, expectedAssignmentId: job.assignmentId, expectedVersion: job.version });
  try {
    // Administrative activation bypasses profile setup only, not live authority.
    await db.update(moverProfiles).set({ onboardingComplete: false, operatingToolsOverride: false }).where(eq(moverProfiles.id, p.id));
    assert.equal((await api("/partner/services")).status, 403);
    const directActor = { userId: actors.owner, companyId: p.id, membershipId: memberships.owner };
    await assert.rejects(partnerJobDetail(s.id, directActor), { status: 403 });
    await db.update(moverProfiles).set({ operatingToolsOverride: true }).where(eq(moverProfiles.id, p.id));
    assert.equal((await partnerJobDetail(s.id, directActor)).id, s.id);
    await db.update(partnerCompanyMemberships).set({ status: "suspended" }).where(eq(partnerCompanyMemberships.id, memberships.owner));
    await assert.rejects(partnerJobDetail(s.id, directActor), { status: 403 });
    await db.update(partnerCompanyMemberships).set({ status: "active" }).where(eq(partnerCompanyMemberships.id, memberships.owner));
    await db.update(moverProfiles).set({ partnerStatus: "suspended" }).where(eq(moverProfiles.id, p.id));
    await assert.rejects(partnerJobDetail(s.id, directActor), { status: 403 });
    await db.update(moverProfiles).set({ partnerStatus: "approved" }).where(eq(moverProfiles.id, p.id));
    await assert.rejects(partnerJobDetail(s.id, directActor), { status: 403 }, "override is effective only while active");
    await db.update(moverProfiles).set({ partnerStatus: "active" }).where(eq(moverProfiles.id, p.id));
    // Keep incomplete setup + override throughout the existing command, revocation,
    // version, payment, reassignment and privacy coverage below.
    const active = await ok(await api("/partner/services"));
    assert.deepEqual(active.jobs.map((j: any) => j.id), [s.id]);
    assert.deepEqual(active.counts, { active: 1, history: 0 });
    assert.equal((await api(`/partner/services/${us.id}`)).status, 404);
    assert.equal((await api(`/partner/services/${nas.id}`)).status, 404);
    assert.equal((await api(path, "outsider")).status, 404);
    let job = await detail();
    assert.equal(job.folio, s.serviceNumber);
    assert.match(job.folio, /^USG-\d{6,}$/);
    assert.notEqual(job.folio, snapshot.quoteNumber, "A quote is not a move folio");
    assert.equal(job.stage, "confirmed");
    assert.equal(job.timezone, "America/Mexico_City");
    assert.equal(job.scope.access.originAccess, snapshot.details.originAccess);
    assert.equal(job.scope.ancillaries[0].quantity, 3);
    assert.ok(!JSON.stringify(job).includes("PRIVATE_MARKER"));
    const proposal = await ok(await api(`/partner/dispatch/assignments/${a.id}`));
    assert.ok(!("priceProposalAmount" in proposal.quote));
    assert.ok(!("responseNote" in proposal));
    await db.insert(serviceTimelineEvents).values({ serviceId: s.id, type: "service.stage_changed", actorId: actors.root,
      fromStage: "confirmed", toStage: "on_hold", note: "PRIVATE_MARKER", metadata: { financial: "PRIVATE_MARKER" } });
    const lifecycle = (await detail()).events.find((e: any) => e.type === "lifecycle");
    assert.equal(lifecycle.toStage, "on_hold"); assert.equal(lifecycle.note, undefined);
    const config = { ...envelope(job), command: "configure", checks: [{ key: "vehicle", titleEs: "Vehículo", titleEn: "Vehicle",
      description: "Confirm truck", applicability: "Before service", owner: "partner", state: "active" }] };
    assert.equal((await api(admin + "/commands", "cx", "POST", config)).status, 403);
    const configured = await ok(await api(admin + "/commands", "root", "POST", config));
    job = await detail();
    assert.equal(configured.serviceVersion, job.version);
    const check = { ...envelope(job), command: "check", checkKey: "vehicle", state: "not_applicable", note: "Documented exception", evidenceIds: [] };
    for (const who of ["viewer", "fleet"]) assert.equal((await api(path + "/commands", who, "POST", check)).status, 403);
    assert.equal((await api(path + "/commands", "outsider", "POST", { ...check, expectedCompanyId: other.id })).status, 404);
    assert.equal((await api(path + "/commands", "owner", "POST", { ...check, checkKey: "pricing_payment" })).status, 409);
    const checks = await Promise.all([api(path + "/commands", "dispatcher", "POST", check), api(path + "/commands", "dispatcher", "POST", check)]).then(rs => Promise.all(rs.map(ok)));
    assert.equal(checks[0].id, checks[1].id);
    assert.equal((await api(path + "/commands", "dispatcher", "POST", { ...check, note: "Changed payload" })).status, 409);
    assert.equal((await api(path + "/commands", "owner", "POST", { ...check, key: "different-old-version" })).status, 409);
    job = await detail();
    const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: "red" } }).png().toBuffer();
    const upload = { ...envelope(job), fileName: "../../private.png", contentBase64: image.toString("base64") };
    assert.equal((await api(path + "/evidence", "viewer", "POST", upload)).status, 403);
    assert.equal((await api(path + "/evidence", "owner", "POST", { ...upload, contentBase64: Buffer.from("<svg/>").toString("base64") })).status, 400);
    const evidence = await ok(await api(path + "/evidence", "owner", "POST", upload));
    assert.equal((await ok(await api(path + "/evidence", "owner", "POST", upload))).id, evidence.id);
    assert.equal((await api(path + `/evidence/${evidence.id}`, "viewer")).status, 404);
    assert.equal((await api(admin + `/evidence/${evidence.id}`, "root")).status, 404);
    const report = { ...envelope(job), command: "report", kind: "completion", occurredAt: "2026-01-01T14:00:00Z",
      note: "Physical work reported, not confirmed", evidenceIds: [evidence.id] };
    const completion = await ok(await api(path + "/commands", "owner", "POST", report));
    assert.equal((await ok(await api(path + "/commands", "owner", "POST", report))).id, completion.id);
    const download = await api(path + `/evidence/${evidence.id}`, "viewer");
    assert.equal(download.status, 200); assert.equal(download.headers.get("content-type"), "image/jpeg");
    assert.ok(download.headers.get("content-disposition")?.startsWith("attachment;"));
    assert.equal(download.headers.get("cache-control"), "no-store");
    assert.equal((await api(path + `/evidence/${evidence.id}`, "outsider")).status, 404);
    job = await detail();
    assert.equal(completion.serviceVersion, job.version);
    assert.equal(job.events.find((e: any) => e.id === completion.id).reviewState, "pending");
    const review = { ...envelope(job), command: "review", reportId: completion.id, decision: "acknowledged", note: "Received only; no stage command" };
    await ok(await api(admin + "/commands", "root", "POST", review));
    assert.equal((await ok(await api(admin + "/commands", "root", "POST", review))).type, "review");
    const sharedTimeline = await ok(await api(`/admin/services/${s.id}/timeline`, "root"));
    assert.ok(sharedTimeline.timeline.some((e: any) => e.id === completion.id));
    assert.equal((await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, s.id) }))?.stage, "confirmed");
    assert.equal((await db.select().from(serviceChecklistItems).where(eq(serviceChecklistItems.serviceId, s.id))).length, 0);
    assert.equal((await api("/partner/company/team", "dispatcher")).status, 200, "membership-only account retains company read access");
    // Profile revocation is independent from otherwise-active owner/admin
    // memberships, and must survive stale preflight authorization.
    job = await detail();
    const timelineBeforeRevocation = job.events.length;
    for (const name of ["owner", "partnerAdmin"]) {
      await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, actors[name]), eq(userRoles.role, "mover")));
      assert.equal((await db.query.partnerCompanyMemberships.findFirst({ where: eq(partnerCompanyMemberships.id, memberships[name]) }))?.status, "active");
      for (const url of ["/partner/services", path, path + `/evidence/${evidence.id}`, "/partner/company/team"]) {
        assert.equal((await api(url, name)).status, 403, `${name} cannot read ${url} after profile revocation`);
      }
      assert.equal((await api(path + "/commands", name, "POST", { ...envelope(job), command: "report", kind: "arrival", occurredAt: "2026-01-01T12:30:00Z", note: "Revoked" })).status, 403);
      assert.equal((await api(path + "/evidence", name, "POST", { ...upload, ...envelope(job) })).status, 403);
      assert.equal((await api("/partner/company/invitations", name, "POST", { expectedCompanyId: p.id, email: "revoked@example.test", role: "admin" })).status, 403);
      const actor = { userId: actors[name], companyId: p.id, membershipId: memberships[name] };
      await assert.rejects(partnerJobDetail(s.id, actor), (error: any) => error.status === 403);
      await assert.rejects(partnerJobCommand(s.id, { ...envelope(job), command: "report", kind: "arrival", occurredAt: "2026-01-01T12:30:00Z", note: "Stale preflight authority" }, actor), (error: any) => error.status === 403);
      await db.update(userRoles).set({ isActive: true }).where(and(eq(userRoles.userId, actors[name]), eq(userRoles.role, "mover")));
    }
    assert.equal((await detail()).events.length, timelineBeforeRevocation, "revoked writes leave no events");
    let roleLocked!: () => void, releaseRole!: () => void;
    const roleReady = new Promise<void>(resolve => { roleLocked = resolve; });
    const roleGate = new Promise<void>(resolve => { releaseRole = resolve; });
    const revokingProfile = db.transaction(async tx => {
      await tx.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, actors.partnerAdmin), eq(userRoles.role, "mover")));
      roleLocked(); await roleGate;
    });
    await roleReady;
    try {
      let settled = false;
      const concurrentReport = api(path + "/commands", "partnerAdmin", "POST", {
        ...envelope(job), command: "report", kind: "arrival", occurredAt: "2026-01-01T12:30:00Z", note: "Racing profile revocation",
      }).then(response => { settled = true; return response; });
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.equal(settled, false, "command waits for the profile-role revocation transaction");
      releaseRole(); await revokingProfile;
      assert.equal((await concurrentReport).status, 403);
    } finally { releaseRole(); await revokingProfile; }
    await db.update(userRoles).set({ isActive: true }).where(and(eq(userRoles.userId, actors.partnerAdmin), eq(userRoles.role, "mover")));
    assert.equal((await detail()).events.length, timelineBeforeRevocation);
    job = await detail();
    assert.equal(job.events.find((e: any) => e.id === completion.id).reviewState, "acknowledged");
    const readiness = await ok(await api(path + "/commands", "owner", "POST", { ...envelope(job), command: "report", kind: "readiness",
      occurredAt: "2026-01-01T13:00:00Z", note: "Submitted only", evidenceIds: [] }));
    // Material changes invalidate evidence without deleting it or approvals.
    await db.update(partnerVehicles).set({ name: "Replacement truck", updatedAt: new Date() }).where(eq(partnerVehicles.id, v.id));
    job = await detail();
    assert.equal(job.events.find((e: any) => e.id === readiness.id).stale, true);
    assert.equal((await api(admin + "/commands", "root", "POST", { ...envelope(job), command: "review", reportId: readiness.id, decision: "acknowledged", note: "Unsafe stale ack" })).status, 409);
    await ok(await api(admin + "/commands", "root", "POST", { ...envelope(job), command: "review", reportId: readiness.id, decision: "rejected", note: "Reconfirm replacement truck" }));
    job = await detail();
    assert.equal((await api(path + "/commands", "owner", "POST", { ...envelope(job), command: "report", kind: "departure", occurredAt: "2999-01-01T00:00:00Z", note: "Future", evidenceIds: [] })).status, 400);
    const incident = await ok(await api(path + "/commands", "owner", "POST", { ...envelope(job), command: "report", kind: "incident", category: "access", occurredAt: "2026-01-01T12:00:00Z", note: "Earlier access issue", evidenceIds: [] }));
    job = await detail();
    await ok(await api(admin + "/commands", "root", "POST", { ...envelope(job), command: "review", reportId: incident.id, decision: "resolved", note: "Operational access addressed, not CX closure" }));
    job = await detail();
    await ok(await api(path + "/commands", "owner", "POST", { ...envelope(job), command: "report", kind: "correction", correctsId: incident.id, occurredAt: "2026-01-01T12:15:00Z", note: "Correction retained", evidenceIds: [] }));
    // Concurrent reassignment is serialized with reporting on the same quote.
    job = await detail();
    const [replacement] = await db.insert(dispatchAssignments).values({ quoteId: q.id, moverProfileId: other.id,
      status: "accepted", startsAt: a.startsAt, endsAt: a.endsAt }).returning();
    let reassignUnlock!: () => void; let reassignLocked!: () => void;
    const reassigned = new Promise<void>(r => { reassignLocked = r; });
    const reassignHold = new Promise<void>(r => { reassignUnlock = r; });
    const reassign = db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + q.id}, 0))`);
      await tx.update(operationalServices).set({ assignmentId: replacement.id }).where(eq(operationalServices.id, s.id));
      reassignLocked(); await reassignHold;
    });
    await reassigned;
    const oldPartnerCommand = api(path + "/commands", "owner", "POST", { ...envelope(job), command: "report", kind: "arrival", occurredAt: "2026-01-01T10:00:00Z", note: "Stale assignment tab", evidenceIds: [] });
    reassignUnlock(); await reassign;
    assert.equal((await oldPartnerCommand).status, 404);
    assert.equal((await api(path + `/evidence/${evidence.id}`)).status, 404);
    assert.equal((await api(`/partner/dispatch/assignments/${a.id}`)).status, 404);
    await db.update(operationalServices).set({ assignmentId: a.id }).where(eq(operationalServices.id, s.id));
    const reportCount = (await detail()).events.length;
    // Revocation in flight: locked membership update must finish before report
    // authorization, so old tabs cannot commit with a revoked membership.
    let unlock!: () => void; let locked!: () => void;
    const ready = new Promise<void>(r => { locked = r; });
    const hold = new Promise<void>(r => { unlock = r; });
    const revoke = db.transaction(async tx => {
      await tx.update(partnerCompanyMemberships).set({ status: "revoked" }).where(eq(partnerCompanyMemberships.id, memberships.owner));
      locked(); await hold;
    });
    await ready;
    const pending = api(path + "/commands", "owner", "POST", { ...envelope(job), command: "report", kind: "arrival", occurredAt: "2026-01-01T11:00:00Z", note: "No longer authorized", evidenceIds: [] });
    unlock(); await revoke;
    assert.equal((await pending).status, 403);
    assert.equal((await api(path, "owner")).status, 403);
    assert.equal((await ok(await api(path, "dispatcher"))).events.length, reportCount);
    await db.update(partnerCompanyMemberships).set({ status: "active" }).where(eq(partnerCompanyMemberships.id, memberships.owner));
    await db.update(companies).set({ isActive: false }).where(eq(companies.id, p.id));
    assert.equal((await api(path)).status, 403);
    await db.update(companies).set({ isActive: true }).where(eq(companies.id, p.id));
    job = await detail();
    // A cancellation racing an already-open form wins at the shared quote lock.
    let release!: () => void; let cancelLocked!: () => void;
    const cancelling = new Promise<void>(r => { cancelLocked = r; });
    const cancelHold = new Promise<void>(r => { release = r; });
    const cancel = db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + q.id}, 0))`);
      await tx.update(operationalServices).set({ stage: "cancelled" }).where(eq(operationalServices.id, s.id));
      await tx.update(dispatchAssignments).set({ status: "cancelled" }).where(eq(dispatchAssignments.id, a.id));
      cancelLocked(); await cancelHold;
    });
    await cancelling;
    const afterCancel = api(path + "/commands", "owner", "POST", { ...envelope(job), command: "report", kind: "arrival", occurredAt: "2026-01-01T10:00:00Z", note: "Old form", evidenceIds: [] });
    release(); await cancel; assert.equal((await afterCancel).status, 409);
    const history = await ok(await api("/partner/services?view=history"));
    assert.deepEqual(history.counts, { active: 0, history: 1 });
    assert.equal((await detail()).scope, undefined);
    assert.equal((await api(path + "/evidence", "owner", "POST", upload)).status, 409);
    // Replacement retires every previous company read, report and evidence URL.
    await db.update(operationalServices).set({ assignmentId: replacement.id }).where(eq(operationalServices.id, s.id));
    assert.equal((await api(path)).status, 404);
    assert.equal((await api(path + `/evidence/${evidence.id}`)).status, 404);
    assert.equal((await ok(await api("/partner/services"))).counts.history, 0);
    assert.equal((await ok(await api(path, "outsider"))).events.length, 0);
    assert.equal((await db.select().from(partnerServiceEvidence).where(eq(partnerServiceEvidence.serviceId, s.id))).length, 1);
    assert.ok((await db.select().from(serviceTimelineEvents).where(and(eq(serviceTimelineEvents.serviceId, s.id), eq(serviceTimelineEvents.type, "partner_job.report")))).length >= 4);
  } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
});
