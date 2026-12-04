import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import {
  operationalServices, servicePreparations, serviceTimelineEvents, serviceSurveySettings as settings,
  serviceSurveyVersions as versions, serviceSurveyQuestions as questions, serviceSurveyOptions as options,
  serviceSurveyQuestionRevisions as revisions, serviceSurveyInvitations as invitations,
  serviceSurveyResponses as responses, serviceSurveyDeliveries as deliveries, serviceSurveyEvents as events,
} from "@shared/schema";
import {
  INITIAL_SERVICE_SURVEY, surveyDefinition, surveyStageEligible, surveyTrigger, validateSurveyAnswers,
  type SurveyDefinition, type SurveyProjection,
} from "@shared/serviceSurvey";
import { z } from "zod";
import { migrationModeEnabled } from "../migrationSafety";
import { logEvent } from "../privateLogging";

export class SurveyError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
export const digestSurveyToken = (token: string) => createHash("sha256").update(token).digest("hex");
function encryptionKey() {
  if (!process.env.SESSION_SECRET) throw new SurveyError("No está disponible la protección de enlaces.", 503);
  return createHash("sha256").update(`service-survey:v1:${process.env.SESSION_SECRET}`).digest();
}
export function encryptSurveyToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  return Buffer.concat([iv, cipher.update(token, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
}
export function decryptSurveyToken(value: string) {
  const bytes = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString("utf8");
}
export function surveyOrigin() {
  let origin: URL;
  try { origin = new URL(process.env.APP_URL || ""); } catch { throw new SurveyError("Configura la dirección HTTPS aprobada de la plataforma antes de compartir.", 503); }
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash)
    throw new SurveyError("La dirección de la plataforma debe ser un origen HTTPS aprobado.", 503);
  return origin.origin;
}
export const surveyUrl = (invitation: any) => `${surveyOrigin()}/encuesta#${decryptSurveyToken(invitation.tokenEncrypted)}`;
const tables = [settings, versions, questions, options, revisions, invitations, responses, deliveries, events];
/** Verify actual readable columns, not merely a declared Drizzle table. Never cache an unavailable result. */
export async function surveySchemaReady(tx: any = db) {
  try {
    const catalog = await tx.execute(sql`select count(*)::int as n from information_schema.tables
      where table_schema='public' and table_name in ('service_survey_settings','service_survey_versions',
      'service_survey_questions','service_survey_options','service_survey_question_revisions','service_survey_invitations',
      'service_survey_responses','service_survey_deliveries','service_survey_events')`);
    if (catalog.rows[0]?.n !== tables.length) return false;
    // Catalog inspection avoids issuing an invalid SQL statement in a parent completion transaction.
    const { getTableColumns, getTableName } = await import("drizzle-orm");
    const columns = await tx.execute(sql`select table_name,column_name from information_schema.columns where table_schema='public'
      and table_name like 'service_survey_%'`);
    for (const table of tables) {
      const present = new Set(columns.rows.filter((r: any) => r.table_name === getTableName(table)).map((r: any) => r.column_name));
      if (Object.values(getTableColumns(table)).some((c: any) => !present.has(c.name))) return false;
    }
    const integrity = await tx.execute(sql`select not exists(
      select 1 from (values
        ('service_survey_invitations','service_id'),('service_survey_invitations','token_hash'),
        ('service_survey_responses','service_id'),('service_survey_responses','invitation_id')
      ) required(relation,col) where not exists(
        select 1 from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=i.indkey[0]
        where i.indrelid=to_regclass('public.'||required.relation) and i.indisunique and i.indisvalid
          and i.indisready and i.indnatts=1 and i.indpred is null and a.attname=required.col
      )) as ready`);
    if (integrity.rows[0]?.ready !== true) return false;
    return true;
  } catch { return false; }
}
async function requireReady(tx: any = db) {
  if (!await surveySchemaReady(tx)) throw new SurveyError("Encuestas no disponibles. Revisa la preparación de la aplicación.", 503);
}
export async function surveyEvent(tx: any, actorId: string, type: string, serviceId: string | null = null, data: unknown = {}) {
  await tx.insert(events).values({ id: randomUUID(), actorId, type, serviceId, data });
}
async function saveDefinition(tx: any, definition: SurveyDefinition, previous: SurveyDefinition | null, actorId: string) {
  const next = structuredClone(definition);
  // Omitting a record is deactivation, never deletion or identity reuse.
  for (const old of previous?.questions || []) {
    if (!next.questions.some(q => q.id === old.id)) next.questions.push({ ...old, active: false });
  }
  const existingQuestions = await tx.select().from(questions);
  const existingOptions = await tx.select().from(options);
  const allOptions = new Set<string>();
  for (const q of next.questions) {
    const old = previous?.questions.find(p => p.id === q.id);
    if (!old && existingQuestions.some((p: any) => p.id === q.id)) throw new SurveyError("La identidad ya pertenece a otra pregunta.");
    if (old && (old.kind !== q.kind || old.overall !== q.overall))
      throw new SurveyError("Para cambiar la escala o reemplazar la medida, agrega una pregunta nueva y desactiva la anterior.");
    for (const o of old?.options || []) if (!q.options.some(p => p.id === o.id)) q.options.push({ ...o, active: false });
    await tx.insert(questions).values({ id: q.id, active: q.active, createdBy: actorId, updatedBy: actorId })
      .onConflictDoUpdate({ target: questions.id, set: { active: q.active, updatedBy: actorId, updatedAt: new Date() } });
    for (const o of q.options) {
      if (allOptions.has(o.id) || existingOptions.some((p: any) => p.id === o.id && p.questionId !== q.id))
        throw new SurveyError("Una opción no puede reutilizar la identidad de otra.");
      allOptions.add(o.id);
      await tx.insert(options).values({ id: o.id, questionId: q.id, active: o.active, createdBy: actorId, updatedBy: actorId })
        .onConflictDoNothing();
    }
    const oldComparable = old && { ...old, revision: 1 };
    const changed = !old || JSON.stringify({ ...q, revision: 1 }) !== JSON.stringify(oldComparable);
    q.revision = old ? old.revision + (changed ? 1 : 0) : 1;
    for (const o of q.options) await tx.update(options).set({ active: o.active, updatedBy: actorId, updatedAt: new Date() }).where(eq(options.id, o.id));
    if (changed) await tx.insert(revisions).values({ id: randomUUID(), questionId: q.id, revision: q.revision, definition: q, recordedBy: actorId });
  }
  const versionId = randomUUID();
  await tx.insert(versions).values({ id: versionId, definition: next, publishedBy: actorId });
  return { versionId, definition: next };
}
/** Called once after additive installation. The settings row is the durable initializer marker. */
export async function initializeServiceSurvey() {
  if (!await surveySchemaReady()) return false;
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('service-survey-publish'))`);
    if ((await tx.select().from(settings).where(eq(settings.id, "service"))).length) return;
    const initial = await saveDefinition(tx, INITIAL_SERVICE_SURVEY, null, "system:initial-survey");
    await tx.insert(settings).values({ id: "service", versionId: initial.versionId, updatedBy: "system:initial-survey" });
    await surveyEvent(tx, "system:initial-survey", "survey.initialized", null, { versionId: initial.versionId });
  });
  return true;
}
export async function readSurveyConfig() {
  if (!await surveySchemaReady()) return { ready: false };
  const [row] = await db.select().from(settings).where(eq(settings.id, "service"));
  if (!row) return { ready: false };
  const [version] = await db.select().from(versions).where(eq(versions.id, row.versionId));
  if (!version) return { ready: false };
  const history = await db.select().from(versions).orderBy(desc(versions.publishedAt)).limit(100);
  return { ready: true, versionId: row.versionId, definition: version.definition, trigger: row.trigger, versions: history };
}
export async function publishSurvey(raw: unknown, actorId: string) {
  const input = z.object({ expectedVersionId: z.string().uuid(), definition: surveyDefinition, trigger: surveyTrigger }).strict().parse(raw);
  await requireReady();
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('service-survey-publish'))`);
    const [row] = await tx.select().from(settings).where(eq(settings.id, "service")).for("update");
    if (row?.versionId !== input.expectedVersionId) throw new SurveyError("La encuesta cambió. Actualiza antes de publicar.");
    const [previous] = await tx.select().from(versions).where(eq(versions.id, row.versionId));
    const next = await saveDefinition(tx, input.definition, previous.definition, actorId);
    await tx.update(settings).set({ versionId: next.versionId, trigger: input.trigger, updatedBy: actorId, updatedAt: new Date() }).where(eq(settings.id, "service"));
    await surveyEvent(tx, actorId, "survey.published", null, { versionId: next.versionId, previous: row.versionId, trigger: input.trigger });
    return { ready: true, ...next, trigger: input.trigger };
  });
}
export async function lockSurveyService(tx: any, serviceId: string) {
  const [service] = await tx.select().from(operationalServices).where(eq(operationalServices.id, serviceId)).for("update");
  if (!service) throw new SurveyError("Servicio no encontrado.", 404);
  if (!surveyStageEligible(service.stage)) throw new SurveyError("Disponible desde En servicio o en servicios terminados.");
  return service;
}
export async function ensureSurveyInvitationTx(tx: any, service: any, actorId: string) {
  const [prior] = await tx.select().from(invitations).where(eq(invitations.serviceId, service.id));
  if (prior) return prior;
  const [config] = await tx.select().from(settings).where(eq(settings.id, "service")).for("share");
  if (!config) throw new SurveyError("La encuesta todavía no está preparada.", 503);
  const token = randomBytes(32).toString("base64url");
  const [invitation] = await tx.insert(invitations).values({
    id: randomUUID(), serviceId: service.id, versionId: config.versionId, tokenHash: digestSurveyToken(token),
    tokenEncrypted: encryptSurveyToken(token), expiresAt: new Date(Date.now() + 90 * 86400_000), createdBy: actorId,
  }).returning();
  // Existing suppressed markers remain original issuance evidence, not delivery or response.
  await surveyEvent(tx, actorId, "survey.invitation_created", service.id, { invitationId: invitation.id, versionId: invitation.versionId });
  return invitation;
}
const safeInvitation = (i: any) => i && ({ id: i.id, expiresAt: i.expiresAt, revokedAt: i.revokedAt, answeredAt: i.answeredAt, versionId: i.versionId });
function responseProjection(r: any): SurveyProjection {
  const evidence = r?.mode === "digital" ? !!r.invitationId && !!r.collectedAt :
    r?.mode === "historical" && !!r.recordedBy && !!r.source?.trim() && !!r.evidence?.trim() && !!r.collectedAt;
  const rated = evidence && Number.isInteger(r?.overall) && r.overall >= 1 && r.overall <= 5;
  return { status: rated ? "rated" : "unrated", overall: rated ? r.overall : null };
}
export async function serviceSurveyProjection(serviceId: string, tx: any = db): Promise<SurveyProjection> {
  try {
    if (!await surveySchemaReady(tx)) return { status: "unavailable", overall: null };
    if (!(await tx.select({ id: settings.id }).from(settings).where(eq(settings.id, "service"))).length)
      return { status: "unavailable", overall: null };
    const [r] = await tx.select().from(responses).where(eq(responses.serviceId, serviceId));
    return responseProjection(r);
  } catch { return { status: "unavailable", overall: null }; }
}
export async function readServiceSurvey(serviceId: string) {
  const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, serviceId) });
  if (!service) throw new SurveyError("Servicio no encontrado.", 404);
  const unavailable = { ready: false, eligible: surveyStageEligible(service.stage), projection: { status: "unavailable", overall: null } };
  if (!await surveySchemaReady()) return unavailable;
  try {
    const [invitation] = await db.select().from(invitations).where(eq(invitations.serviceId, serviceId));
    const [response] = await db.select().from(responses).where(eq(responses.serviceId, serviceId));
    const [delivery] = await db.select({ state: deliveries.state, recipient: deliveries.recipient, createdAt: deliveries.createdAt,
      safeError: deliveries.safeError }).from(deliveries).where(eq(deliveries.serviceId, serviceId)).orderBy(desc(deliveries.createdAt)).limit(1);
    const [shared] = await db.select({ preparedAt: events.createdAt, preparedBy: events.actorId }).from(events)
      .where(and(eq(events.serviceId, serviceId), eq(events.type, "survey.whatsapp_prepared"))).orderBy(desc(events.createdAt)).limit(1);
    const [automaticIssue] = await db.select({ at: serviceTimelineEvents.createdAt }).from(serviceTimelineEvents)
      .where(and(eq(serviceTimelineEvents.serviceId, serviceId), eq(serviceTimelineEvents.type, "service.survey_unavailable")))
      .orderBy(desc(serviceTimelineEvents.createdAt)).limit(1);
    const config = await readSurveyConfig();
    const versionId = response?.versionId || invitation?.versionId || (config.ready ? config.versionId : null);
    const [version] = versionId ? await db.select().from(versions).where(eq(versions.id, versionId)) : [];
    const availableVersions = await db.select().from(versions).orderBy(desc(versions.publishedAt)).limit(100);
    return { ready: true, eligible: surveyStageEligible(service.stage), projection: responseProjection(response),
      invitation: safeInvitation(invitation), delivery: delivery || null, response: response || null,
      definition: version?.definition || null, versionId, availableVersions,
      sharing: shared ? { ...shared, state: "sharing_prepared" } : null, automaticIssue: automaticIssue || null };
  } catch { return unavailable; }
}
function assertOpen(invitation: any) {
  if (invitation.answeredAt) throw new SurveyError("Encuesta terminada");
  if (invitation.revokedAt) throw new SurveyError("Enlace revocado.");
  if (invitation.expiresAt <= new Date()) throw new SurveyError("Enlace vencido.");
}
export async function createSurveyInvitation(serviceId: string, actorId: string) {
  await requireReady();
  return db.transaction(async tx => {
    const service = await lockSurveyService(tx, serviceId);
    if ((await tx.select().from(responses).where(eq(responses.serviceId, serviceId))).length) throw new SurveyError("Encuesta terminada");
    const invitation = await ensureSurveyInvitationTx(tx, service, actorId);
    assertOpen(invitation);
    return { url: surveyUrl(invitation), invitationId: invitation.id };
  });
}
export async function surveyContact(tx: any, service: any) {
  const [preparation] = await tx.select({ workingDetails: servicePreparations.workingDetails }).from(servicePreparations)
    .where(eq(servicePreparations.serviceId, service.id));
  return (preparation?.workingDetails as any)?.contact || service.snapshot?.contact || {};
}
export async function prepareSurveyWhatsApp(serviceId: string, actorId: string) {
  await requireReady();
  return db.transaction(async tx => {
    const service = await lockSurveyService(tx, serviceId);
    const invitation = await ensureSurveyInvitationTx(tx, service, actorId);
    assertOpen(invitation);
    if ((await tx.select().from(responses).where(eq(responses.serviceId, serviceId))).length) throw new SurveyError("Encuesta terminada");
    const contact = await surveyContact(tx, service);
    let phone = String(contact.phone || "").replace(/[\s()+.-]/g, "");
    if (/^\d{10}$/.test(phone)) phone = "52" + phone;
    if (!/^[1-9]\d{9,14}$/.test(phone)) throw new SurveyError("Revisa el teléfono del cliente antes de compartir.", 400);
    const url = surveyUrl(invitation);
    await surveyEvent(tx, actorId, "survey.whatsapp_prepared", serviceId, { invitationId: invitation.id });
    return { url, state: "sharing_prepared", whatsappUrl: `https://wa.me/${phone}?text=${encodeURIComponent(`Gracias por confiar en U-Storage Go. Queremos conocer su experiencia con la mudanza: ${url}`)}` };
  });
}
export async function revokeSurveyInvitation(serviceId: string, actorId: string) {
  await requireReady();
  return db.transaction(async tx => {
    await lockSurveyService(tx, serviceId);
    const [i] = await tx.select().from(invitations).where(eq(invitations.serviceId, serviceId)).for("update");
    if (!i) throw new SurveyError("No hay invitación.");
    assertOpen(i);
    await tx.update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, i.id));
    await tx.update(deliveries).set({ state: "retired", safeError: "Invitación revocada" }).where(and(eq(deliveries.serviceId, serviceId), inArray(deliveries.state, ["pending", "failed"])));
    await surveyEvent(tx, actorId, "survey.revoked", serviceId, { invitationId: i.id });
    return { state: "revoked" };
  });
}
export async function readPublicSurvey(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return { state: "invalid" };
  if (!await surveySchemaReady()) return { state: "unavailable" };
  const [i] = await db.select().from(invitations).where(eq(invitations.tokenHash, digestSurveyToken(token)));
  if (!i) return { state: "invalid" };
  const state = i.answeredAt ? "answered" : i.revokedAt ? "revoked" : i.expiresAt <= new Date() ? "expired" : "open";
  if (state === "answered") {
    const [version] = await db.select().from(versions).where(eq(versions.id, i.versionId));
    return { state, closing: version?.definition.closing || "¡Gracias por su tiempo!" };
  }
  if (state !== "open") return { state };
  const [version] = await db.select().from(versions).where(eq(versions.id, i.versionId));
  const [service] = await db.select({ serviceNumber: operationalServices.serviceNumber }).from(operationalServices).where(eq(operationalServices.id, i.serviceId));
  return { state, definition: version.definition, serviceReference: service?.serviceNumber || null };
}
export async function submitPublicSurvey(token: string, raw: unknown) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new SurveyError("Enlace inválido.", 404);
  await requireReady();
  return db.transaction(async tx => {
    const [initial] = await tx.select().from(invitations).where(eq(invitations.tokenHash, digestSurveyToken(token)));
    if (!initial) throw new SurveyError("Enlace inválido.", 404);
    await tx.select().from(operationalServices).where(eq(operationalServices.id, initial.serviceId)).for("update");
    const [i] = await tx.select().from(invitations).where(eq(invitations.id, initial.id)).for("update");
    if (i.answeredAt) return { state: "answered" };
    assertOpen(i);
    if ((await tx.select().from(responses).where(eq(responses.serviceId, i.serviceId))).length) return { state: "answered" };
    const [version] = await tx.select().from(versions).where(eq(versions.id, i.versionId));
    let result;
    try { result = validateSurveyAnswers(version.definition, raw); } catch { throw new SurveyError("Revisa las respuestas obligatorias y sus escalas.", 400); }
    const now = new Date();
    await tx.insert(responses).values({ id: randomUUID(), serviceId: i.serviceId, invitationId: i.id, versionId: i.versionId,
      ...result, mode: "digital", collectedAt: now });
    await tx.update(invitations).set({ answeredAt: now }).where(eq(invitations.id, i.id));
    await surveyEvent(tx, "customer:bearer", "survey.submitted", i.serviceId, { invitationId: i.id });
    return { state: "answered" };
  });
}
export async function captureHistoricalSurvey(serviceId: string, raw: unknown, actorId: string) {
  const input = z.object({ submission: z.unknown(), collectedAt: z.string().datetime({ offset: true }), source: z.string().trim().min(1).max(300),
    evidence: z.string().trim().min(1).max(2000), versionId: z.string().uuid() }).strict().parse(raw);
  if (new Date(input.collectedAt) > new Date()) throw new SurveyError("La fecha de recolección no puede ser futura.", 400);
  await requireReady();
  return db.transaction(async tx => {
    await lockSurveyService(tx, serviceId);
    if ((await tx.select().from(responses).where(eq(responses.serviceId, serviceId))).length) throw new SurveyError("Ya existe una encuesta registrada.");
    const [i] = await tx.select().from(invitations).where(eq(invitations.serviceId, serviceId)).for("update");
    if (i && i.versionId !== input.versionId) throw new SurveyError("Usa la versión emitida para este servicio.");
    const [version] = await tx.select().from(versions).where(eq(versions.id, input.versionId));
    if (!version) throw new SurveyError("Versión no encontrada.", 404);
    let result;
    try { result = validateSurveyAnswers(version.definition, input.submission, true); } catch { throw new SurveyError("Respuestas históricas inválidas.", 400); }
    await tx.insert(responses).values({ id: randomUUID(), serviceId, invitationId: i?.id || null, versionId: version.id, ...result,
      mode: "historical", collectedAt: new Date(input.collectedAt), source: input.source, evidence: input.evidence, recordedBy: actorId });
    if (i) await tx.update(invitations).set({ answeredAt: new Date() }).where(eq(invitations.id, i.id));
    await surveyEvent(tx, actorId, "survey.historical_recorded", serviceId, { versionId: version.id, incomplete: result.incomplete });
    return { state: "recorded", overall: result.overall, incomplete: result.incomplete };
  });
}

