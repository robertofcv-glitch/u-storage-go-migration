import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db, pool } from "./db";
import { users, userRoles, authIdentities, initialAdminClaims, adminPermissions } from "@shared/schema";
import { INITIAL_ADMIN_EMAIL, provisionVerifiedIdentity } from "./clerkIdentity";
import { getPlatformAdminAccess } from "./authMiddleware";

test("an unclaimed bootstrap preserves an already revoked canonical assignment despite a legacy root flag", async () => {
  const [user] = await db.insert(users).values({ email: INITIAL_ADMIN_EMAIL }).returning();
  const identity = { subject: "revoked-before-initial-claim", email: INITIAL_ADMIN_EMAIL, verified: true };
  await db.insert(authIdentities).values({
    subject: identity.subject, userId: user.id, initialVerifiedEmail: identity.email,
  });
  await db.insert(userRoles).values([
    { userId: user.id, role: "super_admin", isActive: false },
    { userId: user.id, role: "admin", isActive: false },
  ]);
  await db.insert(adminPermissions).values({ userId: user.id, isSuperAdmin: true });
  assert.equal((await db.select().from(initialAdminClaims)).length, 0);
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await provisionVerifiedIdentity(identity)).id, user.id);
    assert.deepEqual((await getPlatformAdminAccess(user.id, "super_admin")).effectivePermissions, []);
    const assignments = await db.select().from(userRoles).where(eq(userRoles.userId, user.id));
    for (const role of ["super_admin", "admin"])
      assert.equal(assignments.find(row => row.role === role)?.isActive, false);
  }
  assert.equal((await db.select().from(initialAdminClaims)).length, 1);
});

test.after(() => pool.end());
