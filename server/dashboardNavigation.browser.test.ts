import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium, type Page } from "playwright";
import { build } from "vite";
import { ADMIN_WORKSPACE_DEFINITIONS, DEFAULT_ADMIN_WORKSPACE_LAYOUT, reconcileAdminWorkspaceLayout } from "../shared/adminWorkspaces";
import { fallbackAncillaryServices } from "../shared/ancillaryServices";
import { checkAncillaryFinancePage } from "./testSupport/ancillaryFinanceAssertions";
import { adminSidebarLinks } from "../client/src/lib/adminSidebar";
import { canSeeAdminLink } from "../shared/adminPageAccess";
import { checkDashboardScroll } from "./dashboardScrollAssertions";
import { operationsPartnerFixture, checkOperationsPartners } from "./testSupport/operationsPartnersBrowser";
import { sharedServiceFixture, checkSharedServices } from "./testSupport/sharedServicesBrowser";
import { checkMobileRoutes } from "./testSupport/mobileRouteAudit";
import { measureMobilePerformance } from "./testSupport/mobilePerformance";
import { navigateSalesSection } from "./testSupport/salesNavigation";
import { commercialOutcomeReport } from "../shared/commercialOutcome";
import { checkSalesLayout } from "./testSupport/salesLayoutAssertions";
import { checkBrowserTitles, titleQuoteFixture } from "./testSupport/browserTitleAssertions";

// Production-compiled actual App, routes, hooks and pages. Only the external
// provider and non-navigation widgets are synthetic; no application auth bypass.
const provider = `
import React, {useSyncExternalStore} from "react";
let state=JSON.parse(sessionStorage.getItem("fixture-provider")||"null")||{isLoaded:true,isSignedIn:true,sessionId:"fixture-session"};
const listeners=new Set();
window.fixtureSession=(next)=>{state={...state,...next};sessionStorage.setItem("fixture-provider",JSON.stringify(state));listeners.forEach(fn=>fn())};
export function useAuth(){return useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>state)}
export function useClerk(){return {signOut:async()=>window.fixtureSession({isSignedIn:false,sessionId:null}),openUserProfile:()=>{}}}
export function ClerkProvider({children}){return children}
export const SignIn=()=>React.createElement("div",{"data-testid":"fixture-sign-in"},"Synthetic sign in");
export const SignUp=SignIn, UserProfile=SignIn, AuthenticateWithRedirectCallback=SignIn;
export function useSignIn(){return {isLoaded:true}}
export function publishableKeyFromHost(){return "pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ"}
`;

const company = (id: string) => ({ company: { id, companyName: `Synthetic ${id}`, partnerStatus: "approved" },
  membership: { id, role: "owner", status: "active" }, permissions: ["*"] });
const baseline = process.env.NAV_BASELINE === "1";
const partnersOnly = process.env.NAV_PARTNERS_ONLY === "1";
const moversOnly = process.env.NAV_MOVERS_ONLY === "1";
const servicesOnly = process.env.NAV_SERVICES_ONLY === "1";
const salesOnly = process.env.NAV_SALES_ONLY === "1";
const titlesOnly = process.env.NAV_TITLES_ONLY === "1";
const scrollOnly = process.env.NAV_SCROLL_ONLY === "1";
const mobileAudit = process.env.NAV_MOBILE_AUDIT === "1";
const baselineRef = process.env.NAV_BASELINE_REF || "0f215d31b557c8200e67a0a58a49c3c1f5774006";
// Unlike NAV_BASELINE, this compares only the auth hook while retaining every
// current assertion. Useful for separating identity changes from stale fixtures.
const authSourceRef = process.env.NAV_AUTH_SOURCE_REF;

