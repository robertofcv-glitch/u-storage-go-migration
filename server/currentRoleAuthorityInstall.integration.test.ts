import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import express from "express";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { pool, getAccountDatabase, closeAccountDatabase, closeQuoteDatabase } from "./db";
import { users, userRoles, authIdentities, platformRoles, platformRoleModules, adminPermissions } from "@shared/schema";
import { registerRoutes } from "./routes";
import { setQuotePersistenceReady } from "./quotePersistenceContext";
import { QUOTE_SAVING_REPAIR_DIGEST } from "./quotePersistenceRepair";
import { ensureCurrentRoleAuthority, OWNER_CAPTURE_GRANT_ACTION, OWNER_COMMERCIAL_GRANT_ACTION } from "./platformGuardInstall";
import { seedCityTimeFixture } from "./testSupport/cityTimeFixture";
import { seedReviewPricingFixture } from "./testSupport/reviewPricingFixture";
import { SECTION_POLICY_KEYS } from "@shared/sectionPermissions";

/**
 * Production-shaped rehearsal: the reviewed commercial chain is installed with
 * the old owner guard, the current-role functions are absent, and the custom
 * Vendedor U-Storage role has only Quotes. Starting the app must install the
 * guards and the one-time capture grant, after which a seller completes the
 * assisted journey through real routes and installed database guards.
 */
