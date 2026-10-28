import * as React from "react";
import { Activity } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Quote } from "@shared/schema";
import { primaryAcquisition } from "@shared/quoteAttribution";
import { AcquisitionEvidence } from "./AcquisitionEvidence";

export type LeadOriginDetails = Partial<Pick<Quote,
  "partner" | "utmSource" | "utmMedium" | "utmCampaign" |
  "utmTerm" | "utmContent" | "landingPage" | "referrerUrl" | "acquisition" | "acquisitionAvailable"
>> & {
  quoteOrigin?: string | null;
  creator?: { fullName?: string | null; email?: string | null } | null;
};

/** Admin-only presentation: capture mode is not evidence of an acquisition channel. */
export function AdminLeadOrigin({ quote, lang }: { quote: LeadOriginDetails; lang: "es" | "en" }) {
  const es = lang === "es";
  const missing = es ? "No registrado" : "Not recorded";
  const text = (value?: string | null) => value?.trim() || null;
  const fields = [
    [es ? "Fuente" : "Source", text(quote.utmSource)],
    [es ? "Medio" : "Medium", text(quote.utmMedium)],
    ["Partner", text(quote.partner)],
    [es ? "Campaña" : "Campaign", text(quote.utmCampaign)],
    [es ? "Término" : "Term", text(quote.utmTerm)],
    [es ? "Contenido" : "Content", text(quote.utmContent)],
    [es ? "Página de entrada" : "Landing page", text(quote.landingPage)],
    [es ? "Referente" : "Referrer", text(quote.referrerUrl)],
  ];
  const channel = fields.slice(0, 3).filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`).join(" · ")
    || (text(quote.referrerUrl) ? `${es ? "Referente" : "Referrer"}: ${text(quote.referrerUrl)}` : missing);
  const assisted = quote.quoteOrigin === "assisted";
  const primary = quote.acquisition ? primaryAcquisition(quote.acquisition) : null;
  const capture = assisted ? (es ? "Venta asistida" : "Assisted sale")
    : quote.quoteOrigin === "public" ? (es ? "Formulario público (autoservicio)" : "Public form (self-service)")
    : quote.quoteOrigin === "self_service" ? (es ? "Autoservicio" : "Self-service") : missing;

  return (
    <Card className="min-w-0" data-testid="lead-origin">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Activity className="h-5 w-5 shrink-0" />
          {es ? "Origen del Lead" : "Lead Attribution"}
        </CardTitle>
        <CardDescription>
          {es ? "El canal de adquisición y la forma de captura se registran por separado."
            : "Acquisition channel and capture type are recorded separately."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid min-w-0 gap-4 md:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-sm text-muted-foreground">{assisted ? (es ? "Origen registrado" : "Recorded origin") : (es ? "Canal de adquisición registrado" : "Recorded acquisition channel")}</dt>
            <dd className="mt-1 font-medium [overflow-wrap:anywhere]" data-testid="lead-channel">{primary ? `${primary.source} · ${primary.channel}` : assisted && channel === missing ? capture : channel}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-sm text-muted-foreground">{es ? "Tipo de captura" : "Capture type"}</dt>
            <dd className="mt-1 font-medium" data-testid="lead-capture">{capture}</dd>
          </div>
          {assisted && <div className="min-w-0">
            <dt className="text-sm text-muted-foreground">{es ? "Creada por" : "Created by"}</dt>
            <dd className="mt-1 font-medium [overflow-wrap:anywhere]" data-testid="lead-creator">
              {text(quote.creator?.fullName) || text(quote.creator?.email) || missing}
            </dd>
            {text(quote.creator?.fullName) && text(quote.creator?.email) && <dd className="text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="lead-creator-email">{text(quote.creator?.email)}</dd>}
          </div>}
        </dl>
        <AcquisitionEvidence acquisition={quote.acquisition} available={quote.acquisitionAvailable} es={es} />
        {fields.some(([, value]) => value) && <dl className="grid min-w-0 gap-4 border-t pt-4 md:grid-cols-2 lg:grid-cols-4">
          {fields.filter(([, value]) => value).map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-sm font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>}
      </CardContent>
    </Card>
  );
}
