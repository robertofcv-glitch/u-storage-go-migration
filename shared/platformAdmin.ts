import { SECTION_POLICY_KEYS, hasSectionPermission, materializeSectionPermissions, sectionPolicyDowngraded } from "./sectionPermissions";

export const PLATFORM_ADMIN_ROLES = {
  SUPER_ADMIN: "super_admin",
  OPERATIONS: "operations",
  COMMERCIAL: "commercial",
  ACCOUNTING: "accounting",
  CUSTOMER_SERVICE: "customer_service",
  VENTAS: "ventas",
} as const;

export type PlatformAdminRole = typeof PLATFORM_ADMIN_ROLES[keyof typeof PLATFORM_ADMIN_ROLES];

export const PLATFORM_ADMIN_ROLE_VALUES = Object.values(PLATFORM_ADMIN_ROLES);

/** Localize only the exact canonical identity, never names or custom slugs. */
export function platformRoleLabel(role: { slug: string; name?: string }, language: string): string {
  return role.slug === PLATFORM_ADMIN_ROLES.OPERATIONS && (!role.name || ["operations", "Operations", "Operaciones"].includes(role.name))
    ? language.startsWith("es") ? "Operaciones" : "Operations"
    : role.name || role.slug;
}

export const ADMIN_MODULE_PERMISSIONS = {
  DASHBOARD: "module:dashboard",
  ANALYTICS: "module:analytics",
  QUOTES: "module:quotes",
  RATINGS: "module:ratings",
  ACTIVITY: "module:activity",
  COMMUNICATIONS: "module:communications",
  COMMUNICATIONS_CONTENT: "module:communications_content",
  COMMUNICATIONS_INBOX: "module:communications_inbox",
  COMMUNICATION_SETTINGS: "module:communication_settings",
  WHATSAPP: "module:whatsapp",
  AI_AGENT: "module:ai_agent",
  INVENTORY: "module:inventory",
  PRICING: "module:pricing",
  USTORAGE: "module:ustorage",
  PAYMENTS: "module:payments",
  DATABASE: "module:database",
  MARKETING: "module:marketing",
  USERS: "module:users",
  SETTINGS: "module:settings",
  COMPANIES: "module:companies",
  ROLE_MANAGEMENT: "module:role_management",
} as const;
export const PLATFORM_CAPABILITIES = {
  // Explicit bounded intake action; never inferred from Sales viewing or a name.
  ASSISTED_QUOTES: "capability:quotes:assisted",
  SERVICE_READ: "capability:services:read",
  SERVICE_OPERATIONS_PREPARE: "capability:services:operations_prepare",
  SERVICE_OPERATIONS_EXECUTE: "capability:services:operations_execute",
  SERVICE_CX_PREPARE: "capability:services:cx_prepare",
  SERVICE_CX_CLOSE: "capability:services:cx_close",
  MOVER_LIFECYCLE_MANAGE: "capability:movers:lifecycle_manage",
  QUOTE_FINANCE: "capability:quotes:finance",
  QUOTE_SUPERVISE: "capability:quotes:supervise",
} as const;
export const SERVICE_CAPABILITIES = Object.values(PLATFORM_CAPABILITIES).filter(key => key.startsWith("capability:services:"));

/** Quote readers retain historical read access, never inferred service writes. */
export function canReadServices(permissions: readonly string[]): boolean {
  return permissions.includes("*") || permissions.includes(ADMIN_MODULE_PERMISSIONS.QUOTES)
    || SERVICE_CAPABILITIES.some(key => permissions.includes(key));
}

export function isAssistedQuotesRole(slug: string | null): boolean {
  return slug === PLATFORM_ADMIN_ROLES.VENTAS || slug === PLATFORM_ADMIN_ROLES.COMMERCIAL;
}

const ALL_MODULES = Object.values(ADMIN_MODULE_PERMISSIONS);
/** Independent role-owned commands. A module grants viewing, not management.
 * These keys are persisted alongside modules, never inferred from a role name. */
