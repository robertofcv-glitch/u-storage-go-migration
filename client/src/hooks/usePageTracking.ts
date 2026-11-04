import { useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import { websiteTrackingPayload } from "@/lib/websiteTracking";

async function trackPageView(path: string, locale: string): Promise<void> {
  try {
    const payload = websiteTrackingPayload(path, locale);
    if (!payload) return;
    await fetch('/api/track/pageview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify(payload),
    });
  } catch {
  }
}

export function usePageTracking(locale: string = 'es'): void {
  const [location] = useLocation();
  const lastTrackedPath = useRef<string>('');
  
  useEffect(() => {
    if (location !== lastTrackedPath.current) {
      const timer = setTimeout(() => {
        lastTrackedPath.current = location;
        trackPageView(location, locale);
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [location, locale]);
}
