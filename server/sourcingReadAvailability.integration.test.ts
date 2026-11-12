import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { db, pool } from "./db";
import { users, userRoles, adminPermissions, quotes } from "@shared/schema";
import { registerSourcingRouter } from "./sourcingRouter";
import { inspectSourcingReadSchema, sourcingReadSchemaReady } from "./services/sourcingReadSchema";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";

test("optional sourcing reads expose setup honestly without writes, fake history or masked outages", { timeout: 90_000 }, async () => {
  assertIsolatedTestTarget(process.env);
  for (const file of ["0064_direct_sourcing.sql", "0065_sourcing_bidding.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  const [admin] = await db.insert(users).values({ isActive: true }).returning();
  // Explicit current role authority is required; legacy permission flags alone
  // do not establish the synthetic super administrator used by this test.
  await db.insert(userRoles).values([
    { userId: admin.id, role: "admin", isActive: true },
    { userId: admin.id, role: "super_admin", isActive: true },
  ]);
  await db.insert(adminPermissions).values({ userId: admin.id, isSuperAdmin: true, canManageQuotes: true });
  const [quote] = await db.insert(quotes).values({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
    homeSize: "studio", serviceMode: "general_point_to_point", workflowMode: "dispatch",
    isPartial: false, commercialStage: "under_review", workflowStatus: "under_review", sourcingRequired: true }).returning();
  const app = express();
  app.use((req: any, _res, next) => {
    if (!req.header("x-without-user")) req.clerkLocalUserId = admin.id;
    req.session = {};
    next();
  });
  app.use("/api", registerSourcingRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/admin/quotes`;
  const get = (suffix: string, id = quote.id, headers = {}) => fetch(`${base}/${id}/sourcing${suffix}`, { headers });
  let renamed = false;
  const originalExecute = db.execute;
  try {
    for (const suffix of ["", "/bidding"]) {
      const response = await get(suffix);
      assert.equal(response.status, 200);
      assert.notEqual((await response.json()).availability, "setup_required");
    }
    await pool.query("ALTER TABLE sourcing_rounds RENAME TO fixture_retained_sourcing_rounds");
    renamed = true;
    sourcingReadSchemaReady.invalidate();
    for (const suffix of ["", "/bidding"]) {
      const response = await get(suffix);
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal(response.headers.get("cache-control"), "no-store");
      const setup = await response.json();
      assert.equal(setup.availability, "setup_required");
      assert.equal(setup.enabled, false);
      assert.equal(setup.routeChoice.canChange, false, "retained required sourcing cannot be assumed empty");
      assert.equal(setup.routeChoice.canSelect, true, "authorized staff may explore locally without authorizing a write");
      assert.ok(setup.routeChoice.blockers.manual);
      assert.equal(setup.current, undefined, "unverified history must not be fabricated");
      assert.equal(setup.history, undefined);
      assert.equal((await get(suffix, "nonexistent-quote")).status, 404);
      assert.ok([401, 403].includes((await get(suffix, quote.id, { "x-without-user": "true" })).status));
    }
    assert.deepEqual((await db.select().from(quotes)).find(q => q.id === quote.id), quote);
    await pool.query("ALTER TABLE fixture_retained_sourcing_rounds RENAME TO sourcing_rounds");
    renamed = false;
    assert.equal(await inspectSourcingReadSchema(), true, "authoritative repair check retires cached absence");
    for (const suffix of ["", "/bidding"]) {
      const response = await get(suffix);
      assert.equal(response.status, 200);
      assert.notEqual((await response.json()).availability, "setup_required");
    }
    await pool.query("ALTER TABLE sourcing_commitments RENAME COLUMN compensation TO fixture_retained_compensation");
    try {
      assert.equal(await inspectSourcingReadSchema(), false, "existing tables with missing read columns are not ready");
    } finally {
      await pool.query("ALTER TABLE sourcing_commitments RENAME COLUMN fixture_retained_compensation TO compensation");
    }
    sourcingReadSchemaReady.invalidate();
    await pool.query("ALTER TABLE partner_participation RENAME TO fixture_retained_participation");
    try {
      assert.equal(await inspectSourcingReadSchema(), true, "optional participation is separate from readable obligations");
      for (const suffix of ["", "/bidding"]) {
        const response = await get(suffix);
        const data = await response.json();
        assert.notEqual(data.availability, "setup_required");
        if (!suffix) {
          assert.equal(data.routeChoice.blockers.direct, "participation_setup_required");
          assert.equal(data.routeChoice.blockers.manual, null);
        }
      }
      assert.equal((await get("/partners")).status, 503, "schema absence is not a verified empty eligible list");
    } finally {
      await pool.query("ALTER TABLE fixture_retained_participation RENAME TO partner_participation");
      sourcingReadSchemaReady.invalidate();
    }
    await pool.query("ALTER TABLE sourcing_launch RENAME COLUMN direct_enabled TO fixture_direct_enabled");
    try {
      const response = await get("");
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.notEqual(data.availability, "setup_required");
      assert.equal(data.routeChoice.blockers.manual, null);
      assert.equal(data.routeChoice.blockers.direct, "direct_setup_disabled");
      assert.equal(data.routeChoice.blockers.bidding, "bidding_setup_disabled");
    } finally {
      await pool.query("ALTER TABLE sourcing_launch RENAME COLUMN fixture_direct_enabled TO direct_enabled");
    }
    (db as any).execute = async () => { throw Object.assign(new Error("Synthetic connection failure"), { code: "08006" }); };
    for (const suffix of ["", "/bidding"]) {
      const response = await get(suffix);
      assert.equal(response.status, 500, "catalog errors are not misreported as optional setup");
      assert.equal((await response.json()).code, "QUOTE_READ_UNAVAILABLE");
    }
  } finally {
    (db as any).execute = originalExecute;
    if (renamed) await pool.query("ALTER TABLE fixture_retained_sourcing_rounds RENAME TO sourcing_rounds");
    sourcingReadSchemaReady.invalidate();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
