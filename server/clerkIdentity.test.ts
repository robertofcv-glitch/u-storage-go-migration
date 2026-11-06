import test from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { db, pool } from "./db";
import { users, userRoles, authIdentities, initialAdminClaims, adminPermissions, moverProfiles, partnerCompanyMemberships, platformRoles, platformRoleModules } from "@shared/schema";
import { eligibleInitialAdmin, INITIAL_ADMIN_EMAIL, provisionVerifiedIdentity } from "./clerkIdentity";
import { getActiveUserId, getCallerUserId, getPlatformAdminAccess } from "./authMiddleware";
import { getCompanyMemberships } from "./companyAuthorization";

test("fresh Clerk bridge rejects old sessions and browser claims", () => {
  const request = { session: { emailUser: { id: "old" }, originalAdminUser: { id: "root" }, impersonatedUser: { id: "target" } },
    user: { claims: { sub: "old-oauth" } }, body: { role: "admin", email: INITIAL_ADMIN_EMAIL, verified: true } } as any;
  assert.equal(getActiveUserId(request), undefined);
  assert.equal(getCallerUserId(request), undefined);
  request.clerkLocalUserId = "trusted";
  assert.equal(getActiveUserId(request), "trusted");
  assert.equal(getCallerUserId(request), "trusted");
});
test("exact verified address only; no lookalikes or changed addresses", () => {
  for (const email of ["moo@u-storagelogistics.com", "moof+admin@u-storagelogistics.com", "moof@u-storagelogistics.com.evil", "moof@u‐storagelogistics.com", " moof@u-storagelogistics.com"]) {
    assert.equal(eligibleInitialAdmin({ subject: "x", email, verified: true }, email), false);
  }
  assert.equal(eligibleInitialAdmin({ subject: "x", email: INITIAL_ADMIN_EMAIL, verified: false }, INITIAL_ADMIN_EMAIL), false);
  assert.equal(eligibleInitialAdmin({ subject: "x", email: INITIAL_ADMIN_EMAIL, verified: true }, "ordinary@example.test"), false);
  assert.equal(eligibleInitialAdmin({ subject: "x", email: INITIAL_ADMIN_EMAIL.toUpperCase(), verified: true }, INITIAL_ADMIN_EMAIL), true);
});
test("verified synthetic identities: isolation, races, retry and permanent bootstrap revocation", async () => {
  await assert.rejects(provisionVerifiedIdentity({ subject: "unverified", email: INITIAL_ADMIN_EMAIL, verified: false }));
  assert.equal((await db.select().from(users)).length, 0);
  const ordinary = await provisionVerifiedIdentity({ subject: "ordinary", email: "ordinary@example.test", verified: true });
  assert.deepEqual((await db.select().from(userRoles).where(eq(userRoles.userId, ordinary.id))).map(r => r.role), ["client"]);
  assert.deepEqual((await getPlatformAdminAccess(ordinary.id)).effectivePermissions, []);
  await provisionVerifiedIdentity({ subject: "ordinary", email: INITIAL_ADMIN_EMAIL, verified: true });
  assert.equal((await db.select().from(initialAdminClaims)).length, 0);
  // Existing development accounts must receive the same grant without
  // duplicating their prior roles or colliding with an admin-permissions row.
  const [existingRoot] = await db.insert(users).values({email: INITIAL_ADMIN_EMAIL}).returning();
  await db.insert(authIdentities).values({
    subject: "root", userId: existingRoot.id, initialVerifiedEmail: INITIAL_ADMIN_EMAIL,
  });
  await db.insert(userRoles).values([
    {userId: existingRoot.id, role: "client"},
    {userId: existingRoot.id, role: "mover", isActive: false},
  ]);
  await db.insert(adminPermissions).values({userId: existingRoot.id, isSuperAdmin: false});
  const rootDefinition = (await db.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin")))[0];
  await db.insert(platformRoleModules).values(["module:quotes", "module:users"].map(moduleKey =>
    ({ roleId: rootDefinition.id, moduleKey }))).onConflictDoNothing();
  const storedPolicy = (await db.select().from(platformRoleModules)
    .where(eq(platformRoleModules.roleId, rootDefinition.id))).map(row => row.moduleKey).sort();
  assert.equal((await db.select().from(initialAdminClaims)).length, 0);
  const race = await Promise.all(Array.from({ length: 8 }, () =>
    provisionVerifiedIdentity({ subject: "root", email: INITIAL_ADMIN_EMAIL, verified: true })));
  assert.equal(new Set(race.map(u => u.id)).size, 1);
  const root = race[0];
  assert.equal(root.id, existingRoot.id);
  assert.equal((await db.select().from(initialAdminClaims)).length, 1);
  assert.deepEqual((await getPlatformAdminAccess(root.id)).effectivePermissions, ["*"]);
  assert.equal((await db.select().from(adminPermissions).where(eq(adminPermissions.userId, root.id)))[0].isSuperAdmin, false,
    "bootstrap allocates the canonical role without switching historical flags on");
  assert.deepEqual((await db.select().from(platformRoleModules)
    .where(eq(platformRoleModules.roleId, rootDefinition.id))).map(row => row.moduleKey).sort(), storedPolicy,
    "bootstrap preserves the existing wildcard plus redundant rows");
  assert.deepEqual((await db.select().from(userRoles).where(eq(userRoles.userId, root.id))).map(r => r.role).sort(),
    ["admin", "client", "mover", "super_admin"]);
  const memberships = await getCompanyMemberships(root.id);
  assert.equal(memberships.length, 1);
  assert.equal(memberships[0].membership.role, "owner");
  assert.equal(memberships[0].company.partnerStatus, "pending");
  assert.equal(memberships[0].company.onboardingComplete, false);
  assert.equal((await db.select().from(moverProfiles)).length, 1);
  assert.equal((await db.select().from(partnerCompanyMemberships)).length, 1);
  assert.equal((await db.select().from(authIdentities)).length, 2);
  const [reader] = await db.insert(platformRoles).values({ slug: "bootstrap-reader", name: "Independent reader" }).returning();
  await db.insert(platformRoleModules).values({ roleId: reader.id, moduleKey: "module:quotes" });
  await db.insert(userRoles).values({ userId: root.id, role: reader.slug });
  await provisionVerifiedIdentity({ subject: "root", email: INITIAL_ADMIN_EMAIL, verified: true });
  assert.deepEqual((await getPlatformAdminAccess(root.id)).effectivePermissions, [],
    "multiple retained choices require an explicit selection");
  assert.deepEqual((await getPlatformAdminAccess(root.id, reader.slug)).effectivePermissions, ["module:quotes"]);
  assert.deepEqual((await getPlatformAdminAccess(root.id, "super_admin")).effectivePermissions, ["*"],
    "an existing claim does not replace an explicit role choice or union assignments");
  await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, root.id), eq(userRoles.role, "admin")));
  await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, root.id), eq(userRoles.role, "super_admin")));
  await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, root.id), eq(userRoles.role, "mover")));
  await db.update(adminPermissions).set({ isSuperAdmin: true }).where(eq(adminPermissions.userId, root.id));
  await provisionVerifiedIdentity({ subject: "root", email: INITIAL_ADMIN_EMAIL, verified: true });
  assert.deepEqual((await getPlatformAdminAccess(root.id)).effectivePermissions, []);
  assert.deepEqual((await getPlatformAdminAccess(root.id, "super_admin")).effectivePermissions, [],
    "a historical root flag cannot resurrect the revoked choice");
  assert.deepEqual((await getPlatformAdminAccess(root.id, reader.slug)).effectivePermissions, ["module:quotes"],
    "the remaining role works only when explicitly selected");
  assert.equal((await db.select().from(initialAdminClaims)).length, 1);
  assert.equal((await db.select().from(userRoles).where(and(eq(userRoles.userId, root.id), eq(userRoles.role, "mover"))))[0].isActive, false);
  await db.update(users).set({ isActive: false }).where(eq(users.id, ordinary.id));
  await assert.rejects(provisionVerifiedIdentity({ subject: "ordinary", email: "ordinary@example.test", verified: true }));
});
test.after(async () => { await pool.end(); });
