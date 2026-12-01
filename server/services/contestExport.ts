import ExcelJS from "exceljs";
import { formatInTimeZone } from "date-fns-tz";
import { CONTEST_ZONE, type ContestData } from "@shared/contest";
import { composeContestMessages } from "./contestEmail";
import { withIndividualStandings } from "@shared/contestRecognition";

export async function buildContestWorkbook(data: ContestData, label: string, isFinal: boolean) {
  data = withIndividualStandings(data);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "U-Storage Go"; workbook.created = new Date(data.capturedAt);
  const sheet = (name: string, headers: string[], rows: unknown[][]) => {
    const ws = workbook.addWorksheet(name);
    ws.addRow(headers);
    rows.forEach(row => ws.addRow(row.map(value => value == null ? "" : typeof value === "number" ? value : String(value))));
    ws.views = [{ state: "frozen", ySplit: 1 }];
    ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF263B33" } };
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, rows.length + 1), column: headers.length } };
    ws.columns.forEach(c => { c.width = 24; });
    ws.eachRow(r => { r.alignment = { vertical: "top", wrapText: true }; });
    return ws;
  };
  const local = (value: string | null) => value ? formatInTimeZone(value, CONTEST_ZONE, "yyyy-MM-dd HH:mm:ss") : "";
  sheet("Resumen", ["Concepto", "Valor"], [
    ["Foto", label], ["Fecha y hora (Ciudad de México)", local(data.asOf)], ["Resultado final", isFinal ? "Sí" : "No"],
    ["Mudanzas del equipo", data.goal.moves], ["Meta activación", data.goal.target], ["Meta ampliada", data.goal.stretch],
    ["Nivel de premio", data.goal.level], ["Regla", "Programada/Realizada con inventario; no verifica pagos"],
    ["Comparación", "Movimiento respecto a la foto anterior al tomar esta foto"],
    ...data.contests.flatMap(c => [
      [`${c.name}: inicio`, c.effectiveStart], [`${c.name}: fin`, c.effectiveEnd],
      [`${c.name}: fechas pendientes`, c.datesPending ? "Sí" : "No"],
      [`${c.name}: mínimo leads`, c.settings.minLeads ?? "Por confirmar"],
      [`${c.name}: mínimo puntos`, c.settings.minPoints ?? "Por confirmar"],
      [`${c.name}: premio`, c.settings.prize], [`${c.name}: premio ampliado`, c.settings.stretchPrize],
    ]),
  ]);
  for (const c of data.contests) sheet(c.id === "branches" ? "Ranking Sucursales" : "Ranking Call Center",
    ["Posición", "Participante", "Leads", "Puntos", "Conversión %", "Elegible", "Movimiento", "Ganador actual"],
    c.rows.map(r => [r.rank, r.name, r.leads, r.points, r.conversion, r.eligibilityPending ? "Por confirmar" : r.eligible ? "Sí" : "No", r.change ?? "", r.winner ? "Sí" : "No"]));
  sheet("Leads generales", ["Generador", "Leads", "Puntos", "Conversión %"],
    data.general.map(r => [r.name, r.leads, r.points, r.conversion]));
  sheet("Ranking individual", ["Posición", "Persona", "Sucursal / Call center", "Leads", "Puntos", "Conversión %", "Movimiento", "Premio opcional"],
    (data.individuals ?? []).map(r => [r.rank, r.name, r.tag, r.leads, r.points, r.conversion, r.change ?? "Nuevo",
      data.contests.find(c => c.id === "branches")?.settings.individualPrize ?? "Reconocimiento sin premio"]));
  const unique = new Map<string, typeof data.details[number]>();
  for (const d of data.details) {
    const old = unique.get(d.id);
    unique.set(d.id, old ? { ...old, participant: `${old.participant}; ${d.participant}`, lead: old.lead || d.lead, point: old.point || d.point } : { ...d });
  }
  sheet("Detalle", ["Folio", "Registro (CDMX)", "Programada (CDMX)", "Generador", "Sucursal / agente", "Inventario", "Etapa", "Lead cuenta", "Punto cuenta", "Motivo"],
    [...unique.values()].map(d => [d.reference, local(d.submittedAt), local(d.programmedAt), d.generatorName, d.participant, d.inventory ? "Sí" : "No",
      d.stage, d.lead ? "Sí" : "No", d.point ? "Sí" : "No", d.reason]));
  sheet("Destinatarios", ["Nombre", "Sucursal / agente", "Email", "Tipo", "Coincidencia"],
    data.participants.filter(p => p.kind !== "admin").map(p => [p.name, p.teamName, p.email, p.kind, p.matchStatus]));
  const messages = data.contests.flatMap(c => composeContestMessages(data, c.id, "all"));
  sheet("Correos", ["Email", "CC", "Asunto", "Cuerpo para copiar"], messages.map(m => [m.email, m.cc.join(", "), m.subject, m.text]));
  return workbook.xlsx.writeBuffer();
}
