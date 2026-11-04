import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";

test("Nueva intake renders complete and missing records in both languages, with confirmed retry-safe claim", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "nueva-intake-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false,
    root: process.cwd(),
    cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } },
    appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/NuevaIntake.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "America/Mexico_City" });
  let commercialVersion = 7;
  let commercialOwnerId = "owner-current";
  let stage = "submitted_new";
  let failOnce = true;
  let conflictOnce = false;
  let missingMode = false;
  const claimBodies: Array<Record<string, unknown>> = [];
  const requestPaths: string[] = [];
  await context.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    requestPaths.push(url.pathname + url.search);
    if (url.pathname.endsWith("/commercial")) {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        claimBodies.push(body);
        if (failOnce) {
          failOnce = false;
          return route.fulfill({ status: 500, json: { code: "SERVICE_OPERATION_FAILED", message: "Internal database error must not be shown", supportReference: "support-test-421" } });
        }
        if (conflictOnce) {
          conflictOnce = false;
          commercialVersion = 8;
          stage = "under_review";
          return route.fulfill({ status: 409, json: { message: "Quote was claimed by another reviewer.", currentOwner: { id: "other", fullName: "Ana Reviewer", email: "ana@example.test" }, commercialVersion, commercialStage: stage } });
        }
        stage = "under_review";
        return route.fulfill({ json: { id: "nueva-fixture", commercialStage: stage, commercialVersion: 8, followUpOwnerId: "signed-in", owner: { id: "signed-in", fullName: "Signed-in reviewer", email: "reviewer@example.test" } } });
      }
       return route.fulfill({ json: { stage, version: commercialVersion, ownerId: commercialOwnerId,
         intakeBlockedReason: "Existing obligations retained", safeguards: { evidenceUnavailable: true } } });
    }
    if (url.pathname.endsWith("/final-review")) return route.fulfill({ json: missingMode ? { details: {}, contactOutcome: null } : { details: { originAccess: "Elevator at origin", destinationAccess: "Three flights of stairs", agreedHours: "Morning", specialRequirements: "Call on arrival" }, contactOutcome: "Not yet contacted" } });
    if (url.pathname.endsWith("/attachments")) return route.fulfill({ json: { attachments: [{ id: "attachment-1", fileName: "inventory.pdf", mimeType: "application/pdf", fileSize: 2048, createdAt: "2026-10-01T12:00:00Z" }] } });
    if (url.pathname.endsWith("/attachments/attachment-1/content")) return route.fulfill({ status: 200, contentType: "application/pdf", body: "%PDF fixture" });
    if (url.pathname.endsWith("/intake-availability")) return route.fulfill({ json: {
      checkedAt: "2026-10-01T12:00:00Z", timezone: "America/Mexico_City", status: "results", truncated: false,
      windows: [{ date: "2026-10-18", startsAt: "2026-10-18T14:00:00Z", endsAt: "2026-10-18T19:00:00Z", preferred: true, candidates: [{
        partnerName: "Mudanzas del Valle", vehicleName: "Camión 3.5 t", availability: "available", suitability: "suitable",
        capacityM3: 14, capacityKg: 1000, evidenceUpdatedAt: null,
      }] }],
    } });
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(30000);
  const runtimeErrors: string[] = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));
  const base = `http://127.0.0.1:${address.port}/`;
  try {
    await page.goto(`${base}?lang=en`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("nueva-intake").waitFor();
    await page.getByText("María Test").waitFor();
    await page.getByText("Frágiles; mantener arriba.").waitFor();
    await page.getByTestId("intake-inventory").getByText("16 records", { exact: false }).waitFor();
    await page.getByTestId("intake-inventory").getByText("35 counted units", { exact: false }).waitFor();
    await page.getByTestId("intake-inventory").getByText("Complete coverage", { exact: true }).first().waitFor();
    await page.getByText("Public quote", { exact: true }).waitFor();
    await page.getByText("Mudanzas del Valle").first().waitFor();
    await page.getByText("Lucía Captura").waitFor();
    await page.getByText("owner@example.test").waitFor();
    await page.getByTestId("intake-inventory").getByText("12.4 m³", { exact: false }).waitFor();
    await page.getByTestId("intake-inventory").getByText("Required crew: 3", { exact: false }).waitFor();
    await page.getByText("configured category averages", { exact: false }).first().waitFor();
    assert.equal(await page.getByText("Unit value:", { exact: false }).count(), 0,
      "inventory measurements are not item sale prices");
    await page.getByText("Saved cartons × 5", { exact: false }).waitFor();
    await page.getByTestId("intake-pricing").getByText("Preliminary pricing · reference").waitFor();
    await page.getByTestId("intake-unanswered").getByText("Confirm access details directly with the customer").waitFor();
    assert.equal(await page.getByTestId("intake-requested-date").textContent(), "Oct 18, 2026",
      "the API's midnight UTC calendar choice must not become October 17 in Mexico City");
    await page.getByTestId("intake-availability").getByText(/^Oct 18, 2026 ·/).waitFor();
    await page.getByText("Elevator at origin").waitFor();
    await page.getByText("Evidence freshness unknown").waitFor();
    assert.match(await page.getByText(/Availability candidates/).textContent() || "", /Availability candidates/);
    assert.equal(await page.getByRole("button", { name: "Move to review" }).count(), 1);
     assert.equal(await page.getByRole("button", { name: "Move to review" }).isEnabled(), true,
       "optional evidence and retained obligations cannot disable entry");
     assert.equal(await page.getByText(/Existing commitments, funds or services block/).count(), 0);

    const previewRequest = context.waitForEvent("request", request => request.url().includes("/attachments/attachment-1/content"));
    await page.getByRole("button", { name: "Preview" }).click();
    await previewRequest;
    const downloadRequest = context.waitForEvent("request", request => request.url().includes("/attachments/attachment-1/content?download=1"));
    await page.getByRole("button", { name: "Download" }).click();
    await downloadRequest;

    await page.getByRole("button", { name: "Move to review" }).click();
    const dialog = page.getByRole("dialog");
    const confirm = dialog.getByRole("button", { name: "Confirm change" });
    await dialog.waitFor();
    assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true, "opening the confirmation moves keyboard focus into the dialog");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    assert.equal(claimBodies.length, 0, "cancel closes without issuing a command");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("button", { name: "Move to review" }).evaluate(el => el === document.activeElement), true, "cancel restores focus to the action trigger");
    assert.equal(await page.getByRole("dialog").count(), 0);
    await page.getByRole("button", { name: "Move to review" }).click();
    await page.getByRole("dialog").waitFor();
    await page.getByLabel("Transition reason (required)").fill("Intake reviewed with the customer");
    commercialVersion = 8;
    commercialOwnerId = "owner-changed";
    await page.evaluate(() => (window as any).refreshNuevaCommercial());
    await page.getByText("The owner, version, or stage changed after this confirmation opened. Cancel and verify again.").waitFor();
    assert.equal(await page.getByRole("checkbox").count(), 0, "the confirmation button replaces the redundant acknowledgement checkbox");
    assert.equal(await page.getByRole("button", { name: "Confirm change" }).isDisabled(), true, "stale owner/version cannot be claimed");
    assert.equal(claimBodies.length, 0, "stale confirmation makes no command request");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("button", { name: "Move to review" }).evaluate(el => el === document.activeElement), true, "Escape restores focus to the action trigger");
    commercialVersion = 7;
    commercialOwnerId = "owner-current";
    await page.evaluate(() => (window as any).refreshNuevaCommercial());
    await page.getByRole("button", { name: "Move to review" }).click();
    assert.equal(await confirm.isDisabled(), true, "claim requires a reason in the confirmation");
    await dialog.getByLabel("Transition reason (required)").fill("Intake reviewed with the customer");
    assert.equal(await confirm.isDisabled(), false);
    await confirm.click();
    await dialog.getByText("The operation could not be completed. Retry; if it continues, share the support reference.").waitFor();
    await dialog.getByText("support-test-421").waitFor();
    assert.equal(await confirm.isDisabled(), false, "a transient failure can be retried while this version remains submitted");
    const firstKey = claimBodies[0].key;
    await confirm.click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.equal(claimBodies.length, 2);
    assert.equal(claimBodies[0].command, "claim_review");
    assert.equal(claimBodies[0].expectedVersion, 7);
    assert.equal(claimBodies[0].reason, "Intake reviewed with the customer");
    assert.ok(typeof firstKey === "string");
    assert.equal(claimBodies[1].expectedVersion, 7);
    assert.equal(claimBodies[1].key, firstKey, "same-version retries reuse the stable idempotency key");
    assert.equal(await page.getByRole("button", { name: "Move to review" }).count(), 0, "the claim action is retired once the stage changes");
    assert.equal(await page.getByTestId("commercial-stage-actions").evaluate(el => {
      const summary = document.querySelector('[data-testid="lifecycle-summary"]');
      const intake = document.querySelector('[data-testid="nueva-intake"]');
      return !!summary && !!intake && !!(summary.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
        && !!(el.compareDocumentPosition(intake) & Node.DOCUMENT_POSITION_FOLLOWING);
    }), true, "the action sits after the lifecycle summary and before intake");
    assert.deepEqual(runtimeErrors, []);

    stage = "submitted_new";
    commercialVersion = 9;
    commercialOwnerId = "owner-current";
    conflictOnce = true;
    missingMode = true;
    await page.goto(`${base}?lang=en&missing=1`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("nueva-intake").waitFor();
    await page.getByRole("button", { name: "Move to review" }).click();
    const conflictDialog = page.getByRole("dialog");
    const conflictConfirm = conflictDialog.getByRole("button", { name: "Confirm change" });
    await conflictDialog.getByLabel("Transition reason (required)").fill("Reassigning review after customer contact");
    await conflictConfirm.click();
    await page.getByText("Ana Reviewer", { exact: true }).waitFor();
    assert.equal(claimBodies.length, 3);
    assert.equal(claimBodies[2].expectedVersion, 9);
    assert.equal(await conflictConfirm.isDisabled(), true, "a refreshed non-submitted stage disables confirmation");
    assert.ok(await conflictDialog.getByText("Ana Reviewer").count() >= 1, "conflict shows the server-returned current owner");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "mobile layout has no horizontal overflow");
    await page.setViewportSize({ width: 320, height: 740 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "narrow mobile layout has no horizontal overflow");
    assert.deepEqual(runtimeErrors, []);

    await page.setViewportSize({ width: 1280, height: 900 });
    stage = "submitted_new";
    commercialVersion = 9;
    commercialOwnerId = "owner-current";
    await page.goto(`${base}?lang=es`, { waitUntil: "domcontentloaded" });
    const spanishRequested = page.getByTestId("intake-requested-date");
    await spanishRequested.waitFor();
    const spanishDay = (await spanishRequested.textContent())!;
    assert.match(spanishDay, /^18\b.*2026$/);
    const spanishWindow = page.getByTestId("intake-availability").getByText(new RegExp(`^${spanishDay} ·`));
    await spanishWindow.waitFor();
    await page.goto(`${base}?lang=es&missing=1`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("nueva-intake").waitFor();
    await page.getByText("Sin datos guardados").first().waitFor();
    await page.getByText("No hay artículos individuales registrados; esto no confirma que el inventario esté vacío.").waitFor();
    await page.getByRole("button", { name: "Pasar a Revisión" }).waitFor();
    await page.getByText("La adecuación solo compara capacidad estimada. No valida ruta, cuadrilla ni accesos.").waitFor();
    await page.getByTestId("intake-pricing").getByText("Precio no registrado").waitFor();
    await page.getByText("No proporcionado").first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "desktop layout has no horizontal overflow");
    assert.ok(requestPaths.some(p => p.endsWith("/intake-availability")));
    assert.deepEqual(runtimeErrors, []);

    await page.goto(`${base}?lang=en&load=partial`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("intake-inventory").getByText("Partial coverage / pending", { exact: true }).first().waitFor();
    await page.getByText("No configured category match").waitFor();
    assert.equal(await page.getByTestId("intake-inventory").getByText("—", { exact: true }).count(), 0,
      "pending estimate measurements are shown as pending rather than as zero or a dash");

    await page.goto(`${base}?lang=en&load=invalid`, { waitUntil: "domcontentloaded" });
    await page.getByText("1 invalid quantities").waitFor();
    await page.getByTestId("intake-inventory").getByText("Qty: Pending").waitFor();
    await page.getByTestId("intake-inventory").getByText("Partial coverage / pending", { exact: true }).first().waitFor();
    assert.deepEqual(runtimeErrors, []);
  } finally {
    await context.close();
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
