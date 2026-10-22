import { and, eq, sql } from "drizzle-orm";
import { getAccountDatabase } from "./db";
import { authIdentities, initialAdminClaims, users, userRoles, adminPermissions, platformRoles, platformRoleModules, moverProfiles, companies, partnerCompanyMemberships, companyMemberships } from "@shared/schema";
import { PLATFORM_ADMIN_ALL_MODULES } from "@shared/platformAdmin";

export const INITIAL_ADMIN_EMAIL = "moof@u-storagelogistics.com";
export type VerifiedIdentity = { subject: string; email: string; verified: boolean; firstName?: string | null; lastName?: string | null };
export class IdentityProvisioningError extends Error {
  constructor(public code: "ACCOUNT_LINK_REVIEW_REQUIRED" | "ACCOUNT_UNAVAILABLE") {
    super(code);
  }
}
export function eligibleInitialAdmin(identity: VerifiedIdentity, initialEmail: string) {
  return identity.verified && identity.email.toLowerCase() === INITIAL_ADMIN_EMAIL &&
    initialEmail.toLowerCase() === INITIAL_ADMIN_EMAIL;
}
// Only the server-side Clerk adapter calls this; no public request fields enter it.
export async function provisionVerifiedIdentity(identity: VerifiedIdentity) {
  if (!identity.verified || !identity.subject || !identity.email) throw new Error("Verified email required");
  return getAccountDatabase().transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`clerk:${identity.subject}`}))`);
    // Serialize same-email claims as well as same-subject retries. This does
    // not authorize email-based linking to historical users.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`clerk-email:${identity.email.toLowerCase()}`}))`);
    let [mapping] = await tx.select().from(authIdentities).where(eq(authIdentities.subject, identity.subject));
    if (!mapping) {
      const boundId = process.env.CLERK_ACCOUNT_MODE === "existing-platform" &&
        eligibleInitialAdmin(identity, identity.email) ? process.env.CLERK_INITIAL_ADMIN_BIND_USER_ID : undefined;
      let user;
      if (boundId) {
        [user] = await tx.select().from(users).where(eq(users.id, boundId));
        const [boundIdentity] = await tx.select().from(authIdentities).where(eq(authIdentities.userId, boundId));
        if (!user?.isActive || user.email?.toLowerCase() !== INITIAL_ADMIN_EMAIL || boundIdentity) {
          throw new IdentityProvisioningError("ACCOUNT_LINK_REVIEW_REQUIRED");
        }
      } else {
        const [collision] = await tx.select({id: users.id}).from(users)
          .where(sql`lower(${users.email}) = ${identity.email.toLowerCase()}`);
        if (collision) throw new IdentityProvisioningError("ACCOUNT_LINK_REVIEW_REQUIRED");
        [user] = await tx.insert(users).values({
          email: identity.email.toLowerCase(), firstName: identity.firstName, lastName: identity.lastName,
          fullName: [identity.firstName, identity.lastName].filter(Boolean).join(" ") || null,
          userType: "client", password: null,
        }).returning();
        await tx.insert(userRoles).values({ userId: user.id, role: "client" });
      }
      [mapping] = await tx.insert(authIdentities).values({
        subject: identity.subject, userId: user.id, initialVerifiedEmail: identity.email.toLowerCase(),
      }).returning();
    }
    const [user] = await tx.select().from(users).where(eq(users.id, mapping.userId));
    if (!user?.isActive) throw new IdentityProvisioningError("ACCOUNT_UNAVAILABLE");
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
        // This one-time grant also covers an already provisioned development
        // account. Existing grants are activated without creating duplicates.
        const existingRoles = await tx.select().from(userRoles).where(eq(userRoles.userId, user.id));
        for (const role of ["client", "mover", "admin", "super_admin"]) {
          if (existingRoles.some(r => r.role === role)) {
            await tx.update(userRoles).set({ isActive: true }).where(and(eq(userRoles.userId, user.id), eq(userRoles.role, role)));
          } else {
            await tx.insert(userRoles).values({ userId: user.id, role });
          }
        }
        const permissions = {
          userId: user.id, isSuperAdmin: true, canManageUsers: true, canManageMovers: true,
          canManageQuotes: true, canManageSettings: true, canAccessDatabase: true, canManageAdmins: true,
        };
        await tx.insert(adminPermissions).values(permissions)
          .onConflictDoUpdate({ target: adminPermissions.userId, set: permissions });
        // Partner navigation needs company ownership, not just a role label.
        // This is a new pending company: no historical operations or automatic
        // approval/onboarding bypass is granted.
        let [profile] = await tx.select().from(moverProfiles).where(eq(moverProfiles.userId, user.id));
        if (!profile) {
          [profile] = await tx.insert(moverProfiles).values({
            userId: user.id, companyName: user.fullName || "New partner", partnerStatus: "pending",
          }).returning();
        }
        await tx.insert(companies).values({
          id: profile.id, name: profile.companyName, classification: "partner",
          moverProfileId: profile.id, ownerUserId: user.id, isActive: true,
        }).onConflictDoNothing();
        await tx.insert(partnerCompanyMemberships).values({
          companyId: profile.id, userId: user.id, role: "owner", status: "active",
          acceptedAt: new Date(), invitedBy: user.id, updatedBy: user.id,
        }).onConflictDoNothing();
        await tx.insert(companyMemberships).values({
          companyId: profile.id, userId: user.id, role: "owner", status: "active",
          acceptedAt: new Date(), invitedBy: user.id, updatedBy: user.id,
        }).onConflictDoNothing();
      }
    }
    return user;
  });
}
