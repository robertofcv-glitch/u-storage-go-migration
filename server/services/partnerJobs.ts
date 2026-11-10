import { appointmentDisplay } from "@shared/quoteDateDisplay";
import { serviceReference } from "@shared/serviceIdentity";
import { companyOperationalAccess } from "@shared/companyOperationalAccess";
import { assertCompanyCommand } from "../companyCommandAuthority";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { db } from "../db";
import { companyPermission, hasRevokedPartnerProfile } from "../companyAuthorization";
import { getPlatformAdminAccess } from "../authMiddleware";
import { PLATFORM_CAPABILITIES as C, canReadServices, hasPlatformPermission } from "@shared/platformAdmin";
import { serviceLifecycleForRecord } from "@shared/serviceLifecycle";
import { PARTNER_JOB_POLICY, terminalPartnerJob, partnerCommandSchema, operationsPartnerCommandSchema, type PartnerEvent, type PartnerJob } from "@shared/partnerJobs";
import { companies, moverProfiles, partnerCompanyMemberships, operationalServices, dispatchAssignments,
  quotes, assignmentVehicles, partnerVehicles, assignmentCrews, partnerCrews, crewAssignmentReservations,
  assignmentReservations, serviceTimelineEvents, partnerServiceEvidence, users, userRoles,
  adminPermissions, platformRoles, platformRoleModules } from "@shared/schema";

export class PartnerJobError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
export type PartnerJobActor = { userId: string; companyId?: string; membershipId?: string; adminRole?: string | null; internal?: boolean };
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const string = (v: unknown): string | null => typeof v === "string" ? v.slice(0, 2000) : null;
const number = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v : null;
const scalars = (obj: any, keys: string[]) => Object.fromEntries(keys.filter(k =>
  obj && (obj[k] === null || ["string", "boolean", "number"].includes(typeof obj[k])))
  .map(k => [k, typeof obj[k] === "string" ? obj[k].slice(0, 2000) : obj[k]]));
const list = (v: any): any[] => Array.isArray(v) ? v : Array.isArray(v?.items) ? v.items : Array.isArray(v?.lines) ? v.lines : [];
const prefix = "partner_job.";

async function authorize(tx: any, actor: PartnerJobActor, write: boolean, command?: string) {
  if (actor.internal) {
    const [user] = await tx.select().from(users).where(eq(users.id, actor.userId)).for("share");
    if (!user || user.isActive === false) throw new PartnerJobError("Active staff account required", 403);
    const roles = await tx.select().from(userRoles).where(eq(userRoles.userId, actor.userId)).for("share");
    await tx.select().from(adminPermissions).where(eq(adminPermissions.userId, actor.userId)).for("share");
    const slugs = roles.filter((r: any) => r.isActive).map((r: any) => r.role);
    if (slugs.length) {
      const definitions = await tx.select().from(platformRoles).where(inArray(platformRoles.slug, slugs)).for("share");
      if (definitions.length) await tx.select().from(platformRoleModules)
        .where(inArray(platformRoleModules.roleId, definitions.map((r: any) => r.id))).for("share");
    }
    const access = await getPlatformAdminAccess(actor.userId, actor.adminRole);
    const permission = command === "configure" ? C.SERVICE_OPERATIONS_PREPARE : C.SERVICE_OPERATIONS_EXECUTE;
    if (write ? !hasPlatformPermission(access.effectivePermissions, permission) : !canReadServices(access.effectivePermissions))
      throw new PartnerJobError("Service permission required", 403);
    return;
  }
  await assertCompanyCommand(tx, actor.companyId || "", { userId: actor.userId, companyId: actor.companyId || "",
    membershipId: actor.membershipId || "", permission: write ? "dispatch:manage" : "company:read" });
  if (await hasRevokedPartnerProfile(actor.userId, tx, true))
    throw new PartnerJobError("Partner profile access was revoked", 403);
  const [row] = await tx.select({ member: partnerCompanyMemberships, profile: moverProfiles, company: companies })
    .from(partnerCompanyMemberships).innerJoin(moverProfiles, eq(moverProfiles.id, partnerCompanyMemberships.companyId))
    .innerJoin(companies, eq(companies.id, moverProfiles.id))
    .innerJoin(users, eq(users.id, partnerCompanyMemberships.userId))
    .where(and(eq(partnerCompanyMemberships.id, actor.membershipId || ""),
      eq(partnerCompanyMemberships.userId, actor.userId), eq(users.isActive, true), eq(partnerCompanyMemberships.companyId, actor.companyId || "")))
    .for("share");
  if (!row || row.member.status !== "active" || !row.company.isActive ||
      !["partner", "both"].includes(row.company.classification) ||
      !companyOperationalAccess(row.profile).allowed ||
      !companyPermission(row.member.role, write ? "dispatch:manage" : "company:read"))
    throw new PartnerJobError("Active authorized partner membership required", 403);
}

