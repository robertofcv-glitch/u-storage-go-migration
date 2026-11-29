import { useLayoutEffect, useEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { captureAttribution } from "@/lib/attribution";
import { refreshCampaignActivity } from "@/lib/campaignSession";
import { submitWebsiteContactEvent } from "@/lib/websiteTracking";

/** First-party capture is independent of optional pageview/network analytics. */
export function PublicArrivalCapture() {
  const [location] = useLocation();
  const search = useSearch();
  useLayoutEffect(() => { captureAttribution(); }, [location, search]);
  useEffect(() => {
    let lastActivity = 0;
    const activity = () => {
      if (Date.now() - lastActivity > 30_000) { refreshCampaignActivity(); lastActivity = Date.now(); }
    };
    const click = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      const href = anchor?.getAttribute("href") || "";
      const kind = /^(?:https?:\/\/)?(?:wa\.me|(?:api\.|web\.)?whatsapp\.com)\//i.test(href) ? "whatsapp"
        : /^tel:/i.test(href) ? "phone" : /^mailto:/i.test(href) ? "email" : null;
      if (kind) void submitWebsiteContactEvent(kind, document.documentElement.lang === "en" ? "en" : "es");
    };
    document.addEventListener("click", click);
    document.addEventListener("pointerdown", activity, { passive: true });
    document.addEventListener("keydown", activity);
    return () => {
      document.removeEventListener("click", click);
      document.removeEventListener("pointerdown", activity);
      document.removeEventListener("keydown", activity);
    };
  }, []);
  return null;
}
