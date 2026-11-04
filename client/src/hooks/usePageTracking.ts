import { useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import { submitWebsitePageView } from "@/lib/websiteTracking";

export function usePageTracking(locale: string = 'es'): void {
  const [location] = useLocation();
  const lastTrackedPath = useRef<string>('');
  
  useEffect(() => {
    if (location !== lastTrackedPath.current) {
      const timer = setTimeout(() => {
        lastTrackedPath.current = location;
        void submitWebsitePageView(location, locale);
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [location, locale]);
}
