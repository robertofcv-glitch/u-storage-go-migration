import { SignIn, SignUp } from "@clerk/react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Menu } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { IdentityAccessStatus } from "@/components/IdentityAccessStatus";
import { clerkAuthAppearance } from "@/components/clerkAppearance";
import { PostSignInRedirect } from "@/components/PostSignInRedirect";
import { AUTH_BACK_STORAGE_KEY, getAuthBackHref } from "@/lib/authBackNavigation";
import { PLATFORM_PHONE, PLATFORM_PHONE_HREF } from "@shared/platformContact";
import { AuthRecoveryHelp } from "@/components/AuthRecoveryHelp";
import { hasPlatformInvitationReturn } from "@/lib/platformInvitationContext";
import { useQuery } from "@tanstack/react-query";
import { Redirect } from "wouter";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const signInPath = `${basePath}/sign-in`;
const signUpPath = `${basePath}/sign-up`;
const brandLogoPath = `${basePath}/brand/v1/logos/official-color.svg`;

const authStyles = `
  .usg-auth-page {
    min-height: 100dvh;
    overflow-x: hidden;
    color: var(--usg-ink);
    background: var(--usg-paper);
    font-family: Montserrat, system-ui, sans-serif;
  }
  .usg-auth-topline {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    min-height: 72px;
    padding: 12px max(24px, calc((100vw - 1240px) / 2));
    border-bottom: 1px solid color-mix(in srgb, var(--usg-purple) 10%, transparent);
    background: color-mix(in srgb, var(--usg-paper) 94%, white);
  }
  .usg-auth-brand {
    display: inline-flex;
    flex: 0 0 auto;
    width: 178px;
    align-items: center;
    text-decoration: none;
  }
  .usg-auth-brand img { display: block; width: 100%; height: auto; }
  .usg-auth-brand:focus-visible,
  .usg-auth-nav a:focus-visible,
  .usg-auth-language:focus-visible,
  .usg-auth-quote:focus-visible,
  .usg-auth-back:focus-visible,
  .usg-auth-staff:focus-visible,
  .usg-auth-contact a:focus-visible {
    outline: 3px solid var(--usg-purple);
    outline-offset: 4px;
    border-radius: 4px;
  }
  .usg-auth-nav {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: clamp(18px, 3vw, 38px);
    margin-left: auto;
  }
  .usg-auth-nav a {
    color: var(--usg-ink);
    font-size: 13px;
    font-weight: 600;
    text-decoration: none;
    transition: color .16s ease;
  }
  .usg-auth-nav a:hover { color: var(--usg-purple); }
  .usg-auth-mobile-menu { display: none; }
  .usg-auth-header-actions {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 12px;
    margin-left: 10px;
    padding-left: 18px;
    border-left: 1px solid var(--usg-border);
  }
  .usg-auth-language {
    min-height: 38px;
    padding: 0 10px;
    border: 0;
    border-radius: 999px;
    color: var(--usg-purple);
    background: transparent;
    font: inherit;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
  }
  .usg-auth-language:hover { background: var(--usg-lavender); }
  .usg-auth-quote {
    display: inline-flex;
    min-height: 40px;
    align-items: center;
    justify-content: center;
    padding: 0 17px;
    border-radius: 8px;
    color: var(--usg-ink);
    background: var(--usg-orange);
    font-size: 12px;
    font-weight: 700;
    text-decoration: none;
    transition: background-color .16s ease;
  }
  .usg-auth-quote:hover { background: color-mix(in srgb, var(--usg-orange) 88%, var(--usg-ink)); }
  .usg-auth-content {
    width: min(100% - 40px, 1080px);
    margin: 0 auto;
    padding: clamp(28px, 5vw, 58px) 0 24px;
  }
  .usg-auth-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(390px, 460px);
    align-items: center;
    gap: clamp(42px, 8vw, 104px);
    max-width: 1010px;
    min-height: min(640px, calc(100dvh - 140px));
    margin: 0 auto;
  }
  .usg-auth-story { max-width: 450px; }
  .usg-auth-back {
    display: inline-flex;
    min-height: 36px;
    align-items: center;
    gap: 8px;
    margin: 0 0 28px;
    color: var(--usg-purple);
    font-size: 13px;
    font-weight: 700;
    text-decoration: none;
  }
  .usg-auth-back:hover { text-decoration: underline; text-underline-offset: 4px; }
  .usg-auth-eyebrow {
    display: block;
    margin: 0 0 12px;
    color: var(--usg-purple);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: .12em;
    text-transform: uppercase;
  }
  .usg-auth-story h1 {
    max-width: 440px;
    margin: 0;
    color: var(--usg-ink);
    font-size: clamp(28px, 3vw, 38px);
    font-weight: 700;
    line-height: 1.18;
    letter-spacing: -.035em;
  }
  .usg-auth-story > p {
    max-width: 390px;
    margin: 15px 0 0;
    color: var(--usg-muted);
    font-size: 15px;
    line-height: 1.75;
  }
  .usg-auth-account-guidance {
    max-width: 410px;
    margin-top: 14px;
    padding-left: 12px;
    border-left: 2px solid var(--usg-orange);
    color: var(--usg-muted);
    font-size: 12px;
    line-height: 1.65;
  }
  .usg-auth-caption {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 29px;
    color: var(--usg-muted);
    font-size: 12px;
    font-weight: 600;
  }
  .usg-auth-caption-mark {
    width: 25px;
    height: 3px;
    border-radius: 2px;
    background: var(--usg-orange);
  }
  .usg-auth-form {
    width: 100%;
    padding: 28px 30px 25px;
    border: 1px solid color-mix(in srgb, var(--usg-purple) 13%, var(--usg-border));
    border-radius: 18px;
    background: color-mix(in srgb, var(--usg-paper) 82%, white);
    box-shadow: 0 14px 38px color-mix(in srgb, var(--usg-purple) 8%, transparent);
    animation: usg-auth-arrive .35s ease-out both;
  }
  .usg-auth-form-heading {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0 7px 17px;
    color: var(--usg-ink);
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -.02em;
  }
  .usg-auth-form-accent {
    width: 22px;
    height: 3px;
    border-radius: 2px;
    background: var(--usg-orange);
  }
  .usg-auth-staff {
    display: block;
    margin-top: 18px;
    color: var(--usg-purple);
    font-size: 12px;
    font-weight: 600;
    line-height: 1.6;
    text-align: center;
    text-decoration: none;
  }
  .usg-auth-staff:hover { text-decoration: underline; text-underline-offset: 3px; }
  .usg-auth-contact {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 15px 12px 24px;
    color: var(--usg-muted);
    font-size: 12px;
  }
  .usg-auth-contact a {
    color: var(--usg-purple);
    font-weight: 700;
    text-underline-offset: 3px;
  }
  .usg-auth-loading {
    width: min(100% - 40px, 1010px);
    min-height: calc(100dvh - 72px);
    margin: 0 auto;
    padding: 35px 0;
  }
  .usg-auth-loading-center {
    display: grid;
    min-height: 55dvh;
    place-content: center;
    justify-items: center;
    gap: 18px;
    color: var(--usg-muted);
    font-size: 14px;
  }
  .usg-auth-loading-skeleton {
    width: min(340px, 72vw);
    height: 10px;
    border-radius: 20px;
    background: var(--usg-lavender);
    animation: usg-auth-pulse 1.5s ease-in-out infinite;
  }
  @keyframes usg-auth-arrive {
    from { opacity: 0; transform: translateY(7px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @keyframes usg-auth-pulse {
    0%, 100% { opacity: .55; }
    50% { opacity: 1; }
  }
  @media (max-width: 800px) {
    .usg-auth-topline { min-height: 64px; padding: 10px 16px; gap: 9px; }
    .usg-auth-brand { width: clamp(122px, 38vw, 164px); }
    .usg-auth-nav { display: none; }
    .usg-auth-mobile-menu { position: relative; display: block; }
    .usg-auth-mobile-menu summary {
      display: grid;
      width: 36px;
      height: 36px;
      place-items: center;
      border-radius: 8px;
      color: var(--usg-ink);
      cursor: pointer;
      list-style: none;
    }
    .usg-auth-mobile-menu summary::-webkit-details-marker { display: none; }
    .usg-auth-mobile-menu summary:focus-visible { outline: 3px solid var(--usg-purple); outline-offset: 2px; }
    .usg-auth-mobile-panel {
      position: absolute;
      z-index: 4;
      top: calc(100% + 10px);
      right: -4px;
      display: grid;
      width: min(250px, calc(100vw - 24px));
      padding: 9px;
      border: 1px solid var(--usg-border);
      border-radius: 12px;
      background: var(--usg-paper);
      box-shadow: 0 12px 30px color-mix(in srgb, var(--usg-purple) 14%, transparent);
    }
    .usg-auth-mobile-panel a {
      display: flex;
      min-height: 42px;
      align-items: center;
      padding: 0 12px;
      border-radius: 7px;
      color: var(--usg-ink);
      font-size: 13px;
      font-weight: 600;
      text-decoration: none;
    }
    .usg-auth-mobile-panel a:hover { background: var(--usg-lavender); color: var(--usg-purple); }
    .usg-auth-mobile-panel a:focus-visible { outline: 2px solid var(--usg-purple); outline-offset: 1px; }
    .usg-auth-header-actions { gap: 4px; margin-left: auto; padding-left: 8px; border-left: 0; }
    .usg-auth-language { min-height: 36px; padding: 0 7px; font-size: 11px; }
    .usg-auth-quote { min-height: 36px; padding: 0 11px; font-size: 11px; }
    .usg-auth-content { width: min(100% - 32px, 520px); padding: 25px 0 12px; }
    .usg-auth-grid { grid-template-columns: minmax(0, 1fr); gap: 22px; min-height: 0; }
    .usg-auth-story { max-width: none; }
    .usg-auth-back { margin-bottom: 18px; }
    .usg-auth-story h1 { font-size: clamp(27px, 8vw, 34px); }
    .usg-auth-story > p { margin-top: 9px; font-size: 14px; line-height: 1.6; }
    .usg-auth-account-guidance { margin-top: 11px; font-size: 11px; }
    .usg-auth-caption { display: none; }
    .usg-auth-form { padding: 20px 17px 19px; border-radius: 15px; }
    .usg-auth-form-heading { margin: 0 7px 13px; font-size: 18px; }
    .usg-auth-contact { padding: 16px 10px 20px; }
    .usg-auth-loading { width: min(100% - 32px, 520px); min-height: calc(100dvh - 64px); padding-top: 24px; }
  }
  @media (max-width: 360px) {
    .usg-auth-topline { padding-inline: 12px; }
    .usg-auth-brand { width: 116px; }
    .usg-auth-header-actions { gap: 0; }
    .usg-auth-language { padding-inline: 5px; }
    .usg-auth-quote { padding-inline: 8px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .usg-auth-form, .usg-auth-loading-skeleton { animation: none; }
  }
`;

