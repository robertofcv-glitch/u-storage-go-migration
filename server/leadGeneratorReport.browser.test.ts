import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { leadCohort, type LeadGeneratorReport, type LeadMetrics } from "@shared/leadGeneratorReport";

test("personal/team generator report: zero, ties, filters, bilingual keyboard/mobile and stale identity retirement", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "lead-report-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const entry = path.resolve("server/testSupport/quoteWorkspaceBrowser.tsx");
  const vite = await createVite({
    configFile: false,
    cacheDir: path.join(directory, "cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    optimizeDeps: { entries: [entry] },
    resolve: { alias: [
      { find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") },
      { find: "@", replacement: path.resolve("client/src") },
      { find: "@shared", replacement: path.resolve("shared") },
    ] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get(/^\/admin\/dashboard(?:\/.*)?$/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteWorkspaceBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"], headless: true });
  const page = await browser.newPage(); page.setDefaultTimeout(15_000);
  let user = "new-person", role = "commercial", permissions = ["module:quotes"], create = true;
  let failure = 0, partial = false, hold = false, release: (() => void) | undefined;
  const requests: URL[] = [], forbiddenReads: string[] = [], errors: string[] = [];
  const metrics = (leads: number, confirmed: number): LeadMetrics => ({
    leads, confirmed, conversionRate: leads ? confirmed / leads * 100 : 0,
    currentConfirmed: confirmed ? 1 : 0, performed: 0, cancelledAfterConfirmation: confirmed ? confirmed - 1 : 0, confirmationNeedsReview: 0,
  });
  const report = (url: URL): LeadGeneratorReport => {
    const cohort = leadCohort({ period: url.searchParams.get("period") as any,
      ...(url.searchParams.has("from") ? { from: url.searchParams.get("from")!, to: url.searchParams.get("to")! } : {}) });
    const result: LeadGeneratorReport = {
      asOf: new Date().toISOString(), cohort, personal: user === "ana" ? metrics(4, 2) : metrics(0, 0), team: metrics(9, 4),
      employees: [
        { ...metrics(4, 2), employeeId: "ana", name: "Ana Generadora", rank: 1, isCurrentPerson: user === "ana" },
        { ...metrics(3, 2), employeeId: "bea", name: "Beatriz Generadora", rank: 1, isCurrentPerson: false },
      ],
      excluded: [{ ...metrics(1, 0), segment: "unattributed" }, { ...metrics(1, 0), segment: "non_staff" }, { ...metrics(0, 0), segment: "unresolved_staff" }],
      coverage: { attribution: "available", finance: partial ? "unavailable" : "available", outcomes: "available", undatedSubmitted: 3,
        ...(partial ? { supportReference: "12345678-1234-4234-8234-123456789abc" } : {}) },
    };
    if (partial) for (const row of [result.personal, result.team, ...result.employees, ...result.excluded]) {
      row.performed = row.cancelledAfterConfirmation = row.confirmationNeedsReview = null;
    }
    return result;
  };
  await page.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "first-session" } });
    if (!p.startsWith("/api/")) return url.origin === base ? route.continue() : route.abort();
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: user, fullName: "Synthetic viewer",
      roles: [{ role: "admin" }], platformRoles: [role], activePlatformRole: role, effectivePermissions: permissions } } });
    if (p === "/api/admin/assisted-quotes/create-access") return route.fulfill({ json: { canCreate: create } });
    if (p === "/api/admin/quotes/lead-generator-report") {
      requests.push(url);
      const captured = report(url);
      if (hold) await new Promise<void>(resolve => { release = resolve; });
      return route.fulfill({ status: failure || 200, json: failure ? { reason: "schema_or_access_required",
        supportReference: "12345678-1234-4234-8234-123456789abc" } : captured }).catch(() => {});
    }
    // The explicit capture CTA navigates to Quotes, which legitimately loads
    // its own collections. Enforce the overview's narrow-read boundary only
    // while that overview is the active page.
    if (new URL(page.url()).pathname === "/admin/dashboard/commercial-overview" &&
      ["/api/admin/quotes", "/api/admin/quotes/sales-attribution", "/api/admin/quotes/my-sales-results", "/api/admin/assisted-quotes/drafts", "/api/admin/assisted-quotes/metrics"].includes(p)) forbiddenReads.push(p);
    return route.fulfill({ json: {} });
  });
  page.on("pageerror", error => errors.push(error.message));
  const visit = async (lang = "en") => {
    await page.goto(`${base}/admin/dashboard/commercial-overview?lang=${lang}`, {
      waitUntil: "domcontentloaded", timeout: 60_000,
    });
    await page.getByRole("heading", { name: lang === "es" ? "Tu progreso personal" : "Your personal progress", exact: true }).waitFor();
  };
  const refresh = () => page.getByRole("button", { name: "Refresh", exact: true }).click();
  try {
    await visit();
    const personal = page.getByRole("region", { name: "Your personal progress", exact: true });
    assert.match(await personal.innerText(), /0% · No leads yet/);
    assert.match(await page.getByRole("region", { name: "Team-wide progress" }).innerText(), /9/);
    assert.equal(await page.getByTestId("my-generator-row").count(), 0);
    assert.equal(await page.getByRole("button", { name: "Find my ranking" }).count(), 0);
    await page.getByRole("button", { name: "Create your first lead" }).waitFor();
    assert.equal(await page.getByLabel("Rank 1", { exact: true }).count(), 2);
    assert.equal(requests.at(-1)!.searchParams.get("period"), "this_month");
    await page.getByRole("combobox", { name: "Reporting period" }).click();
    await page.getByRole("option", { name: "Last month", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("time") !== null);
    assert.equal(requests.at(-1)!.searchParams.get("period"), "last_month");
    await page.getByRole("combobox", { name: "Reporting period" }).click();
    await page.getByRole("option", { name: "Custom range", exact: true }).click();
    await page.getByLabel("From", { exact: true }).fill("2026-09-03");
    await page.getByLabel("To", { exact: true }).fill("2026-09-21");
    await page.getByRole("button", { name: "Create your first lead" }).waitFor();
    assert.equal(requests.at(-1)!.searchParams.get("from"), "2026-09-03");
    assert.equal(requests.at(-1)!.searchParams.get("to"), "2026-09-21");
    assert.deepEqual(forbiddenReads, [], "overview reads remain narrow before the explicit navigation");
    await page.getByRole("button", { name: "Create your first lead" }).click();
    assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes");
    create = false; await visit();
    assert.equal(await page.getByRole("button", { name: "Create your first lead" }).count(), 0);
    user = "ana"; await visit();
    assert.match(await page.getByTestId("commercial-conversion-definition").innerText(), /Closed – Booked \+ Closed – Performed/);
    assert.match(await personal.innerText(), /50%/);
    await page.getByRole("button", { name: "Find my ranking" }).focus(); await page.keyboard.press("Enter");
    assert.equal(await page.getByTestId("my-generator-row").evaluate(node => node === document.activeElement), true);
    assert.match(await page.getByTestId("my-generator-row").innerText(), /4/);
    // A refetch immediately retires the last successful results.
    hold = true; await refresh();
    await page.getByLabel("Loading metrics", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("my-generator-row").count(), 0);
    // Switch accounts while the old account's report is still in flight.
    user = "new-person"; hold = false;
    await page.evaluate(() => (window as any).fixtureSession({ isLoaded: true, isSignedIn: true, sessionId: "second-session" }));
    await page.getByRole("heading", { name: "Your personal progress" }).waitFor();
    release!();
    assert.equal(await page.getByTestId("my-generator-row").count(), 0);
    assert.match(await personal.innerText(), /No leads yet/);
    partial = true; await refresh();
    await page.getByRole("heading", { name: "Outcome coverage" }).waitFor();
    await page.getByText("Support reference: 12345678-1234-4234-8234-123456789abc", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Rank 1", { exact: true }).count(), 2);
    assert.match(await personal.innerText(), /Unavailable/, "missing financial indicators remain unknown");
    assert.match(await personal.innerText(), /0% · No leads yet/, "financial outages do not suppress measured commercial conversion");
    partial = false; failure = 503; await refresh();
    await page.getByText("Database schema or access needs review.", { exact: false }).waitFor();
    await page.getByText("Support reference: 12345678-1234-4234-8234-123456789abc", { exact: true }).waitFor();
    assert.equal(await page.getByRole("region", { name: "Your personal progress" }).count(), 0);
    failure = 403; await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("Your active role cannot view this report.", { exact: true }).waitFor();
    failure = 0; user = "ana";
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByTestId("my-generator-row").waitFor();
    assert.equal(await page.getByText("Support reference:", { exact: false }).count(), 0);
    for (const lang of ["es", "en"]) for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 }); await visit(lang);
      await page.getByTestId("my-generator-row").waitFor();
      assert.equal(await page.getByRole("heading", { level: 1, name: lang === "es" ? "Resumen comercial" : "Commercial overview", exact: true }).count(), 1);
      assert.equal(await page.getByText(/Relok ·/).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${lang}/${width} fits`);
      await page.getByTestId("sales-attribution-details").locator("summary").focus(); await page.keyboard.press("Enter");
      assert.equal(await page.getByTestId("sales-attribution-details").getAttribute("open"), "");
      if (width === 1440 || width === 390) {
        await mkdir("generated-artifacts", { recursive: true });
        await page.screenshot({ path: `generated-artifacts/lead-report-${lang}-${width}.png`, fullPage: true });
      }
    }
    permissions = []; role = "restricted";
    await page.evaluate(() => (window as any).fixtureRefreshIdentity());
    await page.getByText("Your selected role has no accessible administrative sections.", { exact: false }).waitFor();
    assert.equal(await page.getByTestId("my-generator-row").count(), 0);
    assert.deepEqual(forbiddenReads, [], "overview never downloads raw quotes, colleague results or draft history");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
