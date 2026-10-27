import { and, eq, inArray, sql } from "drizzle-orm";
import { getAccountDatabase } from "./db";
import { activityLogs, adminPermissions, platformRoles, userRoles, users } from "@shared/schema";
import type { InsertAdminPermissions } from "@shared/schema";
import { isRetiredPlatformRole } from "./platformRoleRetirement";

/** Ordinary profile edits never replace platform assignments or remove client from staff. */
export async function syncAccountProfiles(userId: string, requested: string[], actorId: string) {
  return getAccountDatabase().transaction(async tx => {
    await tx.select().from(users).where(eq(users.id, userId)).for("update");
    const current = await tx.select().from(userRoles).where(eq(userRoles.userId, userId));
    const active = current.filter(row => row.isActive);
    if (requested.includes("admin") !== active.some(row => row.role === "admin"))
      throw new Error("Use administrator invitation, approval or management");
    const staff = active.some(row => !["client", "mover"].includes(row.role));
    // Ignore legacy Socio fields entirely: neither omission nor inclusion is a
    // membership mutation or an explicit security suspension.
    const selected = new Set([...requested.filter(role => role !== "mover"), ...(staff ? ["client"] : [])]);
    for (const role of ["client"]) {
      const existing = current.find(row => row.role === role);
      if (existing) await tx.update(userRoles).set({ isActive: selected.has(role) }).where(eq(userRoles.id, existing.id));
      else if (selected.has(role)) await tx.insert(userRoles).values({ userId, role, grantedBy: actorId });
    }
    await tx.insert(activityLogs).values({ userId: actorId, actorRole: "admin", action: "user.roles_synced",
      entityType: "user", entityId: userId, details: { roles: [...selected] } });
  });
}

/** Existing-policy edits do not create new staff; preserve mandatory client access atomically. */
export async function updateExistingAdminPermissions(userId: string, permissions: Partial<InsertAdminPermissions>, actorId: string) {
  return getAccountDatabase().transaction(async tx => {
    await tx.select().from(users).where(eq(users.id, userId)).for("update");
    const [admin] = await tx.select().from(userRoles).where(and(eq(userRoles.userId, userId),
      eq(userRoles.role, "admin"), eq(userRoles.isActive, true)));
    if (!admin) throw new Error("Administrator approval or invitation is required");
    const [client] = await tx.select().from(userRoles).where(and(eq(userRoles.userId, userId), eq(userRoles.role, "client")));
    if (client) await tx.update(userRoles).set({ isActive: true }).where(eq(userRoles.id, client.id));
    else await tx.insert(userRoles).values({ userId, role: "client", grantedBy: actorId });
    const [result] = await tx.insert(adminPermissions).values({ ...permissions, userId, updatedBy: actorId })
      .onConflictDoUpdate({ target: adminPermissions.userId, set: { ...permissions, updatedBy: actorId, updatedAt: new Date() } }).returning();
    await tx.insert(activityLogs).values({ userId: actorId, actorRole: "admin", action: "admin.permissions_updated",
      entityType: "user", entityId: userId, details: { permissions } });
    return result;
  });
}

export async function assignPlatformAdminRole(input: {
  targetUserId: string;
  newRole: string;
  actorId: string;
}) {
  // Role changes are account management, like Clerk provisioning. In existing-
  // platform mode the general application pool intentionally remains read-only.
  return getAccountDatabase().transaction(async (tx) => {
    const [definition] = await tx.select().from(platformRoles)
      .where(and(eq(platformRoles.slug, input.newRole), eq(platformRoles.isActive, true))).for("share");
    if (!definition) throw new Error("An active platform role definition is required");
    if (await isRetiredPlatformRole(tx, definition.id)) throw new Error("Retired platform roles cannot be assigned");
    await tx.execute(sql`select id from ${users} where ${users.id} = ${input.targetUserId} for update`);

    const assignedDefinitions = await tx.select({ role: userRoles.role })
      .from(userRoles)
      .innerJoin(platformRoles, eq(userRoles.role, platformRoles.slug))
      .where(and(eq(userRoles.userId, input.targetUserId), eq(userRoles.isActive, true)));
    const [legacyPermissions] = await tx.select()
      .from(adminPermissions)
      .where(eq(adminPermissions.userId, input.targetUserId));
    const previousRoles = assignedDefinitions.map(({ role }) => role);
    if (legacyPermissions?.isSuperAdmin && !previousRoles.includes("super_admin")) {
      previousRoles.push("super_admin");
    }

    const persistedPreviousRoles = assignedDefinitions.map(({ role }) => role);
    if (persistedPreviousRoles.length) {
      await tx.update(userRoles)
        .set({ isActive: false })
        .where(and(
          eq(userRoles.userId, input.targetUserId),
          inArray(userRoles.role, persistedPreviousRoles),
          eq(userRoles.isActive, true),
        ));
    }

    for (const assignedRole of ["client", "admin", input.newRole]) {
      const [existingRole] = await tx.select()
        .from(userRoles)
        .where(and(eq(userRoles.userId, input.targetUserId), eq(userRoles.role, assignedRole)));
      if (existingRole) {
        await tx.update(userRoles)
          .set({ isActive: true, grantedBy: input.actorId, grantedAt: new Date() })
          .where(eq(userRoles.id, existingRole.id));
      } else {
        await tx.insert(userRoles).values({
          userId: input.targetUserId,
          role: assignedRole,
          grantedBy: input.actorId,
        });
      }
    }

    await tx.insert(adminPermissions).values({
      userId: input.targetUserId,
      // Missing legacy policy is not evidence of broad compatibility grants.
      // Existing reviewed flags are preserved by the conflict update below.
      canManageUsers: false, canManageMovers: false, canManageQuotes: false,
      canManageSettings: false, canAccessDatabase: false, canManageAdmins: false,
      isSuperAdmin: input.newRole === "super_admin",
      updatedBy: input.actorId,
    }).onConflictDoUpdate({
      target: adminPermissions.userId,
      set: {
        isSuperAdmin: input.newRole === "super_admin",
        updatedBy: input.actorId,
        updatedAt: new Date(),
      },
    });
    await tx.update(users)
      .set({ userType: "admin", updatedAt: new Date() })
      .where(eq(users.id, input.targetUserId));
    await tx.insert(activityLogs).values({
      userId: input.actorId,
      actorRole: "admin",
      action: "admin.platform_role.updated",
      entityType: "user",
      entityId: input.targetUserId,
      details: {
        targetUserId: input.targetUserId,
        previousRoles,
        previousRole: previousRoles[0] || null,
        newRole: input.newRole,
      },
    });

    return { previousRoles };
  });
}