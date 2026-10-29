import { useLayoutEffect, useRef } from "react";
import { useLocation, useSearch } from "wouter";
import { ASSISTED_SALES_HOME, isAssistedCapture, safeCaptureReturn } from "@/lib/assistedCaptureNavigation";

/** Persist the original page in this history entry, including across refreshes. */
export function useAssistedCaptureNavigation() {
  const [pathname] = useLocation();
  const search = useSearch();
  const previous = useRef<{ url: string; returnTo: string | null } | null>(null);
  useLayoutEffect(() => {
    const url = `${pathname}${search ? `?${search}` : ""}${window.location.hash}`;
    let returnTo: string | null = null;
    if (isAssistedCapture(pathname)) {
      const last = previous.current;
      let referrer: string | null = null;
      try {
        const source = new URL(document.referrer);
        if (source.origin === window.location.origin) referrer = safeCaptureReturn(`${source.pathname}${source.search}${source.hash}`);
      } catch { /* Direct entries have no referrer. */ }
      // A restored history entry already owns its origin. The page we just
      // visited is not a new launch source when browser Back/Forward restores it.
      returnTo = safeCaptureReturn(window.history.state?.assistedCaptureReturn) ||
        (last && (isAssistedCapture(new URL(last.url, window.location.origin).pathname)
        ? last.returnTo : safeCaptureReturn(last.url))) ||
        referrer || ASSISTED_SALES_HOME;
      window.history.replaceState({ ...window.history.state, assistedCaptureReturn: returnTo }, "", window.location.href);
    }
    previous.current = { url, returnTo };
  }, [pathname, search]);
}
