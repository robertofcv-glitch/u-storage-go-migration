import { formatInTimeZone } from "date-fns-tz";
import { es } from "date-fns/locale";
import { CONTEST_ZONE, DEFAULT_CONTEST_INTRO, type ContestData, type ContestId, type ContestMessage } from "@shared/contest";
import { withIndividualStandings, nextPosition } from "@shared/contestRecognition";
import { EMAIL_LOGO, escapeEmail as e } from "./emailPresentation";

export const CONTEST_RANKING_URL = "https://u-storage-go.com.mx/admin/dashboard/commercial-overview?tab=reto";
export const CONTEST_EMAIL_VERSION = "competition-3";
export type ContestDraft = { subject?: string; intro?: string; genericRecipientIds?: "all" | string[] };
const money = (n: number) => n.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
// Table-drawn cup keeps the requested medal colors in Gmail/Outlook; emoji
// renderers otherwise turn every trophy gold regardless of the CSS color.
const trophy = (color: string) => `<table role="presentation" align="center" width="28" cellspacing="0" cellpadding="0"><tr>
<td width="6" height="15" style="border-left:2px solid ${color};border-bottom:2px solid ${color};border-radius:0 0 0 6px;font-size:1px">&nbsp;</td>
<td width="16" height="19" bgcolor="${color}" style="border-radius:0 0 8px 8px;font-size:1px">&nbsp;</td>
<td width="6" height="15" style="border-right:2px solid ${color};border-bottom:2px solid ${color};border-radius:0 0 6px 0;font-size:1px">&nbsp;</td></tr>
<tr><td colspan="3" align="center"><table role="presentation" width="4" cellspacing="0" cellpadding="0"><tr><td height="5" bgcolor="${color}" style="font-size:1px">&nbsp;</td></tr></table></td></tr>
<tr><td colspan="3" align="center"><table role="presentation" width="18" cellspacing="0" cellpadding="0"><tr><td height="3" bgcolor="${color}" style="font-size:1px">&nbsp;</td></tr></table></td></tr></table>`;

