import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ArchivedQuoteContract } from "./ArchivedQuoteContract";
import { formatAppointment, formatCalendarDate } from "@shared/cityTime";
import { requestedDayLabel } from "@shared/quoteDateDisplay";
import { formatQuantity } from "@shared/numberPresentation";
import { estimateStatusText, type EstimateApplicability, type EstimateRange, type EstimateMetrics } from "@shared/estimateEvidence";
import { savedPriceAgreement, sentReviewOffer } from "@shared/reviewCompletion";

export type DetailContent = Partial<Record<
  "customer" | "routeStorage" | "inventoryServices" | "assignmentLegacy" |
  "supporting" | "attribution" | "diagnostics" | "ratings", ReactNode>>;
type Tab = "stage" | "details" | "activity" | "finance";
type RecordQuote = {
  workflowMode?: string | null; moveDate?: string | null; preferredMoveDates?: string[];
  blockedMoveDates?: string[]; moveAvailabilityStart?: string | null; moveAvailabilityEnd?: string | null;
  estimatedCost?: string | null; estimatedCostHigh?: string | null; estimatedCurrency?: string | null;
  suggestedPrice?: string | null; finalPrice?: string | null; priceProposalAmount?: string | null;
  priceProposalCurrency?: string | null; priceProposalNote?: string | null;
};
type Snapshot = {
  agreedServiceStart?: string; serviceTimezone?: string;
  appointmentContext?: { pickup?: { city?: string; timezone?: string } };
  sourcingCommitmentId?: string; manualSourcingAuthorityId?: string;
  fulfillment?: { mode?: string };
};
type Offer = {
  id: string; version: number; amount: string; currency: string; snapshot?: Snapshot;
  supersededAt?: string | null; acceptedAt?: string | null; sentAt?: string | null;
  deliveryState?: string | null;
};
type Review = {
  routeCities?: { pickup?: { city?: string } };
  details?: { originAccess?: string; destinationAccess?: string; agreedHours?: string; specialRequirements?: string };
  callSummary?: { text?: string };
  contactOutcome?: string;
  preparationDraft?: Record<string, string | boolean | null>;
  guidedPriceEvidence?: { id?: string; amount?: string; currency?: string; appointmentInstant?: string };
  estimateApplicability?: EstimateApplicability;
  displayedEstimate?: EstimateRange & { metrics?: EstimateMetrics };
  estimateHistory?: { original?: EstimateRange | null; previous?: EstimateRange | null; current?: EstimateRange | null };
  offers?: Offer[];
};
type Commitment = {
  id: string; status: string; method?: string; startsAt?: string; endsAt?: string; timezone?: string;
  packet?: { partner?: { companyName?: string } };
};
type Sourcing = {
  availability?: string; route?: string; current?: Commitment | null; history?: Commitment[];
};
type Dispatch = { assignments?: Array<{
  id: string; status: string; startsAt?: string; endsAt?: string;
  partner?: { companyName?: string }; moverProfileId?: string;
}> };

async function read<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error("Record unavailable");
  return response.json();
}

export function RecordSection({ id, title, children, open = false }: {
  id: string; title: string; children: ReactNode; open?: boolean;
}) {
  const [expanded, setExpanded] = useState(open);
  return <details open={expanded} onToggle={event => setExpanded(event.currentTarget.open)} data-record-section={id} className="min-w-0 rounded-xl border border-[#d9d0df] bg-white">
    <summary className="cursor-pointer rounded-xl px-4 py-3 font-semibold text-[#351d3d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6c00]">{title}</summary>
    <div className="min-w-0 space-y-4 border-t border-[#e8e1e9] p-3 sm:p-4">{children}</div>
  </details>;
}

