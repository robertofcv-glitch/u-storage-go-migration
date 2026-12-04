export const ADMIN_WORKSPACE_DEFINITIONS = [
  { key: "admin-overview", label: { en: "Overview", es: "Resumen" }, routes: ["/admin/dashboard", "/admin/dashboard/analytics", "/admin/dashboard/activity"] },
  { key: "admin-sales", label: { en: "Sales", es: "Ventas" }, routes: ["/admin/dashboard/commercial-overview", "/admin/dashboard/assisted-sales", "/admin/dashboard/quotes", "/admin/dashboard/quote-stages"] },
  { key: "admin-operations", label: { en: "Operations", es: "Operaciones" }, routes: ["/admin/dashboard/service-overview", "/admin/dashboard/services", "/admin/dashboard/service-stages", "/admin/dashboard/partner-documents", "/admin/dashboard/partners", "/admin/dashboard/inventory", "/admin/dashboard/ustorage", "/admin/dashboard/pricing"] },
  { key: "admin-customer-care", label: { en: "Customer Care", es: "Atención al cliente" }, routes: ["/admin/dashboard/service-overview", "/admin/dashboard/services", "/admin/dashboard/service-stages", "/admin/dashboard/service-surveys", "/admin/dashboard/ratings", "/admin/dashboard/inbox", "/admin/dashboard/whatsapp-inbox/legacy", "/admin/dashboard/communications", "/admin/dashboard/ai-agent"] },
  { key: "admin-growth", label: { en: "Marketing", es: "Marketing" }, routes: ["/admin/dashboard/seo-marketing", "/admin/dashboard/website-analytics", "/admin/dashboard/campaign-links", "/admin/dashboard/blog"] },
  { key: "admin-finance", label: { en: "Finance", es: "Finanzas" }, routes: ["/admin/dashboard/payments", "/admin/dashboard/ancillary-services"] },
  { key: "admin-organization", label: { en: "Organization", es: "Organización" }, routes: ["/admin/dashboard/usuarios", "/admin/dashboard/roles"] },
  { key: "admin-system", label: { en: "System", es: "Sistema" }, routes: ["/admin/dashboard/database", "/admin/dashboard/settings", "/admin/dashboard/communication-settings", "/admin/dashboard/claude-connections"] },
] as const;

export type AdminWorkspaceKey = typeof ADMIN_WORKSPACE_DEFINITIONS[number]["key"];
export const SHARED_SERVICE_ROUTE = "/admin/dashboard/services";
export const SHARED_SERVICE_DESTINATIONS = [
  "/admin/dashboard/service-overview", SHARED_SERVICE_ROUTE, "/admin/dashboard/service-stages",
] as const;
export function isSharedServiceDestination(href: string): boolean {
  return (SHARED_SERVICE_DESTINATIONS as readonly string[]).includes(href.split("?")[0]);
}
export function isServiceWorkspaceRoute(href: string): boolean {
  const path = href.split("?")[0];
  return isSharedServiceDestination(path) || path.startsWith(`${SHARED_SERVICE_ROUTE}/`);
}
export const SERVICE_WORKSPACES = ["admin-operations", "admin-customer-care"] as const;
export function serviceWorkspaceHref(href: string, workspace?: string | null): string {
  const [path, search] = href.split("?");
  const params = new URLSearchParams(search);
  params.set("workspace", workspace === "admin-customer-care" ? workspace : "admin-operations");
  return `${path}?${params}`;
}

/** A move lives in Operations/CX; remember a quote's distinct return workspace. */
export function quoteMoveHref(serviceId: string, quoteWorkspace?: string | null): string {
  const href = serviceWorkspaceHref(`/admin/dashboard/services/${serviceId}`, quoteWorkspace);
  const valid = ADMIN_WORKSPACE_DEFINITIONS.some(item => item.key === quoteWorkspace);
  return valid && !SERVICE_WORKSPACES.includes(quoteWorkspace as typeof SERVICE_WORKSPACES[number])
    ? `${href}&quoteWorkspace=${encodeURIComponent(quoteWorkspace!)}` : href;
}
export function originatingQuoteHref(quoteId: string, serviceWorkspace?: string | null, quoteWorkspace?: string | null): string {
  const valid = ADMIN_WORKSPACE_DEFINITIONS.some(item => item.key === quoteWorkspace);
  return valid ? `/admin/dashboard/quotes/${quoteId}?workspace=${encodeURIComponent(quoteWorkspace!)}`
    : serviceWorkspaceHref(`/admin/dashboard/quotes/${quoteId}`, serviceWorkspace);
}

export interface AdminWorkspaceLayoutItem {
  href: string;
  workspaceKey: AdminWorkspaceKey;
  position: number;
}

