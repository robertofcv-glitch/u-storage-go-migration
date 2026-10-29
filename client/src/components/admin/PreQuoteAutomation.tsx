import { useQuery } from "@tanstack/react-query";
import { formatQuantity } from "@shared/numberPresentation";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Mail,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { PreQuoteAutomationStatus } from "../../../../shared/preQuoteCommunications";
import { preQuoteTemplatePreview } from "@shared/preQuoteCommunications";

const statusQueryKey = ["/api/admin/pre-quote-communications"];
const pauseReasons: Record<string, [string, string]> = {
  migration_safeguards: ["Envío pausado por las protecciones de lanzamiento.", "Sending paused by launch safeguards."],
  mailbox_activation_required: ["Falta aprobar la activación del buzón.", "Mailbox activation approval is required."],
  transactional_policy_paused: ["Los correos transaccionales están pausados.", "Transactional emails are paused."],
  mailbox_not_ready: ["El buzón aún no está listo para enviar.", "The mailbox is not yet ready to send."],
  schema_not_ready: ["Falta preparar la cola de confirmaciones.", "The confirmation queue is not yet ready."],
};

function humanizeCountKey(key: string, isEs: boolean) {
  const knownLabels: Record<string, [string, string]> = {
    accepted: ["Aceptados", "Accepted"],
    pending: ["Pendientes", "Pending"],
    queued: ["En cola", "Queued"],
    held: ["Retenidos", "Held"],
    review: ["Revisión requerida", "Review required"],
    expired: ["Vencidos", "Expired"],
    skipped: ["Sin correo de contacto", "No contact email"],
    not_configured: ["WhatsApp sin configurar", "WhatsApp not configured"],
    sending: ["En proceso", "Processing"],
    failed: ["Fallidos", "Failed"],
    sent: ["Enviados", "Sent"],
    delivered: ["Entregados", "Delivered"],
    read: ["Leídos", "Read"],
  };
  if (knownLabels[key]) return knownLabels[key][isEs ? 0 : 1];
  return key
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function TemplatePreview({
  template,
  isEs,
}: {
  template: PreQuoteAutomationStatus["templates"][number];
  isEs: boolean;
}) {
  const isEmail = template.channel === "email";
  return (
    <article className="min-w-0 rounded-lg border border-border/70 bg-background/70 p-4 sm:p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-muted text-foreground">
            {isEmail ? <Mail className="h-4 w-4" /> : <MessageSquareText className="h-4 w-4" />}
          </span>
          <div>
            <h3 className="font-medium text-foreground">{isEmail ? "Email" : "WhatsApp"}</h3>
            <p className="text-xs text-muted-foreground">
              {isEs ? "Vista previa bilingüe" : "Bilingual preview"}
            </p>
          </div>
        </div>
        <Badge variant="outline" className="shrink-0 text-[11px] font-normal">
          {isEs ? "Sistema" : "System-managed"}
        </Badge>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {(["es", "en"] as const).map((language) => {
          const spanish = language === "es";
          const subject = isEmail
            ? (spanish ? template.subjectEs : template.subjectEn)
            : (spanish ? template.subjectEs : template.subjectEn);
          const body = preQuoteTemplatePreview(spanish ? template.bodyEs : template.bodyEn, language);
          return (
            <section
              key={language}
              lang={language}
              className="rounded-md border border-border/60 bg-card px-3.5 py-3"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  {spanish ? "Español" : "English"}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground/80">
                  {language.toUpperCase()}
                </span>
              </div>
              <p className="mb-2 text-sm font-medium leading-snug text-foreground">{subject}</p>
              <p className="whitespace-pre-wrap break-words text-xs leading-[1.65] text-muted-foreground">
                {body}
              </p>
            </section>
          );
        })}
      </div>
    </article>
  );
}

export default function PreQuoteAutomation() {
  const { i18n } = useTranslation();
  const isEs = i18n.language.toLowerCase().startsWith("es");
  const locale = isEs ? "es-MX" : "en-US";
  const { data, isLoading, isError, error, refetch, isFetching } =
    useQuery<PreQuoteAutomationStatus>({
      queryKey: statusQueryKey,
      queryFn: async () => {
        const response = await fetch("/api/admin/pre-quote-communications", {
          credentials: "include",
        });
        if (!response.ok) {
          throw new Error(
            isEs
              ? `No se pudo cargar el estado (${response.status})`
              : `Could not load status (${response.status})`,
          );
        }
        return response.json() as Promise<PreQuoteAutomationStatus>;
      },
      refetchInterval: 30_000,
    });

  const title = isEs ? "Confirmación de pre-cotización" : "Pre-quote acknowledgement";
  const description = isEs
    ? "Estado de los recibos automáticos cuando una solicitud se envía correctamente."
    : "Status of automatic receipts when a request is submitted successfully.";

  if (isLoading) {
    return (
      <Card aria-label={isEs ? "Cargando automatización" : "Loading automation"}>
        <CardHeader className="space-y-3">
          <div className="h-4 w-40 animate-pulse rounded bg-muted" />
          <div className="h-3 w-64 max-w-full animate-pulse rounded bg-muted" />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="h-24 animate-pulse rounded-lg bg-muted/70" />
          <div className="h-40 animate-pulse rounded-lg bg-muted/70" />
        </CardContent>
      </Card>
    );
  }

  if (isError || !data) {
    return (
      <Card className="border-destructive/30">
        <CardHeader>
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-destructive/10 text-destructive">
              <AlertCircle className="h-4 w-4" />
            </span>
            <div>
              <CardTitle className="text-base">{title}</CardTitle>
              <CardDescription className="mt-1">
                {isEs
                  ? "El estado de automatización no está disponible. No se puede confirmar la entrega."
                  : "Automation status is unavailable. Delivery status cannot be confirmed."}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-3 pt-0 sm:flex-row sm:items-center">
          <p role="alert" className="text-sm text-muted-foreground">
            {error instanceof Error
              ? error.message
              : isEs
                ? "Error desconocido al consultar el servicio."
                : "An unknown error occurred while checking the service."}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void refetch()}
            disabled={isFetching}
            className="shrink-0"
          >
            <RefreshCw className={`mr-2 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
            {isEs ? "Reintentar" : "Retry"}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const countEntries = Object.entries(data.counts ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const emailReady = data.schemaReady && data.email.state === "ready";

  return (
    <Card className="overflow-hidden">
      <CardHeader className="border-b bg-muted/20 px-5 py-5 sm:px-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-lg">{title}</CardTitle>
              <Badge variant="outline" className="font-mono text-[10px] font-normal text-muted-foreground">
                {data.event}
              </Badge>
            </div>
            <CardDescription className="max-w-2xl">{description}</CardDescription>
          </div>
          <div className="flex items-center gap-2 self-start rounded-md border bg-card px-3 py-2 text-xs text-muted-foreground">
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
            {isEs ? "Actualiza cada 30 s" : "Refreshes every 30 sec"}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5 px-5 py-5 sm:px-6">
        <div className="grid gap-3 md:grid-cols-2">
          <section className="rounded-lg border border-border/70 bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <Mail className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-medium">{isEs ? "Correo electrónico" : "Email"}</p>
                  <p className="text-xs text-muted-foreground">
                    {isEs ? "Remitente" : "Sender"}: <span className="text-foreground">{data.sender || (isEs ? "No disponible" : "Not available")}</span>
                  </p>
                </div>
              </div>
              <Badge
                className={
                  emailReady
                    ? "border-0 bg-[hsl(var(--success)/.12)] text-[hsl(var(--success))]"
                    : "border-0 bg-destructive/10 text-destructive"
                }
              >
                {emailReady ? (
                  <CheckCircle2 className="mr-1 h-3 w-3" />
                ) : (
                  <Clock3 className="mr-1 h-3 w-3" />
                )}
                {emailReady ? (isEs ? "Listo" : "Ready") : (isEs ? "En pausa" : "Paused")}
              </Badge>
            </div>
            {!emailReady && (
              <div className="mt-3 flex gap-2 rounded-md bg-destructive/5 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
                <div>
                  <span className="font-medium text-foreground">
                    {isEs ? "Motivo de pausa: " : "Paused reason: "}
                  </span>
                  {pauseReasons[data.email.reason]?.[isEs ? 0 : 1] || (isEs ? "El envío no está disponible." : "Sending is unavailable.")}
                  <p className="mt-1">
                    {isEs
                      ? "Los recibos quedan retenidos y no se reproducen automáticamente al activar el envío."
                      : "Receipts are held and are not automatically replayed when sending is activated."}
                  </p>
                </div>
              </div>
            )}
          </section>

          <section className="rounded-lg border border-border/70 bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-md bg-muted text-muted-foreground">
                  <MessageSquareText className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-medium">WhatsApp</p>
                  <p className="text-xs text-muted-foreground">
                    {isEs ? "Canal no conectado" : "Channel not connected"}
                  </p>
                </div>
              </div>
              <Badge variant="secondary" className="shrink-0">
                {isEs ? "No configurado" : "Not configured"}
              </Badge>
            </div>
            <p className="mt-3 rounded-md bg-muted/50 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
              {data.whatsapp.reason || (isEs ? "El proveedor no está configurado." : "The provider is not configured.")}
              {" "}
              {isEs
                ? "Este contenido es un borrador; requiere configurar un proveedor y aprobar la plantilla antes de activarse."
                : "This is a draft; provider setup and template approval are required before activation."}
            </p>
          </section>
        </div>

        {countEntries.length > 0 && (
          <section aria-label={isEs ? "Conteos de cola" : "Queue counts"} className="rounded-lg border border-border/70">
            <div className="border-b px-4 py-3">
              <h3 className="text-sm font-medium">{isEs ? "Actividad de la cola" : "Queue activity"}</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {isEs
                  ? "Conteos reportados por el servicio para este evento."
                  : "Counts reported by the service for this event."}
              </p>
            </div>
            <div className="grid grid-cols-2 divide-x divide-y sm:grid-cols-3 lg:grid-cols-4">
              {countEntries.map(([key, value]) => (
                <div key={key} className="min-w-0 px-4 py-3">
                  <p className="truncate text-xs text-muted-foreground">{humanizeCountKey(key, isEs)}</p>
                  <p className="mt-1 font-mono text-xl tabular-nums text-foreground">
                    {formatQuantity(value, locale)}
                  </p>
                </div>
              ))}
            </div>
            {Object.prototype.hasOwnProperty.call(data.counts, "accepted") && (
              <p className="border-t bg-muted/20 px-4 py-2.5 text-xs leading-relaxed text-muted-foreground">
                {isEs
                  ? "Aceptado significa que el proveedor aceptó la solicitud; no confirma entrega ni lectura."
                  : "Accepted means the provider accepted the request; it does not confirm delivery or reading."}
              </p>
            )}
          </section>
        )}

        <section className="space-y-3">
          <div className="flex flex-col justify-between gap-1 sm:flex-row sm:items-end">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-muted-foreground" />
                <h3 className="text-sm font-medium">
                  {isEs ? "Contenido de confirmación" : "Acknowledgement content"}
                </h3>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {isEs
                  ? "Plantillas del sistema. Los datos se fijan al enviar la solicitud; las secciones opcionales vacías se omiten."
                  : "System-managed templates. Details are frozen on submission; empty optional sections are omitted."}
              </p>
            </div>
          </div>
          <div className="grid gap-3 xl:grid-cols-2">
            {data.templates.map((template) => (
              <TemplatePreview key={template.channel} template={template} isEs={isEs} />
            ))}
          </div>
        </section>

        <p className="border-t pt-4 text-xs leading-relaxed text-muted-foreground">
          {isEs
            ? "Este recibo solo se genera después de enviar correctamente una pre-cotización; guardar un borrador no lo activa."
            : "This receipt is generated only after a pre-quote is submitted successfully; saving a draft does not trigger it."}
        </p>
      </CardContent>
    </Card>
  );
}
