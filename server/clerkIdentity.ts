import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { authIdentities, initialAdminClaims, users, userRoles, adminPermissions, platformRoles, platformRoleModules } from "@shared/schema";
import { PLATFORM_ADMIN_ALL_MODULES } from "@shared/platformAdmin";

export const INITIAL_ADMIN_EMAIL = "moo@u-storagelogistics.com";
export type VerifiedIdentity = { subject: string; email: string; verified: boolean; firstName?: string | null; lastName?: string | null };
export function eligibleInitialAdmin(identity: VerifiedIdentity, initialEmail: string) {
  return identity.verified && identity.email.toLowerCase() === INITIAL_ADMIN_EMAIL &&
    initialEmail.toLowerCase() === INITIAL_ADMIN_EMAIL;
}
// Only the server-side Clerk adapter calls this; no public request fields enter it.
export async function provisionVerifiedIdentity(identity: VerifiedIdentity) {
  if (!identity.verified || !identity.subject || !identity.email) throw new Error("Verified email required");
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`clerk:${identity.subject}`}))`);
    let [mapping] = await tx.select().from(authIdentities).where(eq(authIdentities.subject, identity.subject));
    if (!mapping) {
      const [user] = await tx.insert(users).values({
        email: identity.email.toLowerCase(), firstName: identity.firstName, lastName: identity.lastName,
        fullName: [identity.firstName, identity.lastName].filter(Boolean).join(" ") || null,
        userType: "client", password: null,
      }).returning();
      [mapping] = await tx.insert(authIdentities).values({
        subject: identity.subject, userId: user.id, initialVerifiedEmail: identity.email.toLowerCase(),
      }).returning();
      await tx.insert(userRoles).values({ userId: user.id, role: "client" });
    }
    const [user] = await tx.select().from(users).where(eq(users.id, mapping.userId));
    if (!user?.isActive) throw new Error("Account unavailable");
    if (eligibleInitialAdmin(identity, mapping.initialVerifiedEmail)) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('initial-super-admin'))`);
      const [existing] = await tx.select().from(initialAdminClaims).where(eq(initialAdminClaims.key, "initial-super-admin"));
      if (!existing) {
        const [definition] = await tx.select().from(platformRoles)
          .where(and(eq(platformRoles.slug, "super_admin"), eq(platformRoles.isActive, true)));
        const modules = definition ? await tx.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, definition.id)) : [];
        if (!definition || !modules.some(m => m.moduleKey === "*") ||
            modules.some(m => m.moduleKey !== "*" && !PLATFORM_ADMIN_ALL_MODULES.includes(m.moduleKey as any))) {
          throw new Error("Reviewed super-admin definition required");
        }
        await tx.insert(initialAdminClaims).values({ key: "initial-super-admin", subject: identity.subject, userId: user.id });
        await tx.insert(userRoles).values(["admin", "super_admin"].map(role => ({ userId: user.id, role })));
        await tx.insert(adminPermissions).values({
          userId: user.id, isSuperAdmin: true, canManageUsers: true, canManageMovers: true,
          canManageQuotes: true, canManageSettings: true, canAccessDatabase: true, canManageAdmins: true,
        });
      }
    }
    return user;
  });
}
