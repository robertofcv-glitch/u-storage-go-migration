import { and, desc, eq, getTableColumns, getTableName, inArray, isNull, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { db } from "../db";
import { partnerCrews, partnerVehicles, personnelOperationalProfiles as profiles, personnelCredentialDecisions as decisions,
  serviceAllocationReceipts as receipts, partnerDocuments, documentTypes, operationalServices, assignmentCrews, dispatchAssignments } from "@shared/schema";
import { credentialCommand, personnelPreferences, type OperationalFunction } from "@shared/serviceAllocation";
import { canonical } from "@shared/finalOffer";
import { lockCompany } from "./vehicleAvailability";
import { PersonnelError } from "./personnel";
import { authorizeServiceCommand } from "./serviceExecution";
import { assertCompanyCommand } from "../companyCommandAuthority";
import * as allocationTables from "@shared/serviceAllocationSchema";
import { formatDateOnly } from "@shared/timezone";
import { moverProfiles } from "@shared/schema";

export const allocationHash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
/** Catalogue edits use the exclusive counterpart. Acquire before quote/company. */
export async function lockAllocationEvidence(tx: any) {
  await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended('personnel-credential-catalogue',0))`);
}
export async function allocationSchemaReady(tx: any) {
  const r = await tx.execute(sql`select to_regclass('public.personnel_operational_profiles') is not null
    and to_regclass('public.personnel_credential_decisions') is not null
    and to_regclass('public.service_allocations') is not null
    and to_regclass('public.service_vehicle_requests') is not null
    and to_regclass('public.service_allocation_receipts') is not null
    and to_regclass('public.quote_vehicle_selections') is not null
    and to_regprocedure('public.service_allocation_scope_guard()') is not null
    and (select count(*)=10 from pg_trigger where tgname in
      ('operational_profile_scope','credential_decision_scope','service_allocation_scope','vehicle_request_scope',
       'credential_decision_retained','allocation_receipt_retained','credential_decision_changed','operational_capabilities_changed',
       'personnel_document_eligibility_changed','personnel_document_requirements_changed')
      and not tgisinternal and tgenabled in ('O','A')) as ready`);
  if (r.rows[0]?.ready !== true) return false;
  const columns = Object.values(allocationTables).flatMap(t => Object.values(getTableColumns(t))
    .map(c => `${getTableName(t)}.${c.name}`));
  const existing = await tx.execute(sql`select table_name,column_name from information_schema.columns
    where table_schema='public' and table_name in (${sql.join(Object.values(allocationTables).map(t => sql`${getTableName(t)}`), sql`,`)})`);
  const present = new Set(existing.rows.map((r: any) => `${r.table_name}.${r.column_name}`));
  return columns.every(c => present.has(c));
}
export async function requireAllocationSchema(tx: any) {
  if (!await allocationSchemaReady(tx)) throw new PersonnelError(
    "La asignación requiere preparación técnica. No se cambió ningún recurso. / Allocation setup required; no resources changed.", 503);
}
export async function allocationReplay(tx: any, scope: string, key: string, fingerprint: string) {
  const [r] = await tx.select().from(receipts).where(and(eq(receipts.scope, scope), eq(receipts.key, key)));
  if (r && r.fingerprint !== fingerprint) throw new PersonnelError("La clave corresponde a otra operación / Command key reused");
  return r?.result;
}
export async function allocationReceipt(tx: any, scope: string, key: string, fingerprint: string, result: any) {
  const saved = JSON.parse(JSON.stringify(result));
  await tx.insert(receipts).values({ scope, key, fingerprint, result: saved });
  return saved;
}
export type AllocationActor = { userId: string; activeRole?: string | null; companyId?: string; membershipId?: string };
export async function operationsAuthority(tx: any, actor: AllocationActor) {
  await authorizeServiceCommand(tx, actor.userId, actor.activeRole, "approve_operations");
}
export async function managerAuthority(tx: any, actor: AllocationActor, companyId: string, permission: "dispatch:manage" | "fleet:manage" = "dispatch:manage") {
  await assertCompanyCommand(tx, companyId, { userId: actor.userId, companyId: actor.companyId || "", membershipId: actor.membershipId || "", permission });
}
export async function credentialEvidence(tx: any, companyId: string, crewId: string, through = new Date()) {
  // No private metadata/bytes selected, even for staff. No implied waiver/file.
  const types = await tx.select({ id: documentTypes.id, nameEs: documentTypes.nameEs, updatedAt: documentTypes.updatedAt,
    requiresExpiry: documentTypes.requiresExpiry }).from(documentTypes).where(and(eq(documentTypes.scope, "personnel"),
      eq(documentTypes.isRequired, true), eq(documentTypes.handlingMode, "review"), eq(documentTypes.isActive, true), isNull(documentTypes.archivedAt))).orderBy(documentTypes.id);
  const files = await tx.select({ id: partnerDocuments.id, typeId: partnerDocuments.documentTypeId, status: partnerDocuments.status,
    expiresOn: partnerDocuments.expiresOn, reviewedAt: partnerDocuments.reviewedAt }).from(partnerDocuments).where(and(
      eq(partnerDocuments.moverProfileId, companyId), eq(partnerDocuments.crewId, crewId),
      eq(partnerDocuments.handlingMode, "review"), eq(partnerDocuments.isCurrent, true)));
  const company = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, companyId) });
  const date = formatDateOnly(through, { timezone: company?.operatingTimezone || undefined });
  const requirements = types.map((t: any) => {
    const f = files.find((f: any) => f.typeId === t.id);
    const state = !f ? "missing" : f.expiresOn && f.expiresOn < date ? "expired" :
      t.requiresExpiry && !f.expiresOn ? "expiry_required" : f.status;
    return { id: t.id, nameEs: t.nameEs, revision: t.updatedAt, documentId: f?.id, state,
      expiresOn: f?.expiresOn || null, reviewedAt: f?.reviewedAt || null };
  });
  return { requirements, date, complete: requirements.every((r: any) => r.state === "approved"),
    fingerprint: allocationHash(requirements) };
}
export async function credentialProjection(tx: any, companyId: string, crewId: string, through = new Date()) {
  const person = await tx.query.partnerCrews.findFirst({ where: and(eq(partnerCrews.id, crewId), eq(partnerCrews.moverProfileId, companyId)) });
  if (!person) throw new PersonnelError("Persona no encontrada / Person not found", 404);
  const profile = await tx.query.personnelOperationalProfiles.findFirst({ where: eq(profiles.crewId, crewId) }) ||
    { crewId, companyId, capabilities: [], habitualVehicleId: null, version: 0 };
  const history = await tx.select().from(decisions).where(and(eq(decisions.crewId, crewId), eq(decisions.companyId, companyId))).orderBy(desc(decisions.version));
  const evidence = await credentialEvidence(tx, companyId, crewId, through);
  const approvals: Record<string, any> = {};
  for (const fn of ["driver", "helper"] as OperationalFunction[]) {
    const d = history.find((d: any) => d.function === fn);
    const driverValid = fn !== "driver" || !!person.licenseClass && !!person.licenseExpiresOn &&
      person.licenseExpiresOn >= evidence.date;
    const functionEvidenceCurrent = fn !== "driver" ||
      allocationHash((d?.evidence as any)?.license) === allocationHash({ licenseClass: person.licenseClass, licenseExpiresOn: person.licenseExpiresOn });
    const valid = person.isActive && person.identityKind === "individual" && profile.capabilities.includes(fn) &&
      d?.status === "approved" && (d.evidence as any)?.fingerprint === evidence.fingerprint && evidence.complete && driverValid && functionEvidenceCurrent;
    approvals[fn] = { status: d?.status || "pending", valid: !!valid,
      reason: valid ? undefined : !driverValid ? "Licencia incompleta o vencida / License missing or expired" :
        !evidence.complete ? "Revisa los documentos requeridos / Review required documents" : "Requiere aprobación vigente / Current approval required",
      decisionId: d?.id };
  }
  const affectedServices = await tx.select({ id: operationalServices.id, assignmentId: dispatchAssignments.id }).from(assignmentCrews)
    .innerJoin(dispatchAssignments, eq(dispatchAssignments.id, assignmentCrews.assignmentId))
    .innerJoin(operationalServices, eq(operationalServices.assignmentId, dispatchAssignments.id))
    .where(and(eq(assignmentCrews.crewId, crewId), isNull(operationalServices.completedAt), isNull(operationalServices.cancelledAt),
      sql`${dispatchAssignments.endsAt} > now()`));
  const { serviceAllocations } = await import("@shared/schema");
  const drafts = await tx.select({ id: operationalServices.id, assignmentId: dispatchAssignments.id }).from(serviceAllocations)
    .innerJoin(dispatchAssignments, eq(dispatchAssignments.id, serviceAllocations.assignmentId))
    .innerJoin(operationalServices, eq(operationalServices.assignmentId, dispatchAssignments.id))
    .where(and(eq(serviceAllocations.companyId, companyId),
      sql`${serviceAllocations.draft} @> ${JSON.stringify([{ crewId }])}::jsonb`,
      isNull(operationalServices.completedAt), isNull(operationalServices.cancelledAt), sql`${dispatchAssignments.endsAt} > now()`));
  for (const d of drafts) if (!affectedServices.some((s: any) => s.id === d.id)) affectedServices.push(d);
  return { person: { id: person.id, name: person.name, identityKind: person.identityKind, isActive: person.isActive },
    profile, decisions: history, approvals, requirements: evidence.requirements, affectedServices };
}
export async function savePersonnelPreferences(crewId: string, raw: unknown, actor: AllocationActor) {
  const b = personnelPreferences.parse(raw);
  return db.transaction(async tx => {
    await lockAllocationEvidence(tx);
    await requireAllocationSchema(tx);
    await lockCompany(tx, b.expectedCompanyId);
    await managerAuthority(tx, actor, b.expectedCompanyId, "fleet:manage");
    const p = await credentialProjection(tx, b.expectedCompanyId, crewId);
    if (p.person.identityKind !== "individual") throw new PersonnelError("Revisa primero la identidad individual / Individual identity required");
    if (p.profile.version !== b.expectedVersion) throw new PersonnelError("El perfil cambió; recarga / Profile changed; refresh");
    if (b.habitualVehicleId) {
      const v = await tx.query.partnerVehicles.findFirst({ where: and(eq(partnerVehicles.id, b.habitualVehicleId),
        eq(partnerVehicles.moverProfileId, b.expectedCompanyId), eq(partnerVehicles.isActive, true)) });
      if (!v) throw new PersonnelError("Selecciona una unidad activa de tu empresa / Select an owned active vehicle", 400);
    }
    const values = { crewId, companyId: b.expectedCompanyId, capabilities: b.capabilities,
      habitualVehicleId: b.habitualVehicleId, version: b.expectedVersion + 1, updatedAt: new Date() };
    values.capabilities.sort();
    await tx.insert(profiles).values(values).onConflictDoUpdate({ target: profiles.crewId, set: values });
    return credentialProjection(tx, b.expectedCompanyId, crewId);
  });
}
export async function decideCredential(crewId: string, raw: unknown, actor: AllocationActor) {
  const b = credentialCommand.parse(raw), scope = "credential:" + crewId, fingerprint = allocationHash({ b, actor });
  return db.transaction(async tx => {
    await lockAllocationEvidence(tx);
    await requireAllocationSchema(tx);
    await operationsAuthority(tx, actor);
    await lockCompany(tx, b.companyId);
    const projection = await credentialProjection(tx, b.companyId, crewId);
    const prior = await allocationReplay(tx, scope, b.key, fingerprint); if (prior) return prior;
    if (projection.profile.version !== b.expectedVersion) throw new PersonnelError("La revisión cambió; recarga / Review changed; refresh");
    if (projection.person.identityKind !== "individual" || !projection.person.isActive ||
        !projection.profile.capabilities.includes(b.function)) throw new PersonnelError("Configura la función de una persona activa / Configure an active individual's capability");
    const person = (await tx.query.partnerCrews.findFirst({ where: eq(partnerCrews.id, crewId) }))!;
    const evidence = { ...await credentialEvidence(tx, b.companyId, crewId),
      license: { licenseClass: person.licenseClass, licenseExpiresOn: person.licenseExpiresOn } };
    if (b.status === "approved" && !evidence.complete) throw new PersonnelError("Revisa los documentos antes de aprobar la función / Review required documents before approving");
    if (b.status === "approved" && b.function === "driver" && (!person.licenseClass || !person.licenseExpiresOn ||
      person.licenseExpiresOn < evidence.date))
      throw new PersonnelError("Completa la licencia vigente antes de aprobar Conductor / Current license setup required before driver approval");
    // Empty requirements are not an approval. This explicit attributed decision
    // still requires a reason and evidence reference, even with no catalogue types.
    const version = projection.profile.version + 1;
    await tx.insert(decisions).values({ crewId, companyId: b.companyId, function: b.function, status: b.status,
      reason: b.reason, evidenceReference: b.evidenceReference, reviewerId: actor.userId, version, evidence });
    await tx.insert(profiles).values({ ...projection.profile, version, updatedAt: new Date() })
      .onConflictDoUpdate({ target: profiles.crewId, set: { version, updatedAt: new Date() } });
    return allocationReceipt(tx, scope, b.key, fingerprint, await credentialProjection(tx, b.companyId, crewId));
  });
}
