import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import { clerkClient } from "@clerk/express";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { activityLogs, companies, companyMemberships, freshLaunchState, moverProfiles, partnerCompanyMemberships, platformRoles, platformRoleModules, users, userRoles } from "@shared/schema";
import { getCompanyMemberships } from "./companyAuthorization";

// Real routes, transactions and synthetic provider evidence. No hosted sign-in,
// emails, historical data or production connections are used.
test("membership-derived Socio lifecycle and atomic retry-safe authenticated creation", { timeout: 120_000 }, async t => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_membership_preferences_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const [definition] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin"));
  await db.insert(platformRoleModules).values({ roleId: definition.id, moduleKey: "*" }).onConflictDoNothing();
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, primaryEmailAddressId: "primary", passwordEnabled: false,
    emailAddresses: [{ id: "primary", emailAddress: id === "root" ? INITIAL_ADMIN_EMAIL : `${id}@example.test`, verification: { status: "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = String(req.headers["x-fixture-subject"] || "member");
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject, sessionId: subject }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const request = (path: string, method = "GET", body?: unknown, subject = "member") => fetch(origin + path, {
    method, headers: { "content-type": "application/json", "x-fixture-subject": subject },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const identity = async (subject = "member") => {
    const response = await request("/api/impersonate/current", "GET", undefined, subject);
    assert.equal(response.status, 200);
    return (await response.json()).user;
  };
  const socio = (user: any) => user.roles.some((role: any) => role.role === "mover" && role.isActive);
  const create = (name: unknown, key: string, extra = {}, subject = "member") =>
    request("/api/auth/partner-register", "POST", { requestId: key, ...extra, profile: {
      companyName: name, description: "Synthetic company", fleetSize: 2, userId: "forged",
      ownerUserId: "forged", partnerStatus: "active", isInternal: true, verified: true,
    } }, subject);
  try {
    const member = await identity();
    const root = await identity("root");
    let first: any;
    let second: any;
    await t.test("no-company reads never create records; invalid names and keys fail", async () => {
      const before = await db.select().from(companies);
      const response = await request("/api/partner/companies");
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).companies, []);
      for (const name of [null, "", " \t ", "x".repeat(201)])
        assert.equal((await create(name, "synthetic-invalid-0001")).status, 400);
      assert.equal((await create("Valid name", "bad")).status, 400);
      assert.deepEqual(await db.select().from(companies), before);
      assert.equal(socio(member), false);
      assert.equal((await request(`/api/admin/users/${member.id}/roles`, "PUT", { roles: ["client", "mover"] }, "root")).status, 200);
      assert.equal(socio(await identity()), false, "Legacy bulk payload cannot create independent Socio authority");
      const rootRoles = await db.select().from(userRoles).where(eq(userRoles.userId, root.id));
      assert.equal((await request(`/api/admin/users/${root.id}/roles`, "PUT", { roles: ["client", "mover", "admin"] }, "root")).status, 200);
      assert.deepEqual(await db.select().from(userRoles).where(eq(userRoles.userId, root.id)), rootRoles);
      assert.deepEqual((await identity("root")).effectivePermissions, ["*"]);
    });
    await t.test("explicit creation ignores forged authority, atomically mirrors ownership and projects Socio", async () => {
      const responses = await Promise.all([create("  First Mover  ", "synthetic-create-0001"), create("First Mover", "synthetic-create-0001")]);
      assert.deepEqual(responses.map(r => r.status), [200, 200]);
      first = await responses[0].json();
      assert.equal((await responses[1].json()).companyId, first.companyId);
      assert.equal(first.company.name, "First Mover");
      assert.equal(first.company.classification, "partner");
      assert.equal(first.company.ownerUserId, member.id);
      const [profile] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, first.companyId));
      assert.equal(profile.userId, member.id);
      assert.equal(profile.partnerStatus, "pending");
      assert.equal(profile.verified, false);
      assert.equal(profile.isInternal, false);
      assert.equal(profile.onboardingComplete, true);
      const [canonical] = await db.select().from(companyMemberships).where(eq(companyMemberships.companyId, first.companyId));
      const [legacy] = await db.select().from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.companyId, first.companyId));
      assert.equal(canonical.id, legacy.id);
      assert.equal(canonical.role, "owner");
      assert.equal(canonical.status, "active");
      assert.equal(canonical.userId, member.id);
      assert.equal((await request(`/api/admin/users/${member.id}/memberships/${canonical.id}`, "DELETE", undefined, "root")).status, 409, "The last owner cannot be unlinked");
      assert.equal((await db.select().from(activityLogs).where(and(eq(activityLogs.companyId, first.companyId), eq(activityLogs.action, "mover.self.created")))).length, 1);
      const current = await identity();
      assert.ok(socio(current));
      assert.deepEqual(current.platformRoles, []);
      assert.deepEqual(current.effectivePermissions, []);
      assert.equal((await db.select().from(userRoles).where(and(eq(userRoles.userId, member.id), eq(userRoles.role, "mover")))).length, 0);
      assert.equal((await request("/api/partner/dispatch/fleet", "POST", { expectedCompanyId: first.companyId })).status, 403, "pending approval must block fleet writes");
      const retry = await create("Different name", "synthetic-create-0001");
      assert.equal(retry.status, 409);
      const created = await create("Second Mover", "synthetic-create-0002");
      assert.equal(created.status, 200);
      second = await created.json();
      assert.notEqual(first.companyId, second.companyId);
    });
    await t.test("single role forgery is blocked and bulk compatibility payloads cannot change Socio", async () => {
      for (const subject of ["member", "root"]) {
        const suffix = `/api/admin/users/${member.id}/roles`;
        const grant = await request(suffix, "POST", { role: "mover" }, subject);
        assert.equal(grant.status, subject === "root" ? 409 : 403);
        const revoke = await request(`${suffix}/mover`, "DELETE", undefined, subject);
        assert.equal(revoke.status, subject === "root" ? 409 : 403);
      }
      const before = await db.select().from(companyMemberships).where(eq(companyMemberships.userId, member.id));
      for (const roles of [["client", "mover"], ["client"]]) {
        assert.equal((await request(`/api/admin/users/${member.id}/roles`, "PUT", { roles }, "root")).status, 200);
        assert.equal(socio(await identity()), true);
      }
      assert.deepEqual(await db.select().from(companyMemberships).where(eq(companyMemberships.userId, member.id)), before);
      assert.equal((await db.select().from(userRoles).where(and(eq(userRoles.userId, member.id), eq(userRoles.role, "mover")))).length, 0);
    });
    await t.test("admin linking activates Socio without registration or grants; ineligible states do not", async () => {
      const linked = await identity("linked");
      const input = { operation: "add", companyId: first.companyId, userId: linked.id, role: "viewer" };
      const preview = await request("/api/admin/organization/relationships/preview", "POST", { change: input }, "root");
      assert.equal(preview.status, 200);
      const impact = await preview.json();
      const applied = await request("/api/admin/organization/relationships/apply", "POST", { change: input, confirmed: true, fingerprint: impact.fingerprint }, "root");
      assert.equal(applied.status, 200);
      assert.equal(socio(await identity("linked")), true);
      const [membership] = await db.select().from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.userId, linked.id));
      for (const status of ["invited", "suspended", "revoked"]) {
        await db.update(partnerCompanyMemberships).set({ status }).where(eq(partnerCompanyMemberships.id, membership.id));
        assert.equal(socio(await identity("linked")), false);
      }
      await db.update(partnerCompanyMemberships).set({ status: "active" }).where(eq(partnerCompanyMemberships.id, membership.id));
      await db.update(companies).set({ classification: "client" }).where(eq(companies.id, first.companyId));
      assert.equal(socio(await identity("linked")), false);
      await db.update(companies).set({ classification: "partner" }).where(eq(companies.id, first.companyId));
      assert.equal(socio(await identity("linked")), true);
      assert.deepEqual((await identity("linked")).platformRoles, []);
    });
    await t.test("partial/final removal denies old scopes even with a legacy grant, but permits explicit recovery", async () => {
      await db.insert(userRoles).values({ userId: member.id, role: "mover" });
      await db.delete(companyMemberships).where(and(eq(companyMemberships.userId, member.id), eq(companyMemberships.companyId, first.companyId)));
      await db.delete(partnerCompanyMemberships).where(and(eq(partnerCompanyMemberships.userId, member.id), eq(partnerCompanyMemberships.companyId, first.companyId)));
      assert.equal(socio(await identity()), true);
      const invalid = await request(`/api/partner/companies?partnerCompany=${first.companyId}`);
      const choices = await invalid.json();
      assert.equal(choices.activeCompanyId, null);
      assert.equal(choices.companies.length, 1);
      await db.delete(companyMemberships).where(eq(companyMemberships.userId, member.id));
      await db.delete(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.userId, member.id));
      assert.equal(socio(await identity()), false);
      assert.equal((await request("/api/partner/company")).status, 403);
      assert.deepEqual((await (await request("/api/partner/companies")).json()).companies, []);
      assert.equal((await create("Recovery Mover", "synthetic-recovery-0001")).status, 200);
      assert.ok(socio(await identity()));
    });
    await t.test("explicit profile/account suspension is separate and never cleared by role sync or creation", async () => {
      await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, member.id), eq(userRoles.role, "mover")));
      assert.equal((await identity()).partnerProfileSuspended, true);
      assert.deepEqual(await getCompanyMemberships(member.id), []);
      assert.equal((await create("Suspended creation", "synthetic-suspended-0001")).status, 403);
      assert.equal((await request(`/api/admin/users/${member.id}/roles`, "PUT", { roles: ["client", "mover"] }, "root")).status, 200);
      assert.equal((await identity()).partnerProfileSuspended, true);
      await db.update(userRoles).set({ isActive: true }).where(and(eq(userRoles.userId, member.id), eq(userRoles.role, "mover")));
      await db.update(users).set({ isActive: false }).where(eq(users.id, member.id));
      assert.equal((await create("Inactive account", "synthetic-inactive-0001")).status, 401);
      await db.update(users).set({ isActive: true }).where(eq(users.id, member.id));
    });
    await t.test("audit failure rolls back every record and the same key safely retries", async () => {
      const before = (await db.select().from(companies)).length;
      await db.execute(sql.raw(`CREATE FUNCTION reject_self_audit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.action='mover.self.created' THEN RAISE EXCEPTION 'synthetic failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER reject_self_audit BEFORE INSERT ON activity_logs FOR EACH ROW EXECUTE FUNCTION reject_self_audit()`));
      assert.equal((await create("Retry Mover", "synthetic-rollback-0001")).status, 500);
      assert.equal((await db.select().from(companies)).length, before);
      assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.companyName, "Retry Mover"))).length, 0);
      await db.execute(sql.raw("DROP TRIGGER reject_self_audit ON activity_logs; DROP FUNCTION reject_self_audit()"));
      assert.equal((await create("Retry Mover", "synthetic-rollback-0001")).status, 200);
      assert.equal((await db.select().from(companies)).length, before + 1);
    });
    assert.ok(root.id);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll();
    await closeAccountDatabase();
    await pool.end();
  }
});