test("production dashboard navigation fixture", { timeout: mobileAudit ? 900_000 : 300_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "dashboard-navigation-"));
  const output = path.join(directory, "dist");
  await build({
    mode: "production", cacheDir: path.join(directory, "cache"),
    esbuild: { jsxDev: false },
    define: {
      // The isolated runner keeps NODE_ENV=test for database safety. Compile
      // production React explicitly without changing the runner environment.
      "process.env.NODE_ENV": JSON.stringify("production"),
      "import.meta.env.VITE_CLERK_PUBLISHABLE_KEY": JSON.stringify("pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ"),
    },
    plugins: [{
      name: "synthetic-navigation-provider", enforce: "pre",
      transform(code, id) {
        if ((mobileAudit || process.env.NAV_MOBILE_PUBLIC === "1") && id.endsWith("/lib/i18n.ts"))
          return code.replace('lng: "es",', `lng: "${process.env.MOBILE_AUDIT_LANGUAGE === "en" ? "en" : "es"}",`);
      },
      resolveId(source) { if (source.startsWith("@clerk/react")) return "\0synthetic-clerk"; },
      load(id) {
        if (authSourceRef && id.endsWith("/client/src/hooks/useAuth.tsx"))
          return execFileSync("git", ["show", `${authSourceRef}:client/src/hooks/useAuth.tsx`], { encoding: "utf8" });
        if (baseline && [
          "/client/src/App.tsx", "/client/src/components/layout/DashboardLayout.tsx",
          "/client/src/contexts/PartnerCompanyContext.tsx", "/client/src/hooks/useAuth.tsx", "/client/src/lib/queryClient.ts",
        ].some(file => id.endsWith(file))) {
          return execFileSync("git", ["show", `${baselineRef}:${path.relative(process.cwd(), id)}`], { encoding: "utf8" });
        }
        if (id === "\0synthetic-clerk") return provider;
        if (/\/(ClaraFloatingChat|AnalyticsScripts)\.tsx$/.test(id)) {
          const name = path.basename(id, ".tsx");
          return `export function ${name}(){return null}`;
        }
        if (id.endsWith("/hooks/usePageTracking.ts")) return "export function usePageTracking(){}";
      },
    }],
    build: { outDir: output, emptyOutDir: true, sourcemap: false }, logLevel: "error",
  });
  const app = express();
  app.use(express.static(output));
  app.use((_req, res) => res.sendFile(path.join(output, "index.html")));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const results: unknown[] = [];
  const failures: string[] = [];
  try {
    const defaultAudiences: Array<"client" | "mover" | "admin" | "restricted" | "public"> = titlesOnly ? ["public", "client", "mover", "restricted"] : salesOnly ? ["admin", "restricted"] : process.env.NAV_MOBILE_PUBLIC === "1" ? ["public"] : process.env.NAV_MOBILE_PERF === "1" ? ["client", "admin"] : moversOnly ? ["mover"] : partnersOnly || servicesOnly ? ["admin"] : ["client", "mover", "admin", "restricted"];
    const audiences = defaultAudiences.filter(role => !process.env.MOBILE_AUDIT_ROLES || process.env.MOBILE_AUDIT_ROLES.split(",").includes(role));
    for (const role of audiences) {
      const context = await browser.newContext({ viewport: { width: 1365, height: 768 } });
      if (role === "public") await context.addInitScript(() => sessionStorage.setItem("fixture-provider", JSON.stringify({ isLoaded: true, isSignedIn: false, sessionId: null })));
      const counts: Record<string, number> = {};
      let activeCompany = "a";
      let identityPermissions = role === "restricted" ? ["module:quotes"] : ["*"];
      let operatorPermissions: string[] | undefined;
      let workspaceLayout = DEFAULT_ADMIN_WORKSPACE_LAYOUT;
      const catalogItems = fallbackAncillaryServices();
      const catalogWrites: any[] = [];
      const partnersFixture = operationsPartnerFixture();
      let identityStatus = 200;
      let failedApi = "";
      let slowApi = "";
      let slowChunk = "";
      let failedChunk = "";
      let releaseOldCompany: (() => void) | undefined;
      let holdOldCompany = false;
      const network: { path: string; ms: number; status: number }[] = [];
      let expectedChunkFailure = false;
      const user = { id: `synthetic-${role}`, email: `${role}@example.test`, fullName: `Synthetic ${role}`,
        roles: (role === "admin" ? ["admin", "client", "mover"] : [role === "restricted" ? "admin" : role]).map(role => ({ role })), platformRoles: role === "admin" ? ["super_admin"] : [],
        effectivePermissions: identityPermissions,
        availablePlatformRoles: role === "admin" ? [{ slug: "full", name: "Full" }, { slug: "sales", name: "Sales only" }] : [],
        activePlatformRole: "full",
      };
      await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort(); // No external services.
        if (slowChunk && url.pathname.includes(slowChunk) && url.pathname.endsWith(".js")) await new Promise(resolve => setTimeout(resolve, 800));
        if (failedChunk && url.pathname.includes(failedChunk) && url.pathname.endsWith(".js")) return route.fulfill({ status: 503, body: "Synthetic chunk unavailable" });
        if (!url.pathname.startsWith("/api/")) return route.continue();
        if (url.pathname === "/api/platform-policy/stream") return route.fulfill({
          contentType: "text/event-stream", body: ": synthetic navigation transport\n\n",
        });
        const p = url.pathname;
        const requestStarted = performance.now();
        const requestCompany = route.request().headers()["x-partner-company"] || activeCompany;
        const failureStatus = p === "/api/impersonate/current" && identityStatus !== 200
          ? identityStatus : p === failedApi ? 503 : undefined;
        counts[p] = (counts[p] || 0) + 1;
        if (p === slowApi) await new Promise(resolve => setTimeout(resolve, 800));
        if (failureStatus) {
          const status = failureStatus;
          // Model an ambiguous failure: the selection committed but the
          // response failed. The UI must wait for an authoritative reread.
          if (p === "/api/partner/companies/active") activeCompany = route.request().postDataJSON().companyId;
          network.push({ path: p, ms: performance.now() - requestStarted, status });
          return route.fulfill({ status, json: { code: "IDENTITY_BRIDGE_UNAVAILABLE", message: "Synthetic unavailable" } });
        }
        let data: unknown = {};
        const partnerResponse = partnersFixture.handle(p, route.request().method(), route.request().method() === "PUT" ? route.request().postDataJSON() : undefined);
        if (partnerResponse !== undefined) data = partnerResponse;
        else if (p === "/api/impersonate/current") data = {
          user: role === "public" ? null : { ...user, effectivePermissions: identityPermissions },
          isImpersonated: operatorPermissions !== undefined,
          ...(operatorPermissions ? { operatorAccess: { platformRoles: ["commercial"], activePlatformRole: "commercial", effectivePermissions: operatorPermissions } } : {}),
        };
        else if (p === "/api/partner/companies") data = { companies: [company("a"), company("b")], activeCompanyId: requestCompany };
        else if (p === "/api/partner/companies/active") { activeCompany = route.request().postDataJSON().companyId; data = { ok: true }; }
        else if (p === "/api/partner/company") data = { ...company(requestCompany), company: { ...company(requestCompany).company, description: "" } };
        else if (p === "/api/partner/services") data = { jobs: [], counts: { active: 0, history: 0 } };
        else if (p === "/api/partner/company/team") data = { members: [], personnel: [], commitments: [] };
        else if (p === "/api/client/dashboard") data = { user, quotes: [], stats: { pendingQuotes: 0, activeQuotes: 0, completedQuotes: 0, totalQuotes: 0 } };
        else if (p === "/api/client/quotes" || p === "/api/admin/quotes") data = { quotes: [] };
        else if (p === "/api/client/companies") data = { companies: [], activeCompanyId: null };
        else if (p === "/api/partner/sourcing/bidding") data = { invitations: [] };
        else if (p === "/api/partner/sourcing/proposals") data = { proposals: [] };
        else if (p === "/api/admin/workspace-layout") data = { layout: reconcileAdminWorkspaceLayout(workspaceLayout) };
        else if (p === "/api/admin/services") data = { services: [sharedServiceFixture] };
        else if (p === "/api/admin/services/shared-service") data = { service: sharedServiceFixture, checklist: sharedServiceFixture.checklist, timeline: sharedServiceFixture.timeline };
        else if (p === "/api/admin/services/shared-service/partner-workspace") data = {
          id: "shared-service", folio: "SYN-2048", assignmentId: "synthetic-assignment", companyId: "a",
          version: "synthetic-version", stage: "preparing", rawStage: "scheduled", compatibility: "unreviewed",
          terminal: false, timezone: "America/Mexico_City", route: { from: "Roma Norte", to: "Coyoacán" },
          vehicles: [], personnel: [], checks: [], events: [],
          scope: { inventory: [], storage: {}, access: {}, ancillaries: [], instructions: null, exception: null },
        };
        else if (p === "/api/admin/addons" && route.request().method() === "GET") data = { addOns: catalogItems, ready: true };
        else if (p.startsWith("/api/admin/addons/") && route.request().method() === "PATCH") {
          const body = route.request().postDataJSON();
          catalogWrites.push(body);
          const index = catalogItems.findIndex(item => p.endsWith(`/${item.id}`));
          assert.ok(index >= 0);
          catalogItems[index] = { ...catalogItems[index], ...body, version: catalogItems[index].version + 1 };
          data = { addOn: catalogItems[index] };
        }
        else if (titlesOnly && p === "/api/admin/quotes/title-fixture") data = { quote: titleQuoteFixture };
        else if (titlesOnly && p === "/api/admin/quotes/title-fixture/commercial") data = { stage: "submitted_new" };
        else if (titlesOnly && p.endsWith("/documents")) data = { documents: [] };
        else if (titlesOnly && p.endsWith("/attachments")) data = { attachments: [] };
        else if (titlesOnly && p.endsWith("/timeline")) data = { events: [], sources: {} };
        else if (p === "/api/admin/quotes/viewing-access") data = { canManage: !titlesOnly };
        else if (p === "/api/admin/quotes/sales-attribution") data = { mine: [], unknown: [], scope: "all_available_history" };
        else if (p === "/api/admin/quotes/my-sales-results") data = commercialOutcomeReport({
          quotes: [], services: [], completions: [], offers: [], receipts: [], cancellations: [], refunds: [], financeEvents: [],
        });
        else if (p === "/api/admin/assisted-quotes/drafts") data = { drafts: [] };
        else if (p === "/api/admin/assisted-quotes/metrics") data = { submittedCount: 0, firstFollowUpCount: 0 };
        else if (p === "/api/admin/quotes/eligible-owners") data = { teamMembers: [] };
        else if (p === "/api/admin/active-platform-role") {
          identityPermissions = route.request().postDataJSON().role === "full" ? ["*"] : ["module:quotes"];
          data = { effectivePermissions: identityPermissions };
        }
        else if (p === "/api/admin/platform-roles") data = { roles: [], availableModules: [] };
        else if (p === "/api/admin/analytics") data = { quotesOverTime: [], usersOverTime: [], quotesByStatus: [], partnerLeads: [], utmSources: [], utmCampaigns: [], landingPages: [], ratingsOverTime: [], ratingDistribution: [], topRatedPartners: [], sentimentBreakdown: [], totalRatings: 0, averagePlatformRating: 0, movesCompleted: 0, totalRevenue: 0, averageQuoteValue: 0, conversionRate: 0, totalQuotes: 0, totalUsers: 0, totalPartners: 0 };
        else if (p === "/api/admin/analytics/quote-funnel") data = { asOf: "2026-10-22T12:00:00Z", submitted: 0, historical: 0, draftsExcluded: 0, unknownConfirmation: 0, stages: [], times: [], revenue: [], owners: [], sources: [], ownerOptions: [], closures: [], opportunities: [], disclosures: [] };
        else if (p === "/api/admin/analytics/marketing") data = null;
        else if (p === "/api/admin/db/tables") data = { tables: [] };
        else if (p.endsWith("/metadata")) data = { metadata: { name: "users", columns: [], foreignKeys: [] } };
        else if (p.endsWith("/rows")) data = { rows: [], total: 0 };
        else if (p === "/api/admin/email-logs") data = { logs: [], total: 0 };
        else if (p === "/api/admin/email-stats") data = { totalSent: 0, totalFailed: 0, totalPending: 0 };
        else if (p === "/api/admin/stripe/profiles") data = [];
        else if (p === "/api/admin/toku/config") data = { dryRun: true, blockedReason: "migration_paused", methods: [], deliveryChannels: [], cfdiEnabled: false };
        else if (p === "/api/admin/toku/overview") data = { gross: "0", refunds: "0", chargebacks: "0", net: "0", averageTicket: "0", paidLinks: 0, pendingLinks: 0, expiredLinks: 0, approvalRate: 0, failureRate: 0, attempts: 0, series: [], methods: [], failures: [] };
        else if (p.startsWith("/api/admin/toku/")) data = { items: [], total: 0, reconciliation: [], operations: [] };
        else if (p === "/api/features") data = { outboundPaused: true, features: Object.fromEntries(["payments", "email", "whatsapp", "crm", "audio"].map(key => [key, { available: false, state: "turned_off", reason: "outbound_paused" }])) };
        else if (p === "/api/admin/service-readiness") data = { outboundPaused: true, services: {} };
        else if (p === "/api/partner/dispatch/personnel") {
          if (holdOldCompany && requestCompany === "a") await new Promise<void>(resolve => { releaseOldCompany = resolve; });
          data = [{ id: `crew-${requestCompany}`, name: `Crew ${requestCompany}`, role: "driver", identityKind: "individual", isActive: true }];
        }
        else if (p === "/api/partner/dispatch/calendar") data = { schedules: [], exceptions: [], assignments: [] };
        else if (/email-senders|email-templates|email-triggers|email-event-types|email-campaigns|whatsapp\/conversations|whatsapp\/agents|ai-models|timezones|blog\/posts|inventory-items|inventory-rooms|preset-inventories|sample-inventories|category-keywords|room-keywords|countries|pricing-templates|cities|services$|branches|pricing-rules/.test(p)) data = [];
        else if (p.endsWith("/unread-count")) data = { count: 2 };
        else if (/activity-logs/.test(p)) data = { logs: [], total: 0 };
        else if (/\/roles\/.*\/users/.test(p)) data = { users: [] };
        else if (/members/.test(p)) data = { members: [], memberships: [] };
        else if (/workflow-statuses|addresses|dispatch\/|document-types|document-vehicles|documents|ratings|invitations|bids|inventory-categories|truck-types/.test(p)) data = [];
        network.push({ path: p, ms: performance.now() - requestStarted, status: 200 });
        await route.fulfill({ json: data }).catch(error => {
          // Abort is expected only for requests deliberately retired by a context change.
          if (!route.request().failure() && !holdOldCompany) throw error;
        });
      });
      const page = await context.newPage();
      if (!baseline) results.push({ role, network });
      const errors: string[] = [];
      page.on("pageerror", e => { errors.push(e.message); console.error(role, e.message); });
      page.on("console", message => {
        if (message.type() === "error" && !message.text().startsWith("Failed to load resource")
          && !(expectedChunkFailure && /Failed to fetch dynamically imported module|Importing a module script failed/.test(message.text()))) errors.push(message.text());
      });
      if (titlesOnly) {
        await checkBrowserTitles(page, origin, role);
        assert.deepEqual(errors, [], `${role} title application exceptions`);
        results.push({ role, browserTitles: "passed" });
        await context.close();
        continue;
      }
      if (salesOnly) {
        await checkSalesLayout(page, origin, role);
        for (const width of [1920, 1365, 390, 320]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(origin + "/admin/dashboard/quotes");
          for (const spanish of [true, false]) {
            if (!spanish) await page.getByRole("button", { name: "Toggle Language" }).click();
            for (const [section, name] of [
              ["commercial-overview", spanish ? "Resumen comercial" : "Commercial overview"],
              ["assisted-sales", spanish ? "Venta asistida" : "Assisted sales"],
              ["quotes", spanish ? "Cotizaciones" : "Quotes"],
              ["quote-stages", spanish ? "Etapas de cotización" : "Quote stages"],
            ] as const) {
               const collectionPaths = ["/api/admin/quotes", "/api/admin/assisted-quotes/drafts", "/api/admin/quotes/drafts/discard-capability"];
               const beforeSection = collectionPaths.map(path => counts[path] || 0);
              await navigateSalesSection(page, section);
              await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
              try {
                await page.waitForFunction(() => document.activeElement?.tagName === "H1", undefined, { timeout: 3000 });
              } catch {
                assert.fail(`${role}/${width}/${name}: destination focus is ${await page.evaluate(() => document.activeElement?.outerHTML)}`);
              }
              assert.equal(await page.getByRole("tablist").count(), 0);
              assert.equal(await page.locator(`nav a[href="/admin/dashboard/${section}"][aria-current="page"]`).count(), 1);
              assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
              if (width < 1024) assert.equal(await page.getByRole("dialog").count(), 0, "navigation closes the mobile drawer");
               if (section === "assisted-sales") {
                 assert.deepEqual(collectionPaths.map(path => counts[path] || 0), beforeSection, "creation entry mounts no collection or discard checks");
                 assert.equal(await page.locator("[data-testid^=assisted-draft-], [data-testid^=partial-draft-]").count(), 0);
                 await page.getByRole("button", { name: spanish ? "Nueva venta asistida" : "New assisted sale", exact: true }).click();
                 await page.getByRole("heading", { name: spanish ? "Crear cotización asistida" : "Create assisted quote", exact: true }).waitFor();
                 const captureBounds = await page.getByRole("heading", { name: spanish ? "Crear cotización asistida" : "Create assisted quote", exact: true }).locator("xpath=../..").boundingBox();
                 const shellBounds = await page.locator(".sales-dashboard-shell").boundingBox();
                 assert.ok(captureBounds && shellBounds && Math.abs(captureBounds.x - shellBounds.x) <= 1 &&
                   Math.abs(captureBounds.width - shellBounds.width) <= 1, `${width}: capture uses the full visible Sales width`);
                 assert.equal(await page.locator('nav a[href="/admin/dashboard/assisted-sales"][aria-current="page"]').count(), 1);
                 await navigateSalesSection(page, "quote-stages");
                 await page.getByRole("heading", { level: 1, name: spanish ? "Etapas de cotización" : "Quote stages", exact: true }).waitFor();
                 await page.goBack();
                 await page.getByRole("heading", { name: spanish ? "Crear cotización asistida" : "Create assisted quote", exact: true }).waitFor();
                 await page.getByRole("button", { name: spanish ? "Volver" : "Back", exact: true }).click();
                 await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
                 assert.equal(new URL(page.url()).pathname, "/admin/dashboard/assisted-sales");
               }
            }
          }
          await page.reload();
          await page.getByRole("heading", { name: "Etapas de cotización", level: 1, exact: true }).waitFor();
          await page.goBack();
          await page.getByRole("heading", { name: "Cotizaciones", level: 1, exact: true }).waitFor();
          await page.goForward();
          await page.getByRole("heading", { name: "Etapas de cotización", level: 1, exact: true }).waitFor();
        }
        await page.goto(origin + "/admin/dashboard/commercial-overview");
        await page.getByRole("heading", { level: 1, name: /^(Resumen comercial|Commercial overview)$/ }).waitFor();
        await page.reload();
        await page.getByRole("heading", { level: 1, name: /^(Resumen comercial|Commercial overview)$/ }).waitFor();
        await page.waitForFunction(() => document.activeElement?.tagName === "H1");
        assert.equal(await page.locator('nav a[href="/admin/dashboard/commercial-overview"][aria-current="page"]').count(), 1);
        identityPermissions = ["*"];
        operatorPermissions = ["module:payments"];
        const previousReads = counts["/api/admin/quotes"] || 0;
        const reportPaths = ["/api/admin/quotes/sales-attribution", "/api/admin/quotes/my-sales-results", "/api/admin/assisted-quotes/metrics"];
        const previousReportReads = reportPaths.map(path => counts[path] || 0);
        await page.evaluate(() => (window as any).fixtureSession({ sessionId: "denied-operator-session" }));
        await page.getByRole("alert").filter({ hasText: /Access denied/ }).waitFor();
        assert.equal(await page.getByRole("heading", { level: 1 }).count(), 0, "a session/context change retires mounted sales content");
        for (const section of ["commercial-overview", "assisted-sales", "quotes", "quote-stages"]) {
          await page.goto(origin + "/admin/dashboard/" + section);
          await page.getByRole("alert").filter({ hasText: /Access denied/ }).waitFor();
          assert.equal(await page.locator("aside nav").count(), 0);
        }
        assert.equal(counts["/api/admin/quotes"] || 0, previousReads, "impersonated account grants cannot authorize operator reads");
        assert.deepEqual(reportPaths.map(path => counts[path] || 0), previousReportReads, "denied overview routes do not mount reporting queries");
        assert.deepEqual(errors, [], `${role} sales application exceptions`);
        results.push({ role, salesChecks: "passed" });
        await context.close();
        continue;
      }
      if (process.env.NAV_MOBILE_PERF === "1") {
        await measureMobilePerformance(page, origin, role);
        await context.close();
        continue;
      }
      if (role === "public") {
        await checkMobileRoutes(page, origin, role, ["/", "/quote", "/quote-access", "/mudanza/reserva", "/about", "/blog",
          "/mover", "/mover/onboarding", "/staff-access", "/admin-invitation", "/mover/invitations/synthetic",
          "/accept-company-invitation/synthetic", "/pay/toku/synthetic", "/embed/u-storage", "/QR", "/sign-in", "/sign-up"]);
        assert.deepEqual(errors, [], "public mobile route exceptions");
        await context.close();
        continue;
      }
      if (partnersOnly) {
        await checkOperationsPartners(page, origin, partnersFixture);
        assert.deepEqual(errors, [], "partner management application exceptions");
        await context.close();
        continue;
      }
      if (servicesOnly) {
        await checkSharedServices(page, origin, (permissions, layout) => {
          identityPermissions = permissions;
          workspaceLayout = layout;
        });
        identityPermissions = ["*"];
        await page.goto(origin + "/admin/dashboard/services/shared-service?workspace=admin-customer-care&space=activity");
        await page.getByText("Shared historical timeline", { exact: true }).waitFor();
        identityPermissions = [];
        await page.evaluate(() => (window as any).fixtureSession({ sessionId: "replacement-service-session" }));
        await page.getByRole("heading", { name: /No sections available|No hay secciones disponibles/ }).waitFor();
        assert.equal(await page.getByText("Shared historical timeline", { exact: true }).count(), 0, "account change retires previous service data");
        await page.evaluate(() => (window as any).fixtureSession({ isSignedIn: false, sessionId: null }));
        await page.waitForURL(origin + "/");
        assert.equal(await page.locator("aside").count(), 0);
        assert.deepEqual(errors, [], "shared services application exceptions");
        results.push({ sharedServices: "passed", authorizationContextRetirement: "passed" });
        await context.close();
        continue;
      }
      const base = role === "mover" ? "/mover/dashboard" : role === "client" ? "/dashboard" : "/admin/dashboard";
      const entry = role === "restricted" ? base + "/quotes" : base;
      const start = performance.now();
      await page.goto(origin + entry);
      await page.locator("aside nav").waitFor();
      await page.waitForTimeout(300);
      const coldMs = performance.now() - start;
      if (mobileAudit) {
        const routes = role === "admin" || role === "restricted"
          ? [...new Set(ADMIN_WORKSPACE_DEFINITIONS.flatMap(workspace => workspace.routes)
            .filter(href => adminSidebarLinks.some(link => link.href === href && canSeeAdminLink(link, identityPermissions))))]
          : await page.locator("aside nav a").evaluateAll(links => links.map(link => link.getAttribute("href")!));
        if (role === "client") routes.push("/dashboard/new-quote");
        if (role === "admin") routes.push("/admin/dashboard/quotes/assisted", "/admin/dashboard/services/shared-service");
        const auditRoutes = role === "admin" && process.env.MOBILE_AUDIT_ROUTES ? process.env.MOBILE_AUDIT_ROUTES.split(",") : routes;
        await checkMobileRoutes(page, origin, role, auditRoutes);
        assert.deepEqual(errors, [], `${role} mobile route application exceptions`);
        await context.close();
        continue;
      }
      if (scrollOnly) {
        await checkDashboardScroll(page, role);
        await checkMobile(page);
        assert.deepEqual(errors, [], `${role} scroll application exceptions`);
        results.push({ role, fixedHeaderScrolling: "passed", mobileNavigation: "passed" });
        await context.close();
        continue;
      }
      await page.evaluate(() => {
        (window as any).__shell = document.querySelector("header");
        (window as any).__sidebar = document.querySelector("aside nav");
        (window as any).__doc = document;
        (window as any).__shifts = 0;
        new PerformanceObserver(list => { for (const e of list.getEntries()) (window as any).__shifts += (e as any).value || 0; }).observe({type:"layout-shift",buffered:false});
      });
      const destination = role === "client" ? base + "/quotes" : role === "mover" ? base + "/jobs" : role === "restricted" ? base + "/quotes" : base + "/activity";
      const coldNav = await measure(page, destination);
      const warmBack = await measure(page, entry);
      const warmNav = await measure(page, destination);
      const lifetime = await page.evaluate(() => ({
        shellRetained: (window as any).__shell === document.querySelector("header"),
        sidebarRetained: (window as any).__sidebar === document.querySelector("aside nav"),
        documentRetained: (window as any).__doc === document,
        layoutShift: (window as any).__shifts,
      }));
      results.push({ role, coldMs, coldNav, warmBack, warmNav, ...lifetime, counts: { ...counts }, errors });
      if (!baseline) {
        assert.equal(lifetime.shellRetained, true, `${role} header`);
        assert.equal(lifetime.sidebarRetained, true, `${role} sidebar`);
        assert.equal(lifetime.documentRetained, true, `${role} document`);
        // Personal workspace owns a separate data cache (also present in the
        // unmodified baseline), so its overview performs one extra identity read.
        assert.equal(counts["/api/impersonate/current"], role === "client" ? 2 : 1, `${role} identity fetch count`);
        if (role === "mover") assert.equal(counts["/api/partner/companies"], 2,
          "Initial selection is followed by an explicitly company-scoped verification");
        await page.goBack();
        await page.waitForURL(url => url.pathname === entry);
        await page.goForward();
        await page.waitForURL(url => url.pathname === destination);
        await checkStableControls(page, destination);
        await checkDashboardScroll(page, role);
        // Exercise every section shown by the canonical navigation catalog.
        const visibleLinks: string[] = [];
        if (role === "admin" || role === "restricted") {
          for (const workspace of ADMIN_WORKSPACE_DEFINITIONS) {
            const permittedRoutes = workspace.routes.filter(href => adminSidebarLinks.some(link => link.href === href && canSeeAdminLink(link, identityPermissions)));
            if (!permittedRoutes.length) continue;
            const picker = page.locator("aside").getByText(/^(Espacio de trabajo|Workspace)$/).locator("..").getByRole("button");
            await picker.click();
            await page.getByRole("menuitem", { name: new RegExp(`^(${workspace.label.en}|${workspace.label.es})`) }).click();
            for (const href of permittedRoutes) {
              await measure(page, href);
              await page.waitForTimeout(150);
              visibleLinks.push(href);
              assert.equal(await page.getByRole("alert").filter({ hasText: /couldn't open|No pudimos abrir/ }).count(), 0, href);
            }
          }
        } else {
          const hrefs = await page.locator("aside nav a").evaluateAll(links => links.map(link => link.getAttribute("href")!));
          for (const href of hrefs) {
            await measure(page, href);
            await page.waitForTimeout(150);
            visibleLinks.push(href);
            assert.equal(await page.getByRole("alert").filter({ hasText: /couldn't open|No pudimos abrir/ }).count(), 0, href);
          }
        }
        results.push({ role, exercisedLinks: visibleLinks });
        console.info(`${role}: all ${visibleLinks.length} section links passed; starting failure checks`);
        await checkMobile(page);
        // Client workspace deliberately canonicalizes its selection URL. Check
        // that supported scope, not an unrelated query parameter it removes.
        const directQuery = role === "client" ? "?workspace=personal" : "?navigation-fixture=direct";
        await page.goto(origin + entry + directQuery);
        await page.locator("aside nav").waitFor();
        await page.reload();
        await page.locator("aside nav").waitFor();
        assert.equal(new URL(page.url()).searchParams.get(role === "client" ? "workspace" : "navigation-fixture"),
          role === "client" ? "personal" : "direct");
        if (role === "mover") assert.equal(new URL(page.url()).searchParams.get("partnerCompany"), "a");

        const api = role === "client" ? "/api/client/quotes" : role === "mover" ? "/api/partner/dispatch/assignments" : "/api/admin/quotes";
        const trafficPage = role === "mover" ? base + "/jobs" : base + "/quotes";
        slowApi = api;
        const delayedStart = performance.now();
        const delayedResponse = page.waitForResponse(response => new URL(response.url()).pathname === api);
        await page.goto(origin + entry);
        await page.locator("aside nav").waitFor();
        const shell = await page.locator("header").first().elementHandle();
        if (entry !== trafficPage) await measure(page, trafficPage, false);
        await page.waitForTimeout(100);
        assert.equal(await shell!.evaluate(el => el.isConnected), true);
        await delayedResponse;
        await waitForContent(page);
        results.push({ role, delayedApiCompletionMs: performance.now() - delayedStart, api });
        slowApi = "";
        failedApi = api;
        await page.reload();
        await page.getByRole("button", { name: /Retry|Reintentar|Try again/ }).first().waitFor();
        assert.equal(await page.locator("header").first().isVisible(), true);
        failedApi = "";
        await page.getByRole("button", { name: /Retry|Reintentar|Try again/ }).first().click();
        await page.getByRole("button", { name: /Retry|Reintentar|Try again/ }).first().waitFor({ state: "hidden", timeout: 5000 }).catch(async error => {
          console.error("Retry failed", { role, api, body: await page.locator("main").innerText(), network: network.slice(-12), errors });
          throw error;
        });

        if (role !== "restricted") {
          slowChunk = role === "client" ? "ClientSaved-" : role === "mover" ? "MoverFleet-" : "AdminAnalytics-";
          const heavyPath = role === "client" ? base + "/saved" : role === "mover" ? base + "/fleet" : base + "/analytics";
          await page.goto(origin + entry);
          await page.locator("aside nav").waitFor();
          const header = await page.locator("header").first().elementHandle();
          await measure(page, heavyPath, false);
          await page.getByRole("status").filter({ hasText: /Loading section|Cargando sección/ }).waitFor();
          assert.equal(await header!.evaluate(el => el.isConnected), true);
          await waitForContent(page);
          slowChunk = "";
          failedChunk = role === "client" ? "ClientSaved-" : role === "mover" ? "MoverFleet-" : "AdminAnalytics-";
          expectedChunkFailure = true;
          await page.goto(origin + entry);
          await page.locator("aside nav").waitFor();
          await measure(page, heavyPath, false);
          await page.getByRole("alert").filter({ hasText: /couldn't open|No pudimos abrir/ }).waitFor();
          assert.equal(await page.locator("aside nav").isVisible(), true);
          await measure(page, entry);
          assert.equal(await page.getByRole("alert").filter({ hasText: /couldn't open|No pudimos abrir/ }).count(), 0);
          failedChunk = ""; expectedChunkFailure = false;
        }
        if (role === "mover") {
          holdOldCompany = true;
          await page.goto(origin + base + "/drivers");
          await page.locator("aside nav").waitFor();
          for (let attempt = 0; attempt < 100 && !releaseOldCompany; attempt++) await page.waitForTimeout(20);
          assert.ok(releaseOldCompany, "old company request is held");
          const header = await page.locator("header").first().elementHandle();
          await page.getByTestId("mover-company").click();
          await page.locator('[role=menuitemradio][data-company-id="b"]').click();
          await page.getByText("Crew b", { exact: true }).first().waitFor();
          releaseOldCompany?.();
          await page.waitForTimeout(200);
          assert.equal(await page.getByText("Crew a", { exact: true }).count(), 0);
          assert.equal(await header!.evaluate(el => el.isConnected), true);
          holdOldCompany = false;
          failedApi = "/api/partner/companies/active";
          slowApi = "/api/partner/companies";
          await Promise.all([
            page.waitForResponse(response => new URL(response.url()).pathname === failedApi && response.status() === 503),
            (async () => {
              await page.getByTestId("mover-company").click();
              await page.locator('[role=menuitemradio][data-company-id="a"]').click();
            })(),
          ]);
          failedApi = "";
          await page.getByRole("status").filter({ hasText: /Loading section|Cargando sección/ }).waitFor();
          assert.equal(await page.getByText("Crew b", { exact: true }).count(), 0);
          await page.getByText("Crew b", { exact: true }).first().waitFor();
          assert.equal(await page.getByTestId("mover-company").getAttribute("data-selected"), "b",
            "A failed session selection cannot change this tab's explicit company context");
          assert.equal(await header!.evaluate(el => el.isConnected), true);
          slowApi = "";
        }
        if (role === "admin") {
          await checkSharedServices(page, origin, (permissions, layout) => {
            identityPermissions = permissions;
            workspaceLayout = layout;
          });
          await checkOperationsPartners(page, origin, partnersFixture);
          await checkAncillaryFinancePage(page, origin, catalogItems, catalogWrites, counts, (permissions, layout) => {
            identityPermissions = permissions;
            workspaceLayout = layout;
          });
          identityPermissions = ["*"];
          workspaceLayout = DEFAULT_ADMIN_WORKSPACE_LAYOUT;
          await page.goto(origin + base + "/roles/new");
          await page.locator("#role-name").fill("Unsaved synthetic role");
          await page.locator("main").evaluate(el => { el.style.minHeight = "3000px"; });
          await page.evaluate(() => window.scrollTo(0, 1000));
          assert.ok(await page.evaluate(() => window.scrollY >= 999));
          await page.locator(`aside a[href="${base}/usuarios"]`).click();
          await page.getByRole("alertdialog").waitFor();
          assert.equal(await page.getByRole("alertdialog").evaluate(el => {
            const box = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          }), true, "unsaved dialog layers above scrolled dashboard");
          assert.equal(await page.locator("header").first().evaluate(el => el.contains(document.elementFromPoint(innerWidth - 20, 32))), false, "modal overlay covers header");
          await page.getByRole("button", { name: /Seguir editando|Keep editing/ }).click();
          assert.equal(new URL(page.url()).pathname, base + "/roles/new");
          assert.equal(await page.locator("#role-name").inputValue(), "Unsaved synthetic role");
          await page.locator(`aside a[href="${base}/usuarios"]`).click();
          await page.getByRole("button", { name: /Descartar y salir|Discard and leave/ }).click();
          await page.waitForURL(url => url.pathname === base + "/usuarios");
          await page.locator("main").evaluate(el => { el.style.minHeight = ""; });
          for (const [legacy, query] of [["users", "tab=users"], ["admins", "profile=admin"]]) {
            await page.goto(origin + base + "/" + legacy);
            await page.waitForURL(url => url.pathname === base + "/usuarios" && url.search.includes(query));
            await page.getByRole("tab", { name: /^(Usuarios|Users)$/ }).waitFor();
            assert.equal(await page.getByRole("tab", { name: /^(Usuarios|Users)$/ }).getAttribute("aria-selected"), "true");
            assert.equal(await page.getByRole("combobox", { name: /^(Profile|Perfil)$/ }).count(), 1);
          }
          await page.goto(origin + base);
          await page.locator("aside").getByRole("button", { name: /^ADMIN$/ }).click();
          await page.getByRole("menuitem", { name: /^(CLIENTE|CLIENT)$/ }).click();
          await page.waitForURL(url => url.pathname === "/dashboard");
          await page.locator("aside").getByRole("button", { name: /^(CLIENTE|CLIENT)$/ }).click();
          await page.getByRole("menuitem", { name: /^ADMIN$/ }).click();
          await page.waitForURL(url => url.pathname === base);
          const stableHeader = await page.locator("header").first().elementHandle();
          await page.locator("header").getByRole("button", { name: "Synthetic admin" }).click();
          await Promise.all([
            page.waitForResponse(response => response.url().includes("/api/impersonate/current")),
            page.getByRole("menuitem", { name: /^Full/ }).click(),
          ]);
          assert.equal(await stableHeader!.evaluate(el => el.isConnected), true, "routine verified identity refresh retains the shell");
          await page.locator("header").getByRole("button", { name: "Synthetic admin" }).click();
          await page.getByRole("menuitem", { name: "Sales only" }).click();
          await page.waitForURL(url => url.pathname === base + "/assisted-sales");
          assert.equal(await page.locator(`aside a[href="${base}/database"]`).count(), 0);
          await page.goto(origin + base + "/database");
          await page.getByRole("alert").filter({ hasText: /Access denied/ }).waitFor();
        }
        if (role === "restricted") {
          await page.goto(origin + base + "/database");
          await page.getByRole("alert").filter({ hasText: /Access denied/ }).waitFor();
          for (const section of ["assisted-sales", "quotes", "quote-stages"]) {
            await page.goto(origin + base + "/" + section);
            await page.locator(`aside nav a[href="${base}/${section}"][aria-current="page"]`).waitFor();
          }
          // The impersonated customer's permissions cannot authorize the
          // operator's selected role or retain a previous Sales payload.
          identityPermissions = ["*"];
          operatorPermissions = ["module:payments"];
          const quoteReads = counts["/api/admin/quotes"] || 0;
          for (const section of ["assisted-sales", "quotes", "quote-stages"]) {
            await page.goto(origin + base + "/" + section);
            await page.getByRole("alert").filter({ hasText: /Access denied/ }).waitFor();
            assert.equal(await page.locator("aside nav").count(), 0);
          }
          assert.equal(counts["/api/admin/quotes"] || 0, quoteReads);
          operatorPermissions = undefined;
          identityPermissions = ["module:quotes"];
        }
        // Provider session changes replace the query client synchronously. No
        // previous-account payload can remain visible while a new identity loads.
        const recoveryEntry = role === "admin" ? base + "/quotes" : entry;
        await page.goto(origin + recoveryEntry);
        await page.locator("aside nav").waitFor();
        identityStatus = 503;
        await page.evaluate(() => (window as any).fixtureSession({ sessionId: "new-synthetic-session" }));
        await page.getByRole("alert").filter({ hasText: /account|cuenta/ }).waitFor();
        assert.equal(await page.locator("aside").count(), 0);
        identityStatus = 200;
        await page.getByRole("button", { name: /Retry connection|Reintentar conexión/ }).click();
        await page.locator("aside nav").waitFor();
        await page.evaluate(() => (window as any).fixtureSession({ isSignedIn: false, sessionId: null }));
        await page.waitForURL(origin + "/");
        assert.equal(await page.locator("aside").count(), 0);
        results.push({ role, failureAndContextChecks: "passed" });
        assert.deepEqual(errors, [], `${role} application exceptions`);
      }
      await context.close();
    }
  } catch (e) {
    failures.push(String(e));
    throw e;
  } finally {
    await mkdir("generated-artifacts/navigation", { recursive: true });
    await writeFile(`generated-artifacts/navigation/${baseline ? "before" : "after"}.json`, JSON.stringify({ fixture: "production build, synthetic Clerk, intercepted APIs, system Chromium", results, failures }, null, 2));
    await browser.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

async function measure(page: Page, href: string, waitContent = true) {
  // Shared services carry their workspace in the query string.
  const link = page.locator(`aside a[href="${href}"], aside a[href^="${href}?"]`).first();
  if (!(await link.count()) && href.startsWith("/admin/dashboard")) {
    const workspace = ADMIN_WORKSPACE_DEFINITIONS.find(group => group.routes.includes(href as never));
    assert.ok(workspace, `a workspace must contain ${href}`);
    await page.locator("aside").getByText(/^(Espacio de trabajo|Workspace)$/).locator("..").getByRole("button").click();
    await page.getByRole("menuitem", { name: new RegExp(`^(${workspace.label.en}|${workspace.label.es})`) }).click();
  }
  await link.waitFor({ state: "visible" });
  await link.focus();
  const start = performance.now();
  await link.click();
  await page.waitForURL(url => url.pathname === href);
  const feedbackMs = performance.now() - start;
  if (waitContent) await waitForContent(page);
  const contentMs = performance.now() - start;
  return { feedbackMs, contentMs, ...(await page.evaluate(() => ({
    sidebarWidth: document.querySelector("aside")?.getBoundingClientRect().width,
    sidebarScroll: document.querySelector("aside")?.scrollTop,
    focusHref: document.activeElement?.getAttribute("href"),
  }))) };
}

async function waitForContent(page: Page) {
  await page.locator("main h1, main h2, main [role=status]").first().waitFor();
  await page.waitForFunction(() => !Array.from(document.querySelectorAll("main .animate-spin, main .animate-pulse, main .workspace-skeleton, main [role=status]"))
    .some(el => el.getClientRects().length && (el.textContent?.includes("Loading section") || el.textContent?.includes("Cargando sección") || el.classList.contains("animate-spin") || el.classList.contains("animate-pulse") || el.classList.contains("workspace-skeleton"))));
}

async function checkStableControls(page: Page, href: string) {
  await page.evaluate(() => {
    const aside = document.querySelector("aside")!;
    aside.style.height = "280px"; // Force a deterministic scrollable viewport.
    aside.scrollTop = 75;
    (window as any).__scroll = aside.scrollTop;
    (window as any).__nav = aside.querySelector("nav");
  });
  await page.locator(`aside a[href="${href}"]`).focus();
  // Language is a parent update which used to replace the sidebar subtree.
  await page.locator("aside").evaluate(el => { el.scrollTop = 45; (window as any).__scroll = el.scrollTop; });
  await page.getByRole("button", { name: "Toggle Language" }).evaluate((el: HTMLElement) => el.click());
  assert.equal(await page.evaluate(() => (window as any).__nav === document.querySelector("aside nav")), true);
  assert.equal(await page.locator("aside").evaluate(el => el.scrollTop), await page.evaluate(() => (window as any).__scroll));
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("href")), href);
  await page.locator(`aside a[href="${href}"]`).focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("href")), href);
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await page.waitForTimeout(350);
  assert.equal(await page.locator("aside").evaluate(el => el.getBoundingClientRect().width), 64);
  await page.locator(`aside a[href="${href}"]`).click();
  assert.equal(await page.getByRole("button", { name: "Expand sidebar" }).count(), 1);
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await page.waitForTimeout(350);
  const group = page.locator("aside nav button[aria-expanded]").first();
  await group.click();
  assert.equal(await group.getAttribute("aria-expanded"), "false");
  await page.getByRole("button", { name: "Toggle Language" }).click();
  assert.equal(await group.getAttribute("aria-expanded"), "false");
  await group.click();
  await page.locator("aside").evaluate(el => { el.style.height = ""; });
}

async function checkMobile(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("main").evaluate(el => { el.style.minHeight = "3000px"; });
  await page.evaluate(() => window.scrollTo(0, 1000));
  assert.ok(await page.evaluate(() => window.scrollY >= 999));
  assert.equal((await page.locator("header").first().boundingBox())!.y, 0);
  await page.getByRole("button", { name: "Toggle navigation menu" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.waitFor();
  const link = drawer.locator("nav a").last();
  const href = await link.getAttribute("href");
  await link.click();
  await page.waitForURL(url => url.pathname === href);
  await drawer.waitFor({ state: "hidden" });
  await page.waitForTimeout(350);
  assert.equal((await page.locator("header").first().boundingBox())!.y, 0, "mobile section navigation after scrolling retains sticky header");
  await page.locator("main").evaluate(el => { el.style.minHeight = ""; });
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).pointerEvents), "none");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole("button", { name: "Toggle navigation menu" }).focus();
  await page.keyboard.press("Enter");
  await drawer.waitFor();
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "hidden" });
  assert.equal(await page.getByRole("button", { name: "Toggle navigation menu" }).evaluate(el => el === document.activeElement), true);
  await page.setViewportSize({ width: 1365, height: 768 });
}
