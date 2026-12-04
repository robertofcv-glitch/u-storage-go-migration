import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium, type Route } from "playwright";
import { COMMERCIAL_STAGES, COMMERCIAL_LABELS } from "@shared/quoteLifecycle";
import { SALES_CLOSED_GROUP_LABELS } from "@shared/quoteSalesWorkspace";
import { commercialOutcomeReport } from "@shared/commercialOutcome";
import { aggregateLeadGeneratorReport } from "./services/leadGeneratorReport";
import { navigateSalesSection } from "./testSupport/salesNavigation";
import { originalQuotePresentation } from "./testSupport/quotePresentationParity";

test("sales landing: bilingual personal drilldowns, collection parity, read-only stages, drafts and explicit failures", { timeout: 240_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "quote-sales-browser-"));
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
  let permission = ["module:quotes", "action:quotes:manage", "capability:quotes:assisted"], role = "commercial", failQuotes = false, failAttribution = false, failDrafts = false;
  let zero = false, discarded = false, submittedDraft = false, listReads = 0, attributionReads = 0, outcomeReads = 0, metricsReads = 0, draftReads = 0, capabilityReads = 0;
  let failResults = false, denyReport = false;
  let holdAttribution = false, holdQuotes = false, evidenceRecovered = false;
  let releaseAttribution: (() => void) | undefined, releaseQuotes: (() => void) | undefined;
  let contactsOnly = false;
  const contactCases = [
    { id: "saved", contactPhone: " +52 55 0000 1001 ", expected: "+52 55 0000 1001" },
    { id: "linked", user: { phone: "+52 55 0000 1002" }, expected: "+52 55 0000 1002" },
    { id: "conflicting", contactPhone: "+52 55 0000 1003", user: { phone: "+52 55 9999 9999" }, expected: "+52 55 0000 1003" },
    { id: "blank-fallback", contactPhone: " \t ", user: { phone: " +52 55 0000 1004 " }, expected: "+52 55 0000 1004" },
    { id: "phone-only", contactName: null, contactEmail: null, contactPhone: "+52 55 0000 1005", expected: "+52 55 0000 1005" },
    { id: "missing", expected: null },
    { id: "blank", contactPhone: " \t ", user: { phone: " \n " }, expected: null },
    { id: "empty", contactPhone: "", user: { phone: null }, expected: null },
  ];
  const mutations: string[] = [], settingsReads: string[] = [];
  const quote = (id: string, commercialState: string, extra = {}) => ({
    id, quoteNumber: `Q-${id}`, commercialState, contactName: `Synthetic ${id}`,
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", createdAt: "2026-10-01T12:00:00Z",
    finalPrice: "1500", estimatedCurrency: "MXN", followUpOwnerId: "replacement", followUpOwner: { id: "replacement", fullName: "Replacement owner" }, ...extra,
  });
   const records = () => zero ? [] : contactsOnly
     ? ["public", "assisted"].flatMap(quoteOrigin => contactCases.map(({ id, expected, ...contact }) =>
       quote(`${quoteOrigin}-${id}`, "draft", {
         isPartial: true, quoteOrigin, contactEmail: "long.synthetic.customer.contact@example.test", ...contact,
       })))
     : [
    ...COMMERCIAL_STAGES.map(stage => quote(stage, stage, { quoteOrigin: stage === "under_review" ? "assisted" : stage === "sent" ? "partner" : "public" })),
    quote("review", evidenceRecovered ? "submitted_new" : "needs_review", {
      commercialEvidenceUnavailable: !evidenceRecovered, commercialClassificationFallback: evidenceRecovered,
    }),
    quote("legacy", "needs_review", { workflowStatus: "completed", userId: "admin-fixture", followUpOwnerId: "admin-fixture" }),
     quote("team", "submitted_new", {
       followUpOwnerId: "admin-fixture", estimatedCurrency: "USD", priceProposalCurrency: "MXN",
       contactName: "Synthetic team — María Fernanda Rodríguez de la Torre",
       fromAddress: "Avenida Paseo de la Reforma 222, Colonia Juárez, Ciudad de México",
       toAddress: "U-Storage Interlomas, Boulevard Magnocentro 45, Huixquilucan, Estado de México",
       finalPrice: "98765432.10",
     }),
    quote("public-draft", "draft", { isPartial: true, quoteOrigin: "public", contactPhone: "+525555550037" }),
    ...(!discarded ? [quote("draft-0", "draft", { isPartial: true, quoteOrigin: "assisted" })] : []),
    ...(submittedDraft ? [quote("draft-6", "submitted_new", { isPartial: false })] : []),
    quote("sent", "sent"),
  ];
  const fixtureRoute = async (route: Route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "fixture-session" } });
    if (!p.startsWith("/api/")) {
      if (new URL(route.request().url()).origin !== base) return route.abort();
      return route.continue();
    }
    if (route.request().method() !== "GET") {
      // Completion/resume checks use POST but are not commercial commands.
      if (p.endsWith("/resume") || p.endsWith("/completion")) return route.fulfill({ status: 403, json: {} });
      mutations.push(`${route.request().method()} ${p}`);
      if (p.endsWith("/discard")) { discarded = true; return route.fulfill({ json: { discarded: true } }); }
      return route.fulfill({ status: 403, json: {} });
    }
    if (p.includes("workflow-statuses")) settingsReads.push(p);
    if (p === "/api/admin/deletion-capabilities") return route.fulfill({ json: { canDelete: role === "superadmin", reason: role === "superadmin" ? "allowed" : "superadmin-only" } });
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: {
      id: "admin-fixture", email: "fixture@example.test", roles: [{ role: "admin" }], platformRoles: [role],
      activePlatformRole: role, effectivePermissions: permission,
    } } });
    if (p === "/api/admin/assisted-quotes/create-access") return route.fulfill({ json: { canCreate: true } });
    if (p === "/api/admin/quotes/lead-generator-report") {
      if (holdAttribution) await new Promise<void>(resolve => { releaseAttribution = resolve; });
      if (failAttribution || denyReport) return route.fulfill({ status: denyReport ? 403 : 503, json: {} });
      const now = new Date(), submitted = new Date(now); submitted.setUTCDate(2);
      const personalIds = zero ? [] : [...COMMERCIAL_STAGES, "review", ...(submittedDraft ? ["draft-6"] : [])];
      return route.fulfill({ json: aggregateLeadGeneratorReport({
        leads: personalIds.map(quoteId => ({ quoteId, submittedAt: submitted, leadGeneratorId: "admin-fixture",
          generatorKind: "staff" as const, name: "Synthetic generator", bookingSalespersonId: "different-closer",
          commercialStage: quoteId, commercialConfirmedAt: ["confirmed", "completed", "cancelled"].includes(quoteId) ? now : null,
          priceProposalVersion: 1, userId: null })),
        undatedSubmitted: 1,
        finance: failResults ? null : { offers: [], receipts: [], decisions: [], collections: [], services: [],
          events: ["confirmed", "completed", "cancelled"].map(quoteId => ({
            quoteId, type: "payment.confirmed", reason: "full_verified_payment", createdAt: now,
          })) },
        outcomes: { completions: [], physical: [] },
      }, "admin-fixture", {}, now) });
    }
    if (p === "/api/admin/quotes") {
      listReads++;
      if (holdQuotes) await new Promise<void>(resolve => { releaseQuotes = resolve; });
      return route.fulfill({ status: failQuotes ? 503 : 200, json: failQuotes ? {} : { quotes: records() } });
    }
    if (p === "/api/admin/quotes/sales-attribution") {
      attributionReads++;
      if (holdAttribution) await new Promise<void>(resolve => { releaseAttribution = resolve; });
      return route.fulfill({ status: failAttribution ? 503 : 200, json: failAttribution ? {} : {
        mine: zero ? [] : [...COMMERCIAL_STAGES, "review", ...(submittedDraft ? ["draft-6"] : [])],
        unknown: zero ? [] : ["legacy"], scope: "all_available_history",
      } });
    }
    if (p === "/api/admin/quotes/my-sales-results") {
      outcomeReads++;
      if (failResults || denyReport) return route.fulfill({ status: denyReport ? 403 : 503, json: {} });
      return route.fulfill({ json: commercialOutcomeReport({
      quotes: zero ? [] : ["confirmed", "completed", "cancelled"].map(stage => ({
        id: stage, commercialStage: stage, commercialConfirmedAt: "2026-10-01", ownerAtConfirmationId: "admin-fixture",
        priceProposalVersion: 1,
      })),
      services: ["confirmed", "completed", "cancelled"].map(stage => ({
        id: `service-${stage}`, quoteId: stage, stage: stage === "completed" ? "finished" : stage,
        finishedAt: "2026-10-02", completedAt: "2026-10-02",
      })),
      completions: [{ quoteId: "completed", serviceId: "service-completed", actorId: "admin-fixture", completedAt: "2026-10-02", evidenceReference: "performance" }],
      offers: ["confirmed", "completed", "cancelled"].map(stage => ({ id: `offer-${stage}`, quoteId: stage, version: 1, amount: "1500.00", currency: "MXN" })),
      receipts: [], refunds: [], financeEvents: [],
      cancellations: [{ id: "c", quoteId: "cancelled", status: "cancelled", approvedBy: "admin-fixture", refundAmount: "700.00", calculation: { paid: "1500.00", currency: "MXN" } }],
    }) });
    }
     if (p.includes("discard-capability")) capabilityReads++;
     if (p === "/api/admin/assisted-quotes/drafts") { draftReads++; return route.fulfill({ status: failDrafts ? 503 : 200, json: {
      drafts: zero || contactsOnly ? [] : [...Array.from({ length: 7 }, (_, i) => ({
        id: `draft-${i}`, contactName: `Synthetic draft ${i}`, quoteOrigin: "assisted", discard: { allowed: i === 0 },
        continuation: { allowed: true },
      })).filter(d => !(discarded && d.id === "draft-0") && !(submittedDraft && d.id === "draft-6")),
      { id: "draft-1", contactName: "Duplicated draft" }, { id: "sent", contactName: "Stale submitted cache" }],
      discard: { allowed: true, available: true },
     } }); }
    if (p === "/api/admin/assisted-quotes/metrics") { metricsReads++; return route.fulfill({ json: { submittedCount: 99, firstFollowUpCount: 12 } }); }
    if (p.endsWith("eligible-owners")) return route.fulfill({ json: { teamMembers: [{ id: "replacement", fullName: "Replacement owner" }] } });
    return route.fulfill({ json: {} });
  };
  await context.route("**/*", fixtureRoute);
  const page = await context.newPage(); page.setDefaultTimeout(12_000);
  // A cold Vite compilation can take longer than ordinary UI interactions.
  page.setDefaultNavigationTimeout(45_000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const ids = async () => (await page.locator("[data-testid^=quote-row-]").evaluateAll(nodes =>
    nodes.map(node => node.getAttribute("data-testid")!.replace("quote-row-", "")))).sort();
  const select = async (label: string, option: string | RegExp) => {
    const control = page.getByRole("combobox", { name: label, exact: true, includeHidden: true });
    if (!await control.isVisible()) {
      // Owner/creator/origin filters live in the existing compact disclosure.
      await page.locator("details").filter({ has: control }).locator("summary").click();
    }
    await page.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: option }).click();
  };
  const visit = async (lang = "en") => {
    await page.goto(`${base}/admin/dashboard/quotes?lang=${lang}`);
    if (permission.length) await page.getByRole("heading", { level: 1, name: lang === "es" ? "Cotizaciones" : "Quotes", exact: true }).waitFor();
  };
  try {
    for (const width of [1440, 1280, 1024, 768, 390, 320]) for (const lang of ["es", "en"] as const) {
      const es = lang === "es";
      role = width === 1440 ? "commercial" : "ventas";
      permission = width === 320 ? ["*"] : ["module:quotes", "action:quotes:manage", "capability:quotes:assisted"];
       const reportingReadsBeforeWork = [attributionReads, outcomeReads, metricsReads];
      await page.setViewportSize({ width, height: 900 }); await visit(lang);
      await page.getByTestId("quote-row-team").waitFor();
      const canvas = await page.locator(".sales-workspace").boundingBox();
      const sidebar = width >= 1024 ? await page.locator("aside").boundingBox() : null;
      const sidebarEdge = sidebar ? sidebar.x + sidebar.width : 0;
      // Quotes uses the existing compact work-surface gutters; the wider
      // Sales overview deliberately retains its separate 24/12px spacing.
      const gutter = width < 768 ? 10 : 16;
      assert.ok(canvas && Math.abs(canvas.x - sidebarEdge - gutter) <= 1 &&
        Math.abs(canvas.x + canvas.width - (width - gutter)) <= 1,
        `${width}/${lang} Sales edges align to the actual sidebar and viewport`);
      const headingBounds = await page.getByRole("heading", { level: 1 }).boundingBox();
      assert.ok(headingBounds && headingBounds.y >= 64 && headingBounds.y < 140,
        `${width}/${lang} heading starts directly below the global header`);
       assert.equal(await page.locator(".sales-summary-grid").count(), 0);
       assert.deepEqual([attributionReads, outcomeReads, metricsReads], reportingReadsBeforeWork, "team worklist does not request reporting");
       await navigateSalesSection(page, "commercial-overview");
       const overviewGeometry = await page.locator(".sales-workspace").evaluate(element => {
         const bounds = element.getBoundingClientRect();
         const main = element.closest("main")!.getBoundingClientRect();
         const sidebar = document.querySelector("aside")!.getBoundingClientRect();
         return { left: bounds.left, right: bounds.right, width: bounds.width,
           mainLeft: main.left, mainRight: main.right, sidebarRight: sidebar.right, viewport: innerWidth };
       });
       const overviewGutter = width < 768 ? 12 : 24;
       assert.ok(Math.abs(overviewGeometry.left - sidebarEdge - overviewGutter) <= 1 &&
         Math.abs(overviewGeometry.right - (width - overviewGutter)) <= 1,
         `${width}/${lang} overview fills visible area: ${JSON.stringify(overviewGeometry)}`);
      const disclosure = page.getByTestId("sales-attribution-details");
      await disclosure.locator("summary").focus();
      await page.keyboard.press("Enter");
      assert.equal(await disclosure.getAttribute("open"), "", "attribution qualifications open with keyboard");
      assert.match(await disclosure.innerText(), es ? /no a tu asignación de seguimiento/ : /not follow-up assignment/);
      await page.keyboard.press("Enter");
      assert.equal(await disclosure.getAttribute("open"), null);
      const gridRows = await page.locator("[data-testid=personal-lead-metrics] > div").evaluateAll(nodes => {
        const rows = new Map<number, number>();
        for (const node of nodes) {
          // Layout position ignores the deliberate hover translate on a tile.
          const y = (node as HTMLElement).offsetTop;
          rows.set(y, (rows.get(y) || 0) + 1);
        }
        return [...rows.values()];
      });
      assert.equal(new Set(gridRows).size, 1, `${width}/${lang} summary rows have no orphan cards`);
      assert.ok(await page.locator("[data-testid=personal-lead-metrics] > div").evaluateAll(nodes =>
        nodes.every(node => node.scrollWidth <= node.clientWidth + 1)), `${width}/${lang} summary labels do not clip`);
      if (lang === "es" && [1440, 768, 390].includes(width)) {
        await mkdir("generated-artifacts", { recursive: true });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `generated-artifacts/sales-quotes-${width}.png` });
      }
       await navigateSalesSection(page, "quotes");
      assert.equal(await page.getByRole("tab", { name: /drafts|borradores/i }).count(), 0, "Iniciada replaces the former visible draft category");
      assert.match(await page.getByTestId("quote-row-team").innerText(), /USD/, "a missing proposal must not relabel a final/estimated price with its unrelated default currency");
      assert.equal(await page.locator('nav a[href="/admin/dashboard/quotes"][aria-current="page"]').count(), 1);
      await page.getByTestId("quote-row-draft-6").waitFor();
      assert.equal(await page.getByRole("tablist").count(), 0, "the old three-tab switcher is removed");
      const all = await ids(); assert.equal(all.length, 18);
      assert.ok(all.includes("public-draft") && all.includes("draft-0"));
      assert.match(await page.getByTestId("quote-row-public-draft").innerText(), /525555550037/);
      assert.match(await page.getByTestId("quote-row-public-draft").innerText(), es ? /Iniciada/ : /Started/);
      await select(es ? "Filtrar por etapa comercial" : "Filter by commercial stage", es ? /^Iniciada · 8$/ : /^Started · 8$/);
      assert.equal((await ids()).length, 8);
      assert.ok(!(await ids()).includes("submitted_new"), "Started filter excludes formal quotes");
      await page.getByRole("button", { name: es ? "Limpiar filtros" : "Clear filters", exact: true }).first().click();
      assert.equal(await page.getByTestId("button-export-quote-operations").getAttribute("href"), "/api/admin/quotes/export.csv");
      await page.getByTestId("input-search-quotes").fill(es ? "Cerrada" : "Closed");
      await page.getByTestId("quote-row-confirmed").waitFor();
      assert.deepEqual((await ids()).sort(), ["confirmed", "completed", "cancelled", "lost"].sort(), "closed grouping is searchable without duplicate quotes");
      await page.getByTestId("input-search-quotes").fill(es ? "Realizada" : "Performed");
      await page.getByTestId("quote-row-completed").waitFor();
      assert.deepEqual(await ids(), ["completed"], "exact substatus is searchable");
      await page.getByTestId("input-search-quotes").fill("");
      await page.getByTestId("quote-row-submitted_new").waitFor();
      await page.getByRole("button", { name: "Kanban", exact: true }).click();
      assert.deepEqual(await ids(), all);
      for (const stage of ["submitted_new", "under_review", "sent"] as const)
        await page.getByRole("heading", { name: COMMERCIAL_LABELS[stage][lang], exact: true }).waitFor();
       await page.getByRole("heading", { name: SALES_CLOSED_GROUP_LABELS.closed_success[lang], exact: true }).waitFor();
       await page.getByRole("heading", { name: SALES_CLOSED_GROUP_LABELS.closed_loss[lang], exact: true }).waitFor();
      for (const state of ["confirmed", "completed", "lost", "cancelled"] as const)
        assert.ok(await page.getByText(COMMERCIAL_LABELS[state][lang], { exact: true }).count(), "exact closed substatus stays visible on cards");
      assert.equal(await page.locator("#sales-column-needs_review").count(), 0);
      await page.locator("#sales-column-submitted_new").locator("../..").getByTestId("quote-row-legacy").waitFor();
      assert.doesNotMatch(await page.locator("body").innerText(), /Registro histórico — requiere revisión|Historical record — review required/);
      assert.equal(await page.locator("[draggable=true]").count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}/${lang} board fits viewport`);
      const overflow = await page.locator("[data-testid^=quote-row-]").evaluateAll(nodes => nodes.flatMap(node => {
        const card = node.getBoundingClientRect();
        return [...node.querySelectorAll("button")].filter(button => {
          const bounds = button.getBoundingClientRect();
          return bounds.left < card.left - 1 || bounds.right > card.right + 1;
        }).map(button => `${node.getAttribute("data-testid")}: ${button.textContent}`);
      }));
      assert.deepEqual(overflow, [], `${width}/${lang} card actions stay inside their own card`);
      const customerBounds = await page.getByTestId("quote-row-team").getByText(/^Synthetic team/).boundingBox();
      assert.ok(customerBounds && customerBounds.width >= 110, `${width}/${lang} customer details retain readable width`);
      if (lang === "es" && [1440, 390].includes(width)) {
        await mkdir("generated-artifacts", { recursive: true });
        await page.getByRole("region", { name: "Etapas comerciales, desplazamiento horizontal" }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: `generated-artifacts/quote-kanban-${width}.png` });
      }
      const scroller = page.getByRole("region", { name: es ? "Etapas comerciales, desplazamiento horizontal" : "Commercial stages, horizontal scrolling" });
      await page.getByRole("button", { name: es ? "Etapas siguientes" : "Next stages", exact: true }).click();
      await page.waitForFunction(() => {
        const region = document.querySelector('[role="region"][tabindex="0"]');
        return region instanceof HTMLElement && region.scrollLeft > 10;
      });
      const advancedOffset = await scroller.evaluate(element => element.scrollLeft);
      await page.getByRole("button", { name: es ? "Etapas anteriores" : "Previous stages", exact: true }).click();
      await page.waitForFunction(previous => {
        const region = document.querySelector('[role="region"][tabindex="0"]');
        return region instanceof HTMLElement && region.scrollLeft < previous - 10;
      }, advancedOffset);
      assert.equal(await scroller.getAttribute("tabindex"), "0", "Board remains keyboard scrollable");
      const columnScroll = await page.locator(".sales-kanban-column").evaluateAll(columns => {
        const first = columns[0], second = columns[1];
        const cards = first.querySelector<HTMLElement>(".sales-kanban-cards")!;
        const other = second.querySelector<HTMLElement>(".sales-kanban-cards")!;
        const header = first.querySelector("header")!;
        const headerTop = header.getBoundingClientRect().top;
        const documentTop = window.scrollY;
        const copies: Element[] = [];
        // Guarantee overflow even when the stage only has a few fixture quotes.
        for (let index = 0; index < 12; index++) {
          const copy = cards.firstElementChild!.cloneNode(true) as Element;
          cards.appendChild(copy);
          copies.push(copy);
        }
        const overflows = cards.scrollHeight > cards.clientHeight;
        cards.scrollTop = 180;
        const result = {
          overflows, scrolled: cards.scrollTop > 0, otherTop: other.scrollTop,
          headerFixed: header.getBoundingClientRect().top === headerTop,
          pageFixed: window.scrollY === documentTop,
          keyboardAccessible: cards.tabIndex === 0,
        };
        copies.forEach(copy => copy.remove());
        cards.scrollTop = 0;
        return result;
      });
      assert.deepEqual(columnScroll, {
        overflows: true, scrolled: true, otherTop: 0,
        headerFixed: true, pageFixed: true, keyboardAccessible: true,
      }, `${width}/${lang} columns scroll independently with fixed headings`);
      await page.getByTestId("input-search-quotes").fill("Synthetic team");
      assert.deepEqual(await ids(), ["team"]);
      await page.getByRole("button", { name: es ? "Lista" : "List", exact: true }).click();
      assert.deepEqual(await ids(), ["team"]);
      await page.getByRole("button", { name: es ? "Limpiar filtros" : "Clear filters", exact: true }).first().click();
      await select(es ? "Filtrar por responsable actual" : "Filter by current follow-up owner", es ? "A mi seguimiento" : "Assigned to me");
      assert.deepEqual(await ids(), ["legacy", "team"], "follow-up assignment differs from personal attribution");
       const beforeAssisted = [listReads, draftReads, capabilityReads, attributionReads, outcomeReads, metricsReads];
       await navigateSalesSection(page, "assisted-sales");
      assert.equal(await page.getByRole("button", { name: /^(Resume draft|Continuar borrador|Discard draft|Descartar borrador)$/ }).count(), 0);
        await page.getByRole("button", { name: es ? "Nueva venta asistida" : "New assisted sale", exact: true }).waitFor();
        assert.equal(await page.locator("[data-testid^=assisted-draft-], [data-testid^=partial-draft-], [data-testid^=quote-row-]").count(), 0);
        assert.equal(await page.getByRole("button", { name: /discard|descartar|recheck|verificar disponibilidad|retry|reintentar|eliminar/i }).count(), 0);
        assert.equal(await page.locator("details").count(), 0);
        assert.deepEqual([listReads, draftReads, capabilityReads, attributionReads, outcomeReads, metricsReads], beforeAssisted, "creation-only entry does not request collections, discard capabilities or reports");
       assert.equal(await page.locator(".sales-summary-grid").count(), 0);
       await navigateSalesSection(page, "commercial-overview");
      await page.getByRole("heading", { name: es ? "Tu progreso personal" : "Your personal progress" }).waitFor();
      const personalRegion = page.getByRole("region", { name: es ? "Tu progreso personal" : "Your personal progress" });
      assert.match(await personalRegion.innerText(), /8/);
      await page.getByTestId("my-generator-row").waitFor();
       assert.match(await page.getByTestId("my-generator-row").innerText(), /25%/);
      if (lang === "es" && [1440, 768, 390].includes(width)) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `generated-artifacts/sales-assisted-${width}.png` });
      }
      assert.equal(await page.getByTestId("commercial-outcome-results").count(), 0, "overview does not display booking-owner sales credit");
      await page.getByRole("button", { name: es ? "Encontrar mi posición" : "Find my ranking" }).click();
      assert.equal(await page.getByTestId("my-generator-row").evaluate(node => node === document.activeElement), true);
      await page.evaluate(() => (window as any).fixtureNavigate("/admin/dashboard/quotes?cohort=mine&stage=all"));
      await page.getByTestId("quote-row-submitted_new").waitFor();
       assert.equal(new URL(page.url()).searchParams.get("cohort"), "mine");
      assert.deepEqual(await ids(), [...COMMERCIAL_STAGES, "review"].sort(), "personal total excludes team assignment-only records");
      await page.getByRole("button", { name: "Kanban", exact: true }).click();
      assert.deepEqual(await ids(), [...COMMERCIAL_STAGES, "review"].sort());
      await page.evaluate(() => (window as any).fixtureNavigate("/admin/dashboard/quotes?cohort=mine&stage=active"));
      await page.getByTestId("quote-row-submitted_new").waitFor();
      assert.deepEqual(await ids(), ["review", "sent", "submitted_new", "under_review"]);
      await page.evaluate(() => (window as any).fixtureNavigate("/admin/dashboard/quotes?cohort=mine&stage=cancelled"));
      await page.getByTestId("quote-row-cancelled").waitFor();
      assert.deepEqual(await ids(), ["cancelled"]);
      const readsBeforeGuide = [listReads, attributionReads];
      await navigateSalesSection(page, "quote-stages");
      await page.getByText(es ? /pago completo verificado/ : /verified full payment tied/).waitFor();
      if (lang === "es" && [1440, 768, 390].includes(width)) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: `generated-artifacts/sales-stages-${width}.png` });
      }
      assert.equal(await page.getByTestId("button-add-status").count(), 0);
      assert.equal(await page.locator("[draggable=true]").count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}/${lang} guide fits viewport`);
      await page.reload();
      await page.getByRole("heading", { name: es ? "Etapas de cotización" : "Quote stages", level: 1, exact: true }).waitFor();
      assert.deepEqual([listReads, attributionReads], readsBeforeGuide, "read-only guide does not fetch quote collections or attribution");
      assert.equal(await page.getByRole("tablist").count(), 0);
      await page.goBack();
      await page.getByTestId("quote-row-cancelled").waitFor();
      assert.deepEqual(await ids(), ["cancelled"], "drilldown filters survive browser back");
      await page.reload();
      await page.getByTestId("quote-row-cancelled").waitFor();
      assert.deepEqual(await ids(), ["cancelled"], "drilldown filters survive refresh");
      await page.goForward();
      await page.getByRole("heading", { name: es ? "Etapas de cotización" : "Quote stages", level: 1, exact: true }).waitFor();
       await navigateSalesSection(page, "commercial-overview");
      await page.getByRole("heading", { name: es ? "Tu progreso personal" : "Your personal progress" }).waitFor();
      if (width === 1440 && lang === "en") {
        await mkdir("generated-artifacts", { recursive: true });
        await page.screenshot({ path: "generated-artifacts/quote-sales-overview.png", fullPage: true });
      }
    }
    // A 1440px desktop at 200% browser zoom has a 720 CSS-pixel viewport.
    // Match both its layout viewport and device scale without altering app CSS.
    const zoomContext = await browser.newContext({
      viewport: { width: 720, height: 450 }, deviceScaleFactor: 2, reducedMotion: "reduce",
    });
    await zoomContext.route("**/*", fixtureRoute);
    const zoomPage = await zoomContext.newPage();
    zoomPage.on("pageerror", error => errors.push(error.message));
    try {
      for (const section of ["commercial-overview", "assisted-sales", "quotes", "quote-stages"]) {
        await zoomPage.goto(`${base}/admin/dashboard/${section}?lang=es`);
        await zoomPage.locator(".sales-workspace h1").waitFor();
        assert.deepEqual(await zoomPage.evaluate(() => [innerWidth, devicePixelRatio]), [720, 2]);
        assert.ok(await zoomPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          `${section} reflows at 200% desktop zoom`);
        await zoomPage.getByRole("button", { name: "Toggle navigation menu" }).focus();
        await zoomPage.keyboard.press("Enter");
        await zoomPage.getByRole("dialog").waitFor();
        await zoomPage.keyboard.press("Escape");
        await zoomPage.getByRole("dialog").waitFor({ state: "detached" });
        await zoomPage.screenshot({ path: `generated-artifacts/sales-zoom-${section}.png` });
      }
    } finally {
      await zoomContext.close();
    }
    contactsOnly = true;
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 900 }); await visit("es");
      await page.getByTestId("quote-row-public-saved").waitFor();
      for (const view of ["Lista", "Kanban"]) {
        await page.getByRole("button", { name: view, exact: true }).click();
        for (const origin of ["public", "assisted"]) for (const contact of contactCases) {
          const card = page.getByTestId(`quote-row-${origin}-${contact.id}`);
          const phone = card.getByTestId("quote-contact-phone");
          assert.match(await card.innerText(), /Iniciada/);
          await card.getByRole("button", { name: "Continuar", exact: true }).waitFor();
          assert.equal(await phone.count(), contact.expected ? 1 : 0, `${origin}/${contact.id}/${view}/${width}`);
          if (!contact.expected) continue;
          assert.equal(await phone.innerText(), contact.expected);
          assert.equal(await card.getByText("+52 55 9999 9999", { exact: true }).count(), 0);
          const geometry = await phone.evaluate(element => {
            const bounds = element.getBoundingClientRect();
            const previous = element.previousElementSibling!.getBoundingClientRect();
             const cardBounds = element.closest("article, th")!.getBoundingClientRect();
            return { below: bounds.top >= previous.bottom, fits: bounds.left >= cardBounds.left &&
              bounds.right <= cardBounds.right && element.scrollWidth <= element.clientWidth + 1 };
          });
          assert.deepEqual(geometry, { below: true, fits: true }, `${origin}/${contact.id}/${view}/${width} phone below email/name, readable without overflow`);
          if (view === "Kanban") assert.equal(await card.locator("xpath=ancestor::section[@aria-labelledby='sales-column-draft']").count(), 1);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await mkdir("generated-artifacts", { recursive: true });
        await page.getByTestId("quote-row-public-saved").scrollIntoViewIfNeeded();
        await page.screenshot({ path: `generated-artifacts/quote-phones-${view}-${width}.png` });
      }
      await page.getByTestId("quote-row-assisted-phone-only").getByRole("button", { name: "Continuar", exact: true }).click();
      assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes/assisted/assisted-phone-only");
    }
    contactsOnly = false;
    role = "superadmin"; permission = ["*"];
    await page.setViewportSize({ width: 1024, height: 900 }); await visit("es");
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    const deleteButton = page.getByTestId("quote-row-team").getByRole("button", { name: "Eliminar cotización permanentemente", exact: true });
    await deleteButton.waitFor();
    const deleteBounds = await deleteButton.boundingBox();
    assert.ok(deleteBounds && deleteBounds.width <= 48, "Superadmin deletion is compact rather than a full-width destructive CTA");
    await deleteButton.click();
    await page.getByRole("dialog").waitFor();
    assert.equal(mutations.length, 0, "Opening deletion preview never deletes or changes a quote");
    await page.keyboard.press("Escape");
    await page.getByTestId("quote-row-public-draft").getByRole("button", { name: "Eliminar cotización permanentemente", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    assert.equal(mutations.length, 0, "Started uses the same deletion preview, never an immediate deletion");
    await page.keyboard.press("Escape");
    role = "commercial"; permission = ["module:quotes"]; await visit(); await navigateSalesSection(page, "assisted-sales");
    assert.equal(await page.getByRole("button", { name: "New assisted sale", exact: true }).isDisabled(), true,
      "view-only Quotes never implies capture");
    permission = ["module:quotes", "action:quotes:manage", "capability:quotes:assisted"];
    await visit(); await navigateSalesSection(page, "assisted-sales");
    await page.getByRole("button", { name: "New assisted sale", exact: true }).click();
    assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes/assisted", "creation keeps the established capture URL");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    assert.equal(new URL(page.url()).pathname, "/admin/dashboard/assisted-sales");
    await visit();
    await page.getByTestId("quote-row-public-draft").getByRole("button", { name: "Continue", exact: true }).click();
    assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes/assisted/public-draft", "public started requests continue the same saved quote, not a new assisted start");
    await visit();
    await page.getByTestId("quote-row-draft-1").getByRole("button", { name: "Continue", exact: true }).click();
    assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes/assisted/draft-1");
    await visit();
    await page.getByTestId("quote-row-sent").getByRole("button", { name: "Open", exact: true }).click();
    assert.equal(new URL(page.url()).pathname, "/admin/dashboard/quotes/sent", "submitted rows open the existing stage-focused workspace");
    // A submitted draft changes stage in the canonical list.
    submittedDraft = true; await visit();
    await page.getByTestId("quote-row-draft-6").waitFor();
    assert.match(await page.getByTestId("quote-row-draft-6").innerText(), /New/);
    await navigateSalesSection(page, "assisted-sales");
    assert.equal(await page.getByTestId("assisted-draft-draft-6").count(), 0);
    await navigateSalesSection(page, "commercial-overview");
    await page.getByTestId("my-generator-row").waitFor();
    assert.match(await page.getByTestId("my-generator-row").innerText(), /9/);
    // Evidence recovery must retain Nueva placement across list, board and
    // filters, not require another stage change or remove the record.
    for (const lang of ["es", "en"]) {
      const es = lang === "es";
      evidenceRecovered = false; await visit(lang);
      await page.getByTestId("commercial-evidence-unavailable").waitFor();
      assert.match(await page.getByTestId("quote-row-review").innerText(), es ? /Nueva/ : /New/);
      // Evidence outages do not remove unstaged submissions from Nueva.
      await select(es ? "Filtrar por etapa comercial" : "Filter by commercial stage", es ? /^Nueva · 5$/ : /^New · 5$/);
      await page.getByTestId("commercial-evidence-unavailable").waitFor();
      assert.ok((await ids()).includes("review"));
      evidenceRecovered = true;
      await page.getByRole("button", { name: es ? "Reintentar verificación" : "Retry verification", exact: true }).click();
      await page.getByTestId("commercial-evidence-unavailable").waitFor({ state: "detached" });
      await page.getByTestId("quote-row-review").waitFor();
      assert.match(await page.getByTestId("quote-row-review").innerText(), es ? /Nueva/ : /New/);
      assert.equal(await page.getByTestId("commercial-evidence-unavailable").count(), 0);
      const newIds = await ids();
      await page.getByRole("button", { name: "Kanban", exact: true }).click();
      assert.deepEqual(await ids(), newIds);
      const column = page.getByRole("heading", { name: COMMERCIAL_LABELS.submitted_new[es ? "es" : "en"], exact: true }).locator("..").locator("..");
      assert.ok(await column.getByTestId("quote-row-review").count());
      await page.goto(`${base}/admin/dashboard/quotes?lang=${lang}&stage=needs_review&view=list`);
      await page.getByTestId("quote-row-review").waitFor();
      assert.deepEqual(await ids(), newIds, "retired shared links select the whole Nueva queue");
      assert.match(await page.getByTestId("select-status-filter").innerText(), es ? /Nueva/ : /New/);
      await page.getByTestId("select-status-filter").click();
      assert.equal(await page.getByRole("option").filter({ hasText: /Registro histórico|Historical record|Requieren revisión|Needs review/ }).count(), 0);
      await page.keyboard.press("Escape");
    }
    evidenceRecovered = false;
    // Failure, loading and a real zero have different visible presentations.
    failAttribution = true; failDrafts = true;
    const beforeOperationalFailure = [attributionReads, outcomeReads, metricsReads];
    await visit(); await page.getByTestId("quote-row-team").waitFor();
    await navigateSalesSection(page, "assisted-sales");
    await page.getByRole("button", { name: "New assisted sale", exact: true }).waitFor();
    assert.equal(await page.getByRole("alert").count(), 0, "collection failure cannot block starting");
    assert.deepEqual([attributionReads, outcomeReads, metricsReads], beforeOperationalFailure, "reporting outages do not trigger reporting reads on operational pages");
    await navigateSalesSection(page, "commercial-overview");
    await page.getByText("We couldn't load the report", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("my-generator-row").count(), 0);
    failAttribution = false; failDrafts = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByTestId("my-generator-row").waitFor();
    failResults = true;
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByRole("heading", { name: "Outcome coverage" }).waitFor();
    assert.equal(await page.getByTestId("commercial-outcome-results").count(), 0, "failed refetch must not retain stale outcomes as current");
    denyReport = true; failResults = false;
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByText("Your active role cannot view this report.", { exact: true }).waitFor();
    denyReport = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByTestId("my-generator-row").waitFor();
    await page.reload();
    await page.getByRole("heading", { level: 1, name: "Commercial overview", exact: true }).waitFor();
    await page.getByTestId("my-generator-row").waitFor();
    failQuotes = true; await visit(); await page.getByText("Could not load quotes.", { exact: true }).waitFor();
    assert.equal(await page.getByText("No submitted quotes yet", { exact: true }).count(), 0);
    failQuotes = false; await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByTestId("quote-row-team").waitFor();
    await page.getByTestId("input-search-quotes").fill("no synthetic match anywhere");
    await page.getByText("No matching work", { exact: true }).waitFor();
    zero = true; holdAttribution = true;
    await page.goto(`${base}/admin/dashboard/commercial-overview?lang=en`);
    await page.getByLabel("Loading metrics", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: /^My submitted quotes:/ }).count(), 0);
    assert.equal(await page.getByText("There are no Started quotes right now.", { exact: true }).count(), 0);
    holdAttribution = false; releaseAttribution!();
    await page.getByRole("button", { name: "Create your first lead" }).waitFor();
    await page.getByText("No leads are attributed to you in this period yet. Start when an opportunity comes your way.", { exact: true }).waitFor();
    await navigateSalesSection(page, "assisted-sales");
    await page.getByRole("button", { name: "New assisted sale", exact: true }).waitFor();
    assert.equal(await page.getByText(/no Started quotes/i).count(), 0, "creation entry has no empty collection messaging");
    await navigateSalesSection(page, "quotes");
    await page.getByText("No requests yet", { exact: true }).waitFor();
    // Without assisted access, no creation/resume action is fabricated.
    permission = []; zero = false;
    const beforeDenied = [listReads, attributionReads];
    for (const path of ["commercial-overview", "quotes", "assisted-sales", "quote-stages"]) {
      await page.goto(`${base}/admin/dashboard/${path}`);
       await page.getByRole("alert").getByText("No sections available.", { exact: true }).waitFor();
      assert.equal(await page.locator("nav a").count(), 0);
    }
    assert.deepEqual([listReads, attributionReads], beforeDenied, "denied direct routes never mount data queries");
    assert.equal(await page.getByRole("heading", { name: "My sales overview" }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "New assisted sale" }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Continue quote" }).count(), 0);
    assert.deepEqual(mutations, [], "Sales navigation and the creation-only landing never discard or mutate quotes");
    assert.deepEqual(settingsReads, [], "no historical settings reads or writes are needed on landing");
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Rendered page:", (await page.locator("body").innerText()).slice(0, 5000)); throw error;
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
