const AUTH_BACK_STORAGE_KEY = "auth_back_to";

const AUTH_ROUTE_SEGMENTS = new Set([
  "auth",
  "sign-in",
  "sign-up",
  "login",
  "register",
  "forgot-password",
  "staff-access",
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
  if (!candidate || !origin || candidate.trim() !== candidate) return null;

  try {
    const url = new URL(candidate, origin);
    if (url.origin !== origin || url.username || url.password) return null;

    const normalizedBase = basePath.replace(/\/$/, "");
    let pathname = url.pathname;
    if (normalizedBase && (pathname === normalizedBase || pathname.startsWith(`${normalizedBase}/`))) {
      pathname = pathname.slice(normalizedBase.length) || "/";
    }

    const segments = pathname.split("/").filter(Boolean);
    for (const segment of segments) {
      let decodedSegment: string;
      try {
        decodedSegment = decodeURIComponent(segment).toLowerCase();
      } catch {
        return null;
      }
      if (
        AUTH_ROUTE_SEGMENTS.has(decodedSegment) ||
        decodedSegment.includes("/") ||
        decodedSegment.includes("\\")
      ) return null;
    }
    if (pathname.startsWith("//") || pathname.includes("\\")) return null;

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
