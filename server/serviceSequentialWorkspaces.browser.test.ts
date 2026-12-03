import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";
import { initialServiceWorkingDetails } from "@shared/serviceWorkingDetails";
import { OPERATIONS_REVIEW_SECTIONS } from "@shared/servicePreparationWorkflow";

// This is a UI contract fixture, not a second implementation of the guarded
// commands. Transactional authority is exercised in serviceExecution.db.test.ts.
test("sequential service workspaces review current evidence, return to CX and wait explicitly for departure", { timeout: 240_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-sequential-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "vite"),
    optimizeDeps: { entries: [path.resolve("server/testSupport/paidHandoffBrowser.tsx")] },
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get("/admin/dashboard/services/prep", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext(), page = await context.newPage();
  page.on("dialog", dialog => dialog.accept());
  page.setDefaultTimeout(20_000);
  const errors: string[] = [], writes: any[] = [], reads: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let permissions: string[] = [C.SERVICE_READ, C.SERVICE_OPERATIONS_PREPARE];
  let conflict = false, failNote = false, dossierFailure = false;
  const service: any = { id: "prep", quoteId: "source", serviceNumber: "USG-SYNTHETIC", stage: "operations_preparing",
    assignmentId: "actual-assignment", assignment: { id: "actual-assignment", status: "accepted" },
    mover: { id: "actual-mover", companyName: "Mover actual" },
    resources: [{ vehicle: { id: "actual-truck", name: "Camión asignado" } }],
    personnel: [{ id: "actual-person", name: "Equipo actual" }],
    fulfillment: { currentReservation: { status: "confirmed" } },
    snapshot: { contact: { name: "Cliente sintético", email: "synthetic@example.test", phone: "5511112222" },
      addresses: { from: "Origen guardado", to: "Destino guardado" },
      serviceStart: "2020-10-01T16:00:00.000Z", timezone: "America/Tijuana",
      appointmentContext: { pickup: { city: "Tijuana", cityId: "tj", timezone: "America/Tijuana" } },
      inventory: [{ id: "box", itemName: "Caja", category: "boxes", quantity: 2 }],
      commercialTerms: { amount: "1000.00", currency: "MXN" } } };
  const working: any = initialServiceWorkingDetails(service, {});
  working.allocation.method = "platform";
  const actor = { actorId: "synthetic-staff", activeRole: "fixture", at: "2026-12-01T18:00:00.000Z" };
  const fingerprint = "a".repeat(64);
  for (const section of ["contact", "route", "inventory", "appointment", "allocation", "price"]) working.reviews[section] = actor;
  working.preparationCompletion = { ...actor, fingerprint };
  const workflow: any = { protocol: 2, cycle: 1, submission: { ...actor, fingerprint }, reviews: {}, history: [] };
  working.preparationWorkflow = workflow;
  const preparation: any = { workspaceAvailable: true, handoffAvailable: true, version: 1, workingDetails: working,
    currentAppointment: { ...working.appointment, available: true, valid: true, source: "working_appointment" }, preparationWorkflow: workflow, compatibility: "sequential_v2",
    nextResponsibleTeam: "operations", ready: false,
    sectionReview: { completed: true, missingSections: [], completion: working.preparationCompletion },
    teams: { operations: { blockers: [] }, cx: { blockers: [] } } };
  const project = () => {
    if (!working.preparationWorkflow) {
      delete preparation.operationsReview;
      delete preparation.preparationWorkflow;
      return;
    }
    const missing = OPERATIONS_REVIEW_SECTIONS.filter(key => workflow.reviews[key]?.status !== "confirmed" || workflow.reviews[key]?.fingerprint !== fingerprint);
    preparation.operationsReview = { submitted: !workflow.submission?.invalidatedAt, missing, fingerprint,
      fingerprints: Object.fromEntries(OPERATIONS_REVIEW_SECTIONS.map(key => [key, fingerprint])),
      approved: !!workflow.approval };
    preparation.ready = !!workflow.approval && preparation.teams.operations.blockers.length === 0;
    preparation.sectionReview = { completed: !working.preparationCompletion?.invalidatedAt,
      missingSections: ["contact", "route", "inventory", "appointment", "allocation", "price"].filter(key => !working.reviews[key]),
      completion: working.preparationCompletion };
  };
  project();
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) return url.origin === origin ? route.continue() : route.abort();
    if (req.method() === "GET") reads.push(p);
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "synthetic-staff", fullName: "Fixture",
      roles: [{ role: "admin" }], activePlatformRole: "fixture", effectivePermissions: permissions } } });
    if (p === "/api/admin/services/prep") { project(); return route.fulfill({ json: { service, preparation, timeline: [] } }); }
    if (p === "/api/admin/services/prep/dossier") return dossierFailure
      ? route.fulfill({ status: 403, json: { message: "Evidencia no disponible con este acceso" } })
      : route.fulfill({ json: { items: [], unavailable: [], canUpload: true, total: 0, hasMore: false } });
    if (p.includes("/commands/")) {
      const body = req.postDataJSON(); writes.push(body);
      if (conflict) { conflict = false; preparation.version++; return route.fulfill({ status: 409, json: { message: "Service preparation version changed; refresh" } }); }
      if (failNote) { failNote = false; return route.fulfill({ status: 503, json: { message: "Nota no guardada; reintenta" } }); }
      assert.equal(body.expectedVersion, preparation.version);
      if (body.command === "review_operations") {
        if (["appointment", "allocation"].includes(body.operationsReview.section)) assert.equal(body.operationsReview.evidenceFingerprint, fingerprint);
        workflow.reviews[body.operationsReview.section] = { ...actor, ...body.operationsReview, fingerprint };
      } else if (body.command === "return_to_cx") {
        workflow.returned = { ...actor, sections: body.unresolvedSections, explanation: body.note };
        workflow.submission.invalidatedAt = actor.at;
        working.preparationCompletion.invalidatedAt = actor.at;
        for (const section of body.unresolvedSections) {
          delete workflow.reviews[section];
          delete working.reviews[section === "handoff" ? "price" : section];
        }
        service.stage = "preparing"; preparation.nextResponsibleTeam = "cx";
      } else if (body.command === "review_section") working.reviews[body.section] = actor;
      else if (body.command === "complete_preparation") {
        assert.ok(body.response?.trim(), "return requires a recorded response");
        assert.deepEqual(["contact", "route", "inventory", "appointment", "allocation", "price"].filter(key => !working.reviews[key]), []);
        workflow.returned.resolvedAt = actor.at;
        workflow.submission = { ...actor, fingerprint, response: body.response };
        working.preparationCompletion = { ...actor, fingerprint };
        workflow.cycle++; service.stage = "operations_preparing"; preparation.nextResponsibleTeam = "operations";
      } else if (body.command === "complete_operations") {
        assert.deepEqual(preparation.operationsReview.missing, []);
        workflow.approval = { ...actor, fingerprint }; service.stage = "ready_for_service";
      }
      workflow.history.push({ ...actor, cycle: workflow.cycle, action: body.command, data: {
        note: body.note, review: body.operationsReview, returned: workflow.returned, submission: workflow.submission } });
      preparation.version++; project();
      return route.fulfill({ json: { stage: service.stage, version: preparation.version, workingDetails: working,
        preparation, sectionReview: preparation.sectionReview } });
    }
    if (p === "/api/ustorage/branches") return route.fulfill({ json: { branches: [] } });
    if (p === "/api/admin/dispatch/quotes/source/detail")
      return route.fulfill({ json: { quote: { id: "source", workflowMode: "dispatch", commercialStage: "confirmed" }, assignments: [] } });
    if (p.endsWith("/partner-workspace")) return route.fulfill({ status: 409, json: { message: "No partner proposal" } });
    return route.fulfill({ json: [] });
  });
  const goto = async (workspace = "admin-operations", space = "") => {
    await page.goto(`${origin}/admin/dashboard/services/prep?lang=es&workspace=${workspace}${space ? `&space=${space}` : ""}`, { waitUntil: "domcontentloaded" });
  };
  const expand = async (section: string) => {
    const panel = page.getByTestId(`service-operations-review-${section}`);
    if (!(await panel.evaluate(element => (element as HTMLDetailsElement).open))) await panel.locator("summary").click();
  };
  const review = async (section: string) => {
    await expand(section);
    const version = preparation.version + 1;
    await page.getByTestId(`service-operations-save-${section}`).click();
    await page.waitForFunction(v => document.querySelector('[data-testid="service-operations-workspace"]')?.getAttribute("data-revision") === String(v), version);
  };
  try {
    await goto();
    await page.getByTestId("service-operations-workspace").waitFor();
    assert.match(await page.locator("body").innerText(), /Preparación Operaciones/);
    assert.match(await page.getByTestId("service-operations-workspace").innerText(), /America\/Tijuana/);
    assert.match(await page.getByTestId("service-current-appointment").innerText(), /2020/);
    assert.match(await page.getByTestId("service-operations-workspace").innerText(), /Camión asignado/);
    assert.match(await page.getByTestId("service-operations-workspace").innerText(), /Equipo actual/);
    assert.equal(await page.getByTestId("service-working-details-workspace").filter({ visible: true }).count(), 0);
    await page.getByTestId("shared-dossier").waitFor();
    assert.equal(await page.getByTestId("dossier-dropzone").count(), 0, "read-only media never duplicates upload controls");
    assert.equal(reads.some(p => p.includes("/manual-activities") || p.includes("/inbox") || p.includes("/finance")), false);
    assert.equal(writes.length, 0, "inspecting evidence never completes a review");
    await page.getByRole("button", { name: "Actividad e historial", exact: true }).click();
    await page.getByTestId("shared-dossier").filter({ visible: true }).getByRole("heading", { name: "Expediente compartido", exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("space"), "activity");
    assert.equal(reads.some(p => p.includes("/manual-activities") || p.includes("/inbox") || p.includes("/finance")), false,
      "full service evidence is independent of Commercial and inbox authority");
    await page.getByRole("tab", { name: "Espacio de etapa", exact: true }).click();
    assert.equal(await page.getByTestId("service-complete-operations").isDisabled(), true);
    await expand("contact");
    await page.getByTestId("service-operations-note-contact").fill("Confirmado por teléfono");
    await review("contact");
    assert.equal(workflow.reviews.contact.note, "Confirmado por teléfono");
    await review("appointment"); await review("allocation");
    await page.getByTestId("service-operations-general-note").fill("Acceso sujeto a aviso al guardia");
    failNote = true;
    await page.getByTestId("service-operations-save-note").click();
    await page.getByText("Nota no guardada; reintenta", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("service-operations-general-note").inputValue(), "Acceso sujeto a aviso al guardia");
    await page.getByTestId("service-operations-save-note").click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="service-operations-general-note"]') as HTMLTextAreaElement)?.value === "");
    await page.getByTestId("service-return-section-route").check();
    assert.equal(await page.getByTestId("service-return-submit").isDisabled(), true);
    await page.getByTestId("service-return-explanation").fill("Aclara el acceso del destino");
    await page.getByTestId("service-return-submit").click();
    await page.getByTestId("service-working-details-workspace").waitFor();
    assert.match(await page.locator("body").innerText(), /Aclara el acceso del destino/);
    assert.ok(working.reviews.contact, "unaffected CX reviews survive return");
    assert.equal(working.reviews.route, undefined);
    assert.equal(await page.getByTestId("service-complete-preparation").isDisabled(), true);
    const routeStep = page.getByTestId("guided-step-route");
    if (await routeStep.getAttribute("aria-expanded") !== "true") await routeStep.click();
    await page.getByTestId("service-working-review-route").click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="service-working-review-route"]') as HTMLInputElement)?.checked);
    assert.equal(await page.getByTestId("service-complete-preparation").isDisabled(), true, "re-review alone does not supply CX response");
    await page.getByTestId("service-return-response").fill("Acceso confirmado con el cliente");
    await page.getByTestId("service-complete-preparation").click();
    await page.getByTestId("service-operations-workspace").waitFor();
    assert.ok(workflow.returned.resolvedAt);
    assert.match(await page.getByTestId("service-operations-workspace").innerText(), /Acceso confirmado con el cliente/);
    await expand("route");
    await page.getByTestId("service-operations-note-route").fill("Borrador durante conflicto");
    conflict = true;
    await page.getByTestId("service-operations-save-route").click();
    await page.getByText(/Service preparation version changed/).first().waitFor();
    assert.equal(await page.getByTestId("service-operations-note-route").inputValue(), "Borrador durante conflicto");
    assert.equal(await page.getByTestId("service-complete-operations").isDisabled(), true);
    await page.getByRole("button", { name: "Actualizar", exact: true }).click();
    await review("route");
    for (const section of ["inventory", "handoff"]) await review(section);
    const openSummaries = page.locator('[data-testid^="service-operations-review-"][open] > summary');
    while (await openSummaries.count()) await openSummaries.first().click();
    assert.equal(await page.getByTestId("service-complete-operations").isEnabled(), true);
    assert.equal(await page.getByTestId("service-complete-operations").evaluate(el => !!el.closest("details")), false);
    await page.getByTestId("service-operations-general-note").fill("Nota todavía sin guardar");
    assert.equal(await page.getByTestId("service-complete-operations").isDisabled(), true, "approval cannot silently discard a note draft");
    await page.getByTestId("service-operations-general-note").fill("");
    workflow.reviews.appointment.fingerprint = "b".repeat(64);
    await page.reload(); await page.getByTestId("service-operations-workspace").waitFor();
    await page.getByTestId("service-operations-review-appointment").getByText("Revisar de nuevo", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("service-complete-operations").isDisabled(), true, "an invalidated review is not an all-green checklist");
    await review("appointment");
    preparation.currentAppointment = { serviceStart: "", timezone: "", city: "", available: false, valid: false, source: "unavailable" };
    preparation.teams.operations.blockers = ["authoritative_schedule_and_city_timezone_required"];
    await page.reload(); await page.getByTestId("service-operations-workspace").waitFor();
    assert.doesNotMatch(await page.getByTestId("service-operations-workspace").innerText(), /2020/, "unavailable current appointment must not fall back to an old agreement");
    assert.equal(await page.getByTestId("service-complete-operations").isDisabled(), true);
    preparation.currentAppointment = { ...working.appointment, available: true, valid: true, source: "working_appointment" };
    // Revalidation is server-derived, never an all-green local checkbox count.
    preparation.teams.operations.blockers = ["missing_assignment"];
    await page.reload(); await page.getByTestId("service-operations-workspace").waitFor();
    assert.equal(await page.getByTestId("service-complete-operations").isDisabled(), true);
    assert.match(await page.getByTestId("service-operations-workspace").innerText(), /Falta asignación/);
    await expand("allocation");
    await page.getByTestId("service-operations-review-allocation").getByRole("button", { name: "Editar", exact: true }).click();
    const allocationStep = page.getByTestId("guided-step-allocation");
    if (await allocationStep.getAttribute("aria-expanded") !== "true") await allocationStep.click();
    await page.getByTestId("dispatch-console").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("space"), "details", "assignment corrections use the existing supporting destination");
    preparation.teams.operations.blockers = [];
    await goto(); await page.getByTestId("service-complete-operations").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
    // The persistent shell switches to its mobile drawer after the viewport
    // change. Measure its settled layout, not the outgoing desktop sidebar.
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.evaluate(() => { document.documentElement.style.zoom = ""; });
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/service-operations-checklist.jpg", fullPage: true });
    await page.getByTestId("service-complete-operations").click();
    await page.getByTestId("service-ready-waiting").waitFor();
    assert.equal(service.stage, "ready_for_service");
    assert.match(await page.getByTestId("service-ready-waiting").innerText(), /America\/Tijuana/);
    assert.equal(await page.getByTestId("service-working-details-workspace").filter({ visible: true }).count(), 0);
    assert.equal(await page.getByTestId("service-operations-workspace").count(), 0);
    assert.equal(await page.getByTestId("shared-dossier").count(), 0, "full evidence belongs in a supporting space");
    assert.equal(writes.some(item => item.command === "depart"), false, "past appointment cannot automatically depart");
    await page.reload(); await page.getByTestId("service-ready-waiting").waitFor();
    assert.equal(service.stage, "ready_for_service");
    preparation.teams.operations.blockers = ["expired_operating_window"];
    await page.reload(); await page.getByTestId("service-ready-waiting").waitFor();
    assert.equal(preparation.ready, false, "saved Lista placement does not manufacture current departure readiness");
    assert.equal(await page.getByTestId("service-operations-workspace").count(), 0,
      "an elapsed operating window alone does not reopen the Operations checklist");
    assert.equal(writes.some(item => item.command === "depart"), false);
    preparation.teams.operations.blockers = [];
    const stageTab = page.getByRole("tab", { name: "Espacio de etapa", exact: true });
    await stageTab.focus(); await page.keyboard.press("ArrowRight");
    await page.getByRole("tab", { name: "Todos los detalles", exact: true }).waitFor({ state: "visible" });
    assert.equal(new URL(page.url()).searchParams.get("space"), "details");
    assert.equal(await page.getByRole("tab", { name: "Todos los detalles", exact: true }).evaluate(el => el === document.activeElement), true);
    await page.reload();
    assert.equal(new URL(page.url()).searchParams.get("space"), "details", "supporting destination survives reload");
    permissions = [C.SERVICE_READ];
    service.stage = "operations_preparing"; delete workflow.approval;
    await goto("admin-customer-care");
    await page.getByTestId("service-operations-workspace").waitFor();
    assert.equal(await page.getByTestId("service-complete-operations").isDisabled(), true);
    await expand("appointment");
    assert.equal(await page.getByTestId("service-operations-save-appointment").isDisabled(), true);
    dossierFailure = true;
    await page.reload();
    await page.getByText("Evidencia no disponible con este acceso", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("service-complete-operations").isDisabled(), true);
    service.stage = "ready_for_service";
    delete preparation.preparationWorkflow; delete working.preparationWorkflow; delete preparation.operationsReview;
    preparation.compatibility = "grandfathered_ready";
    await goto("admin-customer-care");
    await page.getByTestId("service-ready-waiting").waitFor();
    assert.match(await page.getByTestId("service-ready-waiting").innerText(), /históric|heredad/i);
    assert.match(await page.getByTestId("service-ready-waiting").innerText(), /Origen guardado/);
    assert.equal(writes.some(item => ["approve_operations", "approve_cx"].includes(item.command)), false);
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/service-ready-waiting.jpg", fullPage: true });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
