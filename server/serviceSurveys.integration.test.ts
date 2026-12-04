import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import * as s from "@shared/schema";
import { initializeServiceSurvey } from "./services/serviceSurveys";
import { INITIAL_SERVICE_SURVEY } from "@shared/serviceSurvey";

test("real authenticated survey routes isolate current-role configuration, historical entry and bearer-only submission", { timeout: 120_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_service_survey_secret";
  await initializeServiceSurvey();
  await db.insert(s.freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" }).onConflictDoNothing();
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: subject === "root" ? INITIAL_ADMIN_EMAIL : `survey-${subject}@u-storagelogistics.com`, verification: { status: "verified" } }],
  }));
  const app = express(); app.use(express.json({ limit: "100kb" }));
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app); await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`, cookies: Record<string, string> = {};
  const request = async (actor: string, path: string, method = "GET", body?: unknown, csrf = true) => {
    const response = await fetch(`${origin}/api${path}`, { method,
      headers: { "Content-Type": "application/json", ...(csrf ? { Origin: origin } : {}), ...(actor ? { Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  try {
    const policies: Record<string, string[]> = {
      cx: ["capability:services:cx_prepare"], historian: ["capability:services:cx_close"],
      reader: ["module:ratings"], manager: ["module:ratings", "action:ratings:manage"],
      operations: ["capability:services:read", "capability:services:operations_execute"], denied: [],
    };
    const actors: Record<string, any> = {};
    for (const actor of ["root", ...Object.keys(policies)]) {
      const response = await request(actor, "/impersonate/current"); assert.equal(response.status, 200, await response.clone().text());
      actors[actor] = (await response.json()).user;
      if (actor === "root") continue;
      const [role] = await db.insert(s.platformRoles).values({ slug: `survey_${actor}`, name: actor }).returning();
      await db.insert(s.userRoles).values([{ userId: actors[actor].id, role: "admin" }, { userId: actors[actor].id, role: role.slug }]);
      if (policies[actor].length) await db.insert(s.platformRoleModules).values(policies[actor].map(moduleKey => ({ roleId: role.id, moduleKey })));
    }
    const [q] = await db.insert(s.quotes).values({ fromAddress: "Private origin", toAddress: "Private destination", homeSize: "small", serviceMode: "general_point_to_point" }).returning();
    const [service] = await db.insert(s.operationalServices).values({ quoteId: q.id, stage: "in_progress",
      snapshot: { contact: { name: "Private customer", email: "synthetic@example.test", phone: "+52 55 1234 5678" } } }).returning();
    const base = `/admin/services/${service.id}/survey`;
    assert.equal((await request("", base)).status, 401);
    for (const actor of ["operations", "denied"]) {
      assert.equal((await request(actor, base)).status, 403);
      assert.equal((await request(actor, base + "/invite", "POST", {})).status, 403);
    }
    assert.equal((await request("reader", base)).status, 200);
    assert.equal((await request("reader", base + "/invite", "POST", {})).status, 403);
    assert.equal((await request("cx", base + "/historical", "POST", {})).status, 403);
    for (const actor of ["cx", "historian", "reader", "operations"])
      assert.equal((await request(actor, "/admin/service-surveys/config")).status, 403);
    const config = await request("manager", "/admin/service-surveys/config");
    assert.equal(config.status, 200); const current = await config.json();
    assert.equal(current.definition.questions.length, 8);
    assert.equal((await request("manager", "/admin/service-surveys/config", "POST", { expectedVersionId: current.versionId, definition: current.definition, trigger: "disabled" })).status, 200);
    assert.equal((await request("cx", base + "/invite", "POST", {}, false)).status, 403);
    const invite = await request("cx", base + "/invite", "POST", {});
    assert.equal(invite.status, 200, await invite.clone().text()); const link = await invite.json();
    const bearer = new URL(link.url).hash.slice(1);
    const publicRead = await request("", `/service-surveys/public/${bearer}`);
    assert.equal(publicRead.status, 200);
    assert.match(publicRead.headers.get("cache-control")!, /no-store/);
    assert.equal(publicRead.headers.get("referrer-policy"), "no-referrer");
    const publicBody = await publicRead.json(), serialized = JSON.stringify(publicBody);
    for (const sensitive of ["Private origin", "Private destination", "Private customer", q.id, service.id, "synthetic@example.test"]) assert.equal(serialized.includes(sensitive), false);
    assert.equal(publicBody.state, "open");
    assert.equal((await request("", `/service-surveys/public/${bearer}`, "POST", { answers: {} })).status, 400);
    const submitted = await request("", `/service-surveys/public/${bearer}`, "POST", {
      answers: Object.fromEntries(INITIAL_SERVICE_SURVEY.questions.map(q => [q.id, { value: q.kind === "rating5" ? 5 : 10 }])) });
    assert.equal(submitted.status, 200, await submitted.clone().text());
    const detail = await request("historian", base); const record = await detail.json();
    assert.equal(record.response.mode, "digital"); assert.equal(record.projection.status, "rated");
    assert.equal(record.invitation.tokenHash, undefined); assert.equal(record.invitation.tokenEncrypted, undefined);
    assert.equal((await request("cx", base + "/email", "POST", { resend: true })).status, 409, "answered surveys cannot request another email");
    const unchanged = await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, service.id) });
    assert.equal(unchanged?.stage, "in_progress");
    const actor = actors.cx;
    const roleAssignment = await db.query.userRoles.findFirst({ where: eq(s.userRoles.userId, actor.id), orderBy: s.userRoles.role });
    await db.update(s.userRoles).set({ isActive: false }).where(eq(s.userRoles.userId, actor.id));
    assert.equal((await request("cx", base)).status, 403, "revoked role cannot retain survey access through old session");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve())); mock.restoreAll(); await pool.end();
  }
});
