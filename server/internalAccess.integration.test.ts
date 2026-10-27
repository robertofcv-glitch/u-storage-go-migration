import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { clerkClient } from "@clerk/express";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, closeAccountDatabase } from "./db";
import { activityLogs, adminAccessRequests, adminPermissions, adminDeletionOperations, authIdentities, companyMemberships, companies,
  freshLaunchState, platformInvitations, platformRoles, platformRoleModules, userRoles, users } from "@shared/schema";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { setupAuth } from "./clerkAuth";
import { getPlatformAdminAccess } from "./authMiddleware";
import { grantInternalAccess, internalAccountEligibility, registerInternalAccessRouter, searchInternalAccounts } from "./internalAccess";
import { acceptPlatformInvitation, parseInvitationToken, savePlatformInvitation, sendPlatformInvitation } from "./platformInvitations";
import { reviewStaffApplication, submitStaffApplication } from "./staffAccess";
import { assignPlatformAdminRole } from "./adminAccess";
import { OPERATIONS_RETIRED_ACTION } from "./platformRoleRetirement";

test("explicit existing-account access is verified, restricted, atomic and independent of invitations", { timeout: 120_000 }, async t => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_direct_grant_session";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const [rootDefinition] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin"));
  await db.insert(platformRoleModules).values({ roleId: rootDefinition.id, moduleKey: "*" }).onConflictDoNothing();
  const fixtures: Record<string, { email: string; verified?: boolean; subject?: string }> = { root: { email: INITIAL_ADMIN_EMAIL } };
  mock.method(clerkClient.sessions, "getSession", async (id: string) => ({ status: "active", userId: id }));
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id: fixtures[id]?.subject || id, passwordEnabled: false, externalAccounts: [], primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: fixtures[id]?.email,
      verification: { status: fixtures[id]?.verified === false ? "unverified" : "verified" } }],
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  await setupAuth(app);
  app.use("/api", registerInternalAccessRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const request = (who: string, path: string, body?: unknown) => fetch(`http://127.0.0.1:${address.port}/api${path}`, {
    method: body ? "POST" : "GET", headers: { cookie: `fixture_provider=${who}`, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const root = (await (await request("root", "/impersonate/current")).json()).user;
  const actor = { id: root.id, activeRole: "super_admin" };
  const target = async (key: string, opts: { domain?: string; active?: boolean; linked?: boolean } = {}) => {
    const email = `${key}@${opts.domain || "u-storage.com.mx"}`;
    fixtures[key] = { email };
    const [user] = await db.insert(users).values({ email, fullName: `Synthetic ${key}`, isActive: opts.active !== false }).returning();
    if (opts.linked !== false) await db.insert(authIdentities).values({ userId: user.id, subject: key, initialVerifiedEmail: email });
    await db.insert(userRoles).values({ userId: user.id, role: "client" });
    return user;
  };
  const grant = (user: typeof users.$inferSelect, roleSlug = "operations") =>
    grantInternalAccess(actor, { targetUserId: user.id, expectedEmail: user.email!, roleSlug });
  const roles = async (id: string) => (await db.select().from(userRoles).where(and(eq(userRoles.userId, id), eq(userRoles.isActive, true)))).map(r => r.role).sort();
  try {
    await t.test("authorization and bounded minimal search; lookup never grants", async () => {
      const user = await target("lookup");
      assert.equal((await request("", "/admin/internal-access/accounts?q=lookup")).status, 401);
      assert.equal((await request("lookup", "/admin/internal-access/accounts?q=lookup")).status, 403);
      await assert.rejects(searchInternalAccounts({ ...actor, impersonating: true }, "lookup"), /SUPERADMIN_REQUIRED/);
      await assert.rejects(searchInternalAccounts({ ...actor, activeRole: "operations" }, "lookup"), /SUPERADMIN_REQUIRED/);
      await assert.rejects(searchInternalAccounts(actor, "a"), /INVALID_ACCOUNT_SEARCH/);
      assert.deepEqual(Object.keys((await searchInternalAccounts(actor, "lookup")).accounts[0]).sort(), ["email", "fullName", "id"]);
      const status = await internalAccountEligibility(actor, user.id);
      assert.equal(status.state, "nonstaff"); assert.equal(status.eligible, true);
      assert.ok(status.roles.some((r: any) => r.slug === "operations"));
      assert.ok(!status.roles.some((r: any) => r.slug === "super_admin"));
      assert.deepEqual(await roles(user.id), ["client"]);
    });
    await t.test("Operations grants without application, preserves client and Mover relationships and normal session access", async () => {
      const user = await target("mover");
      await db.insert(userRoles).values({ userId: user.id, role: "mover" });
      const [company] = await db.insert(companies).values({ name: "Synthetic Mover", classification: "partner" }).returning();
      const [membership] = await db.insert(companyMemberships).values({ companyId: company.id, userId: user.id, role: "owner", status: "active" }).returning();
      const response = await request("root", "/admin/internal-access/grants", { targetUserId: user.id, expectedEmail: user.email, roleSlug: "operations" });
      assert.equal(response.status, 200, await response.text());
      assert.deepEqual(await roles(user.id), ["admin", "client", "mover", "operations"]);
      assert.deepEqual((await db.select().from(companyMemberships).where(eq(companyMemberships.id, membership.id)))[0], membership);
      const access = await getPlatformAdminAccess(user.id);
      const [definition] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "operations"));
      const modules = await db.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, definition.id));
      assert.deepEqual(access.effectivePermissions.sort(), modules.map(m => m.moduleKey).sort());
      for (const excluded of ["*", "module:role_management", "module:settings", "module:database", "module:payments"])
        assert.equal(access.effectivePermissions.includes(excluded), false);
      const [compatibility] = await db.select().from(adminPermissions).where(eq(adminPermissions.userId, user.id));
      for (const key of ["isSuperAdmin", "canManageAdmins", "canManageUsers", "canManageMovers", "canManageQuotes", "canManageSettings", "canAccessDatabase"])
        assert.equal((compatibility as any)[key], false);
      const session = (await (await request("mover", "/impersonate/current")).json()).user;
      assert.ok(session.platformRoles.includes("operations"));
      assert.ok(session.roles.some((r: any) => r.role === "client"));
      assert.equal((await internalAccountEligibility(actor, user.id)).state, "staff");
      await assert.rejects(grant(user, "accounting"), /EXISTING_STAFF_REVIEW_REQUIRED/);
    });
    await t.test("legacy incomplete policy is distinguished, not silently granted", async () => {
      const user = await target("legacy");
      await db.insert(userRoles).values({ userId: user.id, role: "admin" });
      const status = await internalAccountEligibility(actor, user.id);
      assert.equal(status.state, "legacy"); assert.equal(status.eligible, false);
      await assert.rejects(grant(user), /EXISTING_STAFF_REVIEW_REQUIRED/);
      await assignPlatformAdminRole({ targetUserId: user.id, newRole: "operations", actorId: root.id });
      assert.deepEqual(await roles(user.id), ["admin", "client", "operations"]);
      const [policy] = await db.select().from(adminPermissions).where(eq(adminPermissions.userId, user.id));
      assert.equal(policy.canManageAdmins, false); assert.equal(policy.canManageUsers, false);
      assert.equal((await internalAccountEligibility(actor, user.id)).state, "staff");
    });
    await t.test("inactive, unclaimed, outside-domain, unverified and mismatched identities cannot gain access", async () => {
      for (const [key, opts] of [["inactive", { active: false }], ["prospect", { linked: false }], ["outside", { domain: "example.test" }]] as const) {
        const user = await target(key, opts);
        await assert.rejects(grant(user));
        assert.deepEqual(await roles(user.id), ["client"]);
      }
      const user = await target("unverified");
      fixtures.unverified.verified = false;
      await assert.rejects(grant(user), /VERIFIED_SIGNIN_REQUIRED/);
      fixtures.unverified.verified = true; fixtures.unverified.subject = "wrong";
      await assert.rejects(grant(user), /VERIFIED_SIGNIN_REQUIRED/);
      fixtures.unverified.subject = undefined; fixtures.unverified.email = "changed@u-storage.com.mx";
      await assert.rejects(grant(user), /ACCOUNT_LINK_REVIEW_REQUIRED/);
      const eligible = await target("expected");
      await assert.rejects(grantInternalAccess(actor, { targetUserId: eligible.id, expectedEmail: user.email!, roleSlug: "operations" }), /ACCOUNT_LINK_REVIEW_REQUIRED/);
      await assert.rejects(grantInternalAccess({ ...actor, impersonating: true }, { targetUserId: eligible.id, expectedEmail: eligible.email!, roleSlug: "operations" }), /SUPERADMIN_REQUIRED/);
      const retired = await target("deleted");
      await db.insert(adminDeletionOperations).values({ id: "synthetic-deletion", kind: "users", targetId: retired.id,
        actorId: root.id, state: "completed", reason: "Synthetic retained deletion", details: { subjects: ["deleted"] } });
      await assert.rejects(grant(retired), /ACCOUNT_INACTIVE/);
    });
    await t.test("invalid and inactive roles fail; duplicate/concurrent grants never replace access", async () => {
      const user = await target("concurrent");
      for (const role of ["super_admin", "legacy_admin", "missing"]) await assert.rejects(grant(user, role), /ROLE_NOT_ASSIGNABLE/);
      const [disabled] = await db.insert(platformRoles).values({ slug: "disabled_direct", name: "Disabled", isActive: false }).returning();
      await db.insert(platformRoleModules).values({ roleId: disabled.id, moduleKey: "module:quotes" });
      await assert.rejects(grant(user, disabled.slug), /ROLE_NOT_ASSIGNABLE/);
      const [retired] = await db.insert(platformRoles).values({ slug: "retired_direct", name: "Retired" }).returning();
      await db.insert(platformRoleModules).values({ roleId: retired.id, moduleKey: "module:quotes" });
      await db.insert(activityLogs).values({ userId: root.id, action: OPERATIONS_RETIRED_ACTION, entityType: "platform_role", entityId: retired.id });
      await assert.rejects(grant(user, retired.slug), /ROLE_NOT_ASSIGNABLE/);
      const [invalid] = await db.insert(platformRoles).values({ slug: "invalid_direct", name: "Invalid" }).returning();
      await db.insert(platformRoleModules).values({ roleId: invalid.id, moduleKey: "*" });
      await assert.rejects(grant(user, invalid.slug), /ROLE_NOT_ASSIGNABLE/);
      const results = await Promise.allSettled([grant(user), grant(user, "accounting"), grant(user)]);
      assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
      const active = await roles(user.id);
      assert.equal(active.length, 3);
      assert.equal((await db.select().from(activityLogs).where(and(eq(activityLogs.entityId, user.id), eq(activityLogs.action, "admin.access_directly_granted")))).length, 1);
    });
    await t.test("pending invitations and applications are superseded without fabricated acceptance or delivery", async () => {
      const user = await target("supersede");
      const invitation = await savePlatformInvitation(actor, { fullName: "Synthetic supersede", email: user.email!, roleSlug: "accounting" });
      const token = `${invitation.id}.${"a".repeat(43)}`;
      const { tokenHash } = parseInvitationToken(token);
      await db.update(platformInvitations).set({ tokenHash, status: "pending", expiresAt: new Date(Date.now() + 100_000) }).where(eq(platformInvitations.id, invitation.id));
      const application = await submitStaffApplication(user.id, { fullName: "Synthetic employee" });
      await grant(user);
      const [closed] = await db.select().from(platformInvitations).where(eq(platformInvitations.id, invitation.id));
      assert.equal(closed.status, "revoked"); assert.equal(closed.tokenHash, null);
      assert.equal(closed.acceptedAt, null); assert.equal(closed.acceptedUserId, null); assert.equal(closed.deliveryStatus, "not_sent");
      const [superseded] = await db.select().from(adminAccessRequests).where(eq(adminAccessRequests.id, application.id));
      assert.equal(superseded.status, "superseded"); assert.equal(superseded.reviewedBy, root.id);
      await assert.rejects(acceptPlatformInvitation({ id: user.id }, parseInvitationToken(token)));
      await assert.rejects(reviewStaffApplication(actor, application.id, { roleSlug: "accounting" }), /REQUEST_NOT_PENDING/);
      await assert.rejects(sendPlatformInvitation(actor, invitation.id, invitation.version));
      assert.deepEqual(await roles(user.id), ["admin", "client", "operations"]);
    });
    await t.test("unresolved delivery blocks grants and audit failures roll back all changes", async () => {
      const user = await target("rollback");
      const invitation = await savePlatformInvitation(actor, { fullName: "Synthetic rollback", email: user.email!, roleSlug: "operations" });
      for (const deliveryStatus of ["queued", "uncertain"]) {
        await db.update(platformInvitations).set({ deliveryStatus }).where(eq(platformInvitations.id, invitation.id));
        await assert.rejects(grant(user), /DELIVERY_REVIEW_REQUIRED/);
      }
      await db.update(platformInvitations).set({ deliveryStatus: "not_sent" }).where(eq(platformInvitations.id, invitation.id));
      await db.execute(sql`ALTER TABLE activity_logs ADD CONSTRAINT direct_test_audit CHECK (action <> 'admin.access_directly_granted') NOT VALID`);
      try { await assert.rejects(grant(user)); }
      finally { await db.execute(sql`ALTER TABLE activity_logs DROP CONSTRAINT direct_test_audit`); }
      assert.deepEqual(await roles(user.id), ["client"]);
      assert.equal((await db.select().from(adminPermissions).where(eq(adminPermissions.userId, user.id))).length, 0);
      assert.equal((await db.select().from(platformInvitations).where(eq(platformInvitations.id, invitation.id)))[0].status, "draft");
    });
    await t.test("grant races with application approval serialize without replacement or stale actions", async () => {
      const user = await target("approvalrace");
      const application = await submitStaffApplication(user.id, { fullName: "Synthetic race" });
      const results = await Promise.allSettled([grant(user), reviewStaffApplication(actor, application.id, { roleSlug: "accounting" })]);
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      assert.equal((await roles(user.id)).length, 3);
      const [request] = await db.select().from(adminAccessRequests).where(eq(adminAccessRequests.id, application.id));
      assert.ok(["approved", "superseded"].includes(request.status));
      await assert.rejects(reviewStaffApplication(actor, application.id, { roleSlug: "operations" }), /REQUEST_NOT_PENDING/);
    });
    await t.test("grant races with recipient acceptance retain one role and truthful recipient/delivery history", async () => {
      const user = await target("acceptrace");
      const invitation = await savePlatformInvitation(actor, { fullName: "Synthetic accept race", email: user.email!, roleSlug: "accounting" });
      const context = parseInvitationToken(`${invitation.id}.${"b".repeat(43)}`);
      await db.update(platformInvitations).set({ tokenHash: context.tokenHash, status: "pending", deliveryStatus: "provider_accepted",
        expiresAt: new Date(Date.now() + 100_000) }).where(eq(platformInvitations.id, invitation.id));
      const results = await Promise.allSettled([grant(user), acceptPlatformInvitation({ id: user.id }, context)]);
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      assert.equal((await roles(user.id)).length, 3);
      const [record] = await db.select().from(platformInvitations).where(eq(platformInvitations.id, invitation.id));
      assert.equal(record.deliveryStatus, "provider_accepted");
      if (record.status === "accepted") {
        assert.equal(record.acceptedUserId, user.id); assert.ok(record.acceptedAt);
      } else {
        assert.equal(record.status, "revoked"); assert.equal(record.acceptedUserId, null); assert.equal(record.acceptedAt, null);
      }
    });
    await t.test("a raced invitation send is either closed or safely blocked, never silently overwritten", async () => {
      const user = await target("sendrace");
      const invitation = await savePlatformInvitation(actor, { fullName: "Synthetic send race", email: user.email!, roleSlug: "accounting" });
      // No origin or provider is configured: this explicit synthetic send remains blocked.
      await Promise.allSettled([grant(user), sendPlatformInvitation(actor, invitation.id, invitation.version)]);
      assert.deepEqual(await roles(user.id), ["admin", "client", "operations"]);
      const [record] = await db.select().from(platformInvitations).where(eq(platformInvitations.id, invitation.id));
      assert.equal(record.status, "revoked"); assert.equal(record.acceptedAt, null);
      assert.ok(["blocked", "not_sent"].includes(record.deliveryStatus));
    });
    await t.test("direct grants in existing-platform mode do not unlock the read-only application pool", async () => {
      const user = await target("readonly");
      const previousMode = process.env.CLERK_ACCOUNT_MODE;
      process.env.CLERK_ACCOUNT_MODE = "existing-platform";
      pool.options.options = "-c default_transaction_read_only=on";
      await pool.query("set default_transaction_read_only = on");
      try {
        await grant(user);
        assert.deepEqual(await roles(user.id), ["admin", "client", "operations"]);
        await assert.rejects(db.update(users).set({ fullName: "Forbidden" }).where(eq(users.id, user.id)),
          (error: any) => error.cause?.code === "25006");
      } finally {
        pool.options.options = "-c default_transaction_read_only=off";
        await pool.query("set default_transaction_read_only = off");
        if (previousMode === undefined) delete process.env.CLERK_ACCOUNT_MODE;
        else process.env.CLERK_ACCOUNT_MODE = previousMode;
      }
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll();
  }
});
test.after(async () => { await closeAccountDatabase(); await pool.end(); });
