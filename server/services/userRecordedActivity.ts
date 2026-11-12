import { and, inArray, sql } from "drizzle-orm";
import { activityLogs } from "@shared/schema";
import { db } from "../db";

// Only events whose writers put the acting account in user_id belong here.
// In particular password_reset.requested is an unauthenticated request ABOUT
// an account, estimate.calculated has no actor, and signup is not later usage.
// Unknown historical actions stay excluded rather than guessing attribution.
const actorActions = [
  "user.account.updated", "user.roles_synced", "user.role_added", "user.role_removed",
  "admin.workspace_layout.updated", "admin.access_requested", "admin.access_directly_granted",
  "admin.access_approved", "admin.access_denied", "admin.platform_role.updated", "admin.company.created",
  "admin.invitation.saved", "admin.invitation.edited", "admin.invitation.revoked", "admin.invitation.accepted",
  "admin.invitation.send_intent", "admin.invitation.resent_intent", "admin.invitation.send_blocked",
  "platform_role.created", "platform_role.updated", "platform_role.authority_reconciled",
  "platform_role.retired", "platform_role.operations_consolidated",
  "client.company.created", "company.created", "company.updated", "company.profile_updated",
  "company.member.invited", "company.member.invitation_accepted", "company.member.updated", "company.member.removed",
  "company.member.added", "company.member.access_changed", "company.personnel.linked", "company.suspended",
  "company.relationship.add", "company.relationship.remove", "company.relationship.transfer", "company.relationship.move",
  "company.activation_changed", "company.activation_participation_reconciled",
  "partner.participation_changed", "mover.self.created",
  "storage_catalog.synced", "storage_branch.activated", "storage_branch.deactivated", "storage_policy.updated",
  "settings.ancillary_updated", "settings.ancillary_reordered",
  "quote_reassigned", "rating.submitted", "rating.edited", "rating.deleted",
  "password_reset.completed", "blog.created", "blog.updated", "blog.published",
  "toku.link_created", "toku.link_copied", "toku.expire_requested", "toku.resend_requested", "toku.operation_approved",
  "db.table_viewed", "db.row_created", "db.row_updated", "db.row_deleted",
] as const;

/** One grouped read regardless of membership count; never use target IDs or login/signup fields. */
export async function getLastRecordedActivityByUserIds(userIds: string[]): Promise<Map<string, Date>> {
  if (!userIds.length) return new Map();
  const rows = await db.select({
    userId: activityLogs.userId,
    latest: sql<string | null>`max(${activityLogs.createdAt})`,
  }).from(activityLogs).where(and(
    inArray(activityLogs.userId, [...new Set(userIds)]),
    inArray(activityLogs.action, [...actorActions]),
    sql`coalesce(${activityLogs.actorRole}, '') <> 'system'`,
  )).groupBy(activityLogs.userId);
  const result = new Map<string, Date>();
  for (const row of rows) {
    const date = row.latest ? new Date(row.latest) : null;
    if (row.userId && date && Number.isFinite(date.getTime())) result.set(row.userId, date);
  }
  return result;
}
