import { randomUUID } from "node:crypto";
import { and, desc, eq, getTableColumns, getTableName, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { getPlatformAdminAccess } from "../authMiddleware";
import { incidentInput, incidentUpdate, type MoverQualityView, type QualityEvent, type QualityIncident } from "@shared/moverQuality";
import { moverIncidentEvents, moverProfiles, users, userRoles, adminPermissions, platformRoles, platformRoleModules,
  moverLifecycleEvents, partnerStatusHistory, moverDocumentWaiverEvents, partnerDocuments, partnerDocumentEvents,
  personnelEvents, vehicleScheduleEvents, partnerVehicles, partnerCrews, activityLogs, sourcingCommands,
  sourcingCommitments, dispatchAssignments, operationalServices, serviceTimelineEvents, servicePhysicalCompletions,
  quoteInvitations, quoteBids } from "@shared/schema";
import type { MoverActor } from "./moverLifecycle";

export class MoverQualityError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
const fail = (message: string, status = 409): never => { throw new MoverQualityError(message, status); };
const iso = (value: any) => new Date(value).toISOString();

/** Lock live identity/authority through the entire read or write. Company
 * membership, customer identity and a previously cached admin role grant nothing. */
async function authority(tx: any, actor: MoverActor, write = false) {
  if (actor.impersonating) fail("Internal non-impersonating staff required", 403);
  const [user] = await tx.select().from(users).where(eq(users.id, actor.userId)).for("share");
  if (!user?.isActive) fail("Active staff required", 403);
  const roles = await tx.select().from(userRoles).where(eq(userRoles.userId, actor.userId)).for("share");
  const slugs = roles.filter((r: any) => r.isActive).map((r: any) => r.role);
  if (slugs.length) {
    const definitions = await tx.select().from(platformRoles).where(inArray(platformRoles.slug, slugs)).for("share");
    if (definitions.length) await tx.select().from(platformRoleModules)
      .where(inArray(platformRoleModules.roleId, definitions.map((d: any) => d.id))).for("share");
  }
  const [legacy] = await tx.select().from(adminPermissions).where(eq(adminPermissions.userId, actor.userId)).for("share");
  const access = await getPlatformAdminAccess(actor.userId, actor.role);
  const p = access.effectivePermissions;
  if (!access.activePlatformRole || !(p.includes("*") || p.includes("module:companies")))
    fail("Company staff permission required", 403);
  const canWrite = p.includes("*") || legacy?.canManageMovers === true;
  if (write && !canWrite) fail("Mover management permission required", 403);
  return canWrite;
}
async function company(tx: any, id: string) {
  const [row] = await tx.select({ id: moverProfiles.id }).from(moverProfiles).where(eq(moverProfiles.id, id)).for("share");
  if (!row) fail("Mover not found", 404);
}
async function ready(tx: any, tables: any[]) {
  for (const table of tables) {
    const result = await tx.execute(sql`select column_name from information_schema.columns
      where table_schema='public' and table_name=${getTableName(table)}`);
    const columns = new Set(result.rows.map((r: any) => r.column_name));
    if (!Object.values(getTableColumns(table)).every((c: any) => columns.has(c.name))) return false;
  }
  return true;
}
async function incidentReady(tx: any) {
  if (!await ready(tx, [moverIncidentEvents])) return false;
  const result = await tx.execute(sql`select 1 from pg_trigger t join pg_class c on c.oid=t.tgrelid
    join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    and c.relname='mover_incident_events' and t.tgname='mover_incident_retain' and t.tgenabled='O' and not t.tgisinternal`);
  return result.rows.length > 0;
}
function incidentState(snapshot: any): NonNullable<QualityEvent["incidentState"]> {
  return { title: String(snapshot.title).slice(0, 160), status: snapshot.status,
    assigneeId: snapshot.assigneeId || null, serviceId: snapshot.serviceId || null,
    vehicleId: snapshot.vehicleId || null, personnelId: snapshot.personnelId || null };
}
function event(companyId: string, source: string, r: any, action: string, actorId: string | null, reason: string | null, at = r.createdAt): QualityEvent {
  return { id: `${source}:${r.id}`, source, sourceId: r.id, action, actorId, actorName: r.actorName || null,
    recordedAt: iso(at), reason,
    ...(source === "incident" ? { version: r.version, incidentState: incidentState(r.snapshot) } : {}),
    href: `/api/admin/operations/partners/${encodeURIComponent(companyId)}/activity/${source}/${encodeURIComponent(r.id)}` };
}
async function incidentRows(tx: any, id: string) {
  return tx.select().from(moverIncidentEvents).where(eq(moverIncidentEvents.companyId, id))
    .orderBy(desc(moverIncidentEvents.version), desc(moverIncidentEvents.createdAt));
}
function incidents(id: string, rows: any[]): QualityIncident[] {
  const groups = new Map<string, any[]>();
  for (const row of rows) groups.set(row.incidentId, [...(groups.get(row.incidentId) || []), row]);
  return [...groups.values()].map(history => {
    history.sort((a, b) => b.version - a.version);
    const current = history[0];
    return { ...incidentState(current.snapshot), expectedCompanyId: id, id: current.incidentId, companyId: id,
      version: current.version, reason: current.reason, createdAt: iso(history.at(-1).createdAt), updatedAt: iso(current.createdAt),
      history: history.map(r => event(id, "incident", r, r.action, r.actorId, r.reason)) };
  });
}
async function resources(tx: any, id: string) {
  const services = await ready(tx, [operationalServices, dispatchAssignments]) ? await tx.select({ id: operationalServices.id })
    .from(operationalServices).innerJoin(dispatchAssignments, eq(dispatchAssignments.id, operationalServices.assignmentId))
    .where(eq(dispatchAssignments.moverProfileId, id)) : [];
  return { services,
    vehicles: await tx.select({ id: partnerVehicles.id, name: partnerVehicles.name }).from(partnerVehicles).where(eq(partnerVehicles.moverProfileId, id)),
    personnel: await tx.select({ id: partnerCrews.id, name: partnerCrews.name }).from(partnerCrews).where(eq(partnerCrews.moverProfileId, id)) };
}
async function eligibleAssignees(tx: any) {
  const candidates = await tx.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.isActive, true));
  const eligible = [];
  for (const c of candidates) {
    const [legacy] = await tx.select().from(adminPermissions).where(eq(adminPermissions.userId, c.id));
    if (await assigneeRole(c.id, legacy?.canManageMovers === true)) eligible.push(c);
  }
  return eligible;
}
async function assigneeRole(userId: string, legacyManagement: boolean) {
  const available = await getPlatformAdminAccess(userId);
  for (const role of available.platformRoles) {
    const access = await getPlatformAdminAccess(userId, role);
    if (access.effectivePermissions.includes("*") ||
      legacyManagement && access.effectivePermissions.includes("module:companies")) return role;
  }
  return null;
}

