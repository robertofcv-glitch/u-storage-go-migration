import type { ReactNode } from "react";
import { ClerkProvider } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { enUS, esES } from "@clerk/localizations";
import { shadcn } from "@clerk/themes";
import { useTranslation } from "react-i18next";
import { useLocation } from "wouter";

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

const clerkAppearance = {
  theme: shadcn,
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: `${basePath}/` || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
    socialButtonsPlacement: "top" as const,
    socialButtonsVariant: "blockButton" as const,
  },
  variables: {
    colorPrimary: "#4e2069",
    colorForeground: "#24152e",
    colorMutedForeground: "#6d6075",
    colorDanger: "#a52b3b",
    colorBackground: "#fbf9f6",
    colorInput: "#fffdfa",
    colorInputForeground: "#24152e",
    colorNeutral: "#d9d0df",
    fontFamily: "Montserrat, system-ui, sans-serif",
    borderRadius: "0.75rem",
  },
  elements: {
    rootBox: { width: "100%", display: "flex", justifyContent: "center" },
    cardBox: {
      width: "100%",
      maxWidth: "440px",
      overflow: "hidden",
      borderRadius: "18px",
      backgroundColor: "#fbf9f6",
      boxShadow: "none",
    },
    card: {
      backgroundColor: "transparent",
      boxShadow: "none",
      border: "0",
      padding: "28px 26px 20px",
    },
    footer: { backgroundColor: "transparent", boxShadow: "none", border: "0" },
    headerTitle: { color: "#24152e", fontWeight: "700", letterSpacing: "-0.03em" },
    headerSubtitle: { color: "#6d6075" },
    socialButtonsBlockButtonText: { color: "#24152e", fontWeight: "600" },
    socialButtonsBlockButton: {
      borderColor: "#d9d0df",
      backgroundColor: "#fffdfa",
      borderRadius: "10px",
    },
    formFieldLabel: { color: "#4e2069", fontWeight: "600" },
    formFieldInput: {
      color: "#24152e",
      backgroundColor: "#fffdfa",
      borderColor: "#d9d0df",
      borderRadius: "10px",
    },
    formButtonPrimary: {
      color: "#fff9f3",
      backgroundColor: "#4e2069",
      borderRadius: "10px",
      boxShadow: "none",
    },
    footerActionText: { color: "#6d6075" },
    footerActionLink: { color: "#4e2069", fontWeight: "700" },
    dividerText: { color: "#6d6075" },
    identityPreviewEditButton: { color: "#4e2069" },
    formFieldSuccessText: { color: "#1e6b50" },
    alertText: { color: "#a52b3b" },
    logoBox: { marginBottom: "14px" },
    logoImage: { maxHeight: "42px", objectFit: "contain" },
    dividerLine: { backgroundColor: "#d9d0df" },
    alert: { borderRadius: "10px" },
    otpCodeFieldInput: { borderColor: "#d9d0df", borderRadius: "9px" },
    formFieldRow: { marginTop: "18px" },
    main: { gap: "18px" },
  },
};

if (!clerkPubKey) {
  throw new Error("Missing VITE_CLERK_PUBLISHABLE_KEY.");
}

export interface ClerkShellProps {
  children: ReactNode;
}

export function ClerkShell({ children }: ClerkShellProps) {
  const { i18n } = useTranslation();
  const [, setLocation] = useLocation();
  const isSpanish = (i18n.resolvedLanguage || i18n.language || "en")
    .toLowerCase()
    .startsWith("es");

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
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
