import { SignIn, SignUp } from "@clerk/react";
import { ArrowLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { IdentityAccessStatus } from "@/components/IdentityAccessStatus";
import { clerkAuthAppearance } from "@/components/clerkAppearance";
import { PostSignInRedirect } from "@/components/PostSignInRedirect";
import { AUTH_BACK_STORAGE_KEY, getAuthBackHref } from "@/lib/authBackNavigation";
import { PLATFORM_PHONE, PLATFORM_PHONE_HREF } from "@shared/platformContact";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const signInPath = `${basePath}/sign-in`;
const signUpPath = `${basePath}/sign-up`;
const brandLogoPath = `${basePath}/brand/v1/logos/official-color.svg`;

export interface ManagedSignInProps {
  signup?: boolean;
}

export default function ManagedSignIn({ signup = false }: ManagedSignInProps) {
  const { i18n } = useTranslation();
  const isSpanish = (i18n.resolvedLanguage || i18n.language || "en").toLowerCase().startsWith("es");
  const { clerkSignedIn, identityError, isLoading } = useAuth();
  const forceRedirectUrl = "/auth/continue";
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
        secureAccess: "Acceso seguro a tu cuenta",
        memberAccess: "TU MUDANZA, MÁS SENCILLA",
        signupHeadline: "Haz espacio para lo que sigue.",
        signinHeadline: "Qué gusto tenerte de vuelta.",
        signupDescription: "Crea tu cuenta y mantén cada detalle de tu mudanza en un solo lugar.",
        signinDescription: "Inicia sesión para retomar tu proceso y encontrar todos los detalles de tu mudanza.",
        createAccount: "Crear cuenta",
        welcomeBack: "Te damos la bienvenida",
        tagline: "Espacio para tu siguiente capítulo.",
        footer: "Un poco más de espacio. Mucho menos de qué preocuparse.",
        language: "English",
        languageLabel: "Cambiar idioma a inglés",
        staffAccess: "¿Eres parte del personal? Solicita acceso al espacio de trabajo",
        back: "Volver",
      }
    : {
        secureAccess: "Secure account access",
        memberAccess: "YOUR MOVE, MADE SIMPLE",
        signupHeadline: "Make room for what’s next.",
        signinHeadline: "Good to have you back.",
        signupDescription: "Create your account and keep every detail of your move in one place.",
        signinDescription: "Sign in to pick up where you left off, with your move details right at hand.",
        createAccount: "Create account",
        welcomeBack: "Welcome back",
        tagline: "Space for the next chapter.",
        footer: "A little more space. A lot less to worry about.",
        language: "Español",
        languageLabel: "Switch language to Spanish",
        staffAccess: "Are you staff? Request workspace access",
        back: "Back",
      };

  if (isLoading) return (
    <main className="usg-auth-page">
      <a
        href={backHref}
        className="usg-auth-back usg-auth-back-loading"
        aria-label={copy.back}
      >
        <ArrowLeft aria-hidden="true" size={17} />
        <span>{copy.back}</span>
      </a>
      <div role="status" className="flex min-h-[70dvh] items-center justify-center text-sm text-[var(--usg-muted)]">
        {isSpanish ? "Comprobando tu sesión…" : "Checking your session…"}
      </div>
      <style>{`
        .usg-auth-page { min-height: 100dvh; padding: 28px clamp(22px, 6.3vw, 92px) 20px; color: var(--usg-ink); background: var(--usg-paper); font-family: Montserrat, system-ui, sans-serif; }
        .usg-auth-back { display: inline-flex; align-items: center; gap: 9px; color: var(--usg-purple); font-size: 13px; font-weight: 700; text-decoration: none; }
        .usg-auth-back:focus-visible { outline: 3px solid var(--usg-purple); outline-offset: 4px; border-radius: 4px; }
        .usg-auth-back:hover { text-decoration: underline; text-underline-offset: 4px; }
        @media (max-width: 800px) { .usg-auth-page { padding: 18px; } }
      `}</style>
    </main>
  );
  if (clerkSignedIn && identityError) return <IdentityAccessStatus />;
  if (clerkSignedIn) return <PostSignInRedirect />;

  return (
    <main className="usg-auth-page">
      <div className="usg-auth-topline">
         <a className="usg-auth-brand" href={`${basePath}/`}>
          <img src={brandLogoPath} alt="U-Storage Go" />
        </a>
        <div className="usg-auth-top-actions">
          <span className="usg-auth-topnote">{copy.secureAccess}</span>
          <button
            type="button"
            className="usg-auth-language"
            aria-label={copy.languageLabel}
            onClick={() => void i18n.changeLanguage(isSpanish ? "en" : "es")}
          >
            {copy.language}
          </button>
        </div>
      </div>

      <section className="usg-auth-grid">
        <div className="usg-auth-story">
          <span className="usg-auth-eyebrow">
            {copy.memberAccess}
          </span>
          <h1>
            {signup
              ? copy.signupHeadline
              : copy.signinHeadline}
          </h1>
          <p>
            {signup
              ? copy.signupDescription
              : copy.signinDescription}
          </p>
          <div className="usg-auth-caption">
            <span className="usg-auth-caption-mark" />
            <span>{copy.tagline}</span>
          </div>
        </div>

        <div className="usg-auth-form">
          <a href={backHref} className="usg-auth-back" aria-label={copy.back}>
            <ArrowLeft aria-hidden="true" size={17} />
            <span>{copy.back}</span>
          </a>
          <div className="usg-auth-form-heading">
            <span>{signup
              ? copy.createAccount
              : copy.welcomeBack}
            </span>
            <span className="usg-auth-form-accent" />
          </div>
          {signup ? (
            <SignUp
              routing="path"
              path={signUpPath}
              signInUrl={signInPath}
              forceRedirectUrl={forceRedirectUrl}
              appearance={clerkAuthAppearance}
            />
          ) : (
            <SignIn
              routing="path"
              path={signInPath}
              signUpUrl={signUpPath}
              forceRedirectUrl={forceRedirectUrl}
              appearance={clerkAuthAppearance}
            />
          )}
          <a
            href="/staff-access"
            className="mt-5 block text-center text-xs font-semibold text-[var(--usg-purple)] underline-offset-4 hover:underline"
          >
            {copy.staffAccess}
          </a>
        </div>
      </section>

      <footer className="usg-auth-footer">
        <span>{copy.footer} <a href={PLATFORM_PHONE_HREF} className="underline underline-offset-4">{PLATFORM_PHONE}</a></span>
      </footer>

      <style>{`
        .usg-auth-page {
          --auth-purple: var(--usg-purple);
          --auth-ink: var(--usg-ink);
          --auth-paper: var(--usg-paper);
          --auth-lavender: var(--usg-lavender);
          --auth-orange: var(--usg-orange);
          min-height: 100dvh;
          overflow-x: hidden;
          overflow-y: auto;
          position: relative;
          padding: 28px clamp(22px, 6.3vw, 92px) 20px;
          color: var(--auth-ink);
          background: var(--auth-paper);
          font-family: Montserrat, system-ui, sans-serif;
        }
        .usg-auth-page::before {
          content: "";
          position: absolute;
          z-index: 0;
          width: min(60vw, 760px);
          aspect-ratio: 1;
          top: 13%;
          left: -34%;
          border-radius: 50%;
          background: radial-gradient(circle, var(--usg-lavender) 0 42%, transparent 42.4%);
          pointer-events: none;
        }
        .usg-auth-topline, .usg-auth-grid, .usg-auth-footer { position: relative; z-index: 1; }
        .usg-auth-top-actions { display: flex; align-items: center; gap: 18px; }
        .usg-auth-language {
          border: 1px solid var(--usg-border);
          border-radius: 999px;
          padding: 7px 12px;
          color: var(--auth-purple);
          background: var(--usg-paper);
          font: inherit;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
        }
        .usg-auth-language:focus-visible, .usg-auth-brand:focus-visible {
          outline: 3px solid var(--usg-purple);
          outline-offset: 4px;
        }
        .usg-auth-back {
          display: inline-flex;
          align-items: center;
          gap: 9px;
          margin: 0 8px 16px;
          color: var(--auth-purple);
          font-size: 12px;
          font-weight: 700;
          text-decoration: none;
        }
        .usg-auth-back:hover { text-decoration: underline; text-underline-offset: 4px; }
        .usg-auth-back:focus-visible {
          outline: 3px solid var(--usg-purple);
          outline-offset: 4px;
          border-radius: 4px;
        }
        .usg-auth-language:hover { background: var(--auth-lavender); }
        .usg-auth-topline {
          display: flex;
          align-items: center;
          justify-content: space-between;
          max-width: 1320px;
          margin: 0 auto;
        }
        .usg-auth-brand {
          display: inline-flex;
          align-items: center;
          width: clamp(168px, 21vw, 232px);
          text-decoration: none;
        }
        .usg-auth-brand img { display: block; width: 100%; height: auto; }
        .usg-auth-topnote {
          color: var(--usg-muted);
          font-size: 11px;
          font-weight: 600;
          letter-spacing: .12em;
          text-transform: uppercase;
        }
        .usg-auth-grid {
          display: grid;
          grid-template-columns: minmax(280px, 1fr) minmax(360px, 480px);
          gap: clamp(42px, 9vw, 142px);
          align-items: center;
          max-width: 1120px;
          min-height: calc(100dvh - 112px);
          margin: 0 auto;
          padding: 32px 0 48px;
        }
        .usg-auth-story { position: relative; min-height: 520px; display: flex; flex-direction: column; justify-content: center; }
        .usg-auth-eyebrow {
          color: var(--auth-orange);
          font-size: 11px;
          font-weight: 700;
          letter-spacing: .19em;
          margin-bottom: 23px;
        }
        .usg-auth-story h1 {
          position: relative;
          z-index: 1;
          max-width: 570px;
          margin: 0;
          color: var(--auth-purple);
          font-size: clamp(42px, 5.7vw, 72px);
          line-height: .99;
          font-weight: 700;
          letter-spacing: -.065em;
        }
        .usg-auth-story > p {
          position: relative;
          z-index: 1;
          max-width: 390px;
          margin: 24px 0 0;
          color: var(--usg-muted);
          font-size: 15px;
          line-height: 1.8;
        }
        .usg-auth-caption {
          display: flex;
          align-items: center;
          gap: 11px;
          position: absolute;
          left: 0;
          bottom: 14px;
          color: var(--auth-purple);
          font-size: 12px;
          font-weight: 600;
          letter-spacing: .02em;
        }
        .usg-auth-caption-mark { width: 23px; height: 2px; background: var(--auth-orange); }
        .usg-auth-form {
          position: relative;
          width: 100%;
          padding: 18px 18px 20px;
          border: 1px solid color-mix(in srgb, var(--usg-purple) 12%, var(--usg-border));
          border-radius: 22px;
          background: var(--usg-paper);
          box-shadow: 0 22px 65px color-mix(in srgb, var(--usg-purple) 8%, transparent), 0 3px 10px color-mix(in srgb, var(--usg-purple) 6%, transparent);
          animation: usg-auth-arrive .55s cubic-bezier(.2,.8,.2,1) both;
        }
        .usg-auth-form-heading {
          display: flex;
          align-items: center;
          gap: 11px;
          margin: 0 8px 2px;
          color: var(--auth-purple);
          font-size: 11px;
          font-weight: 700;
          letter-spacing: .16em;
          text-transform: uppercase;
        }
        .usg-auth-form-accent { width: 24px; height: 2px; background: var(--auth-orange); }
        .usg-auth-footer {
          display: flex;
          align-items: center;
          justify-content: space-between;
          max-width: 1320px;
          margin: 0 auto;
          color: color-mix(in srgb, var(--usg-muted) 76%, var(--usg-paper));
          font-size: 10px;
          letter-spacing: .02em;
        }
        @keyframes usg-auth-arrive {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @media (max-width: 800px) {
          .usg-auth-page { padding: 18px 18px 16px; }
          .usg-auth-topnote { display: none; }
          .usg-auth-grid {
            grid-template-columns: minmax(0, 1fr);
            gap: 24px;
            max-width: 500px;
            min-height: auto;
            padding: 54px 0 30px;
          }
          .usg-auth-story { min-height: auto; padding-bottom: 14px; }
          .usg-auth-story h1 { max-width: 500px; font-size: clamp(39px, 11vw, 58px); }
          .usg-auth-story > p { max-width: 440px; margin-top: 14px; font-size: 14px; }
          .usg-auth-brand { width: 176px; }
          .usg-auth-caption { position: relative; bottom: auto; margin-top: 21px; }
          .usg-auth-form { padding: 13px 10px 15px; border-radius: 18px; }
          .usg-auth-footer { justify-content: flex-end; gap: 12px; font-size: 9px; }
        }
        @media (prefers-reduced-motion: reduce) {
          .usg-auth-form { animation: none; }
        }
      `}</style>
    </main>
  );
}
