import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";

test("paid handoff renders truthful payment, assignment and communication with reciprocal service navigation", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "paid-handoff-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get(["/admin/dashboard/quotes/:quoteId", "/admin/dashboard/services/:serviceId"], async (req, res) => {
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  let status = "suppressed", retries = 0;
  const quote = { id: "handoff-quote", quoteNumber: "HANDOFF-FIXTURE", commercialStage: "confirmed",
    workflowStatus: "closed_won", workflowMode: "dispatch", contactName: "Customer fixture",
    fromAddress: "Origin", toAddress: "Destination", userId: "client-fixture", offers: [], isPartial: false };
  await context.route("**/*", async route => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic-session" } });
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "admin-fixture", fullName: "Staff fixture", email: "admin@example.test",
      roles: [{ role: "super_admin" }], platformRoles: ["super_admin"], activePlatformRole: "super_admin", effectivePermissions: ["*"] } } });
    if (p.endsWith("/communication/retry")) { retries++; status = "provider_accepted"; return route.fulfill({ json: { status } }); }
    if (p.endsWith("/paid-handoff")) return route.fulfill({ json: {
      service: { id: "paid-service", stage: "scheduled", assignmentId: null },
      confirmation: { id: "confirmation-fixture", status, providerId: null, safeError: null, createdAt: "2026-01-01",
        reservation: { status: "pending_operations", issues: ["missing_assignment"] },
        currentReservation: { status: "pending_operations", issues: ["missing_assignment"] },
        payload: { offerRevisionId: "agreed-offer", offerVersion: 3, amount: "10000.00", currency: "MXN",
          serviceStart: "2026-12-01T15:00:00Z", timezone: "America/Mexico_City" } },
      receipts: [{ id: "receipt", amount: "10000.00", currency: "MXN", status: "verified", reference: "bank-fixture" }],
    } });
    if (p === "/api/admin/services/paid-service") return route.fulfill({ json: {
      service: { id: "paid-service", quoteId: quote.id, stage: "scheduled", snapshot: {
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
    if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: "confirmed", safeguards: { fullyPaid: true }, transitions: [], audit: [] } });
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
      await summary.getByRole("button", { name: lang === "es" ? "Abrir servicio operativo" : "Open operational service", exact: true }).click();
      await page.waitForURL("**/admin/dashboard/services/paid-service");
      await page.getByText("Frozen cabinet", { exact: false }).waitFor();
      assert.equal(await page.getByRole("link", { name: "access-evidence.pdf", exact: false }).getAttribute("href"),
        "/api/admin/quotes/handoff-quote/attachments/file/content");
      await page.getByRole("button", { name: lang === "es" ? "Ver cotización" : "View quote", exact: true }).click();
      await page.waitForURL("**/admin/dashboard/quotes/handoff-quote");
    }
    assert.equal(retries, 2); assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Page errors", errors); console.error((await page.locator("body").innerText()).slice(0, 3500)); throw error;
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true });
  }
});