/** Read-only union of explicit projections. Never expose arbitrary metadata,
 * employee profile notes, customer snapshots, contact data or financial terms. */
async function activity(tx: any, id: string) {
  const result: QualityEvent[] = [], sources: MoverQualityView["sources"] = [];
  const documentAuditIds = new Set<string>();
  async function source(name: string, tables: any[], load: () => Promise<void>) {
    const available = await ready(tx, tables);
    sources.push({ source: name, available });
    if (available) await load();
  }
  await source("lifecycle", [moverLifecycleEvents], async () => {
    for (const r of await tx.select().from(moverLifecycleEvents).where(eq(moverLifecycleEvents.moverProfileId, id)))
      result.push(event(id, "lifecycle", r, `${r.action}: ${r.fromState} → ${r.toState}`, r.actorId, r.reason));
  });
  await source("legacy_lifecycle", [partnerStatusHistory], async () => {
    for (const r of await tx.select().from(partnerStatusHistory).where(eq(partnerStatusHistory.moverProfileId, id)))
      result.push(event(id, "legacy_lifecycle", r, `${r.fromStatus || "unknown"} → ${r.toStatus}`, r.actorId, r.note));
  });
  await source("waiver", [moverDocumentWaiverEvents], async () => {
    for (const r of await tx.select().from(moverDocumentWaiverEvents).where(eq(moverDocumentWaiverEvents.moverProfileId, id)))
      result.push(event(id, "waiver", r, `${r.action}: ${r.documentTypeId}`, r.actorId, r.reason));
  });
  await source("document", [partnerDocuments, partnerDocumentEvents], async () => {
    const rows = await tx.select({ r: partnerDocumentEvents }).from(partnerDocumentEvents)
      .innerJoin(partnerDocuments, eq(partnerDocuments.id, partnerDocumentEvents.documentId))
      .where(and(eq(partnerDocuments.moverProfileId, id), eq(partnerDocuments.handlingMode, "review")));
    for (const { r } of rows) {
      documentAuditIds.add(r.documentId);
      result.push(event(id, "document", r, `${r.action}: ${r.documentId}`, r.actorId, r.note));
    }
  });
  await source("legacy_document", [partnerDocuments], async () => {
    const rows = await tx.select({ id: partnerDocuments.id, uploadedAt: partnerDocuments.uploadedAt,
      uploadedBy: partnerDocuments.uploadedBy, reviewedAt: partnerDocuments.reviewedAt,
      reviewerId: partnerDocuments.reviewerId, reviewNote: partnerDocuments.reviewNote }).from(partnerDocuments)
      .where(and(eq(partnerDocuments.moverProfileId, id), eq(partnerDocuments.handlingMode, "review")));
    for (const r of rows) {
      if (documentAuditIds.has(r.id)) continue;
      result.push(event(id, "legacy_document", r, "Legacy upload recorded; full decision history unavailable", r.uploadedBy, null, r.uploadedAt));
      if (r.reviewedAt) result.push(event(id, "legacy_document_review", r,
        "Legacy review recorded; full decision history unavailable", r.reviewerId, r.reviewNote, r.reviewedAt));
    }
  });
  await source("personnel", [personnelEvents], async () => {
    for (const r of await tx.select().from(personnelEvents).where(eq(personnelEvents.companyId, id)))
      result.push(event(id, "personnel", r, `${r.action}: ${r.crewId || r.assignmentId || ""}`, r.actorId, null));
  });
  await source("vehicle", [vehicleScheduleEvents, partnerVehicles], async () => {
    const rows = await tx.select({ r: vehicleScheduleEvents }).from(vehicleScheduleEvents)
      .innerJoin(partnerVehicles, eq(partnerVehicles.id, vehicleScheduleEvents.vehicleId)).where(eq(partnerVehicles.moverProfileId, id));
    for (const { r } of rows) result.push(event(id, "vehicle", r, `${r.kind}: ${r.vehicleId}`, null, null));
  });
  await source("company", [activityLogs], async () => {
    const rows = await tx.select({ id: activityLogs.id, action: activityLogs.action, userId: activityLogs.userId, createdAt: activityLogs.createdAt })
      .from(activityLogs).where(and(eq(activityLogs.companyId, id),
        inArray(activityLogs.action, ["partner.participation_changed", "company.profile_updated", "partner.vehicle_created", "partner.vehicle_updated"])));
    for (const r of rows) result.push(event(id, "company", r, r.action, r.userId, null));
  });
  await source("sourcing", [sourcingCommitments], async () => {
    for (const r of await tx.select().from(sourcingCommitments).where(eq(sourcingCommitments.moverProfileId, id))) {
      result.push(event(id, "sourcing", r, `${r.method}: selection recorded`, r.selectedBy, r.reason));
      if (r.respondedAt) result.push(event(id, "sourcing_response", r, "Response recorded", r.respondedBy, r.responseNote, r.respondedAt));
    }
  });
  await source("sourcing_command", [sourcingCommands], async () => {
    for (const r of await tx.select().from(sourcingCommands).where(eq(sourcingCommands.companyId, id)))
      result.push(event(id, "sourcing_command", r, r.kind, r.actorId, null));
  });
  await source("invitation", [quoteInvitations], async () => {
    for (const r of await tx.select().from(quoteInvitations).where(eq(quoteInvitations.moverProfileId, id)))
      result.push(event(id, "invitation", r, "Invitation created", r.invitedBy, null));
  });
  await source("bid", [quoteBids], async () => {
    for (const r of await tx.select().from(quoteBids).where(eq(quoteBids.moverProfileId, id)))
      result.push(event(id, "bid", r, "Bid created (current state is not a historical decision)", null, null));
  });
  await source("assignment", [dispatchAssignments], async () => {
    for (const r of await tx.select().from(dispatchAssignments).where(eq(dispatchAssignments.moverProfileId, id)))
      result.push(event(id, "assignment", r, "Assignment created", r.proposedBy, null));
  });
  await source("service", [serviceTimelineEvents, operationalServices, dispatchAssignments], async () => {
    const rows = await tx.select({ r: serviceTimelineEvents, assignmentId: dispatchAssignments.id }).from(serviceTimelineEvents)
      .innerJoin(operationalServices, eq(operationalServices.id, serviceTimelineEvents.serviceId))
      .innerJoin(dispatchAssignments, and(eq(dispatchAssignments.quoteId, operationalServices.quoteId),
        sql`((${serviceTimelineEvents.metadata}->>'assignmentId' = ${dispatchAssignments.id}
          and ${serviceTimelineEvents.metadata}->>'companyId' = ${id})
          or (${serviceTimelineEvents.metadata}->>'assignmentId' is null
            and ${dispatchAssignments.id} = ${operationalServices.assignmentId}
            and ${serviceTimelineEvents.createdAt} >= ${dispatchAssignments.createdAt}))`))
      .where(eq(dispatchAssignments.moverProfileId, id));
    for (const { r, assignmentId } of rows) {
      const m = r.metadata as any;
      // Historical partner events belong to the recorded assignment, never its successor.
      if (r.type.startsWith("partner_job.") && (m?.companyId !== id || m?.assignmentId !== assignmentId)) continue;
      result.push(event(id, "service", r, `${r.type}: ${r.serviceId}`, r.actorId, null));
    }
  });
  await source("incident", [moverIncidentEvents], async () => {
    for (const r of await incidentRows(tx, id)) result.push(event(id, "incident", r, r.action, r.actorId, r.reason));
  });
  result.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt) || a.id.localeCompare(b.id));
  return { companyId: id, activity: result, sources };
}
export async function readMoverActivity(id: string, actor: MoverActor) {
  return db.transaction(async tx => {
    await authority(tx, actor); await company(tx, id);
    return activity(tx, id);
  });
}