/** Read-only projection. All commercial writes remain in their existing owners. */
export function QuoteDetailRecord({ quoteId, quote, lang, content = {}, onNavigate, editors, files, inventoryEvidence, assignmentEvidence }: {
  quoteId: string; quote?: RecordQuote; lang: "es" | "en"; content?: DetailContent;
  onNavigate?: (tab: Tab) => void; editors?: ReactNode; files?: ReactNode;
  inventoryEvidence?: ReactNode; assignmentEvidence?: ReactNode;
}) {
  const tr = (es: string, en: string) => lang === "es" ? es : en;
  const base = `/api/admin/quotes/${quoteId}`;
  const dispatchMode = quote?.workflowMode === "dispatch";
  const review = useQuery<Review>({ queryKey: [`${base}/final-review`], queryFn: () => read(`${base}/final-review`) });
  const commercial = useQuery<{ advancedWithoutSending?: boolean }>({
    queryKey: [`${base}/commercial`], queryFn: () => read(`${base}/commercial`),
  });
  const sourcing = useQuery<Sourcing>({
    queryKey: [`${base}/sourcing`], queryFn: () => read(`${base}/sourcing`), enabled: dispatchMode,
  });
  const dispatch = useQuery<Dispatch>({
    queryKey: [`/api/admin/dispatch/quotes/${quoteId}/detail`],
    queryFn: () => read(`/api/admin/dispatch/quotes/${quoteId}/detail`), enabled: dispatchMode,
  });
  // Errors deliberately hide retained query data rather than asserting stale evidence.
  const r = review.isError ? undefined : review.data;
  const s = sourcing.isError ? undefined : sourcing.data;
  const sent = sentReviewOffer(r?.offers) as Offer | undefined;
  const prepared = r?.offers?.find(offer => !offer.supersededAt);
  const agreement = savedPriceAgreement(r);
  const draft = r?.preparationDraft;
  const frozen = sent?.snapshot;
  const original = frozen?.sourcingCommitmentId
    ? [s?.current, ...(s?.history || [])].find(row => row?.id === frozen.sourcingCommitmentId) : undefined;
  const operational = dispatch.isError ? undefined : dispatch.data?.assignments?.find(row => ["accepted", "confirmed"].includes(row.status));
  const missing = tr("No documentado", "Not documented");
  const amount = (value?: string | number | boolean | null, currency?: string | boolean | null) =>
    value != null && typeof value !== "boolean" && Number.isFinite(Number(value)) && Number(value) > 0 && typeof currency === "string" && /^[A-Z]{3}$/.test(currency)
      ? `${formatQuantity(value, lang)} ${currency}` : missing;
  const range = (value?: EstimateRange | null) => value
    ? `${amount(value.low, value.currency)} – ${amount(value.high, value.currency)}` : missing;
  const fact = (label: string, value?: ReactNode) => <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm">{value || missing}</dd></div>;
  const go = (tab: Tab, label: string) => <Button type="button" size="sm" variant="outline" disabled={!onNavigate} onClick={() => {
    onNavigate?.(tab);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-quote-tab="${tab}"]`)?.focus());
  }}>{label}</Button>;
  const reviewNotice = review.isLoading ? tr("Cargando evidencia…", "Loading evidence…")
    : review.isError ? tr("No se pudo verificar la evidencia guardada.", "Saved evidence could not be verified.") : null;
  const appointment = sent ? frozen?.agreedServiceStart : agreement ? r?.guidedPriceEvidence?.appointmentInstant : undefined;
  const timezone = sent ? frozen?.serviceTimezone : agreement && typeof draft?.serviceTimezone === "string" ? draft.serviceTimezone : undefined;
  const city = sent ? frozen?.appointmentContext?.pickup?.city : r?.routeCities?.pickup?.city;
  return <section id="quote-workspace-details" role="tabpanel" aria-label={tr("Todos los detalles", "All details")}
    data-testid="quote-detail-record"
    className="min-w-0 space-y-3 rounded-xl border border-[#4e2069]/15 bg-[#fffdfa] p-3 [overflow-wrap:anywhere] sm:p-5 [&_div]:min-w-0 [&_button]:max-w-full [&_button]:h-auto [&_button]:whitespace-normal [&_button]:break-words [&_.whitespace-nowrap]:whitespace-normal [&_p]:break-words">
    <header className="flex flex-wrap items-start justify-between gap-3 pb-2">
      <div><h2 className="font-bold text-[#351d3d]">{tr("Registro de la oportunidad", "Opportunity record")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{tr("Datos guardados y evidencia comercial. Las decisiones se realizan en Espacio de etapa.", "Saved facts and commercial evidence. Make decisions in the Stage workspace.")}</p></div>
      {go("stage", tr("Abrir etapa", "Open stage"))}
    </header>
    {reviewNotice && <p role={review.isError ? "alert" : "status"} className="text-sm">{reviewNotice}
      {review.isError && <Button variant="link" onClick={() => review.refetch()}>{tr("Reintentar", "Retry")}</Button>}</p>}
    <RecordSection id="customer" title={tr("Cliente", "Customer")} open>{content.customer || <p>{missing}</p>}</RecordSection>
    <RecordSection id="route" title={tr("Ruta y bodega", "Route & storage")}>
      {content.routeStorage || <p>{missing}</p>}
      <dl className="grid gap-3 sm:grid-cols-2">
        {fact(tr("Acceso en origen", "Origin access"), r?.details?.originAccess)}
        {fact(tr("Acceso en destino", "Destination access"), r?.details?.destinationAccess)}
        {fact(tr("Requisitos especiales", "Special requirements"), r?.details?.specialRequirements)}
      </dl>
    </RecordSection>
    <RecordSection id="inventory" title={tr("Inventario y adicionales", "Inventory & add-ons")}>
      {content.inventoryServices || <p>{missing}</p>}
      {inventoryEvidence && <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-semibold">{tr("Mediciones y capacidad", "Measurements & capacity")}</summary><div className="mt-3">{inventoryEvidence}</div></details>}
    </RecordSection>
    <RecordSection id="estimate" title={tr("Estimación", "Estimate")}>
      <p className="text-sm">{tr("Rango preliminar; no es el total final del cliente.", "Preliminary range; not the final customer total.")}</p>
      <dl className="grid gap-3 sm:grid-cols-2">
        {fact(tr("Rango guardado", "Saved range"), range(r?.displayedEstimate || r?.estimateApplicability?.range))}
        {fact(tr("Vigencia de evidencia", "Evidence applicability"), r?.estimateApplicability ? estimateStatusText(r.estimateApplicability, lang) : tr("Sin evidencia de cálculo verificable", "No verifiable calculation evidence"))}
        {r?.estimateHistory?.original && fact(tr("Rango original · histórico", "Original range · historical"), range(r.estimateHistory.original))}
        {r?.estimateHistory?.previous && fact(tr("Rango anterior · histórico", "Previous range · historical"), range(r.estimateHistory.previous))}
        {!r?.displayedEstimate && !r?.estimateApplicability?.range && quote?.estimatedCost && fact(
          tr("Rango heredado · aplicabilidad sin verificar", "Legacy range · applicability unverified"),
          range({ low: quote.estimatedCost, high: quote.estimatedCostHigh || quote.estimatedCost, currency: quote.estimatedCurrency || "" }))}
      </dl>
      {r?.displayedEstimate?.metrics && <dl className="grid gap-3 sm:grid-cols-2">
        {fact(tr("Vehículo sugerido", "Suggested truck"), r.displayedEstimate.metrics.recommendedTruck)}
        {fact(tr("Cantidad de vehículos", "Truck count"), r.displayedEstimate.metrics.truckCount)}
        {fact(tr("Personal estimado", "Estimated crew"), r.displayedEstimate.metrics.includedMovers)}
        {fact(tr("Horas estimadas · no es horario", "Estimated hours · not a schedule"), r.displayedEstimate.metrics.estimatedHours)}
      </dl>}
      {go("stage", tr("Revisar estimación", "Review estimate"))}
    </RecordSection>
    <RecordSection id="assignment" title={tr("Asignación", "Assignment")}>
      {dispatchMode && <>
        {(sourcing.isError || s?.availability === "setup_required") && <p role="alert">{tr("No se pudo verificar la asignación comercial.", "Commercial assignment could not be verified.")}</p>}
        <dl className="grid gap-4 sm:grid-cols-2">
          {fact(tr("Evidencia comercial guardada", "Saved commercial evidence"), s?.route === "manual"
            ? tr("Método manual · Mover pendiente · recursos no reservados", "Manual method · Mover pending · resources not reserved")
            : s?.current ? `${s.current.packet?.partner?.companyName || missing} · ${s.current.status}` : missing)}
          {fact(tr("Evidencia original de oferta enviada", "Original sent-offer evidence"), frozen?.manualSourcingAuthorityId
            ? tr("Asignación manual diferida; sin reserva de recursos", "Deferred manual assignment; no resource reservation")
            : original ? `${original.packet?.partner?.companyName || missing} · ${original.status}`
              : frozen?.sourcingCommitmentId ? `${tr("Compromiso", "Commitment")}: ${frozen.sourcingCommitmentId}` : missing)}
          {fact(tr("Asignación operativa actual", "Current operational assignment"), dispatch.isError
            ? tr("No se pudo verificar", "Could not be verified")
            : operational ? `${operational.partner?.companyName || operational.id} · ${operational.status}` : tr("Sin asignación operativa verificada", "No verified operational assignment"))}
        </dl>
        <p className="text-xs text-muted-foreground">{tr("Los términos aceptados del Mover no acreditan reserva de recursos, pago ni ejecución.", "Accepted Mover terms do not establish resource reservation, payment, or performance.")}</p>
      </>}
      {content.assignmentLegacy}
      {assignmentEvidence && <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-semibold">{tr("Disponibilidad consultada", "Checked availability")}</summary><div className="mt-3">{assignmentEvidence}</div></details>}
      {go("stage", tr("Revisar asignación", "Review assignment"))}
    </RecordSection>
    <RecordSection id="price" title={tr("Precio y fecha", "Price & date")}>
      <dl className="grid gap-4 sm:grid-cols-2">
        {fact(tr("Fecha solicitada original · no es cita", "Original requested day · not an appointment"), requestedDayLabel({ moveDate: quote?.moveDate }, lang))}
        {fact(tr("Preferencias de fecha · en orden", "Date preferences · in order"), quote?.preferredMoveDates?.map((day, index) => `${index + 1}. ${formatCalendarDate(day, lang)}`).join(" · "))}
        {fact(tr("Fechas no disponibles", "Unavailable dates"), quote?.blockedMoveDates?.map(day => formatCalendarDate(day, lang)).join(" · "))}
        {fact(tr("Intervalo solicitado por el cliente", "Customer requested interval"), quote?.moveAvailabilityStart && quote.moveAvailabilityEnd
          ? `${quote.moveAvailabilityStart} — ${quote.moveAvailabilityEnd}` : undefined)}
        {fact(tr("Intervalo de disponibilidad del Mover · no es cita", "Mover availability interval · not an appointment"),
          s?.current?.startsAt && s.current.endsAt
            ? `${formatAppointment(s.current.startsAt, { timezone: s.current.timezone }, lang)} — ${formatAppointment(s.current.endsAt, { timezone: s.current.timezone }, lang)}` : undefined)}
        {fact(tr("Cita acordada · hora local de ciudad", "Agreed appointment · city-local time"),
          appointment ? formatAppointment(appointment, { city, timezone }, lang) : tr("Sin cita acordada verificable", "No verifiable agreed appointment"))}
        {r?.details?.agreedHours && fact(tr("Horario histórico · no acredita cita", "Historical hours · not appointment evidence"), r.details.agreedHours)}
        {fact(tr("Total final del cliente · impuestos incluidos", "Final customer total · tax inclusive"),
          sent ? amount(sent.amount, sent.currency) : agreement ? amount(draft?.amount, draft?.currency) : tr("Sin acuerdo final verificable", "No verifiable final agreement"))}
        {fact(tr("Fuente del total", "Total source"), sent
          ? tr(`Oferta enviada v${sent.version}`, `Sent offer v${sent.version}`)
          : agreement ? tr("Acuerdo guardado", "Saved agreement") : tr("No confirmado", "Not confirmed"))}
        {!agreement && draft?.amount && fact(tr("Preparación guardada · sin confirmar", "Saved preparation · unconfirmed"), amount(draft.amount, draft.currency))}
      </dl>
      {go("stage", tr("Revisar acuerdo", "Review agreement"))}
    </RecordSection>
    <RecordSection id="delivery" title={tr("Cotización y envío", "Quotation & delivery")}>
      <dl className="grid gap-3 sm:grid-cols-2">
        {fact(tr("Entrega al cliente", "Customer delivery"), !commercial.isSuccess || !review.isSuccess
          ? tr("Sin verificar", "Unverified") : commercial.data?.advancedWithoutSending
            ? tr("Avanzada sin enviar", "Advanced without sending")
            : sent ? tr("Evidencia de envío registrada", "Send evidence recorded") : tr("Sin evidencia de envío", "No send evidence"))}
        {fact(tr("Documento vigente", "Current document"), prepared
          ? `${tr("Versión", "Version")} ${prepared.version} · ${prepared === sent ? tr("Enviado", "Sent") : tr("Preparado · no acredita envío", "Prepared · not send evidence")}` : missing)}
      </dl>
      <p className="text-xs text-muted-foreground">{tr("El envío no acredita pago ni realización. Los importes conciliados y documentos históricos tienen su propio espacio.", "Sending does not establish payment or performance. Reconciled amounts and historical documents have their own workspaces.")}</p>
      <div className="flex flex-wrap gap-2">
        {go("stage", tr("Abrir etapa", "Open stage"))}
        {go("finance", tr("Ofertas y pagos", "Offers & payments"))}
        {go("activity", tr("Actividad e historial", "Activity & history"))}
      </div>
    </RecordSection>
    <div className="space-y-3 border-t border-[#e8e1e9] pt-3" data-testid="record-secondary">
      {editors && <RecordSection id="editors" title={tr("Edición contextual", "Contextual editing")}>{editors}</RecordSection>}
      {(content.supporting || r?.callSummary?.text || r?.contactOutcome) && <RecordSection id="notes" title={tr("Notas complementarias", "Supplementary notes")}>
        {content.supporting}
        {(r?.callSummary?.text || r?.contactOutcome) && <div className="space-y-1"><h3 className="font-semibold">{r?.callSummary?.text ? tr("Comentario de llamada guardado", "Saved call comment") : tr("Contacto · registro histórico", "Contact · historical record")}</h3><p className="whitespace-pre-wrap text-sm">{r?.callSummary?.text || r?.contactOutcome}</p></div>}
      </RecordSection>}
      {content.attribution && <RecordSection id="attribution" title={tr("Origen y autoría", "Origin & attribution")}>{content.attribution}</RecordSection>}
      {files && <RecordSection id="files" title={tr("Archivos del intake", "Intake files")}>{files}</RecordSection>}
      <ArchivedQuoteContract draft={r?.preparationDraft} lang={lang} />
      {(quote?.suggestedPrice || quote?.finalPrice || quote?.priceProposalAmount || quote?.priceProposalNote) && <RecordSection id="legacy-pricing" title={tr("Precios heredados · referencia", "Legacy prices · reference")}>
        <p className="text-xs text-muted-foreground">{tr("Valores históricos sin autoridad de precio final, envío o pago. No se infiere su moneda.", "Historical values do not establish final price, sending, or payment. Currency is not inferred.")}</p>
        <dl className="grid gap-3 sm:grid-cols-2">
          {quote.suggestedPrice && fact(tr("Precio sugerido heredado", "Legacy suggested price"), quote.suggestedPrice)}
          {quote.finalPrice && fact(tr("Campo final heredado", "Legacy final field"), quote.finalPrice)}
          {quote.priceProposalAmount && fact(tr("Propuesta heredada", "Legacy proposal"), `${quote.priceProposalAmount} ${quote.priceProposalCurrency || tr("Moneda no documentada", "Currency not documented")}`)}
          {quote.priceProposalNote && fact(tr("Nota de propuesta", "Proposal note"), quote.priceProposalNote)}
        </dl>
      </RecordSection>}
      {content.diagnostics && <RecordSection id="diagnostics" title={tr("Diagnóstico CRM", "CRM diagnostics")}>{content.diagnostics}</RecordSection>}
      {content.ratings && <RecordSection id="ratings" title={tr("Calificaciones", "Ratings")}>{content.ratings}</RecordSection>}
    </div>
  </section>;
}
