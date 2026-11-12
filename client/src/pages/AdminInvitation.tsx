import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CircleAlert, LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { platformRoleLabel } from "@shared/platformAdmin";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { apiRequest } from "@/lib/queryClient";
import { currentStaffWorkspace, roleDashboard } from "@/lib/authRedirect";
import { clearPlatformInvitationReturn, preparePlatformInvitationContext, rememberPlatformInvitationReturn, takePlatformInvitationToken } from "@/lib/platformInvitationContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface InvitationStatus {
  status: string;
  roleName?: string;
  fullName?: string;
  code?: string;
  email?: string;
  canAccept?: boolean;
  canContinue?: boolean;
}
interface ApiProblem { message?: string; code?: string; error?: { message?: string; code?: string } }
interface ParsedProblem { message: string; code?: string }

function parseProblem(error: unknown, fallback: string): ParsedProblem {
  if (!(error instanceof Error)) return { message: fallback };
  const raw = error.message.replace(/^\d{3}:\s*/, "");
  try {
    const payload = JSON.parse(raw) as ApiProblem;
    return { message: payload.message || payload.error?.message || fallback, code: payload.code || payload.error?.code };
  } catch {
    return { message: raw || fallback };
  }
}

export default function AdminInvitation() {
  const { i18n } = useTranslation();
  const es = (i18n.resolvedLanguage || i18n.language).toLowerCase().startsWith("es");
  const auth = useAuth();
  const [, setLocation] = useLocation();
  const started = useRef(false);
  const [contextReady, setContextReady] = useState(false);
  const [contextError, setContextError] = useState("");
  const [acceptError, setAcceptError] = useState("");
  const [workspaceError, setWorkspaceError] = useState("");
  const [openingWorkspace, setOpeningWorkspace] = useState(false);
  const [activating, setActivating] = useState(false);
  const activationStarted = useRef(false);

  const establishContext = useCallback(async (token?: string) => {
    setContextError("");
    try {
      await preparePlatformInvitationContext(token);
      setContextReady(true);
    } catch (error) {
      const problem = parseProblem(error, es ? "No se pudo preparar esta invitación." : "This invitation could not be prepared.");
      setContextError(problem.code ? `${problem.message} · ${es ? "Código" : "Code"}: ${problem.code}` : problem.message);
    }
  }, [es]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const fragment = takePlatformInvitationToken();
    void establishContext(fragment || undefined);
  }, [establishContext]);

  const sessionScope = auth.sessionId || "public";
  const statusQuery = useQuery<InvitationStatus>({
    queryKey: ["/api/platform-invitation/status", sessionScope, auth.user?.id],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/platform-invitation/status", { credentials: "include", signal });
      if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
      return response.json() as Promise<InvitationStatus>;
    },
    enabled: contextReady && !auth.isLoading && !auth.identityError,
    staleTime: 0,
    retry: false,
  });
  const saveReturn = () => {
    rememberPlatformInvitationReturn();
  };
  const status = statusQuery.data;
  const existingWorkspace = !auth.isLoading && auth.clerkSignedIn && !auth.identityError && auth.user
    ? currentStaffWorkspace(auth.user) : null;
  const stateCopy: Record<string, { title: string; detail: string }> = {
    pending: { title: es ? "Tu acceso asignado" : "Your allocated access", detail: es ? "Verifica tu cuenta para entrar al espacio de trabajo." : "Verify your account to enter the workspace." },
    accepted: { title: es ? "Invitación aceptada" : "Invitation accepted", detail: es ? "Esta invitación ya fue aceptada." : "This invitation has already been accepted." },
    revoked: { title: es ? "Invitación revocada" : "Invitation revoked", detail: es ? "El enlace ya no concede acceso. Contacta a un administrador para recibir una nueva invitación." : "This link no longer grants access. Contact an administrator for a new invitation." },
    expired: { title: es ? "Invitación vencida" : "Invitation expired", detail: es ? "El enlace venció. Pide a un administrador que reemplace la invitación." : "This link has expired. Ask an administrator to replace the invitation." },
    invalid: { title: es ? "Invitación no disponible" : "Invitation unavailable", detail: es ? "No pudimos validar esta invitación. Solicita un enlace nuevo al administrador que te invitó." : "We could not validate this invitation. Ask the administrator who invited you for a new link." },
    wrong_email: { title: es ? "Esta cuenta no coincide" : "This account does not match", detail: es ? "La sesión actual no puede aceptar esta invitación. Comprueba la cuenta o pide al administrador una invitación nueva." : "The current session cannot accept this invitation. Check your account or ask the administrator for a new invitation." },
    identity_mismatch: { title: es ? "Esta cuenta no coincide" : "This account does not match", detail: es ? "La sesión actual no puede aceptar esta invitación. Comprueba la cuenta o pide al administrador una invitación nueva." : "The current session cannot accept this invitation. Check your account or ask the administrator for a new invitation." },
    inactive: { title: es ? "La cuenta no está activa" : "Account is inactive", detail: es ? "Esta cuenta no puede aceptar acceso ahora. Contacta a un administrador para revisar el estado." : "This account cannot accept access right now. Contact an administrator to review its status." },
    account_inactive: { title: es ? "La cuenta no está activa" : "Account is inactive", detail: es ? "Esta cuenta no puede aceptar acceso ahora. Contacta a un administrador para revisar el estado." : "This account cannot accept access right now. Contact an administrator to review its status." },
  };
  const normalizedCode = status?.code?.toLowerCase() || "";
  const nonAcceptableState = normalizedCode.includes("inactive")
    ? stateCopy.inactive
    : normalizedCode.includes("email") || normalizedCode.includes("mismatch")
      ? stateCopy.wrong_email
      : stateCopy[normalizedCode] || stateCopy.wrong_email;
  const currentState = (auth.clerkSignedIn &&
    (status?.status === "pending" && status.canAccept === false || status?.status === "accepted" && status.canContinue === false)
    ? nonAcceptableState
    : stateCopy[status?.status || ""]) || {
    title: es ? "No se pudo verificar la invitación" : "Invitation could not be verified",
    detail: es ? "El estado actual no está disponible. Puedes volver a consultar o pedir ayuda al administrador." : "The current status is unavailable. Retry or contact the administrator.",
  };
  const statusError = statusQuery.isError ? parseProblem(statusQuery.error, es ? "No pudimos consultar el estado de la invitación." : "We could not check this invitation's status.") : null;
  const contextLost = ["INVITATION_CONTEXT_REQUIRED", "INVITATION_REPLACED_OR_REVOKED"].includes(statusError?.code || "");
  const identityCode = (auth.identityError as { code?: string } | null)?.code;

  const openExistingWorkspace = async () => {
    setOpeningWorkspace(true);
    setWorkspaceError("");
    try {
      // Re-read current authority rather than using invitation policy or a
      // stale role captured before a revocation. This never accepts a link.
      const fresh = await auth.refetch();
      const destination = !fresh.error && fresh.data?.user
        ? currentStaffWorkspace(fresh.data.user) : null;
      if (!destination) throw new Error(es
        ? "No pudimos confirmar tu acceso actual. Reintenta o pide al administrador revisar tu rol."
        : "We could not confirm your current access. Retry or ask an administrator to review your role.");
      clearPlatformInvitationReturn();
      setLocation(destination, { replace: true });
    } catch (error) {
      setWorkspaceError(parseProblem(error, es ? "No se pudo abrir tu espacio." : "Your workspace could not be opened.").message);
    } finally { setOpeningWorkspace(false); }
  };

  const activate = async () => {
    setActivating(true);
    setAcceptError("");
    try {
      // Always re-read before a retry. A lost POST response may have committed,
      // or another tab may have consumed this invitation. Never replay that grant.
      const current = await statusQuery.refetch();
      if (current.error || !current.data) throw current.error || new Error("Invitation unavailable");
      let ready = current.data;
      if (ready.status === "pending" && ready.canAccept === true) {
        try { await apiRequest("POST", "/api/platform-invitation/accept", {}); }
        catch (error) {
          const outcome = await statusQuery.refetch();
          if (!outcome.data?.canContinue || outcome.error) throw error;
          ready = outcome.data;
        }
        const outcome = await statusQuery.refetch();
        if (outcome.error || !outcome.data?.canContinue)
          throw new Error(es ? "No pudimos confirmar el acceso. Reintenta para consultar su estado." : "We could not confirm access. Retry to check its status.");
      } else if (!ready.canContinue) {
        throw new Error(es ? "El acceso requiere revisión del administrador. Consulta el estado de la invitación." : "Access requires administrator review. Check the invitation status.");
      }
      const fresh = await auth.refetch();
      if (fresh.error || !fresh.data?.user) throw new Error(es
        ? "No pudimos actualizar tus permisos. Reintenta; no se volverá a asignar la invitación."
        : "We could not refresh your permissions. Retry; the invitation will not be granted again.");
      const target = roleDashboard(fresh.data.user);
      clearPlatformInvitationReturn();
      // Navigate synchronously: IdentityGate may remount on changed permissions.
      setLocation(target, { replace: true });
    } catch (error) {
      const problem = parseProblem(error, es ? "No se pudo activar el acceso." : "Access could not be activated.");
      if (problem.code && /REVIEW_REQUIRED|ROLE_NOT_ASSIGNABLE|SUPERADMIN_REQUIRED/.test(problem.code))
        problem.message = es ? "El acceso asignado cambió o requiere revisión. Pide al administrador que revise o reemplace esta invitación."
          : "The allocated access changed or requires review. Ask your administrator to review or replace this invitation.";
      setAcceptError(problem.code ? `${problem.message} · ${es ? "Código" : "Code"}: ${problem.code}` : problem.message);
    } finally { setActivating(false); }
  };
  useEffect(() => {
    if (activationStarted.current || auth.isLoading || auth.identityError || !auth.user || !auth.clerkSignedIn) return;
    // A new invitation cannot replace or duplicate existing staff authority.
    if (existingWorkspace) return;
    if (!status || !(status.status === "pending" && status.canAccept === true || status.canContinue === true)) return;
    activationStarted.current = true;
    void activate();
  });

  return <main className="min-h-[100dvh] bg-[var(--usg-paper)] px-4 py-8 text-foreground sm:px-8 sm:py-12">
    <div className="mx-auto max-w-5xl">
      <header className="mb-10 flex items-center justify-between gap-4">
        <Link href="/" className="inline-flex items-center" aria-label="U-Storage Go">
          <img src={`${import.meta.env.BASE_URL.replace(/\/$/, "")}/brand/v1/logos/official-color.svg`} alt="U-Storage Go" className="h-auto w-40" />
        </Link>
        <span className="hidden items-center gap-2 rounded-full border border-[var(--usg-border)] bg-white/70 px-4 py-2 text-xs font-semibold tracking-wide text-[var(--usg-purple)] sm:flex"><LockKeyhole className="h-4 w-4" />{es ? "INVITACIÓN ADMINISTRATIVA" : "ADMIN INVITATION"}</span>
      </header>
      <section className="grid items-start gap-8 md:grid-cols-[minmax(0,1fr)_minmax(340px,460px)] md:gap-16">
        <div className="pt-2">
          <div className="mb-5 flex items-center gap-2 text-xs font-bold tracking-[.18em] text-[var(--usg-orange)]"><ShieldCheck className="h-4 w-4" />{es ? "ACCESO A LA PLATAFORMA" : "PLATFORM ACCESS"}</div>
          <h1 className="max-w-2xl text-4xl font-bold leading-[1.04] tracking-[-.055em] text-[var(--usg-purple)] sm:text-6xl">{es ? "Una invitación. Un permiso claro." : "One invitation. Clear access."}</h1>
          <p className="mt-6 max-w-xl text-base leading-7 text-muted-foreground">{es ? "Tu administrador ya asignó este acceso. Se activará automáticamente al verificar la cuenta correcta desde esta invitación." : "Your administrator has allocated this access. It activates automatically after you verify the matching account through this invitation."}</p>
        </div>
        <Card className="overflow-hidden rounded-2xl border-[var(--usg-border)] bg-white/90 shadow-[0_18px_55px_rgba(55,34,91,.09)]">
          <CardHeader className="border-b bg-[color-mix(in_srgb,var(--usg-lavender)_45%,white)] px-6 py-5">
            <CardTitle className="text-xl text-[var(--usg-purple)]">{existingWorkspace
              ? (es ? "Tu acceso actual" : "Your current access")
              : activating ? (es ? "Abriendo tu espacio de trabajo…" : "Opening your workspace…") : currentState.title}</CardTitle>
            <CardDescription>{existingWorkspace
              ? (es ? "Tu acceso depende de tu rol actual, no de esta invitación." : "Your access follows your current role, not this invitation.")
              : currentState.detail}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5 p-6">
            {existingWorkspace && <div className="space-y-3 rounded-lg border bg-muted/30 p-4" data-testid="existing-staff-workspace">
              <p className="text-sm">{es
                ? "Tu cuenta ya tiene acceso a la plataforma. Abre tu espacio con tus permisos actuales; esta invitación no cambiará tu rol. Si necesitas otro acceso, el administrador debe revisar tu asignación."
                : "Your account already has platform access. Open your workspace with your current permissions; this invitation will not change your role. An administrator must review your assignment if you need different access."}</p>
              <Button disabled={openingWorkspace || activating} onClick={() => void openExistingWorkspace()}>
                {openingWorkspace ? (es ? "Verificando acceso…" : "Checking access…") : (es ? "Abrir mi espacio" : "Open my workspace")}
              </Button>
              {workspaceError && <p role="alert" className="text-sm text-destructive">{workspaceError}</p>}
            </div>}
            {existingWorkspace ? null : !contextReady && !contextError ? <div role="status" className="space-y-3"><div className="h-4 w-3/4 animate-pulse rounded bg-muted" /><div className="h-10 w-full animate-pulse rounded bg-muted" /></div> :
              contextError ? <div className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"><p>{contextError}</p><Button variant="outline" size="sm" onClick={() => void establishContext()}><RefreshCw className="mr-2 h-4 w-4" />{es ? "Reintentar" : "Retry"}</Button></div> :
              auth.isLoading || activating || auth.identityRecoveryState === "reconnecting" ? <div role="status">{es ? "Verificando tu cuenta y actualizando el acceso…" : "Verifying your account and refreshing access…"}</div> :
              auth.clerkSignedIn && auth.identityError ? <div role="alert" className="space-y-3">
                <p>{identityCode === "EMAIL_VERIFICATION_REQUIRED"
                  ? (es ? "Verifica tu correo antes de continuar. No necesitas crear otra cuenta." : "Verify your email before continuing. You do not need to create another account.")
                  : identityCode === "ACCOUNT_UNAVAILABLE" || identityCode === "ACCOUNT_LINK_REVIEW_REQUIRED"
                    ? (es ? "Tu cuenta requiere revisión del administrador. No crees otra cuenta para reclamar este acceso." : "Your account requires administrator review. Do not create another account to claim this access.")
                    : (es ? "No pudimos verificar tu cuenta. Conservamos la invitación; no necesitas registrarte de nuevo." : "We could not verify your account. Your invitation is retained; you do not need to register again.")}</p>
                <Button variant="outline" onClick={() => void auth.retryIdentity()}>{es ? "Reintentar verificación" : "Retry identity check"}</Button>
              </div> :
              statusQuery.isLoading ? <div role="status" className="space-y-3"><div className="h-4 w-3/4 animate-pulse rounded bg-muted" /><div className="h-10 w-full animate-pulse rounded bg-muted" /></div> :
              statusQuery.isError ? <div role="alert" className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"><p>{contextLost
                ? (es ? "Vuelve a abrir el enlace original del correo en este navegador. Si venció o fue reemplazado, pide una nueva invitación al administrador." : "Reopen the original email link in this browser. If it expired or was replaced, ask your administrator for a new invitation.")
                : statusError?.message}</p>{statusError?.code && <p className="font-mono text-xs">{es ? "Código" : "Code"}: {statusError.code}</p>}<Button variant="outline" size="sm" onClick={() => void statusQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> :
              acceptError ? <div role="alert" className="space-y-3"><p>{acceptError}</p><Button variant="outline" onClick={() => void activate()}>{es ? "Reintentar" : "Retry"}</Button></div> :
              <div className="space-y-4">
                <div className="rounded-xl border bg-muted/30 p-4">
                  {status?.fullName && <p className="font-semibold">{status.fullName}</p>}
                  {status?.roleName && <p className="mt-1 text-sm text-muted-foreground">{es ? "Rol de plataforma" : "Platform role"} · <span className="font-medium text-foreground">{platformRoleLabel({ slug: status.roleName }, i18n.language)}</span></p>}
                </div>
                {!auth.clerkSignedIn && status?.status === "pending" ? <>
                  <p className="text-sm leading-6 text-muted-foreground">{es ? "Crea tu cuenta con el correo que recibió la invitación y elige tu propia contraseña. Verifica tu correo para activar automáticamente el acceso. Si ya tienes una cuenta, inicia sesión." : "Create your account with the email that received the invitation and choose your own password. Verify your email to activate access automatically. If you already have an account, sign in."}</p>
                  <Button className="w-full" onClick={() => { saveReturn(); window.location.assign("/sign-up?invitation=admin"); }}>{es ? "Crear cuenta" : "Create account"}<ArrowRight className="ml-2 h-4 w-4" /></Button>
                  <Button variant="outline" className="w-full" onClick={() => { saveReturn(); window.location.assign("/sign-in?invitation=admin"); }}>{es ? "Ya tengo cuenta · Iniciar sesión" : "Already have an account · Sign in"}</Button>
                </> : !auth.clerkSignedIn && status?.status === "accepted" ? <>
                  <p className="text-sm text-muted-foreground">{es ? "Inicia sesión con la cuenta que usó esta invitación para consultar tu acceso actual." : "Sign in with the account that used this invitation to check your current access."}</p>
                  <Button className="w-full" onClick={() => { saveReturn(); window.location.assign("/sign-in?invitation=admin"); }}>{es ? "Iniciar sesión" : "Sign in"}</Button>
                </> : auth.clerkSignedIn && (status?.canAccept === true || status?.canContinue === true) ? <div role="status">{es ? "Preparando tu espacio de trabajo…" : "Preparing your workspace…"}</div>
                : <div className="space-y-3"><div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-4 text-sm"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--usg-orange)]" /><span>{currentState.detail}{status?.code && <span className="mt-2 block font-mono text-xs">{es ? "Código" : "Code"}: {status.code}</span>}</span></div>
                  {auth.clerkSignedIn && <Button variant="outline" onClick={() => void auth.logout()}>{es ? "Salir de esta cuenta" : "Sign out of this account"}</Button>}
                </div>}
                </div>}
          </CardContent>
        </Card>
      </section>
      <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--usg-border)] pt-5 text-xs text-muted-foreground">
        <span>U-Storage Go · {es ? "Invitación administrativa" : "Admin invitation"}</span>
        <Link href="/" onClick={clearPlatformInvitationReturn} className="underline-offset-4 hover:underline">{es ? "Volver al inicio" : "Back to home"}</Link>
      </footer>
    </div>
  </main>;
}
