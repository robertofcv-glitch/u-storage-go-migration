import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

test("restricted Sales opens direct details without management helpers, with distinct denied/unavailable states", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "quote-viewing-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get(["/admin/dashboard/quotes", "/admin/dashboard/quotes/:quoteId"], async (req, res) =>
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteWorkspaceBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"], headless: true });
  const context = await browser.newContext();
  let role = "operaciones_custom", permission = ["module:quotes"], status = 200, documentFailure = false;
  let summaryFailure = false, summaryDelay = 0, summaryRequests = 0;
  const reads: string[] = [], mutations: string[] = [], errors: string[] = [];
  const quote = { id: "view-fixture", quoteNumber: "VIEW-001", commercialState: "submitted_new", isPartial: false,
    contactName: "Synthetic viewing customer", fromAddress: "Synthetic pickup", toAddress: "Synthetic delivery",
    inventoryItems: [{ id: "chair", itemName: "Synthetic chair", quantity: 2 }], services: [], addOns: [],
    createdAt: "2026-10-01T12:00:00Z", utmCampaign: "Distinct saved campaign" };
  await context.route("**/*", async route => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "fixture-session" } });
    if (!p.startsWith("/api/")) return new URL(route.request().url()).origin === base ? route.continue() : route.abort();
    if (route.request().method() !== "GET") {
      mutations.push(`${route.request().method()} ${p}`);
      return route.fulfill({ status: 403, json: {} });
    }
    reads.push(p);
    if (p.endsWith("/summary.pdf")) {
      summaryRequests++;
      if (summaryDelay) await new Promise(resolve => setTimeout(resolve, summaryDelay));
      return route.fulfill(summaryFailure ? { status: 503, json: { message: "Unavailable" } } : {
        contentType: "application/pdf", headers: { "Content-Disposition": 'attachment; filename="Summary_VIEW-001.pdf"', "Cache-Control": "no-store" },
        body: "%PDF-1.4 synthetic download fixture",
      });
    }
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: {
      id: "view-staff", email: "synthetic@example.test", roles: [{ role: "admin" }], platformRoles: [role],
      activePlatformRole: role, effectivePermissions: permission,
    } } });
    if (p === "/api/admin/quotes/viewing-access") return route.fulfill({ status, json: status === 200 ? { canManage: false } : { message: "Synthetic access result" } });
    if (p === "/api/admin/quotes") return route.fulfill({ status, json: status === 200 ? { quotes: [quote] } : {} });
    if (p === "/api/admin/quotes/sales-attribution") return route.fulfill({ json: { mine: [], unknown: [], scope: "all_available_history" } });
    if (p.endsWith("/my-sales-results")) return route.fulfill({ json: {} });
    if (p.endsWith("/drafts")) return route.fulfill({ json: { drafts: [] } });
    if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: "submitted_new" } });
     if (p.endsWith("/record-evidence")) return route.fulfill({ json: {
       review: { state: "available", data: {} }, documents: { state: "available", data: [] },
       outcomes: { state: "available", data: { services: [], cancellations: [], refunds: [], completions: [] } },
     } });
    if (p.endsWith("/documents")) return route.fulfill({ status: documentFailure ? 503 : 200, json: { documents: [{ id: "doc", fileName: "Synthetic document.pdf" }] } });
    if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [{ id: "file", fileName: "Synthetic intake.txt" }] } });
    if (p.endsWith("/timeline")) return route.fulfill({ json: { events: [], sources: { activity: "ok", history: "ok", audit: "ok", platform: "ok", actors: "ok" } } });
    if (p.endsWith("/view-fixture")) return route.fulfill({ status, json: status === 200 ? { quote } : {} });
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage(); page.setDefaultTimeout(15_000);
  page.on("pageerror", error => errors.push(error.message));
  const forbiddenHelpers = ["/api/admin/users", "/api/admin/quotes/eligible-owners", "/api/admin/assisted-quotes/team-members",
    "/final-review", "/finance", "/crm-outbox", "/review-workspace", "/paid-handoff", "/intake-availability"];
  try {
    for (const lang of ["es", "en"]) {
      await page.goto(`${base}/admin/dashboard/quotes?lang=${lang}`);
      await page.getByTestId("quote-row-view-fixture").waitFor();
      await page.getByTestId("quote-row-view-fixture").getByRole("button", { name: lang === "es" ? "Abrir" : "Open", exact: true }).click();
      // The synthetic entry chooses its page on document load, as the other
      // workspace browser harnesses do. Reload opens the resulting direct URL.
      await page.reload();
      await page.getByTestId("quote-read-only").waitFor();
      await page.getByRole("heading", { name: "VIEW-001" }).waitFor();
       await page.locator('[data-record-section="inventory"] > summary').click();
      await page.getByText("Synthetic chair · 2", { exact: true }).waitFor();
       await page.locator('[data-record-section="attribution"] > summary').click();
       await page.getByText("Distinct saved campaign", { exact: true }).waitFor();
      await page.getByRole("link", { name: "Synthetic document.pdf" }).waitFor();
      await page.getByRole("link", { name: "Synthetic intake.txt" }).waitFor();
      await page.setViewportSize({ width: 375, height: 812 });
      const button = page.getByTestId("button-download-summary");
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox(); assert.ok(box && box.x >= 0 && box.x + box.width <= 375);
      summaryFailure = true; await button.click();
      await page.getByRole("alert").filter({ hasText: lang === "es" ? "Vuelve a pulsar" : "Click again" }).waitFor();
      summaryFailure = false; summaryDelay = 250;
      const count = summaryRequests;
      const downloaded = page.waitForEvent("download");
      await button.click();
      assert.equal(await button.isDisabled(), true);
      const download = await downloaded;
      assert.equal(download.suggestedFilename(), "Summary_VIEW-001.pdf");
      assert.equal(summaryRequests, count + 1);
      summaryDelay = 0; await page.setViewportSize({ width: 1280, height: 900 });
      assert.equal(await page.getByTestId("button-record-follow-up").count(), 0);
      assert.equal(await page.getByTestId("commercial-guard-controls").count(), 0);
      assert.ok(!(await page.locator("body").innerText()).includes("No generated documents."));
      assert.ok(!reads.some(p => forbiddenHelpers.some(helper => p === helper || p.endsWith(helper))), JSON.stringify(reads));
      if (lang === "es") {
        await mkdir("generated-artifacts", { recursive: true });
        await page.screenshot({ path: "generated-artifacts/quote-read-only.png", fullPage: true });
      }
    }
    documentFailure = true; await page.reload();
    await page.getByRole("alert").getByText(/Information unavailable/).waitFor();
    assert.equal(await page.getByText("No generated documents.", { exact: true }).count(), 0);
    documentFailure = false;
    for (const deniedRole of ["excluded", "stale-selected-role"]) {
      role = deniedRole; permission = []; status = 403; await page.reload();
      // The outer AdminRoute can reject the module before the quote boundary mounts.
      await page.getByRole("alert").filter({ hasText: /Your active role cannot view this quote|Access (?:denied|changed)|No sections available/ }).waitFor();
      assert.equal(await page.getByText("Synthetic viewing customer", { exact: true }).count(), 0);
    }
    role = "operaciones_custom"; permission = ["module:quotes"]; status = 503; await page.reload();
    await page.getByText(/Information unavailable. Verification failed/).waitFor();
    await page.goto(`${base}/admin/dashboard/quotes?lang=en`);
    await page.getByText("Could not load quotes.", { exact: true }).waitFor();
    role = "excluded"; permission = []; status = 403;
    await page.reload();
    await page.getByRole("alert").filter({ hasText: /Your active role cannot view quotes|Access (?:denied|changed)|No sections available/ }).waitFor();
    role = "operaciones_custom"; permission = ["module:quotes"]; status = 200;
    await page.goto(`${base}/admin/dashboard/quotes/view-fixture?lang=en`);
    await page.getByRole("heading", { name: "VIEW-001" }).waitFor();
    summaryDelay = 1000;
    let staleDownloads = 0;
    page.on("download", () => staleDownloads++);
    const pendingSummary = page.waitForRequest(request => request.url().includes("/summary.pdf"));
    await page.getByTestId("button-download-summary").click();
    await pendingSummary;
    // The identity hook polls the active server role. No reload or navigation
    // may be needed to retire the previous role's visible quote.
    role = "excluded"; permission = []; status = 403;
    await page.evaluate(() => (window as any).fixtureRefreshIdentity());
    await page.getByRole("alert").filter({ hasText: /Your active role cannot view this quote|Access (?:denied|changed)|No sections available/ }).waitFor({ timeout: 25_000 });
    await page.waitForTimeout(1100);
    assert.equal(staleDownloads, 0, "workspace change retires the in-flight download");
    assert.equal(await page.getByText("Synthetic viewing customer", { exact: true }).count(), 0);
    assert.deepEqual(mutations, []); assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Synthetic viewing screen at failure:", await page.locator("body").innerText());
    console.error("Synthetic browser errors:", errors);
    throw error;
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
