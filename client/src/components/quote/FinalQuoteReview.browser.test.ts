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
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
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
  await context.route("**/api/scheduling/cities", route => route.fulfill({ json: [
    { id: "origin", name: "Tijuana", timezone: "America/Tijuana", isActive: true },
    { id: "destination", name: "Cancún", timezone: "America/Cancun", isActive: true },
  ] }));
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
    for (const timezoneId of ["UTC", "Asia/Tokyo", "America/Los_Angeles"]) {
      for (const lang of ["es", "en"]) {
        const viewer = await browser.newContext({ timezoneId });
        try {
          await viewer.route("**/api/**", route => {
            const url = route.request().url();
            if (url.endsWith("/cities") || url.endsWith("/scheduling/cities")) return route.fulfill({ json: [
              { id: "origin", name: "Tijuana", timezone: "America/Tijuana", isActive: true },
              { id: "destination", name: "Cancún", timezone: "America/Cancun", isActive: true },
            ] });
            return route.fulfill({ json: { quoteReviewVersion: 4, details: {}, checklist: {}, offers: [], calculated: false, preparationDraft: draft } });
          });
          await viewer.route("**/api/places/details/calendar-origin", route => route.fulfill({ json: {
            addressComponents: { locality: "Tijuana", country_short: "MX" },
          } }));
          const screen = await viewer.newPage();
          await screen.clock.install({ time: new Date("2030-07-16T06:30:00Z") });
          await screen.goto(`${base}?timezoneContract=1&lang=${lang}`);
          for (const role of ["customer", "admin"]) {
            const text = await screen.getByTestId(`${role}-appointment`).innerText();
            assert.match(text, /Tijuana.*15.*23:30.*America\/Tijuana/);
            assert.match(text, /Cancún.*America\/Cancun/);
          }
          assert.match(await screen.getByTestId("partner-interval").innerText(), /15.*23:30.*17.*05:30/);
          assert.equal(await screen.getByLabel("Contractual pickup edit").inputValue(), "2030-07-15T23:30");
          await screen.getByLabel("Contractual pickup edit").fill("2030-07-15T23:45");
          await screen.getByRole("button", { name: "Serialize appointment", exact: true }).click();
          assert.deepEqual(JSON.parse(await screen.getByTestId("serialized-appointment").innerText()), { instant: "2030-07-16T06:45:00.000Z", day: "2030-07-15" });
          // Tokyo is already on the 16th. Tijuana is still on the 15th.
          assert.equal(await screen.getByRole("combobox", { name: lang === "es" ? "Ciudad de origen para el calendario" : "Origin city for this calendar" }).count(), 0);
          await screen.getByTestId("button-move-availability-calendar").click();
          await screen.locator(".move-booking-calendar").waitFor();
          assert.equal(await screen.getByLabel("Requested calendar day").inputValue(), "2030-07-15");
          assert.equal(await screen.locator('.move-booking-calendar [data-today="true"]').getAttribute("data-day"), "2030-07-15");
          await screen.keyboard.press("Escape");
          await screen.getByLabel("Calendar pickup address").fill("Calle Primera 100, Cancún, Quintana Roo, México");
          await screen.getByTestId("button-move-availability-calendar").click();
          assert.equal(await screen.locator('.move-booking-calendar [data-today="true"]').getAttribute("data-day"), "2030-07-16");
          await screen.keyboard.press("Escape");
          await screen.getByLabel("Calendar pickup address").fill("Calle sin ciudad");
          assert.equal(await screen.getByTestId("button-move-availability-calendar").isDisabled(), true);
          assert.equal(await screen.getByLabel("Requested calendar day").inputValue(), "2030-07-15", "address inference never rewrites saved calendar days");
          await screen.getByLabel("Calendar pickup address").fill("Sucursal Centro");
          await screen.getByLabel("Calendar pickup place ID").fill("calendar-origin");
          await screen.clock.runFor(250);
          await screen.getByTestId("button-move-availability-calendar").click();
          assert.equal(await screen.locator('.move-booking-calendar [data-today="true"]').getAttribute("data-day"), "2030-07-15", "selected branch/place details determine the origin even without a city in its label");
          await screen.getByLabel("Calendar pickup address").fill("");
          await screen.locator(".move-booking-calendar").waitFor({ state: "hidden" });
          assert.equal(await screen.getByTestId("button-move-availability-calendar").isDisabled(), true, "old place details cannot survive a cleared origin");
        } finally { await viewer.close(); }
      }
    }
  } finally {
    await context.close();
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
