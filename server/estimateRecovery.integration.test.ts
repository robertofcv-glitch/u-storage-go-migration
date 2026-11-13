import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { formatInTimeZone } from "date-fns-tz";
import { registerRoutes } from "./routes";
import { pool, db } from "./db";
import { freshLaunchState, quotes, inventoryItems, countries, cities, truckTypes, cityTruckPricing } from "@shared/schema";
import { storage } from "./storage";
import { installPrivateConsole, requestLogging } from "./privateLogging";
import { inspectQuoteBudgetReadiness, ledgerTransaction } from "./services/quoteAbuseBudgets";
import { BudgetInfrastructureError, budgetFailureMetadata } from "./services/quoteBudgetDiagnostics";
import { clerkClient } from "@clerk/express";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";

test("estimate admission fails closed, classifies infrastructure and recovers without losing inventory", { timeout: 90_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_estimate_signing";
  process.env.GOOGLE_PLACES_API_KEY = "synthetic_route_key";
  mock.method(clerkClient.sessions, "getSession", async () => ({ status: "active", userId: "fixture-budget-staff" }));
  mock.method(clerkClient.users, "getUser", async () => ({
    id: "fixture-budget-staff", primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: INITIAL_ADMIN_EMAIL, verification: { status: "verified" } }],
  }));
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  // Route/admission recovery needs a genuinely quote-ready tariff city; a
  // missing fleet must stop before spending any route-provider capacity.
  const [country] = await db.insert(countries).values({
    code: "MX", name: "Mexico", nameEs: "México", currency: "MXN",
  }).returning();
  const [city] = await db.insert(cities).values({ countryId: country.id, name: "Ciudad de México" }).returning();
  const [truck] = await db.select().from(truckTypes).limit(1);
  await db.insert(cityTruckPricing).values({ cityId: city.id, truckTypeId: truck.id, quotingEnabled: true,
    baseRate: "1500", hourlyRate: "300", perKmRate: "10" });
  const [quote] = await db.insert(quotes).values({
    isPartial: true, quoteSessionId: "qs_synthetic_estimate", fromAddress: "Synthetic origin",
    toAddress: "Synthetic destination", homeSize: "medium", estimatedDistanceKm: "999", serviceMode: "general_point_to_point",
  }).returning();
  await db.insert(inventoryItems).values({ quoteId: quote.id, itemName: "Synthetic chair", quantity: 2, category: "chairs", room: "living" });
  const initialInventory = await storage.getInventoryByQuote(quote.id);
  const lines: string[] = [], restore = installPrivateConsole(line => lines.push(line));
  let routeCalls = 0, providerStatus = 200, providerBody: any = { routes: [{ distanceMeters: 7341, duration: "1221.5s" }] };
  const localFetch = globalThis.fetch;
  const transport = mock.method(globalThis, "fetch", async (input: any, init: any) => {
    if (String(input) === "https://routes.googleapis.com/directions/v2:computeRoutes") {
      routeCalls++;
      const request = JSON.parse(init.body);
      assert.equal(request.routingPreference, "TRAFFIC_AWARE");
      assert.equal(formatInTimeZone(new Date(request.departureTime), "America/Mexico_City", "HH:mm:ss"), "08:00:00");
      assert.ok(!["Sat", "Sun"].includes(formatInTimeZone(new Date(request.departureTime), "America/Mexico_City", "EEE")));
      return new Response(JSON.stringify(providerBody), { status: providerStatus });
    }
    return localFetch(input, init);
  });
  const app = express();
  app.use(requestLogging, express.json());
  app.use((req, _res, next) => {
    const subject = req.get("fixture-staff") === "true" ? "fixture-budget-staff" : null;
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject, sessionId: subject }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  let cookie = "";
  try {
    await registerRoutes(server, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); assert.ok(address && typeof address !== "string");
    const input = { items: [{ name: "Synthetic chair", quantity: 2 }], quoteId: quote.id,
      quoteSessionId: quote.quoteSessionId, fromAddress: quote.fromAddress, toAddress: quote.toAddress };
    const send = async (body = input, language = "en", staff = false) => {
      const response = await fetch(`http://127.0.0.1:${address.port}/api/quotes/calculate-estimate`, {
        method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, "Accept-Language": language, "fixture-staff": String(staff) },
        body: JSON.stringify(body),
      });
      cookie ||= response.headers.get("set-cookie")?.split(";")[0] || "";
      return response;
    };
    const invalidInventory = [[], [null], [{ name: "Chair" }], ...[null, 0, -1, 1.5, "2"].map(quantity => [{ name: "Chair", quantity }])];
    for (const items of invalidInventory) {
      const rejected = await send({ ...input, items } as any);
      assert.equal(rejected.status, 400);
      const problem = await rejected.json();
      assert.equal(problem.code, "ESTIMATE_INVENTORY_REQUIRED");
      assert.match(problem.message, /Add items.*positive whole number/);
      assert.equal(routeCalls, 0, "Invalid inventory cannot spend route-provider capacity");
    }
    await pool.query("ALTER TABLE quote_abuse_budgets RENAME TO isolated_ledger_saved");
    assert.equal(await inspectQuoteBudgetReadiness(), false);
    const unavailable = await send();
    assert.equal(unavailable.status, 503);
    const failure = await unavailable.json();
    assert.equal(failure.code, "QUOTE_BUDGET_UNAVAILABLE");
    assert.equal(failure.supportReference, unavailable.headers.get("x-request-id"));
    assert.equal(unavailable.headers.get("retry-after"), null);
    assert.equal(failure.retryAt, undefined);
    assert.match(failure.message, /couldn't start automatic processing/);
    assert.equal(routeCalls, 0);
    assert.deepEqual(await storage.getInventoryByQuote(quote.id), initialInventory);
    const event = lines.map(line => JSON.parse(line)).find(line => line.event === "quote.budget_unavailable" && line.requestId === failure.supportReference);
    assert.equal(event.stage, "budget-cleanup");
    assert.equal(event.code, "42P01");
    assert.equal(event.reason, "budget-schema-missing");
    await pool.query("ALTER TABLE isolated_ledger_saved RENAME TO quote_abuse_budgets");
    assert.equal(await inspectQuoteBudgetReadiness(), true);
    // Idempotent additive migration checked in the disposable environment only.
    await pool.query(await readFile("migrations/0066_quote_abuse_budgets.sql", "utf8"));

    process.env.QUOTE_BUDGET_CALCULATION_15M = "invalid-synthetic-config";
    assert.equal((await send()).status, 503);
    assert.equal(routeCalls, 0);
    delete process.env.QUOTE_BUDGET_CALCULATION_15M;
    const secret = process.env.SESSION_SECRET;
    delete process.env.SESSION_SECRET;
    assert.equal((await send()).status, 503);
    assert.equal(routeCalls, 0);
    process.env.SESSION_SECRET = secret;

    const denied = await send({ ...input, quoteSessionId: "wrong-proof" });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).code, "QUOTE_ACCESS_REQUIRED");
    assert.equal(routeCalls, 0);
    providerBody = { routes: [] };
    const noRoute = await send();
    assert.equal(noRoute.status, 422);
    assert.equal((await noRoute.json()).distanceKm, null);
    providerBody = { routes: [{ distanceMeters: 7341, duration: "1221.5s" }] };
    const success = await send();
    assert.equal(success.status, 200, await success.clone().text());
    const estimate = await success.json();
    assert.equal(estimate.distanceKm, 7.34);
    assert.equal(estimate.durationMinutes, 21);
    assert.equal(estimate.distanceSource, "google_maps");
    assert.equal(estimate.trafficTimeZone, "America/Mexico_City");
    assert.ok(estimate.trafficDepartureTime);
    const calls = routeCalls;
    assert.equal((await send()).status, 200);
    assert.equal(routeCalls, calls, "Exact authorized replay uses verified evidence only");
    const emptyReplay = await send({ ...input, items: [] });
    assert.equal(emptyReplay.status, 400);
    assert.equal((await emptyReplay.json()).estimatedCost, undefined);
    assert.equal(routeCalls, calls, "Empty input cannot reuse a previously valid estimate");
    const spanishInvalid = await send({ ...input, items: [] }, "es");
    assert.match((await spanishInvalid.json()).message, /Agrega artículos al inventario para calcular la precotización/);
    const invalidLoad = await send({ ...input, items: [{ name: "Chair", quantity: 1, estimatedWeightKg: -1, estimatedVolumeM3: -1 }] } as any);
    assert.equal(invalidLoad.status, 400);
    const invalidLoadBody = await invalidLoad.json();
    assert.equal(invalidLoadBody.code, "ESTIMATE_LOAD_UNAVAILABLE");
    assert.equal(invalidLoadBody.truckRecommendation, undefined, "Missing load cannot fall back to the largest truck");
    // Changed input cannot receive the prior successful cached route.
    providerBody = { routes: [{ distanceMeters: 10, duration: "bad" }] };
    const malformed = await send({ ...input, fromAddress: "Synthetic changed origin" });
    assert.equal(malformed.status, 502);
    assert.equal((await malformed.json()).code, "INVALID_RESPONSE");
    providerStatus = 500;
    assert.equal((await send({ ...input, fromAddress: "Synthetic provider failure" })).status, 502);
    providerStatus = 200;
    providerBody = { routes: [{ distanceMeters: 7341, duration: "1221.5s" }] };
    assert.equal((await send({ ...input, fromAddress: "Synthetic provider failure" })).status, 200);
    const count = routeCalls;
    process.env.QUOTE_BUDGET_CALCULATION_15M = "1";
    const limited = await send();
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    assert.equal((await limited.json()).code, "QUOTE_BUDGET_LIMIT");
    assert.equal(routeCalls, count);
    const internal = await send(input, "en", true);
    assert.equal(internal.status, 200, await internal.clone().text());
    assert.equal(internal.headers.getSetCookie().some(value => value.startsWith("usg_visitor=")), false);
    const internalCalls = routeCalls;
    assert.equal(internalCalls, count + 1, "staff cannot replay another visitor/account's cached result");
    assert.equal((await send(input, "en", true)).status, 200);
    assert.equal(routeCalls, internalCalls, "internal exact replay does not require public identity");
    assert.equal((await send()).status, 429, "staff activity neither clears nor changes public allowance");
    const unauthorized = await send({ ...input, quoteId: "00000000-0000-4000-8000-000000000000" }, "en", true);
    assert.equal(unauthorized.status, 403, "internal scope does not replace record access");
    assert.equal(routeCalls, internalCalls);
    assert.deepEqual(await storage.getInventoryByQuote(quote.id), initialInventory);
    const all = lines.join("\n");
    assert.doesNotMatch(all, /synthetic_estimate_signing|synthetic_route_key|wrong-proof|invalid-synthetic-config|Synthetic origin|Synthetic chair|SELECT |DELETE FROM |127\.0\.0\.1/);
    const events = lines.map(line => JSON.parse(line));
    assert.ok(events.some(e => e.stage === "budget-signing" && e.reason === "budget-signing-missing"));
    assert.ok(events.some(e => e.stage === "budget-configuration" && e.reason === "budget-configuration-invalid"));
  } finally {
    restore(); transport.mock.restore();
    delete process.env.QUOTE_BUDGET_CALCULATION_15M;
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});