test("startup installs current-role guards and the one-time Vendedor U-Storage grant", { timeout: 300_000 }, async t => {
  process.env.NODE_ENV = "production";
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.FRESH_LAUNCH_MODE = "false";
  process.env.SESSION_SECRET = "synthetic_role_guard_install_session";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.QUOTE_SAVING_REPAIR_APPROVAL = QUOTE_SAVING_REPAIR_DIGEST;
  const setup = getAccountDatabase();
  const scalar = async (query: any) => Object.values((await setup.execute(query)).rows[0])[0];
  for (const file of ["0017_quote_commercial_foundation.sql", "0020_quote_finance.sql", "0063_commercial_outcomes.sql",
    "0064_direct_sourcing.sql", "0064_unresolved_quote_intake.sql", "0072_review_entry_ownership.sql"])
    await setup.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
  // Match production: none of the current-role functions are installed.
  await setup.execute(sql.raw(`DROP FUNCTION IF EXISTS platform_lock_authority(text,text,text[]);
    DROP FUNCTION IF EXISTS platform_actor_has_permission(text,text);
    DROP FUNCTION IF EXISTS platform_quote_owner_eligible(text);
    DROP FUNCTION IF EXISTS platform_role_permissions(text,text);
    DROP FUNCTION IF EXISTS platform_known_permission_keys();`));
  const originalGuard = await scalar(sql`SELECT pg_get_functiondef('guard_quote_commercial_write()'::regprocedure)`) as string;
  assert.equal(await scalar(sql`SELECT md5(${originalGuard})`), "c1a7439b31fdd311607a0c64116dad50",
    "fixture guard matches the inspected production prerequisite");

  const [vendedor] = await setup.insert(platformRoles).values({ slug: "ventas_us", name: "Vendedor U-Storage" }).returning();
  await setup.insert(platformRoleModules).values({ roleId: vendedor.id, moduleKey: "module:quotes" });
  // Production Commercial definition before the owner-approved grant: Quotes is read-only.
  const [commercial] = await setup.select().from(platformRoles).where(eq(platformRoles.slug, "commercial")).then(async rows =>
    rows.length ? rows : setup.insert(platformRoles).values({ slug: "commercial", name: "Commercial" }).returning());
  await setup.delete(platformRoleModules).where(eq(platformRoleModules.roleId, commercial.id));
  await setup.insert(platformRoleModules).values(["module:analytics", "module:communications", "module:dashboard",
    "module:marketing", "module:pricing", "module:quotes", "module:ratings"].map(moduleKey => ({ roleId: commercial.id, moduleKey })));
  const identities: Record<string, any> = {};
  for (const subject of ["sales", "other", "commercial"]) {
    const [user] = await setup.insert(users).values({ email: `${subject}@u-storagelogistics.com`,
      fullName: `Synthetic ${subject}`, userType: "admin", phone: "5512345678", isActive: true }).returning();
    identities[subject] = user;
    await setup.insert(authIdentities).values({ subject, userId: user.id, initialVerifiedEmail: user.email! });
    await setup.insert(userRoles).values([{ userId: user.id, role: "admin" },
      { userId: user.id, role: subject === "commercial" ? "commercial" : "ventas_us" }]);
    // Like the live Commercial account: retained, inactive legacy allocations.
    if (subject === "commercial") await setup.insert(userRoles).values([
      { userId: user.id, role: "ventas", isActive: false }, { userId: user.id, role: "customer_service", isActive: false }]);
    await setup.insert(adminPermissions).values({ userId: user.id }); // every legacy flag false
  }
  await setup.execute(sql`UPDATE ustorage_settings SET general_moves_enabled=true`);
  const modules = async (roleId = vendedor.id) => (await setup.select().from(platformRoleModules)
    .where(eq(platformRoleModules.roleId, roleId))).map(row => row.moduleKey).sort();
  const commercialBefore = await modules(commercial.id);

  await t.test("an unexpected installed guard stops installation and changes nothing", async () => {
    await setup.execute(sql.raw(originalGuard.replace("BEGIN", "BEGIN\n  -- unreviewed drift")));
    const outcome = await ensureCurrentRoleAuthority();
    assert.equal(outcome.guards, "failed");
    assert.equal(await scalar(sql`SELECT to_regprocedure('platform_lock_authority(text,text,text[])') IS NOT NULL`), false,
      "the authority contract is rolled back together with the rejected guard chain");
    assert.equal(await scalar(sql`SELECT to_regprocedure('platform_role_guard_contract()') IS NOT NULL`), false);
    assert.equal(outcome.captureGrant, "granted", "the approved role grant is independent of guard installation");
    assert.equal(outcome.commercialGrant, "granted");
    // Reset so the startup run below observes the original production state.
    await setup.execute(sql.raw(originalGuard));
    await setup.execute(sql`DELETE FROM activity_logs WHERE action=${OWNER_CAPTURE_GRANT_ACTION}`);
    await setup.execute(sql`DELETE FROM platform_role_modules WHERE role_id=${vendedor.id} AND module_key='capability:quotes:assisted'`);
    assert.deepEqual(await modules(), ["module:quotes"]);
    await setup.execute(sql`DELETE FROM activity_logs WHERE action=${OWNER_COMMERCIAL_GRANT_ACTION}`);
    await setup.execute(sql`DELETE FROM platform_role_modules WHERE role_id=${commercial.id}
      AND module_key IN ('capability:quotes:assisted','action:quotes:manage')`);
    assert.deepEqual(await modules(commercial.id), commercialBefore);
  });

  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, passwordEnabled: true, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: identities[subject]?.email, verification: { status: "verified" } }],
  }));
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  // registerRoutes is the real startup path: it runs the installer.
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const cookies: Record<string, string> = {};
  const call = async (path: string, method = "GET", body?: unknown, actor = "sales") => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method, headers: { Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}`, "Content-Type": "application/json",
        "X-Forwarded-Proto": "https" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  const expect = async (response: Response, status: number) => {
    assert.equal(response.status, status, await response.clone().text());
    return response.json();
  };
  let phone = 0;
  const lead = () => ({ startKey: randomUUID(), customerName: "Synthetic seller lead", customerPhone: `55888${String(++phone).padStart(5, "0")}` });
  try {
    await t.test("startup installed the complete guard chain and granted capture once", async () => {
      assert.equal(await scalar(sql`SELECT platform_role_guard_contract()`), true);
      assert.deepEqual(await modules(), ["capability:quotes:assisted", "module:quotes"]);
      assert.equal(Number(await scalar(sql`SELECT count(*) FROM activity_logs WHERE action=${OWNER_CAPTURE_GRANT_ACTION}`)), 1);
      assert.deepEqual(await modules(commercial.id),
        [...commercialBefore, "action:quotes:manage", "capability:quotes:assisted"].sort());
      assert.equal(Number(await scalar(sql`SELECT count(*) FROM activity_logs WHERE action=${OWNER_COMMERCIAL_GRANT_ACTION}`)), 1);
      assert.deepEqual(await ensureCurrentRoleAuthority(),
        { guards: "ready", captureGrant: "already-applied", commercialGrant: "already-applied" });
    });
    await t.test("section registry upgrades legacy vocabulary without allocating or restoring role permissions", async () => {
      const statement = (await readFile("migrations/0076_current_platform_role_authority.sql", "utf8"))
        .match(/CREATE OR REPLACE FUNCTION platform_known_permission_keys\(\)[\s\S]*?\$\$[\s\S]*?\$\$;/)![0];
      const before = await setup.select().from(platformRoleModules).orderBy(platformRoleModules.id);
      await setup.execute(sql.raw(statement.replace(` '${SECTION_POLICY_KEYS.join("','")}',\n`, "")));
      assert.deepEqual(await ensureCurrentRoleAuthority(),
        { guards: "installed", captureGrant: "already-applied", commercialGrant: "already-applied" });
      const keys = await scalar(sql`SELECT platform_known_permission_keys()`) as string[];
      assert.ok(SECTION_POLICY_KEYS.every(key => keys.includes(key)));
      assert.deepEqual(await setup.select().from(platformRoleModules).orderBy(platformRoleModules.id), before);
      await setup.execute(sql.raw(`CREATE OR REPLACE FUNCTION platform_known_permission_keys()
        RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT ARRAY['module:quotes']::text[] $$;`));
      assert.equal((await ensureCurrentRoleAuthority()).guards, "failed", "unknown function drift must stop, not be overwritten");
      assert.deepEqual(await scalar(sql`SELECT platform_known_permission_keys()`), ["module:quotes"]);
      assert.deepEqual(await setup.select().from(platformRoleModules).orderBy(platformRoleModules.id), before);
      await setup.execute(sql.raw(statement));
    });

    await t.test("a Vendedor U-Storage seller starts, saves, reopens, estimates and submits", async () => {
      for (const actor of ["sales", "other"])
        await expect(await call("/api/admin/active-platform-role", "POST", { role: "ventas_us" }, actor), 200);
      assert.equal((await expect(await call("/api/admin/assisted-quotes/create-access"), 200)).canCreate, true);
      const adapter = { query: (text: string) => setup.execute(sql.raw(text)) };
      await seedCityTimeFixture(adapter);
      await seedReviewPricingFixture(adapter);
      process.env.GOOGLE_PLACES_API_KEY = "synthetic_route_key";
      const localFetch = globalThis.fetch;
      const transport = mock.method(globalThis, "fetch", async (input: any, init: any) =>
        String(input) === "https://routes.googleapis.com/directions/v2:computeRoutes"
          ? new Response(JSON.stringify({ routes: [{ distanceMeters: 7341, duration: "1221s" }] }), { status: 200 })
          : localFetch(input, init));
      try {
        const data = {
          fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "medium",
          moveAvailabilityStart: "2035-02-01", moveAvailabilityEnd: "2035-02-03",
          preferredMoveDates: ["2035-02-02"], blockedMoveDates: [],
          needsPacking: false, needsUnpacking: false, needsInsurance: false, needsBox: false,
          inventoryItems: [{ name: "Synthetic chair", quantity: 2, category: "chairs", room: "living" }],
        };
        for (const prefix of ["/api/admin/assisted-quotes", "/api/admin/quotes/assisted"]) {
          const { quote } = await expect(await call(`${prefix}/drafts`, "POST", lead()), 201);
          assert.equal(quote.createdByAdminId, identities.sales.id);
          assert.equal(quote.followUpOwnerId, identities.sales.id);
          await expect(await call(`${prefix}/drafts/${quote.id}`, "PATCH", data), 200);
          const resumed = await expect(await call(`${prefix}/drafts/${quote.id}/resume`, "POST", {}), 200);
          assert.equal(resumed.quote.inventoryItems[0].quantity, 2);
          const estimate = await expect(await call("/api/quotes/calculate-estimate", "POST", {
            quoteId: quote.id, items: data.inventoryItems, originCity: "Synthetic origin",
            fromAddress: data.fromAddress, toAddress: data.toAddress,
          }), 200);
          assert.ok(estimate.estimatedCost.high > 0);
          const final = await expect(await call(`${prefix}/drafts/${quote.id}/finalize`, "POST", {}), 200);
          assert.equal(final.quote.isPartial, false);
          assert.equal(final.quote.commercialStage, "submitted_new");
          const list = await expect(await call("/api/admin/quotes"), 200);
          const rows = Array.isArray(list) ? list : list.quotes;
          assert.ok(rows.some((row: any) => row.id === quote.id), "the submitted request appears in Sales");
        }
      } finally { transport.mock.restore(); }
    });

    await t.test("sellers cannot edit, continue or submit another creator's draft", async () => {
      const { quote } = await expect(await call("/api/admin/assisted-quotes/drafts", "POST", lead(), "other"), 201);
      assert.equal((await call(`/api/admin/assisted-quotes/drafts/${quote.id}`, "PATCH", { contactName: "Not mine" })).status, 403);
      assert.equal((await call(`/api/admin/assisted-quotes/drafts/${quote.id}/resume`, "POST", {})).status, 403);
      assert.equal((await call(`/api/admin/assisted-quotes/drafts/${quote.id}/finalize`, "POST", {})).status, 403);
    });

    await t.test("Commercial captures its own requests and finishes another creator's draft", async () => {
      // No explicit choice: the sole active role is authoritative despite retained legacy roles.
      // (No POST to /api/admin/active-platform-role here.)
      assert.equal((await expect(await call("/api/admin/assisted-quotes/create-access", "GET", undefined, "commercial"), 200)).canCreate, true);
      const own = await expect(await call("/api/admin/assisted-quotes/drafts", "POST", lead(), "commercial"), 201);
      assert.equal(own.quote.createdByAdminId, identities.commercial.id);
      const { quote } = await expect(await call("/api/admin/assisted-quotes/drafts", "POST", lead(), "other"), 201);
      const data = {
        fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "medium",
        moveAvailabilityStart: "2035-02-01", moveAvailabilityEnd: "2035-02-03",
        preferredMoveDates: ["2035-02-02"], blockedMoveDates: [],
        needsPacking: false, needsUnpacking: false, needsInsurance: false, needsBox: false,
        inventoryItems: [{ name: "Synthetic table", quantity: 1, category: "tables", room: "dining" }],
      };
      const localFetch = globalThis.fetch;
      const transport = mock.method(globalThis, "fetch", async (input: any, init: any) =>
        String(input) === "https://routes.googleapis.com/directions/v2:computeRoutes"
          ? new Response(JSON.stringify({ routes: [{ distanceMeters: 7341, duration: "1221s" }] }), { status: 200 })
          : localFetch(input, init));
      try {
        await expect(await call(`/api/admin/assisted-quotes/drafts/${quote.id}`, "PATCH", data, "commercial"), 200);
        await expect(await call(`/api/admin/assisted-quotes/drafts/${quote.id}/resume`, "POST", {}, "commercial"), 200);
        await expect(await call("/api/quotes/calculate-estimate", "POST", { quoteId: quote.id, items: data.inventoryItems,
          originCity: "Synthetic origin", fromAddress: data.fromAddress, toAddress: data.toAddress }, "commercial"), 200);
        const final = await expect(await call(`/api/admin/assisted-quotes/drafts/${quote.id}/finalize`, "POST", {}, "commercial"), 200);
        assert.equal(final.quote.isPartial, false);
        assert.equal(final.quote.createdByAdminId, identities.other.id, "the original creator is preserved");
      } finally { transport.mock.restore(); }
    });

    await t.test("an owner's later removal is respected and never re-added on restart", async () => {
      await setup.execute(sql`DELETE FROM platform_role_modules WHERE role_id=${vendedor.id} AND module_key='capability:quotes:assisted'`);
      assert.equal((await expect(await call("/api/admin/assisted-quotes/create-access"), 200)).canCreate, false);
      assert.equal((await call("/api/admin/assisted-quotes/drafts", "POST", lead())).status, 403);
      assert.deepEqual(await ensureCurrentRoleAuthority(),
        { guards: "ready", captureGrant: "already-applied", commercialGrant: "already-applied" });
      assert.deepEqual(await modules(), ["module:quotes"]);
    });
  } finally {
    mock.restoreAll(); setQuotePersistenceReady(false);
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeQuoteDatabase(); await closeAccountDatabase(); await pool.end();
  }
});
