import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import type { ContestData, Participant } from "@shared/contest";
import { DEFAULT_CONTESTS } from "@shared/contest";
import { calculateContest } from "./contestCalculation";
import { composeContestMessages, contestEmailReadiness } from "./contestEmail";
import { buildContestWorkbook } from "./contestExport";
import { selectGenericRecipients } from "./contestGenericRecipients";
import { composeGenericContestMessages } from "./contestGenericPresentation";

const person = (id: string, contestId: Participant["contestId"], kind: Participant["kind"] = "competitor"): Participant => ({
  id, userId: id, contestId, email: `${id}@staff.test`, name: id, teamKey: id, teamName: id, kind, matchStatus: "matched",
});
const report = (): ContestData => calculateContest({
  contests: DEFAULT_CONTESTS, participants: [person("branch", "branches"), person("agent", "call_center"), person("manager", "call_center", "manager")],
  leads: [{ id: "private-customer-lead", reference: "RK-SAFE", generatorId: "branch", generatorName: "Branch",
    submittedAt: "2026-11-25T18:00:00Z", programmedAt: "2026-11-26T18:00:00Z", stage: "confirmed", inventory: true,
    email: "CUSTOMER-PRIVATE@example.test", phone: "5512345678" }],
  overrides: [], asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z",
});
test("snapshot emails are personalized, Spanish, escaped, mobile-safe and contain movement and approved deep link", () => {
  const data = report();
  data.participants[0].name = "<script>person</script>";
  data.contests[0].rows[0].change = 2;
  const [message] = composeContestMessages(data, "branches", "all", ["copy@staff.test"]);
  assert.match(message.subject, /Así vamos al/);
  assert.match(message.text, /Subieron 2 posiciones/);
  assert.match(message.html, /&lt;script&gt;person/);
  assert.doesNotMatch(message.html, /<script>/);
  assert.match(message.html, /commercial-overview\?tab=reto/);
  assert.match(message.html, /width=device-width/);
  assert.match(message.html, /role="presentation"/);
  assert.match(message.html, /data:image\/png;base64/);
  assert.doesNotMatch(JSON.stringify(message), /CUSTOMER-PRIVATE|5512345678/);
  assert.deepEqual(message.cc, ["copy@staff.test"]);
  assert.deepEqual(composeContestMessages(data, "call_center", "all")[0].cc, ["manager@staff.test"]);
  assert.throws(() => composeContestMessages(data, "branches", ["manager"]), /not a matched contestant/);
});
test("new snapshots carry lead-based ties into personalized emails, generic emails and Excel", async () => {
  const participants = ["a", "b", "c"].map(id => person(id, "branches"));
  const data = calculateContest({ contests: DEFAULT_CONTESTS, participants,
    leads: participants.flatMap((p, index) =>
      Array.from({ length: index ? 3 : 1 }, (_, i) => ({
        id: `${p.id}-${i}`, reference: `${p.id}-${i}`, generatorId: p.userId!, generatorName: p.name,
        submittedAt: "2026-11-25T18:00:00Z", programmedAt: null,
        stage: i === 0 ? "confirmed" : "sent", inventory: true,
        email: `${p.id}-${i}@customer.test`, phone: null,
      }))),
    overrides: [], asOf: "2026-11-30T20:00:00Z", capturedAt: "2026-11-30T20:00:00Z" });
  // JSON roundtrip models the frozen snapshot used by previews and downloads.
  const snapshot = JSON.parse(JSON.stringify(data)) as ContestData;
  const before = JSON.stringify(snapshot);
  const expected = [["b", 1], ["c", 1], ["a", 3]];
  assert.deepEqual(snapshot.contests[0].rows.map(row => [row.name, row.rank]), expected);
  const personal = composeContestMessages(snapshot, "branches", "all");
  const generic = composeGenericContestMessages(snapshot,
    [{ id: "generic:observer", userId: "observer", email: "observer@staff.test", name: "Observer" }]);
  for (const message of [...personal, ...generic]) {
    const ranks = [...message.html.matchAll(/data-ranking-rank="(\d+)"/g)].map(match => Number(match[1]));
    assert.deepEqual(ranks, [1, 1, 3]);
    assert.ok(message.html.indexOf("#1 b") < message.html.indexOf("#3 a"));
    assert.ok(message.html.indexOf("#1 c") < message.html.indexOf("#3 a"));
  }
  const bytes = await buildContestWorkbook(snapshot, "Synthetic lead tiebreak snapshot", false);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as any);
  const ranking = workbook.getWorksheet("Ranking Sucursales")!;
  assert.deepEqual([2, 3, 4].map(row => [ranking.getCell(row, 2).value, ranking.getCell(row, 1).value]), expected);
  assert.equal(JSON.stringify(snapshot), before, "rendering never rewrites frozen standings");
});
test("snapshot emails use ordered colored rows, real totals and contextual messages without changing saved data", () => {
  const data = report();
  const row = data.contests[0].rows[0];
  row.points = 6; row.leads = 7; row.conversion = 6 / 7 * 100;
  data.contests[0].rows.push(
    { ...row, teamKey: "second", name: "Second branch", rank: 2, points: 3 },
    { ...row, teamKey: "third", name: "Third branch", rank: 3, points: 2 },
    { ...row, teamKey: "tied", name: "Tied third branch", rank: 3, points: 2 },
    { ...row, teamKey: "fourth", name: "Fourth branch", rank: 5, points: 1 },
    { ...row, teamKey: "pending:personal", name: "Personal placeholder", rank: 6 },
  );
  const original = JSON.stringify(data);
  const draft = { subject: "Avance de esta semana", intro: "Gracias, equipo.\nVamos por más <hoy> & juntos." };
  const [personal] = composeContestMessages(data, "branches", "all", [], draft);
  const [generic] = composeGenericContestMessages(data,
    [{ id: "generic:observer", userId: "observer", email: "observer@staff.test", name: "Observer" }], draft);
  for (const message of [personal, generic]) {
    assert.equal(message.subject, draft.subject);
    assert.match(message.text, /Gracias, equipo\.\nVamos por más <hoy> & juntos\./);
    assert.match(message.html, /Gracias, equipo\.<br>Vamos por más &lt;hoy&gt; &amp; juntos\./);
    assert.match(message.text, /7 leads válidos · 6 mudanzas que suman · 6 puntos/);
    assert.match(message.text, /1 punto = 1 mudanza/);
    assert.match(message.text, /periodo del concurso/);
    assert.match(message.text, /reabiertas no suman puntos/);
    assert.match(message.html, /bgcolor="#D4A017"/);
    assert.match(message.html, /bgcolor="#B8C0C3"/);
    assert.match(message.html, /bgcolor="#B9784D"/);
    assert.equal((message.html.match(/data-medal="3"/g) || []).length, 2);
    assert.match(message.html, /Fourth branch/, "full ranking includes participants below medal places");
    const ranks = [...message.html.matchAll(/data-ranking-rank="(\d+)"/g)].map(match => Number(match[1]));
    assert.deepEqual(ranks, [1, 2, 3, 3, 5]);
    assert.doesNotMatch(message.html, /Personal placeholder|width="33%"|<script>|CUSTOMER-PRIVATE|5512345678/);
    assert.doesNotMatch(message.text, /Podio:/);
  }
  assert.equal(JSON.stringify(data), original, "rendering old snapshots never rewrites their saved evidence");
});
test("Excel includes individual recognition, one row per lead and no customer contact values", async () => {
  const data = report();
  data.details.push({ ...data.details[0], participant: "Second approved branch" });
  const bytes = await buildContestWorkbook(data, "Foto de prueba", false);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as any);
  assert.deepEqual(workbook.worksheets.map(s => s.name), ["Resumen", "Ranking Sucursales", "Ranking Call Center", "Leads generales", "Ranking individual", "Detalle", "Destinatarios", "Correos"]);
  assert.equal(workbook.getWorksheet("Ranking individual")!.getCell("E2").value, 1);
  assert.equal(workbook.getWorksheet("Ranking individual")!.getCell("H2").value, "Reconocimiento sin premio");
  assert.equal(workbook.getWorksheet("Detalle")!.rowCount, 2);
  const values = JSON.stringify(workbook.worksheets.map(s => s.getSheetValues()));
  assert.doesNotMatch(values, /CUSTOMER-PRIVATE|5512345678/);
  assert.match(values, /manager@staff.test/);
  assert.match(values, /Así vamos al/);
});
test("preview/test environment cannot send contest email", async () => {
  assert.deepEqual(await contestEmailReadiness(), {
    ready: false, reason: "Los envíos están pausados en vista previa/pruebas o no se pudo verificar el almacén de correo. No se enviará nada; puedes copiar el correo.",
  });
});

