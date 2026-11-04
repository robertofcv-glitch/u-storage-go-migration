import type { Request, Response, NextFunction } from "express";
import { getCallerUserId, getPlatformAdminAccess } from "./authMiddleware";
import { canReadCommunicationContent, canReadCommunicationInbox, canManageCommunicationSettings } from "@shared/communicationAccess";

export type CommunicationSurface = "content" | "inbox" | "settings" | "status";
export function communicationSurfaceAllowed(permissions: string[], surface: CommunicationSurface): boolean {
  if (surface === "content") return canReadCommunicationContent(permissions);
  if (surface === "inbox") return canReadCommunicationInbox(permissions);
  if (surface === "settings") return canManageCommunicationSettings(permissions);
  return canReadCommunicationInbox(permissions) || canManageCommunicationSettings(permissions);
}

export function requireCommunicationAccess(surface: CommunicationSurface) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json({ message: "Authentication required" });
    try {
      const access = await getPlatformAdminAccess(userId, (req as any).session?.activePlatformRole);
      if (!communicationSurfaceAllowed(access.effectivePermissions, surface))
        return res.status(403).json({ message: "This workspace role cannot access this communication surface" });
      (req as any).platformAdminAccess = access;
      next();
    } catch {
      res.status(503).json({ message: "Communication permissions could not be verified" });
    }
  };
}
