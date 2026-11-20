import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { PREPARATION_ITEMS } from "@shared/servicePreparation";

test("paid handoff renders truthful payment, dual readiness, completion and reciprocal service navigation", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "paid-handoff-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get(["/admin/dashboard/quotes/:quoteId", "/admin/dashboard/services/:serviceId", "/admin/dashboard/services"], async (req, res) => {
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  let status = "suppressed", retries = 0;
  let serviceStage = "confirmed", completion: any = null, denyFinish = true, preparation: any;
  const resetPreparation = () => {
    preparation = { version: 0, ready: false, nextResponsibleTeam: "operations",
      teams: Object.fromEntries(["operations", "cx"].map(team => [team, {
        items: {}, blockers: PREPARATION_ITEMS[team as "operations" | "cx"].map(i => `preparation:${i}`), approval: null, valid: false,
      }])) };
  };
  resetPreparation();
  const transitions: string[] = [];
  const quote = { id: "handoff-quote", quoteNumber: "HANDOFF-FIXTURE", commercialStage: "confirmed",
    workflowStatus: "closed_won", workflowMode: "dispatch", contactName: "Customer fixture",
    fromAddress: "Origin", toAddress: "Destination", userId: "client-fixture", offers: [], isPartial: false };
  await context.route("**/*", async route => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic-session" } });
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/admin/services/numbering-compatibility")
      return route.fulfill({ json: { total: 2, numbered: 1, historical_unnumbered: 1, installed: true, sequence_installed: true, automaticHistoricalAssignment: false } });
    if (p === "/api/admin/dispatch/quotes/handoff-quote/detail")
      return route.fulfill({ json: { quote, assignments: [] } });
    if (p === "/api/admin/dispatch/fleet") return route.fulfill({ json: [] });
    if (p === "/api/admin/services") return route.fulfill({ json: { services: [
      { id: "paid-service", serviceNumber: "USG-000042", quoteId: quote.id, quoteNumber: quote.quoteNumber, stage: "service_performed", customerName: "Accepted customer", snapshot: {} },
      { id: "historical-service", serviceNumber: null, quoteId: "old-quote", quoteNumber: "OLD-QUOTE-42", stage: "closed", snapshot: {} },
    ] } });
    if (p === "/api/admin/services/paid-service/partner-workspace")
      return route.fulfill({ status: 404, json: { message: "No assigned Mover for this synthetic service" } });
    if (p.startsWith("/api/admin/services/paid-service/commands/")) {
      const body = route.request().postDataJSON();
      body.command = p.split("/").at(-1);
      assert.equal(body.expectedVersion, preparation.version);
      if (body.command === "perform" && denyFinish) {
        denyFinish = false;
        return route.fulfill({ status: 403, json: { message: "Synthetic completion permission denied" } });
      }
      const team = body.command.endsWith("_cx") ? "cx" : "operations";
      if (body.command.startsWith("edit_")) {
        Object.assign(preparation.teams[team].items, body.items);
        preparation.teams[team].blockers = PREPARATION_ITEMS[team].filter(k => !preparation.teams[team].items[k]).map(k => `preparation:${k}`);
      } else if (body.command.startsWith("approve_")) {
        assert.equal(preparation.teams[team].blockers.length, 0);
        preparation.teams[team].valid = true;
        preparation.teams[team].approval = { actorId: "admin-fixture", at: "2026-10-25T12:00:00Z", evidenceReference: body.evidenceReference };
        preparation.ready = preparation.teams.operations.valid && preparation.teams.cx.valid;
        if (preparation.ready) serviceStage = "ready_for_service";
      } else if (body.command === "depart") {
        assert.equal(preparation.ready, true, "both explicit approvals are required");
        serviceStage = "en_route";
      } else if (body.command === "start") serviceStage = "in_progress";
      else if (body.command === "perform") {
        assert.equal(body.evidenceReference, "synthetic-signed-performance");
        quote.commercialStage = "completed"; quote.workflowStatus = "completed";
        completion = { actorId: "admin-fixture", completedAt: "2026-10-25T12:00:00Z",
          evidenceReference: body.evidenceReference, serviceId: "paid-service",
          outstandingItems: body.outstandingItems, incidents: body.incidents };
        serviceStage = "service_performed";
      }
      preparation.version++;
      transitions.push(body.command);
      return route.fulfill({ json: { serviceId: "paid-service", stage: serviceStage, version: preparation.version } });
    }
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "admin-fixture", fullName: "Staff fixture", email: "admin@example.test",
      roles: [{ role: "super_admin" }], platformRoles: ["super_admin"], activePlatformRole: "super_admin", effectivePermissions: ["*"] } } });
    if (p.endsWith("/communication/retry")) { retries++; status = "provider_accepted"; return route.fulfill({ json: { status } }); }
    if (p.endsWith("/paid-handoff")) return route.fulfill({ json: {
      service: { id: "paid-service", serviceNumber: "USG-000042", stage: "scheduled", assignmentId: null },
      confirmation: { id: "confirmation-fixture", status, providerId: null, safeError: null, createdAt: "2026-01-01",
        reservation: { status: "pending_operations", issues: ["missing_assignment"] },
        currentReservation: { status: "pending_operations", issues: ["missing_assignment"] },
        payload: { offerRevisionId: "agreed-offer", offerVersion: 3, amount: "10000.00", currency: "MXN",
          serviceStart: "2026-12-01T15:00:00Z", timezone: "America/Mexico_City" } },
      receipts: [{ id: "receipt", amount: "10000.00", currency: "MXN", status: "verified", reference: "bank-fixture" }],
    } });
    if (p === "/api/admin/services/paid-service") return route.fulfill({ json: {
      completion, preparation, physicalCompletion: completion,
      service: { id: "paid-service", serviceNumber: "USG-000042", quoteId: quote.id, stage: serviceStage, snapshot: {
        contact: { name: "Handoff customer", email: "customer@example.test" },
        storage: { storageSizeLabel: "12 m²", storageBranchName: "Agreed branch" },
        attachments: [{ id: "file", fileName: "access-evidence.pdf", mimeType: "application/pdf", fileSize: 100 }],
        commercialTerms: { offerRevisionId: "agreed-offer", offerVersion: 3, amount: "10000.00", currency: "MXN",
          snapshot: { quote: { contactName: "Agreed customer" }, inventory: [{ itemName: "Frozen cabinet", quantity: 2 }],
            details: { originAccess: "Floor 3", destinationAccess: "Lift", agreedHours: "09:00", specialRequirements: "Crane" },
            agreedServiceStart: "2026-12-01T15:00:00Z", serviceTimezone: "America/Mexico_City" } } } },
      quote, collection: { status: "verified" }, checklist: [], timeline: [], resources: [], assignment: null,
    } });
    if (p === "/api/admin/services") return route.fulfill({ json: { services: [{ id: "paid-service" }] } });
    if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: quote.commercialStage, completion, safeguards: { fullyPaid: true }, transitions: [], audit: [] } });
    if (p.endsWith("/finance")) return route.fulfill({ json: { offer: null, receipts: [], followups: [], exceptions: [],
      received: "10000.00", verified: "10000.00", balance: "0.00", canOperate: false, canVerify: false, additionalCharges: { charges: [], receipts: [], events: [] } } });
    if (p.endsWith("/review-workspace")) return route.fulfill({ json: { editable: false } });
    if (p.endsWith("/addon-catalog")) return route.fulfill({ json: { addOns: [] } });
    if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [] } });
    if (p.endsWith("/branches")) return route.fulfill({ json: { branches: [] } });
    if (p.endsWith("/eligible-owners")) return route.fulfill({ json: { teamMembers: [] } });
    return route.fulfill({ json: [] });
  });
  const page = await context.newPage();
  const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
  const base = `http://127.0.0.1:${address.port}`;
  try {
    for (const lang of ["en", "es"]) {
      quote.commercialStage = "confirmed"; quote.workflowStatus = "closed_won"; serviceStage = "confirmed"; completion = null; denyFinish = true;
      resetPreparation();
      await page.setViewportSize({ width: lang === "en" ? 1440 : 390, height: 900 });
      status = "suppressed";
      await page.goto(`${base}/admin/dashboard/quotes/handoff-quote?lang=${lang}`);
      const summary = page.getByTestId("paid-handoff-summary");
      await summary.getByText("bank-fixture", { exact: false }).waitFor();
      await summary.getByText("missing_assignment", { exact: true }).first().waitFor();
      const retryLabel = lang === "es" ? "Reintentar comunicación" : "Retry communication";
      assert.equal(await summary.getByRole("button", { name: retryLabel, exact: true }).count(), 0);
      for (const next of ["review", "failed"]) {
        status = next; await page.reload();
        await summary.getByText(next, { exact: true }).waitFor();
        assert.equal(await summary.getByRole("button", { name: retryLabel, exact: true }).count(), next === "failed" ? 1 : 0);
      }
      await summary.getByRole("button", { name: retryLabel, exact: true }).click();
      await summary.getByText("provider accepted", { exact: true }).waitFor();
      await summary.getByRole("button", { name: new RegExp(lang === "es" ? "Abrir servicio operativo" : "Open operational service") }).click();
      await page.waitForURL("**/admin/dashboard/services/paid-service?workspace=admin-operations");
      await page.getByRole("heading", { name: /USG-000042/ }).waitFor();
      await page.getByRole("tab", { name: lang === "es" ? "Todos los detalles" : "All details", exact: true }).click();
      await page.getByText("Frozen cabinet", { exact: false }).waitFor();
      assert.equal(await page.getByRole("link", { name: "access-evidence.pdf", exact: false }).getAttribute("href"),
        "/api/admin/quotes/handoff-quote/attachments/file/content");
      const spanish = lang === "es";
      await page.getByRole("tab", { name: spanish ? "Espacio de etapa" : "Stage workspace", exact: true }).click();
      for (const team of ["operations", "cx"] as const) {
        const section = page.getByTestId(`preparation-${team}`);
        for (const item of PREPARATION_ITEMS[team]) {
          const input = section.getByLabel(`${item} evidence`, { exact: true });
          await input.fill(`synthetic:${item}`);
          const revision = preparation.version + 1;
          await input.locator("xpath=ancestor::fieldset").getByRole("button").click();
          await page.locator(`[data-testid="service-preparation"][data-revision="${revision}"]`).waitFor();
        }
        await page.getByLabel("approval execution reference").fill("synthetic-explicit-approval");
        await section.getByRole("button", { name: spanish ? /Aprobar preparación/ : /Approve .* preparation/ }).click();
        await section.getByText(spanish ? "Aprobación vigente" : "Current approval", { exact: true }).waitFor();
      }
      for (const name of spanish ? ["Registrar salida real", "Registrar inicio real"] : ["Record actual departure", "Record actual start"]) {
        const revision = preparation.version + 1;
        await page.getByLabel("approval execution reference").fill(`synthetic:${name}`);
        await page.getByRole("button", { name, exact: true }).click();
        await page.locator(`[data-testid="service-preparation"][data-revision="${revision}"]`).waitFor();
      }
      const finish = page.getByRole("button", { name: spanish ? "Registrar servicio realizado" : "Record physical completion", exact: true });
      await page.getByLabel("approval execution reference").fill("synthetic-signed-performance");
      await finish.click();
      await page.getByText("Synthetic completion permission denied", { exact: true }).waitFor();
      await finish.click();
      await page.getByRole("heading", { name: spanish ? "Cerrada — servicio realizado" : "Closed — service completed", exact: true }).waitFor();
      await page.getByText("synthetic-signed-performance", { exact: true }).first().waitFor();
      assert.equal(await finish.count(), 0);
      await page.getByRole("button", { name: lang === "es" ? "Ver cotización" : "View quote", exact: true }).click();
      await page.waitForURL("**/admin/dashboard/quotes/handoff-quote?workspace=admin-operations");
      await page.getByText(spanish ? "Cerrada – Realizada" : "Closed – Performed", { exact: true }).first().waitFor();
    }
    await page.goto(`${base}/admin/dashboard/services?lang=es&workspace=admin-customer-care`);
    await page.getByText("USG-000042", { exact: true }).waitFor();
    await page.getByText("Histórico · sin número de servicio", { exact: true }).waitFor();
    const search = page.getByPlaceholder(/Buscar/);
    await search.fill("USG-000042");
    assert.equal(await page.locator("tbody tr").count(), 1);
    const originLink = page.getByRole("link", { name: /HANDOFF-FIXTURE/ });
    assert.equal(await originLink.getAttribute("href"), "/admin/dashboard/quotes/handoff-quote?workspace=admin-customer-care");
    await search.fill("OLD-QUOTE-42");
    assert.equal(await page.locator("tbody tr").count(), 1);
    await page.getByText("Histórico · sin número de servicio", { exact: true }).waitFor();
    assert.equal(transitions.filter(s => s === "perform").length, 2);
    assert.equal(retries, 2); assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Page errors", errors); console.error((await page.locator("body").innerText()).slice(0, 3500)); throw error;
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true });
  }
});
