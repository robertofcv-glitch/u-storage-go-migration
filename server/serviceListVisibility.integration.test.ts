import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { freshLaunchState, userRoles, platformRoles, platformRoleModules, quotes, operationalServices, serviceConfirmations } from "@shared/schema";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";

// Evidence stores absent from the deployed database when the Servicios list
// returned 500 / 42P01 (schema names only; verified read-only on 2026-11-20).
// A fully provisioned fixture hides this, so the test removes them explicitly.
const DEPLOYED_ABSENT = ["service_confirmations", "quote_price_adjustments", "quote_adjustment_refunds",
  "service_allocations", "service_allocation_receipts", "service_vehicle_requests", "quote_vehicle_selections"];

test("Servicios list shows existing services when optional evidence stores are not installed", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_service_test_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" }).onConflictDoNothing();
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: subject === "root" ? INITIAL_ADMIN_EMAIL : `servicelist-${subject}@u-storagelogistics.com`, verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const cookies: Record<string, string> = {};
  const request = async (actor: string, path: string) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api${path}`, {
      headers: { Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}` } });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  try {
    const policies: Record<string, string[]> = { ops: [C.SERVICE_READ], cx: [C.SERVICE_READ, C.SERVICE_CX_PREPARE], denied: [] };
    for (const actor of ["root", ...Object.keys(policies)]) {
      const response = await request(actor, "/impersonate/current");
      assert.equal(response.status, 200, await response.clone().text());
      if (actor === "root") continue;
      const user = (await response.json()).user;
      const [role] = await db.insert(platformRoles).values({ slug: `servicelist_fixture_${actor}`, name: actor }).returning();
      await db.insert(userRoles).values([{ userId: user.id, role: "admin" }, { userId: user.id, role: role.slug }]);
      if (policies[actor].length) await db.insert(platformRoleModules).values(policies[actor].map(moduleKey => ({ roleId: role.id, moduleKey })));
    }

    // Genuine empty result: a successful response with no rows.
    const empty = await request("ops", "/admin/services?view=all");
    assert.equal(empty.status, 200, await empty.clone().text());
    assert.deepEqual((await empty.json()).services, []);

    const [quote] = await db.insert(quotes).values({ fromAddress: "Origin", toAddress: "Destination", homeSize: "small",
      serviceMode: "general_point_to_point", workflowMode: "dispatch", commercialStage: "confirmed" }).returning();
    const [service] = await db.insert(operationalServices).values({ quoteId: quote.id, stage: "confirmed",
      snapshot: { quoteId: quote.id, contact: { name: "Visible Fixture Customer", email: "visible@example.test" } } }).returning();
    assert.ok(service.serviceNumber, "existing numbering assigns the service identity");

    // Fully installed: the list is complete and reports nothing unavailable.
    const installed = await (await request("ops", "/admin/services?view=all")).json();
    assert.equal(installed.services.length, 1);
    assert.deepEqual(installed.services[0].unavailable, []);

    // Reproduce the deployed schema.
    for (const name of DEPLOYED_ABSENT) await db.execute(sql.raw(`DROP TABLE IF EXISTS "${name}" CASCADE`));
    await assert.rejects(() => db.query.serviceConfirmations.findFirst(), (error: any) => (error.cause || error).code === "42P01",
      "the unguarded confirmation read is the observed undefined-relation failure");
    void serviceConfirmations;

    for (const actor of ["root", "ops", "cx"]) {
      const list = await request(actor, "/admin/services?view=all");
      assert.equal(list.status, 200, `${actor} ${await list.clone().text()}`);
      const [row] = (await list.json()).services;
      assert.equal(row.id, service.id);
      assert.equal(row.serviceNumber, service.serviceNumber);
      assert.equal(row.stage, "confirmed");
      assert.equal(row.quoteId, quote.id);
      assert.equal(row.customerName, "Visible Fixture Customer");
      assert.deepEqual(row.unavailable, ["confirmation_evidence", "price_adjustments"]);
      assert.equal(row.fulfillment.originalReservation, null);
      assert.equal(row.fulfillment.originalReservationAvailable, false, "absence is reported as unavailable, not as empty history");
    }
    // Existing filters and search still apply.
    assert.equal((await (await request("ops", "/admin/services?view=confirmed")).json()).services.length, 1);
    assert.equal((await (await request("ops", "/admin/services?view=closed")).json()).services.length, 0);
    assert.equal((await (await request("ops", `/admin/services?view=all&search=${service.serviceNumber}`)).json()).services.length, 1);
    assert.equal((await (await request("ops", "/admin/services?view=all&search=no-such-customer")).json()).services.length, 0);

    // The existing detail link target loads in both workspaces.
    for (const workspace of ["admin-operations", "admin-customer-care"]) {
      const detail = await request("cx", `/admin/services/${service.id}?workspace=${workspace}`);
      assert.equal(detail.status, 200, await detail.clone().text());
      const body = await detail.json();
      assert.equal(body.service.id, service.id);
      assert.deepEqual(body.unavailable, ["confirmation_evidence", "price_adjustments"]);
      assert.equal(body.amendments.unavailable, true);
      assert.deepEqual(body.amendments.items, []);
    }
    assert.equal((await request("ops", "/admin/services/numbering-compatibility")).status, 200);

    // Authorization is unchanged: no service capability, no list or detail.
    assert.equal((await request("denied", "/admin/services?view=all")).status, 403);
    assert.equal((await request("denied", `/admin/services/${service.id}`)).status, 403);

    // A core dependency failure is still an explicit error, never an empty list.
    await db.execute(sql.raw(`ALTER TABLE service_collections RENAME TO service_collections_absent`));
    const failed = await request("ops", "/admin/services?view=all");
    assert.equal(failed.status, 500);
    const failure = await failed.json();
    assert.equal(failure.code, "SERVICE_OPERATION_FAILED");
    assert.equal(failure.services, undefined);
  } finally {
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
