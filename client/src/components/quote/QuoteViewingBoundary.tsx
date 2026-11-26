import type { ReactNode } from "react";
import { formatQuantity } from "@shared/numberPresentation";
import { useQuery } from "@tanstack/react-query";
import { useRoute, Link } from "wouter";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { Button } from "@/components/ui/button";
import { OpportunityTimeline } from "./OpportunityTimeline";
import { COMMERCIAL_LABELS, type CommercialStage } from "@shared/quoteLifecycle";
import { StorageMoveContext } from "./StorageMoveContext";
import { AncillarySelectionSummary } from "./AncillarySelectionSummary";
import { requestedDayLabel } from "@shared/quoteDateDisplay";
import { ReservationSummaryDownload } from "./ReservationSummaryDownload";
import { QuoteDetailRecord, RecordSection } from "./QuoteDetailRecord";
import { RecordFacts } from "./QuoteRecordFacts";
import { IntakeOperationalDetails } from "./IntakeOperationalDetails";
import { AdminLeadOrigin } from "./AdminLeadOrigin";

async function read(path: string, signal: AbortSignal) {
  const response = await fetch(path, { credentials: "include", cache: "no-store", signal });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.message || "Unavailable"), { status: response.status });
  return body;
}

export function QuoteViewingBoundary({ managed }: { managed: ReactNode }) {
  const { user, sessionData } = useAuth();
  const actor = sessionData?.isImpersonated ? sessionData.operatorAccess : user;
  const { i18n } = useTranslation();
  const es = i18n.language === "es";
  const context = JSON.stringify([user?.id, actor?.activePlatformRole, actor?.effectivePermissions, sessionData?.isImpersonated]);
  const access = useQuery({
    queryKey: ["/api/admin/quotes/viewing-access", context],
    enabled: !!actor, staleTime: 0, refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const body = await read("/api/admin/quotes/viewing-access", signal);
      if (typeof body.canManage !== "boolean") throw new Error("Invalid action authority");
      return body as { canManage: boolean };
    },
  });
  if (access.data && !access.isError) return access.data.canManage
    ? <div key={context}>{managed}</div> : <ReadOnlyQuote key={context} context={context} />;
  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">
    {access.isError ? <Failure error={access.error} es={es} retry={() => void access.refetch()} />
      : <p role="status">{es ? "Verificando acceso…" : "Checking access…"}</p>}
  </DashboardLayout>;
}

function Failure({ error, es, retry }: { error: unknown; es: boolean; retry: () => void }) {
  const status = (error as { status?: number })?.status;
  return <div role="alert" className="space-y-3 rounded-xl border p-4">
    <p>{status === 403 ? (es ? "Tu rol activo no permite ver esta cotización." : "Your active role cannot view this quote.")
      : status === 404 ? (es ? "Cotización no encontrada." : "Quote not found.")
      : status === 410 ? (es ? "Esta cotización iniciada fue descartada." : "This started quote was discarded.")
      : (es ? "Información no disponible. No se pudo verificar; no equivale a una denegación de acceso." : "Information unavailable. Verification failed; this is not an access denial.")}</p>
    <Button variant="outline" onClick={retry}>{es ? "Reintentar" : "Retry"}</Button>
  </div>;
}

