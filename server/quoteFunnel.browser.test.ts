import { selectPlatformOption, capturePlatformOptions } from "./testSupport/platformSelect";
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { aggregateQuoteFunnel, type FunnelInput } from "./services/quoteFunnel";

test("real funnel panel shows percent units, filters, every stage detail, refunds, errors, bilingual mobile layout", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "funnel-browser-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({ cacheDir: path.join(directory, "vite"),
    optimizeDeps: { entries: [path.resolve("server/testSupport/quoteFunnelBrowser.tsx")] },
    server: { middlewareMode: true, hmr: false }, appType: "custom" });
  app.get("/__quote-funnel", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteFunnelBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const data: FunnelInput = { quotes: ["submitted_new", "under_review", "sent", "confirmed", "completed", "cancelled", "lost"].map(stage => ({
     id: stage, quoteNumber: `FIXTURE-${stage}`, commercialStage: stage, createdAt: new Date(), createdByAdminId: "creator", followUpOwnerId: "assignee", utmSource: "google",
     commercialConfirmedAt: stage === "completed" ? new Date("2026-10-01") : null,
     ownerAtConfirmationId: stage === "completed" ? "creator" : null,
  })), audits: [], offers: [], states: [], decisions: [], receipts: [], windows: [], cancellations: [], refunds: [], services: [], collections: [],
    users: [{ id: "creator", fullName: "Original creator" }, { id: "assignee", fullName: "Current assignee" }], activities: [] };
  data.services.push({ id: "performed-service", quoteId: "completed", stage: "finished",
    finishedAt: new Date("2026-10-02"), completedAt: new Date("2026-10-02") });
  data.completions = [{ quoteId: "completed", serviceId: "performed-service", actorId: "operator",
    completedAt: new Date("2026-10-02"), evidenceReference: "synthetic-performance" }];
  const report = aggregateQuoteFunnel(data);
  report.stages.find(s => s.stage === "confirmed")!.conversion = 25;
  report.revenue = [{ currency: "MXN", offered: "10000.00", collected: "10000.00", refunded: "2000.00", netRetained: "8000.00", refundPending: "7700.00" }];
  report.opportunities.find(o => o.id === "sent")!.deadlineState = "expiring_24h";
  const errors: string[] = [], requests: URL[] = [];
  let deny = false;
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/api/**", async route => {
    assert.equal(route.request().method(), "GET", "Read-only report never performs writes");
    requests.push(new URL(route.request().url()));
    await route.fulfill({ status: deny ? 403 : 200, json: deny ? { message: "Forbidden" } : report });
  });
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    for (const lang of ["en", "es"]) {
      await page.goto(`${base}/__quote-funnel?lang=${lang}`);
      await page.getByText("25.0%", { exact: true }).waitFor();
      assert.equal(await page.getByText("2500.0%", { exact: true }).count(), 0);
      for (const stage of ["submitted_new", "under_review", "sent", "confirmed", "completed", "cancelled", "lost"])
        await page.getByText(`FIXTURE-${stage}`, { exact: true }).waitFor();
      assert.equal(await page.locator('tbody a[href^="/admin/dashboard/quotes/"]').count(), 7);
      await capturePlatformOptions(page.getByRole("combobox", { name: lang === "es" ? "Atribución del empleado" : "Employee attribution", exact: true }), `analytics-${lang}`);
      await Promise.all([page.waitForRequest(r => r.url().includes("attribution=send")),
        selectPlatformOption(page.getByRole("combobox", { name: lang === "es" ? "Atribución del empleado" : "Employee attribution", exact: true }), "send")]);
      await selectPlatformOption(page.getByRole("combobox", { name: lang === "es" ? "Responsable" : "Owner", exact: true }), "creator");
      await selectPlatformOption(page.getByRole("combobox", { name: lang === "es" ? "Origen del lead" : "Lead source", exact: true }), "google");
      await page.locator('input[type="date"]').nth(0).fill("2026-10-01");
      await Promise.all([page.waitForResponse(r => r.url().includes("to=2026-10-15")),
        page.locator('input[type="date"]').nth(1).fill("2026-10-15")]);
      const latest = requests.at(-1)!;
      assert.equal(latest.searchParams.get("owner"), "creator");
      assert.equal(latest.searchParams.get("source"), "google");
      assert.equal(latest.searchParams.get("attribution"), "send");
      await page.getByText(lang === "en" ? "Method and data notes" : "Método y notas de datos", { exact: true }).click();
      await page.getByText(/Submission-date cohort/).waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await mkdir("generated-artifacts", { recursive: true });
      await page.screenshot({ path: `generated-artifacts/quote-funnel-${lang}.jpg`, fullPage: true });
    }
    deny = true;
    await page.reload();
    await page.getByRole("button", { name: "Reintentar informe" }).waitFor();
    deny = false;
    await page.getByRole("button", { name: "Reintentar informe" }).click();
    await page.getByText("25.0%", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Funnel browser errors:", errors);
    console.error("Funnel rendered body:", await page.locator("body").innerText());
    throw error;
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
