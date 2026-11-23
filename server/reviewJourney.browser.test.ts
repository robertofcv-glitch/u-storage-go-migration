import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { estimateInventoryLoad } from "../shared/inventoryLoad";

test("actual review workspace keeps Clara and list drafts synchronized across save, retry, reload and quote changes", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "review-journey-browser-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [{ name: "review-current-policy-fixture", enforce: "pre",
      resolveId(source) { if (source === "@/hooks/useAuth" || source.endsWith("/hooks/useAuth")) return "\0review-policy.ts"; },
      load(id) {
        if (id !== "\0review-policy.ts") return;
        return `const user={id:"review-fixture",activePlatformRole:"review-manager",
          effectivePermissions:["module:quotes","action:quotes:manage"]};
          const sessionData={user,isImpersonated:false};
          export const useAuth=()=>({user,sessionData,identityError:null});
          export const useCurrentIdentity=()=>({data:sessionData,error:null,sessionId:"review-session"});`;
      },
    }, (await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/ReviewJourney.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  let failure = false, conflict = false, delay = false, release: (() => void) | undefined;
  const requests: any[] = [], saves: any[] = [];
  const quotes: Record<string, any> = Object.fromEntries(["review-one", "review-two"].map(id => [id, {
    id, commercialStage: "under_review", workflowStatus: "under_review", workflowMode: "dispatch",
    quoteReviewVersion: 0, updatedAt: "2026-01-01T00:00:00Z", createdAt: "2026-01-01",
    fromAddress: "Origin", toAddress: "Destination", moveDate: "2030-01-01", homeSize: "studio",
    contactName: "Customer", contactEmail: "synthetic@example.test", contactPhone: "5550000000",
    estimatedCost: "1000", estimatedCostHigh: "2000", estimatedCurrency: "MXN", quoteServices: [], quoteAddOns: [],
    inventoryItems: [{ id: `${id}-chair`, itemName: id === "review-one" ? "Chair" : "Other quote chair", quantity: 2, room: "living", category: "chairs", notes: "Keep customer notes" }],
  }]));
  const categories = [{ key: "chairs", avgWeightKg: 20, avgVolumeM3: 1 }];
  for (const q of Object.values(quotes)) {
    q.inventoryLoad = estimateInventoryLoad(q.inventoryItems, categories);
    q.customerEstimate = { totalItems: 999, totalWeightKg: 9999, totalVolumeM3: 999 };
  }
  const contactSaves: any[] = [];
  const reviewStates: Record<string, any> = {};
  let contactConflict = true;
  let manualConfirmed = false;
  await context.route("**/api/**", async route => {
    const p = new URL(route.request().url()).pathname;
    const id = p.split("/")[4], q = quotes[id];
    if (p.endsWith("/manual-sourcing")) return route.fulfill({ json: {
      ready: true, blocker: null, route: "manual", editable: true, version: 1, reviewVersion: q?.quoteReviewVersion || 0,
      commercialVersion: 1, agreementId: null, appointment: null, timezone: "America/Mexico_City",
      amount: "1500.00", currency: "MXN", authority: null, confirmation: manualConfirmed
        ? { id: "manual-receipt", actorId: "real-review-administrator", at: "2030-01-01T12:00:00Z", reason: "Deliberate deferral without resources" } : null,
      reviewConfirmation: manualConfirmed
        ? { id: "explicit-check", actorId: "real-review-administrator", at: "2030-01-01T12:00:00Z" } : null,
    } });
    if (p.endsWith("/sourcing")) return route.fulfill({ json: { route: "manual", version: 1,
      reviewVersion: q?.quoteReviewVersion || 0, commercialVersion: 1, required: true, current: null } });
    if (p.endsWith("/review-contact/preview")) {
      const after = route.request().postDataJSON();
      return route.fulfill({ json: { token: "synthetic-reviewed-token", expiresAt: Date.now() + 600000, customer: { id: "customer", name: "Synthetic" },
        before: { contactName: q.contactName, contactEmail: q.contactEmail, contactPhone: q.contactPhone }, after,
        affected: [{ id: "review-one", quoteNumber: "Q-ONE", stage: "under_review" }, { id: "review-two", quoteNumber: "Q-TWO", stage: "under_review" }],
        protected: [{ id: "closed", quoteNumber: "Q-CLOSED", stage: "completed", reason: "Closed lifecycle record" }] } });
    }
    if (p.endsWith("/review-contact/save")) {
      const body = route.request().postDataJSON(); contactSaves.push(body);
      if (contactConflict) { contactConflict = false; return route.fulfill({ status: 409, json: { message: "Contact changed; preview again" } }); }
      for (const quote of Object.values(quotes)) {
        Object.assign(quote, { contactName: body.contactName, contactEmail: body.contactEmail, contactPhone: body.contactPhone });
        quote.quoteReviewVersion++; quote.updatedAt = new Date().toISOString();
      }
      return route.fulfill({ json: { saved: true } });
    }
    if (p === "/api/clara/config") return route.fulfill({ json: { availability: "ready", name: "Clara", greeting: "Hello", greetingEs: "Hola" } });
    if (p.endsWith("/review-inventory/chat")) {
      const b = route.request().postDataJSON(); requests.push(b);
      if (delay) await new Promise<void>(resolve => { release = resolve; });
      if (failure) return route.fulfill({ status: 502, json: { message: "Provider unavailable" } });
      let next = b.inventory;
      if (b.message === "add") next = [...next, { id: "draft-box", name: "Box", room: "living", category: "boxes", quantity: 3, notes: null }];
      if (b.message === "remove") next = next.filter((item: any) => item.id !== "draft-box");
      return route.fulfill({ json: { response: `Reply to ${b.message}`, reviewItems: next } });
    }
    if (p.endsWith("/review-workspace")) {
      if (route.request().method() === "PATCH") {
        const b = route.request().postDataJSON(); saves.push(b);
        if (conflict) return route.fulfill({ status: 409, json: { message: "Quote changed while the workspace was open" } });
        q.inventoryItems = b.inventoryItems.map((item: any, index: number) => ({ ...item, id: item.id || `saved-${index}` }));
        q.inventoryLoad = estimateInventoryLoad(q.inventoryItems, categories);
        q.quoteReviewVersion++; q.updatedAt = new Date().toISOString();
        q.estimatedCost = q.estimatedCostHigh = null;
        return route.fulfill({ json: { quote: q } });
      }
      return route.fulfill({ json: { editable: true } });
    }
    if (q && p === `/api/admin/quotes/${id}`) return route.fulfill({ json: q });
    if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: "under_review", version: 0, safeguards: {}, transitions: [], audit: [] } });
    if (p.endsWith("/final-review")) {
      const state = reviewStates[id] ||= { details: {}, checklist: {}, checkEvidence: {} };
      if (route.request().method() === "PATCH") {
        const body = route.request().postDataJSON();
        state.details = body.details || state.details;
        if (body.guidedStep === "contact") {
          state.checklist.contact = true;
          state.checkEvidence.contact = { actorId: "review-admin", actorName: "Review admin", at: "2030-01-01T12:00:00Z" };
        } else if (body.guidedStep === "route") {
          state.checklist.route = true;
          state.checkEvidence.route = { actorId: "review-admin", actorName: "Review admin", at: "2030-01-01T12:00:00Z" };
        } else if (body.guidedStep === "inventory") {
          state.checklist.inventory = true; state.checklist.scope = true;
          state.checkEvidence.inventory = { actorId: "review-admin", actorName: "Review admin", at: "2030-01-01T12:00:00Z" };
          state.checkEvidence.scope = { actorId: "review-admin", actorName: "Review admin", at: "2030-01-01T12:00:00Z" };
        }
        q.quoteReviewVersion++;
      }
      return route.fulfill({ json: { quoteReviewVersion: q?.quoteReviewVersion || 0, details: state.details, checklist: state.checklist,
        checkEvidence: state.checkEvidence, missing: ["pricing"], calculated: false, offers: [], calculationState: "unknown", preparationDraft: {} } });
    }
    if (p.endsWith("/addon-catalog")) return route.fulfill({ json: { addOns: [], retainedSelections: [] } });
    if (p === "/api/ustorage/branches") return route.fulfill({ json: { branches: [] } });
    if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [] } });
    if (p === "/api/features") return route.fulfill({ json: { features: {}, outboundPaused: true } });
    return route.fulfill({ json: [] });
  });
  try {
    const base = `http://127.0.0.1:${address.port}`;
    // Cold Vite dependency compilation has its own readiness budget; keep
    // normal review interactions on the stricter default timeout.
    await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60000 });
    // Keep the entire shared chat and review form consistently in English.
    await page.evaluate(() => localStorage.setItem("i18nextLng", "en"));
    await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
     const guidedSteps = page.getByTestId("guided-review-steps");
     await guidedSteps.waitFor();
     assert.deepEqual(await guidedSteps.locator("ol > li > button").evaluateAll(buttons =>
       buttons.map(button => button.getAttribute("data-testid"))), [
       "guided-step-contact", "guided-step-route", "guided-step-inventory", "guided-step-estimate",
       "guided-step-allocation", "guided-step-price", "guided-step-delivery",
     ]);
     await page.waitForFunction(() => document.querySelector('[data-testid="guided-step-contact"]')?.getAttribute("aria-expanded") === "true");
     assert.match(await page.getByTestId("guided-review-progress").innerText(), /^0 of 7$/);
    await page.getByLabel("Contact email", { exact: true }).fill("corrected@example.test");
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await page.getByText("Q-CLOSED", { exact: true }).waitFor();
    assert.equal(contactSaves.length, 0, "preview never writes contacts");
    await page.getByRole("button", { name: "Confirm save", exact: true }).click();
    await page.getByText("The confirmation expired, records changed", { exact: false }).waitFor();
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await page.getByRole("button", { name: "Confirm save", exact: true }).click();
    await page.waitForFunction(() => (document.querySelector('[id="review-email-review-one"]') as HTMLInputElement)?.value === "corrected@example.test");
    await page.getByRole("button", { name: "Save changes", exact: true }).waitFor({ state: "visible" });
    assert.equal(contactSaves.length, 2);
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/guided-review-desktop.png", animations: "disabled" });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "guided review fits mobile");
    await page.screenshot({ path: "generated-artifacts/guided-review-mobile.png", animations: "disabled" });
     await page.getByLabel("Contact confirmed", { exact: true }).click();
     await page.waitForFunction(() => document.querySelector('[data-testid="guided-review-progress"]')?.textContent?.includes("1 of 7"));
     assert.equal(await page.getByLabel("Contact confirmed", { exact: true }).isChecked(), true,
       "manual contact confirmation checks only after the server responds");
     await page.getByTestId("guided-step-inventory").click();
     assert.equal(await page.getByTestId("guided-step-inventory").getAttribute("aria-expanded"), "true",
        "inventory must be opened explicitly after contact is confirmed");
      assert.match(await page.getByTestId("guided-review-progress").innerText(), /^1 of 7$/,
        "opening inventory does not complete its confirmation");
       assert.equal(await page.getByTestId("review-inventory-articles").locator("dd").innerText(), "2");
       assert.equal(await page.getByTestId("review-inventory-weight").locator("dd").innerText(), "40");
       assert.equal(await page.getByTestId("review-inventory-volume").locator("dd").innerText(), "2");
       assert.ok(await page.getByTestId("review-inventory-summary").evaluate(el => {
         const confirmation = document.querySelector('[aria-label="Inventory confirmed"]')!;
         return confirmation.closest("label")?.previousElementSibling === el
           && el.getBoundingClientRect().bottom <= confirmation.getBoundingClientRect().top;
       }), "summary appears immediately before inventory confirmation");
       assert.ok(await page.getByTestId("review-inventory-summary").evaluate(el =>
         [...el.querySelectorAll("dl > div")].every(metric => {
           const rect = metric.getBoundingClientRect();
           return rect.x >= 0 && rect.right <= innerWidth && metric.scrollWidth <= metric.clientWidth;
         })), "all three metrics are readable on mobile");
       await page.getByTestId("review-inventory-summary").screenshot({ path: "generated-artifacts/review-inventory-summary-mobile.png" });
      await page.getByLabel("Inventory confirmed", { exact: true }).click();
      await page.waitForFunction(() => document.querySelector('[data-testid="guided-review-progress"]')?.textContent?.includes("2 of 7"));
      assert.equal(await page.getByLabel("Inventory confirmed", { exact: true }).isChecked(), true,
        "inventory confirmation records its inventory and scope checks");
    await page.setViewportSize({ width: 1440, height: 1000 });
    const showStage = async () => {
      const button = page.getByRole("button", { name: "Show stage", exact: true });
      if (await button.isVisible()) await button.click();
      await page.getByTestId("guided-review-steps").waitFor();
    };
    const openInventory = async () => {
      await showStage();
      const step = page.getByTestId("guided-step-inventory");
      if (await step.getAttribute("aria-expanded") !== "true") await step.click();
      await step.locator("..").getByRole("button", { name: "Edit inventory", exact: true }).click();
    };
    await openInventory();
    const dialog = page.getByRole("dialog");
    const send = async (message: string) => {
      await page.getByTestId("input-chat-message").fill(message);
      await page.getByTestId("button-send-message").click();
      await page.getByTestId("button-send-message").waitFor();
      await page.waitForFunction(() => !(document.querySelector('[data-testid="input-chat-message"]') as HTMLTextAreaElement)?.disabled);
    };
    await send("question");
    assert.equal(saves.length, 0);
    await send("add");
    await page.getByTestId("inventory-item-draft-box").waitFor();
    await page.getByTestId("button-increase-quantity-review-one-chair").click();
    await send("question after list");
    assert.equal(requests.at(-1).inventory.find((item: any) => item.id === "review-one-chair").quantity, 3);
    assert.ok(requests.at(-1).conversationHistory.some((m: any) => m.content === "Reply to add"));
    await send("remove");
    assert.equal(await page.getByTestId("inventory-item-draft-box").count(), 0);
    failure = true;
    await send("failed turn");
    await dialog.getByTestId("clara-chat-error").waitFor();
    assert.equal(await page.getByTestId("input-chat-message").inputValue(), "failed turn");
    failure = false;
    await send("retry");
    assert.ok(!requests.at(-1).conversationHistory.some((m: any) => m.content === "failed turn"));
    delay = true;
    await page.getByTestId("input-chat-message").fill("slow question");
    await page.getByTestId("button-send-message").click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="input-chat-message"]') as HTMLTextAreaElement)?.disabled);
    // Child typing state is propagated to the parent in an effect.
    await page.waitForFunction(() => [...document.querySelectorAll("button")]
      .some(button => button.textContent === "Save inventory" && button.disabled));
    assert.equal(await dialog.getByRole("button", { name: "Save inventory", exact: true }).isDisabled(), true);
    assert.equal(await page.getByTestId("button-increase-quantity-review-one-chair").count(), 0);
    release!(); delay = false;
    await page.waitForFunction(() => !(document.querySelector('[data-testid="input-chat-message"]') as HTMLTextAreaElement)?.disabled);
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/review-inventory-desktop.png", animations: "disabled" });
    await dialog.getByRole("button", { name: "Save inventory", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(saves.length, 1);
    assert.equal(saves[0].inventoryItems.length, 1);
    assert.equal(saves[0].inventoryItems[0].quantity, 3);
    assert.equal(saves[0].inventoryItems[0].notes, "Keep customer notes");
    // The real save invalidates the quote; reopening the visited step must show
    // saved values without a page reload or an estimate recalculation.
    await showStage();
    if (await page.getByTestId("guided-step-inventory").getAttribute("aria-expanded") !== "true")
      await page.getByTestId("guided-step-inventory").click();
    await page.waitForFunction(() => document.querySelector('[data-testid="review-inventory-articles"] dd')?.textContent === "3");
    assert.equal(await page.getByTestId("review-inventory-weight").locator("dd").innerText(), "60");
    assert.equal(await page.getByTestId("review-inventory-volume").locator("dd").innerText(), "3");
    await page.reload();
    await openInventory();
    assert.equal(await page.getByTestId("inventory-item-draft-box").count(), 0);
    assert.match(await page.getByTestId("inventory-item-review-one-chair").innerText(), /x3/);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: "generated-artifacts/review-inventory-mobile.png", animations: "disabled" });
    assert.ok(await dialog.evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.x >= 0 && box.right <= innerWidth && box.y >= 0 && box.bottom <= innerHeight;
    }));
    conflict = true;
    await page.getByTestId("button-increase-quantity-review-one-chair").click();
    await dialog.getByRole("button", { name: "Save inventory", exact: true }).click();
    await dialog.getByText("Quote changed while the workspace was open", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/api/admin/quotes/review-two")),
      page.getByRole("button", { name: "Switch quote" }).click(),
    ]);
    await openInventory();
    await page.getByTestId("inventory-item-review-two-chair").waitFor();
    assert.equal(await page.getByTestId("inventory-item-review-one-chair").count(), 0);
    await send("other quote");
    assert.equal(requests.at(-1).expectedReviewVersion, quotes["review-two"].quoteReviewVersion);
    assert.equal(requests.at(-1).inventory[0].name, "Other quote chair");
    assert.ok(!requests.at(-1).conversationHistory.some((m: any) => m.content === "Reply to add"));
    // The actual review shell recognizes confirmed deferral, not route intent.
    await page.keyboard.press("Escape");
    await showStage();
    const allocation = page.getByTestId("guided-review-steps").getByRole("button").filter({ hasText: "Allocation" });
    assert.match(await allocation.innerText(), /Save the method and note/);
    assert.doesNotMatch(await allocation.innerText(), /Manual assignment confirmed/);
    manualConfirmed = true;
    await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
    await allocation.filter({ hasText: "Manual assignment confirmed" }).waitFor();
    assert.match(await allocation.innerText(), /Resources not reserved/);
    assert.match(await allocation.innerText(), /Done/);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Review browser state:", (await page.locator("body").innerText().catch(() => "")).slice(-5000), errors);
    throw error;
  } finally {
    await context.close(); await browser.close(); await vite.close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
