import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

test("real admin quote page retries and shows saved quotes with truthful unavailable evidence", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "preview-quote-browser-"));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  const app = express();
  app.get(["/admin/dashboard/quotes", "/admin/dashboard/quotes/:id"], async (req, res) =>
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteWorkspaceBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"],
  });
  const context = await browser.newContext();
  let fail = true, assistedFail = false, requests = 0;
  const quote = {
    id: "synthetic-saved", quoteNumber: "SYN-SAVED", userId: "synthetic-customer",
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio",
    isPartial: false, commercialState: "needs_review", commercialEvidenceUnavailable: true,
    acquisitionAvailable: false, acquisition: null, utmSource: "legacy",
    biddingMetadataUnavailable: true,
    createdAt: "2026-01-01T12:00:00Z", inventoryItems: [{ id: "i", itemName: "Chair", quantity: 7 }],
    quoteServices: [], quoteAddOns: [],
    invitations: [{ id: "historical-invitation", status: "accepted", emailStatus: "sent",
      moverProfile: { id: "historical-mover", companyName: "Historical Mover" },
      roundId: null, deliveryEvidence: null,
      biddingMetadataAvailability: { roundId: false, deliveryEvidence: false } }],
    bids: [{ id: "historical-bid", amount: "1200.00", currency: "MXN", status: "submitted",
      notes: "Original bid", moverProfile: { id: "historical-mover", companyName: "Historical Mover" },
      roundId: null, bidTerms: null, biddingMetadataAvailability: { roundId: false, bidTerms: false } }],
    user: { id: "synthetic-customer", fullName: "Synthetic customer" },
  };
  await context.route("**/*", route => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "fixture-session" } });
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: {
      id: "admin-fixture", fullName: "Synthetic administrator", email: "admin@example.test",
      roles: [{ role: "super_admin" }], platformRoles: ["super_admin"], effectivePermissions: ["*"],
    } } });
    if (p === "/api/admin/quotes") {
      requests++;
       return route.fulfill(fail ? { status: 503, json: { code: "QUOTE_LIST_UNAVAILABLE" } } : { json: { quotes: [
         quote, { ...quote, id: "synthetic-sent", quoteNumber: "SYN-SENT", commercialState: "sent", commercialStage: "sent" },
       ] } });
    }
    if (p === "/api/admin/quotes/synthetic-saved") return route.fulfill({ json: { quote } });
    if (p === "/api/admin/quotes/viewing-access") return route.fulfill({ json: { canManage: true } });
    if (p === "/api/admin/quotes/synthetic-saved/commercial") return route.fulfill({ json: {
      stage: "submitted_new", version: 0, fallback: true, ambiguous: true,
      commercialEvidenceUnavailable: true, intakeBlockedReason: "Synthetic unavailable evidence",
      ownerId: null, creatorId: null, ownerAtSendId: null, ownerAtConfirmationId: null,
      safeguards: { currentSend: false, fullyPaid: null, hasFundsOrUncertainty: true },
      transitions: [], audit: [], completion: null,
    } });
    if (p === "/api/admin/assisted-quotes/drafts") return route.fulfill(assistedFail
      ? { status: 503, json: { code: "ASSISTED_DRAFTS_UNAVAILABLE" } }
      : { json: { drafts: [{ ...quote, id: "synthetic-draft", quoteNumber: "SYN-DRAFT",
        isPartial: true, quoteOrigin: "assisted", commercialState: "draft", commercialStage: "draft" }] } });
    if (p.endsWith("/eligible-owners")) return route.fulfill({ json: { teamMembers: [] } });
    if (["/api/inventory-categories", "/api/truck-types", "/api/quote-workflow-statuses", "/api/services"].includes(p) ||
      p.endsWith("/ratings")) return route.fulfill({ json: [] });
    if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [] } });
    if (p.endsWith("/documents")) return route.fulfill({ json: { documents: [] } });
    if (p.endsWith("/history")) return route.fulfill({ json: { history: [] } });
    if (p.endsWith("/crm-outbox")) return route.fulfill({ json: { entries: [] } });
    if (p.endsWith("/team-members")) return route.fulfill({ json: { teamMembers: [] } });
    if (p.endsWith("/timeline")) return route.fulfill({ json: { events: [], sources: {} } });
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    for (const lang of ["es", "en"]) {
      fail = true;
      const identityResponse = page.waitForResponse(response => new URL(response.url()).pathname === "/api/impersonate/current");
      await page.goto(`http://127.0.0.1:${address.port}/admin/dashboard/quotes?lang=${lang}`);
      await identityResponse;
      const retry = page.getByRole("button", { name: /^(Reintentar|Retry)$/ });
      await retry.waitFor();
      const before = requests;
      fail = false;
      await retry.click();
      await page.getByTestId("quote-row-synthetic-saved").waitFor();
      assert.equal(requests, before + 1);
      assert.equal(await retry.count(), 0);
      const notice = lang === "es" ? "Las invitaciones y propuestas históricas están disponibles." : "Historical invitations and bids are available.";
      await page.getByRole("status").filter({ hasText: notice }).waitFor();
      await page.getByTestId("quote-row-synthetic-sent").waitFor();
      await page.getByRole("button", { name: "Kanban", exact: true }).click();
      await page.getByRole("region", { name: lang === "es" ? "Tablero Kanban de solo lectura" : "Read-only quote board" }).waitFor();
      await page.getByTestId("quote-row-synthetic-saved").waitFor();
      await page.getByTestId("quote-row-synthetic-sent").waitFor();
      await page.getByTestId("quote-row-synthetic-saved").getByRole("button", { name: /^(Abrir|Open)$/ }).click();
      await page.waitForURL("**/admin/dashboard/quotes/synthetic-saved");
      await page.getByText("SYN-SAVED", { exact: false }).first().waitFor();
      await page.getByRole("status").filter({ hasText: notice }).waitFor();
      await page.getByRole("tab", { name: lang === "es" ? "Todos los detalles" : "All details", exact: true }).click();
      await page.getByText(lang === "es" ? /Historial detallado de llegadas no disponible/ : /Detailed arrival history is unavailable/).waitFor();
    }
    // Both collections, each partial failure, both views and real retry recovery.
    for (const lang of ["es", "en"]) {
      for (const state of ["both", "base", "assisted"] as const) {
        fail = state !== "assisted";
        assistedFail = state !== "base";
        await page.goto(`http://127.0.0.1:${address.port}/admin/dashboard/quotes?lang=${lang}`);
        const warning = state === "both"
          ? /No se pudieron cargar la lista base ni|Neither the base list nor/
          : state === "assisted"
            ? /La lista base sigue disponible|The base list is available/
            : /No se pudieron cargar las cotizaciones\.|Could not load quotes\./;
        await page.getByRole("alert").filter({ hasText: warning }).waitFor();
        if (state !== "assisted") assert.equal(await page.getByText(/La lista base sigue disponible|The base list is available/).count(), 0);
        assert.equal(await page.getByText(/Aún no hay solicitudes|No requests yet/).count(), 0);
        for (const view of ["list", "board"]) {
          if (view === "board") await page.getByRole("button", { name: "Kanban", exact: true }).click();
          const savedRows = page.getByTestId("quote-row-synthetic-saved");
          const draftRows = page.getByTestId("quote-row-synthetic-draft");
          if (state === "assisted") await savedRows.waitFor();
          else assert.equal(await savedRows.count(), 0);
          if (state === "base") await draftRows.waitFor();
          else assert.equal(await draftRows.count(), 0);
        }
        fail = false;
        assistedFail = false;
        if (state !== "assisted") await page.getByRole("button", { name: /^(Reintentar|Retry)$/ }).click();
        if (state !== "base") await page.getByRole("button", { name: /^(Reintentar iniciadas|Retry Started quotes)$/ }).click();
        await page.getByTestId("quote-row-synthetic-saved").waitFor();
        await page.getByTestId("quote-row-synthetic-draft").waitFor();
        assert.equal(await page.getByRole("alert").filter({ hasText: warning }).count(), 0);
      }
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error({ fixturePageErrors: errors, fixtureText: await page.locator("body").innerText() });
    throw error;
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
