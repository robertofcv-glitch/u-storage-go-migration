import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { formatQuantity } from "@shared/numberPresentation";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, pool, closePricingDatabase, closeQuoteDatabase, closeAccountDatabase } from "./db";
import { cities, cityTruckPricing, countries, truckTypes, quotes, inventoryItems, freshLaunchState, aiAgentConfig } from "@shared/schema";
import { registerRoutes } from "./routes";
import { storage } from "./storage";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";

test("saved Mexico City pricing reaches real Clara prompts and fresh public/assisted estimates without repricing history", { timeout: 120000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_city_pricing";
  process.env.SESSION_SECRET = "synthetic_pricing_session";
  process.env.GOOGLE_PLACES_API_KEY = "synthetic_pricing_route";
  process.env.ANTHROPIC_API_KEY = "synthetic_pricing_provider";
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql", "0072_review_entry_ownership.sql",
    "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  mock.method(clerkClient.sessions, "getSession", async () => ({ status: "active", userId: "fixture-pricing-staff" }));
  mock.method(clerkClient.users, "getUser", async () => ({
    id: "fixture-pricing-staff", primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: INITIAL_ADMIN_EMAIL, verification: { status: "verified" } }],
  }));
  const [country] = await db.insert(countries).values({ code: "MX", name: "Mexico", nameEs: "México", currency: "MXN" }).returning();
  const [city] = await db.insert(cities).values({ countryId: country.id, name: "Mexico City", nameEs: "Ciudad de México" }).returning();
  const [truck] = await db.insert(truckTypes).values({ name: "Pricing fixture truck", nameEs: "Camión de prueba",
    capacityTons: "3.5", capacityKg: 3500, capacityM3: "30", includedMovers: 2, baseServiceHours: "3",
    baseRate: "100", hourlyRate: "1", perKmRate: "1" }).returning();
  await db.insert(cityTruckPricing).values({ cityId: city.id, truckTypeId: truck.id, quotingEnabled: true, baseRate: "100", hourlyRate: "1", perKmRate: "1" });
  await db.insert(aiAgentConfig).values({ active: true, greeting: "Hello", greetingEs: "Hola",
    systemPrompt: "Synthetic pricing test", systemPromptEs: "Prueba de precios" });
  const origin = "Calle de prueba 10, Colonia de prueba, Ciudad de México, México";
  const [guest, protectedQuote] = await db.insert(quotes).values([
    { isPartial: true, quoteSessionId: "qs_pricing_public", fromAddress: origin, toAddress: "Destino de prueba", homeSize: "medium", serviceMode: "general_point_to_point" },
    { isPartial: false, quoteSessionId: "qs_pricing_protected", fromAddress: origin, toAddress: "Destino de prueba", homeSize: "medium",
      serviceMode: "general_point_to_point", estimatedCost: "1234.50", estimatedCostHigh: "2345.60", workflowStatus: "confirmed" },
  ]).returning().catch(error => { throw error.cause || error; });
  const protectedBefore = await storage.getQuote(protectedQuote.id);
  const items = [{ name: "Silla de prueba", itemName: "Silla de prueba", category: "chairs", room: "sala", quantity: 1, weight: 10, volume: 1 }];
  await db.insert(inventoryItems).values({ quoteId: guest.id, itemName: items[0].name, quantity: 1, category: "chairs", room: "sala" });
  const localFetch = globalThis.fetch;
  const prompts: string[] = [];
  const transport = mock.method(globalThis, "fetch", async (input: any, init: any) => {
    const url = String(input);
    if (url.includes("routes.googleapis.com")) return Response.json({ routes: [{ distanceMeters: 10000, duration: "1200s" }] });
    if (url === "https://api.anthropic.com/v1/messages") {
      prompts.push(JSON.stringify(JSON.parse(init.body)));
      return Response.json({ id: "fixture-response", type: "message", role: "assistant", model: "claude-sonnet-4-6",
        content: [{ type: "text", text: JSON.stringify({ message: "Inventario revisado.", newItems: [], removeItems: [],
          isComplete: false, truckRecommendation: null, estimatedCost: null }) }],
        stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 10 } });
    }
    if (url.startsWith("http://127.0.0.1:")) return localFetch(input, init);
    throw new Error("Unexpected external request blocked in pricing fixture");
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = req.header("x-fixture-staff") ? "fixture-pricing-staff" : null;
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject, sessionId: subject }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  const cookies = new Map<string, string>();
  try {
    await registerRoutes(server, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    const request = async (path: string, method = "GET", body?: unknown, staff = true) => {
      const response = await fetch(base + path, { method, headers: { "Content-Type": "application/json", cookie: [...cookies.values()].join("; "),
        ...(staff ? { "x-fixture-staff": "true" } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      for (const value of response.headers.getSetCookie()) {
        const part = value.split(";")[0]; cookies.set(part.split("=")[0], part);
      }
      return response;
    };
    const ok = async (response: Response) => { assert.equal(response.status, 200, await response.clone().text()); return response.json(); };
    const admin = (await ok(await request("/api/impersonate/current"))).user;
    // Allocate a new assisted identity with its real creator from the outset;
    // never recycle a retained ID or rewrite a public draft's origin.
    const [assisted] = await db.insert(quotes).values({ isPartial: true, quoteSessionId: "qs_pricing_assisted",
      fromAddress: origin, toAddress: "Destino de prueba", homeSize: "medium", serviceMode: "general_point_to_point",
      createdByAdminId: admin.id, quoteOrigin: "assisted", userId: admin.id }).returning();
     await db.insert(inventoryItems).values({ quoteId: assisted.id, itemName: items[0].name,
       quantity: 1, category: "chairs", room: "sala" });
    const estimateInput = (quote: typeof guest) => ({ items, quoteId: quote.id, quoteSessionId: quote.quoteSessionId,
      fromAddress: origin, toAddress: quote.toAddress, originCity: origin, originCountry: "MX" });
    const metroOrigin = "Calle 7, Agrícola Pantitlán, Ciudad Nezahualcóyotl, Méx., México";
    const metroInput = (quote: typeof guest) => ({ ...estimateInput(quote), fromAddress: metroOrigin, originCity: metroOrigin });
    const stateOrigin = "Calle de prueba 10, Naucalpan de Juárez, Estado de México, México";
    const stateInput = (quote: typeof guest) => ({ ...estimateInput(quote), fromAddress: stateOrigin, originCity: stateOrigin });
    const before = await ok(await request("/api/quotes/calculate-estimate", "POST", estimateInput(guest), false));
    const metroBefore = await ok(await request("/api/quotes/calculate-estimate", "POST", metroInput(guest), false));
    assert.deepEqual(metroBefore.estimatedCost, before.estimatedCost);
    const stateBefore = await ok(await request("/api/quotes/calculate-estimate", "POST", stateInput(guest), false));
    assert.deepEqual(stateBefore.estimatedCost, before.estimatedCost);
    const fallbackBefore = await storage.getResolvedPricing("Unknown pickup locality", "MX");
    assert.equal(fallbackBefore.truckPricing[0].baseRate, 100);
    await ok(await request(`/api/admin/cities/${city.id}/pricing`, "PUT",
      { extraMoverRate: "917.25", moverHourlyRate: "321.75", complicatedMoveMultiplier: "1.47", defaultDistanceKm: "23.50" }));
    await ok(await request(`/api/admin/cities/${city.id}/truck-pricing`, "POST",
      { truckTypeId: truck.id, baseRate: "7432.10", hourlyRate: "432.50", perKmRate: "27.25", baseServiceHours: "3.0", includedMovers: 2 }));
    assert.equal((await storage.getCity(city.id))!.extraMoverRate, "917.25");
    const resolved = await storage.getResolvedPricing(origin, "MX");
    assert.equal(resolved.source, "city");
    assert.equal(resolved.truckPricing[0].baseRate, 7432.1);
    const metroResolved = await storage.getResolvedPricing(metroOrigin, "MX");
    assert.equal(metroResolved.source, "city");
    assert.equal(metroResolved.cityId, city.id);
    assert.equal(metroResolved.truckPricing[0].baseRate, 7432.1);
    assert.equal(metroResolved.truckPricing[0].perKmRate, 27.25);
    const stateResolved = await storage.getResolvedPricing(stateOrigin, "MX");
    assert.equal(stateResolved.cityId, city.id);
    assert.deepEqual(stateResolved.truckPricing, resolved.truckPricing);
    // Missing/unrecognized Mexican city evidence uses the current CDMX backup,
    // including every city fee, not legacy truck-level prices.
    for (const pickup of [undefined, "Colonia de prueba", "01020 CDMX",
      "Av. Insurgentes Sur 1831, Guadalupe Inn, Alvaro Obregon, 01020 CDMX"]) {
      assert.deepEqual(await storage.getResolvedPricing(pickup, "MX"), resolved);
    }
    assert.deepEqual(await storage.getResolvedPricing(), resolved);
    assert.notDeepEqual(await storage.getResolvedPricing("Unknown pickup locality", "MX"), fallbackBefore,
      "Backup fees and truck rates must immediately follow city pricing edits");
    const [otherCountry] = await db.insert(countries).values({
      code: "CO", name: "Colombia", nameEs: "Colombia", currency: "COP",
    }).returning();
    assert.equal((await storage.getResolvedPricing("Unknown city", otherCountry.code)).source, "country");
    assert.equal((await storage.getResolvedPricing("Unknown city", otherCountry.code)).currency, "COP");
    const chat = await ok(await request("/api/clara/chat", "POST", { message: "Revisa el inventario.", inventory: items,
      originCity: origin, originCountry: "MX", language: "es" }, false));
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /7432\.1/);
    assert.match(prompts[0], /917\.25/);
    assert.match(prompts[0], /321\.75/);
    assert.match(prompts[0], /1\.47/);
    assert.ok(chat.estimatedCost?.low > before.estimatedCost.low);
    const after = await ok(await request("/api/quotes/calculate-estimate", "POST", estimateInput(guest), false));
    assert.ok(after.estimatedCost.low > before.estimatedCost.low, "identical fresh calculation must not reuse pre-save pricing");
    const metroAfter = await ok(await request("/api/quotes/calculate-estimate", "POST", metroInput(guest), false));
    assert.deepEqual(metroAfter.estimatedCost, after.estimatedCost, "metro pickup must use current city rates, not default truck rates");
    assert.ok(metroAfter.estimatedCost.low > metroBefore.estimatedCost.low, "a city save must retire reused metro calculations too");
    const stateAfter = await ok(await request("/api/quotes/calculate-estimate", "POST", stateInput(guest), false));
    assert.deepEqual(stateAfter.estimatedCost, after.estimatedCost);
    assert.ok(stateAfter.estimatedCost.low > stateBefore.estimatedCost.low, "a city save must retire reused Estado de México calculations");
    const staffEstimate = await ok(await request("/api/quotes/calculate-estimate", "POST", estimateInput(assisted)));
    assert.deepEqual(staffEstimate.estimatedCost, after.estimatedCost);
    const metroStaff = await ok(await request("/api/quotes/calculate-estimate", "POST", metroInput(assisted)));
    assert.deepEqual(metroStaff.estimatedCost, after.estimatedCost);
    const stateStaff = await ok(await request("/api/quotes/calculate-estimate", "POST", stateInput(assisted)));
    assert.deepEqual(stateStaff.estimatedCost, after.estimatedCost);
    const persistedFields = { estimatedCost: after.estimatedCost.low, estimatedCostHigh: after.estimatedCost.high,
      estimatedCurrency: after.estimatedCost.currency, truckRecommendation: after.truckRecommendation };
    await ok(await request("/api/quotes/partial", "POST", { id: guest.id, quoteSessionId: guest.quoteSessionId,
      fromAddress: origin, toAddress: guest.toAddress, homeSize: "medium", ...persistedFields }, false));
    await ok(await request(`/api/admin/assisted-quotes/drafts/${assisted.id}`, "PATCH", persistedFields));
    for (const quote of [guest, assisted]) {
      const saved = (await storage.getQuote(quote.id))!;
      assert.equal(Number(saved.estimatedCost), after.estimatedCost.low);
      assert.equal(Number(saved.estimatedCostHigh), after.estimatedCost.high);
      const detail = await ok(await request(`/api/admin/quotes/${quote.id}`));
      assert.equal(Number((detail.quote || detail).estimatedCost), after.estimatedCost.low);
    }
    assert.deepEqual(await storage.getQuote(protectedQuote.id), protectedBefore, "saving pricing cannot change protected historical quotes");
    assert.equal((await request(`/api/quotes/${protectedQuote.id}/recalculate`, "POST", {})).status, 409);
    assert.deepEqual(await storage.getQuote(protectedQuote.id), protectedBefore);
    const retainedGuest = await storage.getQuote(guest.id);
    const retainedAssisted = await storage.getQuote(assisted.id);
    const activationUrl = `/api/admin/cities/${city.id}/truck-activation`;
    const toggle = async (quotingEnabled: boolean) => ok(await request(activationUrl, "PUT", {
      selections: [{ truckTypeId: truck.id, quotingEnabled }],
    }));
    await toggle(false);
    const providerCalls = prompts.length;
    for (const [body, staff] of [[estimateInput(guest), false], [estimateInput(assisted), true],
      [metroInput(guest), false], [stateInput(assisted), true]] as const) {
      const rejected = await request("/api/quotes/calculate-estimate", "POST", body, staff);
      assert.equal(rejected.status, 409, await rejected.clone().text());
      assert.equal((await rejected.json()).code, "CITY_TRUCKS_UNAVAILABLE");
    }
    const noFleetChat = await request("/api/clara/chat", "POST", { message: "Revisa el inventario.", inventory: items,
      originCity: origin, originCountry: "MX", language: "es" }, false);
    assert.equal(noFleetChat.status, 409);
    assert.equal((await noFleetChat.json()).truckRecommendation, null);
    assert.equal(prompts.length, providerCalls, "empty fleets must not invoke even the controlled provider");
    assert.equal((await request("/api/truck-types?city=CDMX&country=MX", "GET", undefined, false)).status, 409);
    assert.equal((await request("/api/pricing/resolve?city=Estado%20de%20M%C3%A9xico&country=MX", "GET", undefined, false)).status, 409);
    assert.deepEqual(await storage.getQuote(guest.id), retainedGuest);
    assert.deepEqual(await storage.getQuote(assisted.id), retainedAssisted);
    assert.deepEqual(await storage.getQuote(protectedQuote.id), protectedBefore);
    await toggle(true);
    const restored = await ok(await request("/api/quotes/calculate-estimate", "POST", estimateInput(guest), false));
    assert.deepEqual(restored.estimatedCost, after.estimatedCost, "off/on restores retained tariffs, not catalog prices");
    const [excluded] = await db.insert(truckTypes).values({ name: "Excluded fleet", nameEs: "Camión excluido",
      capacityTons: "10", capacityKg: 10000, capacityM3: "60", baseRate: "1", hourlyRate: "0", perKmRate: "0" }).returning();
    await db.insert(cityTruckPricing).values({ cityId: city.id, truckTypeId: excluded.id, quotingEnabled: false,
      baseRate: "1", hourlyRate: "0", perKmRate: "0" });
    const filtered = await ok(await request("/api/quotes/calculate-estimate", "POST", estimateInput(assisted)));
    assert.deepEqual(filtered.estimatedCost, after.estimatedCost, "optimizer cannot choose an excluded cheaper truck");
    await ok(await request("/api/clara/chat", "POST", { message: "Revisa el inventario.", inventory: items,
      originCity: origin, originCountry: "MX", language: "es" }, false));
    assert.ok(!prompts.at(-1)!.includes("Camión excluido"), "Clara receives only eligible fleet definitions");
    // Render the actual sales cards and detail estimate panels from freshly
    // persisted public and assisted records, not hardcoded UI amounts.
    const directory = await mkdtemp(path.join(tmpdir(), "pricing-quote-ui-"));
    const { createServer: createVite } = await import("vite");
    const vite = await createVite({ configFile: false, root: path.resolve("client"),
      cacheDir: path.join(directory, "vite"),
      resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared"), "@assets": path.resolve("attached_assets") } },
      css: { postcss: { plugins: [] } },
      plugins: [{ name: "pricing-current-policy-fixture", enforce: "pre",
        resolveId(source) { if (source === "@/hooks/useAuth" || source.endsWith("/hooks/useAuth")) return "\0pricing-policy.ts"; },
        load(id) {
          if (id !== "\0pricing-policy.ts") return;
          return `const user={id:"pricing-fixture",activePlatformRole:"pricing-reader",
            effectivePermissions:["module:quotes","action:quotes:manage"]};
            const sessionData={user,isImpersonated:false};
            export const useAuth=()=>({user,sessionData,identityError:null});
            export const useCurrentIdentity=()=>({data:sessionData,error:null,sessionId:"pricing-session"});`;
        },
      }, react(), tailwindcss()],
      server: { middlewareMode: true, hmr: false }, appType: "custom" });
    app.get("/__fixture/pricing-quotes", async (_req, res) =>
      res.json(await Promise.all([guest, assisted].map(quote => storage.getQuoteWithDetails(quote.id)))));
    app.get("/__pricing-quotes", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/cityPricingQuoteBrowser.tsx")}"></script></body></html>`)));
    app.use(vite.middlewares);
    const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
    try {
      const page = await browser.newPage({ extraHTTPHeaders: { "x-fixture-staff": "true" } });
      const errors: string[] = [];
      page.on("pageerror", error => { errors.push(error.message); console.error("Synthetic pricing UI:", error.message); });
      await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
      await page.goto(base + "/__pricing-quotes");
      const amount = formatQuantity(after.estimatedCost.low, "es");
      await page.getByTestId("saved-quote-cards").getByText(new RegExp(amount.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).first().waitFor();
      for (const quote of [guest, assisted]) {
        const panel = page.getByTestId(`saved-details-${quote.id}`);
        await panel.getByText("Estimación IA", { exact: true }).waitFor();
        assert.match(await panel.innerText(), new RegExp(String(after.estimatedCost.low).replace(/(\d)(?=(\d{3})+$)/g, "$1,")));
      }
       // A retained mutable range must stop appearing as current after inventory removal.
       await db.delete(inventoryItems).where(eq(inventoryItems.quoteId, assisted.id));
       await page.reload();
       const emptyPanel = page.getByTestId(`saved-details-${assisted.id}`);
       await emptyPanel.getByText("Agrega artículos al inventario para calcular la precotización.", { exact: true }).waitFor();
       assert.equal((await emptyPanel.innerText()).includes(amount), false);
       assert.equal(Number((await storage.getQuote(assisted.id))!.estimatedCost), after.estimatedCost.low,
         "Display eligibility does not delete or reprice the retained calculation");
      assert.deepEqual(errors, []);
    } finally {
      await browser.close(); await vite.close(); await rm(directory, { recursive: true, force: true });
    }
  } finally {
    transport.mock.restore();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closePricingDatabase(); await closeQuoteDatabase(); await closeAccountDatabase(); await pool.end();
  }
});
