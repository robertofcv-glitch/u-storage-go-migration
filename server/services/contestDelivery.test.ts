import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import type { ContestData, Participant } from "@shared/contest";
import { DEFAULT_CONTESTS } from "@shared/contest";
import { calculateContest } from "./contestCalculation";
import { composeContestMessages, contestEmailReadiness } from "./contestEmail";
import { buildContestWorkbook } from "./contestExport";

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
