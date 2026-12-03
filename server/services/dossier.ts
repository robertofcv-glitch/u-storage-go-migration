import { and, eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { db, getAccountDatabase, inQuoteCommercialTransaction } from "../db";
import { dossierEntries, serviceEvidenceFiles, quotes, operationalServices, quoteIntakeAttachments, quoteActivityLog, users } from "@shared/schema";
import { administrativeWorkStage } from "@shared/quoteAdministrativeProgression";
import type { DossierProvenance, DossierSource } from "@shared/dossier";
import { isValidTimezone } from "@shared/timezone";
import { commercialEvidence, retainedReviewOfferLocked, setAuditActor } from "./quoteLifecycle";
import { DossierError, validateDossierFile } from "./dossierFiles";
import { legacyBinaryData, binaryKey, binaryHash, type BinaryReference } from "./dossierBinaryStore";
import { configuredDossierStore, stagePrivateDossierBinary, commitPrivateDossierBinary } from "./dossierBinaryPersistence";

export async function dossierReady(tx: any = db) {
  const r = await tx.execute(sql`select to_regclass('public.dossier_entries') is not null
    and to_regclass('public.service_evidence_files') is not null as ready`);
  return r.rows[0]?.ready === true;
}
export async function recordDossierEntry(tx: any, input: {
  quote: any; service?: any; source: DossierSource; sourceId: string;
  actorId: string | null; section: string; operation: "upload" | "generation";
  system?: boolean; key?: string; fingerprint?: string; materialOrigin?: string;
  binary?: { bytes: Buffer; mimeType: string; video?: DossierProvenance["video"] };
  variants?: Record<string, { bytes: Buffer; mimeType: string }>;
}) {
  if (!await dossierReady(tx)) throw new DossierError("Dossier storage is not available", 503);
  const actor = input.actorId ? (await getAccountDatabase().select({
    fullName: users.fullName, firstName: users.firstName, lastName: users.lastName,
  }).from(users).where(eq(users.id, input.actorId)).limit(1))[0] : null;
  const q = input.quote, service = input.service;
  const timezone = service?.snapshot?.timezone || q.finalReview?.preparationDraft?.serviceTimezone;
  const provenance: DossierProvenance = {
    operation: input.operation, module: service ? "service" : "quote",
    commercialStage: q.commercialStage || null,
    workQueueStage: q.commercialStage ? administrativeWorkStage(q.commercialStage, q) : null,
    serviceStage: service?.stage || null, section: input.section,
    actorId: input.actorId, actorName: actor?.fullName || [actor?.firstName, actor?.lastName].filter(Boolean).join(" ") || null,
    system: input.system ?? false, createdAt: new Date().toISOString(),
    timezone: isValidTimezone(timezone) ? timezone : "UTC",
    materialOrigin: input.materialOrigin || null, originRecordId: service?.id || q.id,
    ...(input.binary ? { verifiedMime: input.binary.mimeType, byteSize: input.binary.bytes.length,
      sha256: createHash("sha256").update(input.binary.bytes).digest("hex"),
      ...(input.binary.video ? { video: input.binary.video } : {}) } : {}),
    ...(input.variants ? { variants: Object.fromEntries(Object.entries(input.variants).map(([variant, binary]) =>
      [variant, { verifiedMime: binary.mimeType, byteSize: binary.bytes.length,
        sha256: createHash("sha256").update(binary.bytes).digest("hex") }])) } : {}),
  };
  const [entry] = await tx.insert(dossierEntries).values({
    quoteId: q.id, source: input.source, sourceId: input.sourceId,
    requestKey: input.key || null, fingerprint: input.fingerprint || null, provenance,
  }).returning();
  await tx.insert(quoteActivityLog).values({
    quoteId: q.id, actorId: input.actorId, actorName: provenance.actorName,
    actorType: input.system ? "system" : "admin",
    actionType: input.operation === "upload" ? "dossier.uploaded" : "dossier.generated",
    description: input.operation === "upload" ? "File uploaded" : "Document generated",
    descriptionEs: input.operation === "upload" ? "Archivo cargado" : "Documento generado",
    metadata: { dossierId: entry.id, source: input.source, sourceId: input.sourceId, provenance },
  });
  return entry;
}

/** New service evidence is additive. Never edits intake, inventory or agreement. */
export async function uploadDossierFile(input: {
  quoteId: string; serviceId?: string; actorId: string; section: "history" | "inventory" | "summary"; body: unknown;
}) {
  const file = await validateDossierFile(input.body);
  const fingerprint = createHash("sha256").update(JSON.stringify({
    fileName: file.fileName, mimeType: file.mimeType, section: input.section, serviceId: input.serviceId || null,
    actorId: input.actorId, materialOrigin: file.materialOrigin || null,
  })).update(file.bytes).digest("hex");
  return inQuoteCommercialTransaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + input.quoteId}, 0))`);
    if (!await dossierReady(tx)) throw new DossierError("Dossier storage is not available", 503);
    await tx.execute(sql`select id from quotes where id=${input.quoteId} for update`);
    const q = await tx.query.quotes.findFirst({ where: eq(quotes.id, input.quoteId) });
    if (!q) throw new DossierError("Quote not found", 404);
    const prior = await tx.query.dossierEntries.findFirst({ where: and(
      eq(dossierEntries.quoteId, q.id), eq(dossierEntries.requestKey, file.key),
    ) });
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new DossierError("Retry key belongs to a different file", 409);
      return { id: prior.sourceId, duplicate: true, quoteReviewVersion: q.quoteReviewVersion };
    }
    await tx.execute(sql`select id from operational_services where quote_id=${q.id} for update`);
    const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) });
    if (input.serviceId && service?.id !== input.serviceId) throw new DossierError("Service is not linked to this quote", 404);
    if (!input.serviceId) {
      const stage = q.isPartial ? "draft" : q.commercialStage;
      if (service || !["draft", "under_review"].includes(stage || "")) throw new DossierError("Quote uploads are locked at this stage");
      if (file.expectedReviewVersion === undefined || q.quoteReviewVersion !== file.expectedReviewVersion)
        throw new DossierError("Quote changed; reload before uploading");
      const evidence = await commercialEvidence(tx, q);
      if (evidence.hasFundsOrUncertainty || evidence.hasSentCommitment || evidence.hasOutcomeEvidence || await retainedReviewOfferLocked(tx, q))
        throw new DossierError("Existing commitments remain protected");
    }
    const count = await tx.execute(sql`select
      (select count(*) from quote_intake_attachments where quote_id=${q.id}) +
      (select count(*) from service_evidence_files where quote_id=${q.id}) as total`);
    if (Number(count.rows[0].total) >= 100) throw new DossierError("The dossier allows up to 100 uploaded files", 400);
    const store = configuredDossierStore();
    const source = input.serviceId ? "service_file" : "intake";
    // Stable per-quote request identity allows reconciliation after an ambiguous PUT.
    const sourceId = createHash("sha256").update(`${q.id}:${file.key}`).digest("hex").slice(0, 32);
    if (!store) {
      const ready = (await tx.execute(sql`select to_regclass('public.dossier_binary_objects') is not null as ready`)).rows[0]?.ready;
      if (ready && (await tx.execute(sql`select source_id from dossier_binary_objects where source=${source} and source_id=${sourceId}`)).rows.length)
        throw new DossierError("A private write is pending; restore its approved target before retrying", 503);
    }
    const identity = { quoteId: q.id, source, sourceId, variant: "original" as const };
    const ref: BinaryReference | undefined = store ? { ...identity, target: store.target,
      key: binaryKey(identity), size: file.bytes.length, sha256: binaryHash(file.bytes) } : undefined;
    if (ref) await stagePrivateDossierBinary(ref, file.bytes, fingerprint);
    await setAuditActor(tx, input.actorId, "dossier.uploaded");
    const [row] = input.serviceId
      ? await tx.insert(serviceEvidenceFiles).values({ id: sourceId, quoteId: q.id,
        fileName: file.fileName, mimeType: file.mimeType, fileSize: file.bytes.length, fileData: ref ? "" : legacyBinaryData(file.bytes) }).returning()
      : await tx.insert(quoteIntakeAttachments).values({ id: sourceId, quoteId: q.id, fileName: file.fileName,
        mimeType: file.mimeType, fileSize: file.bytes.length, fileData: ref ? "" : legacyBinaryData(file.bytes), uploadedBy: input.actorId }).returning();
    if (ref) await commitPrivateDossierBinary(tx, ref);
    await recordDossierEntry(tx, { quote: q, service: input.serviceId ? service : undefined,
      source: input.serviceId ? "service_file" : "intake", sourceId: row.id,
      actorId: input.actorId, section: input.section, operation: "upload",
      key: file.key, fingerprint, binary: { bytes: file.bytes, mimeType: file.mimeType, video: file.video } });
    if (!input.serviceId) await tx.update(quotes).set({
      quoteReviewVersion: q.quoteReviewVersion + 1, updatedAt: new Date(),
    }).where(eq(quotes.id, q.id));
    return { id: row.id, duplicate: false, quoteReviewVersion: q.quoteReviewVersion + (input.serviceId ? 0 : 1) };
  });
}
