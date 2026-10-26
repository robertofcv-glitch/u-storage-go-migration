import type { Request } from "express";
import { getCallerUserId, getPlatformAdminAccess } from "../authMiddleware";
import { storage } from "../storage";
import { hasPlatformPermission, PLATFORM_ADMIN_ROLE_VALUES } from "@shared/platformAdmin";

const scopes = new WeakMap<Request, Promise<boolean>>();

/** Same authority as assistedGuard, resolved from verified identity and stored
 * grants. No URL, browser context, editable body or role header is evidence. */
export function internalQuoteScope(req: Request): Promise<boolean> {
  const existing = scopes.get(req);
  if (existing) return existing;
  const scope = (async () => {
    const id = getCallerUserId(req);
    if (!id) return false;
    const [user, roles, access] = await Promise.all([
      storage.getUser(id), storage.getUserRoles(id),
      getPlatformAdminAccess(id, (req as any).session?.activePlatformRole),
    ]);
    return !!user && user.isActive !== false &&
      roles.some(role => role.isActive &&
        ["admin", ...PLATFORM_ADMIN_ROLE_VALUES].includes(role.role as any)) &&
      hasPlatformPermission(access.effectivePermissions, "module:quotes");
  })();
  scopes.set(req, scope);
  return scope;
}
