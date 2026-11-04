import { and, eq, inArray } from "drizzle-orm";
import { activityLogs } from "@shared/schema";

export const OPERATIONS_RETIRED_ACTION = "platform_role.operations_consolidated";
export const ROLE_RETIRED_ACTION = "platform_role.retired";
/** Retirement is bound to the exact retained definition ID, never its name. */
export async function isRetiredPlatformRole(database: any, roleId: string, lock = false): Promise<boolean> {
  const query = database.select({ id: activityLogs.id }).from(activityLogs).where(and(
    inArray(activityLogs.action, [OPERATIONS_RETIRED_ACTION, ROLE_RETIRED_ACTION]), eq(activityLogs.entityId, roleId)));
  const rows = await (lock ? query.for("share") : query);
  return rows.length > 0;
}
