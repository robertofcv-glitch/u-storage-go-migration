import { UserProfile } from "@clerk/react";
import { Redirect } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "react-i18next";
import { clerkProfileAppearance } from "@/components/clerkAppearance";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const brandLogoPath = `${basePath}/brand/v1/logos/official-color.svg`;

export default function ManagedAccount() {
  const { clerkSignedIn, isLoading } = useAuth();
  const { i18n } = useTranslation();
  const isSpanish = (i18n.resolvedLanguage || i18n.language || "en").toLowerCase().startsWith("es");

  if (isLoading) {
    return (
      <main className="usg-account-page" aria-busy="true" aria-label={isSpanish ? "Cargando tu cuenta" : "Loading your account"}>
        <div className="usg-account-loading">
          <div className="usg-account-skeleton usg-account-skeleton-logo" />
          <div className="usg-account-skeleton usg-account-skeleton-title" />
          <div className="usg-account-skeleton usg-account-skeleton-panel" />
        </div>
      </main>
    );
  }

  if (!clerkSignedIn) return <Redirect to={`${basePath}/sign-in`} />;

  return (
    <main className="usg-account-page">
      <div className="usg-account-container">
        <header className="usg-account-header">
          <a className="usg-account-brand" href={`${basePath}/`} aria-label={isSpanish ? "Ir al inicio de U-Storage Go" : "U-Storage Go home"}>
            <img src={brandLogoPath} alt="U-Storage Go" />
          </a>
          <div className="usg-account-intro">
            <p className="usg-account-eyebrow">{isSpanish ? "TU PERFIL" : "YOUR PROFILE"}</p>
            <h1>{isSpanish ? "Cuenta y seguridad" : "Account & security"}</h1>
            <p>
              {isSpanish
                ? "Actualiza tus datos y confirma tu correo para mantener tu mudanza en marcha."
                : "Update your details and confirm your email to keep your move on track."}
            </p>
          </div>
        </header>
        <section className="usg-account-profile" aria-label={isSpanish ? "Configuración de cuenta" : "Account settings"}>
          <UserProfile
            routing="path"
            path={`${basePath}/account`}
            appearance={clerkProfileAppearance}
          />
        </section>
      </div>
    </main>
  );
}
