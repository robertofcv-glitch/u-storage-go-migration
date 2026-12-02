import { formatInTimeZone } from "date-fns-tz";
import { es } from "date-fns/locale";
import { CONTEST_ZONE, DEFAULT_CONTEST_INTRO, type ContestData, type ContestMessage } from "@shared/contest";
import { EMAIL_LOGO, escapeEmail as e } from "./emailPresentation";
import { CONTEST_RANKING_URL, type ContestDraft } from "./contestPresentation";
import type { GenericRecipient } from "./contestGenericRecipients";

/** Generic observers receive aggregate branch progress, never an invented position. */
export function composeGenericContestMessages(data: ContestData, people: GenericRecipient[], draft: ContestDraft = {}): ContestMessage[] {
  const contest = data.contests.find(c => c.id === "branches")!;
  const stamp = formatInTimeZone(data.asOf, CONTEST_ZONE, "d 'de' MMMM, yyyy 'a las' h:mm a", { locale: es });
  const intro = draft.intro === undefined ? DEFAULT_CONTEST_INTRO : draft.intro.trim();
  const subject = draft.subject?.trim() || `Reto de Cierre de Año · Así vamos al ${stamp}`;
  const leaders = contest.rows.filter(row => row.rank <= 3 && row.points > 0);
  const rankingText = leaders.map(row => `#${row.rank} ${row.name}: ${row.points} mudanzas · ${row.leads} leads · ${row.conversion.toFixed(1)}%`).join("\n") ||
    "Aún no hay mudanzas, ¡sé el primero!";
  const money = (n: number) => n.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
  const goal = data.goal;
  const level = goal.moves >= goal.stretch ? "Premio ampliado activo" : goal.moves >= goal.target ? "Premio base activo" : "Seguimos sumando para activar los premios";
  const percent = Math.min(100, Math.max(0, goal.moves / Math.max(1, goal.stretch) * 100));
  const rankingHtml = leaders.length ? `<table role="presentation" width="100%" cellpadding="10" cellspacing="0">${leaders.map(row => `<tr>
<td style="border-bottom:1px solid #d7ddd4"><strong>#${row.rank} ${e(row.name)}</strong></td>
<td align="right" style="border-bottom:1px solid #d7ddd4"><strong>${row.points} mudanzas</strong><br><span style="font-size:12px">${row.leads} leads · ${row.conversion.toFixed(1)}%</span></td></tr>`).join("")}</table>` : `<p>${rankingText}</p>`;
  return people.map(person => {
    const text = `Hola ${person.name},\n\n${intro}\n\nAsí vamos al ${stamp} (Ciudad de México).\nResumen general del concurso de Sucursales piloto.\n\nSucursales que van a la cabeza:\n${rankingText}\n\n` +
      `Meta conjunta: ${goal.moves}/${goal.target} mudanzas; meta ampliada: ${goal.stretch}.\n${level}.\n` +
      `Premio por sucursal ganadora elegible: ${money(contest.settings.prize)} al alcanzar ${goal.target}; ${money(contest.settings.stretchPrize)} al alcanzar ${goal.stretch}.\n` +
      `Periodo: ${contest.effectiveStart} al ${contest.effectiveEnd}. ${goal.daysLeft} días restantes.\n` +
      `Este correo es informativo: no te asigna una sucursal, puntos ni una posición individual.\n` +
      `Un punto es una mudanza actualmente Programada/Realizada con inventario; este concurso no verifica pagos.\n\nVer el ranking: ${CONTEST_RANKING_URL}\n\nU-Storage Go · 800 966 0000`;
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f8f8f2;font-family:Arial,sans-serif;color:#263b33;line-height:1.55">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#fffdf8;border:1px solid #d7ddd4;border-radius:18px">
<tr><td style="padding:22px;border-bottom:4px solid #e06a37"><img src="${EMAIL_LOGO}" width="190" alt="U-Storage Go" style="max-width:100%;height:auto"></td></tr>
<tr><td style="padding:20px"><p style="margin:0;color:#68736d;font-size:12px;letter-spacing:1px">RETO DE CIERRE DE AÑO · RESUMEN GENERAL</p>
<h1 style="font-size:25px;line-height:1.25">Así vamos al ${e(stamp)}</h1><p>Hola ${e(person.name)},</p><p style="white-space:pre-wrap">${e(intro)}</p>
<h2 style="font-size:19px">Sucursales que van a la cabeza</h2>${rankingHtml}
<h2 style="font-size:19px">Meta conjunta: <strong style="font-size:30px">${goal.moves}</strong> mudanzas</h2>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e4ebe1;border-radius:8px;table-layout:fixed"><tr><td width="${percent}%" style="height:14px;background:#e06a37;border-radius:8px;font-size:1px">${percent ? "&nbsp;" : ""}</td><td style="font-size:1px">&nbsp;</td></tr></table>
<table role="presentation" width="100%" cellpadding="6" cellspacing="0" style="font-size:12px"><tr><td>${goal.target} mudanzas<br><strong>${money(contest.settings.prize)}</strong></td><td align="right">${goal.stretch} mudanzas<br><strong>${money(contest.settings.stretchPrize)}</strong></td></tr></table>
<p><strong>${level}</strong><br><span style="font-size:13px">Premio por sucursal ganadora elegible. ${goal.daysLeft} días restantes.<br>Periodo: ${e(contest.effectiveStart)} al ${e(contest.effectiveEnd)} · Ciudad de México.</span></p>
<p style="margin:26px 0"><a href="${CONTEST_RANKING_URL}" style="display:inline-block;padding:15px 26px;background:#e06a37;color:#fff;text-decoration:none;font-weight:bold;border-radius:10px">Ver el ranking</a></p>
<p style="font-size:12px;color:#68736d">Este correo es informativo: no te asigna una sucursal, puntos ni una posición individual. Un punto es una mudanza actualmente Programada/Realizada con inventario; este concurso no verifica pagos.</p>
</td></tr><tr><td style="padding:18px 20px;background:#f4f6ef;font-size:13px">U-Storage Go · 800 966 0000</td></tr></table></td></tr></table></body></html>`;
    return { recipientId: person.id, email: person.email, name: `${person.name} · Resumen general`, cc: [], subject, text, html };
  });
}
