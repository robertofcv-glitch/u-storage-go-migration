import { db } from "./db";
import { getCallerUserId, isAdminImpersonating } from "./authMiddleware";
import { serviceAssignmentAuthority } from "./services/serviceAssignmentAuthority";
import { safeErrorMetadata } from "./privateLogging";

/** Only mount on preparation reads/commands, never commercial route or credential approval. */
export const serviceAssignmentAccess = (legacy: any[], readOnly = false) =>
  async (req: any, res: any, next: any) => {
    if (!isAdminImpersonating(req) && !req.session?.originalAdminUser && !req.session?.impersonatedUser) {
      const userId = getCallerUserId(req);
      if (userId) {
        try {
          await serviceAssignmentAuthority(db, userId, req.params.quoteId, req.session?.activePlatformRole, readOnly);
          req.userId = userId;
          return next();
        } catch (error: any) {
          if (error.status && error.status !== 403) return res.status(error.status).json({ message: error.message });
          if (!error.status) {
            const setup = ["42P01", "42703", "42883", "42501", "25006"].includes(String(safeErrorMetadata(error).code));
            return res.status(503).json({ code: setup ? "SERVICE_ASSIGNMENT_SETUP_REQUIRED" : "SERVICE_ASSIGNMENT_UNAVAILABLE",
              message: setup
                ? "Service preparation setup or required database access is unavailable. Ask an administrator to verify this environment, then retry."
                : "Service preparation could not be verified. No resources were changed. Retry the read before continuing." });
          }
        }
      }
    }
    let index = 0;
    const run = (error?: unknown): any => error ? next(error) :
      index < legacy.length ? legacy[index++](req, res, run) : next();
    return run();
  };
