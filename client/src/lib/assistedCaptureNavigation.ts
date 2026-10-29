export const ASSISTED_SALES_HOME = "/admin/dashboard/assisted-sales";
const capturePath = "/admin/dashboard/quotes/assisted";

export function isAssistedCapture(path: string) {
  return path === capturePath || path.startsWith(`${capturePath}/`);
}

/** Only local app paths, never protocol-relative URLs, redirects or capture loops. */
export function safeCaptureReturn(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") ||
    /[\\\u0000-\u0020\u007f]/.test(value)) return null;
  try {
    const url = new URL(value, window.location.origin);
    const path = decodeURIComponent(url.pathname);
    if (url.origin !== window.location.origin || path.startsWith("//") || /[\\\u0000-\u0020\u007f]/.test(path) ||
      isAssistedCapture(path) || path.startsWith("/api/") ||
      !/^\/(?:admin\/dashboard|dashboard|mover\/dashboard)(?:\/|$)/.test(path)) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return null; }
}

export function captureReturnDestination() {
  return safeCaptureReturn(window.history.state?.assistedCaptureReturn) || ASSISTED_SALES_HOME;
}
