import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { resolveLocalTime } from "@shared/cityTime";

test("seven real parent sections agree with saved controls through preparation, preview and isolated sending", { timeout: 240000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "review-completion-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "cache"),
    plugins: [{ name: "synthetic-review-identity", enforce: "pre",
      resolveId(source) { if (source === "@/hooks/useAuth" || source.endsWith("/hooks/useAuth")) return "\0synthetic-review-identity"; },
      load(id) { if (id === "\0synthetic-review-identity") return `
        const user={id:"reviewer",effectivePermissions:["module:quotes","action:quotes:manage"]};
        export const useAuth=()=>({user,sessionData:{user,isImpersonated:false}});
        export const useCurrentIdentity=()=>({data:{user},error:null,sessionId:"fixture"});`; },
    }, (await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/",
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/ReviewJourney.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000); page.setDefaultNavigationTimeout(60000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const quote: any = {
    id: "review-one", commercialStage: "under_review", workflowStatus: "under_review", workflowMode: "dispatch",
    quoteReviewVersion: 0, updatedAt: "2030-01-01T00:00:00Z", sourcingRequired: true,
    fromAddress: "Uno 100, Ciudad de México, México", toAddress: "Dos 200, Ciudad de México, México",
    contactName: "Synthetic Customer", contactEmail: "synthetic@example.test", contactPhone: "5550000000",
    inventoryItems: [{ id: "chair", itemName: "Chair", quantity: 2 }], quoteServices: [], quoteAddOns: [],
    estimatedCost: "1000", estimatedCostHigh: "2000", estimatedCurrency: "MXN",
  };
  const state: any = {
    details: { originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "" },
    checklist: {}, checkEvidence: {}, offers: [], calculated: true, sourcingRequired: true,
    estimateApplicability: { state: "original_reused", range: { low: 1000, high: 2000, currency: "MXN" }, changes: [], evidenceId: "original" },
    routeCities: { classification: "local",
      pickup: { cityId: "cdmx", city: "Ciudad de México", timezone: "America/Mexico_City" },
      destination: { cityId: "cdmx", city: "Ciudad de México", timezone: "America/Mexico_City" } },
    preparationDraft: { originCityId: "cdmx", destinationCityId: "cdmx", serviceTimezone: "America/Mexico_City",
      terms: "Historical custom terms", exclusions: "Historical excluded service", termsConfirmed: false,
      policyVersion: "old-policy", paymentInstructions: "Old unapproved instructions", paymentAuthorization: "" },
    callSummary: null,
    delivery: { email: { ready: true, reason: "synthetic" }, whatsapp: { ready: false, reason: "isolated" } },
  };
  let manualMode = true, failSave = false, delaySourcing = false;
  let releaseSourcing: (() => void) | undefined;
  const manual: any = { ready: true, route: "manual", version: 1, reviewVersion: 0, commercialVersion: 0,
    editable: true, confirmation: { id: "offline-assignment", note: "Assignment managed offline by Commercial." },
    reviewConfirmation: null, blocker: null };
  let sends = 0, preparations = 0, previews = 0;
  const advance = () => {
    quote.quoteReviewVersion++;
    manual.reviewVersion = quote.quoteReviewVersion;
    quote.updatedAt = new Date(Date.now() + quote.quoteReviewVersion).toISOString();
  };
  const offer = () => state.offers[0];
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (url.hostname !== "127.0.0.1") return route.abort();
    if (!p.startsWith("/api/")) return route.continue();
    const body = req.method() === "GET" ? null : req.postDataJSON();
    if (p === "/api/scheduling/cities") return route.fulfill({ json: [{ id: "cdmx", name: "Ciudad de México", timezone: "America/Mexico_City", isActive: true }] });
    if (p === "/api/admin/quotes/review-one") return route.fulfill({ json: quote });
    if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: quote.commercialStage,
      version: 0, ambiguous: false, transitions: [], audit: [] } });
    if (p.startsWith("/api/admin/services")) return route.fulfill({ json: [] });
    if (p.endsWith("/review-workspace")) return route.fulfill({ json: { editable: true } });
    if (p.endsWith("/sourcing")) {
      const snapshot = { required: true, enabled: true, editable: true, readiness: [], route: manualMode ? "manual" : "direct",
        version: manual.version, reviewVersion: manual.reviewVersion, issue: null, history: [],
        current: manualMode ? null : { id: "accepted-mover", status: "accepted", respondedBy: "mover-reviewer",
          respondedAt: "2030-01-01T12:00:00Z", packet: {} } };
      if (delaySourcing) await new Promise<void>(resolve => { releaseSourcing = resolve; });
      return route.fulfill({ json: snapshot });
    }
    if (p.endsWith("/sourcing/partners")) return route.fulfill({ json: { partners: [] } });
    if (p.endsWith("/manual-sourcing")) return route.fulfill({ json: { ...manual, route: manualMode ? "manual" : "direct" } });
    if (p.endsWith("/manual-sourcing/assignment-check")) {
      manual.reviewConfirmation = body.checked ? { actorId: "reviewer", at: "2030-01-01T12:00:00Z" } : null;
      advance();
      return route.fulfill({ json: manual });
    }
    if (p.endsWith("/addon-catalog")) return route.fulfill({ json: { addOns: [], retainedSelections: [] } });
    if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [] } });
    if (p === "/api/ustorage/branches") return route.fulfill({ json: { branches: [] } });
    if (p.endsWith("/final-review")) {
      if (body) {
        assert.equal(body.expectedReviewVersion, quote.quoteReviewVersion);
        if (failSave) { failSave = false; return route.fulfill({ status: 503, json: { message: "Synthetic save unavailable" } }); }
        advance();
        if (body.withdraw) {
          for (const key of body.withdraw === "inventory" ? ["inventory", "scope"] : [body.withdraw]) {
            state.checklist[key] = false; delete state.checkEvidence[key];
          }
        } else if (typeof body.estimateConfirmed === "boolean") state.checklist.pricing = body.estimateConfirmed;
        else if (body.agreementAction === "edit") state.guidedPriceEvidence = null;
        else {
          const accessChanged = body.details.originAccess !== state.details.originAccess || body.details.destinationAccess !== state.details.destinationAccess;
          state.details = body.details;
          if (accessChanged) {
            state.checklist.scope = false;
            state.guidedPriceEvidence = null;
          }
          if (body.preparationDraft) {
            if (body.guidedStep === "price") {
              for (const field of ["terms", "exclusions", "termsConfirmed", "policyVersion", "paymentInstructions", "paymentAuthorization", "paymentProvider", "hostedUrl", "linkVerification"])
                assert.equal(field in body.preparationDraft, false, `price/date must not submit ${field}`);
            }
            state.preparationDraft = { ...state.preparationDraft, ...body.preparationDraft };
          }
          const keys = body.guidedStep === "inventory" ? ["inventory", "scope"] :
            body.guidedStep === "price" ? ["timing"] : body.guidedStep ? [body.guidedStep] : body.validate;
          for (const key of keys) {
            state.checklist[key] = true;
            state.checkEvidence[key] = { actorId: "reviewer", at: "2030-01-01T12:00:00Z" };
          }
          if (body.guidedStep === "price") state.guidedPriceEvidence = {
            id: `agreement-${quote.quoteReviewVersion}`, actorId: "reviewer", at: "2030-01-01T12:00:00Z",
            amount: state.preparationDraft.amount, currency: state.preparationDraft.currency,
            appointmentInstant: resolveLocalTime(state.preparationDraft.agreedServiceStart, state.preparationDraft.serviceTimezone).toISOString(),
          };
        }
        return route.fulfill({ json: { quoteReviewVersion: quote.quoteReviewVersion } });
      }
      return route.fulfill({ json: { ...state, quoteReviewVersion: quote.quoteReviewVersion,
        missing: [] } });
    }
    if (p.endsWith("/final-offers") && body) {
      preparations++;
      assert.equal(body.guided, true);
      assert.equal(body.paymentInstructions, "");
      assert.equal(body.hostedUrl, undefined);
      assert.equal(body.amount, state.preparationDraft.amount);
      assert.equal(body.agreedServiceStart, state.guidedPriceEvidence.appointmentInstant);
      state.offers = [{ id: "synthetic-offer", version: 1, guided: true, guidedCurrent: true,
        amount: body.amount, currency: "MXN", deadline: "2035-07-16T12:00:00Z",
        snapshot: { contractMode: "common_policy", quote: { contactName: quote.contactName, contactEmail: quote.contactEmail, contactPhone: quote.contactPhone }, terms: body.terms, exclusions: body.exclusions,
          taxInclusiveTotal: body.amount, serviceTimezone: "America/Mexico_City",
          agreedServiceStart: body.agreedServiceStart },
        paymentRequest: {}, paymentReadiness: { state: "no_link", ready: true, dispatchReady: true }, deliveryState: "prepared" }];
      return route.fulfill({ json: offer() });
    }
    if (p.endsWith("/test-readiness")) return route.fulfill({ json: { ready: false, reason: "isolated" } });
    if (p.endsWith("/email-preview")) {
      previews++;
      assert.equal(offer().snapshot.agreedServiceStart, state.guidedPriceEvidence.appointmentInstant);
      return route.fulfill({ json: { html: "<p>Exact synthetic quotation</p>", subject: "Synthetic quotation",
        recipient: quote.contactEmail, recipientName: quote.contactName, version: 1, language: "es", paymentLinkPending: true } });
    }
    if (p.endsWith("/send")) {
      sends++; assert.ok(previews > 0);
      offer().deliveryState = "accepted"; offer().acceptedAt = "2030-01-01T12:00:00Z";
      quote.offers = state.offers;
       return route.fulfill({ json: { state: "accepted" } });
    }
    return route.fulfill({ json: [] });
  });
  const open = async (step: string) => {
    const header = page.getByTestId(`guided-step-${step}`);
    if (await header.getAttribute("aria-expanded") !== "true") await header.click();
  };
  const status = async (step: string, done: boolean) => {
    await page.waitForFunction(({ step, done }) => {
      const text = document.querySelector(`[data-testid="guided-step-${step}"]`)?.textContent || "";
      return text.includes(done ? "Done" : "Pending");
    }, { step, done });
  };
  const check = async (label: string) => {
    const input = page.getByRole("checkbox", { name: label, exact: true });
    await input.click();
    await page.waitForFunction(label => (document.querySelector(`[aria-label="${label}"]`) as HTMLInputElement)?.checked, label);
  };
  try {
    await page.goto(`http://127.0.0.1:${address.port}/?warmReview=1`);
    await open("contact"); await check("Contact confirmed"); await status("contact", true);
    await open("route"); await check("Addresses confirmed"); await status("route", true);
    assert.equal(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked(), true);
    assert.doesNotMatch(await page.getByTestId("guided-step-route").innerText(), /Complete floor/);
    await open("inventory"); await check("Inventory confirmed"); await status("inventory", true);
    await open("estimate"); await check("Estimate confirmed"); await status("estimate", true);
    await open("allocation"); await check("Assignment confirmed"); await status("allocation", true);
    await open("price");
    const priceOnly = page.getByTestId("price-date-only");
    assert.equal(await priceOnly.locator("#guided-terms, #guided-exclusions, #guided-policy, [id^=guided-payment-]").count(), 0,
      "contract and payment editors are absent from price/date");
    assert.ok(await page.evaluate(() => !!(document.querySelector('[data-testid="final-appointment-box"]')!
      .compareDocumentPosition(document.querySelector('[data-testid="final-price-section"]')!) & Node.DOCUMENT_POSITION_FOLLOWING)),
      "date/time is presented before price");
    await page.locator("#guided-service-amount").fill("1500");
    await page.locator("#guided-service-start").fill("2035-07-16T09:00");
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await status("price", true);
    await open("price");
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    assert.equal(state.preparationDraft.terms, "Historical custom terms");
    assert.equal(state.preparationDraft.termsConfirmed, false);
    assert.equal(await page.getByTestId("guided-review-progress").innerText(), "6 of 7");
    await page.getByRole("button", { name: "Show details", exact: true }).click();
    const checklist = page.getByRole("complementary", { name: "Pending review checks" });
    await checklist.getByText("1 pending section", { exact: false }).waitFor();
    await page.getByTestId("archived-quote-contract").locator("summary").click();
    await page.getByTestId("archived-quote-contract").getByText("Historical custom terms", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("archived-quote-contract").locator("input,textarea,button").count(), 0);
    assert.equal(await checklist.locator("li").count(), 7, "details projects the same seven sections");
    await page.getByRole("button", { name: "Show stage", exact: true }).click();
    await open("delivery");
    assert.equal(await page.getByTestId("guided-prepare-offer").isDisabled(), false);
    assert.equal(await page.getByTestId("quote-payment-preparation").count(), 1);
    const agreementId = state.guidedPriceEvidence.id;
    assert.equal(await page.locator("#guided-payment-instructions, #guided-payment-authorization, #guided-payment-verification").count(), 0);
    await page.locator("#guided-payment-url").fill("http://payments.example.com/synthetic");
    assert.equal(await page.getByTestId("guided-prepare-offer").isDisabled(), true);
    await status("price", true);
    await page.locator("#guided-payment-url").fill("https://payments.example.com/synthetic");
    assert.equal(await page.getByTestId("guided-prepare-offer").isDisabled(), false);
    assert.equal(state.guidedPriceEvidence.id, agreementId, "payment edits never clear price/date confirmation");
    assert.equal(await page.getByTestId("guided-prepare-offer").isDisabled(), false, "a safe pasted URL needs no hidden narrative");
    assert.equal(state.guidedPriceEvidence.id, agreementId);
    await page.locator("#guided-payment-url").fill("");
    assert.equal(await page.getByText("Before preparing the offer, document floor", { exact: false }).count(), 0);
    await status("route", true); await status("price", true);
    await page.reload();
    await status("price", true);
    await open("price"); await page.getByTestId("guided-agreement-confirmed").waitFor();
    // Notes are genuinely optional. They stay blank through actual preparation
    // and explicit delivery. Archived contract content never blocks the journey.
    // Failed withdrawal retains checked evidence. Successful withdrawal and
    // recheck update summary and progress without touching the saved data.
    await open("contact"); failSave = true;
    await page.getByLabel("Contact confirmed", { exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "service is unavailable" }).first().waitFor();
    await status("contact", true);
    assert.equal(await page.getByLabel("Contact confirmed", { exact: true }).isChecked(), true);
    await page.getByLabel("Contact confirmed", { exact: true }).click(); await status("contact", false);
    await check("Contact confirmed"); await status("contact", true);
    // Change the date in its own box, retaining price and archived history.
    await open("price");
    await page.getByTestId("final-appointment-box").getByRole("button", { name: "Edit date", exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.id === "guided-service-start");
    assert.equal(Number(await page.locator("#guided-service-amount").inputValue()), 1500);
    await page.locator("#guided-service-start").fill("2035-07-18T11:30");
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await page.getByTestId("guided-agreement-confirmed").waitFor(); await status("price", true);
    // Wire money formatting differs from guided display normalization. Neither
    // this nor an older, delayed sibling read creates unsaved staff edits.
    state.preparationDraft.amount = "1500"; state.preparationDraft.subtotal = "1500";
    state.guidedPriceEvidence.amount = "1500";
    delaySourcing = true;
    const navigation = page.reload({ waitUntil: "domcontentloaded" });
    await navigation;
    await status("allocation", true);
    await open("delivery");
    assert.equal(state.details.originAccess, "");
    assert.equal(state.details.destinationAccess, "");
    assert.equal(state.details.specialRequirements, "");
    assert.equal(state.callSummary, null);
    await page.waitForFunction(() => !!document.querySelector('[data-testid="guided-prepare-offer"]'));
    delaySourcing = false; releaseSourcing?.();
    await page.waitForFunction(() => !(document.querySelector('[data-testid="guided-prepare-offer"]') as HTMLButtonElement)?.disabled);
    await status("price", true);
    assert.equal(await page.getByRole("button", { name: "Discard changes", exact: true }).count(), 0);
    // Accepted-Mover authority uses the same section status without borrowing
    // a manual confirmation from a previous route.
    manualMode = false; await page.reload(); await status("allocation", true);
    await open("allocation");
    await page.getByText("Partner-level acceptance", { exact: true }).waitFor();
    await open("delivery");
    await page.getByTestId("guided-prepare-offer").click();
    await page.getByRole("button", { name: "Send email", exact: true }).waitFor();
    assert.equal(preparations, 1); assert.equal(sends, 0);
    assert.equal(await page.getByTestId("saved-payment-link").count(), 1, "one customer payment area precedes delivery");
    assert.equal(await page.getByTestId("quote-payment-record").count(), 0, "payment is not duplicated inside the guided email area");
    assert.equal(await page.getByTestId("quote-payment-preparation").count(), 0, "frozen payment editing requires reprepare");
    await page.getByRole("button", { name: "Review email", exact: true }).click();
    assert.equal(await page.getByRole("dialog").getByRole("button", { name: "Send quotation", exact: true }).count(), 0,
      "the guided preview does not duplicate the inline customer-send action");
    await page.getByRole("dialog").getByRole("button", { name: "Close preview", exact: true }).click();
    await page.getByRole("button", { name: "Send email", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    assert.equal(sends, 0, "opening preview never sends");
    await page.getByRole("dialog").getByRole("button", { name: /Confirm|Send email/ }).click();
    await status("delivery", true);
    assert.equal(sends, 1); assert.ok(previews >= 2, "Confirmation revalidates the exact frozen recipient");
    assert.equal(await page.getByTestId("guided-review-progress").innerText(), "7 of 7");
    await page.reload(); await status("delivery", true);
    assert.equal(await page.getByTestId("guided-review-progress").innerText(), "7 of 7");
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Review completion state:", (await page.locator("body").innerText()).slice(-10000), errors);
    throw error;
  } finally {
    delaySourcing = false; releaseSourcing?.();
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
