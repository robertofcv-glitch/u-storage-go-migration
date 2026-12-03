import { selectPlatformOption, platformOptions } from "./testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { formatCalendarDate } from "@shared/cityTime";

test("rendered ES/EN direct proposal selection, response, expiry, errors and read-only company scope", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "sourcing-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  // Synthetic fixture-only company context; application authentication is untouched.
  const fixtureContext = {
    name: "synthetic-sourcing-company", enforce: "pre" as const,
    resolveId(source: string) {
      if (source === "@/contexts/PartnerCompanyContext" || source.endsWith("/contexts/PartnerCompanyContext"))
        return "\0synthetic-sourcing-company";
    },
    load(id: string) {
      if (id !== "\0synthetic-sourcing-company") return;
      return `export function usePartnerCompany() { const p = new URLSearchParams(location.search); return {
        active:{company:{id:p.get("company")||"partner-a"},membership:{id:"synthetic",role:p.get("readonly")==="1"?"viewer":"admin",status:"active"}}, can:(permission)=>permission==="company:read"||p.get("readonly")!=="1" }; }`;
    },
  };
  const vite = await createVite({ configFile: false, root: path.resolve("client"), plugins: [fixtureContext, react(), tailwindcss()],
    css: { postcss: { plugins: [] } }, resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__sourcing", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/sourcingBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const lang of ["en", "es"]) for (const width of [1280, 390]) for (const internal of [true, false]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(12000); page.setDefaultNavigationTimeout(45000);
      const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
      let current: any = null, failed = false, setupRequired = false, operation: any = null, staleSelection = true, holdSummary = true;
      let directAllowed = true, capacityReady = false;
      let protectedFulfillment = false;
      const assessments: any[] = [];
      let uncertainSelection = true, uncertainBody: any = null;
      let releaseSummary!: () => void;
      const writes: any[] = [];
      const packet = { quote: { quoteNumber: "SYNTHETIC-1", fromAddress: "Synthetic origin", toAddress: "Synthetic destination" },
        inventory: [{ itemName: "Synthetic sofa", quantity: 2 }], preliminaryRange: { low: "1000", high: "1500", currency: "MXN" },
        details: { originAccess: "Synthetic access" }, ancillarySelections: [] };
      const proposal = () => ({ id: "commitment-a", quoteId: "synthetic", moverProfileId: "partner-a", status: "pending",
        current: true, version: 1, expectedVersion: 1, expectedReviewVersion: 0, expectedCommercialVersion: 0,
        packet, terms: "Synthetic agreed terms", compensation: "800", currency: "MXN", timezone: "America/Mexico_City",
        startsAt: "2035-02-01T15:00:00.000Z", endsAt: "2035-02-01T18:00:00.000Z", validUntil: "2035-02-02T18:00:00Z",
        validityEvidence: "Explicit synthetic validity", issue: null });
      await page.route("**/api/**", async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname;
        if (p.endsWith("/vehicle-selection")) return route.fulfill({ json: { version: 1, canSelect: true,
          selection: { moverProfileId: url.searchParams.get("companyId"), vehicleIds: ["unit-a"], jobKey: "synthetic-exact-vehicles",
            startsAt: "2035-02-01T15:00:00.000Z", endsAt: "2035-02-01T18:00:00.000Z", actorId: "synthetic-operations", at: "2035-01-01T00:00:00Z" } } });
        if (p.endsWith("/allocation")) return route.fulfill({ json: { assignment: operation,
          version: 0, vehicles: [{ id: "unit-a", name: "Vehicle A" }], fleet: [{ id: "unit-a", name: "Vehicle A" }],
          people: [], draft: [], confirmed: [], vehicleValidation: { valid: true }, rosterConfirmed: false,
          editable: true, canReview: true, canPrepare: true, requests: [] } });
        if (p === "/api/partner/company") {
          const readonly = new URL(page.url()).searchParams.get("readonly") === "1";
          return route.fulfill({ json: { company: { id: request.headers()["x-partner-company"], companyName: "Synthetic Mover", partnerStatus: "active", onboardingComplete: true },
            membership: { id: "synthetic", role: readonly ? "viewer" : "admin", status: "active" },
            permissions: readonly ? ["company:read"] : ["company:read", "dispatch:manage"] } });
        }
        if (p.endsWith("/sourcing/bidding")) return route.fulfill({ json: p.startsWith("/api/partner")
          ? { invitations: [] } : { enabled: false, rounds: [] } });
        if (p.endsWith("/sourcing/partners")) return route.fulfill({ json: { partners: [
          { id: "partner-a", companyName: internal ? "Internal fleet" : "External Mover", isInternal: internal, operatingTimezone: "America/Mexico_City", eligibleDirectAllocation: directAllowed, eligibleBidding: false },
          { id: "partner-b", companyName: "External Mover", isInternal: false, operatingTimezone: "America/Cancun", eligibleDirectAllocation: true, eligibleBidding: true },
          { id: "bid-only", companyName: "Bidding only Mover", eligibleDirectAllocation: false, eligibleBidding: true },
          { id: "disabled", companyName: "Disabled Mover", eligibleDirectAllocation: false, eligibleBidding: false }] } });
        if (p.endsWith("/sourcing/suitability")) {
          const body = request.postDataJSON(); assessments.push(body);
          const ready = { state: "ready", reasons: [] };
          return route.fulfill({ json: { companyId: body.moverProfileId, quoteId: "synthetic",
            checkedAt: new Date().toISOString(), preliminary: true, holdsResources: false, timezone: "America/Mexico_City",
            window: { startsAt: body.startsAt, endsAt: body.endsAt, occupiedStartsAt: body.startsAt, occupiedEndsAt: body.endsAt },
            companyApproval: ready, methodEligibility: { directAllocation: ready, bidding: ready }, genericCapacity: ready,
            quoteSuitability: capacityReady ? ready : { state: "unknown", reasons: [{ code: "buffers_not_configured" }] },
            vehicles: [], combinations: [], reasons: [],
            supplySummary: { vehiclesAssessed: 1, readyVehicles: 1, readyCombinations: capacityReady ? 1 : 0,
              resolvedPersonnel: capacityReady ? 1 : 0, requiredKg: 500, requiredM3: 5, requiredPersonnel: 1 } } });
        }
        if (p.endsWith("/sourcing/select")) {
          const body = request.postDataJSON();
          if (protectedFulfillment) {
            assert.deepEqual(body.fulfillment, { serviceId: "paid-manual-service", offerRevisionId: "frozen-manual-offer" });
            assert.equal(body.startsAt, "2035-02-01T15:00:00.000Z");
            writes.push(body);
            current = { ...proposal(), ...body, packet: { ...packet, partner: { companyName: "Internal fleet", isInternal: true } } };
            return route.fulfill({ json: current });
          }
          if (staleSelection) {
            staleSelection = false;
            return route.fulfill({ status: 409, json: { message: "Quote or sourcing changed. Reload and compare before continuing." } });
          }
          if (uncertainSelection) {
            uncertainSelection = false; uncertainBody = body;
            return route.fulfill({ status: 503, json: { message: "Synthetic uncertain command result" } });
          }
          assert.deepEqual(body, uncertainBody, "eligibility refresh must not replace an uncertain command's exact payload");
          writes.push(body);
          current = { ...proposal(), ...body, id: "commitment-a", version: 1, status: "pending" };
          return route.fulfill({ json: current });
        }
        if (p.endsWith("/sourcing")) {
          if (holdSummary) await new Promise<void>(resolve => { releaseSummary = resolve; });
          if (setupRequired) return route.fulfill({ json: { availability: "setup_required",
            code: "SOURCING_SETUP_REQUIRED", enabled: false, editable: false } });
          return route.fulfill(failed ? { status: 503, json: { message: "Could not verify sourcing" } }
          : { json: { enabled: true, required: true, version: current ? 1 : 0, reviewVersion: 0, commercialVersion: 0,
             ...(protectedFulfillment ? { route: "manual", canConfirmInternal: true,
               fulfillment: { serviceId: "paid-manual-service", offerRevisionId: "frozen-manual-offer",
                 startsAt: "2035-02-01T15:00:00.000Z", timezone: "America/Mexico_City" },
               routeChoice: { canChange: false, blocker: "Frozen paid customer offer", blockers: {} } } : {}),
            editable: true, current, issue: current?.issue || null, holdsEnabled: false, resourceReadiness: "not_reserved",
            state: current ? "direct_pending" : "not_started", history: current ? [current] : [] } });
        }
        if (p.endsWith("/sourcing/confirm-internal")) {
          writes.push(request.postDataJSON());
          current = { ...current, status: "accepted", respondedAt: new Date().toISOString(), confirmation: {
            actorId: "synthetic-admin", authorityBasis: "platform-quote-administration", companyId: "partner-a",
            confirmedAt: new Date().toISOString(), note: request.postDataJSON().note } };
          return route.fulfill({ json: current });
        }
        if (p === "/api/partner/sourcing/proposals") {
          const company = request.headers()["x-partner-company"];
          assert.ok(company);
          return route.fulfill({ json: { proposals: company === "partner-b" ? [] : [current || proposal()] } });
        }
        if (p.endsWith("/respond")) {
          const body = request.postDataJSON(); writes.push(body);
          assert.equal(request.headers()["x-partner-company"], body.expectedCompanyId);
          current = { ...(current || proposal()), status: body.response, responseNote: body.note, respondedBy: "synthetic-owner", respondedAt: "2030-01-01T12:00:00Z" };
          return route.fulfill({ json: current });
        }
        if (p === "/api/admin/dispatch/quotes/synthetic/detail") return route.fulfill({ json: {
          quote: { sourcingRequired: true, workflowStatus: "confirmed", priceClientResponse: "accepted", requiredCrewCount: 1 },
          assignments: operation ? [operation] : [],
        } });
        if (p === "/api/admin/dispatch/fleet") return route.fulfill({ json: ["a", "b"].map(id => ({
          vehicle: { id: `unit-${id}`, name: `Synthetic unit ${id}`, moverProfileId: `partner-${id}`, isActive: true },
          // Deliberately differs from the accepted proposal's zone.
          partner: { id: `partner-${id}`, companyName: `Mover ${id}`, operatingTimezone: "America/Cancun" },
        })) });
        if (p === "/api/admin/dispatch/availability/search") {
          assert.equal(url.searchParams.get("startsAt"), current.startsAt);
          assert.equal(url.searchParams.get("endsAt"), current.endsAt);
          return route.fulfill({ json: ["a", "b"].map(id => ({ id, vehicleId: `unit-${id}`, isAvailable: true })) });
        }
        if (p === "/api/admin/dispatch/personnel") return route.fulfill({ json: [{ id: "person-a", name: "Named individual", isActive: true }] });
        if (p === "/api/admin/dispatch/personnel/preview") {
          const body = request.postDataJSON(); writes.push({ kind: "roster", ...body });
          assert.equal(body.startsAt, current.startsAt); assert.equal(body.endsAt, current.endsAt);
          assert.equal(body.moverProfileId, "partner-a");
          return route.fulfill({ json: { roster: [{ crewId: "person-a", vehicleId: "unit-a", source: "regular" }],
            personnel: [{ id: "person-a", name: "Named individual", isActive: true }], staffingStatus: "staffed", conflicts: [] } });
        }
        if (p === "/api/admin/dispatch/quotes/synthetic/assignments") {
          const body = request.postDataJSON(); writes.push({ kind: "assignment", ...body });
          assert.equal(body.startsAt, current.startsAt); assert.equal(body.endsAt, current.endsAt);
          assert.equal(body.moverProfileId, current.moverProfileId);
          operation = { ...body, id: "operational-assignment", status: "proposed", personnel: body.expectedRoster,
            staffingStatus: "staffed", crewCountRequired: 1, vehicles: [], partner: { companyName: "Mover a" } };
          return route.fulfill({ status: 201, json: operation });
        }
        return route.fulfill({ json: {} });
      });
      const root = `http://127.0.0.1:${address.port}/__sourcing?lang=${lang}`;
      await page.goto(root);
      const panel = page.getByTestId("quote-sourcing-synthetic");
      await page.getByRole("status").filter({ hasText: lang === "es" ? "Verificando métodos" : "Checking methods" }).waitFor();
      assert.equal(await panel.locator("[data-platform-select]").count(), 0, "loading cannot expose a mutation default");
      holdSummary = false; releaseSummary();
      // Labels are tested in both translations, including keyboard-usable form fields.
      await panel.locator("#partner-synthetic").focus();
      assert.equal(await panel.locator("#partner-synthetic").evaluate(el => el === document.activeElement), true);
      const selectable = await platformOptions(panel.locator("#partner-synthetic"));
      assert.ok(selectable.some(p => p.value === "partner-a"));
      assert.ok(selectable.some(p => p.value === "partner-b"));
      assert.ok(!selectable.some(p => ["bid-only", "disabled"].includes(p.value!)));
      await selectPlatformOption(panel.locator("#partner-synthetic"), "partner-a");
      directAllowed = false;
      await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh-partners")));
      await page.waitForFunction(() => document.querySelector("#partner-synthetic")?.getAttribute("data-value") === "");
      assert.equal(writes.length, 0, "retiring a stale selection does not send a command");
      directAllowed = true;
      const refreshed = page.waitForResponse(response => response.url().endsWith("/sourcing/partners"));
      await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh-partners")));
      await refreshed;
      await selectPlatformOption(panel.locator("#partner-synthetic"), "partner-a");
      const labels = lang === "es" ? {
        reason: "Motivo de selección", terms: "Términos acordados", compensation: "Compensación explícita al socio",
        start: "Inicio propuesto", end: "Fin propuesto", valid: "Vigencia explícita hasta", evidence: "Evidencia documentada de vigencia",
      } : { reason: "Selection reason", terms: "Agreed terms", compensation: "Explicit partner compensation",
        start: "Proposed start", end: "Proposed end", valid: "Explicitly valid until", evidence: "Documented validity evidence" };
      // Use stable input IDs, asserting localized text separately below.
      const ids = await panel.locator("input,textarea").evaluateAll(nodes => nodes.map(n => ({ id: n.id, type: (n as HTMLInputElement).type })));
      assert.ok(ids.length >= 9);
      await panel.locator("#reason-synthetic").fill("Synthetic operator reason");
      await panel.locator("#terms-synthetic").fill("Synthetic terms only");
      await panel.locator("#comp-synthetic").fill("800.00");
      await panel.locator("#start-synthetic").fill("2035-02-01T09:00");
      await panel.locator("#end-synthetic").fill("2035-02-01T12:00");
      await panel.locator("#valid-synthetic").fill("2035-02-02T12:00");
      await panel.locator("#valid-evidence-synthetic").fill("Explicit agreed validity");
      await panel.getByRole("button", { name: lang === "es" ? "Cargar selección de Operaciones" : "Load Operations selection", exact: true }).click();
       const submit = panel.getByRole("button", { name: lang === "es" ? "Proponer términos" : "Propose terms", exact: true });
       await panel.getByTestId("capacity-supply-summary").waitFor();
       assert.equal(await submit.isEnabled(), false, "unknown buffers never authorize a proposal");
       assert.equal(await panel.getByLabel(lang === "es" ? "Inicio local" : "Local start", { exact: true }).inputValue(), "2035-02-01T09:00");
       assert.equal(await panel.getByLabel(lang === "es" ? "Inicio local" : "Local start", { exact: true }).getAttribute("readonly"), "");
       assert.equal(assessments.at(-1).startsAt, "2035-02-01T15:00:00.000Z");
       assert.equal(assessments.at(-1).endsAt, "2035-02-01T18:00:00.000Z");
       assert.equal(assessments.at(-1).method, "directAllocation");
       capacityReady = true;
       await panel.getByRole("region", { name: lang === "es" ? "Evaluación preliminar de capacidad" : "Preliminary capacity assessment" })
         .getByRole("button", { name: lang === "es" ? "Actualizar evaluación" : "Refresh assessment", exact: true }).click();
       await submit.waitFor({ state: "visible" });
       await page.waitForFunction(label => [...document.querySelectorAll("button")].some(b => b.textContent?.includes(label) && !b.disabled),
         lang === "es" ? "Proponer términos" : "Propose terms");
      await submit.focus(); await page.keyboard.press("Enter");
      await panel.getByRole("alert").filter({ hasText: "Quote or sourcing changed" }).waitFor();
      assert.equal(writes.length, 0, "a stale selection never claims success");
      assert.equal(await panel.locator("#comp-synthetic").inputValue(), "800.00", "comparison input survives a version conflict");
       await submit.click();
      await panel.getByRole("alert").filter({ hasText: "Synthetic uncertain command result" }).waitFor();
      directAllowed = false;
      const retired = page.waitForResponse(response => response.url().endsWith("/sourcing/partners"));
      await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh-partners")));
      await retired;
      assert.equal(writes.length, 0);
       await panel.getByRole("button", { name: lang === "es" ? "Reintentar propuesta" : "Retry proposal", exact: true }).click();
      await page.getByText("Synthetic origin", { exact: false }).first().waitFor();
      assert.equal(writes[0].startsAt, "2035-02-01T15:00:00.000Z");
      assert.equal(writes[0].compensation, "800.00");
      assert.ok(await panel.getByText(lang === "es" ? "No reservados" : "Not reserved", { exact: true }).count());
      await page.goto(root + "&mode=partner");
      await page.getByTestId("partner-direct-proposals").waitFor();
      await page.getByRole("button", { name: lang === "es" ? "Aceptar términos" : "Accept terms", exact: true }).click();
      await page.locator("summary").filter({ hasText: lang === "es" ? "Historial de propuestas directas" : "Direct proposal history" }).click();
      await page.getByText(lang === "es" ? "Tu evidencia de respuesta" : "Your response evidence", { exact: true }).waitFor();
      assert.equal(writes.at(-1).expectedCompanyId, "partner-a");
      // Paid, acknowledged quote: Operations consumes the accepted 09:00–12:00
      // window, not its legacy half-day presets or fleet operating timezone.
      await page.goto(root + "&mode=operations");
      await page.getByTestId("dispatch-sourcing-window").waitFor();
      assert.equal(await page.getByTestId("dispatch-period-select").count(), 0);
      await page.getByText(/09:00|9:00/).filter({ hasText: "America/Mexico_City" }).waitFor();
      await page.getByTestId("dispatch-vehicle-unit-a").click();
      assert.equal(await page.getByTestId("dispatch-vehicle-unit-b").count(), 0);
      await page.getByTestId("dispatch-propose-assignment").click();
      await page.getByTestId("dispatch-cancel-operational-assignment").waitFor();
      assert.equal(writes.at(-1).kind, "assignment");
      assert.deepEqual(writes.at(-1).vehicleIds, ["unit-a"]);
      assert.equal(writes.at(-1).startsAt, "2035-02-01T15:00:00.000Z");
      assert.equal(writes.at(-1).endsAt, "2035-02-01T18:00:00.000Z");
      operation = null; // Separate unassigned expiry from the real pending assignment just created.
      current = { ...proposal(), issue: "expired" };
      await page.goto(root + "&mode=operations");
      await page.getByTestId("dispatch-sourcing-window").getByRole("alert").waitFor();
      assert.equal(await page.getByTestId("dispatch-vehicle-unit-a").count(), 0);
      assert.equal(await page.getByTestId("dispatch-propose-assignment").isEnabled(), false);
      await page.goto(root + "&mode=partner");
      assert.equal(await page.getByRole("button", { name: lang === "es" ? "Aceptar términos" : "Accept terms", exact: true }).isEnabled(), false);
      current = proposal();
      await page.goto(root + "&mode=partner&readonly=1");
      await page.getByTestId("card-direct-proposal-commitment-a").waitFor();
      assert.equal(await page.getByRole("button", { name: lang === "es" ? "Aceptar términos" : "Accept terms", exact: true }).count(), 0);
      await page.goto(root + "&mode=partner&company=partner-b");
      await page.getByText(lang === "es" ? "No hay propuestas directas pendientes." : "No direct proposals are awaiting a response.", { exact: true }).waitFor();
      assert.equal(await page.getByText("Synthetic sofa").count(), 0);
      current = null; operation = null; directAllowed = true;
      setupRequired = true;
      await page.goto(root);
      await panel.getByRole("heading", { name: lang === "es" ? "Configuración de socios pendiente" : "Partner sourcing setup required" }).waitFor();
      assert.equal(await panel.locator("[data-platform-select]").count(), 0, "missing setup cannot expose allocation controls");
      assert.equal(await panel.getByTestId("commercial-bidding").count(), 0, "bidding is unavailable when shared sourcing setup is missing");
      setupRequired = false;
      await panel.getByRole("button", { name: lang === "es" ? "Reintentar" : "Retry", exact: true }).click();
      await panel.locator("#partner-synthetic").waitFor();
      failed = true;
      await page.goto(root);
      await page.getByRole("alert").filter({ hasText: "Could not verify sourcing" }).waitFor();
      assert.equal(await panel.locator("[data-platform-select]").count(), 0, "a failed read is not an empty editable source");
      failed = false;
      await page.getByRole("alert").getByRole("button", { name: lang === "es" ? "Reintentar" : "Retry", exact: true }).click();
      await panel.locator("#partner-synthetic").waitFor();
       if (lang === "en" && width === 1280 && internal) {
         protectedFulfillment = true; directAllowed = true; current = null;
         await page.goto(root);
         await panel.locator("#partner-synthetic").waitFor();
         assert.equal(await panel.locator("#start-synthetic").inputValue(), "2035-02-01T09:00", "paid manual appointment is preserved");
         assert.equal(await panel.locator("#end-synthetic").inputValue(), "", "no invented service duration");
         await selectPlatformOption(panel.locator("#partner-synthetic"), "partner-a");
         for (const [id, value] of [["reason", "Resolve deferred service"], ["terms", "Reviewed protected terms"],
           ["comp", "700.00"], ["end", "2035-02-01T12:00"], ["valid", "2035-02-02T12:00"], ["valid-evidence", "Explicit agreed validity"]])
           await panel.locator(`#${id}-synthetic`).fill(value);
         await panel.getByRole("button", { name: "Load Operations selection", exact: true }).click();
         await panel.getByRole("button", { name: "Propose terms", exact: true }).click();
         await panel.getByTestId("internal-confirmation-form").waitFor();
         await panel.getByRole("checkbox").check();
         await panel.getByRole("textbox", { name: "Internal confirmation note" }).fill("Explicitly reviewed protected fulfillment terms");
         await panel.getByRole("button", { name: "Confirm internal terms", exact: true }).click();
         await panel.getByTestId("internal-confirmation-audit").waitFor();
         assert.equal(writes.at(-1).commitmentId, "commitment-a");
       }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

test("three-route selector preserves preferences, exact uncertain retries, conflicts and quote-local drafts", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "route-selector-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ configFile: false, root: path.resolve("client"), plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } }, resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__routes", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/sourcingBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const lang of ["es", "en"]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
      page.setDefaultTimeout(12000);
      let savedRoute: string | null = null, version = 0, uncertain = true, stale = false, setupBlocked = true, protectedRoute = false;
      let uncertainBody: any;
      const commands: any[] = [], errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/api/**", async route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith("/manual-sourcing")) return route.fulfill({ json: {
          ready: true, blocker: null, editable: true, route: savedRoute, version,
          reviewVersion: 3, commercialVersion: 2, agreementId: null, authority: null,
          confirmation: savedRoute === "manual" ? { id: "confirmation", actorId: "synthetic-admin",
            at: "2030-01-01T12:00:00Z", reason: "Assignment coordinated outside the platform" } : null,
        } });
        if (url.pathname.endsWith("/sourcing/route") || url.pathname.endsWith("/manual-sourcing/assignment")) {
          const body = route.request().postDataJSON(); commands.push(body);
          if (stale) { stale = false; version++; savedRoute = "direct"; return route.fulfill({ status: 409, json: { message: "Concurrent route edit" } }); }
          if (uncertain) { uncertain = false; uncertainBody = body; return route.fulfill({ status: 503, json: { message: "Uncertain route result" } }); }
          if (uncertainBody) { assert.deepEqual(body, uncertainBody); uncertainBody = null; }
          savedRoute = body.route; version++;
          return route.fulfill({ json: { route: savedRoute } });
        }
        if (url.pathname.endsWith("/sourcing")) {
          const second = url.pathname.includes("/other/");
          return route.fulfill({ json: {
            route: second ? null : savedRoute, version, reviewVersion: 3, commercialVersion: 2,
            enabled: false, editable: true, current: null, history: [], holdsEnabled: false, required: true,
            issue: "manual_confirmation_required", resourceReadiness: "not_reserved", state: "not_started",
            routeChoice: { canChange: !protectedRoute, blocker: protectedRoute ? "Accepted terms require Operations" : null,
              blockers: { manual: null, direct: setupBlocked ? "participation_setup_required" : null, bidding: setupBlocked ? "bidding_setup_disabled" : null } },
            requestedSchedule: { requestedDate: "2035-02-02", availabilityStart: "2035-02-01", availabilityEnd: "2035-02-12",
              requestedTime: null, preferredDates: ["2035-02-02", "2035-02-04"], blockedDates: ["2035-02-03"], timezone: "America/Tijuana" },
          } });
        }
        if (url.pathname.endsWith("/sourcing/partners")) return route.fulfill({ json: { partners: [] } });
        return route.fulfill({ json: { enabled: false, rounds: [] } });
      });
      const root = `http://127.0.0.1:${address.port}/__routes?lang=${lang}`;
      await page.goto(root);
      const selector = page.locator("#sourcing-route-synthetic");
      await selector.waitFor();
      assert.equal(await page.getByTestId("requested-schedule-context").count(), 0, "no operational panels before route selection");
      assert.equal(await page.locator('input[type="datetime-local"]').count(), 0, "no second appointment editor");
      const options = await platformOptions(selector);
      assert.ok(options.find(option => option.value === "manual"));
      assert.ok(options.find(option => option.value === "direct"));
      assert.ok(options.find(option => option.value === "bidding"));
      await selector.click();
      assert.notEqual(await page.getByRole("option").and(page.locator('[data-platform-value="direct"]')).getAttribute("aria-disabled"), "true");
      assert.notEqual(await page.getByRole("option").and(page.locator('[data-platform-value="bidding"]')).getAttribute("aria-disabled"), "true");
      await page.keyboard.press("Escape");
      await selectPlatformOption(selector, "manual");
      await page.waitForFunction(() => document.querySelector("#sourcing-route-synthetic")?.getAttribute("data-value") === "manual");
      assert.equal(await selector.getAttribute("data-value"), "manual");
      await page.getByRole("textbox", { name: lang === "es" ? "Nota de asignación manual" : "Manual assignment note", exact: true })
        .fill("Assignment coordinated outside the platform");
      const save = () => page.getByRole("button", { name: lang === "es" ? "Guardar método" : "Save method", exact: true });
      await save().click();
      await page.getByRole("alert").filter({ hasText: "Uncertain route result" }).waitFor();
      assert.equal(await selector.isEnabled(), false);
      // A fresh mount and changed server version must not mint another retry.
      version++;
      await page.reload();
      await page.getByRole("button", { name: lang === "es" ? "Reintentar elección" : "Retry choice", exact: true }).click();
      await page.getByTestId("saved-sourcing-route").filter({ hasText: lang === "es" ? "Asignación manual" : "Manual assignment" }).waitFor();
      assert.deepEqual(commands[0], commands[1]);
      assert.equal(commands.length, 2, "selection only calls the route command");
      setupBlocked = false;
      const updated = page.waitForResponse(response => response.url().endsWith("/sourcing"));
      await page.evaluate(() => window.dispatchEvent(new Event("fixture-refresh-sourcing")));
      await updated;
      await selectPlatformOption(selector, "bidding");
      const reason = page.getByRole("textbox", { name: lang === "es" ? "Motivo del cambio de método" : "Method change reason", exact: true });
      await reason.fill("Retain my reason across a concurrent administrator edit");
      stale = true;
      await save().click();
      await page.getByRole("alert").filter({ hasText: "Concurrent route edit" }).waitFor();
      await page.getByTestId("saved-sourcing-route").filter({ hasText: lang === "es" ? "Asignación directa" : "Direct allocation" }).waitFor();
      const schedule = page.getByTestId("requested-schedule-context");
      assert.match(await schedule.innerText(), /2035/);
      assert.match(await schedule.innerText(), /America\/Tijuana/);
      for (const day of ["2035-02-01", "2035-02-12", "2035-02-02", "2035-02-04", "2035-02-03"])
        assert.ok((await schedule.innerText()).includes(formatCalendarDate(day, lang as "es" | "en")));
      assert.match(await schedule.innerText(), lang === "es" ? /Desconocido/ : /Unknown/);
      assert.doesNotMatch(await schedule.innerText(), /00:00/);
      assert.match(await schedule.innerText(), lang === "es" ? /preferidas/i : /Preferred/i);
      assert.equal(await reason.inputValue(), "Retain my reason across a concurrent administrator edit");
      assert.equal(await selector.getAttribute("data-value"), "bidding");
      assert.equal(await save().isEnabled(), false);
      await page.getByRole("button", { name: lang === "es" ? "Revisé los cambios" : "Reviewed changes", exact: true }).click();
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-change-quote", { detail: "other" })));
      await page.locator("#sourcing-route-other").waitFor();
      assert.equal(await page.locator("#sourcing-route-other").getAttribute("data-value"), "");
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("fixture-change-quote", { detail: "synthetic" })));
      await selector.waitFor();
      assert.equal(await selector.getAttribute("data-value"), "bidding", "local choice survives quote switching without leaking");
      assert.equal(await reason.inputValue(), "Retain my reason across a concurrent administrator edit");
      await save().click();
      await page.getByTestId("saved-sourcing-route").filter({ hasText: lang === "es" ? "Licitación" : "Bidding" }).waitFor();
      protectedRoute = true;
      await page.reload();
      assert.equal(await selector.isEnabled(), false);
      await page.getByText("Accepted terms require Operations", { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
