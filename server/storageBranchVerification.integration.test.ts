import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, getAccountDatabase, closeAccountDatabase, closeQuoteDatabase } from "./db";
import { countries, cities, cityServiceCoverage, ustorageBranches, ustorageSettings } from "@shared/schema";
import { registerRoutes } from "./routes";
import { getStorageRecommendation, validateStorageProximity } from "./services/ustorageBranchService";
import { safeErrorMetadata } from "./privateLogging";

test("selected branch verification uses canonical identity, not address geocoding, under read-only safeguards", { timeout: 90_000 }, async t => {
  process.env.NODE_ENV = "production";
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.MIGRATION_MODE = "true";
  process.env.SESSION_SECRET = "synthetic_branch_verification";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.GOOGLE_PLACES_API_KEY = "synthetic_not_a_provider_credential";
  pool.options.options = "-c default_transaction_read_only=on";
  const setup = getAccountDatabase();
  const enabled = { branchMovesEnabled: true, generalMovesEnabled: false, intoStorageEnabled: true, outOfStorageEnabled: true };

  await setup.insert(ustorageSettings).values(enabled).onConflictDoNothing();
  await setup.update(ustorageSettings).set(enabled);
  const [branch] = await setup.select().from(ustorageBranches)
    .where(and(eq(ustorageBranches.catalogStatus, "official"), eq(ustorageBranches.isActive, true))).limit(1);
  assert.ok(branch?.address && branch.googlePlaceId, "Disposable official catalog is required");
  const [other] = await setup.insert(ustorageBranches).values({
    ...branch, id: "synthetic-second-branch", externalId: "synthetic-second-branch",
    googlePlaceId: "synthetic-second-place", name: "Synthetic second branch",
  }).returning();
  // Availability remains honestly unavailable; all external fetches below are synthetic.
  await setup.update(ustorageBranches).set({ url: null }).where(eq(ustorageBranches.id, branch.id));
  const nativeFetch = globalThis.fetch, external: string[] = [];
  mock.method(globalThis, "fetch", async (input: any, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.url || input.toString());
    if (url.hostname === "127.0.0.1") return nativeFetch(input, init);
    external.push(url.origin + url.pathname);
    if (url.hostname === "places.googleapis.com") return Response.json({ places: [{ location: { latitude: 0, longitude: 0 } }] });
    if (url.hostname === "u-storage.com.mx") return new Response("Synthetic unavailable storage listing", { status: 503 });
    throw new Error("Unexpected external request in isolated branch verification");
  });
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: null, sessionId: null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const input = { fromAddress: "Synthetic unresolvable customer address", toAddress: "Synthetic unresolvable selected branch address", volumeM3: 12 };
  const post = (body: unknown) => fetch(`http://127.0.0.1:${address.port}/api/quotes/storage-recommendation`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const counts = async () => (await setup.execute(sql`SELECT
    (SELECT count(*)::int FROM quotes) AS quotes,
    (SELECT count(*)::int FROM users) AS users`)).rows[0];
  try {
    const before = await counts();
    await t.test("reproduces the address-only null result that left the selected branch unverified", async () => {
      assert.equal(await getStorageRecommendation(input), null);
      assert.equal(external.length, 2, "Provider returned locations outside every official branch");
      external.length = 0;
    });
    await t.test("both arrival and departure verify the exact selected branch without geocoding, even with unavailable rental listings", async () => {
      for (const direction of ["into_storage", "out_of_storage"] as const) {
        const response = await post({
          ...input,
          fromAddress: `Synthetic fresh origin ${direction}`, toAddress: `Synthetic fresh destination ${direction}`,
          fromBranchId: direction === "out_of_storage" ? branch.id : null,
          toBranchId: direction === "into_storage" ? branch.id : null,
        });
        assert.equal(response.status, 200, await response.clone().text());
        const { recommendation } = await response.json();
        assert.equal(recommendation.branch.id, branch.id);
        assert.equal(recommendation.branch.address, branch.address);
        assert.equal(recommendation.moveType, direction);
        assert.ok(recommendation.suggestedTier);
      }
      assert.equal(external.filter(url => url.startsWith("https://places.googleapis.com")).length, 0,
        "Selected catalog endpoints do not require geocoding; rental listings are a separate availability check");
    });
    await t.test("unavailable, missing and incomplete branches fail explicitly rather than matching a different branch", async () => {
      const request = { ...input, toBranchId: branch.id };
      let response = await post({ ...request, toBranchId: "unknown-fixture-branch" });
      assert.equal(response.status, 422); assert.equal((await response.json()).code, "BRANCH_NOT_FOUND");
      await setup.update(ustorageBranches).set({ isActive: false }).where(eq(ustorageBranches.id, branch.id));
      response = await post(request);
      assert.equal(response.status, 409); assert.equal((await response.json()).code, "BRANCH_UNAVAILABLE");
      await setup.update(ustorageBranches).set({ isActive: true, googlePlaceId: null }).where(eq(ustorageBranches.id, branch.id));
      response = await post(request);
      assert.equal(response.status, 503); assert.equal((await response.json()).code, "BRANCH_DATA_INCOMPLETE");
      await setup.update(ustorageBranches).set({ googlePlaceId: branch.googlePlaceId }).where(eq(ustorageBranches.id, branch.id));
      response = await post(request);
      assert.equal(response.status, 200, "The same selection can be retried after readiness is restored");
      assert.equal(external.filter(url => url.startsWith("https://places.googleapis.com")).length, 0);
    });
    await t.test("selection does not bypass policy or permit two branch endpoints", async () => {
      let response = await post({ ...input, fromBranchId: branch.id, toBranchId: other.id });
      assert.equal(response.status, 422); assert.equal((await response.json()).code, "INVALID_ENDPOINT_COMBINATION");
      response = await post({ ...input, toBranchId: { id: branch.id } });
      assert.equal(response.status, 400); assert.equal((await response.json()).code, "INVALID_REQUEST");
      for (const flag of ["branchMovesEnabled", "intoStorageEnabled", "outOfStorageEnabled"] as const) {
        await setup.update(ustorageSettings).set({ ...enabled, [flag]: false });
        response = await post({ ...input, ...(flag === "outOfStorageEnabled" ? { fromBranchId: branch.id } : { toBranchId: branch.id }) });
        assert.equal(response.status, 409);
        assert.equal((await response.json()).code, flag === "branchMovesEnabled" ? "BRANCH_MOVES_DISABLED" : "DIRECTION_DISABLED");
      }
      await setup.update(ustorageSettings).set(enabled);
      assert.deepEqual(await counts(), before);
      assert.equal((await db.execute(sql`SELECT current_setting('transaction_read_only') AS mode`)).rows[0].mode, "on");
      await assert.rejects(db.execute(sql`UPDATE ustorage_settings SET updated_at=updated_at`), error => {
        assert.equal(safeErrorMetadata(error).code, "25006"); return true;
      });
      assert.equal(process.env.MIGRATION_MODE, "true");
    });
    await t.test("active polygons govern public lists, recommendations, matches and direct branch IDs; unavailable coverage remains optional", async () => {
      const [country]=await setup.insert(countries).values({code:"XX",name:"Synthetic Coverage Country",nameEs:"País de prueba",currency:"MXN",currencySymbol:"$"}).returning();
      const [city]=await setup.insert(cities).values({countryId:country.id,name:"Synthetic Coverage City",isActive:true,timezone:"America/Mexico_City"}).returning();
      await setup.update(cities).set({isActive:false});
      await setup.update(cities).set({isActive:true}).where(eq(cities.id,city.id));
      await setup.update(ustorageBranches).set({lat:"0.001",lng:"0.001"}).where(eq(ustorageBranches.id,branch.id));
      await setup.update(ustorageBranches).set({lat:"4",lng:"4"}).where(eq(ustorageBranches.id,other.id));
      const shape={type:"MultiPolygon",coordinates:[[[[-1,-1],[2,-1],[2,2],[-1,2],[-1,-1]]]]};
      const areas={[city.id]:{draft:shape,published:shape,draftVersion:1,publishedVersion:1}};
      await setup.insert(cityServiceCoverage).values({id:"platform",enabled:true,revision:12,areas})
        .onConflictDoUpdate({target:cityServiceCoverage.id,set:{enabled:true,revision:12,areas}});
      const root=`http://127.0.0.1:${address.port}`;
      let response=await fetch(root+"/api/ustorage/branches");
      assert.equal(response.status,200);
      let catalog=await response.json();
      assert.deepEqual(catalog.branches.map((b:any)=>b.id),[branch.id]);
      assert.equal(catalog.coverageRevision,12);
      const proximity=await validateStorageProximity({fromAddress:"Coverage inside origin",toAddress:"Coverage inside destination"});
      assert.equal(proximity.toMatch?.id,branch.id,"matching candidates exclude outside branches");
      const recommendation=await getStorageRecommendation({fromAddress:"Coverage inside origin",toAddress:"Coverage inside destination"});
      assert.equal(recommendation?.branch.id,branch.id,"nearby recommendations retain inside warehouses");
      response=await post({...input,toBranchId:other.id});
      assert.equal(response.status,422);assert.equal((await response.json()).code,"COVERAGE_OUTSIDE");
      response=await fetch(root+`/api/ustorage/availability?branchId=${other.id}`);
      assert.equal(response.status,422);assert.equal((await response.json()).code,"COVERAGE_OUTSIDE");
      response=await post({...input,toBranchId:branch.id});
      assert.equal(response.status,200,"inside direct branch ID remains selectable");
      await setup.update(cityServiceCoverage).set({enabled:false});
      catalog=await (await fetch(root+"/api/ustorage/branches")).json();
      assert(catalog.branches.some((b:any)=>b.id===other.id),"disabled coverage does not enforce polygons");
      await setup.update(cityServiceCoverage).set({enabled:true,areas:{}});
      response=await fetch(root+"/api/ustorage/branches");
      assert.equal(response.status,200,"missing geometry does not disable the branch catalog");
      catalog=await response.json();
      assert.equal(catalog.coverageReviewRequired,true);
      assert(catalog.branches.some((b:any)=>b.id===other.id));
      await setup.delete(cityServiceCoverage);
      response=await fetch(root+"/api/ustorage/branches");
      assert.equal(response.status,200,"unavailable coverage state keeps catalog capture usable");
      assert.equal((await response.json()).coverageReviewRequired,true);
    });
  } finally {
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeQuoteDatabase(); await closeAccountDatabase(); await pool.end();
  }
});
