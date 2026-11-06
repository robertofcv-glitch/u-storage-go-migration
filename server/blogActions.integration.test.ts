import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase, closeQuoteDatabase, getAccountDatabase, persistBlogRemoval, closeBlogActionDatabase } from "./db";
import { freshLaunchState, blogPosts, activityLogs, platformRoles, platformRoleModules, userRoles } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { storage } from "./storage";

test("blog action failure classification through real authentication, Marketing guards and read-only persistence", { timeout: 120000 }, async () => {
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_blog";
  process.env.SESSION_SECRET = "synthetic_blog_session";
  pool.options.options = "-c default_transaction_read_only=on";
  const setup = getAccountDatabase();
  await setup.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary", passwordEnabled: true,
    emailAddresses: [{ id: "primary", emailAddress: subject === "root" ? INITIAL_ADMIN_EMAIL : `blog-${subject}@u-storagelogistics.com`, verification: { status: "verified" } }],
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
    for (const actor of ["root", "marketing", "other"]) {
      const identity = await (await request("/api/impersonate/current", "GET", actor)).json();
      ids[actor] = identity.user.id;
      if (actor === "root") continue;
      const [role] = await setup.insert(platformRoles).values({ slug: `blog_${actor}`, name: actor }).returning();
      await setup.insert(platformRoleModules).values((actor === "marketing"
        ? ["module:marketing", "action:marketing:manage"] : ["module:analytics"])
        .map(moduleKey => ({ roleId: role.id, moduleKey })));
      await setup.insert(userRoles).values(["admin", role.slug].map(role => ({ userId: ids[actor], role })));
      assert.equal((await request("/api/admin/active-platform-role", "POST", actor, { role: role.slug })).status, 200);
    }
    const [post] = await setup.insert(blogPosts).values({ slug: "tips-mudanza-exitosa", titleEs: "Artículo de prueba",
      titleEn: "Fixture article", contentEs: "Texto", contentEn: "Text", author: "Fixture", status: "published" }).returning();
    // Establish the verified implementation failure separately from any live session.
    pool.options.options = "-c default_transaction_read_only=on";
    await assert.rejects(storage.unpublishBlogPost(post.id), (e: any) => (e.cause || e).code === "25006");
    await assert.rejects(storage.deleteBlogPost(post.id), (e: any) => (e.cause || e).code === "25006");
    const url = `/api/admin/blog/posts/${post.id}`;
    assert.equal((await request("/api/blog/posts/tips-mudanza-exitosa", "GET", "")).status, 200,
      "public reads must not fail on the read-only view counter");
    assert.equal((await (await request("/api/blog/posts", "GET", "")).json()).posts.length, 1);
    for (const [method, suffix] of [["POST", "/unpublish"], ["DELETE", ""]]) {
      assert.equal((await request(url + suffix, method, "")).status, 401);
      assert.equal((await request(url + suffix, method, "other")).status, 403);
    }
    const response = await request(url + "/unpublish", "POST", "marketing");
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal((await response.json()).post.status, "draft");
    const refreshed = await (await request("/api/admin/blog/posts", "GET", "marketing")).json();
    assert.equal(refreshed.posts[0].status, "draft");
    assert.equal((await request("/api/blog/posts/tips-mudanza-exitosa", "GET", "")).status, 404);
    assert.deepEqual((await (await request("/api/blog/posts", "GET", "")).json()).posts, []);
    let audits = await db.select().from(activityLogs).where(eq(activityLogs.entityId, post.id));
    assert.equal(audits.length, 1);
    assert.equal(audits[0].userId, ids.marketing);
    assert.notEqual(audits[0].userId, "marketing", "provider subject is not the local actor identity");
    assert.equal(audits[0].actorRole, "blog_marketing");
    assert.equal(audits[0].action, "blog.unpublished");
    await Promise.all([1, 2, 3].map(() => request(url + "/unpublish", "POST", "marketing")));
    assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.entityId, post.id))).length, 1);
    for (const [method, suffix] of [["POST", "/unpublish"], ["DELETE", ""]])
      assert.equal((await request(`/api/admin/blog/posts/missing${suffix}`, method, "marketing")).status, 404);
    await assert.rejects(persistBlogRemoval({} as any, post.id, "delete"), { status: 401 });
    await assert.rejects(persistBlogRemoval({ clerkLocalUserId: ids.other, session: { activePlatformRole: "blog_other" } } as any, post.id, "delete"), { status: 403 });
    await assert.rejects(persistBlogRemoval({ clerkLocalUserId: ids.marketing, session: { activePlatformRole: "not-assigned" } } as any, post.id, "delete"), { status: 403 });
    await assert.rejects(persistBlogRemoval({ clerkLocalUserId: ids.marketing } as any, post.id, "publish" as any), { status: 400 });
    // Nothing in this repair releases the old edit/publish/general write path.
    assert.equal((await request(url, "PUT", "marketing", { titleEs: "Must not save" })).status, 500);
    assert.equal((await request(url + "/publish", "POST", "marketing")).status, 500);
    assert.equal((await storage.getBlogPost(post.id))!.titleEs, post.titleEs);
    assert.equal((await storage.getBlogPost(post.id))!.status, "draft");
    await assert.rejects(db.update(blogPosts).set({ titleEs: "Ambient write" }).where(eq(blogPosts.id, post.id)),
      (e: any) => (e.cause || e).code === "25006");
    assert.equal((await pool.query("SHOW transaction_read_only")).rows[0].transaction_read_only, "on");
    // Audit failure must roll back BOTH commands, without a successful response.
    await setup.execute(sql.raw(`CREATE FUNCTION reject_blog_audit_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action IN ('blog.unpublished','blog.deleted') THEN
      RAISE EXCEPTION 'sensitive fixture audit details'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER reject_blog_audit_fixture BEFORE INSERT ON activity_logs
      FOR EACH ROW EXECUTE FUNCTION reject_blog_audit_fixture();`));
    await setup.update(blogPosts).set({ status: "published" }).where(eq(blogPosts.id, post.id));
    for (const [method, suffix] of [["POST", "/unpublish"], ["DELETE", ""]]) {
      const failed = await request(url + suffix, method, "marketing");
      assert.equal(failed.status, 503);
      const message = await failed.text();
      assert.ok(!/sensitive|query|params/i.test(message), message);
      assert.equal((await storage.getBlogPost(post.id))!.status, "published");
    }
    await setup.execute(sql.raw("DROP TRIGGER reject_blog_audit_fixture ON activity_logs"));
    // A failure at persistence itself must also leave the audit count unchanged.
    await setup.execute(sql.raw(`CREATE FUNCTION reject_blog_write_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'sensitive fixture write details' USING ERRCODE='25006'; END $$;
      CREATE TRIGGER reject_blog_write_fixture BEFORE UPDATE OR DELETE ON blog_posts
      FOR EACH ROW EXECUTE FUNCTION reject_blog_write_fixture();`));
    for (const [method, suffix] of [["POST", "/unpublish"], ["DELETE", ""]]) {
      const blocked = await request(url + suffix, method, "marketing");
      assert.equal(blocked.status, 423);
      assert.equal((await blocked.json()).code, "BLOG_READ_ONLY");
      assert.equal((await storage.getBlogPost(post.id))!.status, "published");
    }
    await setup.execute(sql.raw("DROP TRIGGER reject_blog_write_fixture ON blog_posts"));
    assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.entityId, post.id))).length, 1);
    const deleted = await Promise.all([1, 2].map(() => request(url, "DELETE", "marketing", { userId: ids.root })));
    assert.deepEqual(deleted.map(r => r.status).sort(), [200, 404]);
    assert.equal(await storage.getBlogPost(post.id), undefined);
    assert.deepEqual((await (await request("/api/admin/blog/posts", "GET", "marketing")).json()).posts, []);
    assert.deepEqual((await (await request("/api/blog/posts", "GET", "")).json()).posts, []);
    assert.equal((await request("/api/blog/posts/tips-mudanza-exitosa", "GET", "")).status, 404);
    audits = await db.select().from(activityLogs).where(eq(activityLogs.entityId, post.id));
    assert.equal(audits.length, 2);
    assert.ok(audits.every(audit => audit.userId === ids.marketing));
    assert.equal(audits.find(audit => audit.action === "blog.deleted")!.actorRole, "blog_marketing");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closeBlogActionDatabase(); await closeAccountDatabase(); await closeQuoteDatabase(); await pool.end(); mock.restoreAll();
  }
});