export const PLATFORM_MANAGEMENT_PERMISSIONS = {
  canManageUsers: "action:users:manage",
  canManageMovers: "action:companies:manage",
  canManageQuotes: "action:quotes:manage",
  canManageSettings: "action:settings:manage",
  canAccessDatabase: "action:database:manage",
  canManagePayments: "action:payments:manage",
  canManageCommunications: "action:communications:manage",
  canManageAdmins: "action:staff:manage",
} as const;
export const PLATFORM_MANAGEMENT_MODULES: Record<string, string> = {
  ...Object.fromEntries(ALL_MODULES.filter(module => module !== "module:role_management")
    .map(module => [`action:${module.slice("module:".length)}:manage`, module])),
  "action:users:manage": "module:users",
  "action:companies:manage": "module:companies",
  "action:quotes:manage": "module:quotes",
  "action:settings:manage": "module:settings",
  "action:database:manage": "module:database",
  "action:payments:manage": "module:payments",
  "action:communications:manage": "module:communications",
};
export function hasPlatformManagement(permissions: readonly string[], action: string): boolean {
  if (permissions.includes("*")) return true;
  const module = PLATFORM_MANAGEMENT_MODULES[action];
  // Staff allocation remains protected canonical Super Admin administration.
  return !!module && permissions.includes(module) && permissions.includes(action);
}
export const PLATFORM_ADMIN_ALL_PERMISSIONS: string[] = [...ALL_MODULES, ...SECTION_POLICY_KEYS, ...SERVICE_CAPABILITIES,
  PLATFORM_CAPABILITIES.ASSISTED_QUOTES, PLATFORM_CAPABILITIES.MOVER_LIFECYCLE_MANAGE, PLATFORM_CAPABILITIES.QUOTE_FINANCE,
  PLATFORM_CAPABILITIES.QUOTE_SUPERVISE, ...new Set([
    ...Object.keys(PLATFORM_MANAGEMENT_MODULES), ...Object.values(PLATFORM_MANAGEMENT_PERMISSIONS)])];

export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformAdminRole, string[]> = {
  super_admin: ["*"],
  operations: [
    PLATFORM_CAPABILITIES.SERVICE_READ,
    PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_PREPARE, PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_EXECUTE,
    ADMIN_MODULE_PERMISSIONS.DASHBOARD, ADMIN_MODULE_PERMISSIONS.ANALYTICS,
    ADMIN_MODULE_PERMISSIONS.QUOTES, ADMIN_MODULE_PERMISSIONS.RATINGS,
    ADMIN_MODULE_PERMISSIONS.ACTIVITY, ADMIN_MODULE_PERMISSIONS.COMMUNICATIONS,
    ADMIN_MODULE_PERMISSIONS.WHATSAPP, ADMIN_MODULE_PERMISSIONS.AI_AGENT,
    ADMIN_MODULE_PERMISSIONS.INVENTORY, ADMIN_MODULE_PERMISSIONS.USTORAGE,
    ADMIN_MODULE_PERMISSIONS.USERS, ADMIN_MODULE_PERMISSIONS.COMPANIES,
  ],
  commercial: [
    ADMIN_MODULE_PERMISSIONS.DASHBOARD, ADMIN_MODULE_PERMISSIONS.ANALYTICS,
    ADMIN_MODULE_PERMISSIONS.QUOTES, ADMIN_MODULE_PERMISSIONS.RATINGS,
    ADMIN_MODULE_PERMISSIONS.PRICING, ADMIN_MODULE_PERMISSIONS.MARKETING,
    ADMIN_MODULE_PERMISSIONS.COMMUNICATIONS,
  ],
  accounting: [
    ADMIN_MODULE_PERMISSIONS.DASHBOARD, ADMIN_MODULE_PERMISSIONS.ANALYTICS,
    ADMIN_MODULE_PERMISSIONS.QUOTES, ADMIN_MODULE_PERMISSIONS.PRICING,
    ADMIN_MODULE_PERMISSIONS.PAYMENTS,
  ],
  customer_service: [
    PLATFORM_CAPABILITIES.SERVICE_READ,
    PLATFORM_CAPABILITIES.SERVICE_CX_PREPARE, PLATFORM_CAPABILITIES.SERVICE_CX_CLOSE,
    ADMIN_MODULE_PERMISSIONS.DASHBOARD, ADMIN_MODULE_PERMISSIONS.QUOTES,
    ADMIN_MODULE_PERMISSIONS.RATINGS, ADMIN_MODULE_PERMISSIONS.COMMUNICATIONS,
    ADMIN_MODULE_PERMISSIONS.WHATSAPP, ADMIN_MODULE_PERMISSIONS.USERS,
  ],
  ventas: [
    ADMIN_MODULE_PERMISSIONS.QUOTES,
  ],
};

