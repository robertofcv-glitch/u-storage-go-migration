import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { INITIAL_SERVICE_SURVEY } from "../../../../shared/serviceSurvey";
import { canAccessAdminPage } from "../../../../shared/adminPageAccess";

test("service survey UI: CX authorization, public answers, completion projections and historical provenance", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-survey-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    resolve: { alias: [
      { find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") },
      { find: /^@\/hooks\/useAuth$/, replacement: path.resolve("client/src/testSupport/surveyBrowserAuth.ts") },
      { find: /^@\/components\/layout\/DashboardLayout$/, replacement: path.resolve("client/src/testSupport/SurveyBrowserLayout.tsx") },
    ] },
    optimizeDeps: { entries: [path.resolve("client/src/testSupport/ServiceSurveyBrowser.tsx")] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get(["/encuesta", "/admin/dashboard/service-overview", "/admin/dashboard/services", "/admin/dashboard/services/:id", "/admin/dashboard/service-surveys"], async (req, res) =>
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/testSupport/ServiceSurveyBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const rows = [
    { id: "rated", serviceNumber: "USG-000041", stage: "service_performed", customerName: "Rated fixture", survey: { status: "rated", overall: 4 }, snapshot: {} },
    { id: "active-rated", serviceNumber: "USG-000044", stage: "in_progress", customerName: "Active rated fixture", survey: { status: "rated", overall: 5 }, snapshot: {} },
    { id: "unrated", serviceNumber: "USG-000042", stage: "closed", customerName: "Unrated fixture", survey: { status: "unrated", overall: null }, snapshot: {} },
    { id: "unavailable", serviceNumber: "USG-000043", stage: "finished", customerName: "Unavailable fixture", survey: { status: "unavailable", overall: null }, snapshot: {} },
    { id: "missing-projection", serviceNumber: "USG-000045", stage: "closed", customerName: "Missing projection fixture", snapshot: {} },
  ];
  let historical: any = null, publicPosts = 0, configGets = 0, sharingPrepared = false;
  const sharedSurveyUrl = `${origin}/encuesta#synthetic-private-survey`;
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (url.hostname === "wa.me") return route.fulfill({ contentType: "text/html", body: "<p>Prepared WhatsApp fixture; no provider contacted.</p>" });
    if (url.origin !== origin) return route.abort();
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/admin/services?view=all" || p === "/api/admin/services") return route.fulfill({ json: { services: rows } });
    if (p === "/api/admin/services/numbering-compatibility") return route.fulfill({ json: { historical_unnumbered: 0, installed: true, sequence_installed: true } });
    if (p === "/api/admin/service-surveys/config" && req.method() === "GET") {
      configGets++;
      return route.fulfill({ json: { ready: true, versionId: "survey-version-current", definition: INITIAL_SERVICE_SURVEY,
        trigger: "service_performed", permissions: { configure: true, historical: true, send: true, view: true } } });
    }
    if (p === "/api/admin/service-surveys/config" && req.method() === "POST")
      return route.fulfill({ json: { ready: true, versionId: "survey-version-next", definition: JSON.parse(req.postData() || "{}").definition,
        trigger: "service_performed", permissions: { configure: true, historical: true, send: true, view: true } } });
    if (p === "/api/admin/services/historical/survey" && req.method() === "GET") return route.fulfill({ json: {
      ready: true, eligible: true, projection: historical ? { status: historical.overall == null ? "unrated" : "rated", overall: historical.overall } : { status: "unrated", overall: null },
      invitation: null, delivery: null, sharing: sharingPrepared ? { state: "sharing_prepared", preparedAt: "2026-11-16T18:00:00.000Z", preparedBy: "Fixture staff" } : null,
      response: historical, definition: INITIAL_SERVICE_SURVEY, versionId: "survey-version-current",
      permissions: { configure: false, historical: true, send: true, view: true },
    } });
    if (p === "/api/admin/services/historical/survey/whatsapp" && req.method() === "POST") {
      sharingPrepared = true;
      return route.fulfill({ json: { url: sharedSurveyUrl, state: "sharing_prepared",
        whatsappUrl: `https://wa.me/528000000000?text=${encodeURIComponent(`Encuesta: ${sharedSurveyUrl}`)}` } });
    }
    if (p === "/api/admin/services/historical/survey/historical" && req.method() === "POST") {
      const body = JSON.parse(req.postData() || "{}");
      historical = { answers: body.submission.answers, comments: body.submission.comments, respondentName: body.submission.respondentName,
        overall: body.submission.answers[INITIAL_SERVICE_SURVEY.questions[0].id]?.value ?? null, incomplete: true,
        mode: "historical", collectedAt: body.collectedAt, recordedAt: "2026-11-16T18:00:00.000Z",
        recordedBy: "Fixture staff", source: body.source, evidence: body.evidence };
      return route.fulfill({ json: { response: historical } });
    }
    if (p.startsWith("/api/service-surveys/public/")) {
      if (req.method() === "GET") return route.fulfill({ json: { state: "open", definition: INITIAL_SERVICE_SURVEY, serviceReference: "USG-000041" } });
      publicPosts++;
      return route.fulfill({ json: { state: "answered" } });
    }
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await mkdir("docs/survey-captures", { recursive: true });
    assert.equal(canAccessAdminPage("/admin/dashboard/service-surveys", ["module:ratings"]), false);
    assert.equal(canAccessAdminPage("/admin/dashboard/service-surveys", ["module:ratings", "action:ratings:manage"]), true);
    await page.goto(`${origin}/admin/dashboard/service-overview?workspace=admin-customer-care`);
    await page.locator('[data-workspace-key="admin-customer-care"] a[href="/admin/dashboard/service-surveys"]').waitFor();
    assert.equal(await page.locator('[data-workspace-key="admin-operations"] a[href="/admin/dashboard/service-surveys"]').count(), 0,
      "Encuestas is grouped only in Customer Care by its canonical route");
    await page.getByRole("link", { name: "Encuestas" }).click();
    await page.getByRole("heading", { name: "Encuestas", exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("workspace"), "admin-customer-care");
    await page.getByRole("button", { name: "Añadir pregunta" }).waitFor();
    // Capture the real editor, not the test harness's deliberately unstyled navigation.
    await page.locator('nav[aria-label="Navegación fixture"]').evaluate(node => { (node as HTMLElement).hidden = true; });
    await page.screenshot({ path: "docs/survey-captures/service-surveys-editor.jpg", type: "jpeg", quality: 65 });
    await page.getByRole("button", { name: "Vista previa" }).click();
    const previewSubmit = page.getByRole("button", { name: "Enviar prueba" });
    assert.equal(await previewSubmit.isDisabled(), true, "preview cannot be submitted before required answers");
    for (let i = 0; i < 8; i++) {
      const fieldset = page.locator("fieldset").nth(i);
      if (i === 6) await fieldset.getByRole("button", { name: "No me tocó pagar / No aplica" }).click();
      else await fieldset.getByRole("radio").last().click();
    }
    await previewSubmit.click();
    await page.getByText(/Vista de respuesta completada/).waitFor();
    await page.getByRole("button", { name: "Nueva prueba" }).click();
    assert.equal(await page.locator("fieldset").first().getByRole("radio").first().getAttribute("aria-checked"), "false");
    await page.getByRole("button", { name: "Cerrar vista previa" }).click();
    await page.goto(`${origin}/admin/dashboard/service-surveys`);
    await page.getByRole("heading", { name: "Encuestas", exact: true }).waitFor();
    await page.addInitScript(() => localStorage.setItem("survey-test-permissions", JSON.stringify(["module:ratings"])));
    await page.goto(`${origin}/admin/dashboard/service-surveys?workspace=admin-customer-care`);
    await page.getByText(/requiere action:ratings:manage/).waitFor();
    assert.equal(await page.getByRole("link", { name: "Encuestas" }).count(), 0);

    await page.goto(`${origin}/encuesta#synthetic-bearer`);
    await page.getByRole("heading", { name: "Encuesta de servicio", exact: true }).waitFor();
    assert.equal(await page.locator("fieldset").count(), 8);
    await page.screenshot({ path: "docs/survey-captures/service-surveys-desktop.jpg", type: "jpeg", quality: 65 });
    await page.getByRole("button", { name: "Enviar encuesta" }).click();
    await page.getByRole("alert").getByText(/Responda:/).waitFor();
    assert.equal(publicPosts, 0, "required answers prevent submission");
    const questionTwo = page.locator("fieldset").nth(1);
    await questionTwo.getByRole("radio", { name: "2 Mal" }).click();
    await questionTwo.getByText("Contactarnos", { exact: true }).waitFor();
    await questionTwo.getByRole("radio", { name: "3 Regular" }).click();
    assert.equal(await questionTwo.getByText("Contactarnos", { exact: true }).count(), 0, "low-score reasons disappear above 2");
    await page.locator("fieldset").nth(6).getByRole("button", { name: "No me tocó pagar / No aplica" }).waitFor();
    for (let i = 0; i < 8; i++) {
      const fieldset = page.locator("fieldset").nth(i);
      if (i === 6) await fieldset.getByRole("button", { name: "No me tocó pagar / No aplica" }).click();
      else await fieldset.getByRole("radio").last().click();
    }
    await page.getByRole("button", { name: "Enviar encuesta" }).click();
    await page.getByRole("heading", { name: "Encuesta terminada", exact: true }).waitFor();
    assert.equal(publicPosts, 1);
    await page.evaluate(() => { document.documentElement.style.zoom = "175%"; });
    await page.screenshot({ path: "docs/survey-captures/service-surveys-zoom.jpg", type: "jpeg", quality: 65 });
    const mobilePage = await context.newPage();
    await mobilePage.setViewportSize({ width: 390, height: 844 });
    await mobilePage.goto(`${origin}/encuesta#synthetic-bearer`);
    await mobilePage.getByRole("heading", { name: "Encuesta de servicio", exact: true }).waitFor();
    await mobilePage.screenshot({ path: "docs/survey-captures/service-surveys-mobile.jpg", type: "jpeg", quality: 65 });
    await mobilePage.close();

    await page.goto(`${origin}/admin/dashboard/service-overview?workspace=admin-customer-care`);
    const ratedCard = page.getByRole("button", { name: /Terminado · Calificado/ });
    await ratedCard.getByText("1", { exact: true }).waitFor();
    await page.getByRole("button", { name: /Terminado · Calificación no disponible/ }).getByText("2", { exact: true }).waitFor();
    await ratedCard.click();
    await page.waitForURL(url => url.pathname === "/admin/dashboard/services" && url.searchParams.get("survey") === "rated");
    await page.getByRole("row").filter({ hasText: "Rated fixture" }).getByText(/Terminado · Calificado/).waitFor();
    assert.equal(await page.getByRole("row").filter({ hasText: "Unrated fixture" }).count(), 0);
    assert.equal(await page.getByRole("row").filter({ hasText: "Active rated fixture" }).count(), 0, "the completion filter excludes an in-progress response");
    await page.getByRole("combobox", { name: "Filtrar por encuesta" }).click();
    await page.getByRole("option", { name: "Calificación no disponible", exact: true }).click();
    await page.getByRole("row").filter({ hasText: "Unavailable fixture" }).getByText(/Terminado · Calificación no disponible/).waitFor();
    await page.getByRole("row").filter({ hasText: "Missing projection fixture" }).getByText(/Terminado · Calificación no disponible/).waitFor();

    const configGetsBeforeHistorical = configGets;
    await page.goto(`${origin}/admin/dashboard/services/historical?workspace=admin-customer-care`);
    const popupPromise = context.waitForEvent("page");
    await page.getByRole("button", { name: "Enviar WhatsApp", exact: true }).click();
    const popup = await popupPromise;
    await popup.waitForURL(url => url.hostname === "wa.me");
    assert.equal(new URL(popup.url()).searchParams.get("text"), `Encuesta: ${sharedSurveyUrl}`);
    await popup.close();
    await page.getByText("Mensaje preparado", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Registrar encuesta histórica" }).click();
    const historicalQuestion = page.locator("fieldset").first();
    await historicalQuestion.getByRole("radio", { name: "4 Bien" }).click();
    await page.getByLabel("Fecha de recopilación").fill("2026-11-16T12:30");
    await page.getByLabel("Origen").fill("Formulario impreso");
    await page.getByLabel("Evidencia / referencia").fill("archivo-17");
    await page.getByRole("button", { name: "Guardar histórico" }).click();
    await page.getByText("Detalle incompleto", { exact: false }).waitFor();
    await page.getByText(/Registro histórico\/manual/).waitFor();
    await page.getByText("Ver respuestas", { exact: true }).click();
    await page.getByText(/4 · Bien/).waitFor();
    assert.equal(configGets, configGetsBeforeHistorical, "historical access uses the detail version and does not request protected configuration");
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Page errors", errors);
    console.error((await page.locator("body").innerText()).slice(0, 4500));
    throw error;
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true });
  }
});
