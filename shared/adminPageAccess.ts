import { canReadServices, hasPlatformPermission, hasPlatformManagement, PLATFORM_CAPABILITIES } from "./platformAdmin";
import { canManageCommunicationSettings, canReadCommunicationContent, canReadCommunicationInbox } from "./communicationAccess";
import { salesSectionForPage } from "./sectionPermissions";
import { isServiceWorkspaceRoute } from "./adminWorkspaces";

// Most specific pages first. Unknown administration pages fail closed.
export const ADMIN_PAGE_MODULES: Array<[string, string[]]> = [
  ["/admin/dashboard/inbox", ["module:communications_inbox"]],
  ["/admin/dashboard/whatsapp-inbox/legacy", ["module:whatsapp"]],
  ["/admin/dashboard/communication-settings", ["module:communication_settings"]],
  ["/admin/dashboard/commercial-overview", ["module:quotes"]],
  ["/admin/dashboard/assisted-sales", ["module:quotes"]],
  ["/admin/dashboard/quote-stages", ["module:quotes"]],
  ["/admin/dashboard/quotes/assisted", ["module:quotes", PLATFORM_CAPABILITIES.ASSISTED_QUOTES]],
  ["/admin/dashboard/roles", ["*"]],
  ...Object.entries({
    "whatsapp-inbox": "whatsapp", communications: "communications",
    "seo-marketing": "marketing", "website-analytics": "marketing", "campaign-links": "marketing", usuarios: "users", roles: "role_management",
    users: "users", movers: "companies", companies: "companies", admins: "users",
    "workflow-statuses": "settings", analytics: "analytics", quotes: "quotes",
    services: "quotes", "partner-documents": "companies", ratings: "ratings", activity: "activity", "ai-agent": "ai_agent",
    inventory: "inventory", pricing: "pricing", ustorage: "ustorage", partners: "companies",
    payments: "payments", "ancillary-services": "settings", database: "database", blog: "marketing", settings: "settings",
  }).map(([page, module]): [string, string[]] => [`/admin/dashboard/${page}`, [`module:${module}`]]),
];

export function canAccessAdminPage(location: string, permissions: string[]): boolean {
  const path = location.split("?")[0].replace(/\/+$/, "");
  // Personal connection metadata never grants business-record access.
  if (path === "/admin/dashboard/claude-connections") return true;
  if (path === "/admin/dashboard/service-surveys") return permissions.includes("*") ||
    hasPlatformPermission(permissions, "module:ratings") && hasPlatformManagement(permissions, "action:ratings:manage");
  const salesSection = salesSectionForPage(path);
  if (salesSection && !hasPlatformPermission(permissions, salesSection)) return false;
  if (path === "/admin/dashboard/inbox") return canReadCommunicationInbox(permissions);
  if (path === "/admin/dashboard/whatsapp-inbox/legacy") return hasPlatformPermission(permissions, "module:whatsapp");
  if (path === "/admin/dashboard/whatsapp-inbox") {
    return canReadCommunicationInbox(permissions) || hasPlatformPermission(permissions, "module:whatsapp");
  }
  if (isServiceWorkspaceRoute(path)) return canReadServices(permissions);
  if (path === "/admin/dashboard") return hasPlatformPermission(permissions, "module:dashboard");
  if (path.startsWith("/admin/dashboard/quotes/assisted/"))
    return hasPlatformPermission(permissions, "module:quotes") &&
      (hasPlatformPermission(permissions, PLATFORM_CAPABILITIES.ASSISTED_QUOTES) ||
        hasPlatformManagement(permissions, "action:quotes:manage"));
  if (path === "/admin/dashboard/communications") return canReadCommunicationContent(permissions) || canReadCommunicationInbox(permissions);
  if (path === "/admin/dashboard/usuarios") {
    return hasPlatformPermission(permissions, "module:users") || hasPlatformPermission(permissions, "module:companies");
  }
  const policy = ADMIN_PAGE_MODULES.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  return !!policy && policy[1].every(module => hasPlatformPermission(permissions, module));
}

export function canSeeAdminLink(link: { href?: string; permission?: string; relatedPermissions?: string[] }, permissions: string[]) {
  const salesSection = link.href && salesSectionForPage(link.href);
  if (salesSection && !hasPlatformPermission(permissions, salesSection)) return false;
  if (link.href?.split("?")[0] === "/admin/dashboard/service-surveys")
    return permissions.includes("*") || hasPlatformPermission(permissions, "module:ratings") &&
      hasPlatformManagement(permissions, "action:ratings:manage");
  if (link.permission === "module:communication_settings") return canManageCommunicationSettings(permissions);
  if (link.permission === PLATFORM_CAPABILITIES.SERVICE_READ) return canReadServices(permissions);
  if (link.permission === "module:role_management") return permissions.includes("*");
  return !link.permission || [link.permission, ...(link.relatedPermissions || [])].some(module => hasPlatformPermission(permissions, module));
}
