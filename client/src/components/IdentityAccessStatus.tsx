import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const brandLogoPath = `${basePath}/brand/v1/logos/official-color.svg`;

export function IdentityAccessStatus({ noAdminPages = false }: { noAdminPages?: boolean }) {
  const { i18n } = useTranslation();
  const isSpanish = (i18n.resolvedLanguage || i18n.language || "en").toLowerCase().startsWith("es");
  const { identityError, retryIdentity, logout, identityRecoveryState } = useAuth();
  const reconnecting = identityRecoveryState === "reconnecting";
  const isEmbedded = window.top !== window.self;
  const [retrying, setRetrying] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const errorInfo = identityError as (Error & { status?: number; code?: string; requestId?: string }) | null;
  const supportReference = errorInfo?.requestId && /^[0-9a-f-]{36}$/.test(errorInfo.requestId)
    ? errorInfo.requestId : null;
  const requiresStaffSignup = errorInfo?.code === "STAFF_SIGNUP_REQUIRED";
  const accountUnavailable = errorInfo?.code === "ACCOUNT_UNAVAILABLE";
  const requiresVerification = !requiresStaffSignup && errorInfo?.code === "EMAIL_VERIFICATION_REQUIRED";
  const connectionUnavailable = [429, 502, 503, 504].includes(errorInfo?.status || 0) || errorInfo?.code === "IDENTITY_BRIDGE_UNAVAILABLE";

  const copy = accountUnavailable ? {
    eyebrow: isSpanish ? "ACCESO BLOQUEADO" : "ACCESS BLOCKED",
    title: isSpanish ? "Tu cuenta no está disponible." : "Your account is unavailable.",
    description: isSpanish
      ? "El acceso a todos tus perfiles de plataforma está bloqueado. Iniciar sesión otra vez o cambiar de perfil o empresa no lo restablece. Contacta a un administrador. La suspensión conserva el historial y no borra información ya descargada."
      : "Access to all your platform profiles is blocked. Signing in again or switching profile or company will not restore it. Contact an administrator. Suspension preserves history and does not erase previously downloaded information.",
    retry: isSpanish ? "Comprobar acceso" : "Check access",
    account: isSpanish ? "Volver al inicio" : "Back to home",
  } : noAdminPages
    ? isSpanish
      ? {
          eyebrow: "ACCESO ADMINISTRATIVO",
          title: "No hay secciones disponibles.",
          description: "Tu rol seleccionado no tiene acceso a ninguna sección administrativa. No cambiamos tu rol ni tus permisos. Vuelve a comprobar el acceso o cierra sesión.",
          retry: "Comprobar acceso",
          account: "Volver al inicio",
        }
      : {
          eyebrow: "ADMINISTRATIVE ACCESS",
          title: "No sections available.",
          description: "Your selected role has no accessible administrative sections. Your role and permissions have not changed. Check access again or sign out.",
          retry: "Check access",
          account: "Back to home",
        }
    : isSpanish
    ? requiresStaffSignup
      ? {
          eyebrow: "REGISTRO DE SOCIOS Y ADMINISTRADORES",
          title: "No pudimos validar tu acceso.",
          description: "Tu sesión está activa y no necesitas completar un perfil en Clerk ni crear otra contraseña. Vuelve a comprobar el acceso. Los permisos y la aprobación se administran en la aplicación.",
          retry: "Volver a comprobar acceso",
          account: "Volver al inicio",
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
            description: "No pudimos recuperar los datos de tu cuenta. Inténtalo de nuevo en un momento. No necesitas cambiar la configuración de tu cuenta.",
            retry: "Reintentar conexión",
            account: "Abrir mi cuenta",
          }
        : {
            eyebrow: "ACCESO A TU CUENTA",
            title: "No pudimos cargar tu perfil.",
            description: "No pudimos validar el acceso. Vuelve a intentarlo o solicita ayuda a soporte. La configuración de tu cuenta no cambia tus permisos.",
            retry: "Volver a intentar",
            account: "Abrir mi cuenta",
          }
    : requiresStaffSignup
      ? {
          eyebrow: "PARTNER AND ADMIN SIGNUP",
          title: "We couldn't verify your access.",
          description: "Your session is active. No Clerk profile setup or additional password is required. Check access again. Permissions and approval are managed in the app.",
          retry: "Check access again",
          account: "Back to home",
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
            description: "We couldn’t retrieve your account details. Try again in a moment. You don’t need to change your account settings.",
            retry: "Retry connection",
            account: "Open my account",
          }
        : {
            eyebrow: "ACCOUNT ACCESS",
            title: "We couldn’t load your profile.",
            description: "We couldn’t verify access. Try again or contact support. Account settings do not change your permissions.",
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
        <h1>{reconnecting ? (isSpanish ? "Reconectando tu cuenta…" : "Reconnecting your account…") : copy.title}</h1>
        <p className="usg-access-description">{reconnecting
          ? (isSpanish ? "La comprobación de tu cuenta falló temporalmente. Estamos reintentando con un límite. El acceso privado permanece cerrado; no se reenviará ninguna acción."
            : "Account verification temporarily failed. We’re retrying a limited number of times. Private access stays closed; no action will be resubmitted.")
          : connectionUnavailable
            ? (isSpanish ? "No pudimos verificar tu cuenta. Los reintentos automáticos terminaron o no aplican. Esto no confirma que tu sesión haya caducado. Puedes reintentar manualmente."
              : "We couldn’t verify your account. Automatic retries have stopped or do not apply. This does not confirm that your session expired. You can retry manually.")
            : copy.description}</p>
        {supportReference && (
          <p className="mt-3 break-all text-xs text-muted-foreground">
            {isSpanish ? "Referencia de soporte" : "Support reference"}: {supportReference}
          </p>
        )}
        {actionError && <p role="status" className="mt-4 text-sm text-destructive">{actionError}</p>}
        <div className="usg-access-actions">
          <Button onClick={handleRetry} disabled={reconnecting || retrying || signingOut} className="usg-access-primary">
            {reconnecting || retrying ? (isSpanish ? "Conectando…" : "Connecting…") : copy.retry}
          </Button>
          <Button asChild variant="outline" className="usg-access-account">
            <a
              href={requiresVerification ? `${basePath}/account` : `${basePath}/`}
              target={isEmbedded ? "_blank" : undefined}
              rel={isEmbedded ? "noreferrer" : undefined}
            >
              {requiresVerification ? copy.account : (isSpanish ? "Volver al inicio" : "Back to home")}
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