test("generic audience includes Logistics and named observers, not branch teammates or explicit call center", () => {
  const data = report();
  data.participants.push(person("logistics", "branches"), person("jackie", "branches"));
  const staff = [
    { id: "branch", name: "Branch", email: "roma@u-storage.com.mx" },
    { id: "unknown", name: "Unassigned", email: "central@u-storage.com.mx" },
    { id: "logistics", name: "Logistics", email: "operations@u-storagelogistics.com" },
    { id: "jackie", name: "Jackie", email: "j.surname@ustorage.com.mx" },
    { id: "alfonso", name: "Alfonso Cuétara", email: "a.cuetara@ustorage.com.mx" },
    { id: "agent", name: "Agent", email: "agent@u-storagelogistics.com" },
    { id: "explicit", name: "Call center", email: "fcervantes@u-storage.com.mx" },
    { id: "external", name: "External", email: "outsider@example.test" },
  ];
  const audience = selectGenericRecipients(staff, data.participants);
  assert.deepEqual(new Set(audience.recipients.map(p => p.userId)), new Set(["unknown", "logistics", "jackie", "alfonso"]));
  assert.deepEqual(audience.warnings, []);
  const [message] = composeGenericContestMessages(data, audience.recipients, { intro: "<script>Equipo</script>" });
  assert.match(message.text, /Resumen general|resumen general/);
  assert.match(message.text, /Meta conjunta: 1\/40/);
  assert.match(message.text, /#1 branch/);
  assert.doesNotMatch(message.text, /Tu posición|CUSTOMER-PRIVATE|5512345678/);
  assert.match(message.html, /&lt;script&gt;Equipo/);
  assert.doesNotMatch(message.html, /<script>|Tu posición|CUSTOMER-PRIVATE|5512345678/);
  assert.deepEqual(message.cc, []);
  assert.match(composeGenericContestMessages(data, audience.recipients)[0].text, /qué sucursales van a la cabeza/);
  assert.equal(selectGenericRecipients(staff.filter(p => p.id !== "jackie"), data.participants).warnings.some(s => /Jackie/.test(s)), true);
});
