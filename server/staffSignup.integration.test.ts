import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { freshLaunchState, existingStaffSignupExemptions, userRoles } from "@shared/schema";
import { setupAuth, isAuthenticated } from "./clerkAuth";
import { requireAdmin } from "./authMiddleware";
import { storage } from "./storage";
import { requireCompletedStaffSignup } from "./staffSignup";

test("client-only lightweight signup; new staff need provider password, existing staff stay unchanged", async t => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_staff_signup_session_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const passwordEnabled: Record<string, boolean> = {};
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, passwordEnabled: passwordEnabled[id] === true,
    primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: `${id}@example.test`, verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({
      tokenType: "session_token", userId: subject || null, sessionId: subject || null,
    }), { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  await setupAuth(app);
  app.get("/api/identity", isAuthenticated, (req, res) => res.json({ id: (req as any).clerkLocalUserId }));
  app.get("/api/admin-probe", isAuthenticated, requireAdmin, (_req, res) => res.json({ ok: true }));
  app.post("/api/promote/:id", isAuthenticated, async (req, res) => {
    if (!await requireCompletedStaffSignup(req, res, req.params.id)) return;
    await storage.addUserRole({ userId: req.params.id, role: "admin" });
    res.json({ ok: true });
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const request = (subject: string, path: string, body?: unknown, language = "en") =>
    fetch(`http://127.0.0.1:${address.port}${path}`, {
      method: body ? "POST" : "GET",
      headers: { cookie: `fixture_provider=${subject}`, "Content-Type": "application/json", "Accept-Language": language },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const ids: Record<string, string> = {};
  try {
    for (const subject of ["client", "partner", "administrator", "existing", "member"]) {
      const response = await request(subject, "/api/identity");
      assert.equal(response.status, 200);
      ids[subject] = (await response.json()).id;
    }
    await t.test("passwordless clients retain ordinary access but cannot self-grant staff access", async () => {
      assert.equal((await request("client", "/api/identity")).status, 200);
      assert.equal((await request("client", "/api/admin-probe")).status, 403);
      const denied = await request("partner", "/api/auth/partner-register", {
        profile: { companyName: "Synthetic partner", passwordEnabled: true },
        passwordEnabled: true,
      });
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).code, "STAFF_SIGNUP_REQUIRED");
      assert.equal(await storage.getMoverProfile(ids.partner), undefined);
      assert.equal(await storage.hasRole(ids.partner, "mover"), false);
      assert.equal((await request("client", `/api/promote/${ids.administrator}`, {})).status, 403);
      assert.equal(await storage.hasRole(ids.administrator, "admin"), false);
    });
    await t.test("provider password unlocks full partner onboarding and separate admin approval", async () => {
      passwordEnabled.partner = true;
      assert.equal((await request("partner", "/api/auth/partner-register", {
        profile: { companyName: "Synthetic partner", fleetSize: 2 },
      })).status, 200);
      const profile = await storage.getMoverProfile(ids.partner);
      assert.equal(profile?.onboardingComplete, true);
      assert.equal(await storage.hasRole(ids.partner, "admin"), false);
      passwordEnabled.administrator = true;
      assert.equal((await request("client", `/api/promote/${ids.administrator}`, {})).status, 200);
      assert.equal((await request("administrator", "/api/admin-probe")).status, 200);
    });
    await t.test("defense in depth blocks role/membership bypass and allows secure account recovery", async () => {
      passwordEnabled.administrator = false;
      const response = await request("administrator", "/api/admin-probe", undefined, "es");
      assert.equal(response.status, 403);
      const error = await response.json();
      assert.equal(error.code, "STAFF_SIGNUP_REQUIRED");
      assert.match(error.message, /contraseña/);
      assert.equal(error.completionUrl, "/account");
      const status = await request("administrator", "/api/auth/staff-signup-status");
      assert.equal(status.status, 200);
      assert.deepEqual(await status.json(), { ready: false });
      await storage.ensureMoverProfile(ids.member, { companyName: "Synthetic membership-only partner" });
      assert.equal(await storage.hasRole(ids.member, "mover"), false);
      assert.equal((await request("member", "/api/identity")).status, 403);
      passwordEnabled.member = true;
      assert.equal((await request("member", "/api/identity")).status, 200);
    });
    await t.test("one-time migration preserves existing staff but never exempts later promotions on replay", async () => {
      await storage.addUserRole({ userId: ids.existing, role: "admin" });
      await db.execute(sql`DROP TABLE existing_staff_signup_exemptions`);
      const migration = await readFile("migrations/0018_staff_signup_policy.sql", "utf8");
      await db.execute(sql.raw(migration));
      assert.equal((await request("existing", "/api/admin-probe")).status, 200);
      await storage.addUserRole({ userId: ids.client, role: "admin" });
      await db.execute(sql.raw(migration));
      const exemptions = await db.select().from(existingStaffSignupExemptions)
        .where(eq(existingStaffSignupExemptions.userId, ids.client));
      assert.equal(exemptions.length, 0);
      assert.equal((await request("client", "/api/admin-probe")).status, 403);
      const existingRoles = await db.select().from(userRoles).where(eq(userRoles.userId, ids.existing));
      assert.ok(existingRoles.some(role => role.role === "admin" && role.isActive));
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
    mock.restoreAll();
  }
});
