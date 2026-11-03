/**
 * Company capabilities, not platform staff roles. Operational function never
 * contributes grants. Legacy memberships are intentionally not auto-converted.
 */
export type PartnerPermission = "company:read" | "company:manage" | "members:manage" |
  "fleet:manage" | "availability:manage" | "dispatch:manage" | "own:read" | "assigned-jobs:read";
export const PARTNER_ACCESS_PRESETS = ["owner", "admin", "operative"] as const;
const matrix: Record<string, readonly PartnerPermission[]> = {
  owner: ["company:read", "company:manage", "members:manage", "fleet:manage", "availability:manage", "dispatch:manage"],
  admin: ["company:read", "company:manage", "members:manage", "fleet:manage", "availability:manage", "dispatch:manage"],
  operative: ["own:read", "assigned-jobs:read"],
  dispatcher: ["company:read", "availability:manage", "dispatch:manage"],
  fleet_manager: ["company:read", "fleet:manage", "availability:manage"],
  accountant: ["company:read"],
  viewer: ["company:read"],
};
export const partnerPermissionsForRole = (role: string): PartnerPermission[] => [...(matrix[role] || [])];
/** Preserve historical explicit security suspensions. Membership removal and
 * ordinary profile edits must never write an inactive mover grant. Active
 * legacy grants can clear that suspension, but never substitute for membership. */
export function partnerProfileAccessRevoked(roles: readonly { role: string; isActive?: boolean | null }[]) {
  return !roles.some(role => role.isActive !== false && role.isActive !== null && ["mover", "admin"].includes(role.role))
    && roles.some(role => role.role === "mover" && (role.isActive === false || role.isActive === null));
}
export const partnerCan = (role: string, permission: string) => (matrix[role] || []).includes(permission as PartnerPermission);
export const partnerLanding = (role: string) => role === "operative" ? "/mover/dashboard/my-jobs" : "/mover/dashboard";
export function partnerPathAllowed(role: string, path: string) {
  const pathname = path.split("?")[0];
  if (role === "operative") return pathname === "/mover/dashboard/my-profile" ||
    pathname === "/mover/dashboard/my-jobs" || pathname.startsWith("/mover/dashboard/my-jobs/");
  return partnerCan(role, "company:read") && !pathname.startsWith("/mover/dashboard/my-");
}
/** Future reporting must also pass live membership, mapping and assignment checks. */
export type PersonnelJobCapability = {
  companyId: string; membershipId: string; userId: string; personnelId: string;
  assignmentId: string; serviceId: string; canRead: true; canReportProgress: false;
};
