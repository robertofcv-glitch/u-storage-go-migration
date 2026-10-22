const AUTH_BACK_STORAGE_KEY = "auth_back_to";

const PUBLIC_BACK_PATHS = new Set([
  "/",
  "/about",
  "/blog",
  "/quote",
  "/mudanza/reserva",
  "/mover",
  "/mover/onboarding",
  "/staff-access",
  "/qr",
  "/embed/u-storage",
  "/iframe",
  "/u-storage",
]);

/**
 * Accepts only a same-origin public URL and returns its local path.
 * Auth routes (including their nested routes) are never valid destinations.
 */
export function getSafePublicBackPath(
  candidate: string | null | undefined,
  origin: string,
  basePath = "",
): string | null {
  if (!candidate || !origin || candidate.trim() !== candidate ||
      /[\u0000-\u001f\u007f\\]/.test(candidate) ||
      (!candidate.startsWith("/") && !/^https?:\/\//i.test(candidate))) return null;

  try {
    const url = new URL(candidate, origin);
    if (url.origin !== origin || url.username || url.password) return null;

    const normalizedBase = basePath.replace(/\/$/, "");
    let pathname = url.pathname;
    if (normalizedBase) {
      if (pathname !== normalizedBase && !pathname.startsWith(`${normalizedBase}/`)) return null;
      pathname = pathname.slice(normalizedBase.length) || "/";
    }

    const segments = pathname.split("/").filter(Boolean);
    const decodedSegments: string[] = [];
    for (const segment of segments) {
      let decodedSegment: string;
      try {
        decodedSegment = decodeURIComponent(segment).toLowerCase();
      } catch {
        return null;
      }
      if (
        decodedSegment.includes("/") ||
        decodedSegment.includes("\\") ||
        decodedSegment.includes("%") ||
        /[\u0000-\u001f\u007f]/.test(decodedSegment)
      ) return null;
      decodedSegments.push(decodedSegment);
    }
    if (pathname.startsWith("//") || pathname.includes("\\")) return null;
    const decodedPath = `/${decodedSegments.join("/")}`;
    // Returning to protected pages or API endpoints can restart the sign-in
    // redirect. Only ordinary public pages are eligible back destinations.
    if (!PUBLIC_BACK_PATHS.has(decodedPath) && !/^\/blog\/[^/]+$/.test(decodedPath)) return null;

    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/**
 * Prefers the prior public route captured in session storage, then a safe
 * same-origin document referrer, and finally the platform home URL.
 */
export function getAuthBackHref(options: {
  origin: string;
  referrer?: string | null;
  storedPath?: string | null;
  basePath?: string;
}): string {
  const { origin, referrer, storedPath, basePath = "" } = options;
  const safeStoredPath = getSafePublicBackPath(storedPath, origin, basePath);
  if (safeStoredPath) return safeStoredPath;

  const safeReferrer = getSafePublicBackPath(referrer, origin, basePath);
  if (safeReferrer) return safeReferrer;

  return `${basePath.replace(/\/$/, "")}/` || "/";
}

export { AUTH_BACK_STORAGE_KEY };