/** The shared quote lock serializes dispatch, cancellation, staffing and reporting.
 * Row locks also keep membership/company revocation from crossing a commit. */
async function context(tx: any, serviceId: string, actor: PartnerJobActor, write = false, command?: string) {
  await authorize(tx, actor, write, command);
  const initial = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.id, serviceId) });
  if (!initial) throw new PartnerJobError("Service not found", 404);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + initial.quoteId}, 0))`);
  const [service] = await tx.select().from(operationalServices).where(eq(operationalServices.id, serviceId)).for("share");
  const [assignment] = service.assignmentId ? await tx.select().from(dispatchAssignments)
    .where(eq(dispatchAssignments.id, service.assignmentId)).for("share") : [];
  const historicalAssignment = terminalPartnerJob(service.stage) && assignment?.status === "cancelled";
  if (!assignment || assignment.quoteId !== service.quoteId || (assignment.status !== "accepted" && !historicalAssignment) ||
      (!actor.internal && assignment.moverProfileId !== actor.companyId))
    throw new PartnerJobError("Current accepted assignment required", actor.internal ? 409 : 404);
  const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, service.quoteId) });
  // A service identity alone may be an old unpaid handoff. Do not infer sale
  // confirmation from assignment acceptance or from a scheduled date.
  if (!quote || (!terminalPartnerJob(service.stage) && quote.commercialStage !== "confirmed"))
    throw new PartnerJobError("Confirmed service required", 404);
  if (write && terminalPartnerJob(service.stage)) throw new PartnerJobError("Terminal service is read-only");
  const vehicles = await tx.select({ id: partnerVehicles.id, name: partnerVehicles.name, updatedAt: partnerVehicles.updatedAt })
    .from(assignmentVehicles).innerJoin(partnerVehicles, eq(partnerVehicles.id, assignmentVehicles.vehicleId))
    .where(and(eq(assignmentVehicles.assignmentId, assignment.id), eq(partnerVehicles.moverProfileId, assignment.moverProfileId)))
    .orderBy(asc(partnerVehicles.id)).for("share");
  const personnel = await tx.select({ id: partnerCrews.id, name: partnerCrews.name, role: partnerCrews.role, updatedAt: partnerCrews.updatedAt })
    .from(assignmentCrews).innerJoin(partnerCrews, eq(partnerCrews.id, assignmentCrews.crewId))
    .where(and(eq(assignmentCrews.assignmentId, assignment.id), eq(partnerCrews.moverProfileId, assignment.moverProfileId)))
    .orderBy(asc(partnerCrews.id)).for("share");
  const reservations = await tx.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, assignment.id)).orderBy(asc(assignmentReservations.id)).for("share");
  const crewReservations = await tx.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, assignment.id)).orderBy(asc(crewAssignmentReservations.id)).for("share");
  const rows = await tx.select().from(serviceTimelineEvents).where(and(eq(serviceTimelineEvents.serviceId, service.id),
    sql`${serviceTimelineEvents.type} like 'partner_job.%'`)).orderBy(asc(serviceTimelineEvents.createdAt), asc(serviceTimelineEvents.id));
  const ownRows = rows.filter((r: any) => r.metadata?.assignmentId === assignment.id);
  const config = [...ownRows].reverse().find((r: any) => r.type === prefix + "configure");
  const materialInputs = { assignment, snapshot: service.snapshot, vehicles, personnel, reservations, crewReservations,
    config: config?.id || null };
  const material = digest(materialInputs);
  const version = digest({ material, stage: service.stage, updatedAt: service.updatedAt, rows: ownRows.map((r: any) => r.id) });
  const lifecycleRows = await tx.select({ id: serviceTimelineEvents.id, actorId: serviceTimelineEvents.actorId,
    createdAt: serviceTimelineEvents.createdAt, fromStage: serviceTimelineEvents.fromStage, toStage: serviceTimelineEvents.toStage })
    .from(serviceTimelineEvents).where(and(eq(serviceTimelineEvents.serviceId, service.id),
      eq(serviceTimelineEvents.type, "service.stage_changed"),
      sql`${serviceTimelineEvents.createdAt} >= ${assignment.createdAt}`)).orderBy(asc(serviceTimelineEvents.createdAt), asc(serviceTimelineEvents.id));
  return { service, assignment, vehicles, personnel, rows: ownRows, material, materialInputs, version, config, lifecycleRows };
}

function eventDto(row: any, c: Awaited<ReturnType<typeof context>>): PartnerEvent {
  const m = row.metadata;
  const reviews = c.rows.filter((r: any) => r.type === prefix + "review" && r.metadata.reportId === row.id);
  const review = reviews[reviews.length - 1];
  return {
    id: row.id, type: row.type.slice(prefix.length), actorId: row.actorId,
    recordedAt: new Date(row.createdAt).toISOString(), assignmentId: m.assignmentId, revision: m.revision,
    note: row.note || undefined, source: m.source, checks: m.checks, checkKey: m.checkKey, state: m.state,
    kind: m.kind, occurredAt: m.occurredAt, category: m.category, correctsId: m.correctsId,
    reportId: m.reportId, decision: m.decision, evidenceIds: m.evidenceIds,
    stale: row.type === prefix + "configure" ? row.id !== c.config?.id : m.revision !== c.material,
    reviewState: review?.metadata?.decision || (row.type === prefix + "report" ? "pending" : undefined),
  };
}

/** Explicit projection: never spread a quote, financial snapshot, resource or
 * timeline metadata into the partner response. */
export function projectPartnerJob(c: Awaited<ReturnType<typeof context>>, detail: boolean): PartnerJob {
  const { service: s, assignment: a } = c;
  const snapshot: any = s.snapshot || {};
  const lifecycle = serviceLifecycleForRecord(s);
  const events = c.rows.map((r: any) => eventDto(r, c));
  const checks = c.config?.metadata?.checks || [];
  const currentChecks = events.filter((e: PartnerEvent) => e.type === "check" && !e.stale);
  const applicable = checks.filter((item: any) => item.state === "active");
  const completed = applicable.filter((item: any) => ["completed", "not_applicable"].includes(
    [...currentChecks].reverse().find(e => e.checkKey === item.key)?.state || "")).length;
  const readiness = [...events].reverse().find(e => e.type === "report" && e.kind === "readiness" && !e.stale);
  const job: PartnerJob = {
    id: s.id, folio: serviceReference(s.serviceNumber), assignmentId: a.id, companyId: a.moverProfileId,
    version: c.version, stage: lifecycle.stage, rawStage: s.stage, compatibility: lifecycle.compatibility,
    terminal: terminalPartnerJob(s.stage), startsAt: a.startsAt.toISOString(), endsAt: a.endsAt.toISOString(),
    appointment: appointmentDisplay(snapshot),
    timezone: string(snapshot.timezone), route: { from: string(snapshot.addresses?.from), to: string(snapshot.addresses?.to) },
    vehicles: c.vehicles.map(({ id, name }: any) => ({ id, name })),
    personnel: c.personnel.map(({ id, name, role }: any) => ({ id, name, role })),
    preparation: readiness?.reviewState === "rejected" ? "rejected_nonblocking" : readiness ? "submitted_nonblocking" : `${completed}/${applicable.length} draft_nonblocking`,
    nextAction: terminalPartnerJob(s.stage) ? "read_only" : readiness && readiness.reviewState !== "rejected" ? "await_operations" : "review_checks",
  };
  if (detail) {
    job.checks = checks;
    // Only canonical stage facts are shared from staff events, never staff
    // notes/evidence references or arbitrary administrative metadata.
    job.events = [...events, ...c.lifecycleRows.map((row: any): PartnerEvent => ({
      id: row.id, type: "lifecycle", actorId: row.actorId, source: "operations",
      recordedAt: new Date(row.createdAt).toISOString(), assignmentId: a.id, revision: c.material,
      fromStage: row.fromStage || undefined, toStage: row.toStage || undefined,
    }))].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
    // Terminal detail is intentionally minimal; current assignment is still
    // required. Old links never confer access to successor customer details.
    if (!job.terminal) job.scope = {
      inventory: list(snapshot.inventory).map(i => ({ name: string(i.name || i.itemName || i.label), quantity: number(i.quantity), notes: string(i.notes) })),
      storage: scalars(snapshot.storage, ["storageOption", "storageBranchName", "storageAddress", "storageSize", "storageUnitSize", "storageUnitNumber", "storageAreaM2", "storageHeightM", "storageEstimatedHeightM", "storageUnitAreaM2", "storageUnitHeightM"]),
      access: scalars(snapshot.details, ["originAccess", "destinationAccess", "agreedHours", "specialRequirements", "crew", "vehicle", "equipment", "fromFloor", "toFloor", "fromElevator", "toElevator", "originFloor", "destinationFloor", "originElevator", "destinationElevator", "stairs", "parking", "accessInstructions", "maneuverRequirements", "fromAccess", "toAccess", "fromCarryDistance", "toCarryDistance"]),
      ancillaries: list(snapshot.ancillaryBreakdown).map(i => ({ name: string(i.name || i.label || i.serviceName), nameEs: string(i.nameEs), quantity: number(i.quantity) })),
       // Generic service exceptions can contain internal staff notes. Only
       // dedicated partner reports/reviews are authorized partner communication.
       instructions: string(snapshot.clientNotes), exception: null,
    };
  }
  return job;
}

export async function partnerJobDetail(serviceId: string, actor: PartnerJobActor) {
  return db.transaction(async tx => projectPartnerJob(await context(tx, serviceId, actor), true));
}
export async function partnerJobList(actor: PartnerJobActor, view: "active" | "history") {
  return db.transaction(async tx => {
    await authorize(tx, actor, false);
    const rows = await tx.select({ id: operationalServices.id }).from(operationalServices)
      .innerJoin(dispatchAssignments, eq(dispatchAssignments.id, operationalServices.assignmentId))
      .innerJoin(quotes, eq(quotes.id, operationalServices.quoteId))
      .where(and(eq(dispatchAssignments.moverProfileId, actor.companyId!),
        sql`(${dispatchAssignments.status} = 'accepted' or (${dispatchAssignments.status} = 'cancelled' and ${operationalServices.stage} in ('finished','completed','post_service','service_performed','closed','cancelled')))`,
        sql`(${quotes.commercialStage} = 'confirmed' or ${operationalServices.stage} in ('finished','completed','post_service','service_performed','closed','cancelled'))`))
      .orderBy(asc(operationalServices.quoteId));
    const jobs: PartnerJob[] = [];
    for (const row of rows) {
      try { jobs.push(projectPartnerJob(await context(tx, row.id, actor), false)); }
      catch (e) { if (!(e instanceof PartnerJobError && e.status === 404)) throw e; }
    }
    return { jobs: jobs.filter(j => j.terminal === (view === "history")),
      counts: { active: jobs.filter(j => !j.terminal).length, history: jobs.filter(j => j.terminal).length }, policy: PARTNER_JOB_POLICY };
  });
}

function assertEnvelope(c: Awaited<ReturnType<typeof context>>, body: any) {
  if (body.expectedAssignmentId !== c.assignment.id || body.expectedCompanyId !== c.assignment.moverProfileId ||
      body.expectedVersion !== c.version) throw new PartnerJobError("Service or assignment changed. Reload and reconfirm.");
}

export async function partnerJobCommand(serviceId: string, input: unknown, actor: PartnerJobActor) {
  const body = actor.internal ? operationsPartnerCommandSchema.parse(input) : partnerCommandSchema.parse(input);
  return db.transaction(async tx => {
    const c = await context(tx, serviceId, actor, true, body.command);
    // Replay is bound to actor, assignment and exact request payload; never
    // bypass current assignment, terminal or membership authorization.
    const requestDigest = digest(body);
    const old = c.rows.find((r: any) => r.metadata.key === body.key && r.actorId === actor.userId);
    if (old) {
      if (old.metadata.requestDigest !== requestDigest) throw new PartnerJobError("Request identity reused with different content");
      return { ...eventDto(old, c), serviceVersion: old.metadata.resultVersion, currentRevision: old.metadata.resultRevision };
    }
    assertEnvelope(c, body);
    let fields: Record<string, unknown>;
    if (body.command === "configure") fields = { checks: body.checks };
    else if (body.command === "review") {
      const target = c.rows.find((r: any) => r.id === body.reportId && r.type === prefix + "report");
      if (!target) throw new PartnerJobError("Report not found", 404);
      if (body.decision !== "rejected" && target.metadata.revision !== c.material)
        throw new PartnerJobError("Changed resources/scope/checks require a new partner report");
      if (body.decision === "resolved" && target.metadata.kind !== "incident")
        throw new PartnerJobError("Only operational incidents may be resolved; CX obligations are separate");
      fields = { reportId: body.reportId, decision: body.decision };
    } else {
      for (const id of body.evidenceIds) {
        const file = await tx.query.partnerServiceEvidence.findFirst({ where: and(eq(partnerServiceEvidence.id, id),
          eq(partnerServiceEvidence.serviceId, serviceId), eq(partnerServiceEvidence.assignmentId, c.assignment.id),
          eq(partnerServiceEvidence.companyId, c.assignment.moverProfileId), eq(partnerServiceEvidence.actorId, actor.userId)) });
        if (!file || file.revision !== c.material) throw new PartnerJobError("Evidence is unavailable or stale");
      }
      if (body.command === "check") {
        const check = c.config?.metadata?.checks?.find((i: any) => i.key === body.checkKey && i.owner === "partner" && i.state === "active");
        if (!check) throw new PartnerJobError("Active partner-owned draft check required");
        fields = { checkKey: body.checkKey, state: body.state, evidenceIds: body.evidenceIds };
      } else {
        if (new Date(body.occurredAt).getTime() > Date.now() + 60_000) throw new PartnerJobError("Physical event cannot be in the future", 400);
        if (body.kind === "incident" && !body.category) throw new PartnerJobError("Incident category required", 400);
        if (body.kind === "correction" && !body.correctsId) throw new PartnerJobError("Original report required", 400);
        if (body.correctsId && !c.rows.some((r: any) => r.id === body.correctsId && r.type === prefix + "report"))
          throw new PartnerJobError("Original report not found", 404);
        fields = { kind: body.kind, occurredAt: body.occurredAt, category: body.category, correctsId: body.correctsId, evidenceIds: body.evidenceIds };
      }
    }
    const eventId = randomUUID();
    const resultRevision = body.command === "configure" ? digest({ ...c.materialInputs, config: eventId }) : c.material;
    const resultVersion = digest({ material: resultRevision, stage: c.service.stage, updatedAt: c.service.updatedAt,
      rows: [...c.rows.map((r: any) => r.id), eventId] });
    const [row] = await tx.insert(serviceTimelineEvents).values({
      id: eventId, serviceId, actorId: actor.userId, type: prefix + body.command, createdAt: sql`clock_timestamp()`,
      note: "note" in body ? body.note : null,
      metadata: { ...fields, assignmentId: c.assignment.id, companyId: c.assignment.moverProfileId,
        revision: c.material, key: body.key, requestDigest, resultVersion, resultRevision,
        source: actor.internal ? "operations" : "partner",
        policy: PARTNER_JOB_POLICY },
    }).returning();
    c.rows.push(row);
    if (body.command === "configure") c.config = row;
    c.material = resultRevision;
    return { ...eventDto(row, c), serviceVersion: resultVersion, currentRevision: resultRevision };
  });
}

export const evidenceSchema = z.object({
  key: z.string().min(8).max(120), expectedCompanyId: z.string().min(1), expectedAssignmentId: z.string().min(1),
  expectedVersion: z.string().length(64), fileName: z.string().min(1).max(120),
  contentBase64: z.string().min(4).max(1_398_104).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();
export async function partnerJobUpload(serviceId: string, input: unknown, actor: PartnerJobActor) {
  const body = evidenceSchema.parse(input);
  const bytes = Buffer.from(body.contentBase64, "base64");
  if (bytes.length > 1024 * 1024 || bytes.toString("base64") !== body.contentBase64)
    throw new PartnerJobError("Image must be at most 1 MiB", 400);
  let normalized: Buffer;
  try {
    const image = sharp(bytes, { limitInputPixels: 16_000_000, animated: false });
    const info = await image.metadata();
    if (!["jpeg", "png"].includes(info.format || "") || (info.pages || 1) > 1) throw new Error();
    normalized = await image.rotate().resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  } catch { throw new PartnerJobError("Only valid single-frame JPEG or PNG images are permitted", 400); }
  return db.transaction(async tx => {
    const c = await context(tx, serviceId, actor, true, "upload");
    const old = await tx.query.partnerServiceEvidence.findFirst({ where: and(eq(partnerServiceEvidence.serviceId, serviceId),
      eq(partnerServiceEvidence.assignmentId, c.assignment.id), eq(partnerServiceEvidence.actorId, actor.userId),
      eq(partnerServiceEvidence.requestKey, body.key)) });
    if (old) {
      if (old.requestDigest !== digest(body)) throw new PartnerJobError("Upload identity reused");
      return { id: old.id };
    }
    assertEnvelope(c, body);
    const existing = await tx.select({ id: partnerServiceEvidence.id }).from(partnerServiceEvidence)
      .where(eq(partnerServiceEvidence.serviceId, serviceId));
    if (existing.length >= 100) throw new PartnerJobError("Service evidence limit reached");
    const [file] = await tx.insert(partnerServiceEvidence).values({
      serviceId, assignmentId: c.assignment.id, companyId: c.assignment.moverProfileId, actorId: actor.userId,
      requestKey: body.key, requestDigest: digest(body), revision: c.material,
      fileName: body.fileName.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) + ".jpg",
      contentBase64: normalized.toString("base64"),
    }).returning({ id: partnerServiceEvidence.id });
    return file;
  });
}
export async function partnerJobEvidence(serviceId: string, evidenceId: string, actor: PartnerJobActor) {
  return db.transaction(async tx => {
    const c = await context(tx, serviceId, actor);
    const file = await tx.query.partnerServiceEvidence.findFirst({ where: and(eq(partnerServiceEvidence.id, evidenceId),
      eq(partnerServiceEvidence.serviceId, serviceId), eq(partnerServiceEvidence.assignmentId, c.assignment.id)) });
    if (!file || (!actor.internal && file.companyId !== actor.companyId))
      throw new PartnerJobError("Evidence not found", 404);
    // Unsubmitted drafts are visible only to their uploader, not to colleagues
    // or Operations. Shared evidence must be attached to a committed report.
    const submitted = c.rows.some((r: any) => r.metadata?.evidenceIds?.includes(file.id));
    if (!submitted && (actor.internal || file.actorId !== actor.userId)) throw new PartnerJobError("Evidence not submitted", 404);
    return { bytes: Buffer.from(file.contentBase64, "base64"), fileName: file.fileName };
  });
}
