import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium, type Locator, type Route } from "playwright";
import { COMMERCIAL_LABELS } from "@shared/quoteLifecycle";

test("Sales quote list/card loss closure keeps safe retries scoped, accessible, and cache-driven", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "loss-closure-"));
  const app = express(), server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/LossClosure.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const rows: Array<Record<string, any>> = [
    { id: "started-loss", quoteNumber: "MS-START", contactName: "Started customer", commercialStage: "draft", isPartial: true, quoteOrigin: "public" },
    { id: "list-504", quoteNumber: "MS-504-A", contactName: "Marina Solís", commercialStage: "under_review", fromAddress: "Calle Norte 10", toAddress: "Paseo Sur 20" },
    { id: "detail-504", quoteNumber: "MS-504-B", contactName: "Rafael Ibarra", commercialStage: "sent", fromAddress: "Calle Centro 1", toAddress: "Avenida Jardín 8" },
    { id: "ambiguous-504", quoteNumber: "MS-504-C", contactName: "Irene Vela", commercialStage: "under_review" },
    { id: "network-504", quoteNumber: "MS-504-D", contactName: "Óscar Luna", commercialStage: "sent" },
    { id: "session-504", quoteNumber: "MS-504-E", contactName: "Luz Andrade", commercialStage: "under_review" },
    ...(["confirmed", "completed", "lost", "cancelled"] as const).map(stage => ({
      id: `closed-${stage}`, contactName: `Outcome ${stage}`, commercialStage: stage === "lost" ? "sent" : stage,
      finalReview: stage === "lost" ? { administrativeOutcome: { kind: "advanced_with_warnings",
        actorId: "synthetic-operator", recordedAt: "2026-11-20T12:00:00Z", target: "lost" } } : null,
    })),
  ];
  const posted: Array<{ quoteId: string; body: Record<string, unknown> }> = [];
  let setupTriggered = false, setupVerificationAttempts = 0;
  let detailRejected = false, ambiguousFailed = false, networkFailed = false, networkTimedOut = false, delayedRetry = false;
  const quoteById = (id: string) => rows.find(row => row.id === id)!;
  await context.route("**/api/admin/quotes/**/commercial", async (route: Route) => {
    const match = new URL(route.request().url()).pathname.match(/quotes\/([^/]+)\/commercial$/);
    const quoteId = decodeURIComponent(match?.[1] || "");
    if (route.request().method() === "GET") {
      const setupWaiting = quoteId === "list-504" && setupTriggered && setupVerificationAttempts === 0;
      if (quoteId === "list-504" && setupTriggered) setupVerificationAttempts++;
      if (setupWaiting && setupVerificationAttempts === 1)
        return route.fulfill({ status: 503, json: { code: "TEMPORARY_READ_FAILURE", message: "Could not verify." } });
      return route.fulfill({ json: {
        stage: quoteById(quoteId).commercialStage, version: 17,
        lossSetup: { ready: true }, lossClosure: null,
      } });
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    posted.push({ quoteId, body });
    if (quoteId === "list-504" && !setupTriggered) {
      setupTriggered = true;
      setupVerificationAttempts = 0;
      return route.fulfill({ status: 503, json: { code: "COMMERCIAL_REVIEW_SETUP_REQUIRED", message: "Commercial review setup is incomplete. No changes were saved." } });
    }
    if (quoteId === "detail-504" && !detailRejected) {
      detailRejected = true;
      return route.fulfill({ status: 409, json: { code: "QUOTE_NOT_ELIGIBLE", message: "Only open submitted opportunities can be marked Lost" } });
    }
    if (quoteId === "ambiguous-504" && !ambiguousFailed) {
      ambiguousFailed = true;
      return route.fulfill({ status: 500, json: { code: "TEMPORARY_FAILURE", message: "Temporary server error." } });
    }
    if (quoteId === "ambiguous-504" && !delayedRetry) {
      delayedRetry = true;
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (quoteId === "network-504" && !networkFailed) {
      networkFailed = true;
      return route.abort("failed");
    }
    if (quoteId === "network-504" && !networkTimedOut) {
      networkTimedOut = true;
      return route.fulfill({ status: 408, json: { message: "Request timeout." } });
    }
    quoteById(quoteId).commercialStage = "lost";
    return route.fulfill({ json: { ok: true } });
  });
  await context.route("**/api/admin/quotes", async route => {
    if (route.request().method() !== "GET") return route.fulfill({ status: 405 });
    return route.fulfill({ json: { quotes: rows } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const base = `http://127.0.0.1:${address.port}/`;
  const selectReason = async (dialog: Locator, label: string, option: string) => {
    const control = dialog.getByRole("combobox", { name: label });
    await control.click();
    await page.locator(`[data-platform-value="${option}"]`).click();
  };
  const fillRequired = async (dialog: Locator, lang: "en" | "es", reason: string, explanation: string) => {
    await selectReason(dialog, lang === "en" ? "Reason category (required)" : "Categoría del motivo (obligatoria)", reason);
    await dialog.getByLabel(lang === "en" ? "Case-specific explanation (required)" : "Explicación específica (obligatoria)").fill(explanation);
  };
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.getByTestId("quote-count").getByText("10").waitFor();
    await page.getByTestId("quote-row-closed-lost").getByText("Administrative placement", { exact: true }).waitFor();
    const trigger = page.getByTestId("close-lost-list-504");
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.getByText("MS-504-A").waitFor();
    await dialog.getByText("Marina Solís").waitFor();
    const confirm = dialog.getByRole("button", { name: "Confirm loss" });
    assert.equal(await confirm.isDisabled(), true, "category and explanation are mandatory");
    const reasonSelect = dialog.getByRole("combobox", { name: "Reason category (required)" });
    await reasonSelect.click();
    const availableReasons = (await page.getByRole("option").allTextContents()).map(text => text.trim());
    assert.deepEqual(availableReasons, [
      "Select a category", "Price exceeds budget", "Chose another company", "Move no longer needed", "Date or time unavailable",
      "Outside coverage", "No Mover or capacity available", "Unable to contact customer", "Terms or scope not accepted",
      "Duplicate or invalid request", "Other reason",
    ], "all preset reasons appear in the actual opened selector with no follow-up/document prerequisite");
    await page.getByRole("option", { name: "Unable to contact customer", exact: true }).click();
    await dialog.getByLabel("Case-specific explanation (required)").fill("Called and emailed Marina twice this week; no response.");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await trigger.evaluate(element => element === document.activeElement), true, "Escape restores focus to the list action");
    assert.equal(posted.length, 0, "cancel/close does not submit");

    await trigger.click();
    assert.equal(await dialog.getByRole("combobox", { name: "Reason category (required)" }).getAttribute("data-value"), "customer_unreachable",
      "entered form survives close and reopen");
    await confirm.click();
    await dialog.getByText(/setup is incomplete/i).waitFor();
    assert.equal(posted.length, 1);
    const setupAttempt = posted[0];
    assert.equal(setupAttempt.body.reasonCode, "customer_unreachable");
    assert.equal(setupAttempt.body.expectedVersion, 17);
    const setupRetry = dialog.getByTestId("loss-dialog-footer").getByRole("button", { name: "Retry", exact: true });
    assert.equal(await setupRetry.isDisabled(), true, "setup response disables replay pending explicit verification");
    await dialog.getByRole("button", { name: "Verify stage" }).click();
    await dialog.getByText("Retry remains blocked.").waitFor();
    assert.equal(await setupRetry.isDisabled(), true, "failed recheck cannot unlock retry from cached ready data");
    await dialog.getByRole("button", { name: "Verify stage" }).click();
    await dialog.getByText("Setup verified. Retry the exact same request.").waitFor();
    assert.equal(await setupRetry.isEnabled(), true);
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    const boardTarget = page.getByTestId("close-lost-list-504");
    await boardTarget.click();
    const boardDialog = page.getByRole("dialog");
    assert.equal(await boardDialog.getByRole("button", { name: "Retry", exact: true }).isEnabled(), true,
      "attempt survives list-to-board unmount");
    await boardDialog.getByRole("button", { name: "Retry", exact: true }).click();
    await boardDialog.waitFor({ state: "hidden" });
    await page.getByText("Opportunity marked as lost", { exact: true }).waitFor();
    assert.deepEqual(posted[1], setupAttempt, "retry replays exact body, expected version, and key");
    const lossColumn = page.locator(".sales-kanban-column").filter({ has: page.getByRole("heading", { name: "Closed – Lost and cancelled", exact: true }) });
    await lossColumn.getByTestId("quote-row-list-504").waitFor();
    assert.equal((await lossColumn.locator("header span").innerText()).trim(), "3", "live cache refresh moves the closed quote and updates lost/cancelled column count");
    assert.equal(await page.getByTestId("quote-count").innerText(), "10", "list totals refresh without a reload");
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.id), "sales-title",
      "when the successful card action disappears, focus returns to the workspace heading");
    for (const [stage, label] of Object.entries({ confirmed: "Closed – Booked", completed: "Closed – Performed", lost: "Closed – Lost", cancelled: "Closed – Cancelled" }))
      assert.ok(await page.locator(`[data-testid^="quote-row-"]`).getByText(label, { exact: true }).count(), `${stage} badge remains individual`);
    await page.getByRole("heading", { name: "Closed – Booked and performed", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Closed – Lost and cancelled", exact: true }).waitFor();
    await page.getByTestId("quote-row-closed-lost").getByText("Administrative placement", { exact: true }).waitFor();

    await page.getByRole("button", { name: "List", exact: true }).click();
    await page.getByTestId("close-lost-detail-504").click();
    const detail = page.getByRole("dialog");
    await fillRequired(detail, "en", "price_declined", "The customer chose a lower-priced provider.");
    await detail.getByRole("button", { name: "Confirm loss" }).click();
    await detail.getByText("No changes were saved").waitFor();
    const rejectedFirst = posted.find(item => item.quoteId === "detail-504")!;
    const edit = detail.getByRole("button", { name: "Edit reason" });
    assert.equal(await detail.getByTestId("loss-dialog-footer").getByRole("button", { name: "Retry", exact: true }).isDisabled(), true,
      "definitive rejection cannot be submitted again as a retry");
    await detail.getByRole("button", { name: "Back" }).click();
    await page.getByTestId("close-lost-ambiguous-504").click();
    const ambiguous = page.getByRole("dialog");
    assert.equal(await ambiguous.getByRole("button", { name: "Edit reason" }).count(), 0, "switching records does not transfer rejection state");
    await fillRequired(ambiguous, "en", "competitor_selected", "The customer selected another mover.");
    await ambiguous.getByRole("button", { name: "Confirm loss" }).click();
    await ambiguous.getByText("Temporary server error.").waitFor();
    const ambiguousFirst = posted.find(item => item.quoteId === "ambiguous-504")!;
    const retry = ambiguous.getByRole("button", { name: "Retry", exact: true });
    assert.equal(await retry.isEnabled(), true, "ordinary 500 remains an ambiguous retry, unlike setup/rejection");
    await ambiguous.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    await page.getByTestId("close-lost-ambiguous-504").click();
    const ambiguousBoard = page.getByRole("dialog");
    await ambiguousBoard.getByText("Outcome not confirmed").waitFor();
    const sameRetry = ambiguousBoard.getByRole("button", { name: "Retry", exact: true });
    await sameRetry.evaluate(button => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await ambiguousBoard.waitFor({ state: "hidden" });
    const ambiguousPosts = posted.filter(item => item.quoteId === "ambiguous-504");
    assert.equal(ambiguousPosts.length, 2, "rapid repeated activation produces one retry request");
    assert.deepEqual(ambiguousPosts[1], ambiguousFirst, "500 retry reuses exact payload, version and idempotency key");

    await page.getByRole("button", { name: "List", exact: true }).click();
    await page.getByTestId("close-lost-network-504").click();
    const network = page.getByRole("dialog");
    await fillRequired(network, "en", "date_unavailable", "The requested date is not available.");
    await network.getByRole("button", { name: "Confirm loss" }).click();
    await network.getByText(/No response|Failed to fetch|NetworkError/i).waitFor();
    const networkAttempt = posted.find(item => item.quoteId === "network-504")!;
    await network.getByRole("button", { name: "Retry", exact: true }).click();
    await network.getByText("Request timeout.").waitFor();
    assert.equal(await network.getByRole("button", { name: "Edit reason" }).count(), 0,
      "an intermediary timeout does not authorize a new request");
    await network.getByRole("button", { name: "Retry", exact: true }).click();
    await network.waitFor({ state: "hidden" });
    for (const replay of posted.filter(item => item.quoteId === "network-504").slice(1))
      assert.deepEqual(replay, networkAttempt, "transport and timeout retries preserve the exact original request");

    await page.getByTestId("close-lost-detail-504").click();
    const detailAgain = page.getByRole("dialog");
    await detailAgain.getByText("No changes were saved").waitFor();
    await edit.click();
    await detailAgain.getByRole("combobox", { name: "Reason category (required)" }).click();
    await page.getByRole("option", { name: "Chose another company", exact: true }).click();
    await detailAgain.getByLabel("Case-specific explanation (required)").fill("The customer selected a different provider.");
    await detailAgain.getByRole("button", { name: "Confirm loss" }).click();
    await detailAgain.waitFor({ state: "hidden" });
    const detailPosts = posted.filter(item => item.quoteId === "detail-504");
    assert.equal(detailPosts.length, 2);
    assert.notEqual(detailPosts[1].body.key, rejectedFirst.body.key, "explicit edit starts a new idempotency key");
    assert.equal(detailPosts[1].body.reasonCode, "competitor_selected");

    await page.getByTestId("close-lost-session-504").click();
    const beforeNewSession = page.getByRole("dialog");
    await fillRequired(beforeNewSession, "en", "customer_unreachable", "Call back after the weekend.");
    await beforeNewSession.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: "New session" }).click();
    await page.getByTestId("close-lost-session-504").click();
    const newSessionDialog = page.getByRole("dialog");
    assert.equal(await newSessionDialog.getByLabel("Case-specific explanation (required)").inputValue(), "",
      "a fresh QueryClient session cannot see the prior session's customer reason journal");
    await newSessionDialog.getByRole("button", { name: "Back" }).click();

    await page.getByTestId("close-lost-started-loss").click();
    const startedDialog = page.getByRole("dialog");
    await fillRequired(startedDialog, "en", "customer_no_longer_needs", "The customer confirmed the move is no longer needed.");
    await startedDialog.getByRole("button", { name: "Confirm loss" }).click();
    await startedDialog.waitFor({ state: "hidden" });
    assert.equal(posted.find(item => item.quoteId === "started-loss")?.body.reasonCode, "customer_no_longer_needs");
    await page.getByTestId("quote-row-started-loss").getByText("Closed – Lost", { exact: true }).waitFor();

    await page.setViewportSize({ width: 320, height: 740 });
    await page.getByTestId("close-lost-session-504").click();
    const mobileDialog = page.getByRole("dialog");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "phone dialog has no document-level horizontal overflow");
    const footerBox = await mobileDialog.getByTestId("loss-dialog-footer").boundingBox();
    assert.ok(footerBox && footerBox.y + footerBox.height <= 740, "dialog footer remains visible on phone");
    await page.setViewportSize({ width: 360, height: 450 });
    const zoomFooter = await mobileDialog.getByTestId("loss-dialog-footer").boundingBox();
    assert.ok(zoomFooter && zoomFooter.y + zoomFooter.height <= 450, "sticky actions remain visible at narrow zoom-equivalent size");
    await mobileDialog.getByRole("button", { name: "Back" }).click();
    assert.deepEqual(errors, []);

    await page.goto(`${base}?lang=es`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Kanban", exact: true }).click();
    await page.getByRole("heading", { name: "Cerradas – Programadas y realizadas", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Cerradas – Perdidas y canceladas", exact: true }).waitFor();
    for (const stage of ["confirmed", "completed", "lost", "cancelled"] as const)
      await page.getByText(COMMERCIAL_LABELS[stage].es, { exact: true }).first().waitFor();
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