export const DEFAULT_ADMIN_WORKSPACE_LAYOUT: AdminWorkspaceLayoutItem[] =
  ADMIN_WORKSPACE_DEFINITIONS.flatMap((workspace) =>
    workspace.routes.map((href, position) => ({ href, workspaceKey: workspace.key, position })),
  );

export function reconcileAdminWorkspaceLayout(
  savedLayout: readonly { href: string; workspaceKey: string; position: number }[],
): AdminWorkspaceLayoutItem[] {
  if (!savedLayout.length) return DEFAULT_ADMIN_WORKSPACE_LAYOUT;

  const validRoutes = new Set(DEFAULT_ADMIN_WORKSPACE_LAYOUT.map((item) => item.href));
  const seenRoutes = new Set<string>();
  const grouped = new Map<AdminWorkspaceKey, AdminWorkspaceLayoutItem[]>(
    ADMIN_WORKSPACE_DEFINITIONS.map((workspace) => [workspace.key, []]),
  );

  for (const savedItem of [...savedLayout].sort((a, b) => a.position - b.position)) {
    // Retain the user's chosen workspace and order for legacy partner links.
    const item = { ...savedItem, href: savedItem.href === "/admin/dashboard/movers" ? "/admin/dashboard/partners"
      : savedItem.href === "/admin/dashboard/whatsapp-inbox" ? "/admin/dashboard/inbox" : savedItem.href };
    const workspace = ADMIN_WORKSPACE_DEFINITIONS.find(workspace => workspace.key === item.workspaceKey);
    // Each Services page has two required memberships; other routes are singletons.
    const identity = isSharedServiceDestination(item.href) ? `${item.workspaceKey}:${item.href}` : item.href;
    if (
      !validRoutes.has(item.href)
      || !workspace
      || (isSharedServiceDestination(item.href) && !(SERVICE_WORKSPACES as readonly string[]).includes(item.workspaceKey))
      || seenRoutes.has(identity)
    ) continue;
    grouped.get(workspace.key)!.push({ ...item, workspaceKey: workspace.key });
    seenRoutes.add(identity);
  }

  // Expand each legacy Services membership in place without losing saved order.
  for (const workspaceKey of SERVICE_WORKSPACES) {
    const items = grouped.get(workspaceKey)!;
    for (const [href, after] of [
      ["/admin/dashboard/service-overview", false],
      ["/admin/dashboard/service-stages", true],
    ] as const) {
      const identity = `${workspaceKey}:${href}`;
      const index = items.findIndex(item => item.href === SHARED_SERVICE_ROUTE);
      if (index < 0 || seenRoutes.has(identity)) continue;
      items.splice(index + (after ? 1 : 0), 0, { href, workspaceKey, position: 0 });
      seenRoutes.add(identity);
    }
  }

  // Expand legacy quote navigation in place, including a customized workspace.
  // Explicit placements of the new pages still belong to the saved layout.
  for (const [workspaceKey, items] of grouped) {
    const quoteIndex = items.findIndex(item => item.href === "/admin/dashboard/quotes");
    if (quoteIndex < 0) continue;
    for (const [href, after] of [
      ["/admin/dashboard/assisted-sales", false],
      ["/admin/dashboard/quote-stages", true],
    ] as const) {
      if (seenRoutes.has(href)) continue;
      const index = items.findIndex(item => item.href === "/admin/dashboard/quotes");
      items.splice(index + (after ? 1 : 0), 0, { href, workspaceKey, position: 0 });
      seenRoutes.add(href);
    }
  }

  // New overview precedes existing Sales work, including legacy custom groups.
  // Do not overwrite an explicitly saved placement.
  const overview = "/admin/dashboard/commercial-overview";
  if (!seenRoutes.has(overview)) {
    for (const [workspaceKey, items] of grouped) {
      const index = items.findIndex(item => ["/admin/dashboard/assisted-sales", "/admin/dashboard/quotes"].includes(item.href));
      if (index < 0) continue;
      items.splice(index, 0, { href: overview, workspaceKey, position: 0 });
      seenRoutes.add(overview);
      break;
    }
  }

  for (const item of DEFAULT_ADMIN_WORKSPACE_LAYOUT) {
    const identity = isSharedServiceDestination(item.href) ? `${item.workspaceKey}:${item.href}` : item.href;
    if (seenRoutes.has(identity)) continue;
    const workspaceItems = grouped.get(item.workspaceKey)!;
    workspaceItems.splice(Math.min(item.position, workspaceItems.length), 0, item);
    seenRoutes.add(identity);
  }

  return ADMIN_WORKSPACE_DEFINITIONS.flatMap((workspace) =>
    grouped.get(workspace.key)!.map((item, position) => ({
      href: item.href,
      workspaceKey: workspace.key,
      position,
    })),
  );
}