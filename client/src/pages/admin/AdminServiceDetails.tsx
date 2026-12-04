import { AppointmentSummary } from "@/components/quote/AppointmentSummary";
import { historicalCatchup, historicalCatchupWarning } from "@shared/historicalQuotation";
import { formatQuantity } from "@shared/numberPresentation";
import { pickupLabel, requestedDayLabel } from "@shared/quoteDateDisplay";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useRoute, useSearch } from "wouter";
import { originatingQuoteHref } from "@shared/adminWorkspaces";
import { serviceTransitionBlock, SERVICE_LIFECYCLE, serviceLifecycleForRecord } from "@shared/serviceLifecycle";
import { PLATFORM_CAPABILITIES, hasPlatformPermission } from "@shared/platformAdmin";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { ArrowLeft, CalendarDays, CheckCircle2, Clock3, CreditCard, FileText, History, Flag, Loader2, MapPin, PackageCheck, Truck, Upload, Users, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { useTranslation } from "react-i18next";
import { hasCommercialConfirmation } from "@shared/quoteLifecycle";
import { QuoteFinancePanel } from "@/components/quote/QuoteFinancePanel";
import { PartnerServiceReports } from "@/components/admin/PartnerServiceReports";
import { ServicePreparationControls } from "@/components/admin/ServicePreparationControls";
import { AdminDispatchConsole } from "@/components/dispatch/AdminDispatchConsole";
import { QuoteSourcingPanel } from "@/components/quote/QuoteSourcingPanel";
import { intervalLabel } from "@shared/quoteDateDisplay";
import { ServiceAllocation } from "@/components/dispatch/ServiceAllocation";
import { WorkspaceRecordHeader, WorkspaceSectionNav, type WorkspaceTab } from "@/components/services/WorkspacePresentation";
import { safeServiceReturnUrl } from "@/lib/serviceWorkspaceNavigation";
import { QuoteActivityWorkspace } from "@/components/quote/QuoteActivityWorkspace";
import { SALES_SECTIONS } from "@shared/sectionPermissions";
import { ServiceWorkingDetailsWorkspace } from "@/components/services/ServiceWorkingDetailsWorkspace";
import { ServicePreparationStageWorkspace } from "@/components/services/ServicePreparationStageWorkspace";
import { ServiceEvidenceReview } from "@/components/quote/ServiceEvidenceReview";
import { SharedDossier } from "@/components/quote/SharedDossier";
import { ServiceActualTrucks } from "@/components/services/ServiceActualTrucks";
import { ServiceSavedScope } from "@/components/services/ServiceSavedScope";
import { serviceAppointmentLabel } from "@shared/serviceWorkingDetails";
import { ServiceRecordSummary, ServiceSpaceHeading, ServiceStageHeading } from "@/components/services/ServiceJourneyPresentation";
import { ServiceHandoffHistory } from "@/components/services/ServiceHandoffHistory";
import { ServiceSurveyPanel } from "@/components/services/ServiceSurvey";

type Checklist = { key: string; label?: string; labelEs?: string; completed: boolean; notes?: string | null; required?: boolean };
type Service = { id: string; serviceNumber?: string | null; quote?: any; snapshot?: any; collection?: any; collections?: any[]; checklist?: Checklist[]; assignment?: any; resources?: any; stage?: string; readinessStatus?: string; timeline?: any[]; feedback?: any; paymentDeadline?: string | null; alerts?: string[]; [key: string]: any };
async function request(url: string, method: string, body?: unknown) { const r = await fetch(url, { method, credentials: "include", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); if (!r.ok) { const b = await r.json().catch(() => null); throw new Error(b?.message || "Request failed"); } return r.json(); }
const read = (body: any): Service => {
  const service = body?.service || body?.data || body || {};
  if (typeof service.id !== "string" || !service.id) throw new Error("Invalid service response");
  const snapshot = typeof service.snapshot === "string" ? JSON.parse(service.snapshot) : (service.snapshot || {});
  return {
    ...body,
    ...snapshot,
    ...service,
    snapshot,
    quote: service.quote || body?.quote || snapshot.quote || snapshot.quoteSnapshot,
    collection: body?.collection || service.collection || snapshot.collection,
    checklist: body?.checklist || service.checklist || snapshot.checklist || [],
    timeline: body?.timeline || service.timeline || [],
    feedback: body?.feedback || service.feedback || snapshot.feedback,
  };
};

const displayValue = (value: unknown) => {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") return "";
  return String(value);
};
const humanize = (value: string) => value.replace(/([A-Z])/g, " $1").replace(/[_-]+/g, " ").replace(/^./, char => char.toUpperCase());

function ServiceStageActions({
  stage,
  pending,
  lang,
  onTransition,
}: {
  stage: string;
  pending: boolean;
  lang: "es" | "en";
  onTransition: (stage: string) => void;
}) {

  return (
    <div className="flex flex-wrap gap-2">
      {(stage === "on_hold" || stage === "exception") && !serviceTransitionBlock(stage, "confirmed") && (
        <Button variant="outline" onClick={() => onTransition("confirmed")} disabled={pending}>
          {lang === "es" ? "Recuperar servicio" : "Recover service"}
        </Button>
      )}
    </div>
  );
}

function ServiceDetailsRecord() {
  const { i18n } = useTranslation(); const lang = i18n.language === "es" ? "es" : "en"; const [, setLocation] = useLocation(); const [, params] = useRoute("/admin/dashboard/services/:serviceId"); const id = params?.serviceId; const qc = useQueryClient();
  const workspace = new URLSearchParams(useSearch()).get("workspace");
  const quoteWorkspace = new URLSearchParams(useSearch()).get("quoteWorkspace");
  const paramsSearch = useSearch();
  const urlParams = new URLSearchParams(paramsSearch);
  const returnTo = safeServiceReturnUrl(urlParams.get("returnTo"), workspace);
  const activeTab = (["stage", "details", "activity", "finance"].includes(urlParams.get("space") || "")
    ? urlParams.get("space") : "stage") as WorkspaceTab;
  const navigateTab = (tab: WorkspaceTab) => {
    const next = new URLSearchParams(paramsSearch);
    if (tab === "stage") next.delete("space"); else next.set("space", tab);
    setLocation(`/admin/dashboard/services/${encodeURIComponent(id || "")}${next.size ? `?${next}` : ""}`);
  };
  const identity = useCurrentIdentity();
  const principal = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  const permissions = principal?.effectivePermissions || [];
  const accessKey = `${identity.sessionId}:${identity.data?.isImpersonated ? "acting-as" : "direct"}:${identity.data?.user?.id || "unknown"}:${principal?.activePlatformRole}:${permissions.join(",")}`;
  const canExecute = hasPlatformPermission(permissions, PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_EXECUTE);
  const canFinance = hasPlatformPermission(permissions, SALES_SECTIONS.quotes) &&
    hasPlatformPermission(permissions, "action:quotes:manage");
  const canManageServiceCollections = hasPlatformPermission(permissions, "module:payments");
  const canViewQuoteActivity = hasPlatformPermission(permissions, SALES_SECTIONS.quotes);
   const canFulfill = !identity.data?.isImpersonated && [
     PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_PREPARE, PLATFORM_CAPABILITIES.SERVICE_CX_PREPARE,
   ].some(permission => hasPlatformPermission(permissions, permission));
  const [note, setNote] = useState(""); const [reason, setReason] = useState(""); const [transfer, setTransfer] = useState({ amount: "", currency: "MXN", reference: "", evidenceReference: "", notes: "" }); const [review, setReview] = useState<Record<string, string>>({});
  const query = useQuery({ queryKey: [`/api/admin/services/${id}`, accessKey], enabled: !!id && identity.isSuccess, retry: false, queryFn: async () => read(await request(`/api/admin/services/${id}`, "GET")) });
  const mutate = useMutation({
    mutationFn: ({ url, method, body }: { url: string; method: string; body?: unknown }) => request(url, method, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [`/api/admin/services/${id}`] });
      qc.invalidateQueries({ queryKey: ["/api/admin/services"] });
      const quoteId = query.data?.quoteId;
       if (quoteId) for (const suffix of ["", "/commercial", "/history", "/activity-log", "/finance", "/timeline", "/manual-activities"])
        qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}${suffix}`] });
      for (const key of ["/api/admin/quotes", "/api/admin/quotes/my-sales-results", "/api/admin/analytics/quote-funnel"])
        qc.invalidateQueries({ queryKey: [key] });
      setNote("");
    },
  });
  const service = query.data as Service | undefined;
  const liveQuote = service?.quote || {};
  const quoteReference = service?.quoteNumber || liveQuote.quoteNumber || service?.snapshot?.quoteNumber || "—";
  const accepted = service?.snapshot || {};
  const quote = { ...(accepted.commercialTerms?.snapshot?.quote || {}), id: service?.quoteId,
    customerName: accepted.contact?.name, contactEmail: accepted.contact?.email,
    fromAddress: accepted.addresses?.from, toAddress: accepted.addresses?.to,
    clientNotes: accepted.clientNotes };
  const collection = service?.collection || service?.collections?.[0]; const paymentDeadline = service?.paymentDeadline || collection?.deadline; const stage = service?.stage || "";
  const stageText = SERVICE_LIFECYCLE.find(item => item.key === serviceLifecycleForRecord(service || {}).stage)?.[lang]
     || `${lang === "es" ? "Compatibilidad · sin etapa vigente" : "Compatibility · no current stage"} · ${stage || "—"}`;
  const paymentEvidenceLocked = hasCommercialConfirmation(liveQuote);
   const act = (toStage: string) => {
    if (toStage !== "confirmed" || !["on_hold", "exception"].includes(stage)) return;
    mutate.mutate({ url: `/api/admin/services/${id}/transition`, method: "POST", body: { toStage, expectedVersion: service?.preparation?.version || 0, reason: reason || undefined, notes: note || undefined } });
  };
  const title = lang === "es" ? "Detalle del servicio" : "Service detail";
   if (identity.isPending || query.isLoading) return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="space-y-3 p-6" aria-label={lang === "es" ? "Cargando servicio" : "Loading service"}><div className="workspace-skeleton h-10" /><div className="workspace-skeleton h-20" /><div className="workspace-skeleton h-48" /></div></DashboardLayout>;
   if (identity.isError) return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 p-5" role="alert"><p className="text-sm text-red-800">{lang === "es" ? "No se pudo confirmar la identidad activa." : "The active identity could not be confirmed."}</p><Button variant="outline" onClick={() => identity.refetch()} disabled={identity.isFetching}>{lang === "es" ? "Reintentar" : "Retry"}</Button></div></DashboardLayout>;
   if (query.isError || !service) return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 p-5" role="alert"><p className="text-sm text-red-800">{lang === "es" ? "No se pudo cargar el servicio." : "Service could not be loaded."}</p><Button variant="outline" onClick={() => query.refetch()} disabled={query.isFetching}>{lang === "es" ? "Reintentar" : "Retry"}</Button></div></DashboardLayout>;
   const collections = service.collections || (service.collection ? [service.collection] : []);
  const settledAmendments = (service.amendments?.items || []).filter((item: any) => item.status === "settled");
  const snapshot = service.snapshot || {};
   const commercialTerms = snapshot.commercialTerms || {};
   const agreedOffer = commercialTerms.snapshot || {};
    const agreedQuote = agreedOffer.quote && typeof agreedOffer.quote === "object" ? agreedOffer.quote : {};
   const agreedInventory = Array.isArray(agreedOffer.inventory) ? agreedOffer.inventory : agreedOffer.inventory?.items || [];
   const agreedDetails = agreedOffer.details && typeof agreedOffer.details === "object" ? agreedOffer.details : {};
    const frozenStorage = Object.fromEntries(Object.entries(agreedQuote).filter(([key, value]) => key.startsWith("storage") && value != null && typeof value !== "object"));
    const handoffStorage = snapshot.storage && typeof snapshot.storage === "object" ? snapshot.storage : {};
    const frozenContact = { contactName: agreedQuote.contactName, contactEmail: agreedQuote.contactEmail, contactPhone: agreedQuote.contactPhone };
    const handoffContact = snapshot.contact && typeof snapshot.contact === "object" ? snapshot.contact : {};
    const handoffAttachments = Array.isArray(snapshot.attachments) ? snapshot.attachments : [];
   const agreedAncillaries = Array.isArray(agreedOffer.ancillaryBreakdown) ? agreedOffer.ancillaryBreakdown : agreedOffer.ancillaryBreakdown?.lines || [];
    const serviceQuoteId = String(service.quoteId || quote.id || "");
   const hasSnapshotOffer = !!(snapshot.paymentPolicy || snapshot.offerRevisionId || snapshot.offerId || snapshot.finalOffer ||
    snapshot.commercialTerms?.snapshot || snapshot.commercialTerms?.offerRevisionId || liveQuote.paymentPolicy || liveQuote.finalOffer ||
    (service.offerRevisions || liveQuote.offers || []).some((offer: any) => !!offer?.snapshot));
  const addresses = snapshot.addresses || {};
  const price = commercialTerms.offerRevisionId
    ? { amount: commercialTerms.amount, currency: commercialTerms.currency || "—" }
    : { ...(snapshot.price || {}), currency: snapshot.price?.currency || "—" };
  const capacity = snapshot.capacity || {};
   const sectionReview = service.preparation?.sectionReview;
   const sectionReviewLabels: Record<string, string> = {
     contact: lang === "es" ? "Contacto" : "Contact",
     route: lang === "es" ? "Ruta" : "Route",
     inventory: lang === "es" ? "Inventario" : "Inventory",
     appointment: lang === "es" ? "Cita" : "Appointment",
     allocation: lang === "es" ? "Asignación" : "Allocation",
     price: lang === "es" ? "Ajustes y pagos" : "Adjustments & payments",
   };
   const reviewMissing = Array.isArray(sectionReview?.missingSections) ? sectionReview.missingSections : [];
    const preparationWorkflow = service.preparation?.preparationWorkflow || service.preparation?.workingDetails?.preparationWorkflow;
    const operationsReview = service.preparation?.operationsReview;
    const operationsMissing = Array.isArray(operationsReview?.missing) ? operationsReview.missing : null;
    const responsibleTeamLabel = service.preparation?.nextResponsibleTeam === "cx"
      ? (lang === "es" ? "Experiencia del Cliente" : "Customer Experience")
      : service.preparation?.nextResponsibleTeam === "operations"
        ? (lang === "es" ? "Operaciones" : "Operations")
        : service.preparation?.nextResponsibleTeam === "operations_execution"
          ? (lang === "es" ? "Operaciones · salida real" : "Operations · actual departure")
          : (lang === "es" ? "Responsable no disponible" : "Responsible team unavailable");
    const preparationSummary = !service.preparation
      ? (lang === "es" ? "Contrato de preparación no disponible" : "Preparation contract unavailable")
      : preparationWorkflow
        ? [
            sectionReview?.completed === true
              ? (lang === "es" ? "CX revisada 6/6" : "CX reviewed 6/6")
              : `${lang === "es" ? "CX pendiente" : "CX pending"}${reviewMissing.length ? ` · ${reviewMissing.map((key: string) => sectionReviewLabels[key] || key).join(", ")}` : ""}`,
            operationsReview?.submitted
              ? (lang === "es" ? "Entrega CX guardada" : "CX submission saved")
              : (lang === "es" ? "Entrega CX pendiente" : "CX submission pending"),
            operationsMissing
              ? `${lang === "es" ? "Checklist Operaciones" : "Operations checklist"} ${6 - operationsMissing.length}/6`
              : (lang === "es" ? "Checklist Operaciones no verificable" : "Operations checklist unverified"),
            operationsReview?.approved === true
              ? (lang === "es" ? "Aprobación Operaciones vigente" : "Current Operations approval")
              : (lang === "es" ? "Aprobación Operaciones pendiente" : "Operations approval pending"),
            `${lang === "es" ? "Siguiente responsable" : "Next responsible"}: ${responsibleTeamLabel}`,
          ].join(" · ")
        : `${sectionReview?.completed === true
          ? (lang === "es" ? "Preparación histórica revisada" : "Historical preparation reviewed")
          : `${lang === "es" ? "Revisión histórica pendiente" : "Historical review pending"}${reviewMissing.length ? ` · ${reviewMissing.map((key: string) => sectionReviewLabels[key] || key).join(", ")}` : ""}`} · ${responsibleTeamLabel} · ${service.preparation.ready
            ? (lang === "es" ? "Requisitos de ejecución vigentes" : "Execution prerequisites current")
            : (lang === "es" ? "Ejecución pendiente" : "Execution pending")}`;
  const vehicles = Array.isArray(service.resources) ? service.resources.map((item: any) => item.vehicle || item) : (service.resources?.vehicles || []);
   const preparationStage = ["preparing", "operations_preparing", "ready_for_service", "ready_for_departure", "ready_before_departure"].includes(stage);
   const allocationContent = canFulfill && service.quoteId && !service.startedAt && !service.completedAt && !service.cancelledAt &&
     preparationStage ? <section className="space-y-4" aria-label={lang === "es" ? "Resolver asignación" : "Resolve fulfillment"}>
       <p className="text-sm">{lang === "es" ? "Operaciones es responsable de asignar unidades. Atención al cliente y Operaciones pueden completar esta preparación compartida. Revisar la sección no reserva recursos." : "Operations is accountable for vehicle assignment. Customer Experience and Operations can complete this shared preparation. Reviewing this section does not reserve resources."}</p>
       {service.fulfillment?.route === "manual" && !service.assignmentId &&
         <QuoteSourcingPanel key={`sourcing-${service.id}`} quoteId={service.quoteId} lang={lang} serviceId={service.id} />}
       <AdminDispatchConsole key={service.id} quoteId={service.quoteId} quote={liveQuote} lang={lang} embedded serviceContext />
     </section> : null;
   const preparationControls = service.preparation && <ServicePreparationControls key={`${service.id}:${accessKey}`} serviceId={service.id} stage={service.stage || ""}
     preparation={service.preparation} completion={service.physicalCompletion}
     onRefresh={() => qc.refetchQueries({ queryKey: [`/api/admin/services/${id}`, accessKey], exact: true }, { throwOnError: true })}
     permissions={Object.values(service.preparation.teams || {}).some((team: any) => team.blockers?.includes("terminal_or_historical_requires_reconciliation")) ? [] : permissions} lang={lang}
     onChanged={() => {
       qc.invalidateQueries({ queryKey: [`/api/admin/services/${id}`] });
       qc.invalidateQueries({ queryKey: ["/api/admin/services"] });
       for (const key of ["/api/admin/quotes", "/api/admin/quotes/my-sales-results", "/api/admin/analytics/quote-funnel"])
         qc.invalidateQueries({ queryKey: [key] });
       if (service.quoteId) qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${service.quoteId}`] });
     }} />;
    // This is current service evidence, never a frozen quote snapshot. Keep it
    // available if the independent quotation history is denied or unavailable.
    const serviceHistory = <section className="space-y-3 rounded-xl border bg-card p-4" aria-label={lang === "es" ? "Historial del servicio" : "Service history"}>
      <h2 className="font-semibold">{lang === "es" ? "Historial del servicio" : "Service history"}</h2>
      {service.timeline?.length ? service.timeline.map((event: any, i: number) => <div key={event.id || i} className="border-l-2 border-[#d9c4bd] pl-4">
        <p className="font-medium">{event.label || event.action || event.actionType || event.type || (lang === "es" ? "Actualización" : "Update")}</p>
        <p className="text-xs text-muted-foreground">{event.actorName || event.actorId || ""}{event.createdAt ? ` · ${new Date(event.createdAt).toLocaleString()}` : ""}</p>
        <p className="text-sm text-muted-foreground">{event.notes || event.note || event.description || ""}</p>
      </div>) : <p className="text-sm text-muted-foreground">{lang === "es" ? "Sin eventos todavía." : "No events yet."}</p>}
       <ServiceHandoffHistory workflow={preparationWorkflow} lang={lang} />
    </section>;
    return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="w-full min-w-0 space-y-4 [&_button]:max-w-full [&_button]:whitespace-normal">
    {historicalCatchup.enabled && <p role="status" data-testid="historical-service-catchup-warning" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{historicalCatchupWarning[lang]}</p>}
     <WorkspaceRecordHeader className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Button aria-label={lang === "es" ? "Volver a servicios" : "Back to services"} variant="ghost" size="icon" onClick={() => setLocation(returnTo)}><ArrowLeft className="h-5 w-5" /></Button>
        <div className="min-w-0 break-words"><p className="text-[10px] font-bold uppercase tracking-[.15em] text-[#b85631]">{workspace === "admin-customer-care" ? (lang === "es" ? "Atención al cliente · Servicios" : "Customer Care · Services") : (lang === "es" ? "Operaciones · Servicios" : "Operations · Services")}</p><div className="mt-1 flex flex-wrap items-center gap-2"><h1 className="text-lg font-bold tracking-tight text-foreground">{service.serviceNumber || (lang === "es" ? "Histórico · sin número de servicio" : "Historical · no service number")}</h1><Badge variant="outline">{lang === "es" ? "Servicio" : "Service"}</Badge></div><p className="mt-1 text-xs text-muted-foreground">{title}</p></div>
      </div>
       <div className="flex max-w-full flex-wrap items-center gap-2 self-end sm:self-auto">{hasPlatformPermission(permissions, SALES_SECTIONS.quotes) && serviceQuoteId && <Button variant="outline" onClick={() => setLocation(originatingQuoteHref(serviceQuoteId, workspace, quoteWorkspace))}>{lang === "es" ? "Ver cotización" : "View quote"}</Button>}<Badge className="max-w-full whitespace-normal break-all bg-[#351d3d] px-3 py-1.5 text-white">{stageText}</Badge></div>
     </WorkspaceRecordHeader>
      <ServiceRecordSummary lang={lang} customer={service.preparation?.workingDetails?.contact?.name || service.customer?.fullName || liveQuote.contactName || snapshot.contact?.name || "—"}
        appointment={serviceAppointmentLabel(service, lang)} quoteReference={quoteReference} responsible={responsibleTeamLabel} summary={preparationSummary} />
       <WorkspaceSectionNav active={activeTab} onChange={navigateTab} lang={lang} panelPrefix="service-workspace"
         variant="cards"
         className="grid grid-cols-2 gap-2 rounded-xl border border-[#4e2069]/10 bg-[#f7f1f8] p-1.5 sm:grid-cols-4" />
       <div id="service-workspace-details" role="tabpanel" aria-labelledby="service-workspace-tab-details" tabIndex={0} hidden={activeTab !== "details"} className="w-full min-w-0 space-y-5 [overflow-wrap:anywhere] [&_fieldset]:min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069]">
       <ServiceSpaceHeading icon={FileText} title={lang === "es" ? "Todos los detalles" : "All details"} description={lang === "es" ? "Información operativa actual, recursos y evidencia original. Los cambios operativos no modifican el acuerdo congelado." : "Current operational information, resources and original evidence. Operational edits do not change the frozen agreement."} />
       <ServiceSavedScope service={service} lang={lang} />
       <section data-testid="service-original-lifecycle" className="rounded-xl border bg-card p-4 text-sm">
         <h2 className="font-semibold">{lang === "es" ? "Etapa original e información de cierre" : "Original stage and closure information"}</h2>
         <p>{lang === "es" ? "Etapa guardada" : "Saved stage"}: <code>{stage || "—"}</code></p>
          {!serviceLifecycleForRecord(service).stage && <p>{lang === "es" ? "Dato de compatibilidad sin etapa vigente. Su lectura no reclasifica el servicio ni acredita confirmación o ejecución." : "Compatibility data without a current stage. Reading it neither reclassifies the service nor proves confirmation or performance."}</p>}
         {stage === "closed" && <p>{lang === "es" ? "Cerrado (histórico), agrupado en Servicio realizado. Esta agrupación no acredita ejecución física ni cierra la oportunidad RK." : "Closed (historical), grouped under Service performed. This grouping neither proves physical performance nor closes the RK opportunity."}</p>}
         {service.closedAt && <p>{lang === "es" ? "Cierre histórico" : "Historical closure"}: {displayValue(service.closedAt)}</p>}
         {service.closedBy && <p>{lang === "es" ? "Responsable del cierre histórico" : "Historical closure actor"}: {displayValue(service.closedBy)}</p>}
       </section>
      <h2 className="text-lg font-semibold">{lang === "es" ? "2. Asignación y recursos planificados" : "2. Planned assignment and resources"}</h2>
      <Card><CardHeader><CardTitle>{lang === "es" ? "Asignación operativa actual" : "Current operational assignment"}</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">
      <p role="status">{service.fulfillment?.currentReservation?.status === "confirmed"
        ? (lang === "es" ? "Recursos reservados" : "Resources reserved")
        : (lang === "es" ? "Pendiente de Operaciones" : "Pending Operations")}</p>
      <p>{lang === "es" ? "Ruta" : "Route"}: {service.fulfillment?.route || "—"}</p>
      {service.fulfillment?.commitment && <div>
        <p>{lang === "es" ? "Compromiso del Mover" : "Mover commitment"}: {service.fulfillment.commitment.companyName || service.fulfillment.commitment.moverProfileId} · {service.fulfillment.commitment.status}</p>
        <p>{intervalLabel(service.fulfillment.commitment.startsAt, service.fulfillment.commitment.endsAt, service.fulfillment.commitment.timezone, lang)}</p>
      </div>}
      {service.assignment && <p>{lang === "es" ? "Intervalo asignado" : "Assigned interval"}: {intervalLabel(service.assignment.startsAt, service.assignment.endsAt, service.fulfillment?.commitment?.timezone || accepted.timezone, lang)} · {service.assignment.status}</p>}
      <p>Mover: {service.mover?.companyName || (lang === "es" ? "Sin asignación" : "Unassigned")}</p>
      <p>{lang === "es" ? "Vehículos" : "Vehicles"}: {vehicles.length ? vehicles.map((v: any) => v.name || v.licensePlate || v.id).join(", ") : (lang === "es" ? "Pendientes" : "Pending")}</p>
      <p>{lang === "es" ? "Personal" : "Personnel"}: {service.personnel?.length ? service.personnel.map((p: any) => p.name || p.id).join(", ") : (lang === "es" ? "Pendiente" : "Pending")}</p>
      <p className="text-muted-foreground">{lang === "es" ? "Los vínculos de recursos no acreditan por sí solos una reserva vigente; consulta la preparación." : "Resource links alone do not prove a current reservation; check readiness."}</p>
      {service.fulfillment?.currentReservation?.issues?.map((issue: string) => <p key={issue}>{issue.replace(/_/g, " ")}</p>)}
      {(["vehicleReservations", "personnelReservations"] as const).map(kind => <div key={kind}>
        <p className="font-semibold">{kind === "vehicleReservations" ? (lang === "es" ? "Reservas de vehículos" : "Vehicle reservations") : (lang === "es" ? "Reservas de personal" : "Personnel reservations")}</p>
        {service.fulfillment?.[kind]?.filter((r: any) => r.status !== "released").map((r: any) => <p key={r.id}>{kind === "vehicleReservations" ? vehicles.find((v: any) => v.id === r.vehicleId)?.name || r.vehicleId : service.personnel?.find((p: any) => p.id === r.crewId)?.name || r.crewId} · {r.status} · {intervalLabel(r.startsAt, r.endsAt, accepted.timezone, lang)}</p>)}
      </div>)}
      <details><summary>{lang === "es" ? "Evidencia original de confirmación" : "Original confirmation evidence"}</summary>
        <p>{service.fulfillment?.originalReservation?.status || (service.fulfillment?.originalReservationAvailable === false
          ? (lang === "es" ? "Evidencia no disponible en este entorno" : "Evidence unavailable in this environment")
          : (lang === "es" ? "Sin evidencia histórica" : "No historical evidence"))}</p>
        <p>{lang === "es" ? "No cambia con la asignación actual." : "Does not change with current assignment."}</p>
      </details>
     </CardContent></Card>
      {!preparationStage && (service.assignmentId || service.assignment?.id) &&
        <ServiceAllocation assignmentId={String(service.assignmentId || service.assignment.id)} companyId={service.mover?.id || service.assignment?.moverProfileId} admin lang={lang} />}
      <section data-testid="service-performance-records" className="space-y-4">
        <h2 className="text-lg font-semibold">{lang === "es" ? "3. Registro de lo realizado" : "3. Performed-service records"}</h2>
        {activeTab === "details" && <ServiceActualTrucks key={`${service.id}:${accessKey}`}
          serviceId={service.id} service={service} accessKey={accessKey} lang={lang}
          permissions={identity.data?.isImpersonated ? [] : permissions}
          onChanged={() => { qc.invalidateQueries({ queryKey: [`/api/admin/services/${id}`] }); }} />}
        {activeTab === "details" && <PartnerServiceReports key={service.id + ":" + (service.assignmentId || "")} serviceId={service.id} lang={lang} />}
        {(service as any).completion && <section className="break-words rounded-xl border bg-card p-4 text-sm">
          <h3 className="font-semibold">{lang === "es" ? "Cerrada — servicio realizado" : "Closed — service completed"}</h3>
          <p>{new Date((service as any).completion.completedAt).toLocaleString(lang === "es" ? "es-MX" : "en-US")} · {(service as any).completion.actorId}</p>
          <p>{(service as any).completion.evidenceReference}</p>
        </section>}
      </section>
      <h2 className="text-lg font-semibold">{lang === "es" ? "4. Acuerdo original y ajustes" : "4. Original agreement and amendments"}</h2>
      {settledAmendments.length > 0 && <Card><CardHeader><CardTitle>{lang === "es" ? "Ajustes aprobados · evidencia financiera separada" : "Approved amendments · separate financial evidence"}</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
      {settledAmendments.map((item: any) => <div key={item.id} className="rounded border p-3">
        <p>{item.reference || item.id} · {item.settlementStatus} · {item.revisedTotal} {item.currency}</p>
        <p>{item.reason}</p><p className="whitespace-pre-wrap">{displayValue(item.changes)}</p>
        <p>{lang === "es" ? "El acuerdo original y el número de servicio se conservan. La liquidación no aplica automáticamente cambios operativos." : "Original agreement and service number retained. Settlement does not automatically apply operational changes."}</p>
      </div>)}
      {service.amendments?.reconciliationRequired && <p role="alert">{lang === "es" ? "Conciliación financiera requerida." : "Finance reconciliation required."}</p>}
    </CardContent></Card>}
      {commercialTerms.snapshot && <Card className="overflow-hidden border-[#b9a5be] bg-[#fffdfa]">
       <CardHeader className="border-b border-[#e6dce8] bg-[#f7f1f8]">
         <div className="flex flex-wrap items-start justify-between gap-3">
           <div><p className="text-[11px] font-bold uppercase tracking-[.16em] text-[#6d6075]">{lang === "es" ? "Registro inmutable" : "Immutable record"}</p><CardTitle className="mt-1">{lang === "es" ? "Términos comerciales acordados" : "Agreed commercial terms"}</CardTitle><p className="mt-1 text-sm text-muted-foreground">{lang === "es" ? "Copia congelada al confirmar la venta; no representa la asignación ni el estado actual de la operación." : "Frozen copy from sale confirmation; it does not represent assignment or the current operational state."}</p></div>
           <Badge variant="outline" className="border-[#b9a5be] bg-white">{lang === "es" ? "Solo lectura" : "Read only"}</Badge>
         </div>
       </CardHeader>
       <CardContent className="space-y-5 p-4 sm:p-5">
         {agreedOffer.agreedServiceStart && <AppointmentSummary snapshot={agreedOffer} lang={lang} />}
         <div className="grid gap-3 sm:grid-cols-3">
           <div className="rounded-lg border bg-white p-3"><p className="text-xs uppercase text-muted-foreground">{lang === "es" ? "Importe acordado" : "Agreed amount"}</p><p className="mt-1 text-lg font-semibold text-[#351d3d]">{formatQuantity(commercialTerms.amount, lang)} {commercialTerms.currency || "MXN"}</p></div>
           <div className="rounded-lg border bg-white p-3"><p className="text-xs uppercase text-muted-foreground">{lang === "es" ? "Revisión de oferta" : "Offer revision"}</p><p className="mt-1 font-semibold">{commercialTerms.offerRevisionId || "—"}</p></div>
           <div className="rounded-lg border bg-white p-3"><p className="text-xs uppercase text-muted-foreground">{lang === "es" ? "Versión" : "Version"}</p><p className="mt-1 font-semibold">{commercialTerms.offerVersion ?? "—"}</p></div>
         </div>
         <div className="grid gap-4 lg:grid-cols-2">
           <section className="rounded-lg border p-3">
             <h3 className="font-semibold">{lang === "es" ? "Inventario incluido" : "Included inventory"}</h3>
             {agreedInventory.length ? <ul className="mt-2 divide-y">{agreedInventory.map((item: any, index: number) => <li key={item.id || index} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span className="font-medium">{item.name || item.itemName || item.label || (lang === "es" ? "Artículo" : "Item")}</span><span className="text-muted-foreground">{item.quantity != null ? `${item.quantity} × ` : ""}{item.room || item.category || ""}</span>{item.notes && <p className="basis-full text-xs text-muted-foreground">{item.notes}</p>}</li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">{lang === "es" ? "Sin inventario detallado en la oferta." : "No itemized inventory in the offer."}</p>}
           </section>
           <section className="rounded-lg border p-3">
             <h3 className="font-semibold">{lang === "es" ? "Servicios adicionales acordados" : "Agreed ancillary services"}</h3>
             {agreedAncillaries.length ? <ul className="mt-2 divide-y">{agreedAncillaries.map((line: any, index: number) => <li key={line.id || index} className="flex justify-between gap-3 py-2 text-sm"><span>{line.name || line.label || line.serviceName || (lang === "es" ? "Servicio adicional" : "Ancillary service")}{line.quantity ? ` · ${line.quantity}` : ""}</span><span className="shrink-0 font-medium">{line.amount != null ? `${line.amount} ${line.currency || commercialTerms.currency || "MXN"}` : ""}</span></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">{lang === "es" ? "Sin desglose adicional registrado." : "No ancillary breakdown recorded."}</p>}
           </section>
           <section className="rounded-lg border p-3">
              <h3 className="font-semibold">{lang === "es" ? "Bodega en la oferta congelada" : "Frozen offer storage"}</h3>
              {Object.keys(frozenStorage).length ? <dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">{Object.entries(frozenStorage).map(([key, value]) => <div key={key}><dt className="text-xs text-muted-foreground">{humanize(key)}</dt><dd className="text-sm font-medium">{displayValue(value)}</dd></div>)}</dl> : <p className="mt-2 text-sm text-muted-foreground">{lang === "es" ? "Sin datos de bodega en la oferta congelada." : "No storage details in the frozen offer."}</p>}
              {Object.keys(handoffStorage).length > 0 && <div className="mt-3 border-t pt-3"><p className="text-xs font-semibold uppercase text-muted-foreground">{lang === "es" ? "Capturado en la entrega operativa" : "Captured at operational handoff"}</p><dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">{Object.entries(handoffStorage).filter(([, value]) => value != null && typeof value !== "object").map(([key, value]) => <div key={key}><dt className="text-xs text-muted-foreground">{humanize(key)}</dt><dd className="text-sm font-medium">{displayValue(value)}</dd></div>)}</dl></div>}
           </section>
           <section className="rounded-lg border p-3">
              <h3 className="font-semibold">{lang === "es" ? "Contacto en la oferta congelada" : "Frozen offer contact"}</h3>
              <dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">{Object.entries(frozenContact).filter(([, value]) => value != null && typeof value !== "object").map(([key, value]) => <div key={key}><dt className="text-xs text-muted-foreground">{humanize(key)}</dt><dd className="break-words text-sm font-medium">{displayValue(value)}</dd></div>)}</dl>
              {!Object.values(frozenContact).some(value => value != null && value !== "") && <p className="mt-2 text-sm text-muted-foreground">{lang === "es" ? "Sin contacto incluido en la oferta congelada." : "No contact included in the frozen offer."}</p>}
              {Object.keys(handoffContact).length > 0 && <div className="mt-3 border-t pt-3"><p className="text-xs font-semibold uppercase text-muted-foreground">{lang === "es" ? "Capturado en la entrega operativa" : "Captured at operational handoff"}</p><dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">{Object.entries(handoffContact).filter(([, value]) => value != null && typeof value !== "object").map(([key, value]) => <div key={key}><dt className="text-xs text-muted-foreground">{humanize(key)}</dt><dd className="break-words text-sm font-medium">{displayValue(value)}</dd></div>)}</dl></div>}
           </section>
         </div>
         <section className="rounded-lg border p-3">
            <h3 className="font-semibold">{lang === "es" ? "Detalles de la oferta y archivos capturados en la entrega" : "Offer details & handoff-captured files"}</h3>
           <div className="mt-2 grid gap-4 sm:grid-cols-2">
             <div><p className="text-xs font-semibold uppercase text-muted-foreground">{lang === "es" ? "Detalles" : "Details"}</p>{Object.entries(agreedDetails).filter(([, value]) => value != null && typeof value !== "object").length ? <dl className="mt-1 grid gap-2 sm:grid-cols-2">{Object.entries(agreedDetails).filter(([, value]) => value != null && typeof value !== "object").map(([key, value]) => <div key={key}><dt className="text-xs text-muted-foreground">{humanize(key)}</dt><dd className="whitespace-pre-wrap text-sm">{displayValue(value)}</dd></div>)}</dl> : <p className="mt-1 text-sm text-muted-foreground">{lang === "es" ? "Sin detalles adicionales." : "No additional details."}</p>}</div>
              <div><p className="text-xs font-semibold uppercase text-muted-foreground">{lang === "es" ? "Archivos de la entrega (metadatos)" : "Handoff attachments (metadata)"}</p>{handoffAttachments.length ? <ul className="mt-1 space-y-2">{handoffAttachments.map((file: any, index: number) => <li key={file.id || index} className="rounded bg-muted/40 px-2 py-1.5 text-sm"><a className="font-medium text-[#4e2069] underline underline-offset-2" href={`/api/admin/quotes/${encodeURIComponent(serviceQuoteId)}/attachments/${encodeURIComponent(String(file.id))}/content`} target="_blank" rel="noreferrer">{file.fileName || (lang === "es" ? "Archivo adjunto" : "Attachment")}</a><p className="text-xs text-muted-foreground">{[file.mimeType, file.fileSize != null ? `${Math.round(file.fileSize / 1024)} KB` : null].filter(Boolean).join(" · ") || (lang === "es" ? "Metadatos disponibles" : "Metadata available")}</p></li>)}</ul> : <p className="mt-1 text-sm text-muted-foreground">{lang === "es" ? "Sin archivos capturados en la entrega." : "No attachments captured at handoff."}</p>}</div>
           </div>
         </section>
       </CardContent>
     </Card>}
      <h2 className="text-lg font-semibold">{lang === "es" ? "5. Notas y registros de referencia" : "5. Notes and supporting records"}</h2>
      {preparationStage && service.preparation?.workingDetails && (service.preparation.workspaceAvailable ?? service.workspaceAvailable) === true && <ServiceWorkingDetailsWorkspace key={`${service.id}:${accessKey}`} serviceId={service.id} service={service} stage={stage} permissions={permissions}
        accessKey={accessKey} canFinance={canFinance} lang={lang} active={activeTab === "details"} notesOnly={!["operations_preparing", "ready_for_service", "ready_for_departure", "ready_before_departure"].includes(stage)}
        allocationContent={allocationContent}
        onChanged={() => qc.invalidateQueries({ queryKey: [`/api/admin/services/${id}`] })}
        allowSubmission={!["operations_preparing", "ready_for_service", "ready_for_departure", "ready_before_departure"].includes(stage)} />}
      {["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(stage) && preparationControls}
      {service.unavailable?.length ? <p role="status" data-testid="service-unavailable-facts" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{lang === "es" ? "Información no disponible en este entorno (no equivale a un historial vacío): " : "Information unavailable in this environment (not the same as an empty history): "}{service.unavailable.map((key: string) => ({ confirmation_evidence: lang === "es" ? "evidencia de confirmación al cliente" : "customer confirmation evidence", price_adjustments: lang === "es" ? "ajustes de precio" : "price adjustments" } as Record<string, string>)[key] || key).join(", ")}.</p> : null}
      {service.alerts?.length ? <div data-testid="service-reference-alerts" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{service.alerts.join(" · ")}</div> : null}
      <details className="rounded-xl border bg-card p-4">
      <summary className="cursor-pointer font-semibold">{lang === "es" ? "Datos capturados en la entrega operativa" : "Information captured at operational handoff"}</summary>
      <p className="my-3 text-sm text-muted-foreground">{lang === "es" ? "Referencia histórica de la entrega a Servicios; puede diferir de los datos actuales guardados arriba." : "Historical handoff reference; it may differ from the current saved information above."}</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Card><CardContent className="flex items-center gap-3 pt-6"><CalendarDays className="h-8 w-8 text-[#b85631]" /><div><p className="text-xs uppercase text-muted-foreground">{lang === "es" ? "Cita al entregar a Servicios (hora local del origen)" : "Appointment at service handoff (origin-local time)"}</p><p className="font-semibold">{pickupLabel(snapshot, lang)}</p></div></CardContent></Card>
       <Card><CardContent className="flex items-center gap-3 pt-6"><PackageCheck className="h-8 w-8 text-[#b85631]" /><div><p className="text-xs uppercase text-muted-foreground">{lang === "es" ? "Revisión de preparación" : "Preparation review"}</p><p className="font-semibold">{sectionReview?.completed === true ? (lang === "es" ? "Completada" : "Complete") : Array.isArray(sectionReview?.missingSections) ? `${6 - Math.min(6, reviewMissing.length)}/6 ${lang === "es" ? "subsecciones" : "subsections"}` : (lang === "es" ? "Pendiente" : "Pending")}</p></div></CardContent></Card>
      <Card><CardContent className="flex items-center gap-3 pt-6"><Truck className="h-8 w-8 text-[#b85631]" /><div><p className="text-xs uppercase text-muted-foreground">{lang === "es" ? "Vehículos" : "Vehicles"}</p><p className="font-semibold">{vehicles.length || service.assignment?.vehicleCount || 0}</p></div></CardContent></Card>
      <Card><CardContent className="flex items-center gap-3 pt-6"><Users className="h-8 w-8 text-[#b85631]" /><div><p className="text-xs uppercase text-muted-foreground">{lang === "es" ? "Cuadrillas" : "Crews"}</p><p className="font-semibold">{service.assignment?.crewCountRequired || service.assignment?.crewCount || capacity.crewCount || 0}</p></div></CardContent></Card>
    </div>
    <div className="grid gap-4 lg:grid-cols-3"><Card><CardHeader><CardTitle>{lang === "es" ? "Cliente y alcance" : "Customer & scope"}</CardTitle></CardHeader><CardContent className="space-y-2 text-sm"><p className="font-semibold">{quote.customerName || quote.user?.fullName || quote.contactName || quote.user?.email || "—"}</p><p>{quote.fromAddress || "—"} → {quote.toAddress || "—"}</p><p>{lang === "es" ? "Días solicitados" : "Requested days"}: {requestedDayLabel(quote, lang)}</p><p>{quote.storageBranchName || quote.branchName || quote.companyName || "—"}</p></CardContent></Card>
      <Card><CardHeader><CardTitle className="flex items-center gap-2"><CreditCard className="h-4 w-4" />{lang === "es" ? "Cobro" : "Collection"}</CardTitle></CardHeader><CardContent className="space-y-2 text-sm"><div><span className="text-muted-foreground">{lang === "es" ? "Estado" : "State"}: </span><Badge variant="outline">{collection?.status || collection?.state || "—"}</Badge></div><p>{lang === "es" ? "Plazo" : "Deadline"}: <strong>{paymentDeadline ? new Date(paymentDeadline).toLocaleString() : "—"}</strong></p><p>{lang === "es" ? "Importe" : "Amount"}: {formatQuantity(collection?.amount, lang)} {collection?.currency || "—"}</p></CardContent></Card>
       <Card><CardHeader><CardTitle className="flex items-center gap-2"><Truck className="h-4 w-4" />{lang === "es" ? "Recursos y capacidad" : "Resources & capacity"}</CardTitle></CardHeader><CardContent className="space-y-2 text-sm"><p>{service.assignment?.partnerName || service.assignment?.companyName || quote.assignedMover?.companyName || "—"}</p>{vehicles.length ? vehicles.map((vehicle: any) => <p key={vehicle.id} className="rounded bg-muted/50 px-2 py-1">{vehicle.name || vehicle.licensePlate || vehicle.id}</p>) : <p className="text-muted-foreground">{lang === "es" ? "Sin vehículos registrados" : "No vehicles recorded"}</p>}<p>{lang === "es" ? "Capacidad requerida" : "Required capacity"}: {formatQuantity(capacity.weightKg, lang)} kg · {formatQuantity(capacity.volumeM3, lang)} m³</p></CardContent></Card></div>
    <Card><CardHeader><CardTitle className="flex items-center gap-2"><MapPin className="h-4 w-4" />{lang === "es" ? "Ruta y alcance operativo" : "Route & operational scope"}</CardTitle></CardHeader><CardContent className="grid gap-4 md:grid-cols-2"><div className="rounded-lg border p-4"><p className="text-xs font-semibold uppercase text-muted-foreground">{lang === "es" ? "Origen" : "Origin"}</p><p className="mt-1 font-medium">{addresses.from || quote.fromAddress || "—"}</p></div><div className="rounded-lg border p-4"><p className="text-xs font-semibold uppercase text-muted-foreground">{lang === "es" ? "Destino" : "Destination"}</p><p className="mt-1 font-medium">{addresses.to || quote.toAddress || "—"}</p></div><div><p className="text-sm text-muted-foreground">{lang === "es" ? "Precio confirmado" : "Confirmed price"}</p><p className="text-lg font-semibold">{formatQuantity(price.amount ?? quote.finalPrice ?? quote.priceProposalAmount, lang)} {price.currency || quote.priceProposalCurrency || "MXN"}</p></div><div><p className="text-sm text-muted-foreground">{lang === "es" ? "Notas del cliente" : "Customer notes"}</p><p className="whitespace-pre-wrap">{snapshot.clientNotes || quote.clientNotes || "—"}</p></div></CardContent></Card>
      </details>
     </div>
     <div id="service-workspace-stage" role="tabpanel" aria-labelledby="service-workspace-tab-stage" tabIndex={0} hidden={activeTab !== "stage"} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069]">
       <section className="mb-4" aria-label={lang === "es" ? "Encuesta de servicio" : "Service survey"}>
         <ServiceSurveyPanel serviceId={service.id} lang={lang} service={service} />
       </section>
      {!["confirmed", "preparing", "operations_preparing", "ready_for_service", "ready_for_departure", "ready_before_departure"].includes(stage) && <div className="mb-4"><ServiceStageHeading stage={stage} lang={lang} /></div>}
      {["operations_preparing", "ready_for_service", "ready_for_departure", "ready_before_departure"].includes(stage) ? <ServicePreparationStageWorkspace
        serviceId={service.id} service={service} accessKey={accessKey} permissions={permissions} lang={lang} active={activeTab === "stage"}
        onChanged={() => {
          qc.invalidateQueries({ queryKey: ["/api/admin/services"] });
        }}
        onOpenDetails={() => navigateTab("details")}
        onOpenHistory={() => navigateTab("activity")}
        departureControls={["ready_for_service", "ready_for_departure", "ready_before_departure"].includes(stage) ? preparationControls : undefined}
      /> : stage === "confirmed" ? <ServiceWorkingDetailsWorkspace serviceId={service.id} service={service} stage={stage} permissions={permissions}
        accessKey={accessKey} canFinance={canFinance} lang={lang} active={activeTab === "stage"}
        onChanged={() => {
          qc.invalidateQueries({ queryKey: [`/api/admin/services/${id}`] });
          qc.invalidateQueries({ queryKey: ["/api/admin/services"] });
        }} /> : <>
      <ServiceWorkingDetailsWorkspace serviceId={service.id} service={service} stage={stage} permissions={permissions}
        accessKey={accessKey} canFinance={canFinance} lang={lang} active={activeTab === "stage"}
        onOpenDetails={() => navigateTab("details")}
        nextStageContent={preparationStage ? preparationControls : undefined}
        evidenceContent={stage === "preparing" ? <Card>
          <CardHeader><CardTitle>{lang === "es" ? "Fotos, videos y archivos" : "Photos, videos & files"}</CardTitle></CardHeader>
          <CardContent><ServiceEvidenceReview serviceId={service.id} quoteId={serviceQuoteId} accessKey={accessKey}
            lang={lang} active={activeTab === "stage"} onOpenHistory={() => navigateTab("activity")} /></CardContent>
        </Card> : undefined}
        allocationContent={allocationContent}
        onChanged={() => {
          qc.invalidateQueries({ queryKey: [`/api/admin/services/${id}`] });
          qc.invalidateQueries({ queryKey: ["/api/admin/services"] });
        }} />
       {!preparationStage && !["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(stage) && preparationControls}
       {["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(stage) && <Card>
         <CardHeader><CardTitle>{stageText}</CardTitle></CardHeader>
         <CardContent className="space-y-3">
           {service.physicalCompletion && <section aria-label={lang === "es" ? "Resultado registrado" : "Recorded outcome"} className="space-y-2 rounded-lg border border-[#4e2069]/10 bg-[#fffdfa] p-3 text-sm">
             <p className="font-semibold">{lang === "es" ? "Resultado físico guardado" : "Saved physical outcome"}</p>
             <p>{service.physicalCompletion.completedAt} · {service.physicalCompletion.actorId}</p>
             <p>{service.physicalCompletion.evidenceReference}</p>
             <p>{lang === "es" ? "Pendientes" : "Outstanding items"}: {(service.physicalCompletion.outstandingItems || []).join("; ") || (lang === "es" ? "Ninguno registrado" : "None recorded")}</p>
             <p>{lang === "es" ? "Incidentes" : "Incidents"}: {(service.physicalCompletion.incidents || []).join("; ") || (lang === "es" ? "Ninguno registrado" : "None recorded")}</p>
           </section>}
           <p className="text-sm text-muted-foreground">{lang === "es" ? "Consulta el registro completo y los camiones utilizados en Todos los detalles, o la secuencia de eventos en Actividad e historial." : "See the complete record and trucks used in All details, or the event sequence in Activity and history."}</p>
           <p className="text-sm">{lang === "es" ? "Seguimiento" : "Follow-up"}: {service.feedback?.status || service.feedback?.state || (lang === "es" ? "Sin evidencia de envío" : "No delivery evidence")}</p>
           <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => navigateTab("details")}>{lang === "es" ? "Ver detalles" : "View details"}</Button>
           <Button variant="outline" onClick={() => navigateTab("activity")}>{lang === "es" ? "Ver historial" : "View history"}</Button></div>
         </CardContent>
       </Card>}
       <div className="space-y-4">
    {!["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(stage) && (canExecute && ["on_hold", "exception"].includes(stage) || canFinance && !!service.quoteId) && <details className="rounded-xl border bg-card p-3" data-testid="service-other-actions">
      <summary className="cursor-pointer text-sm font-semibold">{lang === "es" ? "Otras acciones" : "Other actions"}</summary>
      <CardContent className="space-y-3">
        {canExecute && ["on_hold", "exception"].includes(stage) && <div className="grid gap-2 pt-4 sm:grid-cols-2">
         <div><Label htmlFor="service-action-reason">{lang === "es" ? "Contexto de recuperación" : "Recovery context"}</Label><Input id="service-action-reason" value={reason} onChange={e => setReason(e.target.value)} /></div>
          <div><Label>{lang === "es" ? "Nota de acción" : "Action note"}</Label><Textarea value={note} onChange={e => setNote(e.target.value)} placeholder={lang === "es" ? "Contexto…" : "Context…"} /></div>
        </div>}
        {canExecute && ["on_hold", "exception"].includes(stage) && <><p className="text-sm">{lang === "es" ? "Recuperación excepcional de una pausa retirada. Se verifican la preparación y la ejecución actuales; no permite volver a pausar." : "Exceptional recovery from a retired pause. Current preparation and execution are checked; returning to pause is not allowed."}</p><ServiceStageActions stage={stage} pending={mutate.isPending} lang={lang} onTransition={act} /></>}
          {!["finished", "cancelled"].includes(stage) && service.quoteId && canFinance && <><p className="text-xs text-muted-foreground">{lang === "es" ? "La cancelación se solicita desde Finanzas y conserva sus reglas de autorización." : "Request cancellation in Finance under its existing authorization rules."}</p><Button variant="destructive" onClick={() => navigateTab("finance")}>{lang === "es" ? "Solicitar cancelación" : "Request cancellation"}</Button></>}
        {mutate.isPending && <p className="text-sm text-muted-foreground"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />{lang === "es" ? "Guardando…" : "Saving…"}</p>}
        {mutate.error && <p className="text-sm text-red-700">{(mutate.error as Error).message}</p>}
      </CardContent>
    </details>}
       </div>
      </>}
      </div>
      <div id="service-workspace-finance" role="tabpanel" aria-labelledby="service-workspace-tab-finance" tabIndex={0} hidden={activeTab !== "finance"} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069]">
        <div className="mb-4"><ServiceSpaceHeading icon={CreditCard} title={lang === "es" ? "Ofertas y pagos" : "Offers & payments"} description={lang === "es" ? "Acuerdos, cobros y ajustes de la cotización vinculada. La preparación operativa no acredita pagos." : "Agreements, collections and adjustments for the linked quote. Operational readiness does not prove payment."} /></div>
        {activeTab === "finance" && service.quoteId && canFinance && <div id="quote-finance-panel"><QuoteFinancePanel key={`${service.id}:${service.quoteId}`} quoteId={String(service.quoteId)} lang={lang} contextKey={`${accessKey}:${workspace}`} /></div>}
        {(!service.quoteId || !canFinance) && <p className="mb-4 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{!service.quoteId ? (lang === "es" ? "No hay cotización de origen vinculada para mostrar el espacio financiero." : "No originating quote is linked for the financial workspace.") : (lang === "es" ? "El espacio financiero requiere acceso autorizado a gestión de cotizaciones." : "The financial workspace requires authorized quote-management access.")}</p>}
        <Card hidden={!canManageServiceCollections}><CardHeader><CardTitle className="flex items-center gap-2"><Upload className="h-4 w-4" />{lang === "es" ? "Transferencia bancaria" : "Bank transfer"}</CardTitle></CardHeader>
         <CardContent className="space-y-3"><fieldset disabled={!canManageServiceCollections || mutate.isPending} className="space-y-3">
           {hasSnapshotOffer ? <><p className="rounded-lg border border-[#d9c4bd] bg-[#fff8f2] p-3 text-sm text-[#6b4b43]">{lang === "es" ? "Oferta congelada: el registro, verificación, conciliación y reembolso se gestionan en el panel financiero. El historial heredado se conserva solo para consulta." : "Frozen offer: receipt, verification, reconciliation, and refund actions belong in the finance panel. Legacy history remains read-only."}</p>{collections.length ? <div className="space-y-2">{collections.map((item: any) => <div key={item.id} className="rounded border p-3 text-sm"><div className="flex flex-wrap justify-between gap-2"><span>{item.method || item.type || "bank_transfer"} · {item.status || item.state || "—"} · {formatQuantity(item.amount, lang)} {item.currency}</span><span>{item.reference || item.externalReference || "—"}</span></div></div>)}</div> : <p className="text-sm text-muted-foreground">{lang === "es" ? "Sin cobros heredados registrados." : "No legacy collection records."}</p>}</> : <>
          {paymentEvidenceLocked && <p role="status" className="text-sm text-muted-foreground">
            {lang === "es" ? "El pago confirmado es inmutable, incluso tras cancelar. Las correcciones y reembolsos requieren el proceso financiero aprobado; no edites la evidencia original."
              : "Confirmed payment evidence is immutable, including after cancellation. Corrections and refunds require the approved finance workflow; do not edit the original evidence."}
          </p>}
          <div className="grid gap-2 sm:grid-cols-2">
            <Input aria-label={lang === "es" ? "Importe recibido" : "Received amount"} placeholder={lang === "es" ? "Importe recibido" : "Received amount"} value={transfer.amount} onChange={e => setTransfer({ ...transfer, amount: e.target.value })} />
            <Input aria-label={lang === "es" ? "Moneda recibida" : "Received currency"} maxLength={3} value={transfer.currency} onChange={e => setTransfer({ ...transfer, currency: e.target.value.toUpperCase() })} />
            <Input placeholder={lang === "es" ? "Referencia" : "Reference"} value={transfer.reference} onChange={e => setTransfer({ ...transfer, reference: e.target.value })} />
            <Input placeholder={lang === "es" ? "Referencia de evidencia" : "Evidence reference"} value={transfer.evidenceReference} onChange={e => setTransfer({ ...transfer, evidenceReference: e.target.value })} />
          </div>
          <Textarea placeholder={lang === "es" ? "Notas" : "Notes"} value={transfer.notes} onChange={e => setTransfer({ ...transfer, notes: e.target.value })} />
          <p className="text-xs text-muted-foreground">{lang === "es" ? "Registrar un importe recibido no confirma el pago." : "Recording a received amount does not confirm payment."}</p>
          <Button variant="outline" disabled={paymentEvidenceLocked || !/^\d+(\.\d{1,2})?$/.test(transfer.amount) || Number(transfer.amount) <= 0 || !/^[A-Z]{3}$/.test(transfer.currency)}
            onClick={() => mutate.mutate({ url: `/api/admin/services/${id}/collections/bank-transfer`, method: "POST", body: transfer })}>
            {lang === "es" ? "Registrar importe" : "Record amount"}
          </Button>
          {collections.map(c => {
            const state = c.status || c.state;
            const awaiting = ["pending", "awaiting_validation"].includes(state);
            return <div key={c.id} className="rounded border p-3 text-sm">
              <div className="flex justify-between"><span>{c.method || c.type || "bank_transfer"} · {state || "—"} · {formatQuantity(c.amount, lang)} {c.currency}</span><span>{c.reference || c.externalReference || "—"}</span></div>
              {awaiting && !paymentEvidenceLocked && <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => mutate.mutate({ url: `/api/admin/services/${id}/collections/${c.id}/validate`, method: "POST", body: { decision: "verified", reference: c.reference, notes: review[c.id] } })}>{lang === "es" ? "Validar importe registrado" : "Verify recorded amount"}</Button>
                <Button size="sm" variant="outline" onClick={() => mutate.mutate({ url: `/api/admin/services/${id}/collections/${c.id}/validate`, method: "POST", body: { decision: "rejected", reason: review[c.id] } })} disabled={!review[c.id]?.trim()}>{lang === "es" ? "Rechazar" : "Reject"}</Button>
                <Input className="max-w-[180px]" placeholder={lang === "es" ? "Nota / razón" : "Note / reason"} value={review[c.id] || ""} onChange={e => setReview({ ...review, [c.id]: e.target.value })} />
              </div>}
              <div className="mt-2 flex flex-wrap gap-2">{(["waived", "deferred", "refunded", "cancelled"] as const).map(outcome =>
                <Button key={outcome} size="sm" variant="ghost" disabled={paymentEvidenceLocked || !review[c.id]?.trim()} onClick={() => mutate.mutate({ url: `/api/admin/services/${id}/collections/${c.id}/outcome`, method: "POST", body: { outcome, reason: review[c.id], notes: review[c.id] } })}>{outcome}</Button>)}</div>
            </div>;
          })}
           </>}
        </fieldset></CardContent>
       </Card>
      </div>
     <div id="service-workspace-activity" role="tabpanel" aria-labelledby="service-workspace-tab-activity" tabIndex={0} hidden={activeTab !== "activity"} className="space-y-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069]">
       <ServiceSpaceHeading icon={History} title={lang === "es" ? "Actividad e historial" : "Activity & history"} description={lang === "es" ? "Evidencia del servicio y expediente compartido con la cotización, con su origen y autoría conservados." : "Service evidence and the dossier shared with the quote, preserving origin and attribution."} />
       {service.quoteId && canViewQuoteActivity ? activeTab === "activity" && <section data-testid="shared-service-activity">
          <QuoteActivityWorkspace key={`${service.id}:${service.quoteId}:activity`} quoteId={String(service.quoteId)} serviceId={service.id} serviceHistory={serviceHistory} lang={lang} active onNavigateToStage={() => navigateTab("stage")} />
       </section> : <>
         <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{service.quoteId ? (lang === "es" ? "La actividad de cotización no está disponible con el acceso actual." : "Quote activity is unavailable with the current access.") : (lang === "es" ? "Este servicio no tiene una cotización vinculada." : "This service has no linked quote.")}</p>
         {activeTab === "activity" && serviceQuoteId && <SharedDossier quoteId={serviceQuoteId}
           serviceId={service.id} accessKey={accessKey} lang={lang} active section="history" />}
         {serviceHistory}
       </>}
       <p className="rounded-lg bg-muted/50 p-3 text-sm">Feedback: {service.feedback?.status || service.feedback?.state || (lang === "es" ? "Pendiente de emitir" : "Pending issuance")}</p>
     </div>
  </div></DashboardLayout>;
 }

export default function AdminServiceDetails() {
  const [, params] = useRoute("/admin/dashboard/services/:serviceId");
  const search = new URLSearchParams(useSearch());
  const identity = useCurrentIdentity();
  const principal = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  const key = [params?.serviceId || "missing", search.get("workspace"), search.get("quoteWorkspace"),
    identity.sessionId, identity.data?.user?.id || "anonymous", principal?.activePlatformRole, identity.data?.isImpersonated ? "acting-as" : "direct",
    (principal?.effectivePermissions || []).join(",")].join(":");
  return <ServiceDetailsRecord key={key} />;
}
