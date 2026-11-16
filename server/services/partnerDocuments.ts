import { and, asc, desc, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { documentTypes, documentTypeEvents, moverProfiles, partnerDocuments, partnerDocumentEvents, partnerVehicles, partnerCrews, users } from "@shared/schema";
import { DOCUMENT_MAX_BYTES, PARTNER_DOCUMENT_TEMPLATES } from "@shared/partnerDocuments";
import { moverLifecycle } from "@shared/moverLifecycle";

export class DocumentError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const fail = (status: number, message: string): never => { throw new DocumentError(status, message); };
const { fileData: _fileData, ...metadata } = getTableColumns(partnerDocuments);
const catalogueInput = z.object({
  key: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
  nameEs: z.string().trim().min(1).max(200), nameEn: z.string().trim().min(1).max(200),
  descriptionEs: z.string().max(2000).nullable().optional(),
  descriptionEn: z.string().max(2000).nullable().optional(),
  scope: z.enum(["company", "vehicle", "personnel"]).default("company"),
  handlingMode: z.enum(["private", "review"]).optional(),
  requiresExpiry: z.boolean().default(false), isRequired: z.boolean().default(false),
  isActive: z.boolean().default(true), sortOrder: z.number().int().min(0).max(100000).default(0),
}).strict();

export function validExpiry(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ||
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value)
    return fail(400, "Invalid expiration date / Fecha de vencimiento inválida");
  return value;
}
export function safeDocumentName(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 255)
    return fail(400, "Invalid filename / Nombre de archivo inválido");
  return value.replace(/[^\p{L}\p{N} ._()-]/gu, "_").replace(/^[. ]+/, "_").slice(0, 160);
}
export function validateDocumentUpload(body: any) {
  const fileName = safeDocumentName(body?.fileName);
  const encoded = body?.fileData;
  if (typeof encoded !== "string" || !encoded.length || encoded.length > Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4)
    return fail(413, "File must be at most 10 MB / Máximo 10 MB");
  const decodedSize = encoded.length / 4 * 3 - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
  if (decodedSize > DOCUMENT_MAX_BYTES) return fail(413, "File must be at most 10 MB / Máximo 10 MB");
  // A flat invalid-character test plus canonical round trip avoids a repeating
  // group regex exhausting the JS stack on legitimate multi-megabyte uploads.
  if (encoded.length % 4 || /[^A-Za-z0-9+/=]/.test(encoded))
    return fail(400, "Invalid base64 file");
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.toString("base64") !== encoded) return fail(400, "Invalid base64 file");
  if (!bytes.length || bytes.length > DOCUMENT_MAX_BYTES) return fail(413, "File must be at most 10 MB / Máximo 10 MB");
  const fileType = body.fileType;
  const pdf = bytes.subarray(0, 5).equals(Buffer.from("%PDF-")) && bytes.subarray(-1024).includes(Buffer.from("%%EOF"));
  const png = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) &&
    bytes.length >= 24 && bytes.subarray(-8, -4).toString("ascii") === "IEND";
  const jpg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
    bytes[bytes.length - 2] === 255 && bytes[bytes.length - 1] === 217;
  if (!(fileType === "application/pdf" && pdf && /\.pdf$/i.test(fileName)) &&
      !(fileType === "image/png" && png && /\.png$/i.test(fileName)) &&
      !(fileType === "image/jpeg" && jpg && /\.jpe?g$/i.test(fileName)))
    return fail(400, "Only matching PDF, JPEG or PNG files / Solo archivos PDF, JPEG o PNG válidos");
  return { fileName, fileType: fileType as string, fileData: encoded, fileSize: bytes.length, expiresOn: validExpiry(body.expiresOn) };
}

