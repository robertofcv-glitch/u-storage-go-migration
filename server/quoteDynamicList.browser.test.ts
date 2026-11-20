import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { sortQuoteList } from "@shared/quoteList";
import { originalQuotePresentation } from "./testSupport/quotePresentationParity";

test("dynamic quote table: URL filters, global ordering, pages, board parity, authority and contained layout", { timeout: 150_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "quote-list-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    plugins: originalQuotePresentation(),
    cacheDir: path.join(directory, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get(/^\/admin\/dashboard(?:\/.*)?$/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteWorkspaceBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"], headless: true });
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const rows = Array.from({ length: 58 }, (_, i) => ({
    id: `q-${String(i).padStart(2, "0")}`, quoteNumber: `Q-${i}`,
    contactName: `Synthetic customer ${i}`, contactEmail: `customer${i}@example.test`, contactPhone: "+52 55 0000 1234",
    commercialState: i === 0 ? "draft" : i % 2 ? "submitted_new" : "sent", isPartial: i === 0,
    quoteOrigin: i % 2 ? "assisted" : "public",
    createdByAdminId: i % 2 ? "original" : null,
    creator: i % 2 ? { id: "original", fullName: "Original Person", email: "original@example.test" } : null,
    followUpOwnerId: i % 3 ? "replacement" : null,
    followUpOwner: i % 3 ? { id: "replacement", fullName: "Replacement Person", email: "replacement@example.test" } : null,
    priceProposalAmount: i === 1 ? "0" : null, priceProposalCurrency: "MXN",
    finalPrice: i === 57 ? "invalid" : String(i + 0.5), estimatedCurrency: i === 56 ? "USD" : "MXN",
    requiredVehicleVolumeM3: i === 57 ? null : String(i / 2), homeSize: "large", storageAreaM2: "999",
    createdAt: new Date(Date.UTC(2026, 9, 1 + i)).toISOString(),
    moveDate: i === 57 ? null : new Date(Date.UTC(2027, 0, 1 + i)).toISOString(),
    fromAddress: "Saved pickup", toAddress: "Saved destination",
  }));
  let failQuotes = false, failDrafts = false, denied = false;
  const calls: string[] = [], mutations: string[] = [];
  await context.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname;
    if (url.origin !== base) return route.abort();
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "fixture" } });
    if (!p.startsWith("/api/")) return route.continue();
    calls.push(p);
    if (route.request().method() !== "GET") { mutations.push(p); return route.fulfill({ status: 403, json: {} }); }
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: {
      id: "original", email: "original@example.test", roles: [{ role: "admin" }], platformRoles: ["commercial"],
      activePlatformRole: "commercial", effectivePermissions: ["module:quotes"],
    } } });
    if (p === "/api/admin/quotes") return route.fulfill({ status: denied ? 403 : failQuotes ? 503 : 200, json: { quotes: rows } });
    if (p === "/api/admin/assisted-quotes/drafts") return route.fulfill({ status: failDrafts ? 503 : 200, json: { drafts: [{ ...rows[1], isPartial: true }, rows[0]] } });
    if (p === "/api/admin/deletion-capabilities") return route.fulfill({ json: { canDelete: false, reason: "superadmin-only" } });
    if (p === "/api/admin/quotes/sales-attribution") return route.fulfill({ json: { mine: ["q-02"], unknown: ["q-03"], scope: "all_available_history" } });
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(60_000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const visit = async (query = "") => {
    await page.goto(`${base}/admin/dashboard/quotes?lang=en${query ? `&${query}` : ""}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Quotes", exact: true }).waitFor();
  };
  const ids = () => page.locator("[data-testid^=quote-row-]").evaluateAll(nodes => nodes.map(n => n.getAttribute("data-testid")!.replace("quote-row-", "")));
  const select = async (label: string, value: string) => {
    if (!await page.getByRole("combobox", { name: label, exact: true }).isVisible())
      await page.locator("summary").filter({ hasText: "More filters" }).click();
    await page.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: value, exact: true }).click();
  };
  const nav = async (query: string) => {
    await page.evaluate(q => (window as any).fixtureNavigate(`/admin/dashboard/quotes?lang=en&${q}`), query);
  };
  try {
    await visit();
    await page.getByTestId("quote-row-q-57").waitFor();
    assert.equal(await page.getByRole("button", { name: "Kanban", exact: true }).getAttribute("aria-pressed"), "true");
    assert.equal((await ids()).length, 58, "deduplicates assisted cache without paginating board");
    assert.equal(await page.locator("table").count(), 0);
    const toggle = await page.getByRole("group", { name: "Change presentation" }).innerText();
    assert.ok(toggle.indexOf("Kanban") < toggle.indexOf("List"));
    await page.getByRole("button", { name: "List", exact: true }).click();
    await page.locator("tbody tr").first().waitFor();
    assert.equal(new URL(page.url()).searchParams.get("view"), "list");
    assert.equal(await page.locator("tbody tr").count(), 25);
    assert.deepEqual(await ids(), sortQuoteList(rows, "createdAt", "desc").slice(0, 25).map(q => q.id));
    await page.getByRole("button", { name: "Next page", exact: true }).focus();
    await page.keyboard.press("Enter");
    assert.equal(new URL(page.url()).searchParams.get("page"), "2");
    assert.deepEqual(await ids(), sortQuoteList(rows, "createdAt", "desc").slice(25, 50).map(q => q.id));
    await page.getByText("26–50", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Previous page", exact: true }).click();
    await page.getByRole("button", { name: "Columns", exact: true }).click();
    const creatorColumn = page.getByRole("menuitemcheckbox", { name: "Entered by", exact: true });
    await creatorColumn.focus(); await page.keyboard.press("Space");
    assert.equal(await creatorColumn.getAttribute("aria-checked"), "false");
    assert.equal(await page.getByRole("columnheader", { name: "Entered by", exact: true }).count(), 0);
    await page.keyboard.press("Space");
    assert.equal(await creatorColumn.getAttribute("aria-checked"), "true");
    await page.keyboard.press("Escape");
    await page.reload(); await page.locator("tbody tr").first().waitFor();
    assert.equal(await page.getByRole("button", { name: "List", exact: true }).getAttribute("aria-pressed"), "true");
    for (const sort of ["amount", "volume", "createdAt", "moveDate"] as const) for (const direction of ["asc", "desc"] as const) {
      await nav(`view=list&sort=${sort}&direction=${direction}&page=3`);
      const expected = sortQuoteList(rows, sort, direction).slice(50).map(q => q.id);
      await page.waitForFunction(first => document.querySelector("tbody tr")?.getAttribute("data-testid") === `quote-row-${first}`, expected[0]);
      assert.deepEqual(await ids(), expected, `${sort}/${direction}: sort all before pagination`);
    }
    await nav("view=list&sort=amount&direction=asc");
    await page.getByTestId("quote-row-q-01").waitFor();
    const amountHeader = page.locator('th[aria-sort]').filter({ hasText: /amount/i });
    await amountHeader.getByRole("button").focus(); await page.keyboard.press("Enter");
    assert.equal(new URL(page.url()).searchParams.get("direction"), "desc");
    await select("Filter by capture origin", "Assisted");
    assert.equal(new URL(page.url()).searchParams.has("page"), false);
    await select("Filter by original creator", "Original Person · original@example.test");
    await select("Filter by current follow-up owner", "Replacement Person · replacement@example.test");
    await select("Filter by commercial stage", "New · 19");
    await page.getByTestId("input-search-quotes").fill("Synthetic");
    assert.equal(new URL(page.url()).searchParams.get("view"), "list");
    const filtered = rows.filter(q => q.quoteOrigin === "assisted" && q.followUpOwnerId === "replacement");
    assert.deepEqual((await ids()).sort(), filtered.map(q => q.id).sort());
    const before = [...await ids()].sort();
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    assert.deepEqual((await ids()).sort(), before, "board shares every active filter");
    await page.getByRole("button", { name: "List", exact: true }).click();
    await page.reload(); await page.locator("tbody tr").first().waitFor();
    assert.deepEqual((await ids()).sort(), before);
    await page.getByRole("button", { name: /Remove Origin:/ }).click();
    assert.equal(new URL(page.url()).searchParams.has("origin"), false);
    await page.goBack();
    assert.equal(new URL(page.url()).searchParams.get("origin"), "assisted");
    await page.goForward();
    assert.equal(new URL(page.url()).searchParams.has("origin"), false);
    await page.getByRole("button", { name: "Clear filters", exact: true }).first().click();
    assert.equal(new URL(page.url()).searchParams.get("view"), "list", "clear filters keeps explicit view");
    await nav("view=list&page=999");
    await page.waitForFunction(() => new URL(location.href).searchParams.get("page") === "3");
    assert.equal(await page.locator("tbody tr").count(), 8);
    await nav("view=list&cohort=mine");
    await page.getByTestId("quote-row-q-02").waitFor();
    assert.deepEqual(await ids(), ["q-02"], "verified submission credit is not creator or owner identity");
    await nav("view=list&creator=unknown");
    await page.locator("tbody tr").first().waitFor();
    assert.ok((await ids()).every(id => Number(id.slice(2)) % 2 === 0));
    await nav("view=list&owner=unassigned");
    await page.locator("tbody tr").first().waitFor();
    assert.ok((await ids()).every(id => Number(id.slice(2)) % 3 === 0));
    await nav("view=list&owner=mine");
    await page.getByText("No matching work", { exact: true }).waitFor();
    assert.equal(await page.locator("tbody tr").count(), 0, "being original creator never makes me current owner");
    await nav("view=list&page=3");
    await page.getByTestId("input-search-quotes").fill("q-57");
    assert.equal(new URL(page.url()).searchParams.has("page"), false);
    await page.getByTestId("quote-row-q-57").waitFor();
    assert.equal(await page.getByTestId("quote-row-q-57").getByRole("cell").filter({ hasText: "999" }).count(), 0, "bodega area is not volume");
    assert.match(await page.getByTestId("quote-row-q-57").innerText(), /—/);
    await nav("view=list&search=q-01");
    await page.getByTestId("quote-row-q-01").waitFor();
    const row = page.getByTestId("quote-row-q-01");
    assert.match(await row.innerText(), /Original Person/);
    assert.match(await row.innerText(), /Replacement Person/);
    assert.match(await row.innerText(), /original@example.test/);
    assert.match(await row.innerText(), /replacement@example.test/);
    assert.match(await row.innerText(), /0.*MXN/s, "valid zero proposal retained");
    assert.equal(await row.getByRole("button", { name: /delete|eliminar/i }).count(), 0);
    assert.ok(!calls.some(p => p.includes("eligible-owners")), "no assignment endpoint disclosure");
    assert.deepEqual(mutations, []);
    await nav("view=invalid"); await page.getByTestId("quote-row-q-57").waitFor();
    assert.equal(await page.getByRole("button", { name: "Kanban", exact: true }).getAttribute("aria-pressed"), "true");
    for (const width of [1440, 720, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await nav("view=list");
      await page.locator("tbody tr").first().waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `table contained at ${width}`);
      const scroller = page.locator('[role="region"][tabindex="0"]').filter({ has: page.locator("table") });
      assert.equal(await scroller.count(), 1);
      await scroller.focus(); await page.keyboard.press("ArrowRight");
      assert.ok(await scroller.evaluate(e => e.scrollWidth >= e.clientWidth));
      if (width <= 720) {
        const volume = page.getByRole("columnheader").filter({ hasText: "Volume" });
        await volume.scrollIntoViewIfNeeded();
        assert.ok(await volume.evaluate(element => {
          const bounds = element.getBoundingClientRect();
          const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
          return element.contains(hit);
        }), "middle columns are not covered by pinned customer/actions on narrow screens");
      }
      await mkdir("generated-artifacts", { recursive: true });
      await page.screenshot({ path: `generated-artifacts/quote-table-${width}.png` });
    }
    const zoom = await context.newCDPSession(page);
    await zoom.send("Emulation.setDeviceMetricsOverride", { width: 720, height: 450, deviceScaleFactor: 2, mobile: false });
    assert.deepEqual(await page.evaluate(() => [innerWidth, devicePixelRatio]), [720, 2], "200% desktop zoom layout");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await zoom.send("Emulation.clearDeviceMetricsOverride");
    await zoom.detach();
    await page.evaluate(() => document.documentElement.style.fontSize = "24px");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "enlarged text contains overflow");
    await page.evaluate(() => document.documentElement.style.fontSize = "");
    failDrafts = true; await visit("view=list");
    await page.getByText(/base list is available, but some Started/).waitFor();
    assert.ok(!await page.getByText("No matching work", { exact: true }).count());
    failQuotes = true; await visit("view=list");
    await page.getByText("Could not load quotes.", { exact: true }).waitFor();
    assert.equal(await page.locator("tbody tr").count(), 0);
    denied = true; await visit("view=list");
    await page.getByText("Your active role cannot view quotes.", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await context.close(); await browser.close(); await vite.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
