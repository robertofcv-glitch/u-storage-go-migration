import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { eq, and } from "drizzle-orm";
import { clerkClient } from "@clerk/express";
import { db, pool } from "./db";
import { users, userRoles, adminPermissions, authIdentities, platformRoles, platformRoleModules, activityLogs } from "@shared/schema";
import { platformAuthorityReport, reconcileAuthorityAssignment } from "./platformAuthorityReconciliation";
import { resolvePlatformContext } from "./platformAccessPolicy";

test("reconciliation is exact-target, audited, idempotent and cannot resurrect revoked identities", async () => {
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  const email = "synthetic-target@u-storagelogistics.com";
  await db.insert(users).values([{ id: "review_root" }, { id: "review_target", email }]);
  await db.insert(authIdentities).values({ provider: "clerk", subject: "review_target",
    userId: "review_target", initialVerifiedEmail: email });
  mock.method(clerkClient.users, "getUser", async () => ({ id: "review_target", primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: email, verification: { status: "verified" } }] }));
  await db.insert(userRoles).values([{ userId: "review_root", role: "super_admin" },
    { userId: "review_target", role: "missing_historical_policy" }]);
  await db.insert(adminPermissions).values([{ userId: "review_root", isSuperAdmin: false },
    { userId: "review_target", isSuperAdmin: true, canManageQuotes: true }]);
  const [role] = await db.insert(platformRoles).values({ slug: "review_custom", name: "Reviewed custom role" }).returning();
  await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:quotes" });
  const actor = { id: "review_root", activeRole: "super_admin" }, input = { targetUserId: "review_target", roleId: role.id };
  const report = await platformAuthorityReport(db);
  assert.ok(report.missingDefinitions.some((row: any) => row.userId === input.targetUserId));
  assert.equal(report.accounts.find((row: any) => row.id === input.targetUserId)?.legacyOnly, true);
  assert.equal((await resolvePlatformContext(input.targetUserId)).access.effectivePermissions.length, 0);
  const old = await reconcileAuthorityAssignment(actor, input);
  assert.equal((await db.select().from(userRoles).where(eq(userRoles.userId, input.targetUserId))).length, 1);
  await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "action:quotes:manage" });
  await assert.rejects(reconcileAuthorityAssignment(actor, { ...input, approvedDigest: old.digest }, true), /preview/i);
  const preview = await reconcileAuthorityAssignment(actor, input);
  assert.equal(preview.changes.length, 1);
  const approved = { ...input, approvedDigest: preview.digest };
  assert.equal((await reconcileAuthorityAssignment(actor, approved, true)).applied, true);
  assert.equal((await reconcileAuthorityAssignment(actor, approved, true)).alreadyApplied, true);
  const assignments = await db.select().from(userRoles).where(eq(userRoles.userId, input.targetUserId));
  assert.equal(assignments.length, 2, "unresolved historical assignment is preserved, not guessed or reset");
  assert.equal((await resolvePlatformContext(input.targetUserId)).access.activePlatformRole, null, "multiple retained identities require an explicit choice");
  assert.deepEqual((await resolvePlatformContext(input.targetUserId, role.slug)).access.effectivePermissions.sort(),
    ["module:quotes", "action:quotes:manage"].sort());
  const [flags] = await db.select().from(adminPermissions).where(eq(adminPermissions.userId, input.targetUserId));
  assert.equal(flags.isSuperAdmin, true, "historical flags are not rewritten to make authorization work");
  const audits = await db.select().from(activityLogs).where(eq(activityLogs.action, "platform_role.authority_reconciled"));
  assert.equal(audits.length, 1);
  await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, input.targetUserId), eq(userRoles.role, role.slug)));
  await assert.rejects(reconcileAuthorityAssignment(actor, approved, true), /revoked/i);
});

test("legacy root flags cannot authorize self-conversion; a current root must approve the exact allocation", async () => {
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  const id = "review_legacy_root", email = "synthetic-legacy@u-storagelogistics.com";
  await db.insert(users).values({ id, email });
  await db.insert(userRoles).values({ userId: id, role: "admin" });
  await db.insert(adminPermissions).values({ userId: id, isSuperAdmin: true });
  await db.insert(authIdentities).values({ provider: "clerk", subject: id, userId: id, initialVerifiedEmail: email });
  mock.method(clerkClient.users, "getUser", async () => ({ id, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: email, verification: { status: "verified" } }] }));
  const [root] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin"));
  const actor = { id }, input = { targetUserId: id, roleId: root.id };
  assert.deepEqual((await resolvePlatformContext(id)).access.effectivePermissions, []);
  await assert.rejects(reconcileAuthorityAssignment(actor, { ...input, targetUserId: "review_target" }), /required/i);
  await assert.rejects(reconcileAuthorityAssignment(actor, input), /Canonical Super Admin review required/);
  await assert.rejects(reconcileAuthorityAssignment(actor, { ...input, approvedDigest: "self-approved" }, true),
    /Canonical Super Admin review required/);
  const reviewer = { id: "review_root" };
  const preview = await reconcileAuthorityAssignment(reviewer, input);
  assert.deepEqual((await resolvePlatformContext(id)).access.effectivePermissions, [], "preview has no authority side effect");
  await reconcileAuthorityAssignment(reviewer, { ...input, approvedDigest: preview.digest }, true);
  assert.deepEqual((await resolvePlatformContext(id, "super_admin")).access.effectivePermissions, ["*"]);
  mock.restoreAll();
});
test.after(() => pool.end());
test("reconciliation preserves the corporate-email eligibility boundary", async () => {
  const id = "review_external", email = "synthetic-verified@outside.example";
  await db.insert(users).values({ id, email });
  await db.insert(authIdentities).values({ provider: "clerk", subject: id, userId: id, initialVerifiedEmail: email });
  mock.method(clerkClient.users, "getUser", async () => ({ id, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: email, verification: { status: "verified" } }] }));
  const [root] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin"));
  await assert.rejects(reconcileAuthorityAssignment({ id: "review_root" },
    { targetUserId: id, roleId: root.id }), /corporate email/i);
  assert.equal((await db.select().from(userRoles).where(eq(userRoles.userId, id))).length, 0);
});
test.afterEach(() => mock.restoreAll());
