import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { adminPermissions, freshLaunchState, platformRoles, platformRoleModules, quotes, users, userRoles } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { storage } from "./storage";

test("restricted custom Operaciones reads Sales without acquiring action or customer authority", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_viewing_test_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const emails: Record<string, string> = { root: INITIAL_ADMIN_EMAIL, viewer: "view-only@u-storagelogistics.com", client: "view-client@example.test" };
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: emails[subject], verification: { status: "verified" } }],
  }));
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app); await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const cookies: Record<string, string> = {};
  const request = async (path: string, actor = "viewer", method = "GET", body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method, headers: { "Content-Type": "application/json", Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  try {
    const identities: Record<string, string> = {};
    for (const actor of Object.keys(emails)) {
      const response = await request("/api/impersonate/current", actor);
      assert.equal(response.status, 200); identities[actor] = (await response.json()).user.id;
    }
    const [role, excluded] = await db.insert(platformRoles).values([
      { slug: "operaciones_view_fixture", name: "Operaciones" },
      { slug: "excluded_view_fixture", name: "Excluded" },
    ]).returning();
    await db.insert(platformRoleModules).values([
      { roleId: role.id, moduleKey: "module:quotes" },
      { roleId: excluded.id, moduleKey: "module:dashboard" },
    ]);
    await db.insert(userRoles).values(["admin", role.slug, excluded.slug].map(role => ({ userId: identities.viewer, role })));
    await db.insert(adminPermissions).values({ userId: identities.viewer, canManageUsers: false, canManageMovers: false,
      canManageQuotes: false, canManageSettings: false, canAccessDatabase: false, canManageAdmins: false, isSuperAdmin: false });
    const [submitted, draft] = await db.insert(quotes).values([
      { userId: identities.client, quoteOrigin: "public", isPartial: false, fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "general_point_to_point" },
      { userId: identities.client, quoteOrigin: "public", isPartial: true, fromAddress: "Private customer start", toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "general_point_to_point" },
    ]).returning();
    const activate = (role: string) => request("/api/admin/active-platform-role", "viewer", "POST", { role });
    assert.equal((await activate(role.slug)).status, 200);
    const base = `/api/admin/quotes/${submitted.id}`;
    const reads = ["/api/admin/quotes", "/api/admin/quotes/viewing-access", base,
      `${base}/history`, `${base}/activity-log`, `${base}/documents`, `${base}/attachments`, `${base}/timeline`, `${base}/commercial`,
      `/api/quotes/${submitted.id}`, `/api/quotes/${submitted.id}/pdf`];
    for (const path of reads) assert.equal((await request(path)).status, 200, path);
    assert.deepEqual(await (await request("/api/admin/quotes/viewing-access")).json(), { canManage: false });
    const list = await (await request("/api/admin/quotes")).json();
    assert.ok(list.quotes.some((q: any) => q.id === submitted.id));
    // Public/assisted starts retain the separately reviewed team collaboration
    // policy. An account outside Sales cannot use a direct URL to a private start.
    assert.equal((await request(`/api/admin/quotes/${draft.id}`, "client")).status, 403);
    assert.equal((await request(`/api/quotes/${draft.id}`, "root")).status, 200, "superadmin wildcard");
    for (const [path, method] of [
      [base + "/workflow", "PATCH"], [base + "/reassign", "PATCH"], [base + "/review-workspace", "PATCH"],
      [base + "/commercial", "POST"], [base + "/finance", "POST"], [base + "/final-review", "PATCH"],
      [base + "/attachments", "POST"], ["/api/admin/quotes/eligible-owners", "GET"],
      [`/api/admin/dispatch/quotes/${submitted.id}/assignments`, "POST"],
      [base + "/sourcing/select", "POST"], ["/api/admin/services/nonexistent/transition", "POST"],
    ]) assert.equal((await request(path, "viewer", method, method === "GET" ? undefined : {})).status, 403, `${method} ${path}`);
    assert.equal((await request(`/api/quotes/${submitted.id}`, "viewer", "PATCH", { notes: "must not edit" })).status, 403);
    for (const path of [`/api/quotes/${submitted.id}/pdf`, `/api/quotes/${submitted.id}/pdf/send`,
      `/api/quotes/${submitted.id}/recalculate`])
      assert.equal((await request(path, "viewer", "POST", {})).status, 403, path);
    assert.equal((await activate(excluded.slug)).status, 200);
    for (const path of reads) assert.equal((await request(path)).status, 403, `excluded ${path}`);
    for (const suffix of ["history", "documents", "timeline", "attachments"]) {
      assert.equal((await request(`/api/admin/quotes/${draft.id}/${suffix}`)).status, 403);
    }
    assert.equal((await activate(role.slug)).status, 200);
    await db.update(platformRoles).set({ isActive: false }).where(eq(platformRoles.id, role.id));
    for (const path of reads) assert.equal((await request(path)).status, 403, `stale selected role ${path}`);
    await db.update(platformRoles).set({ isActive: true }).where(eq(platformRoles.id, role.id));
    assert.equal((await activate(role.slug)).status, 200);
    await db.update(users).set({ isActive: false }).where(eq(users.id, identities.viewer));
    for (const path of reads) assert.ok([401, 403].includes((await request(path)).status), `inactive ${path}`);
    await db.update(users).set({ isActive: true }).where(eq(users.id, identities.viewer));
    // Storage outages must not become fabricated permission denials or empty data.
    const original = storage.getQuoteWithDetails;
    mock.method(storage, "getQuoteWithDetails", async () => { throw new Error("synthetic unavailable schema"); });
    assert.equal((await request(base)).status, 503);
    mock.method(storage, "getQuoteWithDetails", original);
    assert.equal((await request("/api/admin/quotes/nonexistent")).status, 404);
    assert.equal((await request(base, "root")).status, 200);
    assert.deepEqual(await (await request("/api/admin/quotes/viewing-access", "root")).json(), { canManage: true });
    const [unchanged] = await db.select().from(adminPermissions).where(eq(adminPermissions.userId, identities.viewer));
    assert.equal(unchanged.canManageQuotes, false); assert.equal(unchanged.isSuperAdmin, false);
  } catch (error) {
    console.error("Fixture failure cause:", (error as any)?.cause?.message);
    throw error;
  } finally {
    mock.restoreAll(); await new Promise<void>(resolve => server.close(() => resolve())); await pool.end();
  }
});
