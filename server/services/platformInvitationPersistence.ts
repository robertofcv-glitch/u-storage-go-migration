import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getAccountDatabase } from "../db";
import { platformInvitations, activityLogs } from "@shared/schema";
import { PLATFORM_INVITATION_COMMUNICATION_VERSION } from "./platformInvitationMessage";

// Only the approved invitation transport can select this writer. This is not
// an application/database write scope: unrelated db queries remain read-only.
const invitationEmail = new AsyncLocalStorage<{ pool: Pool; operationSuffix: string }>();
export function platformInvitationInboxWriter() {
  return invitationEmail.getStore()?.pool;
}
export function platformInvitationOperationWriter(key: string) {
  const context = invitationEmail.getStore();
  return context && key.endsWith(context.operationSuffix) ? context.pool : undefined;
}
export async function withPlatformInvitationPersistence<T>(
  id: string, version: number, work: () => Promise<T>,
): Promise<T> {
  const accountDb = getAccountDatabase();
  const [intent] = await accountDb.select({ issuerId: platformInvitations.issuerId }).from(platformInvitations)
    .where(and(eq(platformInvitations.id, id), eq(platformInvitations.version, version),
      eq(platformInvitations.status, "pending"), eq(platformInvitations.deliveryStatus, "queued")));
  if (!intent?.issuerId) throw new Error("An approved queued administrator invitation is required");
  const [composition] = await accountDb.select({ id: activityLogs.id }).from(activityLogs).where(and(
    eq(activityLogs.entityType, "platform_invitation"), eq(activityLogs.entityId, id),
    inArray(activityLogs.action, ["admin.invitation.send_intent", "admin.invitation.resent_intent"]),
    sql`${activityLogs.details}->>'version' = ${String(version)}`,
    sql`${activityLogs.details}->>'communicationVersion' = ${String(PLATFORM_INVITATION_COMMUNICATION_VERSION)}`,
    sql`${activityLogs.details}->>'language' = 'es'`,
  )).limit(1);
  if (!composition) throw new Error("Contenido histórico inmutable: requiere una nueva invitación autorizada en español.");
  if (process.env.CLERK_ACCOUNT_MODE !== "existing-platform") return work();
  const operationId = `platform-invitation:${id}:${version}`;
  // Match the exact stable operation identity used by supportInboxSend. A
  // different business email/durable operation cannot borrow this writer.
  const operationSuffix = `:${createHash("sha256").update(JSON.stringify(operationId)).digest("hex")}`;
  return invitationEmail.run({ pool: accountDb.$client, operationSuffix }, work);
}
