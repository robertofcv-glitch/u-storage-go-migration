import { Request, Response, NextFunction } from "express";
import { storage } from "./storage";
import { PLATFORM_ADMIN_ROLE_VALUES, hasPlatformPermission, hasPlatformManagement, PLATFORM_MANAGEMENT_PERMISSIONS } from "@shared/platformAdmin";
import { partnerProfileAccessRevoked } from "@shared/partnerAccess";
import { resolvePlatformContext } from "./platformAccessPolicy";
import { quoteAuditContext } from "./quoteAuditContext";
import { salesSectionForApi, sectionPermissionEvidence } from "@shared/sectionPermissions";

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

export const requireAdmin = async (req: Request, res: Response, next: NextFunction) => {
  const userId = getCallerUserId(req);
  if (!userId) return res.status(401).json({ message: "Authentication required" });
  try {
    const { roles, access } = await getPlatformAdminContext(userId, (req as any).session?.activePlatformRole);
    if (!access.activePlatformRole)
      return res.status(403).json({ code: "PLATFORM_ROLE_DENIED", message: "Select a currently assigned active platform role" });
    const section = salesSectionForApi(req.originalUrl);
    if (section && !hasPlatformPermission(access.effectivePermissions, section))
      return res.status(403).json({ code: "PLATFORM_SECTION_DENIED", message: "This workspace role cannot access this section" });
    if (section) quoteAuditContext.getStore()?.platformRequirements?.add(sectionPermissionEvidence(access.effectivePermissions, section));
    (req as any).userId = userId;
    (req as any).userRoles = roles.filter(role => role.isActive).map(role => role.role);
    (req as any).platformAdminAccess = access;
    next();
  } catch {
    res.status(503).json({ code: "PLATFORM_ACCESS_UNAVAILABLE", message: "Staff access could not be verified" });
  }
};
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
// Preserve the existing personal-client persona for legacy staff accounts.
// This is not staff authorization: private-resource ownership remains required.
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

/** Compatibility route vocabulary only: authority is the current selected role,
 * never the historical admin_permissions record. Commands must also recheck in
 * their transaction; middleware is not durable command authorization. */
export function requireAdminPermission(permission: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = getCallerUserId(req);
    if (!userId) {
      return res.status(401).json({ message: "Authentication required" });
    }

    try {
      if (permission === "canManageSettings" &&
          /^\/api\/admin\/(?:email-senders|whatsapp-(?:config|status))(?:\/|\?|$)/.test(req.originalUrl)) {
        const { requireCommunicationAccess } = await import("./communicationAuthorization");
        return requireCommunicationAccess("settings")(req, res, next);
      }
      const platformAccess = await getPlatformAdminAccess(userId, (req as any).session?.activePlatformRole);
      const action = permission === "canManageSettings" && req.originalUrl.startsWith("/api/admin/stripe")
        ? PLATFORM_MANAGEMENT_PERMISSIONS.canManagePayments
        : permission === "canManageSettings" && req.originalUrl.split("?")[0] === "/api/admin/whatsapp/send"
          ? "action:whatsapp:manage"
          : PLATFORM_MANAGEMENT_PERMISSIONS[permission as keyof typeof PLATFORM_MANAGEMENT_PERMISSIONS];
      if (action && hasPlatformManagement(platformAccess.effectivePermissions, action)) {
        quoteAuditContext.getStore()?.platformRequirements?.add(action);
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

/** Transitional response shape for old callers. These values are projections
 * of ONE current role, not reads of admin_permissions or account markers. */
export async function currentRoleActionPermissions(req: Request) {
  const id = getCallerUserId(req);
  const access = id ? await getPlatformAdminAccess(id, (req as any).session?.activePlatformRole) : null;
  const permissions = access?.effectivePermissions || [];
  return {
    isSuperAdmin: permissions.includes("*"),
    ...Object.fromEntries(Object.entries(PLATFORM_MANAGEMENT_PERMISSIONS)
      .map(([key, action]) => [key, hasPlatformManagement(permissions, action)])),
  } as Record<string, boolean>;
}

/** Fresh per-call database context. Never cache this across requests, identities
 * or selected roles, and never accept caller-supplied role assignments. */
export async function getPlatformAdminContext(userId: string, requestedRole?: string | null) {
  const { roles, access } = await resolvePlatformContext(userId, requestedRole);
  return { roles, access };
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

export function requirePlatformPermission(permission: string, options?: { moduleOnly?: boolean }) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json({ message: "Authentication required" });
    try {
      const access = await getPlatformAdminAccess(userId, (req as any).session?.activePlatformRole);
      const section = salesSectionForApi(req.originalUrl);
      if (section && !hasPlatformPermission(access.effectivePermissions, section))
        return res.status(403).json({ code: "PLATFORM_SECTION_DENIED", message: "This workspace role cannot access this section" });
      if (section) quoteAuditContext.getStore()?.platformRequirements?.add(sectionPermissionEvidence(access.effectivePermissions, section));
      if (!hasPlatformPermission(access.effectivePermissions, permission)) {
        return res.status(403).json({ code: "PLATFORM_ROLE_DENIED", message: "This workspace role cannot access this module" });
      }
      // Bounded assisted capture is the prerequisite incident repair, not
      // downstream management. Its own ownership/provenance guards still run.
      const capture = permission === "module:quotes" &&
        /^\/api\/admin\/(?:assisted-quotes|quotes\/assisted)(?:\/|$)/.test(req.originalUrl) &&
        !/\/follow-up-owner(?:\?|$)/.test(req.originalUrl);
      if (capture && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        const creating = req.method === "POST" &&
          /\/(?:assisted-quotes\/drafts|quotes\/assisted\/drafts)$/.test(req.originalUrl.split("?")[0]);
        const management = !creating && hasPlatformManagement(access.effectivePermissions, "action:quotes:manage");
        if (!management && !hasPlatformPermission(access.effectivePermissions, "capability:quotes:assisted"))
          return res.status(403).json({ code: "PLATFORM_CAPTURE_DENIED", message: "This workspace role cannot capture requests" });
        quoteAuditContext.getStore()?.platformRequirements?.add(management ? "action:quotes:manage" : "capability:quotes:assisted");
      }
      const action = permission.startsWith("module:") ? `action:${permission.slice(7)}:manage` : undefined;
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !capture && action && !options?.moduleOnly) {
        if (!hasPlatformManagement(access.effectivePermissions, action))
          return res.status(403).json({ code: "PLATFORM_ACTION_DENIED", message: "This workspace role has read-only access" });
        quoteAuditContext.getStore()?.platformRequirements?.add(action);
      }
      (req as any).platformAdminAccess = access;
      quoteAuditContext.getStore()?.platformRequirements?.add(permission);
      next();
    } catch (error) {
      console.error("Platform permission check error:", error);
      res.status(500).json({ message: "Server error during authorization" });
    }
  };
}