export async function readMoverQuality(id: string, actor: MoverActor): Promise<MoverQualityView> {
  return db.transaction(async tx => {
    const canWrite = await authority(tx, actor); await company(tx, id);
    const to = new Date(), from = new Date(to.getTime() - 90 * 86400000);
    const available = await incidentReady(tx);
    const view = await activity(tx, id);
    const resource = await resources(tx, id);
    const outcomesAvailable = await ready(tx, [operationalServices, dispatchAssignments, servicePhysicalCompletions, serviceTimelineEvents]);
    let denominator = 0, completion: number | null = null, reports: number | null = null, covered = 0;
    if (outcomesAvailable) {
      // A scheduled-window cohort, not a count of partner self-reports. Missing
      // completion evidence stays unknown and is never inferred from a legacy stage.
      const rows = await tx.select({ service: { id: operationalServices.id, quoteId: operationalServices.quoteId },
        assignment: { id: dispatchAssignments.id, createdAt: dispatchAssignments.createdAt } })
        .from(operationalServices).innerJoin(dispatchAssignments, eq(dispatchAssignments.id, operationalServices.assignmentId))
        .where(and(eq(dispatchAssignments.moverProfileId, id), inArray(dispatchAssignments.status, ["accepted", "cancelled"]), sql`${dispatchAssignments.endsAt} >= ${from}`,
          sql`${dispatchAssignments.endsAt} <= ${to}`));
      denominator = rows.length; completion = 0; reports = 0;
      for (const { service, assignment } of rows) {
        const [physical] = await tx.select().from(servicePhysicalCompletions).where(and(
          eq(servicePhysicalCompletions.serviceId, service.id), eq(servicePhysicalCompletions.quoteId, service.quoteId)));
        if (physical?.actorId && physical.evidenceReference?.trim() &&
          +physical.completedAt >= +assignment.createdAt && +physical.completedAt <= +to) completion++;
        const events = await tx.select().from(serviceTimelineEvents).where(eq(serviceTimelineEvents.serviceId, service.id));
        const owned = events.filter((r: any) => {
          const m = r.metadata;
          return m?.companyId === id && m?.assignmentId === assignment.id && r.type === "partner_job.report";
        });
        if (owned.length) covered++;
        if (owned.some((r: any) => r.metadata.kind === "incident")) reports++;
      }
      if (!denominator) completion = null;
      if (!covered) reports = null;
    }
    return { canWrite: canWrite && available, incidentsAvailable: available,
      incidents: available ? incidents(id, await incidentRows(tx, id)) : [],
      assignees: canWrite ? await eligibleAssignees(tx) : [], resources: resource,
      window: { from: from.toISOString(), to: to.toISOString(), basis: "UTC; services whose current linked assignment scheduled end falls within the last 90 days. Historical assignment changes are not reconstructed into performance." },
      indicators: [
        { key: "recorded_completion", numerator: completion, denominator,
          definition: "Services with a linked physical-completion record, actor and evidence reference dated after assignment creation / all linked accepted or historical cancelled assignments in the scheduled-end cohort. Not a satisfaction or on-time score.",
          coverage: outcomesAvailable ? `${completion ?? 0}/${denominator} with recorded completion evidence; missing evidence is unknown, not failure.` : "Outcome evidence source unavailable; denominator not established." },
        { key: "reported_incident_services", numerator: reports, denominator,
          definition: "Distinct cohort services with at least one partner incident report for this exact company/assignment / all linked cohort services with accepted or historical cancelled assignments. Reports are not adjudicated faults.",
          coverage: outcomesAvailable ? `${covered}/${denominator} have any partner report. No report does not prove no incidents; internal issues counted separately.` : "Report evidence source unavailable; denominator not established." },
        { key: "punctuality_satisfaction", numerator: null, denominator: 0,
          definition: "Not configured: no approved appointment-versus-arrival or customer satisfaction evidence basis.",
          coverage: "Unsupported; no rating, weights, penalties or zero-incident claim." },
      ], ...view };
  });
}

