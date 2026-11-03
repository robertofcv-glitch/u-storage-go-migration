import { and, eq, sql } from "drizzle-orm";
import { getAccountDatabase } from "./db";
import { authIdentities, initialAdminClaims, users, userRoles, adminPermissions, platformRoles, platformRoleModules, moverProfiles, companies, companyMemberships, clientProspects } from "@shared/schema";
import { eligibleUnclaimedProspect, lockProspectEmail } from "./services/clientProspects";
import { PLATFORM_ADMIN_ALL_MODULES } from "@shared/platformAdmin";
import { suppliedAccountName } from "@shared/accountNames";
import { isSupportedAccountEmail } from "@shared/accountEmail";
import { isAccountEmailConflict, accountEmailCandidates } from "./accountEmail";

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
  identity = { ...identity, firstName: suppliedAccountName(identity.firstName), lastName: suppliedAccountName(identity.lastName) };
  if (!identity.verified || !identity.subject || !identity.email) throw new Error("Verified email required");
  const supportedAccountEmail = isSupportedAccountEmail(identity.email);
  identity = { ...identity, email: identity.email.trim().toLowerCase() };
  return getAccountDatabase().transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`clerk:${identity.subject}`}))`);
    // A delayed provider event or still-valid old session is not a fresh signup.
    // The deletion ledger survives removal of the local identity mapping.
    const ledger = await tx.execute(sql`SELECT to_regclass('public.admin_deletion_operations') IS NOT NULL AS ready`);
    if (ledger.rows[0]?.ready) {
      const retired = await tx.execute(sql`SELECT 1 FROM admin_deletion_operations
        WHERE kind='users' AND details->'subjects' ? ${identity.subject} LIMIT 1`);
      if (retired.rows.length) throw new IdentityProvisioningError("ACCOUNT_UNAVAILABLE");
    }
    // Serialize same-email claims as well as same-subject retries. This does
    // not authorize email-based linking to historical users.
    await lockProspectEmail(tx, identity.email);
    let [mapping] = await tx.select().from(authIdentities).where(eq(authIdentities.subject, identity.subject));
    if (!mapping) {
      // Existing subject bindings still sign in; unsupported new account
      // addresses require review rather than locale-dependent identity linking.
      if (!supportedAccountEmail) throw new IdentityProvisioningError("ACCOUNT_LINK_REVIEW_REQUIRED");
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
        const collisions = await accountEmailCandidates(tx, identity.email);
        // Missing rollout metadata must never disable all existing sign-ins.
        const installed = await tx.execute(sql`SELECT to_regclass('public.client_prospects') IS NOT NULL AS ready`);
        const prospects = installed.rows[0]?.ready ? await tx.select().from(clientProspects)
          .where(eq(clientProspects.email, identity.email)) : [];
        if (collisions.length || prospects.length) {
          if (collisions.length !== 1 || prospects.length !== 1 ||
              collisions[0].id !== prospects[0].userId ||
              !await eligibleUnclaimedProspect(tx, collisions[0].id, identity.email))
            throw new IdentityProvisioningError("ACCOUNT_LINK_REVIEW_REQUIRED");
          user = collisions[0];
          await tx.update(clientProspects).set({ state: "claimed", claimedAt: new Date() })
            .where(eq(clientProspects.userId, user.id));
        } else {
          [user] = await tx.insert(users).values({
            email: identity.email.toLowerCase(), firstName: identity.firstName, lastName: identity.lastName,
            fullName: [identity.firstName, identity.lastName].filter(Boolean).join(" ") || null,
            userType: "client", password: null,
          }).returning();
          await tx.insert(userRoles).values({ userId: user.id, role: "client" });
        }
      }
      [mapping] = await tx.insert(authIdentities).values({
        subject: identity.subject, userId: user.id, initialVerifiedEmail: identity.email.toLowerCase(),
      }).returning();
    }
    let [user] = await tx.select().from(users).where(eq(users.id, mapping.userId));
    if (!user?.isActive) throw new IdentityProvisioningError("ACCOUNT_UNAVAILABLE");
    // Repair absent descriptive data on an already mapped account, never replace
    // an administrator's saved names with stale provider/profile metadata.
    const firstName = user.firstName?.trim() || identity.firstName;
    const lastName = user.lastName?.trim() || identity.lastName;
    const fullName = user.fullName?.trim() || [firstName, lastName].filter(Boolean).join(" ") || null;
    if (firstName !== (user.firstName || undefined) || lastName !== (user.lastName || undefined) || fullName !== user.fullName) {
      [user] = await tx.update(users).set({ firstName, lastName, fullName, updatedAt: new Date() })
        .where(eq(users.id, user.id)).returning();
    }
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
        for (const role of ["client", "admin", "super_admin"]) {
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
        // Drizzle's default insert includes every model column even when its
        // value is omitted. Keep this account bridge independent of optional
        // personnel-link schema; never create or infer a personnel binding here.
        await tx.execute(sql`INSERT INTO partner_company_memberships
          (company_id, user_id, role, status, accepted_at, invited_by, updated_by)
          VALUES (${profile.id}, ${user.id}, 'owner', 'active', now(), ${user.id}, ${user.id})
          ON CONFLICT DO NOTHING`);
        await tx.insert(companyMemberships).values({
          companyId: profile.id, userId: user.id, role: "owner", status: "active",
          acceptedAt: new Date(), invitedBy: user.id, updatedBy: user.id,
        }).onConflictDoNothing();
      }
    }
    return user;
  }).catch(error => {
    if (isAccountEmailConflict(error)) throw new IdentityProvisioningError("ACCOUNT_LINK_REVIEW_REQUIRED");
    throw error;
  });
}
