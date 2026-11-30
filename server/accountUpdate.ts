import type { RequestHandler } from "express";
import { eq, sql } from "drizzle-orm";
import { getAccountDatabase } from "./db";
import { users, userRoles, activityLogs } from "@shared/schema";
import { accountNameParts } from "@shared/accountNames";
import { getCallerUserId } from "./authMiddleware";
import { resolvePlatformContext } from "./platformAccessPolicy";

const fail = (status: number, code: string, message: string): never => {
  throw Object.assign(new Error(message), { status, code });
};

/** One account writer for the routed detail page and compatibility editors.
 * Status and its audit event commit together; no relationship is rewritten. */
export const updateAccount: RequestHandler = async (req, res) => {
  try {
    const { fullName, firstName, lastName, email, phone, preferredLanguage, isActive } = req.body;
    let names: { fullName?: string; firstName?: string; lastName?: string } = {};
    if (firstName !== undefined || lastName !== undefined) {
      try { names = accountNameParts({ firstName, lastName }); }
      catch { fail(400, "INVALID_ACCOUNT_NAME", "Nombre y apellidos son obligatorios (máximo 120 caracteres cada uno)."); }
    } else if (fullName !== undefined) {
      if (typeof fullName !== "string" || !fullName.trim() || fullName.trim().length > 241)
        fail(400, "INVALID_ACCOUNT_NAME", "Invalid name");
      names = { fullName: fullName.trim() };
    }
    if (isActive !== undefined && typeof isActive !== "boolean") fail(400, "INVALID_STATUS", "isActive must be a boolean");
    if (preferredLanguage !== undefined && !["es", "en"].includes(preferredLanguage))
      fail(400, "INVALID_LANGUAGE", "Unsupported language");
    const actorId = getCallerUserId(req);
    if (!actorId) return res.sendStatus(401);
    const user = await getAccountDatabase().transaction(async tx => {
      // Share the authority table-lock protocol used by role assignment and
      // retirement. Inspect target privileges only after acquiring these locks.
      await tx.execute(sql`lock table users, user_roles, admin_permissions, platform_roles,
        platform_role_modules, platform_invitations, sessions, activity_logs in share row exclusive mode`);
      const { access, definedSuperadmin } = await resolvePlatformContext(actorId, (req as any).session?.activePlatformRole, tx);
      if (!access.effectivePermissions.includes("*") &&
          !(access.effectivePermissions.includes("module:users") && access.effectivePermissions.includes("action:users:manage")))
        fail(403, "ACCOUNT_MANAGEMENT_DENIED", "Current user-management authority required");
      const [before] = await tx.select().from(users).where(eq(users.id, req.params.userId)).for("update");
      if (!before) fail(404, "ACCOUNT_NOT_FOUND", "User not found");
      const assignments = await tx.select().from(userRoles).where(eq(userRoles.userId, before.id));
      // Even a suspended/retained staff assignment is not an ordinary client.
      if ((before.userType === "admin" || assignments.some(role => !["client", "mover"].includes(role.role))) && !definedSuperadmin)
        fail(403, "STAFF_ACCOUNT_SUPERADMIN_REQUIRED", "Solo un superadministrador con ese rol seleccionado puede modificar cuentas administrativas.");
      if (email && email !== before.email)
        fail(409, "VERIFIED_IDENTITY_PROVIDER_REQUIRED", "Sign-in email must be changed and verified with the identity provider, not in the local account editor");
      if (isActive === false && before.isActive !== false) {
        const recovery = await tx.execute(sql`SELECT u.id FROM users u WHERE u.is_active=true
          AND EXISTS (SELECT 1 FROM user_roles ur JOIN platform_roles r ON r.slug=ur.role
            JOIN platform_role_modules m ON m.role_id=r.id WHERE ur.user_id=u.id
            AND ur.role='super_admin' AND ur.is_active=true AND r.is_active=true AND m.module_key='*'
            AND NOT EXISTS (SELECT 1 FROM activity_logs a WHERE a.entity_id=r.id
              AND a.action IN ('platform_role.retired','platform_role.operations_consolidated')))`);
        if (recovery.rows.some(row => row.id === before.id) && recovery.rows.length <= 1)
          fail(409, "LAST_SUPERADMIN", "No puedes suspender al último superadministrador activo. Asigna y verifica otro superadministrador antes de continuar.");
      }
      const [updated] = await tx.update(users).set({ ...names, phone, preferredLanguage, isActive, updatedAt: new Date() })
        .where(eq(users.id, before.id)).returning();
      await tx.insert(activityLogs).values({
        userId: actorId, actorRole: access.activePlatformRole, action: "user.account.updated",
        entityType: "user", entityId: before.id,
        details: { ...(isActive !== undefined ? { oldStatus: before.isActive, newStatus: isActive, isActive } : {}),
          ...(preferredLanguage !== undefined ? { preferredLanguage } : {}) },
      });
      return updated;
    });
    const { password: _, ...safe } = user;
    res.json({ user: safe, success: true });
  } catch (error: any) {
    const status = [400, 403, 404, 409].includes(error.status) ? error.status : 500;
    res.status(status).json({ ...(status !== 500 ? { code: error.code } : {}),
      message: status === 500 ? "No se pudo actualizar la cuenta. Reintenta." : error.message });
  }
};
