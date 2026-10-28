import { useLayoutEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { captureAttribution } from "@/lib/attribution";

/** First-party capture is independent of optional pageview/network analytics. */
export function PublicArrivalCapture() {
  const [location] = useLocation();
  const search = useSearch();
  useLayoutEffect(() => { captureAttribution(); }, [location, search]);
  return null;
}
