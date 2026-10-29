import { createHash } from "node:crypto";
import { and, desc, eq, getTableColumns, getTableName, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { documentTypes, partnerDocuments, moverProfiles, partnerVehicles, partnerCrews,
  users, moverDocumentPolicies, moverDocumentWaiverEvents } from "@shared/schema";
import { moverLifecycle } from "@shared/moverLifecycle";
import { companyProfileSetup } from "@shared/companyProfileSetup";
import { MoverLifecycleError, requireMoverAuthority, type MoverActor, lockMoverLifecycle } from "./moverLifecycle";

export const requirementFingerprint = (type: any) => createHash("sha256").update(JSON.stringify([
  type.id, type.key, type.scope, type.handlingMode, type.isRequired,
  type.requiresExpiry, type.isActive, type.archivedAt, type.updatedAt,
])).digest("hex");

export async function onboardingSchemaReady(tx: any = db, waivers = false) {
  const tables = waivers ? [moverDocumentPolicies, moverDocumentWaiverEvents] :
    [documentTypes, partnerDocuments, partnerVehicles, partnerCrews];
  const result = await tx.execute(sql`SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public'`);
  const columns = new Set(result.rows.map((r: any) => `${r.table_name}.${r.column_name}`));
  if (!tables.every(table => Object.values(getTableColumns(table)).every((c: any) => columns.has(`${getTableName(table)}.${c.name}`)))) return false;
  if (!waivers) return true;
  const guards = await tx.execute(sql`SELECT c.relname,t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND t.tgenabled='O' AND NOT t.tgisinternal`);
  const installed = new Set(guards.rows.map((r: any) => `${r.relname}.${r.tgname}`));
  return ["mover_document_policies.mover_document_policy_retain",
    "mover_document_waiver_events.mover_waiver_retain", "mover_document_waiver_events.mover_waiver_scope"].every(g => installed.has(g));
}
export function waiverApplies(waiver: any, policy: any, type: any, now = new Date()) {
  return Boolean(waiver?.action === "grant" && policy?.waivability === "allowed" &&
    waiver.policyVersion === policy.version && waiver.requirementFingerprint === requirementFingerprint(type) &&
    waiver.effectiveAt && new Date(waiver.effectiveAt) <= now &&
    (!waiver.expiresAt || new Date(waiver.expiresAt) > now));
}
export async function setWaiverPolicy(id: string, actor: MoverActor, raw: unknown) {
  const input = z.object({ expectedVersion: z.number().int().nonnegative(),
    waivability: z.enum(["allowed", "forbidden", "unknown"]), reason: z.string().trim().min(1).max(2000) }).strict().parse(raw);
  return db.transaction(async tx => {
    await requireMoverAuthority(tx, actor, true);
    if (!await onboardingSchemaReady(tx, true)) throw new MoverLifecycleError("Waiver policy preparation required", 503);
    const [type] = await tx.select().from(documentTypes).where(eq(documentTypes.id, id)).for("update");
    if (!type) throw new MoverLifecycleError("Requirement not found", 404);
    const [old] = await tx.select().from(moverDocumentPolicies).where(eq(moverDocumentPolicies.documentTypeId, id)).orderBy(desc(moverDocumentPolicies.version));
    if ((old?.version ?? 0) !== input.expectedVersion) throw new MoverLifecycleError("Policy changed. Reload before saving.");
    const [policy] = await tx.insert(moverDocumentPolicies).values({ documentTypeId: id,
      version: input.expectedVersion + 1, waivability: input.waivability, reason: input.reason, actorId: actor.userId }).returning();
    return policy;
  });
}
export async function scopedDocumentWaiver(id: string, actor: MoverActor, raw: unknown) {
  return db.transaction(async tx => {
  await requireMoverAuthority(tx, actor, true);
  const input = z.object({
    documentTypeId: z.string().min(1).max(100), scope: z.enum(["company","vehicle","personnel"]),
    targetId: z.string().min(1).max(100), action: z.enum(["grant","revoke"]),
    expectedVersion: z.number().int().nonnegative(), reason: z.string().trim().min(1).max(2000),
    policyVersion: z.number().int().positive().optional(),
    effectiveAt: z.iso.datetime().optional(), expiresAt: z.iso.datetime().nullable().optional(),
  }).strict().parse(raw);
    if (!await onboardingSchemaReady(tx, true)) throw new MoverLifecycleError("Document waiver support unavailable; preparation required", 503);
    // Type first, then company: same order as uploads. Policy edits take only type.
    const [type] = await tx.select().from(documentTypes).where(eq(documentTypes.id, input.documentTypeId)).for("update");
    await lockMoverLifecycle(tx, id);
    if (!type || type.scope !== input.scope) throw new MoverLifecycleError("Requirement scope mismatch");
    if (input.scope === "company") {
      if (input.targetId !== "company") throw new MoverLifecycleError("Explicit company target required");
    } else {
      const table = input.scope === "vehicle" ? partnerVehicles : partnerCrews;
      const [target] = await tx.select({ id: table.id }).from(table).where(and(eq(table.id, input.targetId), eq(table.moverProfileId, id))).for("share");
      if (!target) throw new MoverLifecycleError("Owned resource not found", 404);
    }
    const [old] = await tx.select().from(moverDocumentWaiverEvents).where(and(
      eq(moverDocumentWaiverEvents.moverProfileId, id), eq(moverDocumentWaiverEvents.documentTypeId, type.id),
      eq(moverDocumentWaiverEvents.scope, input.scope), eq(moverDocumentWaiverEvents.targetId, input.targetId),
    )).orderBy(desc(moverDocumentWaiverEvents.version));
    if ((old?.version ?? 0) !== input.expectedVersion) throw new MoverLifecycleError("Waiver changed. Reload before saving.");
    const [policy] = await tx.select().from(moverDocumentPolicies).where(eq(moverDocumentPolicies.documentTypeId, type.id)).orderBy(desc(moverDocumentPolicies.version));
    const effectiveAt = input.effectiveAt ? new Date(input.effectiveAt) : new Date();
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (input.action === "grant") {
      if (!type.isRequired || type.handlingMode !== "review" || !type.isActive || type.archivedAt)
        throw new MoverLifecycleError("An active required review requirement is required");
      if (!policy || policy.waivability !== "allowed") throw new MoverLifecycleError("Requirement policy is unknown or non-waivable");
      if (input.policyVersion !== policy.version) throw new MoverLifecycleError("Policy changed. Reload before saving.");
      if (waiverApplies(old, policy, type)) throw new MoverLifecycleError("An effective waiver already exists; revoke it first");
      if (expiresAt && expiresAt <= effectiveAt) throw new MoverLifecycleError("Expiry must follow effective time", 400);
    } else if (!old || old.action !== "grant") throw new MoverLifecycleError("No waiver to revoke");
    const [event] = await tx.insert(moverDocumentWaiverEvents).values({
      moverProfileId: id, documentTypeId: type.id, scope: input.scope, targetId: input.targetId,
      version: input.expectedVersion + 1, action: input.action, reason: input.reason, actorId: actor.userId,
      policyVersion: input.action === "grant" ? policy!.version : old!.policyVersion,
      requirementFingerprint: input.action === "grant" ? requirementFingerprint(type) : old!.requirementFingerprint,
      effectiveAt, expiresAt: input.action === "grant" ? expiresAt : null,
    }).returning();
    return event;
  });
}
export async function canInspectWaivers(actor: MoverActor, tx: any = db) {
  try {
    await requireMoverAuthority(tx, actor, true);
    return true;
  } catch (error) {
    if (error instanceof MoverLifecycleError && error.status === 403) return false;
    throw error;
  }
}
export async function waiverAudit(id: string, actor: MoverActor) {
  return db.transaction(async tx => {
    await requireMoverAuthority(tx, actor, true);
    if (!await onboardingSchemaReady(tx, true)) throw new MoverLifecycleError("Waiver history unavailable; preparation required", 503);
    return tx.select().from(moverDocumentWaiverEvents).where(eq(moverDocumentWaiverEvents.moverProfileId, id))
      .orderBy(desc(moverDocumentWaiverEvents.createdAt), desc(moverDocumentWaiverEvents.version));
  });
}
export async function onboardingProjection(id: string, tx: any = db, audit = false, at = new Date()) {
  const [profile] = await tx.select().from(moverProfiles).where(eq(moverProfiles.id, id));
  if (!profile) throw new MoverLifecycleError("Mover not found", 404);
  const [owner] = await tx.select({ name: users.fullName, email: users.email }).from(users).where(eq(users.id, profile.userId));
  const base = { id, companyName: profile.companyName, lifecycle: moverLifecycle(profile.partnerStatus),
    contact: { name: owner?.name ?? null, email: profile.businessEmail || owner?.email || null, phone: profile.contactPhone },
    profileComplete: companyProfileSetup(profile).complete };
  if (!await onboardingSchemaReady(tx)) return { ...base, available: false, waiverAvailable: false, requirements: [] };
  const types = await tx.select().from(documentTypes).where(and(eq(documentTypes.isActive, true), eq(documentTypes.isRequired, true), eq(documentTypes.handlingMode, "review")));
  const documents = await tx.select({ id: partnerDocuments.id, documentTypeId: partnerDocuments.documentTypeId,
    scope: partnerDocuments.scope, vehicleId: partnerDocuments.vehicleId, crewId: partnerDocuments.crewId,
    status: partnerDocuments.status, expiresOn: partnerDocuments.expiresOn }).from(partnerDocuments)
    .where(and(eq(partnerDocuments.moverProfileId, id), eq(partnerDocuments.isCurrent, true), eq(partnerDocuments.handlingMode, "review")));
  const vehicles = await tx.select({ id: partnerVehicles.id, name: partnerVehicles.name }).from(partnerVehicles).where(and(eq(partnerVehicles.moverProfileId, id), eq(partnerVehicles.isActive, true)));
  const personnel = await tx.select({ id: partnerCrews.id, name: partnerCrews.name }).from(partnerCrews).where(and(eq(partnerCrews.moverProfileId, id), eq(partnerCrews.isActive, true)));
  const waiverAvailable = await onboardingSchemaReady(tx, true);
  const policies = waiverAvailable ? await tx.select().from(moverDocumentPolicies).orderBy(desc(moverDocumentPolicies.version)) : [];
  const history = waiverAvailable ? await tx.select().from(moverDocumentWaiverEvents).where(eq(moverDocumentWaiverEvents.moverProfileId, id)).orderBy(desc(moverDocumentWaiverEvents.version)) : [];
  // Resource suitability can assess a future company-local service date without
  // changing current compliance or the immutable documents attached to old jobs.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: profile.operatingTimezone || "America/Mexico_City",
    year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  const requirements = types.filter((t: any) => !t.archivedAt).flatMap((type: any) => {
    const targets = type.scope === "company" ? [{ id: "company", name: profile.companyName }] : type.scope === "vehicle" ? vehicles : personnel;
    return targets.map((target: any) => {
      const doc = documents.find((d: any) => d.documentTypeId === type.id && d.scope === type.scope &&
        (type.scope === "company" ? !d.vehicleId && !d.crewId : type.scope === "vehicle" ? d.vehicleId === target.id : d.crewId === target.id));
      const policy = policies.find((p: any) => p.documentTypeId === type.id) ?? { version: 0, waivability: "unknown" };
      const events = history.filter((w: any) => w.documentTypeId === type.id && w.scope === type.scope && w.targetId === target.id);
      const waiver = events[0];
      const approved = Boolean(doc?.status === "approved" && (!type.requiresExpiry || doc.expiresOn) && (!doc.expiresOn || doc.expiresOn >= today));
      const waived = waiverApplies(waiver, policy, type, at);
      const state = approved ? "approved" : waived ? "waived" : doc?.expiresOn && doc.expiresOn < today ? "expired" :
        !doc || type.requiresExpiry && !doc.expiresOn ? "missing" : doc.status;
      return { documentTypeId: type.id, nameEs: type.nameEs, nameEn: type.nameEn, scope: type.scope,
        targetId: target.id, targetName: target.name, state, approved, waived, documentId: doc?.id ?? null,
        waiverVersion: waiver?.version ?? 0,
        waiver: audit ? waiver ?? null : waived ? { effectiveAt: waiver.effectiveAt, expiresAt: waiver.expiresAt } : null,
        policy, history: audit ? events : [] };
    });
  });
  return { ...base, available: true, waiverAvailable, requirements };
}
export async function onboardingQueue() {
  return db.transaction(async tx => {
    const profiles = await tx.select({ id: moverProfiles.id }).from(moverProfiles);
    const rows = [];
    for (const profile of profiles) rows.push(await onboardingProjection(profile.id, tx));
    return rows;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
