import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { and, eq } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { db, pool } from "./db";
import { activityLogs, freshLaunchState, platformRoleModules, platformRoles, userRoles, ustorageBranches, quotes } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";

test("assisted capture requires its role-owned action independently of Sales viewing", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_access_test_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const emails: Record<string, string> = { root: INITIAL_ADMIN_EMAIL, sales: "access-sales@u-storagelogistics.com", client: "access-client@example.test" };
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: emails[subject], verification: { status: "verified" } }],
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
  const request = async (path: string, method = "GET", body?: unknown, actor = "root") => {
    // Role writes now require the revision actually read by this editor.
    if (method === "PATCH" && /^\/api\/admin\/platform-roles\/[^/]+$/.test(path) &&
        body && typeof body === "object" && !("revision" in body)) {
      const catalog = await request("/api/admin/platform-roles", "GET", undefined, actor);
      if (actor === "root") assert.equal(catalog.status, 200, await catalog.clone().text());
      if (catalog.ok) {
        const role = (await catalog.json()).roles.find((role: any) => path.endsWith(`/${role.id}`));
        if (role) body = { ...body, revision: role.revision };
      }
    }
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method, headers: { "Content-Type": "application/json", Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  const cap = "capability:quotes:assisted";
  const full = ["module:quotes", cap];
  try {
    await pool.query(await readFile("migrations/0023_assisted_existing_storage.sql", "utf8"));
    const [branch] = await db.select().from(ustorageBranches);
    assert.ok(branch);
    const identities: Record<string, string> = {};
    for (const actor of Object.keys(emails)) {
      const response = await request("/api/impersonate/current", "GET", undefined, actor);
      assert.equal(response.status, 200);
      identities[actor] = (await response.json()).user.id;
    }
    const [sales] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "ventas"));
    assert.ok(sales);
    await db.insert(platformRoleModules).values(full.map(moduleKey => ({ roleId: sales.id, moduleKey }))).onConflictDoNothing();
    const [viewer] = await db.insert(platformRoles).values({ slug: "access_viewer", name: "Quote only" }).returning();
    await db.insert(platformRoleModules).values({ roleId: viewer.id, moduleKey: "module:quotes" });
    await db.insert(userRoles).values([
      { userId: identities.sales, role: "ventas" }, { userId: identities.sales, role: viewer.slug },
    ]);
    const identity = async () => (await (await request("/api/impersonate/current", "GET", undefined, "sales")).json()).user;
    const activate = (role: string) => request("/api/admin/active-platform-role", "POST", { role }, "sales");
    const reads = async (status: number) => {
      assert.equal((await request("/api/admin/quotes/sales-attribution", "GET", undefined, "sales")).status, status, "personal attribution follows active quotes permission");
      for (const prefix of ["/api/admin/assisted-quotes", "/api/admin/quotes/assisted"]) {
        for (const suffix of ["/drafts", "/team-members", "/metrics"]) {
          assert.equal((await request(prefix + suffix, "GET", undefined, "sales")).status, status, prefix + suffix);
        }
      }
    };
    const createAndResume = async (actor = "sales", continuationActor = actor) => {
      for (const prefix of ["/api/admin/assisted-quotes", "/api/admin/quotes/assisted"]) {
        const created = await request(`${prefix}/drafts`, "POST", {
          customerName: "Synthetic sales lead", customerPhone: "+525555555555", confirmNewLead: true,
          quoteOrigin: "public", createdByAdminId: identities.root,
          actingEmployeeId: identities.root, utmSource: "google",
        }, actor);
        assert.equal(created.status, 201, await created.clone().text());
        const { quote } = await created.json();
        assert.equal(quote.quoteOrigin, "assisted");
        assert.equal(quote.acquisitionAvailable, false, "uninstalled optional origin history does not block an assisted start");
        assert.equal(quote.actingEmployeeId, identities[actor]);
        assert.equal(quote.createdByAdminId, identities[actor], "creator comes from the authenticated staff account");
        assert.equal(quote.utmSource, null, "assisted capture must not fabricate a marketing source");
        assert.equal((await request(`${prefix}/drafts/${quote.id}`, "GET", undefined, actor)).status, 200);
        const context = await request(`${prefix}/drafts/${quote.id}`, "PATCH", {
          fromAddress: "Synthetic pickup", toAddress: branch.address,
          fromBranchId: null, toBranchId: branch.id,
        }, actor);
        assert.equal(context.status, 200, await context.clone().text());
        const updated = await request(`${prefix}/drafts/${quote.id}`, "PATCH", {
          customerName: "Updated synthetic sales lead", customerPhone: "+525555555555",
          fromAddress: "Synthetic pickup", toAddress: branch.address,
          fromBranchId: null, toBranchId: branch.id, homeSize: "medium",
          moveAvailabilityStart: "2035-01-01", moveAvailabilityEnd: "2035-01-01",
          preferredMoveDates: ["2035-01-01"], blockedMoveDates: [],
          storageContractStatus: "existing", storageExistingAreaM2: 7.123,
          storageExistingHeightM: 2.75, clientNotes: "Synthetic access matrix",
          needsPacking: false, needsUnpacking: false, needsInsurance: false, needsBox: false,
          inventoryItems: [{ name: "Synthetic chair", quantity: 2, room: "living", category: "chairs" }],
        }, continuationActor);
        assert.equal(updated.status, 200, await updated.clone().text());
        const resumed = await request(`${prefix}/drafts/${quote.id}/resume`, "POST", undefined, continuationActor);
        assert.equal(resumed.status, 200, await resumed.clone().text());
        const saved = (await resumed.json()).quote;
        assert.equal(Number(saved.storageExistingAreaM2), 7.123);
        assert.equal(Number(saved.storageExistingHeightM), 2.75);
        assert.equal(saved.storageExistingMeasurementsAvailable, true);
        assert.equal(saved.storageBranchId, branch.id);
        assert.equal(saved.storageContractStatus, "existing");
        assert.equal(saved.storageRentalIntent, "no_reservation");
        assert.equal(saved.storageSelectedUnitCode, null);
        assert.equal(saved.createdByAdminId, identities[actor]);
        assert.equal(saved.contactName, "Updated synthetic sales lead");
        assert.equal(saved.clientNotes, "Synthetic access matrix");
        for (const key of ["needsPacking", "needsUnpacking", "needsInsurance", "needsBox"])
          assert.equal(saved[key], false, key);
        assert.equal(saved.inventoryItems[0].quantity, 2);
        assert.equal((await request(`${prefix}/drafts/${quote.id}`, "PATCH",
          { inventoryItems: [] }, continuationActor)).status, 200);
        const emptyInventory = await request(`${prefix}/drafts/${quote.id}/finalize`, "POST", undefined, continuationActor);
        assert.equal(emptyInventory.status, 400);
        assert.equal((await emptyInventory.json()).code, "ASSISTED_INVENTORY_REQUIRED");
        const retained = await request(`${prefix}/drafts/${quote.id}/resume`, "POST", undefined, continuationActor);
        assert.equal((await retained.json()).quote.isPartial, true, "rejected submission retains the same draft");
        assert.equal((await request(`${prefix}/drafts/${quote.id}`, "PATCH", {
          inventoryItems: [{ name: "Synthetic chair", quantity: 2, room: "living", category: "chairs" }],
        }, continuationActor)).status, 200);
        const finalized = await request(`${prefix}/drafts/${quote.id}/finalize`, "POST", undefined, continuationActor);
        assert.equal(finalized.status, 200, await finalized.clone().text());
        const submitted = (await finalized.json()).quote;
        assert.equal(submitted.isPartial, false);
        assert.equal(Number(submitted.storageExistingAreaM2), 7.123);
        assert.equal(submitted.storageContractStatus, "existing");
        assert.equal(submitted.quoteOrigin, "assisted");
        assert.equal(submitted.createdByAdminId, identities[actor]);
        assert.equal((await request(`${prefix}/drafts/${quote.id}`, "PATCH", { homeSize: "large" }, actor)).status, 409);
      }
    };
    assert.equal((await activate("ventas")).status, 200);
    assert.deepEqual((await identity()).effectivePermissions.sort(), [...full].sort());
    await reads(200);
    await createAndResume();
    await createAndResume("root");
    const otherStart = await request("/api/admin/assisted-quotes/drafts", "POST", {
      customerName: "Another creator's lead", customerPhone: "+525555555556", confirmNewLead: true,
    }, "root");
    assert.equal(otherStart.status, 201, await otherStart.clone().text());
    const otherQuote = (await otherStart.json()).quote;
    // Retained historical assignment is deliberately not creator evidence.
    await db.update(quotes).set({ followUpOwnerId: identities.sales }).where(eq(quotes.id, otherQuote.id));
    for (const prefix of ["/api/admin/assisted-quotes", "/api/admin/quotes/assisted"]) {
      for (const [suffix, method, body] of [["", "GET", undefined], ["", "PATCH", { homeSize: "large" }],
        ["/resume", "POST", {}], ["/finalize", "POST", {}]] as const) {
        const denied = await request(`${prefix}/drafts/${otherQuote.id}${suffix}`, method, body, "sales");
        assert.equal(denied.status, 403, `${method} ${prefix}${suffix}: ${await denied.text()}`);
      }
    }
    const save = await request(`/api/admin/platform-roles/${sales.id}`, "PATCH", { name: "Ventas edited", modules: full });
    assert.equal(save.status, 200, await save.clone().text());
    assert.deepEqual((await save.json()).modules.sort(), [...full].sort());
    await reads(200);
    const audits = await db.select().from(activityLogs).where(and(eq(activityLogs.entityId, sales.id), eq(activityLogs.action, "platform_role.updated")));
    assert.equal(audits.length, 1);

    // Editable request slug cannot impersonate the trusted role definition.
    assert.equal((await request(`/api/admin/platform-roles/${viewer.id}`, "PATCH", { slug: "ventas", modules: full })).status, 400);
    assert.equal((await request("/api/admin/platform-roles", "POST", { slug: "crafted_sales", name: "Crafted", modules: full })).status, 201,
      "custom identities can explicitly own capture without inheriting a built-in role name");
    assert.equal((await request(`/api/admin/platform-roles/${sales.id}`, "PATCH", { modules: full }, "sales")).status, 403);
    assert.equal((await activate(viewer.slug)).status, 200);
    assert.deepEqual((await identity()).effectivePermissions, ["module:quotes"]);
    await reads(200);
    assert.equal((await request("/api/admin/assisted-quotes/drafts", "POST", {
      customerName: "Read-only viewer", customerPhone: "+525555555555",
    }, "sales")).status, 403);
    assert.equal((await request(`/api/admin/platform-roles/${viewer.id}`, "PATCH", { modules: full })).status, 200);
    await createAndResume();
    assert.equal((await activate("ventas")).status, 200);

    assert.equal((await request(`/api/admin/platform-roles/${sales.id}`, "PATCH", { modules: ["module:quotes"] })).status, 200);
    await reads(200);
    assert.deepEqual((await identity()).effectivePermissions, ["module:quotes"]);
    assert.equal((await request("/api/admin/assisted-quotes/drafts", "POST", {
      customerName: "Revoked capture", customerPhone: "+525555555555",
    }, "sales")).status, 403);
    assert.equal((await request(`/api/admin/platform-roles/${sales.id}`, "PATCH", { modules: full })).status, 200,
      "an explicitly reviewed current revision may restore the capture action");
    assert.equal((await request(`/api/admin/platform-roles/${sales.id}`, "PATCH", { name: "Sales without legacy grant" })).status, 200);
    await reads(200);
    assert.equal((await request(`/api/admin/platform-roles/${sales.id}`, "PATCH", { modules: [] })).status, 200);
    await reads(403);
    assert.equal((await request("/api/admin/assisted-quotes/drafts", "POST", {
      customerName: "Denied synthetic lead", customerPhone: "+525555555555",
    }, "sales")).status, 403);
    assert.equal((await request(`/api/admin/platform-roles/${sales.id}`, "PATCH", { modules: ["module:quotes"] })).status, 200);
    await reads(200);

    await db.update(platformRoles).set({ isActive: false }).where(eq(platformRoles.id, sales.id));
    assert.equal((await identity()).activePlatformRole, null);
    assert.equal((await activate("ventas")).status, 403);
    await reads(403);
    await db.delete(platformRoles).where(eq(platformRoles.id, sales.id));
    assert.equal((await identity()).activePlatformRole, null);
    await reads(403);
    for (const actor of ["client", ""]) {
      assert.ok([401, 403].includes((await request("/api/admin/assisted-quotes/drafts", "GET", undefined, actor)).status));
      assert.ok([401, 403].includes((await request("/api/admin/quotes/sales-attribution", "GET", undefined, actor)).status));
      for (const [suffix, method, body] of [
        ["", "POST", { customerName: "Denied synthetic lead", customerPhone: "5551234567" }],
        ["/unavailable-id", "PATCH", { storageExistingAreaM2: 7.123, storageExistingHeightM: 2.75 }],
        ["/unavailable-id/resume", "POST", undefined],
        ["/unavailable-id/finalize", "POST", undefined],
      ] as const) {
        assert.ok([401, 403].includes((await request(`/api/admin/assisted-quotes/drafts${suffix}`, method, body, actor)).status));
      }
    }

    // A role name alone never grants capture. Review and grant its actions.
    const [commercial] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "commercial"));
    assert.ok(commercial);
    await db.delete(platformRoleModules).where(and(eq(platformRoleModules.roleId, commercial.id), eq(platformRoleModules.moduleKey, cap)));
    await db.insert(userRoles).values({ userId: identities.sales, role: "commercial" });
    assert.equal((await activate("commercial")).status, 200);
    await reads(200);
    assert.equal((await request("/api/admin/assisted-quotes/drafts", "POST", {
      customerName: "Commercial viewing only", customerPhone: "+525555555555",
    }, "sales")).status, 403);
    const reviewedCommercial = [...new Set([...(await identity()).effectivePermissions, cap, "action:quotes:manage"])];
    assert.equal((await request(`/api/admin/platform-roles/${commercial.id}`, "PATCH", { modules: reviewedCommercial })).status, 200);
    await createAndResume();
    const commercialModules = (await identity()).effectivePermissions;
    assert.equal((await request(`/api/admin/platform-roles/${commercial.id}`, "PATCH",
      { modules: commercialModules.filter((key: string) => key !== cap) })).status, 200);
    await createAndResume("root", "sales");
    assert.equal((await request(`/api/admin/platform-roles/${commercial.id}`, "PATCH",
      { modules: commercialModules })).status, 200);
    const savedCommercial = await request(`/api/admin/platform-roles/${commercial.id}`, "PATCH", { name: "Commercial saved", modules: commercialModules });
    assert.equal(savedCommercial.status, 200, await savedCommercial.clone().text());
    await reads(200);
    assert.equal((await request(`/api/admin/platform-roles/${commercial.id}`, "PATCH", { modules: commercialModules.filter((value: string) => value !== cap) })).status, 200);
    await reads(200);
    assert.equal((await request(`/api/admin/platform-roles/${commercial.id}`, "PATCH", { modules: commercialModules.filter((value: string) => value !== "module:quotes") })).status, 200);
    await reads(403); // No union with the user's other assigned Sales roles.
    assert.equal((await request(`/api/admin/platform-roles/${commercial.id}`, "PATCH", { modules: commercialModules })).status, 200);
    await reads(200);
    await db.delete(platformRoleModules).where(eq(platformRoleModules.roleId, commercial.id));
    await db.insert(platformRoleModules).values({ roleId: commercial.id, moduleKey: cap });
    await reads(403); // Capability alone is insufficient without quotes.
    // Section reads follow grants; management commands still need independent flags.
    const sectionGrants = ["module:users", "module:companies", "module:database", "module:payments", "module:communications"];
    assert.equal((await request(`/api/admin/platform-roles/${viewer.id}`, "PATCH", { modules: sectionGrants })).status, 200);
    assert.equal((await activate(viewer.slug)).status, 200);
    for (const endpoint of [`/api/admin/users/${identities.client}`, "/api/admin/db/tables",
      "/api/admin/email-senders"]) {
      const response = await request(endpoint, "GET", undefined, "sales");
      assert.equal(response.status, 200, `${endpoint}: ${await response.clone().text()}`);
    }
    for (const [endpoint, method, body] of [
      [`/api/admin/users/${identities.client}`, "PATCH", { firstName: "Not authorized" }],
      ["/api/admin/db/tables/activity_logs/rows", "POST", { action: "not_authorized" }],
    ] as const) assert.equal((await request(endpoint, method, body, "sales")).status, 403, endpoint);
    assert.equal((await request(`/api/admin/platform-roles/${viewer.id}`, "PATCH", { modules: [] })).status, 200);
    for (const endpoint of [`/api/admin/users/${identities.client}`, "/api/admin/db/tables",
      "/api/admin/email-senders"])
      assert.equal((await request(endpoint, "GET", undefined, "sales")).status, 403, "revocation: " + endpoint);
    assert.equal((await request("/api/admin/stripe/profiles", "GET", undefined, "sales")).status, 503,
      "separate migration pause remains authoritative, never bypassed for a permission test");
    await db.insert(platformRoleModules).values({ roleId: viewer.id, moduleKey: cap });
    assert.equal((await activate(viewer.slug)).status, 200);
    assert.ok(!(await identity()).effectivePermissions.includes("module:quotes"), "a legacy capability alone cannot grant the quotes workspace");
    await reads(403);
    // Exact owner-specified custom role: its two stored grants are sufficient.
    // No broad management action or historical administrator marker is needed.
    const [ustorageSeller] = await db.insert(platformRoles).values({
      slug: "ventas_us", name: "Vendedor U-Storage",
    }).returning();
    await db.insert(platformRoleModules).values(full.map(moduleKey => ({ roleId: ustorageSeller.id, moduleKey })));
    await db.insert(userRoles).values({ userId: identities.sales, role: ustorageSeller.slug });
    assert.equal((await activate("ventas_us")).status, 200);
    assert.deepEqual((await identity()).effectivePermissions.sort(), [...full].sort());
    await reads(200);
    await createAndResume();
    assert.equal((await request("/api/admin/platform-roles", "POST", {
      slug: "unauthorized_seller_role", name: "Not allowed", modules: full,
    }, "sales")).status, 403, "Ventas capture authority does not grant role management");
  } finally {
    mock.restoreAll();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