export async function documentCatalogue(partner = false) {
  return db.select().from(documentTypes).where(partner ? and(eq(documentTypes.isActive, true), isNull(documentTypes.archivedAt)) : undefined)
    .orderBy(asc(documentTypes.sortOrder), asc(documentTypes.key));
}
export async function saveDocumentType(id: string | null, input: unknown, actorId?: string) {
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('personnel-credential-catalogue',0))`);
    if (!id) {
      const parsed = catalogueInput.parse(input);
      const handlingMode = parsed.isRequired ? "review" : "private";
      if (parsed.handlingMode && parsed.handlingMode !== handlingMode)
        return fail(400, "Required documents must use U-Storage review; other documents are internal / Los documentos obligatorios requieren revisión de U-Storage; los demás son internos");
      const [created] = await tx.insert(documentTypes).values({ ...parsed, handlingMode }).returning();
      await tx.insert(documentTypeEvents).values({ documentTypeId: created.id, actorId, action: "created", configuration: created });
      return created;
    }
    const [old] = await tx.select().from(documentTypes).where(eq(documentTypes.id, id)).for("update");
    if (!old) return fail(404, "Document type not found");
    // Strict whitelist; updates may be partial, but never accept archive timestamps or IDs.
    const patch = catalogueInput.partial().parse(input);
    // Zod applies inner defaults even through partial(). A metadata-only patch
    // must not reset required/review classification, scope, expiry or activity.
    for (const key of Object.keys(patch) as Array<keyof typeof patch>) {
      if (!Object.prototype.hasOwnProperty.call(input, key)) delete patch[key];
    }
    // U-Storage classifies the catalogue. Never infer visibility from an upload
    // payload or silently reclassify existing types/files on a metadata-only edit.
    if (patch.isRequired !== undefined || patch.handlingMode !== undefined) {
      const handlingMode = (patch.isRequired ?? old.isRequired) ? "review" : "private";
      if (patch.handlingMode && patch.handlingMode !== handlingMode)
        return fail(400, "Required documents must use U-Storage review; other documents are internal / Los documentos obligatorios requieren revisión de U-Storage; los demás son internos");
      patch.handlingMode = handlingMode;
    }
    if (old.archivedAt && patch.isActive)
      return fail(409, "Archived types cannot be reactivated / Los tipos archivados no se pueden reactivar");
    if (patch.scope && patch.scope !== old.scope || patch.handlingMode && patch.handlingMode !== old.handlingMode) {
      const [used] = await tx.select({ id: partnerDocuments.id }).from(partnerDocuments)
        .where(eq(partnerDocuments.documentTypeId, id)).limit(1);
      if (used) return fail(409, "Existing files retain their scope and visibility. Create a new type / Crea un tipo nuevo");
    }
    const [updated] = await tx.update(documentTypes).set({ ...patch, updatedAt: new Date() })
      .where(eq(documentTypes.id, id)).returning();
    await tx.insert(documentTypeEvents).values({ documentTypeId: id, actorId, action: "updated", configuration: updated });
    return updated;
  });
}
export async function archiveDocumentType(id: string, actorId?: string) {
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('personnel-credential-catalogue',0))`);
    const [row] = await tx.update(documentTypes).set({ archivedAt: new Date(), isActive: false, updatedAt: new Date() })
      .where(eq(documentTypes.id, id)).returning();
    if (!row) return fail(404, "Document type not found");
    await tx.insert(documentTypeEvents).values({ documentTypeId: id, actorId, action: "archived", configuration: row });
    return row;
  });
}
export async function installDocumentTemplates(actorId?: string) {
  await db.transaction(async tx => {
  const created = await tx.insert(documentTypes).values(PARTNER_DOCUMENT_TEMPLATES.map(([key, nameEs, nameEn, scope, requiresExpiry], i) => ({
    key: `example-${key}`, nameEs, nameEn, scope, requiresExpiry, isRequired: false, handlingMode: "private", sortOrder: 100 + i,
    descriptionEs: "Ejemplo opcional; depende de la jurisdicción y operación. No es una lista legal completa.",
    descriptionEn: "Optional example; depends on jurisdiction and operations. Not a complete legal checklist.",
  }))).onConflictDoNothing({ target: documentTypes.key }).returning();
  if (created.length) await tx.insert(documentTypeEvents).values(created.map(configuration => ({
    documentTypeId: configuration.id, actorId, action: "template_installed", configuration,
  })));
  });
  return documentCatalogue();
}
export async function documentVehicles(companyId: string) {
  return db.select({ id: partnerVehicles.id, name: partnerVehicles.name, registration: partnerVehicles.registration, isActive: partnerVehicles.isActive })
    .from(partnerVehicles).where(eq(partnerVehicles.moverProfileId, companyId));
}
export async function listLibrary(companyId?: string, admin = false, includePersonnel = true) {
  const rows = await db.select({
    document: metadata, documentType: documentTypes, companyName: moverProfiles.companyName,
    vehicleName: partnerVehicles.name, crewName: partnerCrews.name, reviewerName: users.fullName,
    companyStatus: moverProfiles.partnerStatus,
  }).from(partnerDocuments)
    .innerJoin(documentTypes, eq(documentTypes.id, partnerDocuments.documentTypeId))
    .innerJoin(moverProfiles, eq(moverProfiles.id, partnerDocuments.moverProfileId))
    .leftJoin(partnerVehicles, eq(partnerVehicles.id, partnerDocuments.vehicleId))
    .leftJoin(partnerCrews, eq(partnerCrews.id, partnerDocuments.crewId))
    .leftJoin(users, eq(users.id, partnerDocuments.reviewerId))
    .where(and(companyId ? eq(partnerDocuments.moverProfileId, companyId) : undefined,
      !includePersonnel ? isNull(partnerDocuments.crewId) : undefined,
      admin ? eq(partnerDocuments.handlingMode, "review") : undefined))
    .orderBy(desc(partnerDocuments.uploadedAt), desc(partnerDocuments.id));
  return rows.map(({ document, companyStatus, ...rest }) => ({ ...document, ...rest, companyLifecycle: moverLifecycle(companyStatus) }));
}
export async function getLibraryDocument(id: string, companyId?: string, admin = false) {
  const [row] = await db.select().from(partnerDocuments).where(and(eq(partnerDocuments.id, id),
    companyId ? eq(partnerDocuments.moverProfileId, companyId) : undefined,
    admin ? eq(partnerDocuments.handlingMode, "review") : undefined));
  if (!row) return fail(404, "Document not found / Documento no encontrado");
  return row;
}
export async function uploadLibraryDocument(companyId: string, actorId: string, body: any, sourceId?: string) {
  if (!body || typeof body.documentTypeId !== "string" || body.documentTypeId.length > 100 ||
      body.vehicleId != null && (typeof body.vehicleId !== "string" || body.vehicleId.length > 100) ||
      body.crewId != null && (typeof body.crewId !== "string" || body.crewId.length > 100))
    return fail(400, "Invalid document target");
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended('personnel-credential-catalogue',0))`);
    // All uploads take the type lock before the company lock. Catalogue edits
    // take the same type lock, reviews the same company lock.
    const [type] = await tx.select().from(documentTypes).where(eq(documentTypes.id, body.documentTypeId || "")).for("update");
    if (!type || !type.isActive || type.archivedAt) return fail(409, "Document type is inactive or archived / Tipo inactivo o archivado");
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"availability-company:" + companyId},0))`);
    await tx.select({ id: moverProfiles.id }).from(moverProfiles).where(eq(moverProfiles.id, companyId)).for("update");
    let uploadBody = body;
    if (sourceId) {
      const [source] = await tx.select().from(partnerDocuments).where(and(eq(partnerDocuments.id, sourceId),
        eq(partnerDocuments.moverProfileId, companyId), eq(partnerDocuments.handlingMode, "private")));
      if (!source) return fail(404, "Private source not found");
      if (body.confirmSharing !== true || !type.isRequired || type.handlingMode !== "review" || source.scope !== type.scope)
        return fail(400, "Explicit sharing confirmation and a matching review type required");
      uploadBody = { ...source, vehicleId: source.vehicleId, crewId: source.crewId, expiresOn: body.expiresOn ?? source.expiresOn };
    }
    const upload = validateDocumentUpload(uploadBody);
    if (type.requiresExpiry && !upload.expiresOn) return fail(400, "Expiration date required / Fecha de vencimiento requerida");
    const vehicleId = uploadBody.vehicleId || null;
    const crewId = uploadBody.crewId || null;
    if ((type.scope === "vehicle") !== !!vehicleId) return fail(400, "Select the correct company or vehicle target");
    if ((type.scope === "personnel") !== !!crewId) return fail(400, "Select the correct personnel target");
    if (crewId) {
      const [person] = await tx.select().from(partnerCrews).where(and(eq(partnerCrews.id, crewId), eq(partnerCrews.moverProfileId, companyId)));
      if (!person) return fail(404, "Owned personnel not found");
    }
    if (vehicleId) {
      const [vehicle] = await tx.select().from(partnerVehicles).where(and(eq(partnerVehicles.id, vehicleId),
        eq(partnerVehicles.moverProfileId, companyId))).for("update");
      if (!vehicle) return fail(404, "Owned vehicle not found");
      if (!vehicle.isActive) return fail(409, "Vehicle is inactive");
    }
    const target = and(eq(partnerDocuments.moverProfileId, companyId), eq(partnerDocuments.documentTypeId, type.id),
      vehicleId ? eq(partnerDocuments.vehicleId, vehicleId) : isNull(partnerDocuments.vehicleId),
      crewId ? eq(partnerDocuments.crewId, crewId) : isNull(partnerDocuments.crewId), eq(partnerDocuments.isCurrent, true));
    await tx.update(partnerDocuments).set({ isCurrent: false }).where(target);
    const [document] = await tx.insert(partnerDocuments).values({
      ...upload, moverProfileId: companyId, documentTypeId: type.id, vehicleId, crewId, scope: type.scope,
      handlingMode: type.handlingMode, status: type.handlingMode === "private" ? "saved" : "submitted", uploadedBy: actorId,
    }).returning(metadata);
    await tx.insert(partnerDocumentEvents).values({
      documentId: document.id, actorId, action: sourceId ? "submitted_private_copy" : type.handlingMode === "private" ? "saved" : "submitted",
    });
    return document;
  });
}
export async function reviewLibraryDocument(id: string, actorId: string, input: unknown,
  operationalScope?: { companyId: string; crewId: string; activeRole?: string }) {
  const { status, reviewNote } = z.object({ status: z.enum(["approved", "rejected", "changes_requested"]), reviewNote: z.string().trim().max(2000).optional() }).strict().parse(input);
  if (status !== "approved" && !reviewNote) return fail(400, "Review reason required / Motivo de revisión requerido");
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended('personnel-credential-catalogue',0))`);
    if (operationalScope) await (await import("./personnelCredentials")).operationsAuthority(tx,
      { userId: actorId, activeRole: operationalScope.activeRole });
    const [initial] = await tx.select({ companyId: partnerDocuments.moverProfileId }).from(partnerDocuments)
      .where(and(eq(partnerDocuments.id, id), eq(partnerDocuments.handlingMode, "review")));
    if (!initial) return fail(404, "Document not found");
    if (operationalScope) {
      const [document] = await tx.select({ companyId: partnerDocuments.moverProfileId, crewId: partnerDocuments.crewId,
        scope: partnerDocuments.scope }).from(partnerDocuments).where(eq(partnerDocuments.id, id));
      if (document?.companyId !== operationalScope.companyId || document?.crewId !== operationalScope.crewId ||
        document?.scope !== "personnel") return fail(404, "Document not found");
    }
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"availability-company:" + initial.companyId},0))`);
    await tx.select({ id: moverProfiles.id }).from(moverProfiles).where(eq(moverProfiles.id, initial.companyId)).for("update");
    const [updated] = await tx.update(partnerDocuments).set({
      status, reviewNote: reviewNote || null, reviewedAt: new Date(), reviewerId: actorId, updatedAt: new Date(),
    }).where(and(eq(partnerDocuments.id, id), eq(partnerDocuments.handlingMode, "review"),
      eq(partnerDocuments.isCurrent, true), inArray(partnerDocuments.status, ["submitted", "pending"]))).returning(metadata);
    if (!updated) return fail(409, "This version was replaced or already reviewed. Reload / Versión reemplazada o ya revisada. Recarga");
    await tx.insert(partnerDocumentEvents).values({ documentId: id, actorId, action: status, note: reviewNote || null });
    return updated;
  });
}
export async function libraryHistory(id: string, companyId?: string, admin = false) {
  const document = await getLibraryDocument(id, companyId, admin);
  const events = await db.select({ ...getTableColumns(partnerDocumentEvents), actorName: users.fullName })
    .from(partnerDocumentEvents).leftJoin(users, eq(users.id, partnerDocumentEvents.actorId))
    .where(eq(partnerDocumentEvents.documentId, id)).orderBy(asc(partnerDocumentEvents.createdAt));
  if (!events.length) {
    return [
      { id: `legacy-upload-${id}`, documentId: id, actorId: document.uploadedBy, actorName: null,
        action: "legacy_upload", note: null, createdAt: document.uploadedAt },
      ...(document.reviewedAt ? [{ id: `legacy-review-${id}`, documentId: id, actorId: document.reviewerId, actorName: null,
        action: document.status, note: document.reviewNote, createdAt: document.reviewedAt }] : []),
    ];
  }
  return events;
}
export async function deletePrivateDocuments(id: string, companyId: string) {
  return db.transaction(async tx => {
    await tx.select({ id: moverProfiles.id }).from(moverProfiles).where(eq(moverProfiles.id, companyId)).for("update");
    const [document] = await tx.select(metadata).from(partnerDocuments)
      .where(and(eq(partnerDocuments.id, id), eq(partnerDocuments.moverProfileId, companyId)));
    if (!document) return fail(404, "Document not found");
    if (document.handlingMode !== "private") return fail(409, "Shared versions and review evidence are retained / Se conserva el historial compartido");
    await tx.delete(partnerDocuments).where(and(eq(partnerDocuments.moverProfileId, companyId),
      eq(partnerDocuments.documentTypeId, document.documentTypeId), eq(partnerDocuments.handlingMode, "private"),
      document.vehicleId ? eq(partnerDocuments.vehicleId, document.vehicleId) : isNull(partnerDocuments.vehicleId),
      document.crewId ? eq(partnerDocuments.crewId, document.crewId) : isNull(partnerDocuments.crewId)));
  });
}
