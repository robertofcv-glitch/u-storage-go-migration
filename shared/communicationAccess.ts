import { hasPlatformPermission } from "./platformAdmin";

export const COMMUNICATION_SETTINGS_ROUTE = "/admin/dashboard/communication-settings";
export const COMMUNICATION_SETTINGS_PERMISSION = "module:communication_settings";

export function canReadCommunicationContent(permissions: string[]): boolean {
  return hasPlatformPermission(permissions, "module:communications")
    || hasPlatformPermission(permissions, "module:communications_content");
}

export function canReadCommunicationInbox(permissions: string[]): boolean {
  return hasPlatformPermission(permissions, "module:communications")
    || hasPlatformPermission(permissions, "module:communications_inbox");
}

export function canManageCommunicationSettings(permissions: string[]): boolean {
  return hasPlatformPermission(permissions, COMMUNICATION_SETTINGS_PERMISSION);
}

/** Old connection bookmarks must reach the settings guard, not the content guard. */
export function isLegacyCommunicationSettingsLink(search: string, hash = ""): boolean {
  const params = new URLSearchParams(search);
  return ["connection", "settings", "configuration"].includes(params.get("tab") || "")
    || ["#connection", "#settings", "#configuration"].includes(hash);
}