export function permissionsForPlatformRoles(roles: string[]): string[] {
  if (roles.includes(PLATFORM_ADMIN_ROLES.SUPER_ADMIN)) return ["*"];
  return Array.from(new Set(roles.flatMap((role) =>
    PLATFORM_ADMIN_ROLE_VALUES.includes(role as PlatformAdminRole)
      ? PLATFORM_ROLE_PERMISSIONS[role as PlatformAdminRole]
      : []
  )));
}

export function hasPlatformPermission(permissions: readonly string[], permission: string) {
  return hasSectionPermission(permissions, permission);
}
export function canCaptureAssistedQuotes(permissions: readonly string[]): boolean {
  return permissions.includes("*") || permissions.includes(ADMIN_MODULE_PERMISSIONS.QUOTES)
    && permissions.includes(PLATFORM_CAPABILITIES.ASSISTED_QUOTES);
}
/** Current role grants plus immutable creator evidence, never follow-up owner. */
export function canContinueAssistedQuote(permissions: string[], actorId: string | undefined,
  quote: { quoteOrigin?: string | null; createdByAdminId?: string | null }): boolean {
  return !!actorId && (hasPlatformManagement(permissions, "action:quotes:manage") ||
    canCaptureAssistedQuotes(permissions) && quote.quoteOrigin === "assisted" &&
    quote.createdByAdminId === actorId);
}

export const PLATFORM_ADMIN_ALL_MODULES = ALL_MODULES;

export const PLATFORM_ADMIN_PROTECTED_MODULES = [
  ADMIN_MODULE_PERMISSIONS.DATABASE,
  ADMIN_MODULE_PERMISSIONS.SETTINGS,
  ADMIN_MODULE_PERMISSIONS.ROLE_MANAGEMENT,
] as const;

export type PlatformRoleModuleValidation =
  | { valid: true; modules: string[] }
  | { valid: false; message: string };

export function validatePlatformRoleModules(
  value: unknown,
  options: {
    superAdmin?: boolean;
    // Trusted stored state, never the request's editable slug or modules.
    existingRole?: { slug: string; modules: readonly string[] };
  } = {},
): PlatformRoleModuleValidation {
  if (!Array.isArray(value) || value.some((module) => typeof module !== "string")) {
    return { valid: false, message: "Modules must be an array of recognized module keys" };
  }
  const modules = Array.from(new Set(value));
  if (options.superAdmin) {
    return modules.length === 1 && modules[0] === "*"
      ? { valid: true, modules }
      : { valid: false, message: "Super admin must retain unrestricted access" };
  }
  if (modules.includes("*")) {
    return { valid: false, message: "Unrestricted access is reserved for Super Admin" };
  }
  if (modules.includes(PLATFORM_MANAGEMENT_PERMISSIONS.canManageAdmins)) {
    return { valid: false, message: "Staff allocation is reserved for canonical Super Admin" };
  }
  if (modules.includes(ADMIN_MODULE_PERMISSIONS.ROLE_MANAGEMENT) &&
      !(options.existingRole?.slug === "legacy_admin" &&
        options.existingRole.modules.includes(ADMIN_MODULE_PERMISSIONS.ROLE_MANAGEMENT))) {
    return { valid: false, message: "Role management access is reserved for Super Admin" };
  }
  if (modules.some(module => !PLATFORM_ADMIN_ALL_PERMISSIONS.includes(module))) {
    return { valid: false, message: "Invalid module selection" };
  }
  if (options.existingRole && sectionPolicyDowngraded(options.existingRole.modules, modules))
    return { valid: false, message: "Reload the role and preserve its explicit section permissions." };
  return { valid: true, modules: modules.some(key => SECTION_POLICY_KEYS.includes(key))
    ? materializeSectionPermissions(modules) : modules };
}