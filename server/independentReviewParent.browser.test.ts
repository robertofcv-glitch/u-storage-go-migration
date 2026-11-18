import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { salesStage } from "@shared/quoteSalesWorkspace";
import { resolveLocalTime } from "@shared/cityTime";

test("real review parent isolates edits and completes explicit final delivery and manual queue handoff", { timeout: 240000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "independent-review-parent-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [{ name: "review-parent-identity", enforce: "pre",
      resolveId(source) { if (source === "@/hooks/useAuth" || source.endsWith("/hooks/useAuth")) return "\0review-parent-identity"; },
      load(id) {
        if (id !== "\0review-parent-identity") return;
        return `const user={id:"reviewer",effectivePermissions:["module:quotes","action:quotes:manage"]};
          export const useAuth=()=>({user,sessionData:{user,isImpersonated:false}});
          export const useCurrentIdentity=()=>({data:{user},error:null,sessionId:"fixture"});`;
      },
    }, (await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/ReviewJourney.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.stack || error.message));
  const quote: any = {
    id: "review-one", commercialStage: "under_review", workflowStatus: "under_review", workflowMode: "dispatch",
    quoteReviewVersion: 0, updatedAt: "2030-01-01T00:00:00Z",
    fromAddress: "Uno 100, Ciudad de México, México", toAddress: "Dos 200, Ciudad de México, México",
    contactName: "Saved Customer", contactEmail: "saved@example.test", contactPhone: "5550000000",
    inventoryItems: [{ id: "chair", itemName: "Chair", quantity: 2, category: "chairs" }],
    quoteServices: [], quoteAddOns: [], estimatedCost: "1000", estimatedCostHigh: "2000", estimatedCurrency: "MXN",
  };
  const state: any = {
    details: { originAccess: "Piso 1, elevador sí, estacionamiento disponible, acceso libre",
      destinationAccess: "Piso 0, elevador no, estacionamiento disponible, acceso libre",
      agreedHours: "3 hours", specialRequirements: "None" },
    checklist: {}, checkEvidence: {}, missing: [], offers: [], calculated: false,
    routeCities: { classification: "local",
      pickup: { cityId: "cdmx", city: "Ciudad de México", timezone: "America/Mexico_City" },
      destination: { cityId: "cdmx", city: "Ciudad de México", timezone: "America/Mexico_City" } },
    preparationDraft: {}, callSummary: { text: "Saved call summary" },
  };
  const commands: Array<{ path: string; body: any }> = [];
  let failPreview = false, conflictApproval = false, pauseContactSave = false;
  let handoffJourney = false, customerSends = 0, testSends = 0, preparations = 0, progressions = 0;
  let releaseContactSave: (() => void) | undefined;
  const advance = () => { quote.quoteReviewVersion++; quote.updatedAt = new Date(Date.now() + quote.quoteReviewVersion).toISOString(); };
  await context.route("**/api/**", async route => {
    const request = route.request(), p = new URL(request.url()).pathname;
    const body = request.method() === "GET" ? null : request.postDataJSON();
    if (body) commands.push({ path: p, body });
    if (p === "/api/scheduling/cities") return route.fulfill({ json: [
      { id: "cdmx", name: "Ciudad de México", timezone: "America/Mexico_City", isActive: true },
    ] });
    if (p === "/api/admin/quotes/review-one") return route.fulfill({ json: quote });
    if (p.endsWith("/commercial")) return route.fulfill({ json: {
      // Mirrors the real read: stored classification plus the shared placement.
      stage: quote.commercialStage, workQueueStage: salesStage(quote),
      administrativelyAdvanced: !!quote.finalReview?.administrativeProgression,
      version: quote.quoteReviewVersion, ambiguous: false,
      creatorId: null, ownerId: null, ownerAtSendId: null, ownerAtConfirmationId: null,
      transitions: [], audit: [], safeguards: { currentSend: customerSends > 0,
        fullyPaid: false, hasFundsOrUncertainty: false },
    } });
    if (p === "/api/admin/quotes/eligible-owners") return route.fulfill({ json: { teamMembers: [] } });
    if (handoffJourney && p.endsWith("/administrative-progression")) {
      if (body) {
        assert.equal(body.acknowledgeNoSend, true);
        assert.equal(customerSends, 1);
        progressions++;
        quote.finalReview.administrativeProgression = { kind: "delivery_confirmed" };
      }
      return route.fulfill({ json: { canManage: true, available: true,
        advanced: progressions > 0, emailRecorded: customerSends > 0 } });
    }
    if (handoffJourney && p.endsWith("/sent-followup")) return route.fulfill({ json: {
      quoteNumber: "UG-HANDOFF", paymentState: "unpaid",
      artifactPath: "/api/admin/quotes/review-one/final-offers/handoff-offer/pdf",
      revisions: [{ id: "handoff-offer", version: 1, amount: "1500.00", currency: "MXN", status: "current" }],
      finance: { offer: state.offers[0], timezone: "America/Mexico_City",
        received: "0", verified: "0", balance: "1500.00", payable: false,
        confirmation: { confirmed: false, eligible: false, blocker: "full_payment_required" },
        receipts: [], exceptions: [], followups: [] },
      acknowledgment: null, sendEvidence: { currentSend: true, acceptedAt: state.offers[0].acceptedAt,
        providerEvidence: { offerRevisionId: "handoff-offer", messageId: "synthetic-message" } },
      lastProviderEvidence: null, reminders: [], toku: { links: [], events: [], blocked: true },
      canOperate: true, canRecover: false, emailReady: false,
    } });
    if (handoffJourney && p.endsWith("/final-offers")) {
      if (body) {
        preparations++;
        assert.equal(body.guided, true);
        assert.equal(body.amount, "1500.00");
        assert.equal(body.hostedUrl || "", "");
        state.offers = [{ id: "handoff-offer", version: 1, amount: body.amount, currency: body.currency,
          deadline: "2035-07-15T15:00:00Z", guidedCurrent: true, deliveryState: "prepared",
          paymentRequest: { method: "no_link" },
          paymentReadiness: { state: "no_link", ready: false, dispatchReady: true },
          snapshot: { taxInclusiveTotal: true, contractMode: "common_policy", quote: { ...quote },
            agreedServiceStart: "2035-07-16T15:00:00Z", serviceTimezone: "America/Mexico_City" } }];
      }
      return route.fulfill({ json: body ? state.offers[0] : state.offers });
    }
    if (handoffJourney && p.includes("/final-offers/handoff-offer/")) {
      if (p.endsWith("/test-readiness")) return route.fulfill({ json: {
        ready: true, recipient: "reviewer@example.test", recipientName: "Reviewer",
        intent: "synthetic-test-intent", payloadHash: "synthetic-payload",
        outcome: testSends ? { state: "accepted" } : null,
      } });
      if (p.endsWith("/email-preview")) return route.fulfill({ json: {
        html: "<p>Isolated quotation preview · 1500.00 MXN</p>", subject: "Cotización UG-HANDOFF · v1",
        recipient: quote.contactEmail, recipientName: quote.contactName, version: 1, language: "es",
        paymentLinkPending: true, testPayloadHash: "synthetic-payload",
        attachment: { filename: "Cotizacion_final_v1.pdf", url: `${p.replace("email-preview", "pdf")}`, sha256: "synthetic" },
      } });
      if (p.endsWith("/test-send")) {
        testSends++;
        assert.equal(customerSends, 0);
        assert.equal(quote.commercialStage, "under_review");
        return route.fulfill({ json: { state: "accepted" } });
      }
      if (p.endsWith("/send")) {
        customerSends++;
        assert.deepEqual(body.recipientBinding, {
          name: quote.contactName, email: quote.contactEmail, phone: quote.contactPhone,
        });
        state.offers[0].acceptedAt = "2030-01-01T12:00:00Z";
        state.offers[0].deliveryState = "accepted";
        quote.commercialStage = "sent";
        quote.finalReview = { manualSendConfirmationRequired: true };
        return route.fulfill({ json: { state: "accepted" } });
      }
      throw new Error(`Unexpected handoff request: ${p}`);
    }
    if (p.startsWith("/api/admin/services")) return route.fulfill({ json: [] });
    if (p.endsWith("/review-workspace")) return route.fulfill({ json: { editable: true } });
    if (p.endsWith("/sourcing")) return route.fulfill({ json: handoffJourney
      ? { required: true, route: "direct", current: { id: "accepted-assignment", status: "accepted" }, readiness: [] }
      : { required: false, readiness: [] } });
    if (p.endsWith("/manual-sourcing")) return route.fulfill({ json: { ready: true, route: null, editable: true } });
    if (p.endsWith("/addon-catalog")) return route.fulfill({ json: { addOns: [], retainedSelections: [] } });
    if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [] } });
    if (p === "/api/ustorage/branches") return route.fulfill({ json: { branches: [] } });
    if (p.endsWith("/review-contact/preview")) {
      if (failPreview) return route.fulfill({ status: 503, json: { code: "CONTACT_SETUP_REQUIRED" } });
      return route.fulfill({ json: { token: "fixture-token", expiresAt: Date.now() + 600000,
        customer: { id: "customer", name: quote.contactName }, affected: [], protected: [],
        before: quote, after: body } });
    }
    if (p.endsWith("/review-contact/save")) {
      if (pauseContactSave) await new Promise<void>(resolve => { releaseContactSave = resolve; });
      return route.fulfill({ status: 409, json: { message: "Contact changed" } });
    }
    if (p.endsWith("/review-workspace/recalculate")) {
      assert.deepEqual(body, { expectedReviewVersion: quote.quoteReviewVersion });
      advance(); state.calculated = true;
      state.estimateApplicability = { state: "recalculated_current", changes: [], evidenceId: "saved-range",
        range: { low: 1000, high: 2000, currency: "MXN" } };
      return route.fulfill({ json: { quote } });
    }
    if (p.endsWith("/final-review")) {
      if (body) {
        assert.equal(body.expectedReviewVersion, quote.quoteReviewVersion);
        if (conflictApproval) {
          conflictApproval = false; advance();
          return route.fulfill({ status: 409, json: { message: "Review changed" } });
        }
        if (body.withdraw) assert.deepEqual(Object.keys(body).sort(), ["expectedReviewVersion", "withdraw"]);
        else assert.deepEqual(body.details, state.details, "sibling commands use saved details");
        assert.equal("contactOutcome" in body, false);
        advance();
        if (body.withdraw) state.checklist[body.withdraw] = false;
        else if (typeof body.estimateConfirmed === "boolean") state.checklist.pricing = body.estimateConfirmed;
        else {
          const keys = body.guidedStep === "inventory" ? ["inventory", "scope"] :
            body.guidedStep === "price" ? ["timing"] : body.guidedStep ? [body.guidedStep] : body.validate;
          for (const key of keys) state.checklist[key] = true;
          if (body.preparationDraft) state.preparationDraft = body.preparationDraft;
          if (body.guidedStep === "price") state.guidedPriceEvidence = {
            id: "agreement", reviewVersion: quote.quoteReviewVersion, amount: body.preparationDraft.amount,
            currency: body.preparationDraft.currency, appointmentInstant: resolveLocalTime(
              body.preparationDraft.agreedServiceStart, body.preparationDraft.serviceTimezone).toISOString(),
          };
        }
        return route.fulfill({ json: { quoteReviewVersion: quote.quoteReviewVersion } });
      }
      return route.fulfill({ json: { ...state, quoteReviewVersion: quote.quoteReviewVersion } });
    }
    return route.fulfill({ json: [] });
  });
  const open = async (step: string) => {
    const button = page.getByTestId(`guided-step-${step}`);
    if (await button.getAttribute("aria-expanded") !== "true") await button.click();
  };
  const contactInput = page.locator("#review-email-review-one");
  const checked = async (label: string) => {
    await page.waitForFunction(name => (document.querySelector(`[aria-label="${name}"]`) as HTMLInputElement)?.checked, label);
  };
  try {
    const base = `http://127.0.0.1:${address.port}`;
    await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60000 });
    await contactInput.fill("unsaved@example.test");
    assert.equal(await page.getByLabel("Contact confirmed", { exact: true }).isDisabled(), true);
    // Inventory first; never visit or approve Customer or Route first.
    await open("inventory");
    await page.getByLabel("Inventory confirmed", { exact: true }).click();
    await checked("Inventory confirmed");
    assert.equal(quote.contactEmail, "saved@example.test");
    assert.equal(await contactInput.inputValue(), "unsaved@example.test");
    // A failed preview must not turn into a blocker in Route.
    await open("contact"); failPreview = true;
    await page.getByTestId("review-contact-propagation").getByRole("button", { name: "Save changes", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "technical setup" }).waitFor();
    await open("route");
    assert.equal(await page.getByRole("button", { name: "Save cities", exact: true }).count(), 0);
    assert.equal(await page.getByRole("combobox", { name: "Origin city", exact: true }).count(), 0);
    assert.equal(await page.getByText("Customer details have unsaved changes", { exact: false }).filter({ visible: true }).count(), 0);
    await page.getByLabel("Addresses confirmed", { exact: true }).click();
    await checked("Addresses confirmed");
    // Keep real notes in a mounted sibling editor across calculation and price.
    await page.getByRole("button", { name: "Edit origin and destination access notes", exact: true }).click();
    await page.getByLabel("Origin access", { exact: true }).fill("Unsaved access note");
    await open("inventory");
    await page.getByRole("button", { name: "Edit inventory", exact: true }).click();
    await page.getByTestId("button-increase-quantity-chair").click();
    await page.keyboard.press("Escape");
    await open("estimate");
    await page.getByRole("button", { name: "Recalculate range", exact: true }).click();
    await page.getByTestId("guided-review-content-estimate").getByText("Recalculated range matches saved addresses and inventory.", { exact: true }).waitFor();
    assert.equal(state.checklist.contact, undefined);
    assert.equal(await contactInput.inputValue(), "unsaved@example.test");
    await open("price");
    await page.locator("#guided-service-amount").fill("1500.00");
    await page.locator("#guided-service-start").fill("2035-07-16T09:00");
    const priceSection = page.getByTestId("final-price-section");
    await priceSection.getByRole("button", { name: "Recalculate range", exact: true }).click();
    await page.getByRole("button", { name: "Discard changes", exact: true }).waitFor();
    assert.equal(await page.locator("#guided-service-amount").inputValue(), "1500.00");
    assert.equal(await page.locator("#guided-service-start").inputValue(), "2035-07-16T09:00");
    assert.equal(await contactInput.inputValue(), "unsaved@example.test");
    assert.equal(state.preparationDraft.amount, undefined);
    // Reload explicitly discards the stale editor; other parent cases below
    // retain their original independently drafted route/inventory checks.
    await page.reload();
    await contactInput.fill("unsaved@example.test");
    await open("route");
    await page.getByRole("button", { name: "Edit origin and destination access notes", exact: true }).click();
    await page.getByLabel("Origin access", { exact: true }).fill("Unsaved access note");
    await open("inventory");
    await page.getByRole("button", { name: "Edit inventory", exact: true }).click();
    await page.getByTestId("button-increase-quantity-chair").click();
    await page.keyboard.press("Escape");
    await open("price");
    await page.locator("#guided-service-amount").fill("1500.00");
    await page.locator("#guided-service-start").fill("2035-07-16T09:00");
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    assert.equal(state.preparationDraft.amount, "1500.00");
    assert.equal(quote.inventoryItems[0].quantity, 2, "calculation and price never submit the parent inventory draft");
    await open("inventory");
    await page.getByRole("button", { name: "Edit inventory", exact: true }).click();
    assert.match(await page.getByTestId("inventory-item-chair").innerText(), /x3/);
    assert.equal(await page.getByRole("button", { name: "Save inventory", exact: true }).isDisabled(), true,
      "the unsaved parent draft retains its stale-version protection after sibling writes");
    await page.keyboard.press("Escape");
    await open("route");
    assert.equal(await page.getByLabel("Origin access", { exact: true }).inputValue(), "Unsaved access note");
    await open("inventory");
    conflictApproval = true;
    await page.getByLabel("Inventory confirmed", { exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "version no longer permits" }).waitFor();
    assert.equal(await page.getByLabel("Inventory confirmed", { exact: true }).isChecked(), true);
    assert.equal(await contactInput.inputValue(), "unsaved@example.test");
    await open("delivery");
    assert.equal(await page.getByTestId("guided-prepare-offer").isDisabled(), true);
    await page.getByText("Customer details have unsaved changes", { exact: false }).filter({ visible: true }).waitFor();
    // Reload keeps saved approvals/agreement; it never persists unsaved contacts.
    await page.reload();
    await contactInput.waitFor();
    assert.equal(await contactInput.inputValue(), "saved@example.test");
    await open("route"); await checked("Addresses confirmed");
    await open("inventory"); await checked("Inventory confirmed");
    await open("price"); await page.getByTestId("guided-agreement-confirmed").waitFor();
    // Reverse order after reload, with a contact save actually in flight.
    await open("contact");
    await contactInput.fill("still-unsaved@example.test");
    failPreview = false; pauseContactSave = true;
    await page.getByTestId("review-contact-propagation").getByRole("button", { name: "Save changes", exact: true }).click();
    await page.getByRole("button", { name: "Confirm save", exact: true }).click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.disabled);
    releaseContactSave!(); pauseContactSave = false;
    await page.getByText("The confirmation expired, records changed", { exact: false }).waitFor();
    await open("route");
    await page.getByLabel("Addresses confirmed", { exact: true }).click();
    await page.waitForFunction(() => !(document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
    await page.getByLabel("Addresses confirmed", { exact: true }).click();
    await checked("Addresses confirmed");
    // Advanced entry point retains contact edits without blanket disabling.
    state.checklist.contact = true;
    state.checklist.pricing = true;
    state.offers = [{ id: "prepared", version: 1, amount: "1500.00", currency: "MXN",
      deadline: "2035-07-15T15:00:00Z", guidedCurrent: true, deliveryState: "prepared",
      paymentReadiness: { state: "existing", ready: true, dispatchReady: true },
      snapshot: { quote: { contactEmail: "saved@example.test" }, serviceTimezone: "America/Mexico_City" } }];
    state.delivery = { email: { ready: true }, whatsapp: { ready: false } };
    await page.getByRole("button", { name: "Show finance", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "Send email", exact: true }).isDisabled(), true,
      "even a prepared offer with all approvals cannot send while contact edits remain");
    await page.getByRole("button", { name: "Recalculate range", exact: true }).click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("#quote-workspace-finance button"))
      .some(button => button.textContent?.trim() === "Recalculate range" && !(button as HTMLButtonElement).disabled));
    await page.waitForFunction(() => {
      const label = Array.from(document.querySelectorAll("#quote-workspace-finance label"))
        .find(label => label.textContent?.trim() === "Contact confirmed");
      return label?.querySelector("input")?.disabled === false;
    });
    assert.equal(await page.getByRole("checkbox", { name: "Contact confirmed", exact: true }).isDisabled(), false,
      "withdrawing saved authority does not require saving contact edits");
    const routeCheck = page.getByRole("checkbox", { name: "Route & access", exact: true });
    await routeCheck.click();
    await page.waitForFunction(() => !Array.from(document.querySelectorAll("label")).find(el =>
      el.textContent?.trim() === "Route & access")?.querySelector("input")?.checked);
    assert.equal(await page.getByRole("button", { name: "Prepare final offer", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "Show stage", exact: true }).click();
    await open("contact");
    assert.equal(await contactInput.inputValue(), "still-unsaved@example.test");
    await page.getByLabel("Contact confirmed", { exact: true }).click();
    await page.waitForFunction(() => !(document.querySelector('[aria-label="Contact confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(await page.getByLabel("Contact confirmed", { exact: true }).isDisabled(), true,
      "confirming again requires the contact draft to be saved");
    assert.equal(quote.contactEmail, "saved@example.test");
    assert.equal(commands.filter(command => command.path.endsWith("/final-offers")).length, 0);
    assert.equal(commands.filter(command => command.path.endsWith("/review-workspace")).length, 0);
    // Customer is not initially visited when its saved approval already exists.
    // The legacy card and guided editor are mutually exclusive in dispatch.
    state.checklist = { contact: true };
    // Explicitly retire agreement authority for this stale-draft case. Do not
    // depend on a malformed appointment timestamp to make the evidence stale.
    state.guidedPriceEvidence = null;
    await page.goto(`${base}?warmReview=1`);
    await page.waitForFunction(() => document.querySelector('[data-testid="guided-step-route"]')?.getAttribute("aria-expanded") === "true");
    assert.equal(await page.getByTestId("review-contact-propagation").count(), 0,
      "no permanent second contact editor is mounted outside the dispatch accordion");
    await open("contact");
    assert.equal(await page.getByTestId("review-contact-propagation").count(), 1);
    await contactInput.fill("approved-customer-draft@example.test");
    await page.getByLabel("Contact confirmed", { exact: true }).click();
    await page.waitForFunction(() => !(document.querySelector('[aria-label="Contact confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(await page.getByLabel("Contact confirmed", { exact: true }).isDisabled(), true);
    await open("route");
    await page.getByLabel("Addresses confirmed", { exact: true }).click();
    await checked("Addresses confirmed");
    await open("contact");
    assert.equal(await contactInput.inputValue(), "approved-customer-draft@example.test");
    await open("delivery");
    assert.equal(await page.getByTestId("guided-prepare-offer").isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Send email", exact: true }).count(), 0,
      "the stale guided draft offers no sending action");
    await page.getByRole("button", { name: "Show finance", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "Send email", exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("checkbox", { name: "Contact confirmed", exact: true }).isDisabled(), true);
    // Positive coverage uses the real parent/components with simulated HTTP
    // contracts. Exact frozen bytes and authoritative writes are tested in the
    // finalOffers database suite; this browser is not provider/mailbox evidence.
    handoffJourney = true;
    state.offers = []; state.checklist = {}; state.guidedPriceEvidence = null;
    state.preparationDraft = {}; state.callSummary = null;
    state.details = { originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "" };
    state.delivery = { email: { ready: true, reason: "synthetic" }, whatsapp: { ready: true } };
    await page.goto(base);
    await contactInput.waitFor();
    await page.getByLabel("Contact confirmed", { exact: true }).click(); await checked("Contact confirmed");
    await open("route");
    await page.getByLabel("Addresses confirmed", { exact: true }).click(); await checked("Addresses confirmed");
    await open("inventory");
    await page.getByLabel("Inventory confirmed", { exact: true }).click(); await checked("Inventory confirmed");
    await open("estimate");
    await page.getByLabel("Estimate confirmed", { exact: true }).click(); await checked("Estimate confirmed");
    await open("price");
    await page.locator("#guided-service-amount").fill("1500.00");
    await page.locator("#guided-service-start").fill("2035-07-16T09:00");
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    // A valid agreement completes this step and the real parent automatically
    // opens Delivery. The persisted confirmation remains mounted but collapsed.
    await page.getByTestId("guided-agreement-confirmed").waitFor({ state: "attached" });
    assert.equal(state.guidedPriceEvidence.appointmentInstant, "2035-07-16T15:00:00.000Z");
    await page.reload();
    // Hydration automatically opens the first pending section. Do not race
    // that effect with a toggle click that would close the same section.
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="guided-review-progress"]')?.textContent === "6 of 7" &&
      document.querySelector('[data-testid="guided-step-delivery"]')?.getAttribute("aria-expanded") === "true");
    await page.getByTestId("guided-prepare-offer").click();
    await page.getByRole("button", { name: "Review email", exact: true }).waitFor();
    assert.equal(preparations, 1); assert.equal(customerSends, 0);
    await page.getByRole("button", { name: "Review email", exact: true }).click();
    await page.getByRole("dialog").getByText("saved@example.test", { exact: false }).first().waitFor();
    assert.match(await page.getByRole("dialog").getByRole("link", { name: /PDF/ }).getAttribute("href") || "",
      /final-offers\/handoff-offer\/pdf/);
    await page.getByRole("dialog").getByRole("button", { name: "Send me test", exact: true }).click();
    await page.getByText("Test accepted by provider. Receipt and reading are not confirmed.", { exact: true }).first().waitFor();
    assert.equal(testSends, 1); assert.equal(customerSends, 0); assert.equal(salesStage(quote), "under_review");
    await page.getByRole("button", { name: "Close preview", exact: true }).click();
    await page.getByRole("button", { name: "Send email", exact: true }).click();
    assert.equal(customerSends, 0, "confirmation alone does not send");
    await page.getByTestId("confirm-offer-send").click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="offer-send-confirmation"]'));
    assert.equal(customerSends, 1);
    assert.equal(salesStage(quote), "under_review", "provider acceptance does not move the work queue");
    await page.getByTestId("quote-administrative-advance").getByRole("button", { name: "Advance", exact: true }).waitFor();
    const order = ["guided-delivery-agreement-summary", "guided-delivery-payment", "guided-delivery-email", "quote-administrative-advance"];
    assert.equal(await page.evaluate(ids => ids.every((id, index) => index === 0 ||
      !!(document.querySelector(`[data-testid="${ids[index - 1]}"]`)!.compareDocumentPosition(
        document.querySelector(`[data-testid="${id}"]`)!) & Node.DOCUMENT_POSITION_FOLLOWING)), order), true);
    assert.equal(await page.getByRole("button", { name: "Send email", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "Advance", exact: true }).click();
    await page.getByRole("button", { name: "Confirm progression", exact: true }).click();
    await page.locator("#sent-quote-followup").waitFor();
    assert.equal(progressions, 1); assert.equal(customerSends, 1); assert.equal(salesStage(quote), "sent");
    await page.reload();
    await page.locator("#sent-quote-followup").waitFor();
    assert.equal(customerSends, 1, "reload and queue progression never dispatch another email");
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Independent parent state:", (await page.locator("body").innerText()).slice(-7000), errors);
    throw error;
  } finally {
    releaseContactSave?.();
    await context.close(); await browser.close(); await vite.close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
