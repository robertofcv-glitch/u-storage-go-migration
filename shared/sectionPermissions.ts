/**
 * Reviewed section splits use the existing stored role-permission list.
 * The marker distinguishes legacy inheritance from deliberate child revocation.
 * Never put action/capability grants in this registry.
 */
export const SALES_SECTIONS = {
  overview: "section:sales:overview",
  assisted: "section:sales:assisted",
  quotes: "section:sales:quotes",
  stages: "section:sales:stages",
} as const;
export const SECTION_SPLITS = [{
  parent: "module:quotes",
  marker: "policy:split:quotes:v1",
  children: Object.values(SALES_SECTIONS),
}] as const;
export const SECTION_POLICY_KEYS: string[] = SECTION_SPLITS.flatMap(split => [split.marker, ...split.children]);

export function hasSectionPermission(permissions: readonly string[], permission: string): boolean {
  if (permissions.includes("*")) return true;
  const split = SECTION_SPLITS.find(group => group.children.some(child => child === permission));
  if (!split) return permissions.includes(permission);
  return permissions.includes(split.parent) && (permissions.includes(permission) ||
    !permissions.includes(split.marker) && !split.children.some(child => permissions.includes(child)));
}

/** Materialize inheritance once when an authorized reviewer edits/saves a role. */
export function materializeSectionPermissions(permissions: readonly string[]): string[] {
  if (permissions.includes("*")) return [...permissions];
  const next = new Set(permissions);
  for (const split of SECTION_SPLITS) {
    const explicitChildren = split.children.some(child => next.has(child));
    if (!next.has(split.marker) && next.has(split.parent) && !explicitChildren)
      split.children.forEach(child => next.add(child));
    if (next.has(split.parent) || explicitChildren) next.add(split.marker);
    if (explicitChildren) next.add(split.parent);
  }
  return [...next];
}

/** Feed the existing SQL policy lease the actual stored inheritance evidence. */
export function sectionPermissionEvidence(permissions: readonly string[], permission: string): string {
  const split = SECTION_SPLITS.find(group => group.children.some(child => child === permission));
  return split && !permissions.includes(permission) && hasSectionPermission(permissions, permission)
    ? split.parent : permission;
}

export function sectionPolicyDowngraded(before: readonly string[], after: readonly string[]): boolean {
  return SECTION_SPLITS.some(split => before.includes(split.marker) && !after.includes(split.marker) &&
    (after.includes(split.parent) || split.children.some(child => after.includes(child))));
}

/** Copy only source Sales viewing/capture/management. Preserve all target duties. */
export function addCommercialSalesAccess(target: readonly string[], source: readonly string[]): string[] {
  const allowed = new Set<string>(["module:quotes", ...SECTION_POLICY_KEYS,
    "capability:quotes:assisted", "action:quotes:manage"]);
  if (!source.includes("module:quotes")) return materializeSectionPermissions(target);
  return [...new Set([...materializeSectionPermissions(target),
    ...materializeSectionPermissions(source).filter(key => allowed.has(key))])];
}

export function salesSectionForPage(location: string): string | undefined {
  const path = location.split("?")[0].replace(/\/+$/, "");
  if (path === "/admin/dashboard/commercial-overview") return SALES_SECTIONS.overview;
  if (path === "/admin/dashboard/assisted-sales" || path.startsWith("/admin/dashboard/quotes/assisted"))
    return SALES_SECTIONS.assisted;
  if (path === "/admin/dashboard/quote-stages") return SALES_SECTIONS.stages;
  if (path === "/admin/dashboard/quotes" || path.startsWith("/admin/dashboard/quotes/")) return SALES_SECTIONS.quotes;
}

/** Shared lookup data stays shared; page-specific APIs enforce the same grants. */
export function salesSectionForApi(url: string): string | undefined {
  const path = url.split("?")[0].replace(/\/+$/, "");
  if (/^\/api\/admin\/quotes\/(?:my-sales-results|sales-results|lead-generator-report)(?:\/|$)/.test(path))
    return SALES_SECTIONS.overview;
  if (/^\/api\/admin\/(?:assisted-quotes|quotes\/assisted)(?:\/|$)/.test(path)) return SALES_SECTIONS.assisted;
  if (/^\/api\/admin\/quote-workflow-statuses(?:\/|$)/.test(path)) return SALES_SECTIONS.stages;
  if (/^\/api\/admin\/quotes\/(?:eligible-owners|team-members)(?:\/|$)/.test(path)) return undefined;
  if (/^\/api\/admin\/quotes(?:\/|$)/.test(path)) return SALES_SECTIONS.quotes;
}
