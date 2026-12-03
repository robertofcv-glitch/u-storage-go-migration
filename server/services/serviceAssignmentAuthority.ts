import { eq } from "drizzle-orm";
import { operationalServices, servicePreparations } from "@shared/schema";
import { PLATFORM_CAPABILITIES as C, hasPlatformPermission } from "@shared/platformAdmin";
import { resolvePlatformContext } from "../platformAccessPolicy";
import { ServiceOperationError } from "./serviceOperations";
import { db } from "../db";
import { quoteAuditContext } from "../quoteAuditContext";

/** Interim collaboration is service-scoped, not an Operations or credential grant. */
export async function serviceAssignmentAuthority(tx: any, actorId: string, quoteId: string,
  activeRole?: string | null, readOnly = false): Promise<any> {
  if (tx === db) return db.transaction(inner => serviceAssignmentAuthority(inner, actorId, quoteId, activeRole, readOnly));
  const { access } = await resolvePlatformContext(actorId, activeRole, tx);
  const permissions = access.effectivePermissions;
  if (!access.activePlatformRole || !hasPlatformPermission(permissions, C.SERVICE_READ) ||
      !readOnly && ![C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_CX_PREPARE].some(p => hasPlatformPermission(permissions, p)))
    throw new ServiceOperationError("Service preparation authority required", 403);
  const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quoteId) });
  if (!service) throw new ServiceOperationError("Linked service required for shared preparation", 403);
  if (!readOnly) {
    const preparation = await tx.query.servicePreparations.findFirst({
      columns: { departedAt: true }, where: eq(servicePreparations.serviceId, service.id),
    });
    if (!["confirmed", "preparing", "operations_preparing", "ready_for_service"].includes(service.stage) ||
        service.startedAt || service.completedAt || service.cancelledAt || preparation?.departedAt)
      throw new ServiceOperationError("Protected Operations resolution required after service departure, execution or closure", 409);
  }
  const requirements = quoteAuditContext.getStore()?.platformRequirements;
  requirements?.add(C.SERVICE_READ);
  if (!readOnly) requirements?.add([C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_CX_PREPARE]
    .find(permission => hasPlatformPermission(permissions, permission))!);
  return service;
}
