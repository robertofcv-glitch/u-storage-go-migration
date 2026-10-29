import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { commercialOutcomeReport } from "@shared/commercialOutcome";
import { navigateSalesSection } from "./testSupport/salesNavigation";

test("actual Quotes cards: accessible bilingual discard, cancel, errors, replenishment and stale direct entry", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "assisted-discard-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get(["/admin/dashboard/assisted-sales", "/admin/dashboard/quotes", "/admin/dashboard/quotes/:quoteId", "/admin/dashboard/quotes/assisted/:draftId"], async (req, res) => {
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteWorkspaceBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  let removed = new Set<string>(), requests = 0, resumes = 0, fail = false, allowed = true, available = true;
  let reason: string | null = null, failureCode = "ASSISTED_DISCARD_FAILED";
  let actor: "root" | "sales" = "root";
  let release: (() => void) | undefined;
  const fixture = async (route: any) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "fixture-session" } });
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: {
      id: "admin-fixture", email: "admin@example.test",
      roles: [{ role: actor === "root" ? "super_admin" : "commercial" }],
      platformRoles: [actor === "root" ? "super_admin" : "commercial"],
      effectivePermissions: actor === "root" ? ["*"] : ["module:quotes"],
    } } });
    if (p.endsWith("/discard")) {
      requests++;
      assert.deepEqual(route.request().postDataJSON(), { confirm: true });
      await new Promise<void>(resolve => { release = resolve; });
      if (fail) return route.fulfill({ status: 503, json: { code: failureCode } });
      removed.add(p.split("/").at(-2)!);
      return route.fulfill({ json: { discarded: true } });
    }
    if (p.endsWith("/resume")) {
      resumes++;
      return route.fulfill({ status: 410, json: { code: "ASSISTED_DRAFT_DISCARDED", message: "Discarded" } });
    }
    if (p === "/api/admin/quotes/viewing-access") return route.fulfill({ json: { canManage: true } });
    if (p === "/api/admin/quotes/draft-0") return route.fulfill({ status: 410, json: { code: "ASSISTED_DRAFT_DISCARDED", message: "Discarded" } });
    if (p === "/api/admin/assisted-quotes/drafts") return route.fulfill({ json: {
      scope: "all",
      drafts: Array.from({ length: 7 }, (_, i) => ({ id: `draft-${i}`, quoteNumber: `SYN-${i}`, quoteOrigin: "assisted", contactName: `Synthetic lead ${i}`, creator: { fullName: "Synthetic creator" }, discard: { allowed: allowed && (actor === "root" || i === 0) } })).filter(d => !removed.has(d.id)),
      discard: { allowed, available, reason },
    } });
    if (p === "/api/admin/quotes/drafts/discard-capability") return route.fulfill({
      json: { allowed: true, available, reason },
    });
    if (p === "/api/admin/quotes") return route.fulfill({ json: { quotes: removed.has("public-0") ? [] : [{
      id: "public-0", quoteOrigin: "public", isPartial: true, status: "pending",
      commercialStage: "draft", contactName: "Synthetic public lead",
    }] } });
    if (p === "/api/admin/quotes/sales-attribution") return route.fulfill({ json: { mine: [], unknown: [], scope: "all_available_history" } });
    if (p === "/api/admin/quotes/my-sales-results") return route.fulfill({ json: commercialOutcomeReport({
      quotes: [], services: [], completions: [], offers: [], receipts: [],
      cancellations: [], refunds: [], financeEvents: [],
    }) });
    if (p.endsWith("/eligible-owners")) return route.fulfill({ json: { teamMembers: [] } });
    if (["/api/inventory-categories", "/api/truck-types", "/api/quote-workflow-statuses"].includes(p)) return route.fulfill({ json: [] });
    return route.fulfill({ json: {} });
  };
  await context.route("**/*", fixture);
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const waitForRequest = async (before: number) => {
    const deadline = Date.now() + 10000;
    while (requests === before && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(requests, before + 1);
  };
  try {
    for (const width of [1440, 390]) for (const lang of ["es", "en"]) {
      const spanish = lang === "es", name = spanish ? "Descartar cotización" : "Discard quote";
      removed = new Set(); allowed = true; available = true; fail = false;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${base}/admin/dashboard/quotes?lang=${lang}`);
      await navigateSalesSection(page, "assisted-sales");
      const first = page.getByTestId("assisted-draft-draft-0");
      await first.waitFor();
      await page.getByRole("heading", { name: spanish ? "Cotizaciones iniciadas" : "Started quotes", exact: true }).waitFor();
      assert.equal(await page.getByTestId("assisted-draft-draft-1").getByRole("button", { name, exact: true }).isEnabled(), true, "superadmin can discard another salesperson's draft");
      assert.equal(await page.locator("[data-testid^=assisted-draft-]").count(), 7, "the dedicated draft workspace shows all drafts");
      const publicCard = page.getByTestId("partial-draft-public-0");
      await publicCard.waitFor();
      assert.equal(await publicCard.getByRole("button", { name, exact: true }).isEnabled(), true);
      const beforePublicCancel = requests;
      await publicCard.getByRole("button", { name, exact: true }).click();
      const publicDialog = page.getByRole("alertdialog");
      await publicDialog.getByText("Synthetic public lead", { exact: false }).waitFor();
      await publicDialog.getByRole("button", { name: spanish ? "Conservar cotización" : "Keep quote" }).click();
      assert.equal(requests, beforePublicCancel, "cancel never writes the customer draft");
      await publicCard.getByRole("button", { name, exact: true }).click();
      const beforePublic = requests;
      await publicDialog.getByRole("button", { name, exact: true }).click();
      await waitForRequest(beforePublic); release!();
      await publicCard.waitFor({ state: "detached" });
      await page.reload(); await navigateSalesSection(page, "assisted-sales");
      assert.equal(await page.getByTestId("partial-draft-public-0").count(), 0, "customer draft stays absent after reload");
      assert.equal(await page.locator("button button").count(), 0);
      const beforeCancel = requests;
      await first.getByRole("button", { name, exact: true }).focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("alertdialog");
      await dialog.waitFor();
      await dialog.getByText(/Synthetic lead 0/).waitFor();
      assert.match(await dialog.innerText(), spanish ? /historial/ : /history/);
      await dialog.getByRole("button", { name: spanish ? "Conservar cotización" : "Keep quote" }).click();
      assert.equal(requests, beforeCancel, "cancel does not submit");
      assert.equal(await first.count(), 1);
      assert.equal(resumes, 0, "discard never opens or resumes the wizard");
      assert.equal(new URL(page.url()).pathname, "/admin/dashboard/assisted-sales");
      // Recoverable server failure leaves the card and confirmation available.
      fail = true;
      await first.getByRole("button", { name, exact: true }).click();
      let before = requests;
      await dialog.getByRole("button", { name, exact: true }).click();
      await waitForRequest(before);
      assert.equal(await dialog.getByRole("button", { name: spanish ? "Descartando…" : "Discarding…" }).isDisabled(), true);
      release!();
      await dialog.getByRole("alert").waitFor();
      assert.equal(await first.count(), 1);
      // Retry only by explicit confirmation. Double clicks cannot submit twice.
      fail = false; before = requests;
      await dialog.getByRole("button", { name, exact: true }).dblclick();
      await waitForRequest(before);
      assert.equal(requests, before + 1);
      release!();
      await page.getByRole("status").filter({ hasText: spanish ? "Cotización descartada" : "Quote discarded" }).waitFor();
      await first.waitFor({ state: "detached" });
      await page.getByTestId("assisted-draft-draft-6").waitFor();
      assert.equal(await page.locator("[data-testid^=assisted-draft-]").count(), 6);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (width === 390 && spanish) {
        await mkdir("generated-artifacts", { recursive: true });
        await page.screenshot({ path: "generated-artifacts/assisted-discard-mobile.png" });
      }
      await page.reload();
      await navigateSalesSection(page, "assisted-sales");
      await page.getByTestId("assisted-draft-draft-6").waitFor();
      assert.equal(await first.count(), 0);
      // New browser context reads retained closure rather than session-local state.
      const otherContext = await browser.newContext();
      await otherContext.route("**/*", fixture);
      const other = await otherContext.newPage();
      await other.goto(`${base}/admin/dashboard/quotes?lang=${lang}`);
      await navigateSalesSection(other, "assisted-sales");
      await other.getByTestId("assisted-draft-draft-6").waitFor();
      assert.equal(await other.getByTestId("assisted-draft-draft-0").count(), 0);
      await otherContext.close();
    }
    for (const lang of ["es", "en"]) {
      await page.goto(`${base}/admin/dashboard/quotes/assisted/draft-0?lang=${lang}`);
      await page.getByRole("alert").filter({ hasText: lang === "es" ? "fue descartada" : "was discarded" }).waitFor();
      assert.equal(await page.getByRole("button", { name: /Start quote|Empezar cotización/ }).count(), 0);
      await page.getByRole("button", { name: lang === "es" ? "Cotizaciones" : "Quotes", exact: true }).click();
      assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes");
      await page.goto(`${base}/admin/dashboard/quotes/draft-0?lang=${lang}`);
      await page.getByText(lang === "es" ? "Esta cotización fue descartada. Su historial se conserva y no puede continuarse." : "This quote was discarded. Its history is retained and it cannot be continued.", { exact: true }).waitFor();
      await page.getByTestId("button-back-not-found").click();
      assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes");
    }
    available = false;
    await page.goto(`${base}/admin/dashboard/quotes?lang=en`);
    await navigateSalesSection(page, "assisted-sales");
    await page.getByText("Discard is unavailable. Ask an administrator to check the update and write safeguards.").waitFor();
    assert.equal(await page.getByRole("button", { name: "Discard quote", exact: true }).first().isDisabled(), true);
    reason = "approval_required";
    await page.reload();
    await navigateSalesSection(page, "assisted-sales");
    await page.getByText("You have permission to discard your Started quotes, but write approval for this feature is missing. Ask an administrator to verify activation.").waitFor();
    reason = "schema_unavailable";
    await page.reload();
    await navigateSalesSection(page, "assisted-sales");
    await page.getByText("Your discard permission is recognized, but this site's database safeguards are missing. This also blocks superadmins. No quote was changed.").waitFor();
    assert.equal(await page.getByRole("button", { name: "Discard quote", exact: true }).first().isDisabled(), true);
    // The page stays mounted while readiness changes. A read-only recheck must
    // replace the old schema warning without a reload or mutation.
    const beforeRecheck = requests;
    available = true; reason = null;
    await page.getByRole("button", { name: "Recheck availability", exact: true }).click();
    await page.getByText("Your discard permission is recognized, but this site's database safeguards are missing. This also blocks superadmins. No quote was changed.").waitFor({ state: "detached" });
    assert.equal(await page.getByRole("button", { name: "Discard quote", exact: true }).first().isEnabled(), true);
    assert.equal(requests, beforeRecheck, "recheck never discards a draft");
    removed.clear();
    for (const [code, text] of [
      ["ASSISTED_DISCARD_UNAVAILABLE", "Discard is unavailable because of write safeguards or write approval."],
      ["ASSISTED_DISCARD_FORBIDDEN", "Only the original creator or a superadmin may discard this quote."],
    ]) {
      failureCode = code; fail = true;
      await page.reload();
      await navigateSalesSection(page, "assisted-sales");
      await page.getByTestId("assisted-draft-draft-0").getByRole("button", { name: "Discard quote", exact: true }).click();
      const before = requests;
      await page.getByRole("alertdialog").getByRole("button", { name: "Discard quote", exact: true }).click();
      await waitForRequest(before); release!();
      await page.getByRole("alert").filter({ hasText: text }).waitFor();
      await page.getByRole("button", { name: "Keep quote", exact: true }).click();
    }
    actor = "sales"; fail = false; removed.clear();
    for (const lang of ["es", "en"]) {
      await page.goto(`${base}/admin/dashboard/quotes?lang=${lang}`);
      await navigateSalesSection(page, "assisted-sales");
      await page.getByRole("heading", { name: lang === "es" ? "Cotizaciones iniciadas" : "Started quotes", exact: true }).waitFor();
      assert.equal(await page.locator("[data-testid^=assisted-draft-]").count(), 7);
      assert.equal(await page.getByTestId("assisted-draft-draft-1").count(), 1);
      assert.equal(await page.getByTestId("partial-draft-public-0").count(), 0, "ordinary sales has no superadmin customer discard card");
      assert.equal(await page.getByTestId("assisted-draft-draft-1").getByRole("button", { name: lang === "es" ? "Descartar cotización" : "Discard quote", exact: true }).count(), 0,
        "shared quote visibility never grants a colleague's discard right");
      assert.equal(await page.getByRole("button", { name: lang === "es" ? "Descartar cotización" : "Discard quote", exact: true }).isEnabled(), true);
    }
    actor = "root";
    await page.goto(`${base}/admin/dashboard/quotes?lang=en`);
    await navigateSalesSection(page, "assisted-sales");
    allowed = false;
    await page.reload(); await navigateSalesSection(page, "assisted-sales"); await page.getByTestId("assisted-draft-draft-1").waitFor();
    assert.equal(await page.getByTestId("assisted-draft-draft-1").getByRole("button", { name: "Discard quote", exact: true }).count(), 0);
    await page.getByTestId("assisted-draft-draft-1").getByRole("button", { name: "Continue quote" }).click();
    assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes/assisted/draft-1");
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Browser page:", (await page.locator("body").innerText()).slice(0, 3500), errors);
    throw error;
  } finally {
    release?.();
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
