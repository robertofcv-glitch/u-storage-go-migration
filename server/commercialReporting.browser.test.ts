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
import { quoteReportingSummary } from "@shared/commercialReporting";

test("real overview and analytics show commercial outcomes, administrative disclosure, draft exclusion and errors bilingually", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "commercial-reporting-"));
  const app = express(), server = createServer(app);
  const entry = path.resolve("server/testSupport/commercialReportingBrowser.tsx");
  const shell = path.resolve("server/testSupport/commercialReportingShell.tsx");
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } }, optimizeDeps: { entries: [entry] },
    resolve: { alias: { "@/components/layout/DashboardLayout": shell, "@/lib/adminSidebar": shell,
      "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${entry}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(30000);
  const at = new Date().toISOString();
  const quotes: any[] = [
    { id: "admin-booked", commercialStage: "under_review", commercialState: "under_review",
      finalReview: { administrativeOutcome: { kind: "advanced_with_warnings", target: "confirmed", actorId: "staff", recordedAt: at } } },
    { id: "performed", commercialStage: "completed", commercialState: "completed", commercialConfirmedAt: at },
    { id: "lost", commercialStage: "lost", commercialState: "lost" },
    { id: "cancelled", commercialStage: "cancelled", commercialState: "cancelled" },
    { id: "pending-send", commercialStage: "sent", commercialState: "sent", finalReview: { manualSendConfirmationRequired: true } },
    { id: "booked", commercialStage: "confirmed", commercialState: "confirmed", commercialConfirmedAt: at },
    { id: "admin-sent", commercialStage: "under_review", commercialState: "under_review",
      finalReview: { administrativeProgression: { kind: "advanced_without_sending" } } },
    { id: "draft", commercialStage: "draft", commercialState: "draft", isPartial: true },
  ].map(q => ({ ...q, quoteNumber: `TEST-${q.id}`, createdAt: at, fromAddress: "Synthetic pickup", toAddress: "Synthetic destination" }));
  const input: FunnelInput = { quotes, audits: [], offers: [], states: [], decisions: [], receipts: [], windows: [],
    cancellations: [], refunds: [], services: [{ id: "s", quoteId: "performed", stage: "service_performed", finishedAt: at, completedAt: at }],
    collections: [], users: [], activities: [], completions: [{ quoteId: "performed", serviceId: "s", actorId: "staff",
      evidenceReference: "fixture-only", completedAt: at }],
    financeEvents: ["performed", "booked"].map(quoteId => ({ quoteId, type: "payment.confirmed", reason: "full_verified_payment", createdAt: at })) };
  const report = aggregateQuoteFunnel(input);
  const summary = quoteReportingSummary(report);
  let fail = false;
  const errors: string[] = [], methods: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/api/**", async route => {
    methods.push(route.request().method());
    const p = new URL(route.request().url()).pathname;
    if (fail && ["/api/admin/quotes", "/api/admin/analytics"].includes(p))
      return route.fulfill({ status: 403, json: { message: "Forbidden" } });
    if (p === "/api/admin/quotes") return route.fulfill({ json: { quotes } });
    if (p === "/api/admin/analytics/quote-funnel") return route.fulfill({ json: report });
    if (p === "/api/admin/analytics") return route.fulfill({ json: { ...summary,
      quotesOverTime: [], usersOverTime: [], partnerLeads: [], utmSources: [], utmCampaigns: [], landingPages: [],
      totalUsers: 0, totalPartners: 0, ratingsOverTime: [], ratingDistribution: [], topRatedPartners: [],
      sentimentBreakdown: [], totalRatings: 0, averagePlatformRating: 0 } });
    return route.fulfill({ json: { logs: [], users: [] } });
  });
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    for (const lang of ["es", "en"]) {
      await page.goto(`${base}/?lang=${lang}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.getByTestId("quote-row-admin-booked").waitFor();
      assert.equal(await page.getByTestId("text-quote-count").innerText(), "7");
      const expected = lang === "es" ? ["Cerrada – Programada", "Cerrada – Realizada", "Cerrada – Perdida", "Cerrada – Cancelada", "En revisión"]
        : ["Closed – Booked", "Closed – Performed", "Closed – Lost", "Closed – Cancelled", "In review"];
      for (const [index, id] of ["admin-booked", "performed", "lost", "cancelled", "pending-send"].entries())
        assert.ok((await page.getByTestId(`quote-row-${id}`).innerText()).includes(expected[index]));
      assert.equal(await page.getByTestId("quote-row-draft").count(), 0);
      assert.match(await page.getByTestId("quote-row-admin-booked").innerText(), /[Aa]dministrativ/);
      await page.goto(`${base}/?view=analytics&lang=${lang}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.getByTestId("analytics-submitted").waitFor();
      await page.getByTestId("report-administrative-count").waitFor();
      assert.equal(await page.getByTestId("analytics-submitted").innerText(), "7");
      assert.equal(await page.getByTestId("analytics-performed").innerText(), "1");
      assert.match(await page.getByTestId("report-commercial-conversion").innerText(), /42\.9%/);
      assert.match(await page.getByTestId("report-administrative-count").innerText(), /3.*TEST-admin-booked/);
      await page.getByText(lang === "es" ? "Hitos acreditados" : "Verified milestones", { exact: true }).waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "report fits phone width");
      await mkdir("generated-artifacts", { recursive: true });
      await page.screenshot({ path: `generated-artifacts/commercial-reporting-${lang}.jpg` });
      await page.setViewportSize({ width: 1280, height: 900 });
    }
    fail = true;
    await page.goto(`${base}/?view=analytics&lang=es`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("alert").waitFor();
    fail = false;
    await page.getByRole("button", { name: "Reintentar", exact: true }).click();
    await page.getByTestId("analytics-submitted").waitFor();
    fail = true;
    await page.goto(`${base}/?lang=es`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByRole("alert").waitFor();
    assert.equal(await page.getByTestId("text-quote-count").innerText(), "—");
    assert.deepEqual([...new Set(methods)], ["GET"]);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Reporting browser errors:", errors);
    console.error("Reporting rendered body:", await page.locator("body").innerText());
    throw error;
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
