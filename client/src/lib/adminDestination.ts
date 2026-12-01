import { canAccessAdminPage, canSeeAdminLink } from "@shared/adminPageAccess";
import { adminSidebarLinks } from "./adminSidebar";

/** Navigation hints only; the route guard still verifies the current identity.
 * Keep the established Overview → Quotes entry preference, then sidebar order.
 * No root fallback: a selected role can legitimately have no usable page.
 */
export function allowedAdminDestination(permissions: string[], rejectedLocation?: string): string | null {
  const rejectedPath = rejectedLocation?.split(/[?#]/)[0].replace(/\/+$/, "");
  const candidates = [
    ...["/admin/dashboard", "/admin/dashboard/quotes"]
      .flatMap(href => adminSidebarLinks.filter(link => link.href === href)),
    ...adminSidebarLinks,
  ];
  return candidates.find(link => link.href !== "/admin/dashboard/claude-connections" && link.href !== rejectedPath &&
    canSeeAdminLink(link, permissions) && canAccessAdminPage(link.href, permissions))?.href ?? null;
}