function ReadOnlyQuote({ context }: { context: string }) {
  const [, params] = useRoute("/admin/dashboard/quotes/:quoteId");
  const id = params?.quoteId;
  const { i18n } = useTranslation();
  const es = i18n.language === "es", lang = es ? "es" : "en";
  const base = `/api/admin/quotes/${id}`;
  const quote = useQuery({ queryKey: [base, context], enabled: !!id,
    queryFn: ({ signal }) => read(base, signal) });
  const commercial = useQuery({ queryKey: [`${base}/commercial`, context], enabled: !!quote.data,
    queryFn: ({ signal }) => read(`${base}/commercial`, signal) });
  const documents = useQuery({ queryKey: [`${base}/documents`, context], enabled: !!quote.data,
    queryFn: ({ signal }) => read(`${base}/documents`, signal) });
  const attachments = useQuery({ queryKey: [`${base}/attachments`, context], enabled: !!quote.data,
    queryFn: ({ signal }) => read(`${base}/attachments`, signal) });
  const q = quote.data?.quote;
  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">
    <div className="workspace-page space-y-5" data-testid="quote-read-only">
      <Link href="/admin/dashboard/quotes">{es ? "Volver a Ventas" : "Back to Sales"}</Link>
      <p role="status" className="rounded-xl border bg-muted p-4">{es
        ? "Solo lectura. Ver cotizaciones no autoriza edición, reasignación, decisiones financieras, despacho ni gestión de servicios."
        : "Read-only. Viewing quotes does not authorize editing, reassignment, financial decisions, dispatch or service management."}</p>
      {quote.isError ? <Failure error={quote.error} es={es} retry={() => void quote.refetch()} />
        : !q ? <p role="status">{es ? "Cargando cotización…" : "Loading quote…"}</p> : <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold">{q.quoteNumber || q.id}</h1>
            <ReservationSummaryDownload quoteId={q.id} lang={lang} />
          </div>
          <QuoteDetailRecord quoteId={q.id} quote={q} lang={lang}
            inventoryEvidence={<IntakeOperationalDetails quoteId={q.id} quote={q} lang={lang} section="measurements" />}
            content={{ supporting: <RecordFacts source={q} lang={lang} fields={[["clientNotes", "Notas del cliente", "Customer notes"], ["adminNotes", "Notas internas", "Internal notes"]]} />,
              attribution: <><AdminLeadOrigin quote={q} lang={lang} /><RecordFacts source={{ ...q, creator: q.creator?.fullName || q.createdBy?.fullName,
                owner: q.followUpOwner?.fullName || q.followUpOwnerUser?.fullName }} lang={lang}
                fields={[["quoteOrigin", "Origen", "Origin"], ["creator", "Creado por", "Created by"], ["owner", "Seguimiento", "Follow-up"],
                  ["createdAt", "Creada", "Created"], ["updatedAt", "Actualizada", "Updated"]]} /></> }} />
          {commercial.isError ? <Failure error={commercial.error} es={es} retry={() => void commercial.refetch()} />
            : <p>{es ? "Etapa" : "Stage"}: {COMMERCIAL_LABELS[(commercial.data?.workQueueStage || commercial.data?.stage) as CommercialStage]?.[lang] || "—"}
              {commercial.data?.advancedWithoutSending && (commercial.data?.workQueueStage || commercial.data?.stage) === "sent" && <span> · {es ? "Avanzada sin enviar" : "Advanced without sending"}</span>}
              {commercial.data?.safeguards?.evidenceUnavailable && <span role="alert"> · {es ? "Evidencia no disponible" : "Evidence unavailable"}</span>}</p>}
          <RecordSection id="files" title={es ? "Documentos y archivos" : "Documents & attachments"} open>
            {documents.isError ? <Failure error={documents.error} es={es} retry={() => void documents.refetch()} />
              : documents.isLoading ? <p>{es ? "Cargando documentos…" : "Loading documents…"}</p>
              : documents.data?.documents?.length ? documents.data.documents.map((doc: any) =>
                <p key={doc.id}><a className="underline" href={`/api/quotes/${encodeURIComponent(id!)}/pdf/${encodeURIComponent(doc.id)}/download`}>{doc.fileName}</a></p>)
                : <p>{es ? "No hay documentos generados." : "No generated documents."}</p>}
            {attachments.isError ? <Failure error={attachments.error} es={es} retry={() => void attachments.refetch()} />
              : attachments.isLoading ? <p>{es ? "Cargando archivos…" : "Loading attachments…"}</p>
              : attachments.data?.attachments?.length ? attachments.data.attachments.map((file: any) =>
                <p key={file.id}><a className="underline" href={`${base}/attachments/${encodeURIComponent(file.id)}/content?download=1`}>{file.fileName}</a></p>)
                : <p>{es ? "No hay archivos adjuntos." : "No attachments."}</p>}
          </RecordSection>
          <OpportunityTimeline quoteId={id!} lang={lang} active />
        </>}
    </div>
  </DashboardLayout>;
}
