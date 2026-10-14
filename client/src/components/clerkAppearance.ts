import { shadcn } from "@clerk/themes";
import type { ClerkAppearanceTheme } from "@clerk/shared/types";

const brand = {
  purple: "var(--usg-purple)",
  orange: "var(--usg-orange)",
  ink: "var(--usg-ink)",
  paper: "var(--usg-paper)",
  lavender: "var(--usg-lavender)",
  muted: "var(--usg-muted)",
  border: "var(--usg-border)",
  success: "var(--usg-success)",
  error: "var(--usg-error)",
} as const;

const commonAppearance = {
  theme: shadcn,
  options: {
    // The surrounding app supplies the single official logo on each surface.
    logoPlacement: "none" as const,
    socialButtonsPlacement: "top" as const,
    socialButtonsVariant: "blockButton" as const,
  },
  variables: {
    colorPrimary: brand.orange,
    colorForeground: brand.ink,
    colorMutedForeground: brand.muted,
    colorDanger: brand.error,
    colorBackground: brand.paper,
    colorInput: brand.paper,
    colorInputForeground: brand.ink,
    colorNeutral: brand.ink,
    colorMuted: brand.lavender,
    colorPrimaryForeground: brand.ink,
    colorRing: brand.purple,
    colorSuccess: brand.success,
    fontFamily: "Montserrat, system-ui, sans-serif",
    borderRadius: "var(--radius)",
  },
  elements: {
    rootBox: { width: "100%", display: "flex", justifyContent: "center" },
    cardBox: {
      width: "100%",
      borderRadius: "var(--card-radius)",
      backgroundColor: brand.paper,
      boxShadow: "none",
    },
    card: {
      backgroundColor: "transparent",
      boxShadow: "none",
      border: "0",
      padding: "28px 26px 20px",
    },
    footer: { backgroundColor: "transparent", boxShadow: "none", border: "0" },
    headerTitle: { color: brand.ink, fontWeight: "700", letterSpacing: "-0.03em" },
    headerSubtitle: { color: brand.muted },
    socialButtonsBlockButtonText: { color: brand.ink, fontWeight: "600" },
    socialButtonsBlockButton: {
      borderColor: brand.border,
      borderWidth: "1px !important",
      borderStyle: "solid",
      backgroundColor: brand.paper,
      borderRadius: "var(--radius)",
      minHeight: "48px",
      "&:hover": { backgroundColor: brand.lavender, borderColor: brand.purple },
      "&:focus-visible": { outline: `3px solid ${brand.purple}`, outlineOffset: "2px" },
    },
    formFieldLabel: { color: brand.ink, fontWeight: "600" },
    formFieldInput: {
      color: brand.ink,
      backgroundColor: brand.paper,
      borderColor: brand.border,
      // Clerk's variant rule resets border-width after the base input style.
      borderWidth: "1px !important",
      borderStyle: "solid",
      borderRadius: "var(--radius)",
      minHeight: "48px",
      "&:focus-visible": {
        borderColor: brand.purple,
        boxShadow: `0 0 0 3px color-mix(in srgb, ${brand.purple} 14%, transparent)`,
        outline: "none",
      },
    },
    formFieldInput__error: { borderColor: brand.error },
    formButtonPrimary: {
      color: brand.ink,
      backgroundColor: brand.orange,
      borderRadius: "var(--radius)",
      minHeight: "48px",
      boxShadow: "none",
      fontWeight: "700",
      "&:hover": { backgroundColor: "color-mix(in srgb, var(--usg-orange) 88%, var(--usg-ink))" },
      "&:focus-visible": { boxShadow: `0 0 0 3px color-mix(in srgb, ${brand.purple} 22%, transparent)`, outline: "none" },
      "&:disabled": { opacity: "0.5", cursor: "not-allowed" },
    },
    formButtonPrimary__loading: { opacity: "0.72" },
    footerActionText: { color: brand.muted },
    footerActionLink: {
      color: brand.purple,
      fontWeight: "700",
      "&:hover": { color: brand.ink, textDecoration: "underline" },
      "&:focus-visible": { outline: `3px solid ${brand.purple}`, outlineOffset: "3px" },
    },
    dividerText: { color: brand.muted },
    identityPreviewEditButton: { color: brand.purple },
    formFieldSuccessText: { color: brand.success },
    alertText: { color: brand.error },
    dividerLine: { backgroundColor: brand.border },
    alert: { borderRadius: "10px" },
    otpCodeFieldInput: {
      borderColor: brand.border,
      borderRadius: "var(--radius)",
      "&:focus-visible": { outline: `2px solid ${brand.purple}`, outlineOffset: "2px" },
    },
    formResendCodeLink: {
      color: brand.purple,
      "&:focus-visible": { outline: `2px solid ${brand.purple}`, outlineOffset: "2px" },
    },
    formFieldRow: { marginTop: "18px" },
    main: { gap: "18px" },
  },
} satisfies ClerkAppearanceTheme;

export const clerkGlobalAppearance: ClerkAppearanceTheme = commonAppearance;

export const clerkAuthAppearance: ClerkAppearanceTheme = {
  ...commonAppearance,
  elements: {
    ...commonAppearance.elements,
    cardBox: {
      ...commonAppearance.elements.cardBox,
      maxWidth: "440px",
      overflow: "hidden",
    },
  },
};

export const clerkProfileAppearance: ClerkAppearanceTheme = {
  ...commonAppearance,
  elements: {
    ...commonAppearance.elements,
    rootBox: { width: "100%", display: "block" },
    cardBox: {
      width: "100%",
      maxWidth: "none",
      overflow: "visible",
      borderRadius: "var(--card-radius)",
      backgroundColor: brand.paper,
      boxShadow: "none",
    },
    card: {
      ...commonAppearance.elements.card,
      padding: "0",
      "@media (max-width: 700px)": { paddingInline: "16px" },
    },
    profilePage: { width: "100%", maxWidth: "none" },
    profilePageContent: { width: "100%", maxWidth: "none" },
    pageScrollBox: { maxWidth: "none", overflow: "visible" },
    scrollBox: { maxWidth: "none", overflow: "visible" },
  },
};
