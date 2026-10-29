import { and, desc, eq, getTableColumns, getTableName, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { companies, moverProfiles, moverLifecycleEvents, moverDocumentWaiverEvents, partnerStatusHistory,
  users, userRoles, platformRoles, platformRoleModules, documentTypes, partnerDocuments,
  partnerVehicles, partnerCrews, partnerParticipation } from "@shared/schema";
import { evaluateMoverReadiness, moverLifecycle, nextMoverLifecycle, lifecycleProjection, MOVER_ACTIONS } from "@shared/moverLifecycle";
import { PLATFORM_ADMIN_ALL_PERMISSIONS, PLATFORM_CAPABILITIES } from "@shared/platformAdmin";
import { companyProfileSetup } from "@shared/companyProfileSetup";
import { isRetiredPlatformRole } from "../platformRoleRetirement";

export class MoverLifecycleError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
export type MoverActor = { userId: string; role?: string | null; impersonating?: boolean };
export const lifecycleInput = z.object({
  action: z.enum(MOVER_ACTIONS), expectedVersion: z.number().int().nonnegative(),
  reason: z.string().trim().min(1).max(2000),
}).strict();
export const waiverInput = z.object({
  documentTypeId: z.string().min(1), action: z.enum(["grant", "revoke"]),
  expectedVersion: z.number().int().nonnegative(), reason: z.string().trim().min(1).max(2000),
}).strict();

export async function moverLifecycleSchemaReady(tx: any = db, waiver = false) {
  const table = waiver ? moverDocumentWaiverEvents : moverLifecycleEvents;
  const name = waiver ? "mover_document_waiver_events" : "mover_lifecycle_events";
  const result = await tx.execute(sql`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name=${name}`);
  const columns = new Set(result.rows.map((row: any) => row.column_name));
  return Object.values(getTableColumns(table)).every(column => columns.has(column.name));
}
export async function moverLifecycleGuardsReady(tx: any = db, waiver = false) {
  const names = waiver ? ["mover_waiver_retain"] :
    ["mover_lifecycle_retain", "mover_lifecycle_stamp", "mover_lifecycle_projection_guard"];
  const result = await tx.execute(sql`SELECT t.tgname FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND NOT t.tgisinternal AND t.tgenabled='O'
      AND ((c.relname='mover_lifecycle_events' AND t.tgname IN ('mover_lifecycle_retain','mover_lifecycle_stamp'))
        OR (c.relname='mover_profiles' AND t.tgname='mover_lifecycle_projection_guard')
        OR (c.relname='mover_document_waiver_events' AND t.tgname='mover_waiver_retain'))`);
  const installed = new Set(result.rows.map((r: any) => r.tgname));
  return names.every(name => installed.has(name));
}
// Same lock as sourcing and participation, plus row locks for legacy writers.
export async function lockMoverLifecycle(tx: any, id: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"partner-participation:" + id}, 0))`);
  const [profile] = await tx.select().from(moverProfiles).where(eq(moverProfiles.id, id)).for("update");
  if (!profile) throw new MoverLifecycleError("Mover not found", 404);
  return profile;
}
/** Lock the live authority rows through commit. Missing definitions never grant access.
 * No legacy document-review flag, company module or impersonated identity is a waiver grant. */
export async function requireMoverAuthority(tx: any, actor: MoverActor, waiver = false) {
  if (actor.impersonating) throw new MoverLifecycleError("Non-impersonating administrator required", 403);
  const [user] = await tx.select().from(users).where(eq(users.id, actor.userId)).for("share");
  const roles = await tx.select().from(userRoles).where(eq(userRoles.userId, actor.userId)).for("share");
  if (!user?.isActive) throw new MoverLifecycleError("Active administrator required", 403);
  const assigned = roles.filter((r: any) => r.isActive === true).map((r: any) => r.role);
  const selected = actor.role ?? (assigned.includes("super_admin") ? "super_admin" : null);
  if (!selected || !assigned.includes(selected)) throw new MoverLifecycleError("Current lifecycle authority required", 403);
  const [definition] = await tx.select().from(platformRoles).where(eq(platformRoles.slug, selected)).for("share");
  if (!definition?.isActive || await isRetiredPlatformRole(tx, definition.id))
    throw new MoverLifecycleError("Active permission definition required", 403);
  const modules = await tx.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, definition.id)).for("share");
  const keys = modules.map((m: any) => m.moduleKey);
  const superadmin = selected === "super_admin" && keys.length === 1 && keys[0] === "*";
  if (!superadmin && (waiver || keys.some((key: string) => !PLATFORM_ADMIN_ALL_PERMISSIONS.includes(key)) ||
      keys.includes("module:role_management") || !keys.includes(PLATFORM_CAPABILITIES.MOVER_LIFECYCLE_MANAGE)))
    throw new MoverLifecycleError(waiver ? "Only a current superadmin can change document waivers" : "Lifecycle permission required", 403);
}
export async function lifecycleHistory(id: string, tx: any = db) {
  const available = await moverLifecycleSchemaReady(tx);
  const events = available ? await tx.select().from(moverLifecycleEvents)
    .where(eq(moverLifecycleEvents.moverProfileId, id)).orderBy(desc(moverLifecycleEvents.version)) : [];
  const legacyHistory = await tx.select().from(partnerStatusHistory)
    .where(eq(partnerStatusHistory.moverProfileId, id)).orderBy(desc(partnerStatusHistory.createdAt));
  return { available, commandsAvailable: available && await moverLifecycleGuardsReady(tx),
    version: events[0]?.version ?? 0, events, legacyHistory };
}
export async function recordMoverApplication(tx: any, id: string, actorId: string, self = false) {
  const reason = self ? "Public application submitted" : "Mover application created by administrator";
  await tx.insert(partnerStatusHistory).values({
    moverProfileId: id, fromStatus: null, toStatus: "pending",
    actorType: self ? "partner" : "admin", actorId, note: reason,
  });
  if (await moverLifecycleSchemaReady(tx)) await tx.insert(moverLifecycleEvents).values({
    moverProfileId: id, version: 1, fromState: "unknown", toState: "applied",
    legacyFromStatus: null, action: "apply", actorId, reason,
  });
}
export async function transitionMover(id: string, actor: MoverActor, raw: unknown) {
  const input = lifecycleInput.parse(raw);
  return db.transaction(async tx => {
    if (!await moverLifecycleSchemaReady(tx) || !await moverLifecycleGuardsReady(tx))
      throw new MoverLifecycleError("Lifecycle audit schema or guards unavailable");
    const profile = await lockMoverLifecycle(tx, id);
    await requireMoverAuthority(tx, actor);
    const history = await lifecycleHistory(id, tx);
    if (history.version !== input.expectedVersion) throw new MoverLifecycleError("Lifecycle changed. Reload before saving.");
    let next;
    try { next = nextMoverLifecycle(profile.partnerStatus, input.action); }
    catch { throw new MoverLifecycleError("Invalid lifecycle transition"); }
    // Approval is independent of fleet/personnel, participation and job fit.
    if (next === "active") {
      if (!companyProfileSetup(profile).complete) throw new MoverLifecycleError("Complete the company profile before approval");
      const documents = await companyDocumentCompliance(id, tx);
      if (documents.compliant !== true) throw new MoverLifecycleError("Required company documents need approval or a superadmin waiver");
      const [company] = await tx.select().from(companies).where(eq(companies.moverProfileId, id)).for("share");
      if (company && (!company.isActive || !["partner", "both"].includes(company.classification)))
        throw new MoverLifecycleError("Company relationship requires deliberate resolution before activation");
    }
    await tx.insert(moverLifecycleEvents).values({
      moverProfileId: id, version: history.version + 1, fromState: moverLifecycle(profile.partnerStatus),
      toState: next, legacyFromStatus: profile.partnerStatus, action: input.action, actorId: actor.userId, reason: input.reason,
    });
    const [updated] = await tx.update(moverProfiles).set({
      partnerStatus: lifecycleProjection[next], partnerStatusNote: input.reason,
      partnerStatusUpdatedAt: new Date(), updatedAt: new Date(),
      // Compatibility only, never document evidence or a readiness authority.
      verified: next === "active",
    }).where(eq(moverProfiles.id, id)).returning();
    await tx.insert(partnerStatusHistory).values({
      moverProfileId: id, fromStatus: profile.partnerStatus, toStatus: updated.partnerStatus!,
      actorType: "admin", actorId: actor.userId, note: `${input.action}: ${input.reason}`,
    });
    return { profile: updated, lifecycle: next, version: history.version + 1 };
  });
}
export async function changeDocumentWaiver(id: string, actor: MoverActor, raw: unknown) {
  const input = waiverInput.parse(raw);
  return db.transaction(async tx => {
    if (!await moverLifecycleSchemaReady(tx, true) || !await moverLifecycleGuardsReady(tx, true))
      throw new MoverLifecycleError("Document waiver support unavailable");
    await lockMoverLifecycle(tx, id);
    await requireMoverAuthority(tx, actor, true);
    const [type] = await tx.select().from(documentTypes).where(eq(documentTypes.id, input.documentTypeId)).for("share");
    if (!type || type.scope !== "company" || !type.isRequired || !type.isActive || type.archivedAt)
      throw new MoverLifecycleError("An active required company document type is required");
    const [old] = await tx.select().from(moverDocumentWaiverEvents).where(and(
      eq(moverDocumentWaiverEvents.moverProfileId, id), eq(moverDocumentWaiverEvents.documentTypeId, input.documentTypeId),
    )).orderBy(desc(moverDocumentWaiverEvents.version));
    if ((old?.version ?? 0) !== input.expectedVersion) throw new MoverLifecycleError("Waiver changed. Reload before saving.");
    if ((old?.action === "grant") === (input.action === "grant")) throw new MoverLifecycleError("Waiver already in requested state");
    const [event] = await tx.insert(moverDocumentWaiverEvents).values({
      documentTypeId: input.documentTypeId, action: input.action, reason: input.reason,
      moverProfileId: id, actorId: actor.userId, version: input.expectedVersion + 1,
    }).returning();
    return event;
  });
}
export async function companyDocumentCompliance(id: string, tx: any = db) {
  if (!await readinessTablesAvailable(tx, [documentTypes, partnerDocuments]))
    return { compliant: undefined, requirements: [], waiverAvailable: false };
  // Shared locks serialize approval with catalogue/review changes. Current uploads
  // replacing evidence can only reduce readiness and are rechecked at sourcing.
  const types = await tx.select().from(documentTypes).where(and(eq(documentTypes.isActive, true),
    eq(documentTypes.isRequired, true), eq(documentTypes.scope, "company"))).for("share");
  const docs = await tx.select().from(partnerDocuments).where(eq(partnerDocuments.moverProfileId, id)).for("share");
  const waiverAvailable = await moverLifecycleSchemaReady(tx, true) && await moverLifecycleGuardsReady(tx, true);
  const waivers = waiverAvailable ? await tx.select().from(moverDocumentWaiverEvents)
    .where(eq(moverDocumentWaiverEvents.moverProfileId, id)).orderBy(desc(moverDocumentWaiverEvents.version)) : [];
  const date = new Date().toISOString().slice(0, 10);
  const requirements = types.filter((t: any) => !t.archivedAt).map((type: any) => {
    const waiver = waivers.find((w: any) => w.documentTypeId === type.id);
    const approved = docs.some((d: any) => d.documentTypeId === type.id && d.scope === "company" &&
      d.isCurrent && d.status === "approved" && (!type.requiresExpiry || d.expiresOn) && (!d.expiresOn || d.expiresOn >= date));
    return { documentTypeId: type.id, approved, waived: waiver?.action === "grant",
      waiverVersion: waiver?.version ?? 0, waiver: waiver ?? null };
  });
  return { compliant: requirements.every((r: any) => r.approved || r.waived), requirements, waiverAvailable };
}
async function readinessTablesAvailable(tx: any, tables: any[]) {
  const result = await tx.execute(sql`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public'`);
  const columns = new Set(result.rows.map((r: any) => `${r.table_name}.${r.column_name}`));
  return tables.every(table => Object.values(getTableColumns(table)).every((column: any) =>
    columns.has(`${getTableName(table)}.${column.name}`)));
}
export async function moverReadiness(id: string) {
  return db.transaction(async tx => {
    const [profile] = await tx.select().from(moverProfiles).where(eq(moverProfiles.id, id));
    if (!profile) throw new MoverLifecycleError("Mover not found", 404);
    const [company] = await tx.select().from(companies).where(eq(companies.moverProfileId, id));
    const participationAvailable = await readinessTablesAvailable(tx, [partnerParticipation]);
    const [settings] = participationAvailable
      ? await tx.select().from(partnerParticipation).where(eq(partnerParticipation.moverProfileId, id)) : [];
    const documents = await companyDocumentCompliance(id, tx);
    const resourcesAvailable = await readinessTablesAvailable(tx, [partnerVehicles, partnerCrews]);
    const vehicles = resourcesAvailable ? await tx.select({ id: partnerVehicles.id }).from(partnerVehicles)
      .where(and(eq(partnerVehicles.moverProfileId, id), eq(partnerVehicles.isActive, true))) : [];
    const staff = resourcesAvailable ? await tx.select({ id: partnerCrews.id }).from(partnerCrews)
      .where(and(eq(partnerCrews.moverProfileId, id), eq(partnerCrews.isActive, true))) : [];
    const base = { status: profile.partnerStatus, companyActive: company ? company.isActive && ["partner", "both"].includes(company.classification) : true,
      profileComplete: companyProfileSetup(profile).complete, documentsCompliant: documents.compliant,
      // Presence is necessary, not sufficient technical evidence. Capacity,
      // personnel qualifications and resource documents need resource review.
      technicalReady: resourcesAvailable ? vehicles.length > 0 && staff.length > 0 ? null : false : undefined, jobFit: null };
    return { ...evaluateMoverReadiness({ ...base, participation: settings ? settings.enabled : participationAvailable ? null : undefined }),
      methods: Object.fromEntries(["directAllocation", "bidding"].map(method => [method,
        evaluateMoverReadiness({ ...base, participation: settings ? settings.enabled && settings[method as "bidding" | "directAllocation"] : participationAvailable ? null : undefined })])),
      documents, resources: { available: resourcesAvailable, activeVehicles: resourcesAvailable ? vehicles.length : null, activeStaff: resourcesAvailable ? staff.length : null },
      history: await lifecycleHistory(id, tx) };
  });
}
