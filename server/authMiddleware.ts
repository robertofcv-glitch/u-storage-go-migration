import { Request, Response, NextFunction } from "express";
import { storage } from "./storage";
import { db } from "./db";
import { platformRoles as platformRoleDefinitions, platformRoleModules } from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";
import { PLATFORM_ADMIN_ALL_PERMISSIONS, PLATFORM_ADMIN_ROLE_VALUES, PLATFORM_CAPABILITIES, hasPlatformPermission, isAssistedQuotesRole } from "@shared/platformAdmin";
import { partnerProfileAccessRevoked } from "@shared/partnerAccess";
import { isRetiredPlatformRole } from "./platformRoleRetirement";

export function getActiveUserId(req: Request): string | undefined {
  if (!(req as any).clerkLocalUserId) return undefined;
  return (req as any).clerkLocalUserId;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const userId = getActiveUserId(req);
  if (!userId) {
    return res.status(401).json({ message: "Authentication required" });
  }
  (req as any).userId = userId;
  next();
}

export function requireRole(...allowedRoles: string[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = getActiveUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Authentication required" });
    }
    
    try {
      const [user, userRolesData] = await Promise.all([
        storage.getUser(userId),
        storage.getUserRoles(userId)
      ]);
      
      if (!user) {
        return res.status(401).json({ message: "User not found" });
      }

      const userRoleNames = userRolesData.filter(r => r.isActive).map(r => r.role);
      const hasRequiredRole = allowedRoles.some(role => 
        userRoleNames.includes(role)
      );
      
      if (!hasRequiredRole) {
        return res.status(403).json({ 
          message: `Access denied. Required role: ${allowedRoles.join(' or ')}` 
        });
      }
      
      (req as any).userId = userId;
      (req as any).userRoles = userRoleNames;
      (req as any).dbUser = user;
      next();
    } catch (error) {
      console.error("Role check error:", error);
      res.status(500).json({ message: "Server error during authorization" });
    }
  };
}

function requireCallerRole(...allowedRoles: string[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = getCallerUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Authentication required" });
    }
    try {
      const [user, userRolesData] = await Promise.all([
        storage.getUser(userId),
        storage.getUserRoles(userId),
      ]);
      if (!user) {
        return res.status(401).json({ message: "User not found" });
      }
      const userRoleNames = userRolesData.filter((role) => role.isActive).map((role) => role.role);
      if (!allowedRoles.some((role) => userRoleNames.includes(role))) {
        return res.status(403).json({ message: `Access denied. Required role: ${allowedRoles.join(" or ")}` });
      }
      (req as any).userId = userId;
      (req as any).userRoles = userRoleNames;
      (req as any).dbUser = user;
      next();
    } catch (error) {
      console.error("Caller role check error:", error);
      res.status(500).json({ message: "Server error during authorization" });
    }
  };
}

export const requireAdmin = requireCallerRole('admin', ...PLATFORM_ADMIN_ROLE_VALUES);
export const requireMover = async (req: Request, res: Response, next: NextFunction) => {
  const userId = getActiveUserId(req);
  if (!userId) return res.status(401).json({ message: "Authentication required" });
  try {
    const [user, roles] = await Promise.all([storage.getUser(userId), storage.getUserRoles(userId)]);
    if (!user || user.isActive === false) return res.status(403).json({ message: "Active account required" });
    // Neither historical Socio grants nor platform administration confer
    // company operations. Explicit security suspensions remain independent.
    if (partnerProfileAccessRevoked(roles)) return res.status(403).json({ message: "Mover profile access was revoked" });
    const { getCompanyMemberships } = await import("./companyAuthorization");
    if ((await getCompanyMemberships(userId)).length) return next();
    return res.status(403).json({ message: "Active Mover membership required" });
  } catch {
    res.status(500).json({ message: "Could not verify Mover access" });
  }
};
export const requireClient = requireRole('client', 'admin');

