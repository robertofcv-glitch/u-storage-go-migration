import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";

test("final review saves and rehydrates the server preparation draft without local persistence", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "final-review-draft-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false,
    root: process.cwd(),
    cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default()],
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } },
    appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/FinalQuoteReview.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 430, height: 900 } });
  let draft: Record<string, string | boolean> = {
    amount: "1835.00", currency: "MXN", terms: "Agreed scope and access confirmed",
    exclusions: "No storage reservation", subtotal: "1500.00", baseSubtotal: "1500.00",
    taxes: "240.00", fees: "95.00", paymentInstructions: "Existing approved method",
    paymentAuthorization: "Customer confirmed by phone", hostedUrl: "", linkVerification: "",
    deadline: "2026-10-18T18:00", deadlineOverrideReason: "", deadlineOverrideEvidence: "",
    agreedServiceStart: "2026-10-18T09:00", serviceTimezone: "America/Mexico_City",
    policyVersion: "approved-commercial-v1", termsConfirmed: true, appliedAncillaryBase: "",
    baseAmount: "1500.00", maneuverAdjustment: "0", pricingReason: "",
  };
  const patchBodies: Array<Record<string, unknown>> = [];
  await context.route("**/api/admin/quotes/review-draft-fixture/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/final-review") && route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patchBodies.push(body);
      draft = body.preparationDraft as Record<string, string | boolean>;
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname.endsWith("/final-review")) return route.fulfill({ json: {
      quoteReviewVersion: 4, details: { originAccess: "Ground floor, elevator, parking", destinationAccess: "Floor 2, elevator, parking" },
      contactOutcome: "", checklist: {}, missing: ["inventory", "route", "timing", "contact", "scope", "pricing"],
      calculated: false, offers: [], preparationDraft: draft,
      estimateHistory: { original: { low: "1000", high: "1500", currency: "MXN" }, previous: null, current: { low: "1300", high: "1700", currency: "MXN" }, staleChanges: [] },
    } });
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const runtimeErrors: string[] = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));
  const base = `http://127.0.0.1:${address.port}/`;
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2500);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (document.querySelector("#final-offer-total") as HTMLInputElement | null)?.value === "1835.00");
    await page.getByText("Current estimate", { exact: true }).waitFor();
     assert.equal(await page.getByRole("button", { name: "Changes saved", exact: true }).isDisabled(), true,
       "hydrated preparation is clean regardless of object-key insertion order");
    await page.getByLabel("Explicitly reviewed terms").fill("Confirmed revised scope by phone");
    await page.getByRole("button", { name: "Save review and preparation" }).click();
    await page.getByText("Changes saved", { exact: true }).waitFor();
    assert.equal(patchBodies.length, 1);
    assert.equal(patchBodies[0].expectedReviewVersion, 4);
    assert.equal(patchBodies[0].contactOutcome, "");
    assert.deepEqual(patchBodies[0].validate, []);
    assert.equal((patchBodies[0].preparationDraft as Record<string, unknown>).terms, "Confirmed revised scope by phone");

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (document.querySelector("#final-offer-terms") as HTMLTextAreaElement | null)?.value === "Confirmed revised scope by phone");
    assert.deepEqual(runtimeErrors, []);
  } finally {
    await context.close();
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