export function composeContestMessages(source: ContestData, contestId: ContestId, selected: "all" | string[], cc: string[] = [], draft: ContestDraft = {}): ContestMessage[] {
  const data = withIndividualStandings(source);
  const contest = data.contests.find(c => c.id === contestId);
  if (!contest) throw Object.assign(new Error("Competition not found in this photo"), { status: 404 });
  const manager = data.participants.filter(p => p.contestId === "call_center" && p.kind === "manager" && p.userId).map(p => p.email);
  const people = data.participants.filter(p => p.contestId === contestId && p.kind === "competitor" && p.userId &&
    (selected === "all" || selected.includes(p.id)));
  if (selected !== "all" && selected.some(id => !people.some(p => p.id === id))) throw Object.assign(new Error("Recipient is not a matched contestant in this photo"), { status: 400 });
  const stamp = formatInTimeZone(data.asOf, CONTEST_ZONE, "d 'de' MMMM, yyyy 'a las' h:mm a", { locale: es });
  const leaders = (data.individuals ?? []).filter(r => r.rank === 1 && r.points > 0);
  const leadText = leaders.length ? `Top referidor${leaders.length > 1 ? "es" : ""} general${leaders.length > 1 ? "es" : ""}: ${leaders.map(r => `${r.name} (${r.points} mudanzas)`).join(" · ")}` : "Aún no hay mudanzas, ¡sé el primero!";
  const medals = ["#D4A017", "#9AA3A8", "#B0703C"];
  const podiumText = contest.rows.filter(r => r.points > 0 && r.rank <= 3).map(r => `#${r.rank} ${r.name}: ${r.points} mudanzas · ${r.leads} leads · ${r.conversion.toFixed(1)}%`).join("\n") || "Aún no hay mudanzas, ¡sé el primero!";
  const podium = contest.rows.some(r => r.points > 0) ? `<table role="presentation" width="100%" cellpadding="5" cellspacing="0" style="table-layout:fixed"><tr>${[2, 1, 3].map(rank => {
    const rows = contest.rows.filter(r => r.rank === rank && r.points > 0), color = medals[rank - 1];
    return `<td valign="bottom" width="33%" style="overflow-wrap:anywhere"><table role="presentation" width="100%" cellpadding="10" cellspacing="0" style="border:1px solid ${color};border-radius:12px;background:${rank === 1 ? "#fff4df" : "#f8f8f2"}"><tr><td align="center">${trophy(color)}<br><strong style="color:${color}">#${rank}</strong>${rows.length ? rows.map(r => `<p style="margin:8px 0;font-size:13px">${e(r.name)}<br><strong style="font-size:${rank === 1 ? 30 : 25}px;color:#263b33">${r.points}</strong><br>mudanzas<br><span style="font-size:11px">${r.leads} leads · ${r.conversion.toFixed(1)}%</span></p>`).join("") : `<p style="font-size:12px;color:#68736d">Por ocupar</p>`}</td></tr></table></td>`;
  }).join("")}</tr></table>` : `<p style="padding:20px;background:#f4f6ef;border-radius:12px;text-align:center">Aún no hay mudanzas, ¡sé el primero!</p>`;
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
    const memberText = contestId === "branches" ? `\nTu equipo:\n${members.map(m => `${m.name}: ${m.leads} leads · ${m.points} mudanzas`).join("\n")}\n${leadText}\n` : "";
    const intro = draft.intro === undefined ? DEFAULT_CONTEST_INTRO : draft.intro.trim();
    const subject = draft.subject?.trim() || `Reto de Cierre de Año · Así vamos al ${stamp}`;
    const text = `Hola ${p.name},\n\n${intro ? `${intro}\n\n` : ""}Así vamos al ${stamp} (Ciudad de México).\n${p.teamName} · ${contest.name}\n` +
      `Posición: ${row.rank}\nLeads: ${row.leads}\nPuntos: ${row.points}\nConversión: ${row.conversion.toFixed(1)}%\n${movement}\n${nextText}\n${eligibility}\n` +
      `\nPodio:\n${podiumText}\n${memberText}\nMeta conjunta: ${data.goal.moves}/${data.goal.target}; meta ampliada: ${data.goal.stretch}.\n${level}\n` +
      `${data.goal.target}: ${money(contest.settings.prize)} · ${data.goal.stretch}: ${money(contest.settings.stretchPrize)}\n` +
      `Periodo: ${dates}. ${data.goal.daysLeft} días restantes.\nUn punto es una mudanza actualmente Programada/Realizada con inventario; este concurso no verifica pagos.\n\nVer mi ranking: ${CONTEST_RANKING_URL}\n\nU-Storage Go · 800 966 0000`;
    const progress = Math.min(100, Math.max(0, Math.round(data.goal.moves / Math.max(1, data.goal.stretch) * 100)));
    const memberHtml = contestId === "branches" ? `<h2 style="font-size:18px">Cada persona suma</h2><table role="presentation" width="100%" cellpadding="9" cellspacing="0" style="font-size:13px">${members.map(m => `<tr><td style="border-bottom:1px solid #d7ddd4">${e(m.name)}</td><td align="right" style="border-bottom:1px solid #d7ddd4">${m.leads} leads · <strong>${m.points} mudanzas</strong></td></tr>`).join("")}</table><p style="padding:12px;background:#fff4eb;border-radius:10px;color:#843f24;font-size:13px">${e(leadText)}</p>` : "";
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f8f8f2;font-family:Arial,sans-serif;color:#263b33;line-height:1.55">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#fffdf8;border:1px solid #d7ddd4;border-radius:18px">
<tr><td style="padding:22px;border-bottom:4px solid #e06a37"><img src="${EMAIL_LOGO}" width="190" alt="U-Storage Go" style="max-width:100%;height:auto"></td></tr>
<tr><td style="padding:20px"><p style="margin:0;color:#68736d;font-size:12px;letter-spacing:1px">RETO DE CIERRE DE AÑO</p>
<h1 style="font-size:25px;line-height:1.25;margin:10px 0">Así vamos al ${e(stamp)}</h1><p>Hola ${e(p.name)}, así va ${e(p.teamName)}.</p>
${intro ? `<p style="white-space:pre-wrap">${e(intro)}</p>` : ""}${podium}
<table role="presentation" width="100%" cellpadding="16" cellspacing="0" style="margin-top:18px;background:#fff4eb;border:1px solid #e6c8b1;border-radius:12px"><tr><td>
<p style="margin:0;font-size:12px">${e(contest.name)} · Tu posición</p><strong style="font-size:36px">#${row.rank}</strong>
<p style="margin:4px 0">${row.points} mudanzas · ${row.leads} leads · ${row.conversion.toFixed(1)}%</p>
<p style="color:#a34120;font-size:13px">${e(movement)}</p><p style="font-weight:bold">${e(nextText)}</p><p style="font-size:13px">${e(eligibility)}</p>
</td></tr></table>${memberHtml}
<h2 style="font-size:18px">Meta del equipo: <strong style="font-size:28px">${data.goal.moves}</strong> mudanzas</h2>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#e4ebe1;border-radius:8px;table-layout:fixed"><tr><td width="${progress}%" style="background:#e06a37;height:14px;border-radius:8px;font-size:1px">${progress ? "&nbsp;" : ""}</td><td width="${100 - progress}%" style="height:14px;font-size:1px">&nbsp;</td></tr></table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="4" style="font-size:12px"><tr><td>${data.goal.target} mudanzas<br><strong>${money(contest.settings.prize)}</strong></td><td align="right">${data.goal.stretch} mudanzas<br><strong>${money(contest.settings.stretchPrize)}</strong></td></tr></table>
<p style="font-size:13px"><strong>${e(level)}</strong><br>${data.goal.daysLeft} días restantes · Periodo: ${e(dates)} · Ciudad de México.</p>
<p style="margin:26px 0"><a href="${CONTEST_RANKING_URL}" style="display:inline-block;padding:15px 26px;background:#e06a37;color:#fff;text-decoration:none;font-weight:bold;border-radius:10px">Ver mi ranking</a></p>
<p style="font-size:12px;color:#68736d">Un punto es una mudanza actualmente Programada/Realizada con inventario; este concurso no verifica pagos. Foto guardada, no una programación automática.</p>
</td></tr><tr><td style="padding:18px 20px;background:#f4f6ef;border-radius:0 0 18px 18px;font-size:13px">U-Storage Go · 800 966 0000</td></tr></table></td></tr></table></body></html>`;
    const recipientCC = [...new Set([...cc, ...(contestId === "call_center" ? manager : [])].map(a => a.trim().toLowerCase()))].filter(a => a !== p.email.toLowerCase());
    if (recipientCC.length > 20) throw Object.assign(new Error("At most 20 CC recipients, including the call center manager"), { status: 400 });
    return { recipientId: p.id, email: p.email, name: p.name, cc: recipientCC, subject, text, html };
  });
}
