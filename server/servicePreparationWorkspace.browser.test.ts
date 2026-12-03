import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";
import { initialServiceWorkingDetails } from "@shared/serviceWorkingDetails";

test("service entry and editable preparation retain drafts, manual reviews, financial authority and mobile layout", { timeout: 240_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-working-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    optimizeDeps: { entries: [path.resolve("server/testSupport/paidHandoffBrowser.tsx")] },
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/admin/dashboard/services/prep", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  // Reloads below deliberately discard drafts; ordinary users receive the
  // browser's unsaved-work warning.
  page.on("dialog", dialog => dialog.accept());
  page.setDefaultTimeout(30000);
  const errors: string[] = [], writes: any[] = [];
  page.on("pageerror", e => errors.push(e.stack || e.message));
  let permissions = [C.SERVICE_READ, C.SERVICE_CX_PREPARE] as string[];
  let service: any, working: any, preparation: any, financeReads = 0, forceConflict = false;
  let failCompletion = false;
  let completionGate: Promise<void> | null = null;
  let googleSearches = 0, branchReads = 0;
  let catalogFailed = false;
  let catalogGate: Promise<void> | null = null;
  const serviceChats: any[] = [];
  let estimateCalls = 0;
  let releaseChat!: () => void;
  const chatReplyGate = new Promise<void>(resolve => { releaseChat = resolve; });
  const branches = [
    { id: "saved-branch", brand: "U-Storage", name: "Sucursal guardada", address: "Saved destination", lat: 19.4, lng: -99.1, googlePlaceId: "saved-branch-google" },
    { id: "new-origin-branch", brand: "U-Storage", name: "Sucursal Norte", address: "New official origin", lat: 19.5, lng: -99.2, googlePlaceId: "new-branch-google" },
  ];
  const reset = () => {
    service = { id: "prep", quoteId: "source", serviceNumber: "USG-SYNTHETIC", stage: "confirmed",
      snapshot: { contact: { name: "Synthetic customer", email: "synthetic@example.test", phone: "5511112222" },
        addresses: { from: "Saved origin", to: "Saved destination" },
        endpointIdentities: { fromPlaceId: "saved-origin-google", fromBranchId: null,
          toPlaceId: "saved-branch-google", toBranchId: "saved-branch" },
        serviceStart: "2026-10-01T15:00:00-06:00", timezone: "America/Mexico_City",
        appointmentContext: { pickup: { city: "Ciudad de México", cityId: "synthetic-cdmx", timezone: "America/Mexico_City" } },
        commercialTerms: { amount: "1000.00", currency: "MXN" },
        inventory: [{ id: "box", itemName: "Saved box", category: "boxes", room: null, quantity: 1 }] } };
    working = initialServiceWorkingDetails(service, {});
    preparation = { workspaceAvailable: true, version: 0, workingDetails: working, ready: false,
      nextResponsibleTeam: "cx", teams: { cx: { blockers: ["preparation:customer_contact"], items: {} }, operations: { blockers: ["missing_assignment"], items: {} } } };
  };
  reset();
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) return url.origin === origin ? route.continue() : route.abort();
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "synthetic-cx", fullName: "CX fixture",
      roles: [{ role: "admin" }], activePlatformRole: "fixture-cx", effectivePermissions: permissions } } });
    if (p === "/api/scheduling/cities") return route.fulfill({ json: [
      { id: "synthetic-tj", name: "Tijuana", timezone: "America/Tijuana", isActive: true },
    ] });
    if (p === "/api/ustorage/branches") {
      branchReads++;
      if (catalogGate) await catalogGate;
      if (catalogFailed) return route.fulfill({ status: 503, json: { message: "Synthetic catalog unavailable" } });
      const query = (url.searchParams.get("q") || "").toLowerCase();
      return route.fulfill({ json: { branches: branches.filter(branch => !query || `${branch.name} ${branch.address}`.toLowerCase().includes(query)) } });
    }
    if (p === "/api/places/autocomplete") {
      googleSearches++;
      return route.fulfill({ json: { suggestions: [{ placeId: "selected-google-origin", description: "New Google origin",
        mainText: "New Google origin", secondaryText: "Ciudad de México" }] } });
    }
    if (p.startsWith("/api/places/details/")) return route.fulfill({ json: { lat: 19.45, lng: -99.15, location: { lat: 19.45, lng: -99.15 } } });
    if (p.includes("coverage") && req.method() === "POST") return route.fulfill({ json: { ok: true } });
    if (p === "/api/admin/services/prep" && req.method() === "GET")
      return route.fulfill({ json: { service, preparation, quote: { id: "source", commercialStage: "confirmed" }, checklist: [], timeline: [] } });
    if (p === "/api/admin/services/prep/inventory/chat") {
      const body = req.postDataJSON(); serviceChats.push(body);
      await chatReplyGate;
      return route.fulfill({ json: { response: "Actualicé las cajas y agregué la mesa larga.", reviewItems: [
        ...body.inventory.map((item: any, index: number) => ({ ...item, category: "boxes", quantity: index === 0 ? 3 : item.quantity })),
        { id: "draft-table", name: "Mesa larga", category: "long", room: "Comedor", quantity: 1, notes: null },
      ] } });
    }
    if (p === "/api/admin/services/prep/inventory/estimate") {
      estimateCalls++;
      assert.equal(req.postDataJSON().expectedPreparationVersion, preparation.version);
      return route.fulfill({ json: { version: preparation.version, city: "Ciudad de México", calculatedAt: "2026-11-22T18:30:00Z",
        estimate: { low: 3000, high: 4000, currency: "MXN" },
        metrics: { recommendedTruck: "Camión grande", truckCount: 1, totalItemCount: 6, totalWeightKg: 130, totalVolumeM3: 6 } } });
    }
    if (p.includes("/commands/")) {
      const body = req.postDataJSON(); writes.push({ path: p, ...body });
      if (body.command === "complete_preparation") {
        if (completionGate) await completionGate;
        if (failCompletion) { failCompletion = false; return route.fulfill({ status: 503, json: { message: "Synthetic completion unavailable" } }); }
      }
      if (forceConflict) { forceConflict = false; preparation.version++; return route.fulfill({ status: 409, json: { message: "Service preparation version changed; refresh" } }); }
      if (body.expectedVersion !== preparation.version) return route.fulfill({ status: 409, json: { message: "Service preparation version changed; refresh" } });
      if (body.command === "begin_preparation") service.stage = "preparing";
      else if (body.command === "save_details") {
        working[body.section] = { ...working[body.section], ...body.details };
        delete working.reviews[body.section];
        if (["route", "inventory"].includes(body.section)) {
          delete working.reviews.price;
          delete working.reviews.allocation;
        }
        if (working.preparationCompletion) {
          working.preparationCompletion.invalidatedAt = "2026-11-22T19:00:00Z";
          service.stage = "preparing";
        }
        if (body.section === "appointment") {
          working.price.serviceStart = working.appointment.serviceStart;
          working.price.timezone = working.appointment.timezone;
          delete working.reviews.price;
          delete working.reviews.allocation;
        }
      }
      else if (body.command === "review_section") {
        if (body.reviewed) working.reviews[body.section] = { actorId: "synthetic-cx", activeRole: "fixture-cx", at: "2026-11-22T18:00:00Z" };
        else delete working.reviews[body.section];
      }
      else if (body.command === "complete_preparation") {
        assert.deepEqual(["contact", "route", "inventory", "appointment", "allocation", "price"].filter(key => !working.reviews[key]), []);
        assert.equal(body.evidenceReference, undefined);
        service.stage = "ready_for_service";
        working.preparationCompletion = { actorId: "synthetic-cx", activeRole: "fixture-cx",
          at: "2026-11-22T18:45:00Z", fingerprint: "a".repeat(64) };
      }
      preparation.sectionReview = {
        missingSections: ["contact", "route", "inventory", "appointment", "allocation", "price"].filter(key => !working.reviews[key]),
        completed: !!working.preparationCompletion && !working.preparationCompletion.invalidatedAt &&
          ["contact", "route", "inventory", "appointment", "allocation", "price"].every(key => !!working.reviews[key]),
        completion: working.preparationCompletion || null,
      };
      preparation.version++;
      return route.fulfill({ json: { serviceId: service.id, stage: service.stage, version: preparation.version,
        workingDetails: working, sectionReview: preparation.sectionReview } });
    }
    if (req.method() !== "GET") { writes.push({ path: p, ...req.postDataJSON() }); return route.fulfill({ json: { ok: true } }); }
    if (p === "/api/inventory-categories") return route.fulfill({ json: [
      { id: "boxes", key: "boxes", labelEs: "Cajas", labelEn: "Boxes", avgWeightKg: "10", avgVolumeM3: "1" },
      { id: "long", key: "long", labelEs: "Mesas", labelEn: "Tables", avgWeightKg: "80", avgVolumeM3: "1", estLengthM: "3.5", estWidthM: "1", estHeightM: "1" },
    ] });
    if (p === "/api/truck-types") return route.fulfill({ json: [
      { id: "small", name: "Camión chico", capacityKg: "750", capacityM3: "7.5", usableVolumeFactor: ".85",
        cargoLengthM: "2", cargoWidthM: "1.5", cargoHeightM: "1.5", doorWidthM: "1.5", doorHeightM: "1.5" },
      { id: "big", name: "Camión grande", capacityKg: "3500", capacityM3: "20", usableVolumeFactor: ".85",
        cargoLengthM: "4", cargoWidthM: "2", cargoHeightM: "2", doorWidthM: "2", doorHeightM: "2" },
    ] });
    if (p === "/api/clara/config") return route.fulfill({ json: { name: "Clara", greeting: "Review inventory", greetingEs: "Revisemos el inventario", active: true, availability: "ready" } });
    if (p === "/api/preset-inventories") return route.fulfill({ json: [] });
    if (p === "/api/admin/quotes/source/finance") {
      financeReads++;
      return route.fulfill({ json: { offer: { id: "offer", amount: "1000.00", currency: "MXN",
        snapshot: { paymentPolicy: { version: "approved-commercial-v1" } } }, timezone: "America/Mexico_City", commercialStage: "confirmed",
        payable: true, received: "1000.00", verified: "1000.00", balance: "0.00", charges: [], receipts: [], exceptions: [], followups: [], refunds: [],
        canOperate: true, canCreateCharge: true, canVerify: true, canApprove: true,
        quoteReviewVersion: 0, canAmend: true, canManageAdjustments: true, adjustments: { items: [], pending: null, ledger: null } } });
    }
    if (p.endsWith("/detail")) return route.fulfill({ json: { quote: { id: "source" }, assignments: [] } });
    if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: "confirmed", transitions: [], audit: [] } });
    if (p.endsWith("/paid-handoff")) return route.fulfill({ json: { service: null, confirmation: null, receipts: [] } });
    if (p.endsWith("/partner-workspace")) return route.fulfill({ status: 409, json: { message: "No assignment" } });
    if (p.endsWith("/manual-activities")) return route.fulfill({ json: { canManage: false, activities: [] } });
    if (p.endsWith("/timeline")) return route.fulfill({ json: { events: [
      { id: "activity:service:synthetic-entry", occurredAt: "2026-11-22T18:00:00Z", category: "operational",
        title: { es: "Pasó el servicio a preparación", en: "Moved the service to preparation" }, details: [],
        actor: { kind: "staff", name: "CX fixture", availability: "recorded" }, sources: ["activity:service:synthetic-entry"] },
      { id: "activity:synthetic-quote", occurredAt: "2026-11-21T18:00:00Z", category: "commercial",
        title: { es: "Cotización sintética enviada", en: "Synthetic quote sent" }, details: [],
        actor: { kind: "staff", name: "Sales fixture", availability: "recorded" }, sources: ["activity:synthetic-quote"] },
    ], sources: { activity: "ok", history: "ok", audit: "ok", platform: "ok", actors: "ok", service: "ok" } } });
    return route.fulfill({ json: [] });
  });
  const open = async (section: string) => {
    const container = page.getByTestId(`guided-step-${section}`);
    if (await container.getAttribute("aria-expanded") !== "true") await container.click();
    await page.getByTestId(`service-working-section-${section === "estimate" ? "appointment" : section === "delivery" ? "price" : section}`).waitFor();
  };
  const save = async (section: string) => {
    const next = preparation.version + 1;
    await page.getByTestId(`service-working-save-${section}`).click();
    await page.locator(`[data-testid="service-working-details-workspace"][data-revision="${next}"]`).waitFor({ state: "attached" });
  };
  try {
    await page.goto(`${origin}/admin/dashboard/services/prep?lang=es&workspace=admin-customer-care`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("service-begin-preparation").waitFor();
    assert.equal(await page.getByText("Controles operativos", { exact: true }).isVisible(), false);
    assert.equal(await page.getByTestId("later-readiness-area").isVisible(), false);
    assert.equal(await page.getByTestId("service-working-details-workspace").count(), 0);
    await page.getByTestId("service-begin-preparation").dblclick();
    await page.getByTestId("service-working-details-workspace").waitFor();
    assert.equal(writes.filter(item => item.command === "begin_preparation").length, 1);
    assert.equal(await page.locator('[data-testid^="guided-step-"]').count(), 6);
    assert.deepEqual(await page.locator('[data-testid^="guided-step-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute("data-testid"))),
      ["guided-step-contact", "guided-step-route", "guided-step-inventory", "guided-step-estimate", "guided-step-allocation", "guided-step-delivery"]);
    await open("estimate");
    assert.equal(await page.locator("#working-service-start").inputValue(), "2026-10-01T15:00");
    assert.equal(await page.getByLabel("Ciudad del servicio", { exact: true }).inputValue(), "Ciudad de México");
    assert.equal(await page.getByLabel("Zona horaria", { exact: true }).inputValue(), "America/Mexico_City");
    assert.equal(await page.getByLabel("Zona horaria", { exact: true }).getAttribute("readonly"), "");
    assert.equal(await page.locator("#working-proposed-total").isVisible(), false, "money is not part of appointment review");
    await open("allocation");
    await page.getByTestId("service-fulfillment-commitment-pending").waitFor();
    await page.getByRole("radio", { name: "Asignación manual", exact: true }).check();
    await page.getByText("Asignación gestionada fuera de la plataforma.", { exact: false }).waitFor();
    assert.equal(await page.getByTestId("dispatch-console").count(), 0, "manual allocation does not render platform dispatch/customer acceptance gates");
    await page.getByRole("radio", { name: "Por definir", exact: true }).check();
    await open("delivery");
    await page.locator("#working-proposed-total").fill("1500.00");
    await open("contact");
    await page.locator("#working-contact-phone").fill("5533334444");
    await save("contact");
    assert.equal(await page.getByTestId("service-working-review-contact").isChecked(), false);
    await page.getByTestId("service-working-review-contact").click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="service-working-review-contact"]') as HTMLInputElement)?.checked === true);
    await page.waitForFunction(() => document.querySelector('[data-testid="service-working-review-contact"]')?.getAttribute("disabled") === null);
    await open("route");
    await page.getByText("Sucursal guardada", { exact: false }).last().waitFor();
    assert.ok(branchReads > 0, "saved branch is resolved through the same official branch API");
    await page.getByTestId("service-working-route-branches-missing-from").waitFor();
    const beforeBrowse = JSON.stringify(working.route), beforeBrowseWrites = writes.length, beforeBrowseGoogle = googleSearches;
    await page.getByTestId("service-branch-browse-from").click();
    await page.getByTestId("service-branch-option-from-new-origin-branch").waitFor();
    assert.equal(await page.getByTestId("working-origin-address").inputValue(), "Saved origin");
    assert.equal(await page.getByTestId("service-working-save-route").isDisabled(), true);
    assert.equal(JSON.stringify(working.route), beforeBrowse);
    assert.equal(writes.length, beforeBrowseWrites);
    assert.equal(googleSearches, beforeBrowseGoogle, "official browsing does not invoke Google");
    await page.getByRole("button", { name: "Cerrar selector de sucursal" }).click();
    await page.getByTestId("working-origin-address").fill("New Google");
    await page.getByTestId("suggestion-selected-google-origin").click();
    await save("route");
    assert.ok(googleSearches > 0, "Google suggestions use the existing Places integration");
    assert.equal(working.route.fromPlaceId, "selected-google-origin");
    assert.equal(working.route.toBranchId, "saved-branch", "editing origin preserves the destination branch");
    assert.equal(working.route.toPlaceId, "saved-branch-google");
    await page.getByTestId("service-branch-browse-from").click();
    await page.locator("#service-branch-search-from").fill("Norte");
    await page.getByTestId("service-branch-option-from-new-origin-branch").click();
    await save("route");
    assert.equal(working.route.fromAddress, "New official origin");
    assert.equal(working.route.fromBranchId, "new-origin-branch");
    assert.equal(working.route.fromPlaceId, "new-branch-google", "branch selection must not restore the previously selected Google identity");
    assert.equal(working.route.toBranchId, "saved-branch");
    assert.equal(service.snapshot.addresses.from, "Saved origin", "saving operational route never rewrites the original agreement");
    await open("delivery");
    assert.equal(await page.locator("#working-proposed-total").inputValue(), "1500.00", "a sibling save must retain a dirty price proposal");
    await open("estimate");
    await page.locator("#working-service-start").fill("2026-09-01T12:30");
    await save("appointment");
    assert.match(working.appointment.serviceStart, /^2026-09-01T18:30/);
    await open("delivery");
    assert.equal(await page.locator("#working-proposed-total").inputValue(), "1500.00", "saving the separate appointment preserves a dirty price proposal");
    await save("price");
    assert.deepEqual(writes.at(-1).details, { proposedTotal: "1500.00", currency: "MXN" }, "money saves cannot replay sibling scheduling edits");
    assert.match(working.price.serviceStart, /^2026-09-01T18:30/);
    assert.equal(service.snapshot.commercialTerms.amount, "1000.00", "a proposal is not a ledger amendment");
    await page.reload();
    await open("route");
    await page.getByText("Sucursal Norte", { exact: false }).last().waitFor();
    await page.getByText("Sucursal guardada", { exact: false }).last().waitFor();
    await open("inventory");
    await page.getByTestId("button-add-inventory-item").click();
    await page.getByTestId("input-new-item-name").fill("Late added box");
    await page.getByTestId("input-new-item-quantity").fill("2");
    await page.getByTestId("button-save-new-item").click();
    await save("inventory");
    assert.equal(working.inventory.items.length, 2);
    assert.equal(service.snapshot.inventory.length, 1);
    assert.equal(writes.some(item => /\/inventory/.test(item.path)), false, "draft inventory must never mutate the accepted quote");
    assert.match(await page.getByTestId("service-inventory-article-count").innerText(), /3 artículos/);
    const chatRequest = page.waitForRequest(req => req.url().endsWith("/inventory/chat"));
    await page.getByTestId("input-chat-message").fill("Cambia las cajas a tres y agrega una mesa larga");
    await page.getByTestId("button-send-message").click();
    await chatRequest;
    assert.equal(await page.getByTestId("button-add-inventory-item").count(), 0, "the shared locked editor hides its add control while Clara is responding");
    assert.equal(await page.getByTestId("service-working-save-inventory").isDisabled(), true);
    releaseChat();
    await page.getByTestId("service-working-truck-size-notice-driver").waitFor();
    assert.match(await page.getByTestId("service-inventory-article-count").innerText(), /6 artículos/);
    assert.match(await page.getByTestId("service-inventory-weight").innerText(), /130 kg/);
    assert.match(await page.getByTestId("service-inventory-volume").innerText(), /6 m³/);
    assert.match(await page.getByTestId("service-working-truck-size-notice-driver").innerText(), /Mesa larga/);
    assert.equal(working.inventory.items.length, 2, "Clara proposes a draft, never writes the original or working inventory automatically");
    assert.equal(serviceChats.length, 1);
    assert.equal(serviceChats[0].expectedPreparationVersion, preparation.version);
    assert.equal(serviceChats[0].expectedReviewVersion, undefined, "service requests must not use the Commercial quote version");
    await save("inventory");
    assert.equal(working.inventory.items.length, 3);
    assert.equal(service.snapshot.inventory.length, 1);
    await open("delivery");
    await page.getByTestId("service-inventory-recalculate-range").click();
    await page.getByTestId("service-price-range-result").waitFor();
    assert.equal(estimateCalls, 1);
    assert.equal(working.price.proposedTotal, "1500.00", "a range preview does not change the price");
    await page.locator("#working-proposed-total").fill("1600.00");
    assert.equal(await page.getByTestId("service-price-range-result").count(), 0, "editing invalidates the displayed preview");
    assert.equal(await page.getByTestId("service-inventory-recalculate-range").isDisabled(), true);
    await save("price");
    await page.reload();
    await open("inventory");
    assert.match(await page.getByTestId("service-inventory-article-count").innerText(), /6 artículos/);
    await open("contact");
    await page.locator("#working-contact-phone").fill("5555556666");
    forceConflict = true;
    await page.getByTestId("service-working-save-contact").click();
    await page.getByTestId("service-working-refresh-stale").waitFor();
    assert.equal(await page.locator("#working-contact-phone").inputValue(), "5555556666", "errors preserve drafts");
    assert.equal(await page.getByTestId("service-working-save-contact").isDisabled(), true);
    await page.getByTestId("service-working-refresh-stale").click();
    await page.waitForFunction(() => (document.querySelector("#working-contact-phone") as HTMLInputElement)?.value === "5533334444");
    await open("delivery");
    assert.equal(await page.getByTestId("service-working-finance").count(), 0, "CX preparation alone is not financial authority");
    permissions = ["*"];
    await page.reload();
    await page.getByTestId("service-working-details-workspace").waitFor();
    await open("delivery");
    await page.getByText("Ofertas, pagos y ajustes", { exact: true }).waitFor();
    assert.ok(financeReads > 0);
    assert.equal(await page.getByTestId("service-preparation").count(), 0,
      "execution readiness follows completed preparation instead of crowding the checklist");
    assert.equal(await page.getByRole("button", { name: "Registrar salida real", exact: true }).count(), 0,
      "preparing never offers an actual departure command");
    const previousFinanceReads = financeReads;
    await Promise.all([
      page.waitForResponse(response => response.url().includes("/finance") && response.request().method() === "GET"),
      page.getByRole("button", { name: "Actualizar finanzas", exact: true }).click(),
    ]);
    assert.ok(financeReads > previousFinanceReads, "refresh re-reads linked quote finances without invoking a provider");
    service.fulfillment = { commitment: { companyName: "Mover sintético", status: "pending",
      startsAt: "2026-09-01T18:30:00Z", endsAt: "2026-09-01T20:30:00Z", timezone: "America/Mexico_City" } };
    await page.reload();
    await open("allocation");
    const commitment = page.getByTestId("service-fulfillment-commitment");
    assert.match(await commitment.innerText(), /Mover sintético/);
    assert.match(await commitment.innerText(), /America\/Mexico_City/);
    assert.match(await commitment.innerText(), /pending/);
    assert.doesNotMatch(await commitment.innerText(), /confirmado de Operaciones/, "a pending partner proposal is not a confirmed Operations commitment");
    await page.getByRole("tab", { name: "Actividad e historial" }).click();
    await page.getByTestId("shared-service-activity").waitFor();
    await page.getByText("Pasó el servicio a preparación", { exact: true }).waitFor();
    await page.getByText("Cotización sintética enviada", { exact: true }).waitFor();
    assert.equal(await page.getByText("Pasó el servicio a preparación", { exact: true }).count(), 1);
    await page.getByRole("tab", { name: "Espacio de etapa" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await open("contact");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.getByTestId("later-readiness-area").count(), 0, "duplicate approvals and legacy checklist are removed, not hidden behind another accordion");
    for (const section of ["contact", "route", "inventory", "appointment", "allocation", "price"]) {
      await open(section === "appointment" ? "estimate" : section === "price" ? "delivery" : section);
      const checkbox = page.getByTestId(`service-working-review-${section}`);
      if (!await checkbox.isChecked()) {
        const nextVersion = preparation.version + 1;
        // Review is server-controlled; wait for its returned revision rather
        // than requiring the checkbox to flip synchronously after the click.
        await checkbox.click();
        await page.locator(`[data-testid="service-working-details-workspace"][data-revision="${nextVersion}"]`).waitFor();
        await page.waitForFunction(section => (document.querySelector(`[data-testid="service-working-review-${section}"]`) as HTMLInputElement)?.checked === true, section);
      }
    }
    // All sections collapsed reproduces the reported dead end. Both controls
    // and readiness must remain visible outside every accordion.
    const collapse = async () => {
      for (const item of await page.locator('[data-testid^="guided-step-"][aria-expanded="true"]').all()) await item.click();
      assert.equal(await page.locator('[data-testid^="guided-step-"][aria-expanded="true"]').count(), 0);
    };
    await collapse();
    await page.getByTestId("service-complete-preparation").waitFor();
    assert.equal(await page.getByTestId("service-progression").count(), 1);
    assert.equal(await page.getByTestId("service-complete-preparation").evaluate(el => !!el.closest("li, details, [hidden]")), false);
    assert.equal(await page.getByText("Sin asignación aceptada vigente", { exact: true }).count(), 0,
      "partner reference reports are not stage prerequisites");
    assert.equal(await page.getByTestId("service-preparation").count(), 0, "execution follows completion of preparation, not its checklist");
    assert.equal(await page.getByTestId("guided-review-steps").evaluate(el => {
      const next = document.querySelector('[data-testid="service-progression"]');
      return !!next && !!(el.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING);
    }), true, "checklist is followed by the next action");
    await page.getByRole("tab", { name: "Todos los detalles", exact: true }).click();
    await page.getByText("Sin asignación aceptada vigente", { exact: true }).waitFor();
    await page.getByTestId("service-optional-notes").waitFor();
    await page.locator("#working-delivery-note").fill("Saved optional handoff note");
    await page.getByTestId("service-working-save-delivery").click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="service-working-save-delivery"]') as HTMLButtonElement)?.disabled);
    assert.equal(working.delivery.note, "Saved optional handoff note");
    await page.getByRole("tab", { name: "Espacio de etapa", exact: true }).click();
    assert.equal(await page.getByTestId("service-optional-notes").isVisible(), false);
    assert.equal(await page.getByTestId("service-complete-preparation").isEnabled(), true,
      "missing assignment/payment readiness is not a prerequisite for completing reviewed subsections");
    await open("contact");
    await page.locator("#working-contact-phone").fill("unsaved");
    await collapse();
    assert.equal(await page.getByTestId("service-complete-preparation").isDisabled(), true);
    assert.match(await page.getByTestId("service-progression-status").innerText(), /sin guardar/);
    await page.reload(); await open("delivery"); await collapse();
    failCompletion = true;
    await page.getByTestId("service-complete-preparation").click();
    await page.getByRole("alert").getByText("Synthetic completion unavailable").waitFor();
    assert.equal(await page.getByTestId("service-complete-preparation").isEnabled(), true);
    assert.equal(service.stage, "preparing");
    forceConflict = true;
    await page.getByTestId("service-complete-preparation").click();
    await page.getByTestId("service-working-refresh-stale").waitFor();
    assert.equal(await page.getByTestId("service-complete-preparation").isDisabled(), true);
    await page.getByTestId("service-working-refresh-stale").click();
    await page.waitForFunction(() => !(document.querySelector('[data-testid="service-complete-preparation"]') as HTMLButtonElement)?.disabled);
    let releaseCompletion!: () => void;
    completionGate = new Promise<void>(resolve => { releaseCompletion = resolve; });
    const completionRequest = page.waitForRequest(req => req.url().endsWith("/commands/complete_preparation"));
    await page.getByTestId("service-complete-preparation").dblclick();
    await completionRequest;
    assert.equal(await page.getByTestId("service-complete-preparation").isDisabled(), true);
    assert.match(await page.getByTestId("service-progression-status").innerText(), /verificando/);
    releaseCompletion(); completionGate = null;
    await page.getByTestId("service-ready-waiting").waitFor();
    await page.getByTestId("service-ready-waiting").getByText("Lista para servicio", { exact: true }).waitFor();
    await page.getByTestId("service-preparation").waitFor();
    assert.equal(await page.getByTestId("service-preparation").count(), 1, "readiness is never duplicated");
    assert.equal(writes.filter(item => item.command === "complete_preparation").length, 3, "one failed attempt, one stale attempt, one successful command despite double click");
    assert.equal(writes.some(item => ["approve_operations", "approve_cx", "edit_operations", "edit_cx"].includes(item.command)), false);
    assert.equal(await page.getByTestId("service-complete-preparation").count(), 0);
    assert.equal(await page.getByTestId("service-working-details-workspace").filter({ visible: true }).count(), 0,
      "the ready waiting stage does not contain full preparation editors");
    const departure = page.getByRole("button", { name: "Registrar salida real", exact: true });
    assert.equal(await departure.count() === 0 || await departure.isDisabled(), true,
      "actual departure retains factual assignment and execution checks");
    await page.getByTestId("service-preparation").scrollIntoViewIfNeeded();
    assert.equal(await page.getByTestId("service-preparation").isVisible(), true);
    await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
    await page.getByTestId("service-ready-waiting").scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "progression remains reachable at 200% zoom");
    await page.evaluate(() => { document.documentElement.style.zoom = ""; });
    permissions = [C.SERVICE_READ, C.SERVICE_CX_PREPARE];
    await page.reload(); await page.getByTestId("service-ready-waiting").waitFor();
    assert.match(await page.getByTestId("service-preparation").innerText(), /Tu rol activo no permite registrar/);
    assert.equal(await page.getByRole("button", { name: "Registrar salida real", exact: true }).count(), 0);
    permissions = ["*"];
    await page.goto(`${origin}/admin/dashboard/services/prep?lang=es&workspace=admin-operations`);
    await page.getByTestId("service-ready-waiting").waitFor();
    assert.equal(await page.getByTestId("service-preparation").count(), 1, "Operations uses the same ready waiting stage");
    await mkdir("generated-artifacts", { recursive: true });
    await page.getByTestId("service-ready-waiting").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "generated-artifacts/service-subsection-completion.jpg" });
    await page.getByRole("tab", { name: "Todos los detalles", exact: true }).click();
    await open("route");
    assert.equal(await page.getByTestId("service-branch-browse-from").isEnabled(), true,
      "authorized staff can correct a completed preparation before departure");
    await page.getByTestId("service-branch-browse-from").click();
    await page.getByTestId("service-branch-option-from-saved-branch").click();
    await save("route");
    assert.equal(working.route.fromBranchId, "saved-branch");
    assert.equal(working.route.toBranchId, "saved-branch");
    assert.equal(working.reviews.route, undefined);
    assert.equal(working.reviews.price, undefined);
    assert.equal(working.reviews.allocation, undefined);
    assert.equal(preparation.sectionReview.completed, false);
    assert.ok(working.preparationCompletion.invalidatedAt);
    await page.reload();
    await page.getByRole("tab", { name: "Espacio de etapa", exact: true }).click();
    await open("route");
    assert.equal(await page.getByTestId("service-working-review-route").isChecked(), false);
    assert.equal(await page.getByTestId("service-branch-browse-from").isEnabled(), true);
    preparation.workspaceAvailable = false;
    await page.reload();
    await page.getByTestId("service-working-details-unavailable").filter({ visible: true }).waitFor();
    await page.getByRole("tab", { name: "Todos los detalles" }).click();
    await page.getByText("Datos capturados en la entrega operativa", { exact: true }).click();
    await page.getByText("Saved origin", { exact: true }).first().waitFor();

    // Independently exercise legacy route projections, catalog recovery and
    // permission loss with synthetic services only.
    const branchA = branches[1], branchB = branches[0];
    for (const direction of ["into_storage", "out_of_storage", "transfer"]) {
      reset();
      service.stage = "preparing";
      delete service.snapshot.endpointIdentities;
      service.snapshot.storage = { serviceMode: "branch_connected", storageMoveType: direction,
        storageBranchSnapshot: direction === "transfer" ? { transfer: { origin: branchA, destination: branchB } } : branchB };
      working = initialServiceWorkingDetails(service, {});
      working.route = { fromAddress: "Saved origin", toAddress: "Saved destination", originAccess: "Old access", destinationAccess: "" };
      preparation.workingDetails = working;
      await page.goto(`${origin}/admin/dashboard/services/prep?lang=es&workspace=admin-customer-care`, { waitUntil: "domcontentloaded" });
      await open("route");
      const endpoint = direction === "out_of_storage" ? "from" : "to";
      await page.getByTestId(`working-${endpoint === "from" ? "origin" : "destination"}-address`).locator("..").locator("..")
        .getByText(branchB.name, { exact: false }).waitFor();
      if (direction === "transfer") await page.getByText(branchA.name, { exact: false }).last().waitFor();
    }
    let releaseCatalog!: () => void;
    catalogGate = new Promise(resolve => { releaseCatalog = resolve; });
    await page.reload();
    await open("route");
    await page.getByTestId("service-working-route-branches-loading-to").waitFor();
    await page.getByTestId("service-working-route-retained-to").getByText(branchB.name, { exact: false }).waitFor();
    catalogFailed = true;
    catalogGate = null;
    releaseCatalog();
    await page.getByTestId("service-working-route-branches-error-to").waitFor();
    assert.equal(await page.getByTestId("service-working-route-branches-unresolved-to").count(), 0);
    await page.getByTestId("service-branch-browse-to").click();
    catalogFailed = false;
    await page.getByTestId("service-branch-retry-to").click();
    await page.getByTestId("service-branch-option-to-saved-branch").waitFor();
    await page.getByRole("button", { name: "Cerrar selector de sucursal" }).click();
    working.route.toBranchId = "retired-branch";
    working.route.toPlaceId = "retired-place";
    await page.reload();
    await open("route");
    await page.getByTestId("service-working-route-branches-unresolved-to").waitFor();
    await page.getByTestId("service-branch-browse-to").click();
    await page.getByTestId("service-branch-option-to-saved-branch").click();
    await save("route");
    assert.equal(working.route.toBranchId, branchB.id);
    assert.equal(working.route.toPlaceId, branchB.googlePlaceId);
    assert.equal(working.route.fromBranchId, branchA.id);
    assert.equal(working.route.originAccess, "Old access");
    await page.reload();
    await open("route");
    await page.getByText(branchB.name, { exact: false }).last().waitFor();
    await page.getByText(branchA.name, { exact: false }).last().waitFor();
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/service-route-branches.png", fullPage: true });
    await page.getByRole("button", { name: "Quitar sucursal seleccionada" }).last().click();
    await save("route");
    await page.reload();
    await open("route");
    await page.getByTestId("service-working-route-branches-missing-to").waitFor();
    assert.equal(working.route.toBranchId, "", "an explicit clear stays clear after reload");
    assert.equal(working.route.fromBranchId, branchA.id);
    permissions = [C.SERVICE_READ];
    await page.reload();
    await open("route");
    assert.equal(await page.getByTestId("service-branch-browse-from").isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Quitar sucursal seleccionada" }).isDisabled(), true);
    assert.equal(await page.getByTestId("service-working-save-route").isDisabled(), true);
    assert.equal(await page.getByTestId("service-complete-preparation").isDisabled(), true);
    assert.match(await page.getByTestId("service-progression-status").innerText(), /Tu rol activo no permite finalizar/);
    permissions = ["*"];
    reset(); service.stage = "preparing"; preparation.version = 1;
    delete service.snapshot.serviceStart;
    delete service.snapshot.timezone;
    delete service.snapshot.appointmentContext;
    working = initialServiceWorkingDetails(service, {});
    preparation.workingDetails = working;
    const historicalSnapshot = JSON.stringify(service.snapshot);
    await page.reload();
    await open("estimate");
    assert.equal(await page.getByLabel("Zona horaria", { exact: true }).inputValue(), "");
    assert.equal(await page.getByTestId("service-working-save-appointment").isDisabled(), true);
    await page.getByLabel("Seleccionar ciudad configurada", { exact: true }).click();
    await page.getByRole("option", { name: /Tijuana/ }).click();
    assert.equal(await page.getByLabel("Zona horaria", { exact: true }).inputValue(), "America/Tijuana");
    await page.locator("#working-service-start").fill("2020-01-01T10:30");
    await save("appointment");
    assert.equal(working.appointment.serviceStart, "2020-01-01T18:30:00.000Z");
    assert.equal(working.appointment.timezone, "America/Tijuana");
    assert.equal(JSON.stringify(service.snapshot), historicalSnapshot, "capturing an explicit working appointment leaves unknown history unchanged");
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Synthetic preparation browser failure", JSON.stringify({ writes, errors, body: await page.locator("body").innerText().catch(() => "") }));
    throw error;
  } finally {
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
