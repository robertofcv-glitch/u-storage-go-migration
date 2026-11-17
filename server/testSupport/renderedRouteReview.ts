import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { quotes, inventoryItems } from "@shared/schema";
import { cityAppointmentFixture } from "./cityTimeFixture";
import { reviewAddressScenarios } from "./reviewAddressScenarios";

/** Real rendered workspace → authenticated routes → isolated PostgreSQL, outbound paused. */
export async function renderedRouteReview(app: any, server: any, actorId: string) {
  const directory = await mkdtemp(path.join(tmpdir(), "real-route-review-"));
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [{
      name: "synthetic-review-identity", enforce: "pre",
      resolveId(source) { if (source === "@/hooks/useAuth" || source.endsWith("/hooks/useAuth")) return "\0route-identity"; },
      load(id) {
        if (id !== "\0route-identity") return;
        return `const user={id:${JSON.stringify(actorId)},effectivePermissions:["module:quotes","action:quotes:manage"]};
          const sessionData={user,isImpersonated:false};
          export const useAuth=()=>({user,sessionData});
          export const useCurrentIdentity=()=>({data:sessionData});`;
      },
    }, (await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/route-test", async (_req: any, res: any) => res.type("html").send(await vite.transformIndexHtml("/route-test",
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/ReviewJourney.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ extraHTTPHeaders: { "x-fixture-actor": "root" }, viewport: { width: 1280, height: 950 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const runtimeErrors: string[] = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));
  const [inserted] = await db.insert(quotes).values({
    fromAddress: "Calle Uno 100, Synthetic origin, México", toAddress: "Calle Dos 200, Synthetic destination, México",
    homeSize: "studio", workflowMode: "dispatch", serviceMode: "general_point_to_point", isPartial: false,
    contactName: "Synthetic route customer", contactEmail: "route-review@example.test", contactPhone: "5550000000",
    followUpOwnerId: actorId, createdByAdminId: actorId, moveDate: new Date(Date.now() + 10 * 86400_000),
    finalReview: { preparationDraft: cityAppointmentFixture, details: {
      originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "Sin requisitos especiales",
    } },
  }).returning();
  await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, inserted.id));
  await db.insert(inventoryItems).values({ quoteId: inserted.id, itemName: "Silla", quantity: 1, category: "chairs" });
  const read = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, inserted.id) }))!;
  const base = `http://127.0.0.1:${server.address().port}`;
  const openStep = async (step: string) => {
    // Wait for rehydrated server evidence before racing the accordion's
    // first-pending-step effect with a user click.
    await page.getByTestId("guided-step-contact").getByText(/Done/).waitFor();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const button = page.getByTestId(`guided-step-${step}`);
    if (await button.getAttribute("aria-expanded") !== "true") await button.click();
    await page.getByTestId(`guided-review-content-${step}`).waitFor();
  };
  const confirm = async (label: string) => {
    const box = page.getByRole("checkbox", { name: label, exact: true });
    await box.focus(); await page.keyboard.press("Space");
    await page.waitForFunction(name => (document.querySelector(`input[aria-label="${name}"]`) as HTMLInputElement)?.checked, label);
  };
  try {
    // An older quote with no configured-city IDs completes route → estimate
    // through real commands, without a separate city save or any automatic write.
    await db.execute((await import("drizzle-orm")).sql.raw(`INSERT INTO countries(id,code,name,name_es,currency)
      VALUES ('route-default-mx','MX','Mexico','México','MXN');
      INSERT INTO cities(id,country_id,name,timezone) VALUES
      ('route-default-cdmx','route-default-mx','Ciudad de México','America/Mexico_City');
      INSERT INTO city_truck_pricing(city_id,truck_type_id,base_rate,hourly_rate,per_km_rate,base_service_hours,quoting_enabled)
      SELECT 'route-default-cdmx',truck_type_id,base_rate,hourly_rate,per_km_rate,base_service_hours,quoting_enabled
      FROM city_truck_pricing WHERE city_id='city-time-origin'`));
    try {
      const [historical] = await db.insert(quotes).values({
        fromAddress: "Historical pickup without a city", toAddress: "Historical delivery without a city",
        homeSize: "studio", workflowMode: "dispatch", serviceMode: "general_point_to_point",
        contactName: "Historical customer", contactEmail: "historical@example.test", contactPhone: "5550000000",
        followUpOwnerId: actorId, createdByAdminId: actorId,
      }).returning();
      await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, historical.id));
      await db.insert(inventoryItems).values({ quoteId: historical.id, itemName: "Silla", quantity: 2, category: "chairs" });
      await page.goto(`${base}/route-test?quoteId=${historical.id}`);
      await page.getByTestId("guided-step-route").click();
      await page.getByRole("combobox", { name: "Origin city", exact: true }).waitFor();
      await page.getByRole("combobox", { name: "Origin city", exact: true }).filter({ hasText: "Ciudad de México" }).waitFor();
      await page.getByRole("combobox", { name: "Destination city", exact: true }).filter({ hasText: "Ciudad de México" }).waitFor();
      await mkdir("generated-artifacts", { recursive: true });
      await page.screenshot({ path: "generated-artifacts/review-city-default.png", fullPage: true });
      assert.equal(await page.getByRole("button", { name: "Save cities", exact: true }).count(), 0);
      assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, historical.id) }))!.finalReview?.preparationDraft, undefined);
      await confirm("Addresses confirmed");
      let saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, historical.id) }))!;
      assert.equal(saved.finalReview!.preparationDraft.originCityId, "route-default-cdmx");
      assert.equal(saved.finalReview!.preparationDraft.destinationCityId, "route-default-cdmx");
      assert.equal(saved.finalReview!.preparationDraft.serviceTimezone, "America/Mexico_City");
      await page.getByTestId("guided-step-estimate").click();
      await page.getByRole("button", { name: "Recalculate range", exact: true }).click();
      await page.getByTestId("guided-review-content-estimate").getByText("Recalculated range matches saved addresses and inventory.", { exact: true }).waitFor();
      await page.reload();
      await page.getByTestId("guided-step-estimate").click();
      await page.getByTestId("guided-review-content-estimate").getByText("Recalculated range matches saved addresses and inventory.", { exact: true }).waitFor();
      saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, historical.id) }))!;
      assert.equal(saved.finalReview!.calculation.pricingProvenance.originCity.cityId, "route-default-cdmx");
      assert.equal(saved.finalReview!.checks.pricing, undefined);
    } finally {
      await db.execute((await import("drizzle-orm")).sql.raw(`DELETE FROM city_truck_pricing WHERE city_id='route-default-cdmx';
        DELETE FROM cities WHERE id='route-default-cdmx'; DELETE FROM countries WHERE id='route-default-mx'`));
    }
    const [local] = await db.insert(quotes).values({
      fromAddress: "Uno 100, Synthetic origin, México", toAddress: "Dos 200, Synthetic origin, México",
      homeSize: "studio", workflowMode: "dispatch", serviceMode: "general_point_to_point",
      contactName: "Local customer", contactEmail: "local@example.test", contactPhone: "5550000000",
      followUpOwnerId: actorId, createdByAdminId: actorId,
      finalReview: { details: { originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "" } },
    }).returning();
    await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, local.id));
    await db.insert(inventoryItems).values({ quoteId: local.id, itemName: "Silla", quantity: 1, category: "chairs" });
    await page.goto(`${base}/route-test?quoteId=${local.id}`);
    await page.getByTestId("guided-step-estimate").click();
    const calculate = page.getByRole("button", { name: "Recalculate range", exact: true });
    await calculate.waitFor();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("button"))
      .some(button => button.textContent?.trim() === "Recalculate range" && !button.disabled));
    await Promise.all([
      page.waitForResponse(response => response.url().includes("recalculate") && response.request().method() === "POST"),
      calculate.click(),
    ]);
    await page.waitForFunction(() => !Array.from(document.querySelectorAll("button"))
      .some(button => button.textContent?.includes("Calculating")));
    const localSaved = (await db.query.quotes.findFirst({ where: eq(quotes.id, local.id) }))!;
    assert.equal(localSaved.finalReview!.preparationDraft.originCityId, cityAppointmentFixture.originCityId);
    assert.equal(localSaved.finalReview!.preparationDraft.destinationCityId, cityAppointmentFixture.originCityId);
    assert.equal(localSaved.finalReview!.checks.route, undefined);
    await page.reload();
    await page.getByTestId("guided-step-route").click();
    await page.getByLabel("Addresses confirmed", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Save cities", exact: true }).count(), 0);
    assert.equal(await page.getByRole("combobox", { name: "Origin city", exact: true }).count(), 0);
    assert.equal(await page.getByRole("combobox", { name: "Destination city", exact: true }).count(), 0);
    await confirm("Addresses confirmed");
    const confirmed = (await db.query.quotes.findFirst({ where: eq(quotes.id, local.id) }))!;
    assert.deepEqual(confirmed.finalReview!.calculation, localSaved.finalReview!.calculation);
    assert.equal(confirmed.finalReview!.checks.contact, undefined);
    assert.equal(confirmed.finalReview!.checks.inventory, undefined);
    await page.goto(`${base}/route-test?quoteId=${inserted.id}`);
    await confirm("Contact confirmed");
    await openStep("route");
    assert.equal(await page.getByLabel("Origin access", { exact: true }).count(), 0, "no compulsory access form");
    assert.equal(await page.getByRole("combobox", { name: "Origin city" }).count(), 0, "retained configured cities require no reselection");
    await confirm("Addresses confirmed");
    await openStep("inventory");
    await confirm("Inventory confirmed");
    let q = await read();
    assert.equal(q.finalReview!.contactOutcome || "", "", "no unrelated call prose was manufactured");
    assert.equal(q.finalReview!.details.originAccess, "");
    for (const key of ["contact", "route", "inventory", "scope"]) assert.ok(q.finalReview!.checks[key]?.fingerprint, key);
    await page.reload();
    await openStep("route");
    assert.ok(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked());
    const before = await read();
    await page.getByRole("button", { name: "Adjust addresses", exact: true }).click();
    const dialog = page.getByRole("dialog");
    assert.equal(await dialog.getByTestId("review-origin").inputValue(), before.fromAddress);
    assert.equal(await dialog.getByTestId("review-destination").inputValue(), before.toAddress);
    await dialog.getByTestId("review-origin").fill("Unsaved correction");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal((await read()).fromAddress, before.fromAddress);
    assert.deepEqual((await read()).finalReview!.checks, before.finalReview!.checks);
    await page.getByRole("button", { name: "Adjust addresses", exact: true }).click();
    await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal((await read()).moveDate?.toISOString(), before.moveDate?.toISOString(),
      "a route-only save cannot truncate or overwrite the hidden saved appointment");
    assert.equal((await read()).quoteReviewVersion, before.quoteReviewVersion, "a no-op is not a new review version");
    assert.deepEqual((await read()).finalReview!.checks, before.finalReview!.checks, "unchanged route saves preserve checks");
    await openStep("route");
    assert.ok(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked(),
      "unchanged editor saves preserve current authoritative confirmation");
    await page.getByRole("button", { name: "Edit origin and destination access notes" }).click();
    await page.getByLabel("Origin access", { exact: true }).fill("Retained note about loading access");
    const endpoint = `**/api/admin/quotes/${inserted.id}/final-review`;
    await context.route(endpoint, route => route.request().method() === "PATCH"
      ? route.fulfill({ status: 503, json: { message: "Synthetic save unavailable" } }) : route.continue());
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Your edits are preserved" }).waitFor();
    assert.equal(await page.getByLabel("Origin access", { exact: true }).inputValue(), "Retained note about loading access");
    assert.equal(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked(), true, "failed note edits do not change saved address confirmation");
    await context.unroute(endpoint);
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await page.getByRole("button", { name: "Save changes", exact: true }).waitFor({ state: "hidden" });
    await openStep("route");
    await page.waitForFunction(() => (document.querySelector('input[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked(), true, "note-only saves retain address confirmation");
    q = await read();
    assert.ok(q.finalReview!.checks.contact && q.finalReview!.checks.inventory);
    // Remove acknowledgement explicitly to exercise failed and pending
    // confirmation responses below, rather than treating notes as route edits.
    await db.update(quotes).set({ finalReview: { ...q.finalReview, checks: { ...q.finalReview!.checks, route: null } } })
      .where(eq(quotes.id, q.id));
    await page.reload(); await openStep("route");
    await context.route(endpoint, route => route.request().method() === "PATCH"
      ? route.fulfill({ status: 403, json: { message: "Synthetic permission denied" } }) : route.continue());
    await page.getByLabel("Addresses confirmed", { exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "not authorized" }).waitFor();
    assert.equal(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked(), false);
    await context.unroute(endpoint);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await context.route(endpoint, async route => {
      if (route.request().method() === "PATCH") await pending;
      await route.continue();
    });
    await page.getByLabel("Addresses confirmed", { exact: true }).click();
    await page.getByText("Saving confirmation…", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked(), false);
    assert.ok(await page.getByLabel("Addresses confirmed", { exact: true }).isDisabled());
    release();
    await page.waitForFunction(() => (document.querySelector('input[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
    await context.unroute(endpoint);
    await page.reload(); await openStep("route");
    await page.getByText("Retained note about loading access", { exact: true }).waitFor();
    assert.ok(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked());
    await page.getByRole("button", { name: "Adjust addresses", exact: true }).click();
    await dialog.getByTestId("review-origin").fill("Saved pickup without a configured city");
    await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await openStep("route");
    await page.getByRole("combobox", { name: "Origin city", exact: true }).waitFor();
    assert.equal((await read()).finalReview!.preparationDraft.originCityId, "");
    assert.equal(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked(), false);
    assert.equal(await page.getByRole("combobox", { name: "Destination city", exact: true }).count(), 0);
    await context.route("**/api/scheduling/cities", route => route.fulfill({ status: 503, json: { message: "Synthetic city outage" } }));
    await page.reload(); await openStep("route");
    await page.getByText("City settings could not be loaded.", { exact: false }).waitFor();
    assert.ok(await page.getByLabel("Addresses confirmed", { exact: true }).isDisabled());
    assert.equal(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked(), false);
    await context.unroute("**/api/scheduling/cities");
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    const originPicker = page.getByRole("combobox", { name: "Origin city", exact: true });
    await originPicker.click();
    await page.getByRole("option", { name: "Synthetic origin · America/Mexico_City", exact: true }).click();
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await page.getByRole("button", { name: "Save changes", exact: true }).waitFor({ state: "hidden" });
    q = await read();
    assert.equal(q.finalReview!.preparationDraft.originCityId, cityAppointmentFixture.originCityId);
    await db.update(quotes).set({ quoteReviewVersion: q.quoteReviewVersion + 1 }).where(eq(quotes.id, q.id));
    await page.getByLabel("Addresses confirmed", { exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Current evidence or version" }).waitFor();
    assert.equal(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked(), false);
    await page.reload(); await openStep("route"); await confirm("Addresses confirmed");
    await openStep("route");
    await reviewAddressScenarios(page, context, inserted.id, openStep);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { document.documentElement.style.zoom = "1.25"; });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/route-review-real-mobile.png", fullPage: true });
    assert.deepEqual(runtimeErrors, []);
  } catch (error) {
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/route-review-failure.png", fullPage: true });
    console.error("Synthetic route review failure:", await page.locator("body").innerText());
    throw error;
  } finally {
    await context.close(); await browser.close(); await vite.close(); await rm(directory, { recursive: true, force: true });
  }
}
