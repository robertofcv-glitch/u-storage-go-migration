import type { Standing } from "@shared/contest";
import { escapeEmail as e } from "./emailPresentation";

export const contestPointExplanation = "1 punto = 1 mudanza que cumple las reglas del reto. Debe provenir de un participante, tener al menos un artículo en el inventario y estar actualmente en Cerrada – Programada o Cerrada – Realizada. El lead debe haberse enviado en el periodo del concurso, o la mudanza haber pasado a Programada dentro de ese periodo.";
export const contestLeadExplanation = "Leads válidos: registros con inventario enviados durante el periodo, más cualquier lead que haya ganado un punto. No cuentan duplicados ni registros excluidos por administración. Las cotizaciones perdidas, canceladas o reabiertas no suman puntos.";
export const contestScoringNote = "Para este reto, Programada se toma como mudanza pagada; el puntaje se basa en la etapa registrada, no en una verificación bancaria. Conversión = mudanzas que suman puntos ÷ leads válidos.";
export const contestRulesText = `${contestPointExplanation}\n${contestLeadExplanation}\n${contestScoringNote}`;
export const contestRulesHtml = `<table role="presentation" width="100%" cellpadding="14" cellspacing="0" style="margin:16px 0;background:#f4f6ef;border:1px solid #d7ddd4;border-radius:12px"><tr><td style="font-size:13px;color:#263b33"><strong>¿Cómo sumamos?</strong><p>${e(contestPointExplanation)}</p><p>${e(contestLeadExplanation)}</p><p style="font-size:12px">${e(contestScoringNote)}</p></td></tr></table>`;

export function contestTotals(row: Standing) {
  return `${row.leads} leads válidos · ${row.points} ${row.points === 1 ? "mudanza que suma" : "mudanzas que suman"} · ${row.points} ${row.points === 1 ? "punto" : "puntos"}`;
}

/** Presentation only: never alter a saved snapshot's standings or tie ranks. */
export function emailRanking(rows: Standing[]) {
  const sorted = [...rows].sort((a, b) => a.rank - b.rank);
  const empty = "Aún no hay mudanzas, ¡sé el primero!";
  const encouragement = sorted.some(row => row.points > 0) ? "" : `<p>${empty}</p>`;
  const text = sorted.length ? sorted.map(row => `#${row.rank} ${row.name}: ${contestTotals(row)} · Conversión: ${row.conversion.toFixed(1)}%`).join("\n") : empty;
  const html = `${encouragement}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #d7ddd4;border-radius:12px;overflow:hidden">${sorted.map(row => {
    const medal = row.points > 0 && row.rank >= 1 && row.rank <= 3;
    const color = medal ? (row.rank === 1 ? "#D4A017" : row.rank === 2 ? "#B8C0C3" : "#B9784D") : "#f8f8f2";
    return `<tr data-ranking-rank="${row.rank}"${medal ? ` data-medal="${row.rank}"` : ""}><td bgcolor="${color}" style="padding:${medal ? 16 : 11}px 12px;border-bottom:1px solid #d7ddd4;color:#263b33;overflow-wrap:anywhere"><strong style="font-size:${medal ? 17 : 14}px">#${row.rank} ${e(row.name)}</strong><br><span style="font-size:13px">${e(contestTotals(row))}</span><br><span style="font-size:12px">Conversión: ${row.conversion.toFixed(1)}%</span></td></tr>`;
  }).join("")}</table>`;
  return { text, html };
}
