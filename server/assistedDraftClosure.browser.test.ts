import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { navigateSalesSection } from "./testSupport/salesNavigation";

// The redundant discard panel was removed. Server-side closure/authority remains
// covered by assistedDraftClosure.integration and assistedDiscardScoped.integration.
test("creation-only assisted sales: independent reads, canonical continuation and safe origin-aware Back", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "assisted-navigation-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get(/^\/admin\/dashboard(?:\/.*)?$/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteWorkspaceBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ reducedMotion: "reduce" });
  let permissions = ["module:quotes"], failCollections = false;
  const requests: string[] = [];
  const saved = { id: "saved", quoteNumber: "SYN-SAVED", quoteOrigin: "assisted", isPartial: true,
    contactName: "Synthetic retained client", contactEmail: "retained@example.test", contactPhone: "5512345678",
    createdByAdminId: "original-creator", actingEmployeeId: "original-creator",
    fromAddress: "Retained origin", toAddress: "Retained destination" };
  const historical = structuredClone(saved);
  await context.route("**/*", async route => {
    const { pathname: p, origin } = new URL(route.request().url()), method = route.request().method();
    if (origin !== base) return route.abort();
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) return route.continue();
    requests.push(`${method} ${p}`);
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: {
      id: "admin-fixture", email: "sales@example.test", roles: [{ role: "admin" }],
      platformRoles: ["commercial"], effectivePermissions: permissions,
    } } });
    if (p.includes("discard-capability")) return route.fulfill({ status: 503, json: {} });
    if (p === "/api/admin/quotes" || (p === "/api/admin/assisted-quotes/drafts" && method === "GET"))
      return route.fulfill({ status: failCollections ? 503 : 200, json: p === "/api/admin/quotes"
        ? { quotes: [saved, { ...saved, id: "public", quoteOrigin: "public" }] } : { drafts: [saved] } });
    if (p.endsWith("/discarded/completion") || p.endsWith("/discarded/resume"))
      return route.fulfill({ status: 410, json: { code: "ASSISTED_DRAFT_DISCARDED" } });
    if (p.endsWith("/completion")) return route.fulfill({ json: { submitted: false } });
    if (p.endsWith("/resume")) return route.fulfill({ json: { quote: saved } });
    if (p === "/api/admin/deletion-capabilities") return route.fulfill({ json: { canDelete: false } });
    if (["/api/inventory-categories", "/api/truck-types", "/api/quote-workflow-statuses"].includes(p)) return route.fulfill({ json: [] });
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage(); page.setDefaultTimeout(12_000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const home = "/admin/dashboard/assisted-sales";
  const back = (es = false) => page.getByRole("button", { name: es ? "Volver" : "Back", exact: true });
  const pathAndQuery = () => new URL(page.url()).pathname + new URL(page.url()).search;
  const navigate = (url: string) => page.evaluate(url => (window as any).fixtureNavigate(url), url);
  try {
    for (const width of [1440, 390, 320]) for (const lang of ["es", "en"]) {
      const es = lang === "es";
      permissions = width === 320 ? ["*"] : ["module:quotes"];
      failCollections = true;
      await page.setViewportSize({ width, height: 900 });
      const before = requests.length;
      await page.goto(`${base}${home}?lang=${lang}`);
      const create = page.getByRole("button", { name: es ? "Nueva venta asistida" : "New assisted sale", exact: true });
      await create.waitFor();
      assert.equal(await page.locator("[data-testid^=assisted-draft-], [data-testid^=partial-draft-], [data-testid^=quote-row-], details").count(), 0);
      assert.equal(await page.getByRole("alert").count(), 0);
      assert.equal(await page.getByRole("button", { name: /descartar|discard|recheck|disponibilidad|retry|reintentar|eliminar|delete/i }).count(), 0);
      assert.deepEqual(requests.slice(before).filter(request => /\/api\/admin\/(?:quotes(?:$|\/)|assisted-quotes)/.test(request)), []);
      await create.focus(); await page.keyboard.press("Enter");
      await page.getByRole("heading", { name: es ? "Crear cotización asistida" : "Create assisted quote" }).waitFor();
      await page.reload(); await back(es).waitFor();
      await back(es).click();
      assert.equal(pathAndQuery(), `${home}?lang=${lang}`, "creation origin survives refresh with query state");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    permissions = ["module:quotes"]; failCollections = false;
    for (const view of ["list", "board"]) for (const id of ["saved", "public"]) {
      const origin = `/admin/dashboard/quotes?lang=en&stage=draft&view=${view}&search=retained&owner=all`;
      await page.goto(base + origin);
      const row = page.getByTestId(`quote-row-${id}`);
      await row.getByRole("button", { name: "Continue", exact: true }).click();
      await page.getByRole("heading", { name: saved.contactName, exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, `/admin/dashboard/quotes/assisted/${id}`);
      await page.reload(); await back().waitFor();
      await back().click();
      assert.equal(pathAndQuery(), origin, `${view}/${id}: filters survive resume and refresh`);
      await row.waitFor();
    }
    const otherOrigin = "/admin/dashboard/quote-stages?lang=en&source=review";
    await page.goto(base + otherOrigin);
    await page.getByRole("heading", { level: 1, name: "Quote stages", exact: true }).waitFor();
    await navigate("/admin/dashboard/quotes/assisted");
    await page.getByRole("heading", { name: "Create assisted quote" }).waitFor();
    // Simulate the same-session creation/recovery URL transition via the real router.
    await navigate("/admin/dashboard/quotes/assisted/saved");
    await page.getByRole("heading", { name: saved.contactName, exact: true }).waitFor();
    await page.reload(); await back().waitFor();
    await back().click(); assert.equal(pathAndQuery(), otherOrigin, "capture transitions never replace the real origin with another capture URL");

    const historyOrigin = `${home}?lang=en&source=history`;
    await page.goto(base + historyOrigin);
    await page.getByRole("button", { name: "New assisted sale", exact: true }).click();
    await page.getByRole("heading", { name: "Create assisted quote" }).waitFor();
    await navigate("/admin/dashboard/quote-stages");
    await page.getByRole("heading", { level: 1, name: "Quote stages", exact: true }).waitFor();
    await page.goBack();
    await page.getByRole("heading", { name: "Create assisted quote" }).waitFor();
    await page.goForward();
    await page.getByRole("heading", { level: 1, name: "Quote stages", exact: true }).waitFor();
    await page.goBack();
    await page.getByRole("heading", { name: "Create assisted quote" }).waitFor();
    await back().click();
    assert.equal(pathAndQuery(), historyOrigin, "browser history traversal cannot overwrite an existing capture entry's launch origin");

    // New document/direct entries must not inherit an unrelated tab's destination
    // or accept external, encoded, protocol-relative, API or capture-loop targets.
    for (const unsafe of [null, "https://outside.example/steal", "//outside.example", "/%2foutside.example",
      "/admin/dashboard/quotes/assisted/saved", "/api/admin/quotes", "/admin/dashboard\\evil"]) {
      const direct = await context.newPage();
      try {
        await direct.addInitScript(value => {
          window.history.replaceState({ assistedCaptureReturn: value }, "", window.location.href);
        }, unsafe);
        await direct.goto(`${base}/admin/dashboard/quotes/assisted/saved?returnTo=https://outside.example`);
        await direct.getByRole("button", { name: "Back", exact: true }).click();
        assert.equal(new URL(direct.url()).pathname, home, `safe direct-entry fallback for ${unsafe}`);
      } finally { await direct.close(); }
    }
    await page.goto(`${base}/admin/dashboard/quotes/assisted/discarded?lang=es`);
    await page.getByRole("alert").filter({ hasText: "fue descartada" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Empezar cotización" }).count(), 0);
    await back(true).click(); assert.equal(new URL(page.url()).pathname, home);
    assert.equal(requests.some(request => /\/discard$|^DELETE /.test(request)), false);
    assert.deepEqual(saved, historical, "opening and continuing do not rewrite identity, origin or creator evidence");

    permissions = ["module:payments"];
    const beforeDenied = requests.length;
    for (const route of [home, "/admin/dashboard/quotes/assisted", "/admin/dashboard/quotes/assisted/saved"]) {
      await page.goto(base + route);
      await page.getByRole("alert").filter({ hasText: /Access denied/ }).waitFor();
    }
    assert.deepEqual(requests.slice(beforeDenied).filter(request => request.includes("/assisted-quotes/")), []);
    assert.deepEqual(errors, []);
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
