import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const brandLogoPath = `${basePath}/brand/v1/logos/official-color.svg`;

export function IdentityAccessStatus() {
  const { i18n } = useTranslation();
  const isSpanish = (i18n.resolvedLanguage || i18n.language || "en").toLowerCase().startsWith("es");
  const { identityError, retryIdentity, logout } = useAuth();
  const isEmbedded = window.top !== window.self;
  const [retrying, setRetrying] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const errorInfo = identityError as (Error & { status?: number; code?: string; requestId?: string }) | null;
  const supportReference = errorInfo?.requestId && /^[0-9a-f-]{36}$/.test(errorInfo.requestId)
    ? errorInfo.requestId : null;
  const requiresStaffSignup = errorInfo?.code === "STAFF_SIGNUP_REQUIRED";
  const requiresVerification = !requiresStaffSignup && (errorInfo?.code === "EMAIL_VERIFICATION_REQUIRED" || errorInfo?.status === 403);
  const connectionUnavailable = errorInfo?.status === 503 || errorInfo?.code === "IDENTITY_BRIDGE_UNAVAILABLE";

  const copy = isSpanish
    ? requiresStaffSignup
      ? {
          eyebrow: "REGISTRO DE SOCIOS Y ADMINISTRADORES",
          title: "Completa tu cuenta antes de continuar.",
          description: "Usa Google con tu correo verificado o configura una contraseña. Si entraste solo con un código de correo, cierra sesión y vuelve a entrar con Google. El registro completo y la aprobación de acceso siguen siendo obligatorios.",
          retry: "Volver a comprobar acceso",
          account: "Configurar una contraseña",
        }
      : requiresVerification
      ? {
          eyebrow: "CONFIRMACIÓN PENDIENTE",
          title: "Confirma tu correo para continuar.",
          description: "Tu sesión está activa, pero aún no podemos habilitar tu cuenta. Confirma tu correo desde la configuración segura y vuelve a intentarlo.",
          retry: "Ya lo confirmé · Reintentar",
          account: "Abrir mi cuenta",
        }
      : connectionUnavailable
        ? {
            eyebrow: "NO PUDIMOS CONECTAR",
            title: "Tu cuenta no está disponible por ahora.",
            description: "No pudimos recuperar los datos de tu cuenta. Inténtalo de nuevo en un momento o vuelve a iniciar sesión.",
            retry: "Reintentar conexión",
            account: "Abrir mi cuenta",
          }
        : {
            eyebrow: "ACCESO A TU CUENTA",
            title: "No pudimos cargar tu perfil.",
            description: "Tu sesión sigue activa. Vuelve a intentarlo o abre la configuración segura de tu cuenta.",
            retry: "Volver a intentar",
            account: "Abrir mi cuenta",
          }
    : requiresStaffSignup
      ? {
          eyebrow: "PARTNER AND ADMIN SIGNUP",
          title: "Complete your account before continuing.",
          description: "Use Google with your verified email or set a password. If you signed in using only an email code, sign out and sign back in with Google. Full onboarding and access approval are still required.",
          retry: "Check access again",
          account: "Set a password",
        }
      : requiresVerification
      ? {
          eyebrow: "CONFIRMATION NEEDED",
          title: "Confirm your email to continue.",
          description: "Your session is active, but we can’t enable your account yet. Confirm your email in secure account settings, then try again.",
          retry: "Confirmed · Try again",
          account: "Open my account",
        }
      : connectionUnavailable
        ? {
            eyebrow: "CONNECTION UNAVAILABLE",
            title: "Your account isn’t available right now.",
            description: "We couldn’t retrieve your account details. Try again in a moment or sign in again.",
            retry: "Retry connection",
            account: "Open my account",
          }
        : {
            eyebrow: "ACCOUNT ACCESS",
            title: "We couldn’t load your profile.",
            description: "Your session is still active. Try again or open your secure account settings.",
            retry: "Try again",
            account: "Open my account",
          };

  const handleRetry = async () => {
    setActionError(null);
    setRetrying(true);
    try {
      await retryIdentity();
    } catch {
      setActionError(isSpanish ? "No pudimos conectar tu cuenta. Vuelve a intentarlo." : "We couldn’t connect your account. Please try again.");
    } finally {
      setRetrying(false);
    }
  };

  const handleSignOut = async () => {
    setActionError(null);
    setSigningOut(true);
    try {
      await logout();
    } catch {
      setActionError(isSpanish ? "No pudimos cerrar tu sesión. Vuelve a intentarlo." : "We couldn’t sign you out. Please try again.");
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <main className="usg-access-page">
      <header className="usg-access-header">
        <a href={`${basePath}/`} aria-label={isSpanish ? "Ir al inicio de U-Storage Go" : "U-Storage Go home"}>
          <img src={brandLogoPath} alt="U-Storage Go" />
        </a>
      </header>
      <section role="alert" className="usg-access-card">
        <div className="usg-access-rule" />
        <p className="usg-access-eyebrow">{copy.eyebrow}</p>
        <h1>{copy.title}</h1>
        <p className="usg-access-description">{copy.description}</p>
        {supportReference && (
          <p className="mt-3 break-all text-xs text-muted-foreground">
            {isSpanish ? "Referencia de soporte" : "Support reference"}: {supportReference}
          </p>
        )}
        {actionError && <p role="status" className="mt-4 text-sm text-destructive">{actionError}</p>}
        <div className="usg-access-actions">
          <Button onClick={handleRetry} disabled={retrying || signingOut} className="usg-access-primary">
            {retrying ? (isSpanish ? "Conectando…" : "Connecting…") : copy.retry}
          </Button>
          <Button asChild variant="outline" className="usg-access-account">
            <a
              href={`${basePath}/account`}
              target={isEmbedded ? "_blank" : undefined}
              rel={isEmbedded ? "noreferrer" : undefined}
            >
              {copy.account}
            </a>
          </Button>
          <Button onClick={handleSignOut} disabled={retrying || signingOut} variant="ghost" className="usg-access-signout">
            {signingOut ? (isSpanish ? "Cerrando sesión…" : "Signing out…") : (isSpanish ? "Cerrar sesión" : "Sign out")}
          </Button>
        </div>
      </section>
    </main>
  );
}