export async function saveMoverIncident(id: string, incidentId: string | null, raw: unknown, actor: MoverActor) {
  const body = incidentId ? incidentUpdate.parse(raw) : incidentInput.parse(raw);
  if (body.expectedCompanyId !== id) fail("Mover context changed");
  return db.transaction(async tx => {
    await authority(tx, actor, true);
    if (!await incidentReady(tx)) fail("Incident audit storage or retention guard unavailable");
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"mover-incident:" + id}, 0))`);
    await company(tx, id);
    let previous: any;
    if (incidentId) {
      [previous] = await tx.select().from(moverIncidentEvents).where(and(eq(moverIncidentEvents.companyId, id),
        eq(moverIncidentEvents.incidentId, incidentId))).orderBy(desc(moverIncidentEvents.version)).limit(1);
      if (!previous) fail("Incident not found", 404);
      if (previous.version !== (body as any).expectedVersion) fail("Incident changed. Reload and reconfirm.");
    }
    for (const [key, table] of [["vehicleId", partnerVehicles], ["personnelId", partnerCrews]] as const) {
      if (!body[key] || previous?.snapshot?.[key] === body[key]) continue;
      const [r] = await tx.select({ id: table.id }).from(table)
        .where(and(eq(table.id, body[key]!), eq(table.moverProfileId, id))).for("share");
      if (!r) fail("Resource does not belong to this Mover", 400);
    }
    // Keep an already-authorized historical reference when a service is later
    // reassigned. It grants no access to the successor's customer/job details.
    if (body.serviceId && previous?.snapshot?.serviceId !== body.serviceId) {
      const [s] = await tx.select().from(operationalServices).where(eq(operationalServices.id, body.serviceId)).for("share");
      const [a] = s?.assignmentId ? await tx.select().from(dispatchAssignments).where(and(
        eq(dispatchAssignments.id, s.assignmentId), eq(dispatchAssignments.moverProfileId, id))).for("share") : [];
      if (!a) fail("Service does not belong to this Mover", 400);
    }
    if (body.assigneeId && previous?.snapshot?.assigneeId !== body.assigneeId) {
      // Validate and lock current staff authority, not a membership or retained user.
      const [legacy] = await tx.select().from(adminPermissions).where(eq(adminPermissions.userId, body.assigneeId)).for("share");
      const role = await assigneeRole(body.assigneeId, legacy?.canManageMovers === true);
      if (!role) fail("Eligible internal staff assignee required", 400);
      await authority(tx, { userId: body.assigneeId, role }, true);
    }
    const version = (previous?.version || 0) + 1;
    const status = "status" in body ? body.status : "open";
    const action = !previous ? "created" : status === previous.snapshot.status ? "updated" :
      status === "resolved" ? "resolved" : previous.snapshot.status === "resolved" ? "reopened" : "status_changed";
    const snapshot = { title: body.title, assigneeId: body.assigneeId, serviceId: body.serviceId,
      vehicleId: body.vehicleId, personnelId: body.personnelId, status };
    const [r] = await tx.insert(moverIncidentEvents).values({ companyId: id, incidentId: incidentId || randomUUID(),
      version, actorId: actor.userId, action, reason: body.reason, snapshot }).returning();
    return { id: r.incidentId, companyId: id, version, status };
  });
}