test("transaction rollback cannot replace the original failure; classification never prints free text", async () => {
  const original = new BudgetInfrastructureError("budget-read", Object.assign(new Error("private SQL and identity"), { code: "42501" }));
  let discarded: boolean | undefined;
  const fake = { connect: async () => ({
    query: async (query: string) => { if (query === "ROLLBACK") throw Object.assign(new Error("private rollback payload"), { code: "ECONNRESET" }); },
    release: (discard: boolean) => { discarded = discard; },
  }) };
  const lines: string[] = [], restore = installPrivateConsole(line => lines.push(line));
  try {
    await assert.rejects(ledgerTransaction(async () => { throw original; }, fake as any), error => error === original);
    assert.equal(discarded, true);
    assert.equal(budgetFailureMetadata(original).reason, "budget-permission-denied");
    assert.equal((original.rollbackError as any).code, "ECONNRESET");
    assert.doesNotMatch(lines.join("\n"), /private|SQL|identity|payload/);
    for (const [code, reason] of [["42P01", "budget-schema-missing"], ["25006", "budget-read-only"], ["08006", "budget-connectivity"], ["57014", "budget-timeout"], ["53300", "budget-capacity"], ["untrusted", "budget-unknown"]]) {
      assert.equal(budgetFailureMetadata(new BudgetInfrastructureError("budget-read", { cause: { code } })).reason, reason);
    }
  } finally { restore(); }
});
