import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { and, eq } from "drizzle-orm";
import { activityLogs, blogPosts, documentTypes, freshLaunchState, platformRoleModules, platformRoles,
  userRoles, ustorageBranches, websiteConfig } from "@shared/schema";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";

// Existing-platform production settings: fresh-launch stays off and migration
// mode stays on. Only the forced read-only general connection was retired.
process.env.FRESH_LAUNCH_MODE = "false";
process.env.CLERK_ACCOUNT_MODE = "existing-platform";
process.env.MIGRATION_MODE = "true";
process.env.CLERK_SECRET_KEY = "sk_test_synthetic_general_writes";
process.env.SESSION_SECRET = "synthetic_general_writes_session";

test("existing-platform admin actions save through the general connection, within role and permission checks", { timeout: 120000 }, async t => {
  const { db, pool, closeAccountDatabase, closeQuoteDatabase, closeBlogActionDatabase } = await import("./db");
  const { registerRoutes } = await import("./routes");
  const { isMigrationBlockedAction, migrationModeEnabled } = await import("./migrationSafety");
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: subject === "root" ? INITIAL_ADMIN_EMAIL
      : `writes-${subject}@u-storagelogistics.com`, verification: { status: "verified" } }],
  }));
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    const subject = req.header("x-fixture-actor") || null;
    req.auth = Object.assign(() => ({ tokenType: "session_token", userId: subject, sessionId: subject }),
      { [Symbol.for("@clerk/express.auth")]: true }); next();
  });
  const server = createServer(app);
  const cookies: Record<string, string> = {};
  try {
    await t.test("the general connection is writable and keeps no forced read-only option", async () => {
      assert.equal((pool.options as any).options, undefined);
      assert.equal((await pool.query("SHOW default_transaction_read_only")).rows[0].default_transaction_read_only, "off");
      assert.equal((await pool.query("SHOW transaction_read_only")).rows[0].transaction_read_only, "off");
      // Migration mode still pauses outbound actions; it no longer blocks saving.
      assert.equal(migrationModeEnabled(), true);
      assert.equal(isMigrationBlockedAction("POST", "/api/admin/email-templates/send-manual"), true);
      assert.equal(isMigrationBlockedAction("POST", "/api/admin/whatsapp/send"), true);
      assert.equal(isMigrationBlockedAction("POST", "/api/stripe/checkout"), true);
      assert.equal(isMigrationBlockedAction("PATCH", "/api/admin/ustorage/branches/x"), false);
    });

    await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" }).onConflictDoNothing();
    await registerRoutes(server, app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    const request = async (path: string, method = "GET", actor = "root", body?: object) => {
      const response = await fetch(base + path, { method, headers: { "Content-Type": "application/json",
        "x-fixture-actor": actor, cookie: cookies[actor] || "" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
      if (cookie) cookies[actor] = cookie.split(";")[0];
      return response;
    };
    const ids: Record<string, string> = {};
    for (const actor of ["root", "marketing", "client"]) {
      const identity = await (await request("/api/impersonate/current", "GET", actor)).json();
      assert.ok(identity.user?.id, JSON.stringify(identity));
      ids[actor] = identity.user.id;
    }
    // Marketing-only staff role: may manage the blog, nothing in Settings/Companies.
    const [role] = await db.insert(platformRoles).values({ slug: "writes_marketing", name: "Marketing" }).returning();
    await db.insert(platformRoleModules).values(["module:marketing", "action:marketing:manage"]
      .map(moduleKey => ({ roleId: role.id, moduleKey })));
    await db.insert(userRoles).values(["admin", role.slug].map(slug => ({ userId: ids.marketing, role: slug })));
    assert.equal((await request("/api/admin/active-platform-role", "POST", "marketing", { role: role.slug })).status, 200);

    await t.test("branch activation and deactivation save with an audit entry; non-admins are refused", async () => {
      const [branch] = await db.insert(ustorageBranches).values({
        externalId: "writes-branch", name: "Synthetic writes branch", catalogStatus: "official",
        address: "Synthetic address", googlePlaceId: "synthetic-writes-place", lat: "19.4", lng: "-99.1", isActive: false,
      }).returning();
      const url = `/api/admin/ustorage/branches/${branch.id}`;
      assert.equal((await request(url, "PATCH", "", { isActive: true })).status, 401);
      assert.equal((await request(url, "PATCH", "client", { isActive: true })).status, 403);
      assert.equal((await db.select().from(ustorageBranches).where(eq(ustorageBranches.id, branch.id)))[0].isActive, false);
      let response = await request(url, "PATCH", "root", { isActive: true });
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal((await response.json()).branch.isActive, true);
      response = await request(url, "PATCH", "root", { isActive: false });
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal((await db.select().from(ustorageBranches).where(eq(ustorageBranches.id, branch.id)))[0].isActive, false);
      const audits = await db.select().from(activityLogs).where(eq(activityLogs.entityId, branch.id));
      assert.deepEqual(audits.map(a => a.action).sort(), ["storage_branch.activated", "storage_branch.deactivated"]);
      assert.ok(audits.every(a => a.userId === ids.root));
      // Catalog eligibility still applies; it is not a database protection.
      await db.update(ustorageBranches).set({ catalogStatus: "missing" }).where(eq(ustorageBranches.id, branch.id));
      assert.equal((await request(url, "PATCH", "root", { isActive: true })).status, 409);
    });

    await t.test("blog posts can be created, edited and published; view counts increase; other roles are refused", async () => {
      const draft = { slug: "writes-fixture-post", titleEs: "Artículo", titleEn: "Article",
        contentEs: "Texto", contentEn: "Text", author: "Fixture" };
      assert.equal((await request("/api/admin/blog/posts", "POST", "client", draft)).status, 403);
      let response = await request("/api/admin/blog/posts", "POST", "marketing", draft);
      assert.equal(response.status, 201, await response.clone().text());
      const { post } = await response.json();
      response = await request(`/api/admin/blog/posts/${post.id}`, "PUT", "marketing", { titleEs: "Artículo editado" });
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal((await request(`/api/admin/blog/posts/${post.id}/publish`, "POST", "client")).status, 403);
      response = await request(`/api/admin/blog/posts/${post.id}/publish`, "POST", "marketing");
      assert.equal(response.status, 200, await response.clone().text());
      const [saved] = await db.select().from(blogPosts).where(eq(blogPosts.id, post.id));
      assert.equal(saved.titleEs, "Artículo editado");
      assert.equal(saved.status, "published");
      const before = saved.viewCount ?? 0;
      for (let i = 0; i < 2; i++) assert.equal((await request(`/api/blog/posts/${post.slug}`, "GET", "")).status, 200);
      const [viewed] = await db.select().from(blogPosts).where(eq(blogPosts.id, post.id));
      assert.equal(viewed.viewCount, before + 2);
      const actions = (await db.select().from(activityLogs).where(eq(activityLogs.entityId, post.id))).map(a => a.action).sort();
      assert.deepEqual(actions, ["blog.created", "blog.published", "blog.updated"]);
    });

    await t.test("settings and partner document catalogue edits save for permitted staff only", async () => {
      assert.equal((await request("/api/admin/website-config", "PATCH", "marketing", { siteName: "Must not save" })).status, 403);
      let response = await request("/api/admin/website-config", "PATCH", "root", { siteName: "Synthetic site" });
      assert.equal(response.status, 200, await response.clone().text());
      const [config] = await db.select().from(websiteConfig).limit(1);
      assert.equal((config as any).siteName, "Synthetic site");
      const type = { key: "writes_fixture_doc", nameEs: "Documento", nameEn: "Document" };
      assert.equal((await request("/api/admin/document-types", "POST", "marketing", type)).status, 403);
      response = await request("/api/admin/document-types", "POST", "root", type);
      assert.equal(response.status, 201, await response.clone().text());
      assert.equal((await db.select().from(documentTypes).where(eq(documentTypes.key, type.key))).length, 1);
    });

    await t.test("role assignments remain unchanged by saving", async () => {
      const assigned = await db.select().from(userRoles).where(and(eq(userRoles.userId, ids.client), eq(userRoles.isActive, true)));
      assert.ok(assigned.every(r => !["admin", "super_admin"].includes(r.role)));
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeBlogActionDatabase(); await closeAccountDatabase(); await closeQuoteDatabase(); await pool.end(); mock.restoreAll();
  }
});