export function verifyResourceOwnership(getResourceUserId: (req: Request) => Promise<string | null>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = getActiveUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Authentication required" });
    }
    
    try {
      const [userRolesData, resourceOwnerId] = await Promise.all([
        storage.getUserRoles(userId),
        getResourceUserId(req)
      ]);
      
      const userRoleNames = userRolesData.filter(r => r.isActive).map(r => r.role);
      const isAdmin = userRoleNames.includes('admin');
      if (isAdmin) {
        (req as any).userId = userId;
        return next();
      }
      
      if (!resourceOwnerId) {
        return res.status(404).json({ message: "Resource not found" });
      }
      
      if (resourceOwnerId !== userId) {
        return res.status(403).json({ message: "Access denied. You can only access your own resources." });
      }
      
      (req as any).userId = userId;
      next();
    } catch (error) {
      console.error("Ownership verification error:", error);
      res.status(500).json({ message: "Server error during authorization" });
    }
  };
}

export function regenerateSession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    const session = (req as any).session;
    if (!session || !session.regenerate) {
      return resolve();
    }
    
    const emailUser = session.emailUser;
    const impersonatedUser = session.impersonatedUser;
    const originalAdminUser = session.originalAdminUser;
    const authType = session.authType;
    
    session.regenerate((err: Error | null) => {
      if (err) {
        console.error("Session regeneration failed:", err);
        return reject(err);
      }
      
      if (emailUser) session.emailUser = emailUser;
      if (impersonatedUser) session.impersonatedUser = impersonatedUser;
      if (originalAdminUser) session.originalAdminUser = originalAdminUser;
      if (authType) session.authType = authType;
      
      resolve();
    });
  });
}

export function isAdminImpersonating(req: Request): boolean {
  return !!(req as any).session?.impersonatedUser && !!(req as any).session?.originalAdminUser;
}

/**
 * Returns the ID of the real (authenticated) admin operator.
 * When impersonation is active, this returns the original admin's ID rather
 * than the impersonated user's ID, so permission checks always reflect the
 * actual caller's privileges and not the target account's privileges.
 */
export function getCallerUserId(req: Request): string | undefined {
  return (req as any).clerkLocalUserId;
}

/**
 * Middleware that enforces a fine-grained admin permission flag.
 * Super admins always pass. All other admins must have the specified
 * permission explicitly set to true in their admin_permissions record.
 *
 * Permission checks always use the real caller's identity. When an admin is
 * impersonating another account the check is performed against the original
 * admin's permissions, not the impersonated account's permissions.
 *
 * Usage: place AFTER requireAdmin in the middleware chain.
 *   app.get("/api/admin/...", isAuthenticated, requireAdmin, requireAdminPermission('canAccessDatabase'), handler)
 */
export function requireAdminPermission(permission: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = getCallerUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Authentication required" });
    }

    try {
      const perms = await storage.getAdminPermissions(userId);
      const platformAccess = await getPlatformAdminAccess(userId, (req as any).session?.activePlatformRole);
      if (platformAccess.effectivePermissions.includes("*")) {
        return next();
      }
      const requiredModule: Record<string, string> = {
        canManageUsers: "module:users", canManageMovers: "module:companies",
        canManageQuotes: "module:quotes", canAccessDatabase: "module:database",
        canManageSettings: req.originalUrl.startsWith("/api/admin/stripe") ? "module:payments"
          : /^\/api\/admin\/email-(?:senders|config)(?:\/|$)/.test(req.originalUrl) ? "module:communications" : "module:settings",
        canManageAdmins: "*",
      };
      if (perms && (perms as any)[permission] === true &&
          platformAccess.effectivePermissions.includes(requiredModule[permission])) {
        return next();
      }
      return res.status(403).json({ message: "Insufficient admin permissions" });
    } catch (error) {
      console.error("Admin permission check error:", error);
      res.status(500).json({ message: "Server error during authorization" });
    }
  };
}

export async function getPlatformAdminAccess(userId: string, requestedRole?: string | null) {
  return (await getPlatformAdminContext(userId, requestedRole)).access;
}

/** Fresh per-call database context. Never cache this across requests, identities
 * or selected roles, and never accept caller-supplied role assignments. */
