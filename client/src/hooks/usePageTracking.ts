import { useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import { getAttribution } from '@/lib/attribution';
import { publicLandingPath, referringHost } from '@shared/quoteAttribution';

const SESSION_ID_KEY = 'ruku_session_id';

function getOrCreateSessionId(): string {
  let sessionId = sessionStorage.getItem(SESSION_ID_KEY);
  if (!sessionId) {
    sessionId = crypto.randomUUID();
    sessionStorage.setItem(SESSION_ID_KEY, sessionId);
  }
  return sessionId;
}

function isDashboardRoute(path: string): boolean {
  return path.includes('/dashboard') || path.includes('/admin/dashboard') || path.includes('/mover/dashboard');
}

async function trackPageView(path: string, locale: string): Promise<void> {
  const safePath = publicLandingPath(path);
  if (isDashboardRoute(path) || !safePath || navigator.doNotTrack === "1" ||
      (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) return;
  try {
    const attribution = getAttribution();
    const sessionId = getOrCreateSessionId();
    await fetch('/api/track/pageview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        pagePath: safePath,
        pageTitle: document.title,
        locale,
        utmSource: attribution?.utmSource,
        utmMedium: attribution?.utmMedium,
        utmCampaign: attribution?.utmCampaign,
        utmTerm: attribution?.utmTerm,
        utmContent: attribution?.utmContent,
        partner: attribution?.partner,
        referrerUrl: attribution?.referrerUrl || referringHost(document.referrer),
        sessionId,
      }),
    });
  } catch {
  }
}

export function usePageTracking(locale: string = 'es'): void {
  const [location] = useLocation();
  const lastTrackedPath = useRef<string>('');
  
  useEffect(() => {
    if (location !== lastTrackedPath.current) {
      lastTrackedPath.current = location;
      const timer = setTimeout(() => {
        trackPageView(location, locale);
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [location, locale]);
}
