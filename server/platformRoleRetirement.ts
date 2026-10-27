import { and, eq } from "drizzle-orm";
import { activityLogs } from "@shared/schema";

export const OPERATIONS_RETIRED_ACTION = "platform_role.operations_consolidated";
/** Retirement is bound to the exact retained definition ID, never its name. */
export async function isRetiredPlatformRole(database: any, roleId: string): Promise<boolean> {
  const rows = await database.select({ id: activityLogs.id }).from(activityLogs).where(and(
    eq(activityLogs.action, OPERATIONS_RETIRED_ACTION), eq(activityLogs.entityId, roleId)));
  return rows.length > 0;
}
