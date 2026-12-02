import { formatInTimeZone } from "date-fns-tz";
import { es } from "date-fns/locale";
import { CONTEST_ZONE, DEFAULT_CONTEST_INTRO, type ContestData, type ContestId, type ContestMessage } from "@shared/contest";
import { withIndividualStandings, nextPosition, branchRankingRows } from "@shared/contestRecognition";
import { EMAIL_LOGO, escapeEmail as e } from "./emailPresentation";
import { contestRulesHtml, contestRulesText, contestTotals, emailRanking } from "./contestRankingPresentation";

export const CONTEST_RANKING_URL = "https://u-storage-go.com.mx/admin/dashboard/commercial-overview?tab=reto";
export const CONTEST_EMAIL_VERSION = "competition-4-ordered-ranking";
export type ContestDraft = { subject?: string; intro?: string; genericRecipientIds?: "all" | string[] };
const money = (n: number) => n.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });

export function composeContestMessages(source: ContestData, contestId: ContestId, selected: "all" | string[], cc: string[] = [], draft: ContestDraft = {}): ContestMessage[] {
  const data = withIndividualStandings(source);
  const original = data.contests.find(c => c.id === contestId);
  if (!original) throw Object.assign(new Error("Competition not found in this photo"), { status: 404 });
  const contest = { ...original, rows: contestId === "branches" ? branchRankingRows(original.rows) : original.rows };
  const manager = data.participants.filter(p => p.contestId === "call_center" && p.kind === "manager" && p.userId).map(p => p.email);
  const people = data.participants.filter(p => p.contestId === contestId && p.kind === "competitor" && p.userId &&
    contest.rows.some(row => row.teamKey === p.teamKey) &&
    (selected === "all" || selected.includes(p.id)));
  if (selected !== "all" && selected.some(id => !people.some(p => p.id === id))) throw Object.assign(new Error("Recipient is not a matched contestant in this photo"), { status: 400 });
  const stamp = formatInTimeZone(data.asOf, CONTEST_ZONE, "d 'de' MMMM, yyyy 'a las' h:mm a", { locale: es });
  const leaders = (data.individuals ?? []).filter(r => r.rank === 1 && r.points > 0);
  const leadText = leaders.length ? `Top referidor${leaders.length > 1 ? "es" : ""} general${leaders.length > 1 ? "es" : ""}: ${leaders.map(r => `${r.name} (${r.points} mudanzas)`).join(" · ")}` : "Aún no hay mudanzas, ¡sé el primero!";
  const ranking = emailRanking(contest.rows);
  return people.map(p => {
    const row = contest.rows.find(r => r.teamKey === p.teamKey);
    if (!row) throw Object.assign(new Error("Recipient standings unavailable"), { status: 409 });
    const next = nextPosition(contest.rows, row);
    const nextText = next ? `Con sus leads actuales, faltan ${next.moves} ${next.moves === 1 ? "mudanza" : "mudanzas"} para alcanzar la posición #${next.rank}.` : "¡Están en la primera posición!";
    const movement = row.change === null ? "Nuevo · Primera foto: todavía no hay comparación." : row.change > 0 ?
      `Subieron ${row.change} ${row.change > 1 ? "posiciones" : "posición"} desde la foto anterior.` :
      row.change < 0 ? `Bajaron ${-row.change} ${row.change < -1 ? "posiciones" : "posición"} desde la foto anterior.` : "= Mantienen su posición desde la foto anterior.";
    const eligibility = row.eligibilityPending ? "Los mínimos o la asignación están por confirmar." : row.eligible ?
      "Ya cumplen los mínimos para ser elegibles." : `Faltan ${row.missingLeads} leads y ${row.missingPoints} mudanzas para ser elegibles.`;
    const level = data.goal.level === "stretch" ? `Premio aumentado: ${money(contest.settings.stretchPrize)}` :
      data.goal.level === "base" ? `Premio activado: ${money(contest.settings.prize)}` : `Premio pendiente de activación: ${money(contest.settings.prize)}`;
    const dates = `${contest.effectiveStart} al ${contest.effectiveEnd}${contest.datesPending ? " (fechas por confirmar)" : ""}`;
    const memberIds = new Set(data.participants.filter(m => m.kind === "competitor" && m.contestId === contestId && m.teamKey === p.teamKey).map(m => m.userId));
    const members = (data.individuals ?? []).filter(r => memberIds.has(r.teamKey));
    const memberText = contestId === "branches" ? `\nTu equipo:\n${members.map(m => `${m.name}: ${contestTotals(m)}`).join("\n")}\n${leadText}\n` : "";
    const intro = draft.intro === undefined ? DEFAULT_CONTEST_INTRO : draft.intro.trim();
    const subject = draft.subject?.trim() || `Reto de Cierre de Año · Así vamos al ${stamp}`;
    const text = `Hola ${p.name},\n\n${intro ? `${intro}\n\n` : ""}Así vamos al ${stamp} (Ciudad de México).\n${p.teamName} · ${contest.name}\n` +
      `Posición: ${row.rank}\n${contestTotals(row)}\nConversión: ${row.conversion.toFixed(1)}%\n${movement}\n${nextText}\nPara el premio: ${eligibility}\n` +
      `\nRanking:\n${ranking.text}\n${memberText}\nMeta conjunta: ${data.goal.moves}/${data.goal.target}; meta ampliada: ${data.goal.stretch}.\n${level}\n` +
      `${data.goal.target}: ${money(contest.settings.prize)} · ${data.goal.stretch}: ${money(contest.settings.stretchPrize)}\n` +
      `Periodo: ${dates}. ${data.goal.daysLeft} días restantes.\n${contestRulesText}\n\nVer mi ranking: ${CONTEST_RANKING_URL}\n\nU-Storage Go · 800 966 0000`;
    const progress = Math.min(100, Math.max(0, Math.round(data.goal.moves / Math.max(1, data.goal.stretch) * 100)));
    const memberHtml = contestId === "branches" ? `<h2 style="font-size:18px">Cada persona suma</h2><table role="presentation" width="100%" cellpadding="9" cellspacing="0" style="font-size:13px">${members.map(m => `<tr><td style="border-bottom:1px solid #d7ddd4">${e(m.name)}</td><td align="right" style="border-bottom:1px solid #d7ddd4">${e(contestTotals(m))}</td></tr>`).join("")}</table><p style="padding:12px;background:#fff4eb;border-radius:10px;color:#843f24;font-size:13px">${e(leadText)}</p>` : "";
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f8f8f2;font-family:Arial,sans-serif;color:#263b33;line-height:1.55">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#fffdf8;border:1px solid #d7ddd4;border-radius:18px">
<tr><td style="padding:22px;border-bottom:4px solid #e06a37"><img src="${EMAIL_LOGO}" width="190" alt="U-Storage Go" style="max-width:100%;height:auto"></td></tr>
<tr><td style="padding:20px"><p style="margin:0;color:#68736d;font-size:12px;letter-spacing:1px">RETO DE CIERRE DE AÑO</p>
<h1 style="font-size:25px;line-height:1.25;margin:10px 0">Así vamos al ${e(stamp)}</h1><p>Hola ${e(p.name)}, así va ${e(p.teamName)}.</p>
${intro ? `<p>${e(intro).replace(/\r?\n/g, "<br>")}</p>` : ""}<h2 style="font-size:18px">Ranking de ${e(contest.name)}</h2>${ranking.html}
<table role="presentation" width="100%" cellpadding="16" cellspacing="0" style="margin-top:18px;background:#fff4eb;border:1px solid #e6c8b1;border-radius:12px"><tr><td>
<p style="margin:0;font-size:12px">${e(contest.name)} · Tu posición</p><strong style="font-size:36px">#${row.rank}</strong>
<p style="margin:4px 0"><strong>${e(contestTotals(row))}</strong><br>Conversión: ${row.conversion.toFixed(1)}%</p>
<p style="color:#a34120;font-size:13px">${e(movement)}</p><p style="font-weight:bold">${e(nextText)}</p><p style="font-size:13px">Para el premio: ${e(eligibility)}</p>
</td></tr></table>${memberHtml}
<h2 style="font-size:18px">Meta del equipo: <strong style="font-size:28px">${data.goal.moves}</strong> mudanzas</h2>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#e4ebe1;border-radius:8px;table-layout:fixed"><tr><td width="${progress}%" style="background:#e06a37;height:14px;border-radius:8px;font-size:1px">${progress ? "&nbsp;" : ""}</td><td width="${100 - progress}%" style="height:14px;font-size:1px">&nbsp;</td></tr></table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="4" style="font-size:12px"><tr><td>${data.goal.target} mudanzas<br><strong>${money(contest.settings.prize)}</strong></td><td align="right">${data.goal.stretch} mudanzas<br><strong>${money(contest.settings.stretchPrize)}</strong></td></tr></table>
<p style="font-size:13px"><strong>${e(level)}</strong><br>${data.goal.daysLeft} días restantes · Periodo: ${e(dates)} · Ciudad de México.</p>
<p style="margin:26px 0"><a href="${CONTEST_RANKING_URL}" style="display:inline-block;padding:15px 26px;background:#e06a37;color:#fff;text-decoration:none;font-weight:bold;border-radius:10px">Ver mi ranking</a></p>
${contestRulesHtml}<p style="font-size:12px;color:#68736d">Foto guardada, no una programación automática.</p>
</td></tr><tr><td style="padding:18px 20px;background:#f4f6ef;border-radius:0 0 18px 18px;font-size:13px">U-Storage Go · 800 966 0000</td></tr></table></td></tr></table></body></html>`;
    const recipientCC = [...new Set([...cc, ...(contestId === "call_center" ? manager : [])].map(a => a.trim().toLowerCase()))].filter(a => a !== p.email.toLowerCase());
    if (recipientCC.length > 20) throw Object.assign(new Error("At most 20 CC recipients, including the call center manager"), { status: 400 });
    return { recipientId: p.id, email: p.email, name: p.name, cc: recipientCC, subject, text, html };
  });
}
