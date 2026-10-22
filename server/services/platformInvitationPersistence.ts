import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { and, eq } from "drizzle-orm";
import { getAccountDatabase } from "../db";
import { platformInvitations } from "@shared/schema";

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
  if (process.env.CLERK_ACCOUNT_MODE !== "existing-platform") return work();
  const accountDb = getAccountDatabase();
  const [intent] = await accountDb.select({ issuerId: platformInvitations.issuerId }).from(platformInvitations)
    .where(and(eq(platformInvitations.id, id), eq(platformInvitations.version, version),
      eq(platformInvitations.status, "pending"), eq(platformInvitations.deliveryStatus, "queued")));
  if (!intent?.issuerId) throw new Error("An approved queued administrator invitation is required");
  const operationId = `platform-invitation:${id}:${version}`;
  // Match the exact stable operation identity used by supportInboxSend. A
  // different business email/durable operation cannot borrow this writer.
  const operationSuffix = `:${createHash("sha256").update(JSON.stringify(operationId)).digest("hex")}`;
  return invitationEmail.run({ pool: accountDb.$client, operationSuffix }, work);
}