export async function getPlatformAdminContext(userId: string, requestedRole?: string | null) {
  const [roles, legacy] = await Promise.all([
    storage.getUserRoles(userId),
    storage.getAdminPermissions(userId),
  ]);
  const activeRoles = roles.filter((role) => role.isActive).map((role) => role.role);
  const candidateRoles = activeRoles.filter((role) => !["client", "mover", "admin"].includes(role));
  const storedDefinitions = candidateRoles.length
    ? await db.select().from(platformRoleDefinitions).where(and(inArray(platformRoleDefinitions.slug, candidateRoles), eq(platformRoleDefinitions.isActive, true)))
    : [];
  const definitions = [];
  for (const definition of storedDefinitions) {
    if (!await isRetiredPlatformRole(db, definition.id)) definitions.push(definition);
  }
  definitions.sort((a, b) => a.slug.localeCompare(b.slug));
  const platformRoles = definitions.map((role) => role.slug);
  // A legacy flag remains an explicit compatibility grant, but not for an
  // account whose admin assignment has been revoked.
  const legacySuperAdmin = legacy?.isSuperAdmin === true && activeRoles.includes("admin");
  if (legacySuperAdmin && !platformRoles.includes("super_admin")) platformRoles.push("super_admin");
  const availablePlatformRoles = definitions.map(({ slug, name }) => ({ slug, name }));
  if (legacySuperAdmin && !availablePlatformRoles.some((role) => role.slug === "super_admin")) {
    availablePlatformRoles.unshift({ slug: "super_admin", name: "Super Admin" });
  }
  const activePlatformRole = requestedRole !== null && requestedRole !== undefined
    ? platformRoles.includes(requestedRole) ? requestedRole : null
    : platformRoles.includes("super_admin")
      ? "super_admin"
      : platformRoles[0] || null;
  // Never infer a compatibility grant from an unresolved/inactive role (or
  // merely from "admin"). Migration 0003 records compatibility explicitly as
  // an assigned legacy_admin definition with its reviewed module policy.
  const modules = activePlatformRole
    ? (await db.select({ moduleKey: platformRoleModules.moduleKey }).from(platformRoleModules)
            .innerJoin(platformRoleDefinitions, eq(platformRoleModules.roleId, platformRoleDefinitions.id))
             .where(and(eq(platformRoleDefinitions.slug, activePlatformRole), eq(platformRoleDefinitions.isActive, true)))).map((row) => row.moduleKey)
    : [];
  const validModules = modules.every((module) =>
    PLATFORM_ADMIN_ALL_PERMISSIONS.includes(module) ||
     (module === PLATFORM_CAPABILITIES.ASSISTED_QUOTES && isAssistedQuotesRole(activePlatformRole)));
  const effectivePermissions = activePlatformRole === "super_admin"
    ? legacySuperAdmin || (modules.length === 1 && modules[0] === "*") ? ["*"] : []
    : validModules && (activePlatformRole === "legacy_admin" || !modules.includes("module:role_management"))
      ? modules
      : [];
  return { roles, access: { platformRoles, availablePlatformRoles, activePlatformRole, effectivePermissions } };
}

export async function activateCallerPlatformRole(req: Request, role: string) {
  const userId = getCallerUserId(req);
  if (!userId) {
    return { ok: false as const, status: 401, message: "Authentication required" };
  }
  const access = await getPlatformAdminAccess(userId, role);
  if (!access.platformRoles.includes(role)) {
    return { ok: false as const, status: 403, message: "This workspace role is not assigned to this user" };
  }
  (req as any).session.activePlatformRole = role;
  return { ok: true as const, access };
}

export function requirePlatformPermission(permission: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json({ message: "Authentication required" });
    try {
      const access = await getPlatformAdminAccess(userId, (req as any).session?.activePlatformRole);
      if (!hasPlatformPermission(access.effectivePermissions, permission)) {
        return res.status(403).json({ message: "This workspace role cannot access this module" });
      }
      (req as any).platformAdminAccess = access;
      next();
    } catch (error) {
      console.error("Platform permission check error:", error);
      res.status(500).json({ message: "Server error during authorization" });
    }
  };
}
