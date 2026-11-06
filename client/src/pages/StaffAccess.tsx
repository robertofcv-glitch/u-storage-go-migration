import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { ArrowRight, CheckCircle2, Clock3, LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth, useCurrentIdentity } from "@/hooks/useAuth";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { StaffApplicationStatus } from "@shared/staffAccess";
import { roleDashboard } from "@/lib/authRedirect";
import { PlatformAuthorityReview } from "@/components/admin/PlatformAuthorityReview";

function errorMessage(error: unknown, fallback: string) {
  if (!(error instanceof Error) || !error.message) return fallback;
  const message = error.message.replace(/^\d{3}:\s*/, "");
  try {
    const payload = JSON.parse(message) as { message?: string };
    return payload.message || message;
  } catch {
    return message;
  }
}

export default function StaffAccess() {
  const { i18n } = useTranslation();
  const es = (i18n.resolvedLanguage || i18n.language || "en").toLowerCase().startsWith("es");
  const auth = useAuth();
  const identity = useCurrentIdentity();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [company, setCompany] = useState("");
  const [justification, setJustification] = useState("");
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [reapplying, setReapplying] = useState(false);

  const statusQuery = useQuery<StaffApplicationStatus>({
    queryKey: ["/api/staff-access/status"],
    enabled: auth.clerkSignedIn && !identity.isLoading && !auth.identityError,
    refetchInterval: query => query.state.data?.application?.status === "pending" ? 30_000 : false,
    staleTime: 0,
  });
  const status = statusQuery.data;
  const refreshedGrant = useRef(false);
  useEffect(() => {
    if (!status?.alreadyStaff || refreshedGrant.current) return;
    refreshedGrant.current = true;
    void auth.refetch();
  }, [status?.alreadyStaff, auth.refetch]);
  const workspacePath = auth.user ? roleDashboard(auth.user) : "/admin/dashboard";
  const copy = useMemo(() => es ? {
    eyebrow: "ACCESO PARA PERSONAL",
    title: "Solicita acceso al espacio de trabajo",
    description: "Este acceso es exclusivo para personal de U-Storage y U-Storage Go. Inicia sesión con tu cuenta de trabajo y envía una solicitud para revisión.",
    signIn: "Iniciar sesión",
    signUp: "Crear cuenta",
    reserve: "Este espacio está reservado para el personal de U-Storage y U-Storage Go.",
    eligibility: "Solo se aceptan cuentas verificadas de u-storagelogistics.com o u-storage.com.mx. Una cuenta elegible no recibe permisos automáticamente.",
    loading: "Comprobando tu cuenta…",
    completeIdentity: "Termina la verificación de tu cuenta y vuelve a intentarlo.",
    notEligible: status?.reservedMessage || "Este espacio está reservado para el personal de U-Storage y U-Storage Go.",
    alreadyStaff: "Tu cuenta ya tiene acceso al espacio de trabajo.",
    pending: "Solicitud en revisión",
    pendingDetail: "Tu solicitud está registrada. Un administrador autorizado debe revisarla; no se asignan permisos hasta que sea aprobada.",
    approved: "Solicitud aprobada",
    denied: "Solicitud no aprobada",
    name: "Nombre completo",
    phone: "Teléfono (opcional)",
    company: "Área o empresa (opcional)",
    justification: "¿Qué necesitas hacer en el espacio de trabajo? (opcional)",
    submit: "Enviar solicitud",
    refresh: "Consultar estado",
    sent: "Solicitud enviada. Consulta aquí cuando quieras revisar el estado.",
    submitError: "No se pudo enviar la solicitud.",
    statusError: "No pudimos consultar el estado de acceso.",
    workspace: "El acceso a herramientas internas requiere aprobación explícita.",
  } : {
    eyebrow: "STAFF ACCESS",
    title: "Request workspace access",
    description: "This workspace is reserved for U-Storage and U-Storage Go staff. Sign in with your work account and submit a request for review.",
    signIn: "Sign in",
    signUp: "Create account",
    reserve: "This space is reserved for U-Storage and U-Storage Go staff.",
    eligibility: "Only verified accounts from u-storagelogistics.com or u-storage.com.mx are eligible. An eligible account does not receive permissions automatically.",
    loading: "Checking your account…",
    completeIdentity: "Finish verifying your account, then try again.",
    notEligible: status?.reservedMessage || "This space is reserved for U-Storage and U-Storage Go staff.",
    alreadyStaff: "Your account already has access to the workspace.",
    pending: "Application under review",
    pendingDetail: "Your application is on file. An authorized administrator must review it; no permissions are assigned until approval.",
    approved: "Application approved",
    denied: "Application not approved",
    name: "Full name",
    phone: "Phone (optional)",
    company: "Team or company (optional)",
    justification: "What do you need to do in the workspace? (optional)",
    submit: "Submit application",
    refresh: "Check status",
    sent: "Application submitted. Return here to check its status.",
    submitError: "We couldn't submit your application.",
    statusError: "We couldn't check your access status.",
    workspace: "Internal tools require explicit approval.",
  }, [es, status?.reservedMessage]);

  const setStaffReturn = () => {
    try { window.sessionStorage.setItem("launch_return_to", "/staff-access"); } catch { /* storage may be unavailable */ }
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    if (!fullName.trim()) {
      setFormError(es ? "Ingresa tu nombre completo." : "Enter your full name.");
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest("POST", "/api/admin/access-requests", {
        fullName: fullName.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(company.trim() ? { company: company.trim() } : {}),
        ...(justification.trim() ? { justification: justification.trim() } : {}),
      });
      await statusQuery.refetch();
      setFormError("");
      setReapplying(false);
    } catch (error) {
      setFormError(errorMessage(error, copy.submitError));
    } finally {
      setSubmitting(false);
    }
  }

  return <main className="min-h-[100dvh] bg-[var(--usg-paper)] px-5 py-10 text-foreground sm:px-8">
    <div className="mx-auto max-w-5xl">
      <header className="mb-10 flex items-center justify-between gap-4">
        <a href="/" aria-label="U-Storage Go home" className="inline-flex items-center">
          <img src={`${import.meta.env.BASE_URL.replace(/\/$/, "")}/brand/v1/logos/official-color.svg`} alt="U-Storage Go" className="h-auto w-40" />
        </a>
        <span className="hidden items-center gap-2 rounded-full border border-[var(--usg-border)] bg-white/70 px-4 py-2 text-xs font-semibold tracking-wide text-[var(--usg-purple)] sm:flex">
          <LockKeyhole className="h-4 w-4" />{copy.eyebrow}
        </span>
      </header>
      <section className="grid items-start gap-8 md:grid-cols-[minmax(0,1fr)_minmax(340px,460px)] md:gap-16">
        <div className="pt-2">
          <div className="mb-5 flex items-center gap-2 text-xs font-bold tracking-[.18em] text-[var(--usg-orange)]">
            <ShieldCheck className="h-4 w-4" />{copy.eyebrow}
          </div>
          <h1 className="max-w-2xl text-4xl font-bold leading-[1.04] tracking-[-.055em] text-[var(--usg-purple)] sm:text-6xl">{copy.title}</h1>
          <p className="mt-6 max-w-xl text-base leading-7 text-muted-foreground">{copy.description}</p>
          <div className="mt-9 max-w-xl border-l-2 border-[var(--usg-orange)] pl-4 text-sm leading-6 text-muted-foreground">{copy.eligibility}</div>
        </div>
        <Card className="overflow-hidden rounded-2xl border-[var(--usg-border)] bg-white/90 shadow-[0_18px_55px_rgba(55,34,91,.09)]">
          <CardHeader className="border-b bg-[color-mix(in_srgb,var(--usg-lavender)_45%,white)] px-6 py-5">
            <CardTitle className="text-xl text-[var(--usg-purple)]">{auth.clerkSignedIn ? copy.eyebrow : (es ? "Continúa con tu cuenta" : "Continue with your account")}</CardTitle>
            <CardDescription>{auth.clerkSignedIn ? copy.workspace : copy.reserve}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5 p-6">
            {auth.clerkSignedIn && <PlatformAuthorityReview self />}
            {!auth.clerkSignedIn ? <>
              <p className="text-sm leading-6 text-muted-foreground">{copy.eligibility}</p>
              <Button className="w-full" onClick={() => { setStaffReturn(); window.location.assign("/sign-in"); }}>
                {copy.signIn}<ArrowRight className="ml-2 h-4 w-4" />
              </Button>
              <Button variant="outline" className="w-full" onClick={() => { setStaffReturn(); window.location.assign("/sign-up"); }}>{copy.signUp}</Button>
            </> : identity.isLoading ? <div className="space-y-3" role="status" aria-live="polite">
              <div className="h-4 w-3/4 animate-pulse rounded bg-muted" /><div className="h-4 w-full animate-pulse rounded bg-muted" /><div className="h-10 w-full animate-pulse rounded bg-muted" />
            </div> : auth.identityError ? <div className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
              <p>{errorMessage(auth.identityError, copy.completeIdentity)}</p>
              <Button variant="outline" size="sm" onClick={() => void auth.retryIdentity()}>{es ? "Reintentar" : "Retry"}</Button>
            </div> : statusQuery.isLoading ? <div className="space-y-3" role="status" aria-live="polite"><div className="h-4 w-3/4 animate-pulse rounded bg-muted" /><div className="h-10 w-full animate-pulse rounded bg-muted" /></div> :
              statusQuery.isError ? <div className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
                <p>{errorMessage(statusQuery.error, copy.statusError)}</p>
                <Button variant="outline" size="sm" onClick={() => void statusQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button>
              </div> : status?.alreadyStaff ? <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-950">
                <CheckCircle2 className="mb-3 h-6 w-6" /><p className="font-semibold">{copy.alreadyStaff}</p><p className="mt-2 text-emerald-900/75">{copy.workspace}</p>
                <Button asChild className="mt-4"><a href={workspacePath}>{es ? "Entrar al espacio de trabajo" : "Open workspace"}</a></Button>
              </div> : !status?.eligible ? <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm leading-6 text-amber-950">
                <p className="font-semibold">{copy.reserve}</p>
                <p className="mt-2">{copy.eligibility}</p>
              </div> : !status.credentialReady ? <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm leading-6 text-amber-950">
                <p className="font-semibold">{es ? "Verifica tu correo para continuar" : "Verify your email to continue"}</p>
                <p className="mt-2">{es ? "Solo necesitas autenticarte y verificar tu correo. No es necesario configurar una contraseña adicional ni completar un perfil en Clerk." : "You only need to sign in and verify your email. No additional password or Clerk profile setup is required."}</p>
                <Button variant="outline" className="mt-4" onClick={async () => {
                  setStaffReturn();
                  try { await auth.logout(); } catch { setFormError(copy.submitError); }
                }}>{es ? "Cerrar sesión y cambiar método" : "Sign out to change method"}</Button>
                {formError && <p role="alert" className="mt-2">{formError}</p>}
              </div> : status.application?.status === "pending" ? <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
                <Clock3 className="mb-3 h-6 w-6" /><p className="font-semibold">{copy.pending}</p><p className="mt-2 leading-6">{copy.pendingDetail}</p>
                <Button variant="outline" className="mt-4" onClick={() => void statusQuery.refetch()} disabled={statusQuery.isFetching}><RefreshCw className={`mr-2 h-4 w-4 ${statusQuery.isFetching ? "animate-spin" : ""}`} />{copy.refresh}</Button>
              </div> : status.application?.status === "approved" ? <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-950"><CheckCircle2 className="mb-3 h-6 w-6" /><p className="font-semibold">{copy.approved}</p></div> :
              status.application?.status === "superseded" ? <div className="rounded-xl border border-border bg-muted/40 p-5 text-sm"><p className="font-semibold">{es ? "Solicitud sustituida por asignación administrativa directa" : "Application superseded by direct administrative assignment"}</p><p className="mt-2 text-muted-foreground">{es ? "Esta solicitud ya no se puede aprobar. Consulta tu acceso vigente o contacta al administrador." : "This application can no longer be approved. Review your current access or contact the administrator."}</p></div> :
              status.application?.status === "denied" && !reapplying ? <div className="rounded-xl border border-border bg-muted/40 p-5 text-sm"><p className="font-semibold">{copy.denied}</p>{status.application.reviewNotes && <p className="mt-2 leading-6 text-muted-foreground">{status.application.reviewNotes}</p>}<Button variant="outline" className="mt-4" onClick={() => setReapplying(true)}>{es ? "Enviar una nueva solicitud" : "Submit a new application"}</Button></div> :
              <form className="space-y-4" onSubmit={submit}>
                <div><label htmlFor="staff-fullname" className="mb-1.5 block text-sm font-medium">{copy.name}</label><Input id="staff-fullname" autoComplete="name" minLength={2} maxLength={120} required value={fullName} onChange={e => setFullName(e.target.value)} /></div>
                <div><label htmlFor="staff-phone" className="mb-1.5 block text-sm font-medium">{copy.phone}</label><Input id="staff-phone" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} /></div>
                <div><label htmlFor="staff-company" className="mb-1.5 block text-sm font-medium">{copy.company}</label><Input id="staff-company" value={company} onChange={e => setCompany(e.target.value)} /></div>
                <div><label htmlFor="staff-justification" className="mb-1.5 block text-sm font-medium">{copy.justification}</label><Textarea id="staff-justification" rows={3} value={justification} onChange={e => setJustification(e.target.value)} /></div>
                {formError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{formError}</p>}
                <p className="text-xs leading-5 text-muted-foreground">{copy.eligibility}</p>
                <Button type="submit" className="w-full" disabled={!fullName.trim() || submitting || !status.credentialReady}>{submitting ? (es ? "Enviando…" : "Submitting…") : copy.submit}</Button>
              </form>}
            {status?.application?.status === "pending" && <p className="text-xs leading-5 text-muted-foreground">{copy.sent}</p>}
            {auth.clerkSignedIn && <div className="border-t pt-4 text-xs text-muted-foreground">{status?.email}</div>}
          </CardContent>
        </Card>
      </section>
      <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--usg-border)] pt-5 text-xs text-muted-foreground">
        <span>U-Storage Go · {copy.eyebrow}</span>
        {auth.clerkSignedIn && <Link href="/dashboard" className="underline-offset-4 hover:underline">{es ? "Ir a mi espacio de cliente" : "Open my client dashboard"}</Link>}
        <Link href="/" className="underline-offset-4 hover:underline">{es ? "Volver al inicio" : "Back to home"}</Link>
      </footer>
    </div>
  </main>;
}
