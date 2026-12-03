import { createHash, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import type { ContestData, ContestId, ContestEmailPreview } from "@shared/contest";
import { contestEmailLog, contestSnapshots } from "@shared/contestSchema";
import { contestFailure, requireContestAdmin } from "./contestStore";
import { mailboxStatus } from "./supportMailboxControl";
import { assertOutboundAllowed } from "../migrationSafety";
import { sendAutomatedSupportEmail } from "./supportInboxSend";
import { contestDeliveryFailure } from "./contestDeliveryDiagnostics";
import { markBeforeProviderDispatch } from "./durableDelivery";
import { composeContestMessages, CONTEST_EMAIL_VERSION, type ContestDraft } from "./contestPresentation";
import { genericAudience } from "./contestGenericRecipients";
import { composeGenericContestMessages } from "./contestGenericPresentation";
import { DEFAULT_CONTEST_INTRO } from "@shared/contest";
import type { GmailProvider } from "./supportGmailProvider";
export { composeContestMessages, CONTEST_RANKING_URL } from "./contestPresentation";
export type { ContestMessage } from "@shared/contest";

export async function contestEmailReadiness(provider?: GmailProvider) {
  try {
    assertOutboundAllowed("Email");
    const status = await mailboxStatus(false, provider);
    const ready = status.sendReady && status.from === "hola-go@u-storagelogistics.com";
    return { ready, reason: ready ?
      "Remitente verificado: hola-go@u-storagelogistics.com" :
      status.from !== "hola-go@u-storagelogistics.com" ? "El remitente configurado no coincide con hola-go@u-storagelogistics.com." :
        `Envío no disponible: ${status.reason}. Revisa el estado del correo de la plataforma.` };
  } catch {
    return { ready: false, reason: "Los envíos están pausados en vista previa/pruebas o no se pudo verificar el almacén de correo. No se enviará nada; puedes copiar el correo." };
  }
}
export type ContestTransport = { readiness: typeof contestEmailReadiness; send: typeof sendAutomatedSupportEmail };
const transportDefault: ContestTransport = { readiness: contestEmailReadiness, send: sendAutomatedSupportEmail };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
type MailLog = typeof contestEmailLog.$inferSelect;

async function activeStaff(tx: any, data: ContestData, recipientIds: string[], expectedGeneric: Array<{ id: string; email: string }> = []) {
  const ids = new Set(recipientIds);
  const required = data.participants.filter(p => ids.has(p.id) ||
    (recipientIds.some(id => data.participants.find(m => m.id === id)?.contestId === "call_center") && p.kind === "manager" && p.contestId === "call_center" && p.userId));
  const rows = (await tx.execute(sql`select id,lower(trim(email)) as email from users where is_active=true and
    exists(select 1 from user_roles r where r.user_id=users.id and r.is_active=true and r.role not in ('client','mover'))`)).rows;
  if (required.some(p => !rows.some((u: any) => u.id === p.userId && u.email === p.email.toLowerCase().trim())))
    throw contestFailure(409, "Una cuenta o su correo cambió. Revisa los participantes y toma una foto nueva antes de enviar.");
  if (recipientIds.some(id => id.startsWith("generic:"))) {
    const audience = await genericAudience(tx, data);
    if (recipientIds.filter(id => id.startsWith("generic:")).some(id =>
      !audience.recipients.some(p => p.id === id && expectedGeneric.some(expected => expected.id === id && expected.email === p.email))))
      throw contestFailure(409, "Un destinatario del resumen general cambió de cuenta, correo o asignación. Genera otra vista previa y envía una prueba nueva.");
  }
}
async function previewRows(tx: any, actorId: string, previewToken: string) {
  await requireContestAdmin(tx, actorId);
  const rows = await tx.select().from(contestEmailLog).where(eq(contestEmailLog.previewId, previewToken));
  if (!rows.length || rows.some((r: MailLog) => r.actorId !== actorId || (r.payload as any).kind !== "team"))
    throw contestFailure(404, "La vista previa no está disponible. Genera otra.");
  const payload = rows[0].payload as any;
  if (rows.some((r: MailLog) => r.status === "superseded") || !payload.contentRevision ||
    Date.parse(payload.expiresAt) < Date.now())
    throw contestFailure(409, "La vista previa venció o cambió. Genera otra y envía una prueba nueva.");
  const photo = (await tx.select().from(contestSnapshots).where(eq(contestSnapshots.id, rows[0].snapshotId)))[0];
  if (!photo || photo.deletedAt) throw contestFailure(409, "La foto fue eliminada; no se puede enviar.");
  await activeStaff(tx, photo.data as ContestData, rows.map((r: MailLog) => (r.payload as any).recipientId),
    rows.map((r: MailLog) => ({ id: (r.payload as any).recipientId, email: r.recipient })));
  return rows as MailLog[];
}
async function tested(tx: any, actorId: string, snapshotId: string, contestId: string, revision: string) {
  const result = await tx.execute(sql`with latest as (
    select preview_id from contest_email_log where actor_id=${actorId}
      and snapshot_id=${snapshotId} and contest_id=${contestId}
      and payload->>'kind'='test' and payload->>'contentRevision'=${revision}
      order by coalesce((payload->>'testSequence')::bigint,0) desc,created_at desc,id desc limit 1
    )
    select 1 from contest_email_log where preview_id=(select preview_id from latest)
     and actor_id=${actorId} and snapshot_id=${snapshotId} and contest_id=${contestId}
     and payload->>'kind'='test' and payload->>'contentRevision'=${revision}
     and not exists(select 1 from contest_email_log unresolved where unresolved.actor_id=${actorId}
       and unresolved.snapshot_id=${snapshotId} and unresolved.contest_id=${contestId}
       and unresolved.payload->>'kind'='test' and unresolved.payload->>'contentRevision'=${revision}
       and unresolved.status in ('preview','sending','review'))
     having count(*)>0 and bool_and(status='accepted')`);
  return !!result.rows.length;
}
export async function previewContestEmail(actorId: string, snapshotId: string, contestId: ContestId,
  selected: "all" | string[], cc: string[], draft: ContestDraft = {}, verifiedEmail?: string,
  transport: ContestTransport = transportDefault): Promise<ContestEmailPreview> {
  const previewToken = randomUUID(), expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  const prepared = await db.transaction(async tx => {
    await requireContestAdmin(tx, actorId);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`contest-preview:${actorId}:${snapshotId}:${contestId}`}))`);
    const photo = (await tx.select().from(contestSnapshots).where(eq(contestSnapshots.id, snapshotId)))[0];
    if (!photo || photo.deletedAt) throw contestFailure(404, "La foto no está disponible.");
    const data = photo.data as ContestData;
    const genericSelection = draft.genericRecipientIds ?? [];
    if (contestId !== "branches" && (genericSelection === "all" || genericSelection.length))
      throw contestFailure(400, "El resumen general corresponde a Sucursales, no a Call center.");
    const audience = contestId === "branches" ? await genericAudience(tx, data) : { recipients: [], warnings: [] };
    if (genericSelection !== "all" && genericSelection.some(id => !audience.recipients.some(p => p.id === id)))
      throw contestFailure(400, "Un destinatario del resumen general no está autorizado o ya cambió. Revisa la lista.");
    const genericPeople = audience.recipients.filter(p => genericSelection === "all" || genericSelection.includes(p.id));
    const genericEmails = new Set(audience.recipients.map(p => p.email));
    // An observer explicitly assigned a generic summary must not also receive
    // an invented/personalized branch position, even with dual memberships.
    const personalIds = data.participants.filter(p => p.contestId === contestId && p.kind === "competitor" && p.userId &&
      !genericEmails.has(p.email.trim().toLowerCase()) && (selected === "all" || selected.includes(p.id))).map(p => p.id);
    if (selected !== "all" && selected.some(id => !data.participants.some(p =>
      p.id === id && p.contestId === contestId && p.kind === "competitor" && p.userId)))
      throw contestFailure(400, "Un destinatario no es participante vinculado de esta foto.");
    const messages = [
      ...composeContestMessages(data, contestId, personalIds, cc, draft),
      ...composeGenericContestMessages(data, genericPeople, draft),
    ];
    const seen = new Set<string>();
    const uniqueMessages = messages.filter(message => {
      const email = message.email.trim().toLowerCase();
      if (seen.has(email)) return false;
      seen.add(email); return true;
    });
    if (!uniqueMessages.length) throw contestFailure(400, "No hay destinatarios seleccionados con cuenta activa. Revisa participantes y resúmenes generales.");
    await activeStaff(tx, data, uniqueMessages.map(m => m.recipientId),
      genericPeople.map(p => ({ id: p.id, email: p.email })));
    const subject = uniqueMessages[0].subject, intro = draft.intro === undefined ? DEFAULT_CONTEST_INTRO : draft.intro.trim();
    const contentRevision = hash([CONTEST_EMAIL_VERSION, snapshotId, contestId, subject, intro, uniqueMessages]);
    // A newly prepared draft supersedes pending drafts, never frozen standings or sent evidence.
    await tx.execute(sql`update contest_email_log set status='superseded',updated_at=now()
      where actor_id=${actorId} and snapshot_id=${snapshotId} and contest_id=${contestId} and status='preview'
      and coalesce(payload->>'kind','team')='team'`);
    const userIds = new Map(data.participants.map(p => [p.id, p.userId]));
    await tx.insert(contestEmailLog).values(uniqueMessages.map(m => ({
      id: randomUUID(), snapshotId, contestId, recipient: m.email, cc: m.cc, subject: m.subject, bodyText: m.text,
      status: "preview", actorId, previewId: previewToken,
      payload: { kind: "team", templateVersion: CONTEST_EMAIL_VERSION, contentRevision, html: m.html, name: m.name,
        recipientId: m.recipientId, userId: userIds.get(m.recipientId) ?? genericPeople.find(p => p.id === m.recipientId)?.userId,
        audience: m.recipientId.startsWith("generic:") ? "generic" : "participant", expiresAt,
        // Test approval is separate from team idempotency; previewing again is not a new send intent.
        operationId: `contest:${hash([snapshotId, contestId, m])}` },
    })));
    const actor = (await tx.execute(sql`select lower(trim(email)) as email from users where id=${actorId} and is_active=true`)).rows[0];
    const testDefaultEmail = actor?.email && actor.email === verifiedEmail?.trim().toLowerCase() ? String(actor.email) : null;
    return { messages: uniqueMessages, contentRevision, subject, intro, testDefaultEmail,
      testApproved: await tested(tx, actorId, snapshotId, contestId, contentRevision) };
  });
  return { previewToken, expiresAt, ...prepared, readiness: await transport.readiness() };
}

async function dispatch(logs: MailLog[], actorId: string, transport: ContestTransport, isTest: boolean) {
  const results: Array<{ recipientId: string; email: string; status: string; reason?: string; supportReference?: string }> = [];
  for (const log of logs) {
    const payload = log.payload as any;
    if (log.status !== "preview") {
      results.push({ recipientId: payload.recipientId, email: log.recipient, status: log.status,
        reason: payload.reason ?? (log.status === "sending" ? "Envío en proceso o incierto. Requiere revisión; no reenvíes." : undefined),
        supportReference: payload.supportReference ?? log.id });
      continue;
    }
    const claimed = await db.transaction(async tx => {
      // Revalidate authorization and source immediately before every dispatch.
      await previewRows(tx, actorId, isTest ? payload.sourcePreviewId : log.previewId);
      return (await tx.execute(sql`update contest_email_log set status='sending',updated_at=now()
        where id=${log.id} and status='preview' returning id`)).rows.length > 0;
    });
    if (!claimed) {
      const row = (await db.select().from(contestEmailLog).where(eq(contestEmailLog.id, log.id)))[0];
      const retained = row?.payload as any;
      results.push({ recipientId: payload.recipientId, email: log.recipient, status: row?.status || "review",
        reason: retained?.reason ?? (row?.status === "sending" ? "Envío en proceso o incierto. Requiere revisión; no reenvíes." : undefined),
        supportReference: retained?.supportReference ?? log.id });
      continue;
    }
    let outcome: { status: string; reason?: string; supportReference?: string } = { status: "review" };
    try {
      const accepted = await transport.send(log.recipient, log.subject, payload.html, undefined, payload.operationId,
        { policy: "conversational", templateKey: isTest ? "contest.status.test" : "contest.status",
          plainText: log.bodyText, cc: isTest ? [] : log.cc as string[] });
      if (accepted) outcome = { status: "accepted", reason: "Aceptado por Gmail. Revisa tu bandeja; esto no confirma entrega en la bandeja de entrada." };
      else outcome = contestDeliveryFailure(undefined, log.id);
    } catch (error) { outcome = contestDeliveryFailure(error, log.id); }
    try {
      await db.update(contestEmailLog).set({ status: outcome.status,
        payload: { ...payload, ...outcome, confirmedAt: new Date().toISOString() },
        updatedAt: new Date() }).where(eq(contestEmailLog.id, log.id));
    } catch (error) {
      // The persisted sending claim remains; storage failure is not proof of non-delivery.
      const diagnostic = contestDeliveryFailure(error, log.id, "outcome-write");
      throw Object.assign(contestFailure(503, diagnostic.reason), { supportReference: log.id });
    }
    results.push({ recipientId: payload.recipientId, email: log.recipient, ...outcome });
  }
  return results;
}

export async function sendContestTest(actorId: string, previewToken: string, recipientId: string,
  testEmails: string[] | undefined, key: string, verifiedEmail?: string, transport: ContestTransport = transportDefault) {
  const prepared = await db.transaction(async tx => {
    const rows = await previewRows(tx, actorId, previewToken), source = rows.find(r => (r.payload as any).recipientId === recipientId);
    if (!source) throw contestFailure(400, "Elige un destinatario de la vista previa.");
    const actor = (await tx.execute(sql`select lower(trim(email)) as email from users where id=${actorId} and is_active=true`)).rows[0];
    const defaultEmail = actor?.email && actor.email === verifiedEmail?.trim().toLowerCase() ? String(actor.email) : null;
    const addresses = [...new Set((testEmails?.length ? testEmails : defaultEmail ? [defaultEmail] : []).map(a => a.trim().toLowerCase()))];
    if (!addresses.length) throw contestFailure(400, "No hay un correo verificado para la prueba. Escribe el destinatario de prueba.");
    const payload = source.payload as any, operation = `test:${actorId}:${key}`;
    const signature = hash([previewToken, recipientId, addresses, payload.contentRevision]);
    // Serialize all tests for this revision, not just a caller-generated key.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`contest-test:${actorId}:${source.snapshotId}:${source.contestId}:${payload.contentRevision}`}))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${operation}))`);
    const existing = await tx.select().from(contestEmailLog).where(eq(contestEmailLog.previewId, operation));
    if (existing.length) {
      if (existing.some(r => (r.payload as any).testSignature !== signature)) throw contestFailure(409, "La operación de prueba cambió. Revisa el resultado original.");
      return { logs: existing, revision: payload.contentRevision };
    }
    const uncertain = await tx.execute(sql`select id from contest_email_log where actor_id=${actorId}
      and snapshot_id=${source.snapshotId} and contest_id=${source.contestId}
      and payload->>'kind'='test' and payload->>'contentRevision'=${payload.contentRevision}
       and status in ('sending','review')`);
    if (uncertain.rows.length)
      throw Object.assign(contestFailure(409, "Esta prueba tiene un envío en proceso o un resultado incierto. Revisa su evidencia antes de volver a enviarla."),
        { supportReference: uncertain.rows[0].id });
    // New keys cannot replay accepted or uncertain evidence. A proven failure
    // may be retried only by a new explicit request, never within dispatch.
    const retained = await tx.select().from(contestEmailLog).where(sql`actor_id=${actorId}
      and snapshot_id=${source.snapshotId} and contest_id=${source.contestId}
      and payload->>'kind'='test' and payload->>'contentRevision'=${payload.contentRevision}
      and payload->>'recipientId'=${recipientId} and status<>'failed'`);
    if (retained.length && addresses.every(email => retained.some(row => row.recipient === email))) {
      return { logs: retained.filter(row => addresses.includes(row.recipient)), revision: payload.contentRevision };
    }
    // Transaction-start timestamps and random UUID ordering do not order
    // concurrent requests. Allocate request order under the revision lock.
    const sequence = await tx.execute(sql`select count(*)::int+1 as value from contest_email_log
      where actor_id=${actorId} and snapshot_id=${source.snapshotId} and contest_id=${source.contestId}
      and payload->>'kind'='test' and payload->>'contentRevision'=${payload.contentRevision}`);
    const logs = addresses.filter(email => !retained.some(row => row.recipient === email)).map(email => ({
      id: randomUUID(), snapshotId: source.snapshotId, contestId: source.contestId, actorId, previewId: operation,
      recipient: email, cc: [], subject: `[PRUEBA] ${source.subject}`, bodyText: source.bodyText, status: "preview",
      payload: { ...payload, kind: "test", sourcePreviewId: previewToken, testSignature: signature, testSequence: sequence.rows[0].value,
        operationId: `contest-test:${hash([operation, email, signature])}` },
    }));
    await tx.insert(contestEmailLog).values(logs);
    return { logs: [...retained.filter(row => addresses.includes(row.recipient)), ...logs] as MailLog[], revision: payload.contentRevision };
  });
  if (prepared.logs.some(log => log.status === "preview")) {
    try {
      const readiness = await transport.readiness();
      if (!readiness.ready) throw Object.assign(new Error("Readiness blocked"), { code: "READINESS_BLOCKED" });
    } catch (error) {
      const results = [];
      for (const log of prepared.logs) {
        if (log.status !== "preview") continue;
        const outcome = contestDeliveryFailure(markBeforeProviderDispatch(error), log.id, "readiness");
        await db.update(contestEmailLog).set({ status: outcome.status, payload: { ...(log.payload as object), ...outcome },
          updatedAt: new Date() }).where(eq(contestEmailLog.id, log.id));
        results.push({ recipientId: (log.payload as any).recipientId, email: log.recipient, ...outcome });
      }
      return { results, testApproved: false };
    }
  }
  const results = await dispatch(prepared.logs, actorId, transport, true);
  return { results, testApproved: await tested(db, actorId, prepared.logs[0].snapshotId, prepared.logs[0].contestId, prepared.revision) };
}
export async function sendContestPreview(actorId: string, previewToken: string, revision?: string,
  confirmed = false, transport: ContestTransport = transportDefault) {
  const logs = await db.transaction(async tx => {
    const rows = await previewRows(tx, actorId, previewToken), contentRevision = (rows[0].payload as any).contentRevision;
    if (!confirmed || revision !== contentRevision) throw contestFailure(409, "Confirma los destinatarios de la vista previa actual antes de enviar.");
    if (!await tested(tx, actorId, rows[0].snapshotId, rows[0].contestId, contentRevision))
      throw contestFailure(409, "Envía una prueba de esta foto y del asunto e introducción actuales antes de enviar al equipo.");
    return rows;
  });
  const readiness = await transport.readiness();
  if (!readiness.ready) throw contestFailure(423, readiness.reason || "El remitente no está listo.");
  return { results: await dispatch(logs, actorId, transport, false) };
}
