import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { freshLaunchState, quotes, quoteActivityLog, quoteOfferRevisions, quoteFinalOfferStates,
  platformRoles, platformRoleModules, userRoles } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";

test("saved route reads enforce quote access, coalesce Google work and never write commercial evidence", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_route";
  process.env.SESSION_SECRET = "synthetic_route_session";
  process.env.GOOGLE_PLACES_API_KEY = "synthetic-route-never-networked";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: id === "root" ? INITIAL_ADMIN_EMAIL : `${id}@example.test`, verification: { status: "verified" } }],
  }));
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    const id = req.header("x-fixture-actor");
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: id || null, sessionId: id || null }),
      { [Symbol.for("@clerk/express.auth")]: true }); next();
  });
  const server = createServer(app); await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const originalFetch = globalThis.fetch;
  const request = (path: string, actor = "root") => originalFetch(`http://127.0.0.1:${address.port}${path}`, {
    headers: actor ? { "x-fixture-actor": actor } : {},
  });
  let calls = 0;
  let release: (() => void) | undefined;
  let wait: Promise<void> | undefined;
  let providerStatus = 200;
  const waypoints: any[] = [];
  try {
    const identities: Record<string, string> = {};
    for (const actor of ["root", "viewer", "customer", "excluded"]) {
      const r = await request("/api/impersonate/current", actor);
      assert.equal(r.status, 200); identities[actor] = (await r.json()).user.id;
    }
    const [role] = await db.insert(platformRoles).values({ slug: "route_readonly", name: "Route viewing" }).returning();
    await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:quotes" });
    await db.insert(userRoles).values([{ userId: identities.viewer, role: "admin" }, { userId: identities.viewer, role: role.slug }]);
    const [excludedRole] = await db.insert(platformRoles).values({ slug: "route_excluded", name: "No Sales access" }).returning();
    await db.insert(platformRoleModules).values({ roleId: excludedRole.id, moduleKey: "module:dashboard" });
    await db.insert(userRoles).values([{ userId: identities.excluded, role: "admin" }, { userId: identities.excluded, role: excludedRole.slug }]);
    const [q, draft, missing, failing, changing] = await db.insert(quotes).values(
      ["normal", "draft", "missing", "failing", "changing"].map(kind => ({
        userId: identities.customer, quoteOrigin: "public", isPartial: kind === "draft",
        fromAddress: kind === "missing" ? "" : `Saved ${kind} origin`,
        toAddress: "Saved destination", homeSize: "studio", serviceMode: "general_point_to_point",
        finalReview: { details: { originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "" } },
      })),
    ).returning();
    const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: q.id, version: 1,
      amount: "1000", currency: "MXN", snapshot: { quote: { fromAddress: "Frozen address" } },
      preparedAt: new Date(), deadline: new Date("2040-01-01") }).returning();
    await db.insert(quoteFinalOfferStates).values({ quoteId: q.id, offerRevisionId: offer.id,
      sendKey: "route-test-frozen", pdfEs: "frozen", pdfEn: "frozen" });
    mock.method(globalThis, "fetch", async (url: any, init?: any) => {
      assert.equal(String(url), "https://routes.googleapis.com/directions/v2:computeRoutes", "no other external services");
      calls++; waypoints.push(JSON.parse(init.body));
      if (wait) await wait;
      return new Response(JSON.stringify(providerStatus === 200 ? { routes: [{
        distanceMeters: 7341, duration: "1221s", polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" },
      }] } : { error: { message: "PRIVATE upstream body" } }), { status: providerStatus });
    });
    const route = (id: string, actor = "root") => request(`/api/admin/quotes/${id}/review-route`, actor);
    assert.equal((await route(q.id, "")).status, 401);
    assert.equal((await route(q.id, "customer")).status, 403);
    assert.equal((await route(q.id, "excluded")).status, 403, "being staff does not confer Sales route access");
    assert.equal((await route(draft.id, "customer")).status, 403);
    assert.equal((await route("missing-quote")).status, 404);
    assert.equal((await request(`/api/admin/quotes/${q.id}/review-route?fromAddress=Injected`)).status, 400);
    assert.equal((await route(missing.id)).status, 400);
    assert.equal(calls, 0, "no unauthorized, missing or arbitrary waypoint requests reach Google");
    const before = await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
    const evidence = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id));
    const offers = await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, q.id));
    const states = await db.select().from(quoteFinalOfferStates).where(eq(quoteFinalOfferStates.quoteId, q.id));
    wait = new Promise(resolve => { release = resolve; });
    const a = route(q.id), b = route(q.id, "viewer");
    // Wait for both authorized requests to reach the shared in-flight lookup.
    await new Promise(resolve => setTimeout(resolve, 200));
    release!(); wait = undefined;
    const [one, two] = await Promise.all([a, b]);
    assert.equal(one.status, 200); assert.equal(two.status, 200);
    const result = await one.json();
    assert.deepEqual(await two.json(), result);
    assert.equal(calls, 1);
    assert.match(one.headers.get("cache-control")!, /no-store/);
    assert.equal(result.quoteId, q.id); assert.match(result.endpointIdentity, /Saved normal origin/);
    assert.equal(result.path.length, 3); assert.equal(result.distanceKm, 7.34); assert.equal(result.durationMinutes, 21);
    assert.deepEqual(waypoints[0].origin, { address: q.fromAddress });
    assert.equal((await route(q.id)).status, 503, "bounded retry does not trigger immediate extra Google work");
    assert.equal(calls, 1);
    assert.deepEqual(await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }), before);
    assert.deepEqual(await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id)), evidence);
    assert.deepEqual(await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, q.id)), offers);
    assert.deepEqual(await db.select().from(quoteFinalOfferStates).where(eq(quoteFinalOfferStates.quoteId, q.id)), states);
    providerStatus = 429;
    const failure = await route(failing.id);
    assert.equal(failure.status, 503);
    const failureBody = await failure.json();
    assert.equal(failureBody.code, "RATE_LIMITED"); assert.equal(failureBody.distanceKm, null);
    assert.equal(JSON.stringify(failureBody).includes("PRIVATE"), false);
    providerStatus = 200;
    wait = new Promise(resolve => { release = resolve; });
    const late = route(changing.id);
    while (calls < 3) await new Promise(resolve => setTimeout(resolve, 10));
    await db.update(quotes).set({ fromAddress: "New saved pickup" }).where(eq(quotes.id, changing.id));
    release!(); wait = undefined;
    assert.equal((await late).status, 409, "old provider result rejected after a saved change");
    assert.equal((await route(changing.id)).status, 200, "new identity is independent of old request cooldown");
  } finally {
    release?.(); mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
