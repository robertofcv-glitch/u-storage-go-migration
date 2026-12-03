import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { ArrowLeft, CheckCircle2, CircleAlert, Mail, ShieldCheck } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { AdminServiceReadiness } from "@/components/admin/AdminServiceReadiness";
import { WhatsAppCloudSettings } from "@/components/admin/WhatsAppCloudSettings";
import { CommunicationReadiness } from "@/components/admin/CommunicationReadiness";
import { MailboxSettings } from "@/components/admin/email-inbox/MailboxSettings";
import { EMAIL_INBOX_API, jsonRequest, MailboxStatus } from "@/components/admin/email-inbox/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME } from "@shared/emailInbox";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { canReadCommunicationContent, canReadCommunicationInbox } from "@shared/communicationAccess";
import { inboxReadinessExplanation } from "@shared/emailInboxReadiness";
import { canAccessAdminPage } from "@shared/adminPageAccess";

type EmailPolicy = {
  functionalEmailsEnabled: boolean;
  transactionalEmailsEnabled: boolean;
  marketingEmailsEnabled: boolean;
};

export default function AdminCommunicationSettings() {
  const { i18n } = useTranslation();
  const identity = useCurrentIdentity();
  const permissions = identity.data?.isImpersonated
    ? identity.data.operatorAccess?.effectivePermissions || [] : identity.data?.user?.effectivePermissions || [];
  const canReturnToCommunications = canReadCommunicationContent(permissions) || canReadCommunicationInbox(permissions);
  const es = i18n.language.startsWith("es");
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [showMailboxControls, setShowMailboxControls] = useState(true);
  const [policy, setPolicy] = useState<EmailPolicy | null>(null);
  const statusQuery = useQuery<MailboxStatus>({
    queryKey: [EMAIL_INBOX_API, "status"],
    queryFn: () => jsonRequest(`${EMAIL_INBOX_API}/status`),
    retry: false,
  });
  const status = statusQuery.data;
  const policyQuery = useQuery<EmailPolicy>({
    queryKey: ["/api/admin/email-config"],
    queryFn: async () => {
      const response = await fetch("/api/admin/email-config", { credentials: "include" });
      if (!response.ok) throw new Error("Email policy could not be loaded");
      const config = await response.json();
      if (typeof config.functionalEmailsEnabled !== "boolean" ||
          typeof config.transactionalEmailsEnabled !== "boolean" ||
          typeof config.marketingEmailsEnabled !== "boolean") {
        throw new Error("Email policy is unavailable");
      }
      return {
        functionalEmailsEnabled: config.functionalEmailsEnabled,
        transactionalEmailsEnabled: config.transactionalEmailsEnabled,
        marketingEmailsEnabled: config.marketingEmailsEnabled,
      };
    },
    retry: false,
  });
  useEffect(() => {
    if (policyQuery.data) setPolicy(policyQuery.data);
  }, [policyQuery.data]);
  const savePolicy = useMutation({
    mutationFn: async (next: EmailPolicy) => {
      const response = await fetch("/api/admin/email-config", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      if (!response.ok) throw new Error("Email policy could not be saved");
      return response.json();
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/email-config"] });
      reportSuccess(es ? "Política de correo guardada; el buzón no se activa." : "Email policy saved; the mailbox is not activated.");
    },
    onError: (cause: Error) => reportError(cause.message),
  });
  const ready = !!status?.configured && !!status.identityVerified && !!status.readReady;
  const refreshStatus = () => {
    setNotice("");
    setError("");
    void statusQuery.refetch();
  };
  const reportSuccess = (message: string) => { setNotice(message); setError(""); };
  const reportError = (message: string) => { setError(message); setNotice(""); };
  const invalidateStatus = () => {
    queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API, "status"] });
  };

  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">
    <main className="mx-auto min-w-0 max-w-6xl space-y-6 break-words pb-10 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          {canReturnToCommunications && <Link href="/admin/dashboard/communications" className="mb-3 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />{es ? "Volver a comunicaciones" : "Back to communications"}
          </Link>}
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">{es ? "SISTEMA · COMUNICACIONES" : "SYSTEM · COMMUNICATIONS"}</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">{es ? "Configuración de comunicaciones" : "Communications settings"}</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            {es ? "Consulta la identidad real y el estado del buzón. Guardar ajustes no activa lectura ni envío." : "Review the actual mailbox identity and readiness. Saving settings does not activate reading or sending."}
          </p>
        </div>
      </div>

      {notice && <p role="status" className="rounded-lg border border-emerald-700/20 bg-emerald-700/[.06] p-3 text-sm text-emerald-900">{notice}</p>}
      {error && <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"><span>{error}</span><Button size="sm" variant="outline" onClick={refreshStatus}>{es ? "Reintentar" : "Retry"}</Button></div>}

      <Card className="overflow-hidden border-primary/20">
        <CardHeader className="flex flex-col items-start justify-between gap-4 bg-primary/[.035] sm:flex-row">
          <div className="flex min-w-0 items-start gap-3">
            <span className="rounded-xl bg-primary/10 p-3 text-primary"><Mail className="h-5 w-5" /></span>
            <div className="min-w-0"><CardTitle>{es ? "Identidad de soporte" : "Support identity"}</CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">{es ? "Identidad fija aprobada para los mensajes de soporte." : "Fixed, approved identity used for support messages."}</p></div>
          </div>
          <Badge variant={statusQuery.isError ? "destructive" : ready ? "default" : "secondary"}>
            {statusQuery.isLoading ? (es ? "Consultando" : "Checking")
              : statusQuery.isError ? (es ? "No verificado" : "Unverified")
                : status?.sendReady ? (es ? "Envío disponible" : "Sending available")
                : ready ? (es ? "Identidad verificada" : "Identity verified")
                  : (es ? "Pendiente / pausado" : "Pending / paused")}
          </Badge>
        </CardHeader>
        <CardContent className="grid gap-5 p-5 sm:grid-cols-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{es ? "Identidad de soporte aprobada" : "Approved support identity"}</p>
            <p className="mt-1 font-medium">{SUPPORT_MAILBOX}</p>
            <p className="text-sm text-muted-foreground">{SUPPORT_SENDER_NAME}</p>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{es ? "Estado del vínculo aprobado" : "Approved binding status"}</p>
            <p className="mt-1 font-medium">{status?.approvedAddress || (statusQuery.isLoading ? (es ? "Consultando…" : "Checking…") : "—")}</p>
            <p className="text-sm text-muted-foreground">{status?.senderName || (es ? "Sin confirmar" : "Not confirmed")}</p>
            <p className="mt-1 text-sm text-muted-foreground">{status?.reason === "outgoing_sender_ready"
              ? (es ? "Remitente de plataforma verificado para enviar; la lectura del buzón no está activada." : "Platform sender verified for sending; mailbox reading is not enabled.")
              : status?.configured
              ? (status.identityVerified ? (es ? "Verificación registrada; no es una comprobación en vivo." : "Stored verification; not a live provider check.")
                : (es ? "Identidad del vínculo pendiente de verificar." : "Binding identity verification pending."))
              : (es ? "Este entorno no confirma un vínculo activo." : "This environment does not confirm an active binding.")}</p>
          </div>
          <p className="sm:col-span-2 text-sm">
            {es ? "Envío" : "Sending"}: {statusQuery.isError || !status ? (es ? "No verificado" : "Unverified") : status.sendReady ? (es ? "Disponible" : "Available") : (es ? "No disponible" : "Unavailable")}
            {" · "}{es ? "Lectura" : "Reading"}: {statusQuery.isError || !status ? (es ? "No verificada" : "Unverified") : status.readReady ? (es ? "Disponible" : "Available") : (es ? "No activada" : "Not enabled")}
          </p>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-4 text-sm">
            <span className="inline-flex items-center gap-2">{ready ? <CheckCircle2 className="h-4 w-4 text-emerald-700" /> : <CircleAlert className="h-4 w-4 text-amber-700" />}
              {statusQuery.isError ? (es ? "El estado del buzón no está disponible." : "Mailbox status is unavailable.")
                : status?.reason ? inboxReadinessExplanation(status.reason, es) : (es ? "Estado aún no confirmado." : "Status not confirmed yet.")}</span>
            {status?.environment && <span className="text-muted-foreground">{es ? "Entorno" : "Environment"}: {status.environment}</span>}
            {status?.generation != null && <span className="text-muted-foreground">{es ? "Generación" : "Generation"}: {status.generation}</span>}
          </div>
          <p className="sm:col-span-2 rounded-lg border border-amber-700/15 bg-amber-700/[.045] p-3 text-sm text-muted-foreground">
            <ShieldCheck className="mr-2 inline h-4 w-4 text-amber-800" />
            {es ? "Guardar identidad o política no equivale a activar el buzón. Lectura, envío, pruebas y liberaciones requieren aprobación explícita independiente." : "Saving identity or policy is not mailbox activation. Reading, sending, tests, and releases require separate explicit approval."}
          </p>
        </CardContent>
      </Card>

      <CommunicationReadiness />
      <details className="rounded-xl border bg-card">
        <summary className="cursor-pointer p-4 font-semibold">{es ? "Diagnósticos técnicos" : "Technical diagnostics"}</summary>
        <div className="p-4 pt-0"><AdminServiceReadiness /></div>
      </details>

      <Card>
        <CardHeader>
          <CardTitle>{es ? "Política de correo" : "Email policy"}</CardTitle>
          <p className="text-sm text-muted-foreground">{es ? "Controla categorías de mensajes. Esto no cambia la identidad del remitente ni activa el buzón." : "Controls message categories. It does not change sender identity or activate the mailbox."}</p>
        </CardHeader>
        <CardContent className="space-y-4">
          {policyQuery.isLoading ? <div className="workspace-skeleton h-24 animate-pulse rounded-lg" /> :
            policyQuery.isError || !policy ? <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
              <span>{es ? "No se pudo cargar la política de correo." : "Email policy could not be loaded."}</span>
              <Button size="sm" variant="outline" onClick={() => void policyQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button>
            </div> : <>
              <p className="text-xs text-muted-foreground">{es ? "Identidad fija de soporte" : "Fixed support identity"}: <strong>{SUPPORT_SENDER_NAME} · {SUPPORT_MAILBOX}</strong></p>
              <div className="grid gap-3 md:grid-cols-3">
                <label className="flex items-center justify-between gap-3 rounded-lg border p-3">
                  <span><span className="block font-medium">{es ? "Funcionales" : "Functional"}</span><span className="text-xs text-muted-foreground">{es ? "Acceso y verificación" : "Access and verification"}</span></span>
                  <Switch checked={policy.functionalEmailsEnabled} onCheckedChange={(value) => setPolicy((current) => current ? { ...current, functionalEmailsEnabled: value } : current)} aria-label={es ? "Habilitar correo funcional" : "Enable functional email"} />
                </label>
                <label className="flex items-center justify-between gap-3 rounded-lg border p-3">
                  <span><span className="block font-medium">{es ? "Transaccionales" : "Transactional"}</span><span className="text-xs text-muted-foreground">{es ? "Cotizaciones y operaciones" : "Quotes and operations"}</span></span>
                  <Switch checked={policy.transactionalEmailsEnabled} onCheckedChange={(value) => setPolicy((current) => current ? { ...current, transactionalEmailsEnabled: value } : current)} aria-label={es ? "Habilitar correo transaccional" : "Enable transactional email"} />
                </label>
                <label className="flex items-center justify-between gap-3 rounded-lg border p-3">
                  <span><span className="block font-medium">Marketing</span><span className="text-xs text-muted-foreground">{es ? "Promociones y noticias" : "Promotions and news"}</span></span>
                  <Switch checked={policy.marketingEmailsEnabled} onCheckedChange={(value) => setPolicy((current) => current ? { ...current, marketingEmailsEnabled: value } : current)} aria-label={es ? "Habilitar correo de marketing" : "Enable marketing email"} />
                </label>
              </div>
              <div className="flex justify-end">
                <Button disabled={savePolicy.isPending} platformAction="action:communication_settings:manage" onClick={() => savePolicy.mutate(policy)}>{savePolicy.isPending ? (es ? "Guardando…" : "Saving…") : (es ? "Guardar política" : "Save policy")}</Button>
              </div>
            </>}
        </CardContent>
      </Card>

      <details className="group rounded-xl border bg-card shadow-sm">
        <summary className="cursor-pointer list-none px-5 py-4 font-semibold marker:hidden">
          <span className="flex items-center justify-between gap-4">{es ? "Conexión, buzón y aprobaciones" : "Connection, mailbox & approvals"}
            <span className="text-xs font-normal text-muted-foreground">{es ? "Solo propietario del sistema" : "System owner only"}</span>
          </span>
        </summary>
        <div className="border-t p-4 sm:p-5">
          {statusQuery.isLoading ? <div className="workspace-skeleton h-48 animate-pulse rounded-lg" /> :
            statusQuery.isError ? <div className="rounded-lg border border-destructive/20 p-4 text-sm">
              <p>{es ? "No se pudo cargar el estado del buzón." : "Mailbox status could not be loaded."}</p>
              <Button className="mt-3" variant="outline" size="sm" onClick={refreshStatus}>{es ? "Reintentar" : "Retry"}</Button>
            </div> : showMailboxControls ? <MailboxSettings
              status={status}
              onClose={() => setShowMailboxControls(false)}
              onSuccess={(message) => { reportSuccess(message); invalidateStatus(); }}
              onError={reportError}
              generalReleaseConfirmed={!!status?.generalReleaseApproved}
              onGeneralRelease={invalidateStatus}
            /> : <div className="flex items-center justify-between gap-3 rounded-lg border p-4">
              <p className="text-sm text-muted-foreground">{es ? "Los controles están contraídos." : "Mailbox controls are collapsed."}</p>
              <Button size="sm" variant="outline" onClick={() => setShowMailboxControls(true)}>{es ? "Mostrar controles" : "Show controls"}</Button>
            </div>}
        </div>
      </details>

      <WhatsAppCloudSettings es={es} canOpenInbox={canAccessAdminPage("/admin/dashboard/whatsapp-inbox/legacy", permissions)} />
    </main>
  </DashboardLayout>;
}