export interface ManagedSignInProps {
  signup?: boolean;
}

export default function ManagedSignIn({ signup = false }: ManagedSignInProps) {
  const invitation = hasPlatformInvitationReturn();
  const [accountNames, setAccountNames] = useState({ firstName: "", lastName: "" });
  const [namesCollected, setNamesCollected] = useState(false);
  const { i18n } = useTranslation();
  const isSpanish = (i18n.resolvedLanguage || i18n.language || "en").toLowerCase().startsWith("es");
  const { clerkSignedIn, identityError, isLoading } = useAuth();
  const invitationContext = useQuery<{ status: string }>({
    queryKey: ["invitation-auth-context"],
    queryFn: async () => {
      const response = await fetch("/api/platform-invitation/status", { credentials: "include", cache: "no-store" });
      if (!response.ok) throw new Error("Invitation context unavailable");
      return response.json();
    },
    enabled: invitation && !clerkSignedIn && !isLoading,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const forceRedirectUrl = `${basePath}/auth/continue${invitation ? "?invitation=admin" : ""}`;
  const invitationQuery = invitation ? "?invitation=admin" : "";
  let storedBackPath: string | null = null;
  try {
    storedBackPath = window.sessionStorage.getItem(AUTH_BACK_STORAGE_KEY);
  } catch {
    // Storage may be unavailable; the safe same-origin referrer remains a fallback.
  }
  const backHref = getAuthBackHref({
    origin: window.location.origin,
    referrer: document.referrer,
    storedPath: storedBackPath,
    basePath,
  });
  const copy = isSpanish
    ? {
        secureAccess: "Acceso a tu cuenta",
        memberAccess: "U-STORAGE GO",
        signupHeadline: "Crea tu cuenta",
        signinHeadline: "Te damos la bienvenida",
        signupDescription: "Guarda los detalles de tu mudanza y continúa cuando quieras.",
        signinDescription: "Inicia sesión para continuar con los detalles de tu mudanza.",
        createAccount: "Crear cuenta",
        welcomeBack: "Te damos la bienvenida",
        language: "English",
        languageLabel: "Cambiar idioma a inglés",
        staffAccess: "¿Eres parte del personal? Solicita acceso al espacio de trabajo",
        back: "Volver",
        home: "Inicio",
        about: "Nosotros",
        blog: "Blog",
        quote: "Cotizar",
        menu: "Abrir menú",
        needHelp: "¿Necesitas ayuda?",
        loading: "Comprobando tu sesión…",
        accountGuidance: "Los perfiles que solo tienen teléfono requieren que soporte autorizado revise y asocie un correo verificado. Iniciar sesión con otro correo o proporcionar un teléfono no permite reclamarlos.",
      }
    : {
        secureAccess: "Account access",
        memberAccess: "U-STORAGE GO",
        signupHeadline: "Create your account",
        signinHeadline: "Welcome back",
        signupDescription: "Keep your move details together and pick up whenever you're ready.",
        signinDescription: "Sign in to continue with your moving details.",
        createAccount: "Create account",
        welcomeBack: "Welcome back",
        language: "Español",
        languageLabel: "Switch language to Spanish",
        staffAccess: "Are you staff? Request workspace access",
        back: "Back",
        home: "Home",
        about: "About",
        blog: "Blog",
        quote: "Get a quote",
        menu: "Open menu",
        needHelp: "Need help?",
        loading: "Checking your session…",
        accountGuidance: "Phone-only profiles require authorized support to review and associate a verified email. Signing in with a different email or providing a phone number cannot claim them.",
      };

  const platformHeader = (
    <header className="usg-auth-topline">
      <a className="usg-auth-brand" href={`${basePath}/`}>
        <img src={brandLogoPath} alt="U-Storage Go" />
      </a>
      <nav className="usg-auth-nav" aria-label={isSpanish ? "Navegación principal" : "Main navigation"}>
        <a href={`${basePath}/`}>{copy.home}</a>
        <a href={`${basePath}/about`}>{copy.about}</a>
        <a href={`${basePath}/blog`}>{copy.blog}</a>
      </nav>
      <details className="usg-auth-mobile-menu">
        <summary aria-label={copy.menu}>
          <Menu aria-hidden="true" size={20} />
          <span className="sr-only">{copy.menu}</span>
        </summary>
        <nav className="usg-auth-mobile-panel" aria-label={isSpanish ? "Navegación principal" : "Main navigation"}>
          <a href={`${basePath}/`}>{copy.home}</a>
          <a href={`${basePath}/about`}>{copy.about}</a>
          <a href={`${basePath}/blog`}>{copy.blog}</a>
          <a href={`${basePath}/quote`}>{copy.quote}</a>
        </nav>
      </details>
      <div className="usg-auth-header-actions">
        <button
          type="button"
          className="usg-auth-language"
          aria-label={copy.languageLabel}
          onClick={() => void i18n.changeLanguage(isSpanish ? "en" : "es")}
        >
          {copy.language}
        </button>
        <a className="usg-auth-quote" href={`${basePath}/quote`}>{copy.quote}</a>
      </div>
    </header>
  );

  // Once Clerk activates a session, local provisioning is application progress,
  // never another registration step.
  if (clerkSignedIn && invitation) return <PostSignInRedirect />;
  if (isLoading) return (
    <div className="usg-auth-page">
      {platformHeader}
      <main className="usg-auth-loading" aria-busy="true">
        <a href={backHref} className="usg-auth-back" aria-label={copy.back}>
          <ArrowLeft aria-hidden="true" size={17} />
          <span>{copy.back}</span>
        </a>
        <div role="status" className="usg-auth-loading-center">
          <span className="usg-auth-loading-skeleton" aria-hidden="true" />
          <span>{copy.loading}</span>
        </div>
      </main>
      <style>{authStyles}</style>
    </div>
  );
  if (clerkSignedIn && identityError) return <IdentityAccessStatus />;
  if (clerkSignedIn) return <PostSignInRedirect />;
  if (invitation && (invitationContext.isError ||
      invitationContext.data && !["pending", "accepted"].includes(invitationContext.data.status)))
    return <Redirect to="/admin-invitation" replace />;
  if (invitation && invitationContext.isPending) return <div role="status" className="usg-auth-loading-center">
    {isSpanish ? "Verificando la invitación…" : "Checking your invitation…"}
  </div>;
  if (invitation && signup && invitationContext.data?.status === "accepted")
    return <Redirect to={`${signInPath}?invitation=admin`} replace />;

  return (
    <div className="usg-auth-page">
      {platformHeader}
      <main className="usg-auth-content">
        <section className="usg-auth-grid">
          <div className="usg-auth-story">
            <a href={backHref} className="usg-auth-back" aria-label={copy.back}>
              <ArrowLeft aria-hidden="true" size={17} />
              <span>{copy.back}</span>
            </a>
            <span className="usg-auth-eyebrow">{copy.memberAccess}</span>
            <h1>{signup ? copy.signupHeadline : copy.signinHeadline}</h1>
            <p>{invitation
              ? (isSpanish ? "Usa el correo de tu invitación. Al verificar tu cuenta, activaremos el acceso asignado y abriremos tu espacio de trabajo." : "Use the email from your invitation. Once your account is verified, we will activate your allocated access and open your workspace.")
              : signup ? copy.signupDescription : copy.signinDescription}</p>
            {!invitation && <p className="usg-auth-account-guidance">{copy.accountGuidance}</p>}
            <div className="usg-auth-caption" aria-hidden="true">
              <span className="usg-auth-caption-mark" />
              <span>{copy.secureAccess}</span>
            </div>
          </div>

          <div className="usg-auth-form">
            <div className="usg-auth-form-heading">
              <span>{signup ? copy.createAccount : copy.welcomeBack}</span>
              <span className="usg-auth-form-accent" aria-hidden="true" />
            </div>
            {signup && !invitation && !namesCollected && window.location.pathname.replace(/\/$/, "") === signUpPath ? (
              <form className="space-y-4" onSubmit={event => {
                event.preventDefault();
                if (accountNames.firstName.trim() && accountNames.lastName.trim()) setNamesCollected(true);
              }}>
                <div className="space-y-2"><label htmlFor="signup-first-name">{isSpanish ? "Nombre(s)" : "First name"}</label>
                  <Input id="signup-first-name" autoComplete="given-name" required maxLength={120}
                    value={accountNames.firstName} onChange={event => setAccountNames({ ...accountNames, firstName: event.target.value })} /></div>
                <div className="space-y-2"><label htmlFor="signup-last-name">{isSpanish ? "Apellido(s)" : "Last name"}</label>
                  <Input id="signup-last-name" autoComplete="family-name" required maxLength={120}
                    value={accountNames.lastName} onChange={event => setAccountNames({ ...accountNames, lastName: event.target.value })} /></div>
                <Button type="submit" className="w-full" disabled={!accountNames.firstName.trim() || !accountNames.lastName.trim()}>
                  {isSpanish ? "Continuar" : "Continue"}
                </Button>
              </form>
            ) : signup ? (
              <SignUp
                unsafeMetadata={namesCollected ? { accountFirstName: accountNames.firstName.trim(), accountLastName: accountNames.lastName.trim() } : undefined}
                routing="path"
                path={signUpPath}
                signInUrl={`${signInPath}${invitationQuery}`}
                forceRedirectUrl={forceRedirectUrl}
                signInForceRedirectUrl={forceRedirectUrl}
                appearance={clerkAuthAppearance}
              />
            ) : (
              <SignIn
                routing="path"
                path={signInPath}
                signUpUrl={`${signUpPath}${invitationQuery}`}
                forceRedirectUrl={forceRedirectUrl}
                signUpForceRedirectUrl={forceRedirectUrl}
                appearance={clerkAuthAppearance}
              />
            )}
            {!signup && <AuthRecoveryHelp isSpanish={isSpanish} />}
            {invitation ? <a href={`${signup ? signInPath : signUpPath}${invitationQuery}`} className="usg-auth-staff">
              {signup ? (isSpanish ? "Ya tengo cuenta · Iniciar sesión" : "Already have an account · Sign in") : copy.createAccount}
            </a> : <a href={`${basePath}/staff-access`} className="usg-auth-staff">
              {copy.staffAccess}
            </a>}
          </div>
        </section>
        <div className="usg-auth-contact">
          <span>{copy.needHelp}</span>
          <a href={PLATFORM_PHONE_HREF}>{PLATFORM_PHONE}</a>
        </div>
      </main>
      <style>{authStyles}</style>
    </div>
  );
}
