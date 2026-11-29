import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { aggregateWebsite, websiteRange } from "@shared/websiteAnalytics";
import { reconcileAdminWorkspaceLayout } from "@shared/adminWorkspaces";
import { CAMPAIGN_API, CAMPAIGN_ORIGIN, CAMPAIGN_PAGE, buildCampaignUrl, externalCampaignTags, USTORAGE_CAMPAIGNS, type CampaignLink } from "@shared/campaignLinks";
import { selectPlatformOption } from "./testSupport/platformSelect";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const provider = `
import React from "react";
export function useAuth(){return {isLoaded:true,isSignedIn:true,sessionId:"fixture-session"}}
export function useClerk(){return {signOut:async()=>{},openUserProfile:()=>{}}}
export function ClerkProvider({children}){return children}
export const SignIn=()=>React.createElement("div",null,"Synthetic sign in");
export const SignUp=SignIn, UserProfile=SignIn, AuthenticateWithRedirectCallback=SignIn;
export function useSignIn(){return {isLoaded:true}}
export function publishableKeyFromHost(){return "pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ"}
`;
test("actual dashboard report renders bilingually at desktop/mobile, navigates, refreshes and never hides failures with zeros", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "website-browser-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({ configFile: false, root: path.resolve("client"),
    cacheDir: path.join(directory, "vite"),
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared"), "@assets": path.resolve("attached_assets") } },
    css: { postcss: { plugins: [] } },
    define: { "import.meta.env.VITE_CLERK_PUBLISHABLE_KEY": JSON.stringify("pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ") },
    optimizeDeps: { entries: [path.resolve("server/testSupport/websiteAnalyticsBrowser.tsx")] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
    plugins: [{ name: "website-synthetic-provider", enforce: "pre",
      resolveId(source) { if (source.startsWith("@clerk/react")) return "\0website-clerk"; },
      load(id) {
        if (id === "\0website-clerk") return provider;
        if (id.endsWith("/components/ClaraFloatingChat.tsx")) return "export function ClaraFloatingChat(){return null}";
        if (id.endsWith("/components/AnalyticsScripts.tsx")) return "export function AnalyticsScripts(){return null}";
      },
    }, react(), tailwindcss()],
  });
  app.use(vite.middlewares);
  app.use(async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/websiteAnalyticsBrowser.tsx")}"></script></body></html>`)));
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1050 } });
  const page = await context.newPage(); page.setDefaultTimeout(18000);
  // Cold Vite imports contend with other registered suites; navigation is not
  // an application response-time assertion. Keep element assertions bounded.
  page.setDefaultNavigationTimeout(60000);
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  let state = "data", permissions = ["module:marketing"], delay = false;
  let libraryUnavailable = false, savedLink: CampaignLink | undefined;
  const campaignReports: any[] = [];
  let serverEnvironment = "published";
  const collectionFixture = () => ({
    environment: serverEnvironment,
    state: state === "empty" ? "unverified" : state === "disabled" ? "disabled" : state === "failing" ? "unavailable" : "recording",
    reason: state === "disabled" ? "disabled" : state === "failing" ? "read-only" : null,
    checkedAt: new Date().toISOString(), processStartedAt: new Date().toISOString(),
    lastCommittedAt: state === "data" ? "2026-11-06T10:15:00.000Z" : null,
    lastFailureAt: state === "failing" ? "2026-11-06T11:30:00.000Z" : null,
    lastFailure: state === "failing" ? "read-only" : null, scope: "current-process", historicalCompleteness: "unknown",
    diagnostics: { collection: state === "disabled" ? "disabled" : "enabled", inspection: "read-only",
      storage: state === "storage" ? "unavailable" : "checks-passed",
      reason: state === "storage" ? "storage-unavailable" : null, writeVerification: "not-attempted" },
  });
  let releaseReport: (() => void) | undefined;
  const reportRequests: URL[] = [], tracks: Record<string, unknown>[] = [], errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  const today = new Date().toISOString().slice(0,10);
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    let data: unknown = {};
    if (url.pathname.startsWith(CAMPAIGN_API)) {
      assert.equal(url.search, "");
      if (libraryUnavailable) return route.fulfill({ status: 503, json: { code: "CAMPAIGN_LIBRARY_UNAVAILABLE" } });
      const body = route.request().postDataJSON();
      if (url.pathname === `${CAMPAIGN_API}/report`) {
        campaignReports.push(body);
        return route.fulfill({ json: { ...body, timezone: "America/Mexico_City",
          links: [{ id: savedLink!.id, name: savedLink!.name, url: savedLink!.url,
            visits: 3, sessions: 2, submittedQuotes: 1, bookings: 1, quoteConversion: 50, bookingConversion: 50, contactClicks: 1 }],
          coverage: { legacyQuotes: 1, unattributedQuotes: 2, unmatchedSessions: 3 }, definitions: ["Synthetic cohort evidence"] } });
      }
      if (url.pathname === `${CAMPAIGN_API}/search`) {
        const matches = savedLink && [savedLink.note, savedLink.utmSource, savedLink.utmCampaign]
          .some(value => value.toLowerCase().includes(body.query.toLowerCase()));
        return route.fulfill({ json: { links: matches ? [savedLink] : [], next: null } });
      }
      if (url.pathname === CAMPAIGN_API && route.request().method() === "POST") {
        if (body.origin === "external") savedLink = { ...externalCampaignTags(body.url), ...body,
          id: "00000000-0000-4000-8000-000000000002" };
        else {
          assert.equal(body.url, undefined, "Generated clients submit tags rather than trusted URLs");
          savedLink = { ...body, id: "00000000-0000-4000-8000-000000000001", url: buildCampaignUrl(body) };
        }
        return route.fulfill({ status: 201, json: savedLink });
      }
      assert.equal(route.request().method(), "PATCH");
      assert.ok(savedLink);
      assert.deepEqual(Object.keys(body), ["note"]);
      savedLink = { ...savedLink, note: body.note };
      return route.fulfill({ json: savedLink });
    }
    if (url.pathname === "/api/admin/website-analytics/collection") {
      if (state === "denied") return route.fulfill({ status: 403, json: {} });
      return route.fulfill({ json: collectionFixture() });
    }
    if (url.pathname === "/api/admin/website-analytics") {
      reportRequests.push(url);
      if (delay) await new Promise<void>(resolve => { releaseReport = resolve; });
      if (state === "error") return route.fulfill({ status: 500, json: { code: "ANALYTICS_REQUEST_FAILED" } });
      if (state === "storage") return route.fulfill({ status: 503, json: { code: "ANALYTICS_STORAGE_UNAVAILABLE" } });
      if (state === "denied") return route.fulfill({ status: 403, json: {} });
      const range = websiteRange(Object.fromEntries(url.searchParams));
      data = aggregateWebsite(state === "empty" ? [] : [
        { pagePath: "/QR", createdAt: `${today}T00:00:00Z`, sessionId: "synthetic-one", sourceType: `website:v1:${range.environment === "legacy" ? "published" : range.environment}:qr` },
        ...Array.from({ length: 5 }, (_, i) => ({ pagePath: i % 2 ? "/about" : "/", createdAt: `${today}T00:00:00Z`,
          sessionId: "synthetic-two", sourceType: `website:v1:${range.environment === "legacy" ? "published" : range.environment}:organic_search`,
          utmSource: "google", utmMedium: "organic", utmCampaign: "launch", referrerUrl: "google.com" })),
      ], range, `${today}T00:00:00Z`);
      Object.assign(data as object, { collection: collectionFixture() });
    } else if (url.pathname === "/api/impersonate/current") data = { user: { id: "synthetic-marketing", email: "synthetic@example.test", fullName: "Synthetic Marketing",
      roles: [{ role: "admin" }], platformRoles: ["fixture_marketing"], effectivePermissions: permissions, activePlatformRole: "fixture_marketing" }, isImpersonated: false };
    else if (url.pathname === "/api/admin/workspace-layout") data = { layout: reconcileAdminWorkspaceLayout([]) };
    else if (url.pathname === "/api/track/pageview") { tracks.push(route.request().postDataJSON()); data = { success: true }; }
    else if (url.pathname === "/api/admin/blog/posts") data = { posts: [] };
    else if (url.pathname === "/api/partner/companies" || url.pathname === "/api/client/companies") data = { companies: [], activeCompanyId: null };
    return route.fulfill({ json: data });
  });
  try {
    const target = "/admin/dashboard/website-analytics";
    delay = true;
    await page.goto(origin + target + "?lang=en");
    await page.getByLabel("Loading the report…").waitFor();
    delay = false; releaseReport?.();
    await page.getByText("Recorded views", { exact: true }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Analytics", exact: true }).count(), 0);
    await page.getByText("/QR", { exact: true }).waitFor();
    await page.getByText("google.com", { exact: true }).waitFor();
    await page.getByText("Collection status: Recording visits", { exact: true }).waitFor();
    const diagnostics = page.getByTestId("website-target-diagnostics");
    await diagnostics.locator("summary").click();
    await diagnostics.getByText("Visit recording: On", { exact: true }).waitFor();
    await diagnostics.getByText("Server environment: Published", { exact: true }).waitFor();
    await diagnostics.getByText("Storage: Checks passed", { exact: true }).waitFor();
    await diagnostics.getByText(/^Last saved visit: Nov 6, 2026/).waitFor();
    await diagnostics.getByText("Last failure: None", { exact: true }).waitFor();
    assert.equal(await page.getByText(/approval/i).count(), 0);
    serverEnvironment = "preview";
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByText("Collection status: Unverified for this environment", { exact: true }).waitFor();
    await diagnostics.getByText("Server environment: Preview", { exact: true }).waitFor();
    serverEnvironment = "published";
    assert.equal(reportRequests.at(-1)?.searchParams.get("environment"), "published");
    assert.equal(await page.getByText("Conversions", { exact: true }).count(), 0);
    const width = await page.locator(".dashboard-content > div").last().boundingBox();
    assert.ok(width && width.width > 1440, `Report should use the available wide workspace, got ${width?.width}`);
    await page.evaluate(() => { (window as any).shellBefore = document.querySelector(".dashboard-content"); });
    await page.getByRole("link", { name: "SEO & Marketing", exact: true }).click();
    await page.getByRole("heading", { name: "SEO Configuration", exact: true }).waitFor();
    await page.getByRole("link", { name: "Website analytics", exact: true }).click();
    await page.getByText("Recorded views", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => (window as any).shellBefore === document.querySelector(".dashboard-content")), true);
    for (const days of [7, 30, 90]) {
      await page.getByRole("button", { name: `${days} days`, exact: true }).click();
      // A prior range can be served from the cache. Explicit refresh proves
      // the active controls reach the server, not the last uncached request.
      await Promise.all([page.waitForResponse(r => r.url().includes("/api/admin/website-analytics")),
        page.getByRole("button", { name: "Refresh", exact: true }).click()]);
      const range = reportRequests.at(-1)!.searchParams;
      assert.equal((Date.parse(range.get("endDate")!) - Date.parse(range.get("startDate")!)) / 86400000, days-1);
    }
    await page.getByRole("button", { name: "Custom", exact: true }).click();
    await Promise.all([page.waitForResponse(r => r.url().includes("startDate="+today) && r.url().includes("/website-analytics")),
      page.getByLabel("From", { exact: true }).fill(today)]);
    serverEnvironment = "preview";
    await selectPlatformOption(page.getByRole("combobox", { name: "Environment", exact: true }), "preview");
    await page.waitForFunction(() => !Array.from(document.querySelectorAll("button")).find(b => b.textContent?.trim() === "Refresh")?.disabled);
    assert.equal(reportRequests.at(-1)!.searchParams.get("environment"), "preview");
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/website-analytics-desktop.jpg", fullPage: true });
    state = "error"; await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByText("Could not load report", { exact: true }).waitFor();
    assert.equal(await page.getByText("Recorded views", { exact: true }).count(), 0);
    state = "storage"; await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("Analytics storage unavailable", { exact: true }).waitFor();
    await page.getByTestId("website-target-diagnostics").locator("summary").click();
    await page.getByTestId("website-target-diagnostics").getByText("Storage: The visits table is missing or incompatible", { exact: true }).waitFor();
    state = "empty"; await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("No records for this selection.", { exact: true }).first().waitFor();
    await page.getByText("Collection status: On · waiting for the first visit", { exact: true }).waitFor();
    state = "disabled"; await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByText("Collection status: Switched off", { exact: true }).waitFor();
    await page.getByText("Collection is switched off with WEBSITE_TELEMETRY_DISABLED.", { exact: true }).waitFor();
    await page.getByTestId("website-collection-status").getByText("Last failure", { exact: false }).waitFor({ state: "detached" });
    state = "failing"; await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByText("Collection status: Visits cannot be saved", { exact: true }).waitFor();
    await page.getByTestId("website-collection-status").getByText("The database only allows reading.", { exact: true }).waitFor();
    await page.getByTestId("website-collection-status").getByText(/^Last failure: Nov 6, 2026.* · The database only allows reading\.$/).waitFor();
    state = "denied"; await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByText("Access denied", { exact: true }).waitFor();
    state = "data";
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + target + "?lang=es");
    await page.getByText("Vistas registradas", { exact: true }).waitFor();
    await page.getByTestId("website-target-diagnostics").locator("summary").click();
    await page.getByText("Registro de visitas: Encendido", { exact: true }).waitFor();
    await page.getByText("Almacenamiento: Comprobaciones superadas", { exact: true }).waitFor();
    assert.equal(await page.getByText(/aprobaci[oó]n/i).count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: "generated-artifacts/website-analytics-mobile.jpg", fullPage: true });
    await page.reload(); await page.getByText("Vistas registradas", { exact: true }).waitFor();

    await page.getByRole("link", { name: "Abrir enlaces de campaña", exact: true }).click();
    await page.getByRole("heading", { name: "Enlaces de campaña", exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.goto(origin + CAMPAIGN_PAGE + "?lang=en");
    await page.setViewportSize({ width: 1440, height: 950 });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await page.getByText("No saved links yet.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Generate UTM" }).click();
    await page.getByRole("alert").filter({ hasText: "Source, medium and campaign are required." }).waitFor();
    await selectPlatformOption(page.getByRole("combobox", { name: "Channel preset" }), "newsletter");
    await selectPlatformOption(page.getByRole("combobox", { name: "Landing page" }), "/about");
    await page.getByLabel("Campaign", { exact: true }).fill("autumn-moves");
    await page.getByLabel("Placement label (optional)").fill("October button");
    await page.getByRole("button", { name: "Generate UTM" }).click();
    await page.getByText("Generated · not saved", { exact: true }).waitFor();
    const generatedUrl = await page.getByLabel("Campaign URL", { exact: true }).inputValue();
    assert.equal(new URL(generatedUrl).origin, CAMPAIGN_ORIGIN);
    assert.equal(new URL(generatedUrl).pathname, "/about");
    assert.equal(new URL(generatedUrl).searchParams.get("utm_content"), "october button");
    await page.getByRole("button", { name: "Copy link", exact: true }).click();
    await page.getByText("Link copied.", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), generatedUrl);
    await page.getByRole("textbox", { name: /^Private usage note/ }).first().fill("October newsletter — main button");
    await page.getByRole("button", { name: "Save link", exact: true }).click();
    await page.getByText("Saved to library", { exact: true }).waitFor();
    await page.reload();
    await page.getByText("October newsletter — main button", { exact: true }).waitFor();
    const filter = page.getByRole("textbox", { name: "Find by campaign, source or note" });
    await filter.fill("missing"); await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByText("No links match your search.", { exact: true }).waitFor();
    await filter.fill("main button"); await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByText("October newsletter — main button", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Clear search", exact: true }).click();
    await page.getByRole("button", { name: "Edit note", exact: true }).click();
    await page.getByRole("textbox", { name: /^Private usage note/ }).first().fill("Partner directory listing");
    await page.getByRole("button", { name: "Save note", exact: true }).click();
    await page.getByText("Partner directory listing", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Campaign URL", { exact: true }).inputValue(), generatedUrl);
    const externalForm = page.locator("form").filter({ has: page.getByRole("button", { name: "Register external link", exact: true }) });
    await externalForm.getByRole("textbox", { name: "Link name", exact: true }).fill("Reservation confirmation");
    await externalForm.getByRole("textbox", { name: "Partner", exact: true }).fill("U-Storage");
    await externalForm.getByRole("textbox", { name: "Placement", exact: true }).fill("Reservation page");
    await externalForm.getByRole("textbox", { name: "Exact full URL", exact: true }).fill(USTORAGE_CAMPAIGNS[0].url);
    await externalForm.getByRole("button", { name: "Register external link", exact: true }).click();
    await page.getByRole("heading", { name: "Reservation confirmation", exact: true }).waitFor();
    assert.equal(savedLink!.url, USTORAGE_CAMPAIGNS[0].url);
    await page.getByRole("button", { name: "Run report", exact: true }).click();
    await page.getByText("Synthetic cohort evidence", { exact: true }).waitFor();
    assert.equal(campaignReports.at(-1).touch, "first");
    await selectPlatformOption(page.getByRole("combobox", { name: "Attribution touch" }), "last");
    await Promise.all([page.waitForResponse(r => r.url().endsWith("/report")),
      page.getByRole("button", { name: "Run report", exact: true }).click()]);
    assert.equal(campaignReports.at(-1).touch, "last");
    assert.equal(await page.locator("tbody tr").count(), 1);
    await page.getByRole("main").getByRole("link", { name: "Website analytics", exact: true }).click();
    await page.getByRole("heading", { name: "Website analytics", exact: true }).waitFor();
    libraryUnavailable = true;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + CAMPAIGN_PAGE + "?lang=es");
    await page.getByRole("alert").filter({ hasText: "El almacenamiento de enlaces no está disponible." }).waitFor();
    await selectPlatformOption(page.getByRole("combobox", { name: "Canal predefinido" }), "social");
    await page.getByLabel("Campaña", { exact: true }).fill("mudanzas-otono");
    await page.getByRole("button", { name: "Generar UTM" }).click();
    assert.equal(await page.getByRole("button", { name: "Guardar enlace", exact: true }).isEnabled(), false);
    await page.getByRole("button", { name: "Copiar enlace", exact: true }).click();
    await page.getByText("Enlace copiado.", { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: "generated-artifacts/campaign-links-mobile.jpg", fullPage: true });
    libraryUnavailable = false;
    // Public tracking, including StrictMode's effect setup/cleanup and ordinary rerenders.
    const before = tracks.length;
    const fixtureLanding = new URL(generatedUrl);
    fixtureLanding.searchParams.set("tracking-fixture", "1");
    const freshTab = await browser.newContext();
    await freshTab.route("**/*", async route => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.origin !== origin) return route.abort();
      if (requestUrl.pathname !== "/api/track/pageview") return route.continue();
      const payload = route.request().postDataJSON();
      assert.equal(payload.utmSource, "newsletter"); assert.equal(payload.utmMedium, "email");
      assert.equal(payload.utmCampaign, "autumn-moves"); assert.equal(payload.utmContent, fixtureLanding.searchParams.get("utm_content") || undefined);
      assert.equal(payload.note, undefined);
      return route.fulfill({ json: { success: true } });
    });
    try {
      const landingPage = await freshTab.newPage();
      await Promise.all([landingPage.waitForResponse(r => r.url().includes("/api/track/pageview") && r.ok()),
        landingPage.goto(origin + fixtureLanding.pathname + fixtureLanding.search)]);
    } finally { await freshTab.close(); }
    await Promise.all([page.waitForRequest(r => r.url().includes("/api/track/pageview")),
      page.goto(origin + "/?tracking-fixture=1&utm_source=instagram&utm_medium=social&utm_campaign=launch")]);
    await page.getByRole("button", { name: "Rerender 0" }).click();
    await page.waitForTimeout(200);
    assert.equal(tracks.length, before+1);
    const first = tracks.at(-1)!;
    await page.evaluate(() => history.pushState(null, "", "/about"));
    await page.waitForTimeout(200);
    assert.equal(tracks.length, before+2); assert.equal(tracks.at(-1)!.utmSource, "instagram");
    assert.equal(tracks.at(-1)!.sessionId, first.sessionId);
    for (const path of ["/admin/dashboard", "/sign-in", "/pay/toku/secret", "/quote?token=secret"])
      await page.evaluate(path => history.pushState(null, "", path), path);
    await page.waitForTimeout(200); assert.equal(tracks.length, before+2);
    await context.addInitScript(() => {
      const privacy = new URLSearchParams(location.search).get("privacy");
      if (privacy === "dnt") Object.defineProperty(navigator, "doNotTrack", { value: "1", configurable: true });
      if (privacy === "gpc") Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
      if (privacy === "storage") Object.defineProperty(window, "sessionStorage", { get() { throw new DOMException("Denied", "SecurityError"); }, configurable: true });
    });
    for (const privacy of ["dnt", "gpc"]) {
      await page.goto(origin + `/?tracking-fixture=1&privacy=${privacy}`);
      await page.getByRole("button", { name: "Rerender 0" }).waitFor();
      await page.waitForTimeout(200); assert.equal(tracks.length, before+2);
    }
    await Promise.all([page.waitForResponse(r => r.url().includes("/api/track/pageview")),
      page.goto(origin + "/?tracking-fixture=1&privacy=storage")]);
    assert.equal(tracks.length, before+3);
    assert.ok(tracks.at(-1)!.sessionId);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Website fixture browser errors", errors);
    console.error("Website fixture body", await page.locator("body").innerText());
    throw error;
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true });
  }
});
