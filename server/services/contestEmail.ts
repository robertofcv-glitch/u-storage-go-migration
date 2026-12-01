import { createHash, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";
import { es } from "date-fns/locale";
import { db } from "../db";
import { CONTEST_ZONE, type ContestData, type ContestId, type Participant } from "@shared/contest";
import { contestEmailLog, contestSnapshots } from "@shared/contestSchema";
import { EMAIL_LOGO, escapeEmail } from "./emailPresentation";
import { contestFailure, requireContestAdmin } from "./contestStore";
import { mailboxStatus } from "./supportMailboxControl";
import { assertOutboundAllowed } from "../migrationSafety";
import { sendAutomatedSupportEmail } from "./supportInboxSend";

// Verified primary deployment URL, not the development preview or a guessed slug.
export const CONTEST_RANKING_URL = "https://u-storage-go.com.mx/admin/dashboard/commercial-overview?tab=reto";
export type ContestMessage = {
  recipientId: string; email: string; name: string; cc: string[]; subject: string; text: string; html: string;
};
const currency = (n: number) => n.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
export function composeContestMessages(data: ContestData, contestId: ContestId, selected: "all" | string[], cc: string[] = []): ContestMessage[] {
  const contest = data.contests.find(c => c.id === contestId);
  if (!contest) throw contestFailure(404, "Competition not found in this photo");
  const manager = data.participants.filter(p => p.contestId === "call_center" && p.kind === "manager" && p.userId).map(p => p.email);
  const people = data.participants.filter(p => p.contestId === contestId && p.kind === "competitor" && p.userId &&
    (selected === "all" || selected.includes(p.id)));
  if (selected !== "all" && selected.some(id => !people.some(p => p.id === id))) throw contestFailure(400, "Recipient is not a matched contestant in this photo");
  const stamp = formatInTimeZone(data.asOf, CONTEST_ZONE, "d 'de' MMMM, yyyy 'a las' h:mm a", { locale: es });
  return people.map(p => {
    const row = contest.rows.find(r => r.teamKey === p.teamKey)!;
    const movement = row.change === null ? "Primera foto: todavía no hay comparación." : row.change > 0 ?
      `Subieron ${row.change} ${row.change > 1 ? "posiciones" : "posición"} desde la foto anterior.` :
      row.change < 0 ? `Bajaron ${-row.change} ${row.change < -1 ? "posiciones" : "posición"} desde la foto anterior.` : "Mantienen su posición desde la foto anterior.";
    const eligibility = row.eligibilityPending ? "Los mínimos o la asignación están por confirmar." : row.eligible ?
      "Ya cumplen los mínimos para ser elegibles." : `Faltan ${row.missingLeads} leads y ${row.missingPoints} puntos para ser elegibles.`;
    const level = data.goal.level === "stretch" ? `Premio aumentado: ${currency(contest.settings.stretchPrize)}` :
      data.goal.level === "base" ? `Premio activado: ${currency(contest.settings.prize)}` : `Premio pendiente de activación: ${currency(contest.settings.prize)}`;
    const dates = `${contest.effectiveStart} al ${contest.effectiveEnd}${contest.datesPending ? " (fechas por confirmar)" : ""}`;
    const text = `Hola ${p.name},\n\nAsí vamos al ${stamp} (Ciudad de México).\n${p.teamName} · ${contest.name}\n` +
      `Posición: ${row.rank}\nLeads: ${row.leads}\nPuntos: ${row.points}\nConversión: ${row.conversion.toFixed(1)}%\n` +
      `${movement}\n${eligibility}\n\nMeta conjunta: ${data.goal.moves}/${data.goal.target}; meta ampliada: ${data.goal.stretch}.\n${level}\n` +
      `Periodo: ${dates}.\nUn punto es una mudanza actualmente Programada/Realizada con inventario; este concurso no verifica pagos.\n\nVer mi ranking: ${CONTEST_RANKING_URL}\n\nU-Storage Go · 800 966 0000`;
    const metrics = [["Posición", row.rank], ["Leads", row.leads], ["Puntos", row.points], ["Conversión", `${row.conversion.toFixed(1)}%`]];
    const progress = Math.min(100, Math.round(data.goal.moves / data.goal.stretch * 100));
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f8f8f2;font-family:Arial,sans-serif;color:#263b33;line-height:1.55">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#fffdf8;border:1px solid #d7ddd4;border-radius:18px">
<tr><td style="padding:24px;border-bottom:4px solid #e06a37"><img src="${EMAIL_LOGO}" width="200" alt="U-Storage Go" style="max-width:100%;height:auto"></td></tr>
<tr><td style="padding:24px"><p style="margin:0;color:#68736d;font-size:12px">RETO DE CIERRE DE AÑO</p>
<h1 style="font-size:25px;line-height:1.25;margin:10px 0">Así vamos al ${escapeEmail(stamp)}</h1>
<p>Hola ${escapeEmail(p.name)}, así va ${escapeEmail(p.teamName)} en ${escapeEmail(contest.name)}.</p>
<table role="presentation" width="100%" cellspacing="5" cellpadding="12" style="table-layout:fixed">
${[0, 2].map(start => `<tr>${metrics.slice(start, start + 2).map(([label, value]) => `<td style="background:#f4f6ef;border:1px solid #d7ddd4;border-radius:12px;width:50%;overflow-wrap:anywhere"><span style="font-size:12px;color:#68736d">${label}</span><br><strong style="font-size:25px">${escapeEmail(value)}</strong></td>`).join("")}</tr>`).join("")}</table>
<p style="color:#a34120;font-weight:bold">${escapeEmail(movement)}</p><p>${escapeEmail(eligibility)}</p>
<h2 style="font-size:18px">Meta del equipo: ${data.goal.moves} mudanzas</h2>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#e4ebe1;border-radius:8px"><tr><td width="${progress}%" style="background:#e06a37;height:14px;border-radius:8px;font-size:1px">${progress ? "&nbsp;" : ""}</td><td style="height:14px;font-size:1px">&nbsp;</td></tr></table>
<p style="font-size:13px">${data.goal.target} activa premios · ${data.goal.stretch} aumenta los premios<br><strong>${escapeEmail(level)}</strong></p>
<p style="font-size:13px">Periodo: ${escapeEmail(dates)} · Ciudad de México.</p>
<p style="margin:28px 0"><a href="${CONTEST_RANKING_URL}" style="display:inline-block;padding:15px 26px;background:#e06a37;color:#fff;text-decoration:none;font-weight:bold;border-radius:10px">Ver mi ranking</a></p>
<p style="font-size:12px;color:#68736d">Un punto es una mudanza actualmente Programada/Realizada con inventario; este concurso no verifica pagos. Foto guardada, no una programación automática.</p>
</td></tr><tr><td style="padding:18px 24px;background:#f4f6ef;border-radius:0 0 18px 18px;font-size:13px">U-Storage Go · 800 966 0000</td></tr>
</table></td></tr></table></body></html>`;
    const recipientCC = [...new Set([...cc, ...(contestId === "call_center" ? manager : [])].map(e => e.trim().toLowerCase()))]
      .filter(e => e !== p.email.toLowerCase());
    if (recipientCC.length > 20) throw contestFailure(400, "At most 20 CC recipients, including the call center manager");
    return { recipientId: p.id, email: p.email, name: p.name, cc: recipientCC,
      subject: `Reto de Cierre de Año · Así vamos al ${stamp}`, text, html };
  });
}
export async function contestEmailReadiness() {
  try {
    assertOutboundAllowed("Email");
    const status = await mailboxStatus();
    return { ready: status.sendReady, reason: status.sendReady ? "Remitente verificado: hola-go@u-storagelogistics.com" :
      `Envío no disponible: ${status.reason}. Revisa el estado del correo de la plataforma.` };
  } catch {
    return { ready: false, reason: "Los envíos están pausados en vista previa/pruebas o no se pudo verificar el almacén de correo. No se enviará nada; puedes copiar el correo." };
  }
}
export async function previewContestEmail(actorId: string, snapshotId: string, contestId: ContestId, selected: "all" | string[], cc: string[]) {
  const previewToken = randomUUID(), expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  const messages = await db.transaction(async tx => {
    await requireContestAdmin(tx, actorId);
    const photo = (await tx.select().from(contestSnapshots).where(eq(contestSnapshots.id, snapshotId)))[0];
    if (!photo || photo.deletedAt) throw contestFailure(404, "Photo not found");
    const data = photo.data as ContestData, allMessages = composeContestMessages(data, contestId, selected, cc);
    if (!allMessages.length) throw contestFailure(400, "No matched competing recipients in this photo");
    // A frozen roster is not permission to send to suspended or removed accounts.
    const userIds = new Map(data.participants.map(p => [p.id, p.userId]));
    const active = (await tx.execute(sql`select id from users where is_active=true and
      exists(select 1 from user_roles r where r.user_id=users.id and r.is_active=true and r.role not in ('client','mover'))`)).rows.map(r => r.id);
    const available = allMessages.filter(m => active.includes(userIds.get(m.recipientId)));
    if (contestId === "call_center" && data.participants.some(p => p.kind === "manager" && p.userId && !active.includes(p.userId)))
      throw contestFailure(409, "The call center manager account is no longer active; take a new photo after updating the roster");
    if (available.length !== allMessages.length) throw contestFailure(409, "A selected staff account is no longer active; update the roster and take a new photo");
    await tx.insert(contestEmailLog).values(available.map(m => ({
      id: randomUUID(), snapshotId, contestId, recipient: m.email, cc: m.cc, subject: m.subject, bodyText: m.text,
      status: "preview", actorId, previewId: previewToken,
      payload: { html: m.html, name: m.name, recipientId: m.recipientId, userId: userIds.get(m.recipientId), expiresAt,
        operationId: `contest:${createHash("sha256").update(JSON.stringify([snapshotId, contestId, m])).digest("hex")}` },
    })));
    return available;
  });
  return { previewToken, expiresAt, messages, readiness: await contestEmailReadiness() };
}
export async function sendContestPreview(actorId: string, previewToken: string) {
  const logs = await db.transaction(async tx => {
    await requireContestAdmin(tx, actorId);
    const rows = (await tx.select().from(contestEmailLog).where(eq(contestEmailLog.previewId, previewToken)));
    if (!rows.length || rows.some(r => r.actorId !== actorId)) throw contestFailure(404, "Email preview not found");
    return rows;
  });
  const readiness = await contestEmailReadiness();
  if (!readiness.ready) throw contestFailure(423, readiness.reason);
  const result = [];
  for (const log of logs) {
    const payload = log.payload as any;
    if (Date.parse(payload.expiresAt) < Date.now() && log.status === "preview")
      throw contestFailure(409, "Email preview expired; preview again");
    const claimed = await db.transaction(async tx => {
      await requireContestAdmin(tx, actorId);
      const photo = (await tx.select().from(contestSnapshots).where(eq(contestSnapshots.id, log.snapshotId)))[0];
      if (!photo || photo.deletedAt) throw contestFailure(409, "The photo was deleted; this preview cannot be sent");
      const active = (await tx.execute(sql`select id from users where id=${payload.userId} and is_active=true`)).rows.length;
      if (!active) throw contestFailure(409, "Recipient account is no longer active");
      return (await tx.execute(sql`update contest_email_log set status='sending',updated_at=now()
        where id=${log.id} and status='preview' returning id`)).rows.length > 0;
    });
    if (!claimed) {
      const saved = (await db.select({ status: contestEmailLog.status }).from(contestEmailLog).where(eq(contestEmailLog.id, log.id)))[0];
      result.push({ recipientId: payload.recipientId, email: log.recipient, status: saved?.status || "review" }); continue;
    }
    let status = "review";
    try {
      const accepted = await sendAutomatedSupportEmail(log.recipient, log.subject, payload.html, undefined, payload.operationId,
        { policy: "conversational", templateKey: "contest.status", plainText: log.bodyText, cc: log.cc as string[] });
      status = accepted ? "accepted" : "review";
    } catch { /* Acceptance might be ambiguous: never generate a replacement intent. */ }
    await db.update(contestEmailLog).set({ status, updatedAt: new Date() }).where(eq(contestEmailLog.id, log.id));
    result.push({ recipientId: payload.recipientId, email: log.recipient, status });
  }
  return { results: result };
}
