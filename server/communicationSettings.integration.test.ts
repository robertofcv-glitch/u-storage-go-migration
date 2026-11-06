import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { db, pool } from "./db";
import { freshLaunchState, platformRoles, platformRoleModules, userRoles, adminPermissions, emailConfig } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { SUPPORT_MAILBOX } from "@shared/emailInbox";
import { applyUStorageGoEmailBrand } from "./emailService";

test("real route guards isolate content, inbox and settings and reads preserve stored configuration", { timeout: 120000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.SUPPORT_INBOX_STORE_MODE = "replit-production-only";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_communication_settings_test_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const grants: Record<string, string> = { content: "communications_content", inbox: "communications_inbox",
    settings: "communication_settings", legacy: "communications", general: "settings" };
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({ id: subject, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: subject === "root" ? INITIAL_ADMIN_EMAIL : `fixture-${subject}@u-storagelogistics.com`, verification: { status: "verified" } }] }));
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }),
      { [Symbol.for("@clerk/express.auth")]: true }); next();
  });
  const server = createServer(app); await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const cookies: Record<string, string> = {};
  const request = async (path: string, actor: string, method = "GET", body?: object) => {
    const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json",
      Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const cookie = res.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return res;
  };
  try {
    for (const actor of ["root", ...Object.keys(grants)]) {
      const identity = await (await request("/api/impersonate/current", actor)).json();
      if (actor === "root") continue;
      const [role] = await db.insert(platformRoles).values({ slug: `communication_${actor}`, name: actor }).returning();
      await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: `module:${grants[actor]}` });
      if (actor === "content") await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "action:communications_content:manage" });
      if (actor === "settings") await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "action:communication_settings:manage" });
      await db.insert(userRoles).values(["admin", role.slug].map(role => ({ userId: identity.user.id, role })));
      await db.insert(adminPermissions).values({ userId: identity.user.id, canManageUsers: false, canManageMovers: false,
        canManageQuotes: false, canManageSettings: false, canAccessDatabase: false, canManageAdmins: false, isSuperAdmin: false });
      assert.equal((await request("/api/admin/active-platform-role", actor, "POST", { role: role.slug })).status, 200);
    }
    await db.insert(emailConfig).values({ provider: "gmail", senderEmail: SUPPORT_MAILBOX, senderName: "Stored fixture identity",
      replyToEmail: SUPPORT_MAILBOX, isConfigured: true, providerSettings: { fixture: "preserved" },
      functionalEmailsEnabled: true, transactionalEmailsEnabled: false, marketingEmailsEnabled: false });
    const before = await db.select().from(emailConfig);
    for (const actor of ["content", "inbox", "legacy", "general"]) {
      for (const path of ["/api/admin/email-config", "/api/admin/service-readiness", "/api/admin/communication-readiness", "/api/admin/gmail-status", "/api/admin/whatsapp-config"])
        assert.equal((await request(path, actor)).status, 403, `${actor} ${path}`);
      assert.equal((await request("/api/admin/email-config", actor, "PUT", { transactionalEmailsEnabled: true })).status, 403);
      for (const action of ["verify", "activation", "pause", "switch", "switch-preview", "sync"])
        assert.equal((await request(`/api/admin/email-inbox/${action}`, actor, "POST", {})).status, 403, `${actor} ${action}`);
    }
    for (const actor of ["root", "settings"]) {
      assert.equal((await request("/api/admin/email-config", actor)).status, 200);
      const response = await request("/api/admin/communication-readiness", actor);
      assert.equal(response.status, 200);
      const readiness = await response.json();
      assert.equal(readiness.gates.storage.reason, "production_only_paused");
      assert.equal(readiness.production.state, "unknown");
      assert.equal((await request("/api/admin/email-inbox/status", actor)).status, 200);
    }
    for (const actor of ["content", "settings"])
      assert.equal((await request("/api/admin/email-inbox/tickets", actor)).status, 403);
    assert.equal((await request("/api/admin/email-templates", "settings")).status, 403);
    assert.equal((await request("/api/admin/communication-previews", "settings")).status, 403);
    assert.equal((await request("/api/admin/communication-previews", "inbox")).status, 403);
    assert.equal((await request("/api/admin/communication-previews", "content")).status, 200);
    assert.equal((await request("/api/admin/email-logs", "settings")).status, 403);
    assert.equal((await request("/api/admin/email-inbox/status", "content")).status, 403);
    for (const actor of ["inbox", "legacy"]) {
      const status = await (await request("/api/admin/email-inbox/status", actor)).json();
      assert.equal(status.reason, "production_only_paused");
      assert.equal(status.ownerCanConfigure, false);
      assert.equal((await request("/api/admin/email-inbox/tickets", actor)).status, 423);
    }
    assert.equal((await request("/api/admin/email-templates", "inbox")).status, 403);
    assert.equal((await request("/api/admin/email-templates", "content")).status, 200);
    for (const actor of ["inbox", "settings", "general"]) {
      assert.equal((await request("/api/admin/communication-workspace", actor)).status, 403);
      assert.equal((await request("/api/admin/communication-editorial/reviewed_final_quote", actor, "PUT", {})).status, 403);
    }
    const editorial = { introEs: "Introducción revisada", closingEs: "Cierre revisado", introEn: "", closingEn: "" };
    assert.equal((await request("/api/admin/communication-editorial/reviewed_final_quote", "content", "PUT", editorial)).status, 200);
    assert.equal((await request("/api/admin/communication-editorial/made_up", "content", "PUT", editorial)).status, 400);
    assert.equal((await request("/api/admin/communication-editorial/reviewed_final_quote", "content", "PUT", { ...editorial, amount: 1 })).status, 400);
    const workspace = await (await request("/api/admin/communication-workspace", "content")).json();
    assert.equal(workspace.editorial.reviewed_final_quote.introEs, editorial.introEs);
    assert.equal(workspace.templates.some((t: any) => t.templateKey.startsWith("system_editorial.")), false);
    assert.equal(workspace.availability.ready, false);
    const previewResponse = await request("/api/admin/communication-previews", "content", "POST", {
      language: "en", content: "minimal", editorial: { reviewed_final_quote: { ...editorial, introEn: "Unsaved preview" } },
    });
    assert.equal(previewResponse.status, 200);
    const preview = await previewResponse.json();
    assert.match(preview.previews[1].html, /Unsaved preview/);
    assert.equal(preview.deliveryLanguage, "es");
    assert.equal((await (await request("/api/admin/communication-workspace", "content")).json()).editorial.reviewed_final_quote.introEn, "");
    for (const method of ["POST", "PUT"])
      assert.equal((await request(`/api/admin/email-triggers${method === "PUT" ? "/fake" : ""}`, "content", method,
        { eventKey: "payment.received", isEnabled: true })).status, 409);
    const newTemplate = { templateKey: "custom.fixture", nameEs: "Ejemplo", subjectEs: "Hola {{userName}}",
      bodyHtmlEs: applyUStorageGoEmailBrand("<p>Hola {{userName}}</p>"), subjectEn: "", bodyHtmlEn: "" };
    const createdResponse = await request("/api/admin/email-templates", "content", "POST", newTemplate);
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.equal(created.sendMode, "manual");
    assert.equal(created.isActive, false);
    const brandedPreview = await request("/api/admin/email-templates/preview-content", "content", "POST", {
      content: created, language: "es",
    });
    assert.equal(brandedPreview.status, 200);
    assert.match((await brandedPreview.json()).body, /data:image\/png;base64,/);
    assert.equal((await request(`/api/admin/email-templates/${created.id}`, "content", "PUT", { ...newTemplate, templateKey: "replacement" })).status, 400);
    assert.equal((await request(`/api/admin/email-templates/${created.id}`, "content", "PUT", { ...newTemplate, subjectEs: "Revisión {{userName}}" })).status, 200);
    assert.equal((await (await request(`/api/admin/email-templates/${created.id}`, "content")).json()).subjectEs, "Revisión {{userName}}");
    assert.equal((await (await request(`/api/admin/email-templates/${created.id}`, "content")).json()).bodyHtmlEs, created.bodyHtmlEs);
    const savedPreview = await (await request(`/api/admin/email-templates/${created.id}/preview`, "content", "POST", { language: "es" })).json();
    assert.equal(savedPreview.subject, "Revisión Cliente de ejemplo");
    assert.equal((await request("/api/admin/email-templates", "content", "POST", { ...newTemplate, templateKey: "unsafe", bodyHtmlEs: '<p onclick="bad()">Hola</p>' })).status, 400);
    assert.deepEqual(await db.select().from(emailConfig), before);
    assert.equal((await request("/api/admin/email-config", "settings", "PUT", { marketingEmailsEnabled: true })).status, 200);
    const [after] = await db.select().from(emailConfig);
    assert.equal(after.marketingEmailsEnabled, true);
    for (const key of ["provider", "senderEmail", "senderName", "replyToEmail", "isConfigured", "providerSettings"] as const)
      assert.deepEqual(after[key], before[0][key], key);
    await request("/api/admin/email-config", "settings", "PUT", { senderEmail: "unapproved@example.test" });
    assert.equal((await db.select().from(emailConfig))[0].senderEmail, SUPPORT_MAILBOX);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end(); mock.restoreAll();
  }
});
