import { selectPlatformOption, platformOptions } from "./testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createServer as createVite } from "vite";
import { partnerCommandSchema, operationsPartnerCommandSchema, type PartnerEvent, type PartnerJob } from "../shared/partnerJobs";

test("partner check/report and admin configure/review workflows retain chronology, offsets and edits", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "partner-jobs-browser-"));
  const app = express(), server = createServer(app);
  const vite = await createVite({
    configFile: false, root: path.resolve("client"), plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: [
      { find: "@/contexts/PartnerCompanyContext", replacement: path.resolve("server/testSupport/partnerJobsMocks.ts") },
      { find: "@/hooks/useAuth", replacement: path.resolve("server/testSupport/partnerJobsMocks.ts") },
      { find: "@", replacement: path.resolve("client/src") },
      { find: "@shared", replacement: path.resolve("shared") },
    ] },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get("/__partner-jobs", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/partnerJobsBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const originalId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  let revision = 1;
  let reportAttempts = 0;
  let terminal = false;
  let denied = false;
  const reportBodies: Array<Record<string, unknown>> = [];
  const version = () => String(revision).padStart(64, "0");
  const events: PartnerEvent[] = [
    { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", type: "lifecycle", actorId: "ops-1", source: "operations", recordedAt: "2026-07-20T12:00:00.000Z", assignmentId: "fixture-assignment", revision: "snapshot", fromStage: "scheduled", toStage: "en_route" },
    { id: originalId, type: "report", actorId: "partner-1", source: "partner", recordedAt: "2026-07-20T12:15:00.000Z", occurredAt: "2026-07-20T12:00:00.000Z", assignmentId: "fixture-assignment", revision: "snapshot", kind: "loading", note: "Original loading note" },
  ];
  let checks: PartnerJob["checks"] = [{
    key: "vehicle_confirmed", titleEs: "Vehículo confirmado", titleEn: "Vehicle confirmed", description: "Confirm the vehicle.", applicability: "Before departure", owner: "partner", state: "active",
  }];
  const makeJob = (): PartnerJob => ({
    id: "fixture-job", folio: "MV-2048", assignmentId: "fixture-assignment", companyId: "fixture-company", version: version(),
    stage: terminal ? "cancelled" : "preparing", rawStage: terminal ? "cancelled" : "scheduled", compatibility: "legacy_evidence_only", terminal,
    startsAt: "2026-08-01T19:00:00.000Z", endsAt: "2026-08-01T22:00:00.000Z", timezone: "America/Mexico_City",
    route: { from: "Roma Norte", to: "Coyoacán" }, vehicles: [{ id: "v-1", name: "Isuzu 3.5 t" }],
    personnel: [{ id: "p-1", name: "María Soto", role: "Lead" }], preparation: "0/1 draft_nonblocking", nextAction: "review_checks",
    scope: { inventory: [], storage: {}, access: {}, ancillaries: [], instructions: null, exception: null }, checks, events: [...events],
  });
  const browserPage = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: "America/Mexico_City" });
  browserPage.setDefaultTimeout(12000);
  const pageErrors: string[] = [];
  browserPage.on("pageerror", error => pageErrors.push(error.message));
  await browserPage.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    try {
      if (pathname === "/api/partner/company") {
        const readonly = new URL(browserPage.url()).searchParams.has("readonly");
        return route.fulfill({ json: { company: { id: "fixture-company", companyName: "Synthetic Mover", partnerStatus: "active", onboardingComplete: true },
          membership: { id: "fixture-membership", role: readonly ? "viewer" : "admin", status: "active" },
          permissions: readonly ? ["company:read"] : ["company:read", "dispatch:manage"] } });
      }
      if (pathname === "/api/partner/services/fixture-job" && route.request().method() === "GET")
        return route.fulfill(denied ? { status: 403, json: { message: "Current membership was revoked" } } : { json: makeJob() });
      if (pathname === "/api/partner/services") return route.fulfill({ json: {
        jobs: url.searchParams.get("view") === "history" ? [makeJob()] : [],
        counts: { active: 0, history: 1 }, policy: {},
      } });
      if (pathname === "/api/admin/services/fixture-job/partner-workspace" && route.request().method() === "GET")
        return route.fulfill({ json: makeJob() });
      if (pathname === "/api/partner/services/fixture-job/commands" || pathname === "/api/admin/services/fixture-job/partner-workspace/commands") {
        const body = route.request().postDataJSON();
        if (pathname.includes("/api/partner/")) {
          const parsed = partnerCommandSchema.parse(body);
          if (parsed.command === "report") {
            reportBodies.push(body);
            if (reportAttempts++ === 0)
              return route.fulfill({ status: 503, json: { message: "Synthetic retryable failure" } });
          }
          const event: PartnerEvent = { ...parsed, id: crypto.randomUUID(), actorId: "partner-1", source: "partner", type: parsed.command, recordedAt: new Date().toISOString(), assignmentId: parsed.expectedAssignmentId, revision: "snapshot" } as PartnerEvent;
          events.push(event); revision++;
          return route.fulfill({ json: { ...event, serviceVersion: version(), currentRevision: "snapshot" } });
        }
        const parsed = operationsPartnerCommandSchema.parse(body);
        if (parsed.command === "configure") checks = parsed.checks;
        const event: PartnerEvent = { ...parsed, id: crypto.randomUUID(), actorId: "ops-1", source: "operations", type: parsed.command, recordedAt: new Date().toISOString(), assignmentId: parsed.expectedAssignmentId, revision: "snapshot" } as PartnerEvent;
        events.push(event); revision++;
        return route.fulfill({ json: { ...event, serviceVersion: version(), currentRevision: "snapshot" } });
      }
      return route.fulfill({ status: 404, json: { message: `Unexpected fixture request: ${pathname}` } });
    } catch (error) {
      return route.fulfill({ status: 400, json: { message: String(error) } });
    }
  });
  try {
    await browserPage.goto(`http://127.0.0.1:${address.port}/__partner-jobs`);
    await browserPage.getByRole("heading", { name: "Partner readiness" }).waitFor();
    await browserPage.getByRole("button", { name: "Record" }).click();
    await selectPlatformOption(browserPage.getByLabel("Record state"), "completed");
    await browserPage.getByLabel("Note", { exact: true }).fill("Vehicle checked and crew ready.");
    await browserPage.getByRole("button", { name: "Save record" }).click();
    await browserPage.getByRole("status").filter({ hasText: "Record saved." }).waitFor();
    await selectPlatformOption(browserPage.getByLabel("Report type"), "correction");
    await selectPlatformOption(browserPage.getByLabel("Report being corrected"), originalId);
    await browserPage.getByLabel("Event date and time").fill("2026-08-01T13:30");
    await browserPage.getByLabel("Description").fill("Correction: loading began later than first recorded.");
    await browserPage.getByRole("button", { name: "Submit report" }).click();
    await browserPage.getByText("Synthetic retryable failure").waitFor();
    await browserPage.getByRole("button", { name: "Submit report" }).click();
    await browserPage.getByLabel("Description").waitFor();
    await browserPage.getByText("Correction: loading began later than first recorded.", { exact: true }).waitFor();
    const correctionCommand = events.find(event => event.type === "report" && event.kind === "correction");
    assert.ok(correctionCommand);
    assert.equal(correctionCommand.correctsId, originalId);
    assert.equal(correctionCommand.occurredAt, "2026-08-01T19:30:00.000Z");
    assert.equal(reportBodies.length, 2);
    assert.equal(reportBodies[0].key, reportBodies[1].key, "same-payload retry must retain its idempotency key");
    assert.ok(events.some(event => event.id === originalId), "the original event remains in the timeline");
    await browserPage.getByRole("button", { name: "Admin workspace" }).click();
    await browserPage.getByRole("heading", { name: "Readiness & reports" }).waitFor();
    await browserPage.getByLabel("Key").first().fill("vehicle_ready");
    assert.equal(await browserPage.getByLabel("Key").first().evaluate(element => element === document.activeElement), true, "editing a key must not remount its fieldset");
    await browserPage.getByRole("button", { name: "Save readiness" }).click();
    await browserPage.getByRole("status").filter({ hasText: "Record saved without" }).waitFor();
    const correctionCard = browserPage.getByRole("article").filter({ hasText: "Correction: loading began later" });
    await correctionCard.getByLabel("Review note").fill("Reviewed current correction and evidence.");
    await correctionCard.getByRole("button", { name: "Record review" }).click();
    assert.ok(events.some(event => event.type === "configure"));
    assert.ok(events.some(event => event.type === "review" && event.reportId === correctionCommand.id && event.decision === "acknowledged"));
    await browserPage.setViewportSize({ width: 402, height: 874 });
    terminal = true;
    await browserPage.goto(`http://127.0.0.1:${address.port}/__partner-jobs?lang=es`);
    await browserPage.getByRole("heading", { name: "Preparación del socio" }).waitFor();
    assert.equal(await browserPage.getByRole("button", { name: "Enviar informe" }).count(), 0);
    assert.equal(await browserPage.getByRole("button", { name: "Registrar", exact: true }).count(), 0);
    assert.equal(await browserPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, "Spanish mobile workspace stays within the viewport");
    terminal = false;
    await browserPage.goto(`http://127.0.0.1:${address.port}/__partner-jobs?readonly=1`);
    await browserPage.getByText("Read-only access.").waitFor();
    assert.equal(await browserPage.getByRole("button", { name: "Submit report" }).count(), 0);
    denied = true;
    await browserPage.goto(`http://127.0.0.1:${address.port}/__partner-jobs`);
    await browserPage.getByText("This job could not be loaded.").waitFor();
    assert.equal(await browserPage.getByText("Roma Norte", { exact: true }).count(), 0, "revoked deep link retires prior detail");
    denied = false; terminal = true;
    await browserPage.goto(`http://127.0.0.1:${address.port}/__partner-jobs?list=1&lang=es`);
    await browserPage.getByText("No hay servicios activos", { exact: true }).waitFor();
    await browserPage.getByRole("button", { name: /Historial/ }).click();
    await browserPage.getByText("MV-2048", { exact: true }).waitFor();
    assert.ok(await browserPage.getByText("Isuzu 3.5 t", { exact: false }).count());
    assert.ok(pageErrors.length === 0, pageErrors.join("\n"));
  } finally {
    await browserPage.close();
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
