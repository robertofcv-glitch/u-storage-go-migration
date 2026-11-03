import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, CircleAlert, LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { platformRoleLabel } from "@shared/platformAdmin";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { apiRequest } from "@/lib/queryClient";
import { roleDashboard } from "@/lib/authRedirect";
import { takePlatformInvitationToken } from "@/lib/platformInvitationContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface InvitationStatus {
  status: string;
  roleName?: string;
  fullName?: string;
  code?: string;
  email?: string;
  canAccept?: boolean;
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
  const [contextToken, setContextToken] = useState<string | null>(null);
  const [contextError, setContextError] = useState("");
  const [acceptError, setAcceptError] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [redirectTarget, setRedirectTarget] = useState("");

  const establishContext = useCallback(async (token: string) => {
    setContextError("");
    try {
      await apiRequest("POST", "/api/platform-invitation/context", { token });
      setContextToken(null);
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
    if (fragment) {
      setContextToken(fragment);
      void establishContext(fragment);
    } else {
      setContextReady(true);
    }
  }, [establishContext]);

  const sessionScope = auth.sessionId || "public";
  const statusQuery = useQuery<InvitationStatus>({
    queryKey: ["/api/platform-invitation/status", sessionScope],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/platform-invitation/status", { credentials: "include", signal });
      if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
      return response.json() as Promise<InvitationStatus>;
    },
    enabled: contextReady,
    staleTime: 0,
    retry: false,
  });
  const accept = useMutation({
    mutationFn: async () => apiRequest("POST", "/api/platform-invitation/accept", {}),
    onSuccess: async () => {
      setAcceptError("");
      setAccepted(true);
      const fresh = await auth.refetch();
      if (fresh.data?.user) {
        const target = roleDashboard(fresh.data.user);
        setRedirectTarget(target);
        // IdentityGate retires the previous permission scope and may remount
        // this page. Navigate here, not from a delayed component-local effect.
        setLocation(target);
      }
    },
    onError: async error => {
      const problem = parseProblem(error, es ? "No se pudo aceptar la invitación." : "The invitation could not be accepted.");
      setAcceptError(problem.code ? `${problem.message} · ${es ? "Código" : "Code"}: ${problem.code}` : problem.message);
      await statusQuery.refetch();
    },
  });

  const saveReturn = () => {
    try { window.sessionStorage.setItem("launch_return_to", "/admin-invitation"); } catch { /* Route still works without storage. */ }
  };
  const status = statusQuery.data;
  const stateCopy: Record<string, { title: string; detail: string }> = {
    pending: { title: es ? "Invitación lista para aceptar" : "Invitation ready to accept", detail: es ? "Confirma que has iniciado sesión con la cuenta correcta para activar el acceso." : "Confirm you are signed in with the intended account to activate access." },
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
  const currentState = (auth.clerkSignedIn && status?.status === "pending" && status.canAccept === false
    ? nonAcceptableState
    : stateCopy[status?.status || ""]) || {
    title: es ? "No se pudo verificar la invitación" : "Invitation could not be verified",
    detail: es ? "El estado actual no está disponible. Puedes volver a consultar o pedir ayuda al administrador." : "The current status is unavailable. Retry or contact the administrator.",
  };
  const statusError = statusQuery.isError ? parseProblem(statusQuery.error, es ? "No pudimos consultar el estado de la invitación." : "We could not check this invitation's status.") : null;

  useEffect(() => {
    if (!accepted || !redirectTarget) return;
    const timer = window.setTimeout(() => setLocation(redirectTarget), 1200);
    return () => window.clearTimeout(timer);
  }, [accepted, redirectTarget, setLocation]);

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
          <p className="mt-6 max-w-xl text-base leading-7 text-muted-foreground">{es ? "La invitación solo se activa cuando la aceptas desde la cuenta correcta. Si no reconoces el acceso, simplemente no la aceptes." : "This invitation activates only when you accept it from the right account. If you do not recognize this access, simply do not accept it."}</p>
        </div>
        <Card className="overflow-hidden rounded-2xl border-[var(--usg-border)] bg-white/90 shadow-[0_18px_55px_rgba(55,34,91,.09)]">
          <CardHeader className="border-b bg-[color-mix(in_srgb,var(--usg-lavender)_45%,white)] px-6 py-5">
            <CardTitle className="text-xl text-[var(--usg-purple)]">{accepted ? (es ? "Acceso activado" : "Access activated") : currentState.title}</CardTitle>
            <CardDescription>{accepted ? (es ? "Tu sesión sigue activa." : "Your session remains active.") : currentState.detail}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5 p-6">
            {!contextReady && !contextError ? <div role="status" className="space-y-3"><div className="h-4 w-3/4 animate-pulse rounded bg-muted" /><div className="h-10 w-full animate-pulse rounded bg-muted" /></div> :
              contextError ? <div className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"><p>{contextError}</p><Button variant="outline" size="sm" onClick={() => contextToken && void establishContext(contextToken)}><RefreshCw className="mr-2 h-4 w-4" />{es ? "Reintentar" : "Retry"}</Button></div> :
              statusQuery.isLoading ? <div role="status" className="space-y-3"><div className="h-4 w-3/4 animate-pulse rounded bg-muted" /><div className="h-10 w-full animate-pulse rounded bg-muted" /></div> :
              statusQuery.isError ? <div role="alert" className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"><p>{statusError?.message}</p>{statusError?.code && <p className="font-mono text-xs">{es ? "Código" : "Code"}: {statusError.code}</p>}<Button variant="outline" size="sm" onClick={() => void statusQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> :
              accepted ? <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-950"><CheckCircle2 className="h-6 w-6" /><p className="font-semibold">{es ? "Tu acceso ya está activo." : "Your access is now active."}</p><p>{es ? "Te llevaremos a tu espacio de trabajo." : "We are taking you to your workspace."}</p>{redirectTarget && <Button asChild className="w-full"><Link href={redirectTarget}>{es ? "Continuar al espacio de trabajo" : "Continue to workspace"}<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>}</div> :
              <div className="space-y-4">
                <div className="rounded-xl border bg-muted/30 p-4">
                  {status?.fullName && <p className="font-semibold">{status.fullName}</p>}
                  {status?.roleName && <p className="mt-1 text-sm text-muted-foreground">{es ? "Rol de plataforma" : "Platform role"} · <span className="font-medium text-foreground">{platformRoleLabel({ slug: status.roleName }, i18n.language)}</span></p>}
                </div>
                {!auth.clerkSignedIn ? <>
                  <p className="text-sm leading-6 text-muted-foreground">{es ? "Crea tu cuenta con el correo que recibió la invitación y elige tu propia contraseña. Después volverás aquí para aceptar el acceso. Si ya tienes una cuenta, inicia sesión. El estado de invitación no revela el correo destinatario." : "Create your account with the email that received the invitation and choose your own password. Then return here to accept access. If you already have an account, sign in. Invitation status does not reveal the intended email address."}</p>
                  <Button className="w-full" onClick={() => { saveReturn(); window.location.assign("/sign-up"); }}>{es ? "Crear cuenta" : "Create account"}<ArrowRight className="ml-2 h-4 w-4" /></Button>
                  <Button variant="outline" className="w-full" onClick={() => { saveReturn(); window.location.assign("/sign-in"); }}>{es ? "Ya tengo cuenta · Iniciar sesión" : "Already have an account · Sign in"}</Button>
                </> : auth.identityError ? <div role="alert" className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                  <p>{es ? "No pudimos verificar la identidad de esta sesión. La invitación permanece sin aceptar." : "We could not verify this session's identity. The invitation remains unaccepted."}</p>
                  <Button variant="outline" size="sm" onClick={() => void auth.retryIdentity()}>{es ? "Reintentar verificación" : "Retry identity check"}</Button>
                </div> : status?.status === "accepted" && auth.user ? <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-950">
                  <CheckCircle2 className="h-6 w-6" /><p className="font-semibold">{es ? "Esta invitación ya fue aceptada." : "This invitation has already been accepted."}</p>
                  <Button asChild className="w-full"><Link href={roleDashboard(auth.user)}>{es ? "Ir al espacio de trabajo" : "Open workspace"}<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
                </div> : status?.status === "pending" && status.canAccept !== false ? <>
                  {status.email && <p className="break-all text-sm text-muted-foreground">{es ? "Sesión actual" : "Current account"} · {status.email}</p>}
                  <p className="text-xs leading-5 text-muted-foreground">{es ? "Al aceptar, este acceso se asignará a la cuenta que está actualmente en sesión." : "Accepting assigns this access to the account currently signed in."}</p>
                  {acceptError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{acceptError}</p>}
                  <Button className="w-full" onClick={() => accept.mutate()} disabled={accept.isPending}>{accept.isPending ? (es ? "Activando…" : "Activating…") : (es ? "Aceptar invitación" : "Accept invitation")}</Button>
                </> : <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-4 text-sm"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--usg-orange)]" /><span>{currentState.detail}{status?.code && <span className="mt-2 block font-mono text-xs">{es ? "Código" : "Code"}: {status.code}</span>}</span></div>}
                </div>}
          </CardContent>
        </Card>
      </section>
      <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--usg-border)] pt-5 text-xs text-muted-foreground">
        <span>U-Storage Go · {es ? "Invitación administrativa" : "Admin invitation"}</span>
        <Link href="/" className="underline-offset-4 hover:underline">{es ? "Volver al inicio" : "Back to home"}</Link>
      </footer>
    </div>
  </main>;
}
