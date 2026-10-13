import { SignIn, SignUp } from "@clerk/react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { IdentityAccessStatus } from "@/components/IdentityAccessStatus";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const signInPath = `${basePath}/sign-in`;
const signUpPath = `${basePath}/sign-up`;

function getSafeReturnUrl(): string {
  const fallback = "/dashboard";
  try {
    const requested = window.sessionStorage.getItem("launch_return_to");
    if (!requested || !requested.startsWith("/") || requested.startsWith("//")) {
      return fallback;
    }
    const resolved = new URL(requested, window.location.origin);
    return resolved.origin === window.location.origin
      ? `${resolved.pathname}${resolved.search}${resolved.hash}`
      : fallback;
  } catch {
    return fallback;
  }
}

export interface ManagedSignInProps {
  signup?: boolean;
}

export default function ManagedSignIn({ signup = false }: ManagedSignInProps) {
  const { i18n } = useTranslation();
  const isSpanish = (i18n.resolvedLanguage || i18n.language || "en").toLowerCase().startsWith("es");
  const { clerkSignedIn, identityError } = useAuth();
  const forceRedirectUrl = getSafeReturnUrl();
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
      };

  if (clerkSignedIn && identityError) return <IdentityAccessStatus />;

  return (
    <main className="usg-auth-page">
      <div className="usg-auth-topline">
        <a className="usg-auth-brand" href={`${basePath}/`}>
          <img src={`${basePath}/logo.svg`} alt="U-Storage Go" />
          <span>U-Storage <b>Go</b></span>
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
          <div className="usg-auth-orbit" aria-hidden="true">
            <span className="usg-auth-orbit-ring usg-auth-orbit-ring-one" />
            <span className="usg-auth-orbit-ring usg-auth-orbit-ring-two" />
            <span className="usg-auth-orbit-dot" />
            <span className="usg-auth-orbit-label">U·S</span>
          </div>
          <div className="usg-auth-caption">
            <span className="usg-auth-caption-mark" />
            <span>{copy.tagline}</span>
          </div>
        </div>

        <div className="usg-auth-form">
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
            />
          ) : (
            <SignIn
              routing="path"
              path={signInPath}
              signUpUrl={signUpPath}
              forceRedirectUrl={forceRedirectUrl}
            />
          )}
        </div>
      </section>

      <footer className="usg-auth-footer">
        <span>U-Storage Go</span>
        <span>{copy.footer}</span>
      </footer>

      <style>{`
        .usg-auth-page {
          --auth-purple: #4e2069;
          --auth-ink: #24152e;
          --auth-paper: #fbf9f6;
          --auth-lavender: #f4eff7;
          --auth-orange: #ff6c00;
          min-height: 100dvh;
          overflow: hidden;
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
          background: radial-gradient(circle, #f4eff7 0 42%, transparent 42.4%);
          pointer-events: none;
        }
        .usg-auth-topline, .usg-auth-grid, .usg-auth-footer { position: relative; z-index: 1; }
        .usg-auth-top-actions { display: flex; align-items: center; gap: 18px; }
        .usg-auth-language {
          border: 1px solid #d9d0df;
          border-radius: 999px;
          padding: 7px 12px;
          color: var(--auth-purple);
          background: #fffdfa;
          font: inherit;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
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
          color: var(--auth-ink);
          display: inline-flex;
          align-items: center;
          gap: 10px;
          font-size: 17px;
          font-weight: 700;
          letter-spacing: -0.045em;
          text-decoration: none;
        }
        .usg-auth-brand img { width: 38px; height: 38px; }
        .usg-auth-brand b { color: var(--auth-orange); }
        .usg-auth-topnote {
          color: #6d6075;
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
          color: #6d6075;
          font-size: 15px;
          line-height: 1.8;
        }
        .usg-auth-orbit {
          position: absolute;
          z-index: 0;
          width: min(29vw, 340px);
          height: min(29vw, 340px);
          right: -4%;
          bottom: 12%;
          display: grid;
          place-items: center;
          opacity: .82;
          pointer-events: none;
        }
        .usg-auth-orbit-ring {
          position: absolute;
          inset: 0;
          border: 1px solid #d9d0df;
          border-radius: 50%;
          transform: rotate(-28deg) scaleY(.64);
        }
        .usg-auth-orbit-ring-two {
          transform: rotate(42deg) scaleY(.64);
          border-color: #e7dfe9;
        }
        .usg-auth-orbit-label {
          display: grid;
          place-items: center;
          width: 94px;
          height: 94px;
          border: 1px solid #e0d4e6;
          border-radius: 50%;
          background: var(--auth-paper);
          color: var(--auth-purple);
          font-size: 24px;
          font-weight: 700;
          letter-spacing: -.08em;
        }
        .usg-auth-orbit-dot {
          position: absolute;
          top: 19%;
          right: 18%;
          width: 13px;
          height: 13px;
          border-radius: 50%;
          background: var(--auth-orange);
          box-shadow: 0 0 0 8px #ff6c001a;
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
          border: 1px solid #e6dfea;
          border-radius: 22px;
          background: #fffdfa;
          box-shadow: 0 22px 65px #4e20690e, 0 3px 10px #4e20690a;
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
          color: #817688;
          font-size: 10px;
          letter-spacing: .02em;
        }
        .usg-auth-footer span:first-child { color: var(--auth-purple); font-weight: 700; }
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
          .usg-auth-orbit { width: 150px; height: 150px; right: -3px; bottom: -17px; opacity: .5; }
          .usg-auth-orbit-label { width: 54px; height: 54px; font-size: 17px; }
          .usg-auth-caption { position: relative; bottom: auto; margin-top: 21px; }
          .usg-auth-form { padding: 13px 10px 15px; border-radius: 18px; }
          .usg-auth-footer { gap: 12px; font-size: 9px; }
          .usg-auth-footer span:last-child { text-align: right; }
        }
        @media (prefers-reduced-motion: reduce) {
          .usg-auth-form { animation: none; }
        }
      `}</style>
    </main>
  );
}
