import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";

export function IdentityAccessStatus() {
  const { i18n } = useTranslation();
  const isSpanish = (i18n.resolvedLanguage || i18n.language).toLowerCase().startsWith("es");
  const { identityError, retryIdentity, logout } = useAuth();
  const isEmbedded = window.top !== window.self;
  const [retrying, setRetrying] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const errorInfo = identityError as (Error & { status?: number; code?: string }) | null;
  const requiresVerification = errorInfo?.code === "EMAIL_VERIFICATION_REQUIRED" || errorInfo?.status === 403;
  const bridgeUnavailable = errorInfo?.status === 503 || errorInfo?.code === "IDENTITY_BRIDGE_UNAVAILABLE";

  const copy = isSpanish
    ? requiresVerification
      ? {
          eyebrow: "VERIFICACIÓN REQUERIDA",
          title: "Confirma tu correo para continuar.",
          description: "La sesión está activa, pero la aplicación todavía no puede habilitar tu cuenta. Verifica el correo desde la página segura de tu perfil y vuelve a intentarlo.",
          retry: "Ya lo verifiqué · Reintentar",
          account: "Abrir cuenta segura",
        }
      : bridgeUnavailable
        ? {
            eyebrow: "CONEXIÓN DE CUENTA",
            title: "No pudimos conectar tu cuenta todavía.",
            description: "Tu sesión de Clerk sigue activa, pero el servicio de cuenta no respondió. Inténtalo de nuevo en un momento o cierra sesión.",
            retry: "Reintentar conexión",
            account: "Abrir cuenta segura",
          }
        : {
            eyebrow: "ACCESO A LA CUENTA",
            title: "No pudimos cargar tu perfil.",
            description: "La sesión sigue activa. Reintenta la conexión o abre la configuración segura de tu cuenta.",
            retry: "Reintentar",
            account: "Abrir cuenta segura",
          }
    : requiresVerification
      ? {
          eyebrow: "VERIFICATION REQUIRED",
          title: "Confirm your email to continue.",
          description: "Your session is active, but the app cannot enable your account yet. Verify your email on the secure profile page, then retry.",
          retry: "I verified it · Retry",
          account: "Open secure account",
        }
      : bridgeUnavailable
        ? {
            eyebrow: "ACCOUNT CONNECTION",
            title: "We couldn't connect your account yet.",
            description: "Your Clerk session is active, but the account service did not respond. Retry in a moment or sign out.",
            retry: "Retry connection",
            account: "Open secure account",
          }
        : {
            eyebrow: "ACCOUNT ACCESS",
            title: "We couldn't load your profile.",
            description: "Your session is still active. Retry the connection or open your secure account settings.",
            retry: "Retry",
            account: "Open secure account",
          };

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await retryIdentity();
    } finally {
      setRetrying(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-[#fbf9f6] px-5 py-12 text-[#24152e]">
      <section role="alert" className="w-full max-w-xl rounded-3xl border border-[#e6dfea] bg-[#fffdfa] p-7 shadow-[0_22px_65px_#4e20690e] sm:p-10">
        <div className="mb-5 h-1 w-12 rounded-full bg-[#ff6c00]" />
        <p className="text-xs font-bold tracking-[.18em] text-[#4e2069]">{copy.eyebrow}</p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight text-[#4e2069]">{copy.title}</h1>
        <p className="mt-4 text-sm leading-7 text-[#6d6075]">{copy.description}</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Button onClick={handleRetry} disabled={retrying || signingOut} className="h-11 bg-[#4e2069] text-white hover:bg-[#3f1957]">
            {retrying ? (isSpanish ? "Conectando…" : "Retrying…") : copy.retry}
          </Button>
          <Button asChild variant="outline" disabled={retrying || signingOut} className="h-11 border-[#d9d0df] text-[#4e2069]">
            <a href="/account" target={isEmbedded ? "_blank" : undefined} rel={isEmbedded ? "noreferrer" : undefined}>{copy.account}</a>
          </Button>
          <Button onClick={handleSignOut} disabled={retrying || signingOut} variant="ghost" className="h-11 text-[#6d6075]">
            {signingOut ? (isSpanish ? "Cerrando sesión…" : "Signing out…") : (isSpanish ? "Cerrar sesión" : "Sign out")}
          </Button>
        </div>
      </section>
    </main>
  );
}
