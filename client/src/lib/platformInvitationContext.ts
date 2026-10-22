// Memory only. Scrub the capability before React mounts Clerk or any analytics.
let pendingToken: string | null = null;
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
