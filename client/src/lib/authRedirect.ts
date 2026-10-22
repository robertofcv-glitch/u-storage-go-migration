import { ADMIN_PAGE_MODULES, canAccessAdminPage } from "@shared/adminPageAccess";

export type DashboardIdentity = {
  roles?: Array<{ role: string; isActive?: boolean }>;
  platformRoles?: string[];
  effectivePermissions?: string[];
};
export function roleDashboard(user: DashboardIdentity): string {
  const roles = user.roles?.filter(role => role.isActive !== false).map(role => role.role) || [];
  if (roles.includes("admin") || user.platformRoles?.length) {
    const permissions = user.effectivePermissions || [];
    return ["/admin/dashboard", "/admin/dashboard/quotes", ...ADMIN_PAGE_MODULES.map(([path]) => path)]
      .find(path => canAccessAdminPage(path, permissions)) || "/admin/dashboard";
  }
  if (roles.includes("mover")) return "/mover/dashboard";
  return roles.includes("client") ? "/dashboard" : "/";
}
/** Return paths are navigation hints, never authentication or authorization. */
export function postSignInPath(user: DashboardIdentity, requested: string | null): string {
  const fallback = roleDashboard(user);
  if (!requested || !requested.startsWith("/") || requested.startsWith("//") || requested.includes("\\")) return fallback;
  const url = new URL(requested, "https://app.invalid");
  if (url.origin !== "https://app.invalid") return fallback;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const roles = user.roles?.filter(role => role.isActive !== false).map(role => role.role) || [];
  if (["/", "/dashboard", "/auth/continue"].includes(path)) return fallback;
  if (path === "/admin-invitation") return requested;
  if (path === "/staff-access") return fallback.startsWith("/admin/") ? fallback : requested;
  if (path.startsWith("/admin/dashboard") && fallback.startsWith("/admin/") &&
      canAccessAdminPage(path, user.effectivePermissions || [])) return requested;
  if (path.startsWith("/dashboard/") && roles.includes("client")) return requested;
  if ((path === "/mover/dashboard" || path.startsWith("/mover/dashboard/")) && roles.includes("mover")) return requested;
  return fallback;
}
