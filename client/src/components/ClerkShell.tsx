import { useEffect, type ReactNode } from "react";
import { ClerkProvider } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { enUS, esES } from "@clerk/localizations";
import { useTranslation } from "react-i18next";
import { useLocation } from "wouter";
import { clerkGlobalAppearance } from "@/components/clerkAppearance";
import { AUTH_BACK_STORAGE_KEY, getSafePublicBackPath } from "@/lib/authBackNavigation";

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

if (!clerkPubKey) {
  throw new Error("Missing VITE_CLERK_PUBLISHABLE_KEY.");
}

export interface ClerkShellProps {
  children: ReactNode;
}

export function ClerkShell({ children }: ClerkShellProps) {
  const { i18n } = useTranslation();
  const [location, setLocation] = useLocation();
  useEffect(() => {
    const publicPath = getSafePublicBackPath(window.location.href, window.location.origin, basePath);
    if (!publicPath) return;
    try {
      // Remember public SPA navigation too; document.referrer does not change
      // when Wouter moves between pages.
      window.sessionStorage.setItem(AUTH_BACK_STORAGE_KEY, publicPath);
    } catch {
      // Restricted browser storage must not prevent authentication.
    }
  }, [location]);
  const isSpanish = (i18n.resolvedLanguage || i18n.language || "en")
    .toLowerCase()
    .startsWith("es");

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkGlobalAppearance}
      localization={isSpanish ? esES : enUS}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      {children}
    </ClerkProvider>
  );
}

function stripBase(path: string) {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

export default ClerkShell;
