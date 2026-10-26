/** Staff audit evidence remains stored, but is not a directory-view permission. */
export function organizationActivityForViewer<T extends { action: string; entityType?: string | null }>(
  logs: T[], canReviewStaff: boolean,
): T[] {
  if (canReviewStaff) return logs;
  return logs.filter(log =>
    !/^(admin\.|staff[._]|platform[._]|user\.roles?[._]|auth[._])/i.test(log.action) &&
    !/^(platform_role|staff_access_request|platform_invitation|admin_permission)/i.test(log.entityType || ""),
  );
}
