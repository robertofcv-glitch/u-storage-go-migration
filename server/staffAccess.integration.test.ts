import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { clerkClient } from "@clerk/express";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { freshLaunchState, users, userRoles, platformRoles, platformRoleModules, adminAccessRequests, adminPermissions } from "@shared/schema";
import { isStaffEmail, STAFF_RESERVED_ES } from "@shared/staffAccess";
import { setupAuth } from "./clerkAuth";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { getPlatformAdminAccess } from "./authMiddleware";
import { registerStaffAccessRouter, canReviewStaff } from "./staffAccess";

test("staff email domains are exact, case-insensitive and cannot be spoofed by suffixes", () => {
  for (const email of ["employee@u-storagelogistics.com", "EMPLOYEE@U-STORAGE.COM.MX"])
    assert.equal(isStaffEmail(email), true);
  for (const email of ["employee@gmail.com", "employee@u-storagelogistics", "employee@sub.u-storage.com.mx",
    "employee@u-storage.com.mx.attacker.test", "employee@evil-u-storagelogistics.com",
    "@u-storage.com.mx", "a@@u-storage.com.mx", "a b@u-storage.com.mx", "employee@u-storagego.com"])
    assert.equal(isStaffEmail(email), false, email);
});

test("verified staff applications, restricted review and atomic role assignment", async t => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_staff_application_session";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const [rootDefinition] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin"));
  await db.insert(platformRoleModules).values({ roleId: rootDefinition.id, moduleKey: "*" }).onConflictDoNothing();
  for (const [slug, moduleKey, isActive] of [
    ["staff_test_quotes", "module:quotes", true], ["staff_test_disabled", "module:users", false],
    ["staff_test_unsafe", "*", true],
  ] as const) {
    const [role] = await db.insert(platformRoles).values({ slug, name: slug, isActive }).returning();
    await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey });
  }
  type Fixture = { email: string; password: boolean; google?: boolean; verified?: boolean; googleVerified?: boolean; wrongSubject?: boolean };
  const identities: Record<string, Fixture> = {
    root: { email: INITIAL_ADMIN_EMAIL, password: true },
    google: { email: "staff-google@u-storagelogistics.com", password: false, google: true },
    password: { email: "staff-password@u-storage.com.mx", password: true },
    denied: { email: "staff-denied@u-storage.com.mx", password: true },
    outsider: { email: "ordinary@example.test", password: true },
    code: { email: "staff-code@u-storage.com.mx", password: false },
    unverified: { email: "staff-unverified@u-storage.com.mx", password: true, verified: false },
  };
  let revoked = false;
  mock.method(clerkClient.sessions, "getSession", async (id: string) =>
    ({ status: revoked ? "revoked" : "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => {
    const item = identities[id];
    return {
      id: item.wrongSubject ? "wrong-subject" : id, passwordEnabled: item.password,
      primaryEmailAddressId: "p", emailAddresses: [{ id: "p", emailAddress: item.email,
        verification: { status: item.verified === false ? "unverified" : "verified" } }],
      externalAccounts: item.google ? [{ provider: "google", emailAddress: item.email,
        verification: { status: item.googleVerified === false ? "unverified" : "verified" } }] : [],
    };
  });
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
  app.use("/api", registerStaffAccessRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const request = (who: string, path: string, method = "GET", body?: unknown) =>
    fetch(`http://127.0.0.1:${address.port}/api${path}`, {
      method, headers: { cookie: `fixture_provider=${who}`, "content-type": "application/json", "accept-language": "es" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const localUser = async (who: string) => (await (await request(who, "/impersonate/current")).json()).user;
  const apply = (who: string) => request(who, "/admin/access-requests", "POST", {
    fullName: "Synthetic employee", justification: "Internal staff workspace access",
  });
  const review = (id: string, body: unknown, action = "approve", who = "root") =>
    request(who, `/admin/access-requests/${id}/${action}`, "POST", body);
  try {
    const root = await localUser("root");
    const google = await localUser("google");
    const password = await localUser("password");
    const outsider = await localUser("outsider");
    let googleRequest = "";
    await t.test("anonymous, unverified and outside-domain accounts cannot apply; verified Clerk identity is enough", async () => {
      assert.equal((await request("", "/staff-access/status")).status, 401);
      assert.equal((await request("unverified", "/staff-access/status")).status, 403);
      const refused = await apply("outsider");
      assert.equal(refused.status, 403);
      assert.equal((await refused.json()).message, STAFF_RESERVED_ES);
      assert.equal((await (await request("outsider", "/staff-access/status")).json()).eligible, false);
      assert.equal((await (await request("code", "/staff-access/status")).json()).credentialReady, true);
      assert.equal((await request("outsider", "/admin/access-requests", "POST", {
        fullName: "Spoof", email: google.email, roleSlug: "super_admin",
      })).status, 400);
      assert.equal((await db.select().from(adminAccessRequests)).length, 0);
      assert.deepEqual((await localUser("outsider")).roles.map((role: any) => role.role), ["client"]);
    });
    await t.test("Google application is pending, duplicate-safe, and grants no permissions", async () => {
      const status = await (await request("google", "/staff-access/status")).json();
      assert.equal(status.eligible, true); assert.equal(status.credentialReady, true);
      assert.equal(status.alreadyStaff, false); assert.equal(status.application, null);
      const results = await Promise.all(Array.from({ length: 4 }, () => apply("google")));
      assert.ok(results.every(result => result.status === 201));
      const ids = await Promise.all(results.map(async result => (await result.json()).application.id));
      assert.equal(new Set(ids).size, 1);
      googleRequest = ids[0];
      const pending = await (await request("google", "/staff-access/status")).json();
      assert.equal(pending.application.status, "pending");
      assert.deepEqual((await localUser("google")).roles.map((role: any) => role.role), ["client"]);
      assert.equal((await getPlatformAdminAccess(google.id)).effectivePermissions.length, 0);
    });
    await t.test("only an effective superadmin reviews, with an explicit safe workspace role", async () => {
      assert.equal((await request("google", "/admin/access-requests")).status, 403);
      assert.equal((await review(googleRequest, { roleSlug: "staff_test_quotes" }, "approve", "google")).status, 403);
      const reviewer = await (await request("root", "/staff-access/reviewer")).json();
      assert.equal(reviewer.canReview, true);
      assert.ok(reviewer.roles.some((role: any) => role.slug === "staff_test_quotes"));
      assert.ok(!reviewer.roles.some((role: any) => ["super_admin", "staff_test_unsafe", "staff_test_disabled", "legacy_admin"].includes(role.slug)));
      assert.equal((await review(googleRequest, {})).status, 400);
      for (const roleSlug of ["super_admin", "staff_test_unsafe", "staff_test_disabled", "legacy_admin", "nonexistent"]) {
        assert.equal((await review(googleRequest, { roleSlug })).status, 400, roleSlug);
      }
      assert.equal((await review(googleRequest, { roleSlug: "staff_test_quotes", permissions: { isSuperAdmin: true } })).status, 400);
      const result = await review(googleRequest, { roleSlug: "staff_test_quotes" });
      assert.equal(result.status, 200, await result.text());
      const access = await getPlatformAdminAccess(google.id);
      assert.deepEqual(access.effectivePermissions, ["module:quotes"]);
      assert.equal(access.effectivePermissions.includes("*"), false);
      assert.equal((await (await request("google", "/staff-access/status")).json()).alreadyStaff, true);
      assert.equal((await review(googleRequest, { roleSlug: "staff_test_quotes" })).status, 409);
      assert.equal((await apply("google")).status, 409);
      await db.insert(userRoles).values({ userId: root.id, role: "staff_test_quotes", isActive: true });
      assert.equal(await canReviewStaff({ id: root.id, activeRole: "staff_test_quotes" }), false);
      assert.equal(await canReviewStaff({ id: root.id, impersonating: true }), false);
    });
    await t.test("email/password applications are atomic, including rollback when audit fails", async () => {
      const pending = await (await apply("password")).json();
      const id = pending.application.id;
      await db.execute(sql`ALTER TABLE activity_logs ADD CONSTRAINT staff_test_audit CHECK (action <> 'admin.access_approved') NOT VALID`);
      try {
        assert.equal((await review(id, { roleSlug: "staff_test_quotes" })).status, 503);
        const [unchanged] = await db.select().from(adminAccessRequests).where(eq(adminAccessRequests.id, id));
        assert.equal(unchanged.status, "pending");
        assert.deepEqual((await db.select().from(userRoles).where(eq(userRoles.userId, password.id))).map(role => role.role), ["client"]);
        assert.equal((await db.select().from(adminPermissions).where(eq(adminPermissions.userId, password.id))).length, 0);
      } finally { await db.execute(sql`ALTER TABLE activity_logs DROP CONSTRAINT staff_test_audit`); }
      assert.equal((await review(id, { roleSlug: "staff_test_quotes" })).status, 200);
      assert.deepEqual((await getPlatformAdminAccess(password.id)).effectivePermissions, ["module:quotes"]);
    });
    await t.test("denial grants nothing; applicant can read the reason and resubmit", async () => {
      const employee = await localUser("denied");
      const pending = (await (await apply("denied")).json()).application;
      assert.equal((await review(pending.id, { reason: "Confirm employment with your manager." }, "deny")).status, 200);
      const status = await (await request("denied", "/staff-access/status")).json();
      assert.equal(status.application.status, "denied");
      assert.equal(status.application.reviewNotes, "Confirm employment with your manager.");
      assert.equal(status.alreadyStaff, false);
      assert.deepEqual((await getPlatformAdminAccess(employee.id)).effectivePermissions, []);
      const retry = (await (await apply("denied")).json()).application;
      assert.notEqual(retry.id, pending.id);
      assert.equal(retry.status, "pending");
      const competing = await Promise.all([
        review(retry.id, { roleSlug: "staff_test_quotes" }),
        review(retry.id, { reason: "Additional review needed." }, "deny"),
      ]);
      assert.deepEqual(competing.map(result => result.status).sort(), [200, 409]);
    });
    await t.test("old outside-domain requests and changed provider evidence cannot be approved", async () => {
      const [legacy] = await db.insert(adminAccessRequests).values({
        email: outsider.email, userId: outsider.id, fullName: "Legacy request",
      }).returning();
      assert.equal((await review(legacy.id, { roleSlug: "staff_test_quotes" })).status, 403);
      const fresh = await localUser("code");
      const [oldCode] = await db.insert(adminAccessRequests).values({
        email: fresh.email, userId: fresh.id, fullName: "Code-only request",
      }).returning();
      assert.equal((await (await request("code", "/staff-access/status")).json()).credentialReady, true);
      identities.code.wrongSubject = true;
      assert.equal((await review(oldCode.id, { roleSlug: "staff_test_quotes" })).status, 403);
      identities.code.wrongSubject = false;
      identities.code.verified = false;
      assert.equal((await review(oldCode.id, { roleSlug: "staff_test_quotes" })).status, 403);
      identities.code.verified = true;
      await db.update(users).set({ isActive: false }).where(eq(users.id, fresh.id));
      assert.equal((await review(oldCode.id, { roleSlug: "staff_test_quotes" })).status, 401);
      await db.update(users).set({ isActive: true }).where(eq(users.id, fresh.id));
      assert.equal((await review(oldCode.id, { roleSlug: "staff_test_quotes" })).status, 200,
        "verified Clerk staff can be approved without setting a password or completing a profile");
      revoked = true;
      assert.equal((await request("root", "/admin/access-requests")).status, 401);
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll();
  }
});
test.after(async () => { await closeAccountDatabase(); await pool.end(); });