/** Only called from an actual new execution transition, never from a read/startup/settings change.
 * Missing optional schema cannot roll back physical completion. A savepoint isolates storage faults. */
export async function scheduleAutomaticSurveyTx(tx: any, service: any, from: string, to: string, actorId: string) {
  if (from === to || !["in_progress", "service_performed"].includes(to)) return;
  await tx.execute(sql`savepoint service_survey_optional`);
  try {
    if (!await surveySchemaReady(tx)) { await tx.execute(sql`release savepoint service_survey_optional`); return; }
    const [config] = await tx.select().from(settings).where(eq(settings.id, "service")).for("share");
    if (!config || config.trigger !== to || config.activatedAt > new Date()) { await tx.execute(sql`release savepoint service_survey_optional`); return; }
    const prior = await tx.select().from(invitations).where(eq(invitations.serviceId, service.id));
    const response = await tx.select().from(responses).where(eq(responses.serviceId, service.id));
    // An earlier invitation (including WhatsApp/manual), or any recorded survey, owns follow-up.
    if (prior.length || response.length) { await tx.execute(sql`release savepoint service_survey_optional`); return; }
    const invitation = await ensureSurveyInvitationTx(tx, service, actorId);
    const contact = await surveyContact(tx, service);
    const recipient = z.string().email().max(320).safeParse(contact.email);
    const release = await (await import("./paidServiceConfirmation")).confirmationRelease();
    await tx.insert(deliveries).values({ id: randomUUID(), invitationId: invitation.id, serviceId: service.id, automatic: true,
      recipient: recipient.success ? recipient.data : null, requestedBy: actorId,
      release,
      state: migrationModeEnabled() ? "suppressed" : !recipient.success ? "missing_contact" : release.ready ? "pending" : "provider_unavailable",
      safeError: migrationModeEnabled() ? "Preparada en un entorno sin envíos; nunca se reproducirá." :
        !recipient.success ? "Falta un correo válido del cliente." : release.ready ? null : "El proveedor no está disponible. Solicita el envío manualmente cuando esté listo." });
    await surveyEvent(tx, actorId, "survey.automatic_scheduled", service.id, { invitationId: invitation.id, trigger: to });
    await tx.execute(sql`release savepoint service_survey_optional`);
  } catch (error) {
    await tx.execute(sql`rollback to savepoint service_survey_optional`);
    await tx.execute(sql`release savepoint service_survey_optional`);
    logEvent("service.survey_failed", { error, result: "failed" }, "warn");
    // Keep the physical transition; expose a factual follow-up issue instead of silently losing the intent.
    await tx.execute(sql`savepoint service_survey_issue`);
    try {
      await tx.insert(serviceTimelineEvents).values({ serviceId: service.id, actorId, type: "service.survey_unavailable",
        note: "No se pudo preparar la encuesta automática. Revisa Encuestas y solicita el envío manualmente.",
        metadata: { deliveryAttempted: false, trigger: to } });
      await tx.execute(sql`release savepoint service_survey_issue`);
    } catch {
      await tx.execute(sql`rollback to savepoint service_survey_issue`);
      await tx.execute(sql`release savepoint service_survey_issue`);
    }
  }
}
