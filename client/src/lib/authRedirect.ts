import { canAccessAdminPage } from "@shared/adminPageAccess";
import { allowedAdminDestination } from "./adminDestination";
import { getSafePublicBackPath } from "./authBackNavigation";
import { partnerLanding, partnerPathAllowed } from "@shared/partnerAccess";

export type DashboardIdentity = {
  roles?: Array<{ role: string; isActive?: boolean }>;
  platformRoles?: string[];
  effectivePermissions?: string[];
};
export function roleDashboard(user: DashboardIdentity): string {
  const roles = user.roles?.filter(role => role.isActive !== false).map(role => role.role) || [];
  if (roles.includes("admin") || user.platformRoles?.length) {
    const permissions = user.effectivePermissions || [];
    // Root is a recovery entry when there are no permitted pages, not a grant.
    return allowedAdminDestination(permissions) || "/admin/dashboard";
  }
  if (roles.includes("mover")) return "/mover/dashboard";
  return roles.includes("client") ? "/dashboard" : "/";
}

/** Existing access is independent of an invitation. Legacy role labels alone
 * must not turn the generic admin fallback into a usable workspace. */
export function currentStaffWorkspace(user: DashboardIdentity): string | null {
  const destination = roleDashboard(user);
  return destination.startsWith("/admin/") &&
    canAccessAdminPage(destination, user.effectivePermissions || []) ? destination : null;
}

function parsedRequested(requested: string | null) {
  if (!requested || !requested.startsWith("/") || requested.startsWith("//") || requested.includes("\\")) return null;
  try {
    const url = new URL(requested, "https://app.invalid");
    if (url.origin !== "https://app.invalid") return null;
    return { url, path: url.pathname.replace(/\/+$/, "") || "/" };
  } catch {
    return null;
  }
}

export function isPartnerInvitationReturn(requested: string | null) {
  const parsed = parsedRequested(requested);
  return !!parsed && /^\/mover\/invitations\/[A-Za-z0-9_-]{1,512}$/.test(parsed.path);
}

export function isExplicitNonPartnerReturn(user: DashboardIdentity, requested: string | null) {
  const parsed = parsedRequested(requested);
  if (!parsed || parsed.path === "/" || parsed.path === "/auth/continue") return false;
  if (parsed.path === "/admin-invitation" || parsed.path === "/staff-access") return false;
  if (parsed.path.startsWith("/mover/dashboard") || isPartnerInvitationReturn(requested)) return false;
  const roles = user.roles?.filter(role => role.isActive !== false).map(role => role.role) || [];
  if (parsed.path === "/dashboard") return roles.includes("client");
  if (parsed.path.startsWith("/dashboard/")) return roles.includes("client");
  return !!getSafePublicBackPath(requested!, "https://app.invalid");
}

export type PartnerMembershipLandingResponse = {
  activeCompanyId?: string | null;
  companies?: Array<{ company: { id: string }; membership: { role: string; status: string } }>;
};

export function partnerMembershipLanding(response: PartnerMembershipLandingResponse): string | null {
  const companies = response.companies || [];
  const active = companies.find(item => item.company.id === response.activeCompanyId && item.membership.status === "active");
  if (active) return partnerLanding(active.membership.role);
  // No active selection is not permission to choose the first company.
  return companies.some(item => item.membership.status === "active") ? "/mover/dashboard" : null;
}

/** Return paths are navigation hints, never authentication or authorization. */
export function postSignInPath(user: DashboardIdentity, requested: string | null, partnerRole?: string): string {
  const fallback = roleDashboard(user);
  const parsed = parsedRequested(requested);
  if (!parsed) return fallback;
  const { path } = parsed;
  const requestedPath = requested!;
  if (path === "/mover/onboarding") return requestedPath;
  const roles = user.roles?.filter(role => role.isActive !== false).map(role => role.role) || [];
  if (["/", "/dashboard", "/auth/continue"].includes(path)) return fallback;
  if (isPartnerInvitationReturn(requested)) return requestedPath;
  if (path === "/admin-invitation") return requestedPath;
  if (path === "/staff-access") return fallback.startsWith("/admin/") ? fallback : requestedPath;
  if (path.startsWith("/admin/dashboard") && fallback.startsWith("/admin/") &&
      canAccessAdminPage(path, user.effectivePermissions || [])) return requestedPath;
  if (path.startsWith("/dashboard/") && roles.includes("client")) return requestedPath;
  if (path === "/mover/dashboard" || path.startsWith("/mover/dashboard/")) {
    const allowed = partnerRole !== undefined
      ? partnerPathAllowed(partnerRole, path)
      : roles.includes("mover");
    if (allowed) return requestedPath;
  }
  const safePublicPath = getSafePublicBackPath(requestedPath, "https://app.invalid");
  if (safePublicPath) return safePublicPath;
  return fallback;
}
