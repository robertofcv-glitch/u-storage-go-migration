import { apiRequest } from "./queryClient";

// Memory only. Scrub the capability before React mounts Clerk or any analytics.
let pendingToken: string | null = null;
let retryToken: string | null = null;
let preparing: Promise<void> | null = null;
export const PLATFORM_INVITATION_RETURN = "/admin-invitation";
export function rememberPlatformInvitationReturn() {
  try { window.sessionStorage.setItem("launch_return_to", PLATFORM_INVITATION_RETURN); } catch { /* Navigation hint only. */ }
}
export function hasPlatformInvitationReturn() {
  if (new URLSearchParams(window.location.search).get("invitation") === "admin") return true;
  try { return window.sessionStorage.getItem("launch_return_to") === PLATFORM_INVITATION_RETURN; } catch { return false; }
}
export function clearPlatformInvitationReturn() {
  try {
    if (window.sessionStorage.getItem("launch_return_to") === PLATFORM_INVITATION_RETURN)
      window.sessionStorage.removeItem("launch_return_to");
  } catch { /* Navigation hint only. */ }
}
export function capturePlatformInvitation() {
  if (window.location.pathname !== "/admin-invitation" || !window.location.hash) return;
  pendingToken = window.location.hash.slice(1);
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
}
export function takePlatformInvitationToken() {
  capturePlatformInvitation();
  const value = pendingToken;
  pendingToken = null;
  return value;
}

/** Join preparation across identity/session-tree remounts. Only the server cookie
 * persists the capability; a failed exchange retains its retry token in memory. */
export function preparePlatformInvitationContext(token?: string): Promise<void> | null {
  if (token) retryToken = token;
  if (preparing) return preparing;
  if (!retryToken) return null;
  preparing = apiRequest("POST", "/api/platform-invitation/context", { token: retryToken })
    .then(() => {
      retryToken = null;
      rememberPlatformInvitationReturn();
    })
    .finally(() => { preparing = null; });
  return preparing;
}
