import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RecordCustomer, RecordRoute, RecordInventory, RecordFacts, type RecordSource } from "./QuoteRecordFacts";
import { Button } from "@/components/ui/button";
import { ArchivedQuoteContract } from "./ArchivedQuoteContract";
import { formatAppointment, formatCalendarDate } from "@shared/cityTime";
import { requestedDayLabel } from "@shared/quoteDateDisplay";
import { formatQuantity } from "@shared/numberPresentation";
import { estimateStatusText, type EstimateApplicability, type EstimateRange, type EstimateMetrics } from "@shared/estimateEvidence";
import { savedPriceAgreement, sentReviewOffer } from "@shared/reviewCompletion";
import { TruckSizeNotice } from "./TruckSizeNotice";
import { RecordAllocationFacts } from "./RecordAllocationFacts";

export type DetailContent = Partial<Record<
  "customer" | "inventoryServices" | "assignmentLegacy" |
  "supporting" | "attribution" | "diagnostics" | "ratings", ReactNode>>;
type Tab = "stage" | "details" | "activity" | "finance";
type RecordQuote = RecordSource & {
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
  quote?: RecordSource; terms?: string; exclusions?: string; policyVersion?: string;
};
type Offer = {
  id: string; version: number; amount: string; currency: string; snapshot?: Snapshot;
  supersededAt?: string | null; acceptedAt?: string | null; sentAt?: string | null;
  deliveryState?: string | null;
  deadline?: string; preparedAt?: string; deliveryLanguage?: string;
  delivery?: RecordSource;
};
type Review = {
  routeCities?: { classification?: string; pickup?: RecordSource; destination?: RecordSource };
  details?: { originAccess?: string; destinationAccess?: string; agreedHours?: string; specialRequirements?: string };
  callSummary?: { text?: string };
  contactOutcome?: string;
  preparationDraft?: Record<string, string | boolean | null>;
  guidedPriceEvidence?: { id?: string; amount?: string; currency?: string; appointmentInstant?: string };
  estimateApplicability?: EstimateApplicability;
  displayedEstimate?: EstimateRange & { metrics?: EstimateMetrics };
  estimateHistory?: { original?: EstimateRange | null; previous?: EstimateRange | null; current?: EstimateRange | null };
  offers?: Offer[];
  lastCalculation?: RecordSource;
};
type Commitment = {
  id: string; status: string; method?: string; startsAt?: string; endsAt?: string; timezone?: string;
  terms?: string; compensation?: string; currency?: string; validUntil?: string; validityEvidence?: string;
  responseNote?: string; respondedAt?: string; respondedBy?: string;
  confirmation?: RecordSource;
  packet?: { partner?: { companyName?: string }; vehicles?: RecordSource[]; crews?: RecordSource[] };
};
type Sourcing = {
  availability?: string; route?: string; current?: Commitment | null; history?: Commitment[];
};
type Dispatch = { assignments?: Array<{
  id: string; status: string; startsAt?: string; endsAt?: string;
  partner?: { companyName?: string }; moverProfileId?: string;
  personnel?: RecordSource[]; vehicles?: RecordSource[];
}> };
type Evidence = {
  review: { state: string; data: Review | null };
  documents: { state: string; data: Array<{ title: string; lines: string[] }> | null };
  outcomes: { state: string; data: { services: RecordSource[]; cancellations: RecordSource[]; refunds: RecordSource[]; completions: RecordSource[]; confirmations?: RecordSource[] } | null };
  manualAssignments?: { state: string; data: RecordSource[] | null };
  ledger?: { state: string; data: { receipts: RecordSource[]; adjustments: RecordSource[] } | null };
  vehicleSelection?: { state: string; data: RecordSource | null };
  rosters?: { state: string; data: RecordSource[] | null };
};

async function read<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error("Record unavailable");
  return response.json();
}

export function RecordSection({ id, title, children, open = false }: {
  id: string; title: string; children: ReactNode; open?: boolean;
}) {
  const [expanded, setExpanded] = useState(open);
  return <details open={expanded} onToggle={event => setExpanded(event.currentTarget.open)} data-record-section={id}
    className="group min-w-0 overflow-hidden rounded-xl border border-[#d9d0df] bg-[#fffdfa] transition-colors open:border-[#4e2069]/35">
    <summary className="min-w-0 cursor-pointer break-words px-4 py-3 font-semibold leading-6 text-[#24152e] marker:text-[#ff6c00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#ff6c00]">
      {title}
    </summary>
    <div className="min-w-0 space-y-4 border-t border-[#eee7ef] px-3 py-4 sm:px-4">{children}</div>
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
  const queryClient = useQueryClient();
  const evidenceKey = `${base}/record-evidence`;
  const evidence = useQuery<Evidence>({ queryKey: [evidenceKey, lang],
    queryFn: () => read(`${evidenceKey}?language=${lang}`), staleTime: 0, refetchOnMount: "always" });
  // Existing save owners invalidate their own reads. Refresh the projection too,
  // without remounting those owners or discarding their unsaved drafts.
  useEffect(() => queryClient.getQueryCache().subscribe(event => {
    if (event.type !== "updated" || event.action.type !== "invalidate") return;
    const key = event.query.queryKey[0];
    if (typeof key === "string" && key !== evidenceKey &&
      (key === base || key.startsWith(`${base}/`) || key === `/api/admin/services?quoteId=${quoteId}`))
      void queryClient.invalidateQueries({ queryKey: [evidenceKey] });
  }), [base, evidenceKey, queryClient, quoteId]);
  const dispatchMode = quote?.workflowMode === "dispatch";
  const commercial = useQuery<{ advancedWithoutSending?: boolean; lossClosure?: RecordSource | null; completion?: RecordSource | null }>({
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
  const reviewFailed = evidence.isError || evidence.data?.review?.state === "unavailable";
  const r = reviewFailed ? undefined : evidence.data?.review?.data || undefined;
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
    value != null && value !== "" && typeof value !== "boolean" && Number.isFinite(Number(value)) && Number(value) >= 0 && typeof currency === "string" && /^[A-Z]{3}$/.test(currency)
      ? `${formatQuantity(value, lang)} ${currency}` : missing;
  const range = (value?: EstimateRange | null) => value
    ? `${amount(value.low, value.currency)} – ${amount(value.high, value.currency)}` : missing;
  const fact = (label: string, value?: ReactNode) => <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm">{value == null || value === "" ? missing : value}</dd></div>;
  const go = (tab: Tab, label: string) => <Button type="button" size="sm" variant="outline" disabled={!onNavigate} onClick={() => {
    onNavigate?.(tab);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-quote-tab="${tab}"]`)?.focus());
  }}>{label}</Button>;
  const reviewNotice = evidence.isLoading ? tr("Cargando evidencia…", "Loading evidence…")
    : reviewFailed ? tr("No se pudo verificar la evidencia guardada.", "Saved evidence could not be verified.") : null;
  const appointment = sent ? frozen?.agreedServiceStart : agreement ? r?.guidedPriceEvidence?.appointmentInstant : undefined;
  const timezone = sent ? frozen?.serviceTimezone : agreement && typeof draft?.serviceTimezone === "string" ? draft.serviceTimezone : undefined;
  const city = sent ? frozen?.appointmentContext?.pickup?.city : r?.routeCities?.pickup?.city;
  return <section id="quote-workspace-details" role="tabpanel" aria-label={tr("Todos los detalles", "All details")}
    data-testid="quote-detail-record"
    className="min-w-0 space-y-3 rounded-xl border border-[#4e2069]/15 bg-[#fffdfa] p-3 [overflow-wrap:anywhere] sm:p-5 [&_div]:min-w-0 [&_button]:max-w-full [&_button]:h-auto [&_button]:whitespace-normal [&_button]:break-words [&_.whitespace-nowrap]:whitespace-normal [&_p]:break-words">
    <header className="flex flex-wrap items-start justify-between gap-3 pb-2">
      <div><h2 className="font-bold text-[#351d3d]">{tr("Registro de la oportunidad", "Opportunity record")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{onNavigate ? tr("Datos guardados y evidencia comercial. Las decisiones se realizan en Espacio de etapa.", "Saved facts and commercial evidence. Make decisions in the Stage workspace.")
          : tr("Datos guardados y evidencia comercial · solo lectura.", "Saved facts and commercial evidence · read only.")}</p></div>
      {onNavigate && go("stage", tr("Abrir etapa", "Open stage"))}
    </header>
    {reviewNotice && <p role={reviewFailed ? "alert" : "status"} className="text-sm">{reviewNotice}
      {reviewFailed && <Button variant="link" onClick={() => evidence.refetch()}>{tr("Reintentar", "Retry")}</Button>}</p>}
    <RecordSection id="customer" title={tr("Cliente", "Customer")} open>
      <RecordCustomer quote={quote} lang={lang} />
      <p className="text-xs text-muted-foreground">{tr("El contacto vigente puede incluir correcciones guardadas. No hay una copia original independiente del intake; los destinatarios congelados de cada versión se muestran por separado.", "The current contact may include saved corrections. There is no independent original intake copy; each revision's frozen recipients appear separately.")}</p>
      {r?.offers?.filter(o => o.snapshot?.quote).map(o => <div key={o.id} className="space-y-3 border-t pt-3">
        <h3 className="text-sm font-semibold">{tr("Contacto congelado", "Frozen contact")} · v{o.version} · {o.supersededAt ? tr("Histórico", "Historical") : o === sent ? tr("Enviado", "Sent") : tr("Preparado · no enviado", "Prepared · not sent")}</h3>
        <RecordFacts source={o.snapshot?.quote} lang={lang} fields={[["contactName", "Nombre", "Name"], ["contactEmail", "Correo destinatario", "Recipient email"], ["contactPhone", "Teléfono destinatario", "Recipient phone"]]} />
      </div>)}
      {content.customer}
    </RecordSection>
    <RecordSection id="route" title={tr("Ruta y bodega", "Route & storage")}>
      <RecordRoute quote={quote} lang={lang} />
      <dl className="grid gap-3 sm:grid-cols-2">
        {fact(tr("Acceso en origen", "Origin access"), r?.details?.originAccess)}
        {fact(tr("Acceso en destino", "Destination access"), r?.details?.destinationAccess)}
        {fact(tr("Requisitos especiales", "Special requirements"), r?.details?.specialRequirements)}
      </dl>
      <RecordFacts source={r?.routeCities?.pickup} lang={lang} fields={[["city", "Ciudad de origen revisada", "Reviewed pickup city"], ["timezone", "Zona horaria de origen", "Pickup timezone"], ["issue", "Observación de ciudad de origen", "Pickup city issue"]]} />
      <RecordFacts source={r?.routeCities?.destination} lang={lang} fields={[["city", "Ciudad de destino revisada", "Reviewed destination city"], ["timezone", "Zona horaria de destino", "Destination timezone"], ["issue", "Observación de ciudad de destino", "Destination city issue"]]} />
    </RecordSection>
    <RecordSection id="inventory" title={tr("Inventario y adicionales", "Inventory & add-ons")}>
      <RecordInventory quote={quote} lang={lang} showServices={!content.inventoryServices} />
      {content.inventoryServices}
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
        {fact(tr("Artículos estimados", "Estimated items"), r.displayedEstimate.metrics.totalItemCount)}
        {fact(tr("Volumen estimado · m³", "Estimated volume · m³"), r.displayedEstimate.metrics.totalVolumeM3)}
        {fact(tr("Peso estimado · kg", "Estimated weight · kg"), r.displayedEstimate.metrics.totalWeightKg)}
        {fact(tr("Flota calculada", "Calculated fleet"), r.displayedEstimate.metrics.truckBreakdown?.map(row => `${row.name} × ${row.count}`).join(" · "))}
      </dl>}
      <RecordFacts source={r?.lastCalculation} lang={lang} fields={[["id", "Referencia de cálculo", "Calculation reference"], ["at", "Fecha del cálculo guardado", "Saved calculation date"], ["outcome", "Resultado del cálculo", "Calculation outcome"]]} />
      <RecordFacts source={r?.lastCalculation?.summary} lang={lang} fields={[["truckCount", "Camiones · detalle del cálculo", "Trucks · calculation detail"], ["loaders", "Cargadores · detalle del cálculo", "Loaders · calculation detail"], ["hours", "Horas · detalle del cálculo", "Hours · calculation detail"]]} />
      <TruckSizeNotice evidence={r?.displayedEstimate?.metrics?.sizeConstraint} lang={lang} testId="record-truck-size" />
      {go("stage", tr("Revisar estimación", "Review estimate"))}
    </RecordSection>
    <RecordSection id="assignment" title={tr("Asignación", "Assignment")}>
      {dispatchMode && <>
        {(sourcing.isLoading || dispatch.isLoading) && <p role="status">{tr("Verificando asignación…", "Checking assignment…")}</p>}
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
        {evidence.data?.manualAssignments?.state === "unavailable" || evidence.isError
          ? <p role="alert">{tr("No se pudo verificar la nota manual.", "The manual note could not be verified.")}</p>
          : evidence.data?.manualAssignments?.data?.length ? evidence.data.manualAssignments.data.map(row =>
            <RecordFacts key={row.id} source={row} lang={lang} fields={[["reason", "Nota manual guardada · antecedente", "Saved manual note · recorded evidence"], ["actorId", "Autor registrado", "Recorded actor"], ["createdAt", "Fecha de registro", "Recorded at"]]} />)
            : <p className="text-sm">{tr("Nota manual: no documentada", "Manual note: not documented")}</p>}
        {s?.current && <RecordFacts source={s.current} lang={lang} fields={[["id", "Compromiso comercial", "Commercial commitment"], ["method", "Modalidad guardada", "Saved method"], ["status", "Estado del compromiso", "Commitment status"]]} />}
        {s?.current && <>
          <RecordFacts source={s.current} lang={lang} fields={[["terms", "Términos del Mover", "Mover terms"],
            ["compensation", "Compensación del Mover · no es precio al cliente", "Mover compensation · not customer pricing"], ["currency", "Moneda de compensación", "Compensation currency"],
            ["validUntil", "Vigencia del Mover", "Mover validity"], ["validityEvidence", "Evidencia de vigencia", "Validity evidence"],
            ["responseNote", "Respuesta del Mover", "Mover response"], ["respondedAt", "Fecha de respuesta", "Response date"], ["respondedBy", "Autor de respuesta", "Response actor"]]} />
          <RecordFacts source={s.current.confirmation} lang={lang} fields={[["note", "Nota de confirmación interna", "Internal confirmation note"],
            ["actorId", "Autor de confirmación interna", "Internal confirmation actor"], ["confirmedAt", "Confirmación interna registrada", "Internal confirmation recorded"]]} />
        </>}
        {operational && <>
          <RecordFacts source={operational} lang={lang} fields={[["id", "Asignación operativa", "Operational assignment"], ["startsAt", "Inicio de asignación", "Assignment start"], ["endsAt", "Fin de asignación", "Assignment end"]]} />
          {operational.personnel?.map((person, index) => <RecordFacts key={index} source={person} lang={lang} fields={[["name", "Personal documentado", "Documented personnel"], ["role", "Perfil de personal", "Personnel profile"], ["vehicleId", "Vehículo vinculado", "Linked vehicle"], ["reservationStatus", "Reserva de personal", "Personnel reservation"]]} />)}
          {operational.vehicles?.map((row, index) => <RecordFacts key={index} source={{ ...(row.vehicle || row), reservation: row.reservation?.status }} lang={lang} fields={[["name", "Vehículo documentado", "Documented vehicle"], ["registration", "Matrícula", "Registration"], ["reservation", "Reserva de vehículo", "Vehicle reservation"]]} />)}
        </>}
      </>}
      {content.assignmentLegacy}
      {assignmentEvidence && <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-semibold">{tr("Disponibilidad consultada", "Checked availability")}</summary><div className="mt-3">{assignmentEvidence}</div></details>}
      {dispatchMode && <RecordAllocationFacts selection={evidence.data?.vehicleSelection} rosters={evidence.data?.rosters}
        loading={evidence.isLoading} failed={evidence.isError} lang={lang} />}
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
      {sent && <RecordFacts source={draft} lang={lang} fields={[["amount", "Total en preparación · no reemplaza oferta enviada", "Preparation total · does not replace sent offer"],
        ["currency", "Moneda en preparación", "Preparation currency"], ["agreedServiceStart", "Fecha local en preparación · sin acreditar cita", "Preparation local date · not appointment evidence"]]} />}
      <RecordFacts source={draft} lang={lang} fields={[["deadline", "Vigencia preparada", "Prepared validity"], ["deadlineOverrideReason", "Motivo de excepción de vigencia", "Validity exception reason"],
        ["deadlineOverrideEvidence", "Evidencia de excepción", "Exception evidence"], ["pricingReason", "Justificación del precio", "Pricing explanation"],
        ["scheduleDifferenceReason", "Motivo de diferencia de fecha", "Schedule difference reason"], ["paymentInstructions", "Instrucciones de pago guardadas", "Saved payment instructions"]]} />
      <RecordFacts source={draft} lang={lang} fields={[["subtotal", "Subtotal guardado · preparación histórica", "Saved subtotal · historical preparation"],
        ["baseSubtotal", "Base guardada · preparación histórica", "Saved base · historical preparation"], ["taxes", "Impuestos guardados · preparación histórica", "Saved taxes · historical preparation"],
        ["fees", "Cargos guardados · preparación histórica", "Saved fees · historical preparation"], ["baseAmount", "Base antes del ajuste · histórica", "Base before adjustment · historical"],
        ["maneuverAdjustment", "Ajuste guardado · histórico", "Saved adjustment · historical"]]} />
      {go("stage", tr("Revisar acuerdo", "Review agreement"))}
    </RecordSection>
    <RecordSection id="delivery" title={tr("Vista previa y envío", "Preview & send")}>
      <dl className="grid gap-3 sm:grid-cols-2">
        {fact(tr("Entrega al cliente", "Customer delivery"), !commercial.isSuccess || reviewFailed || !r
          ? tr("Sin verificar", "Unverified") : commercial.data?.advancedWithoutSending
            ? tr("Avanzada sin enviar", "Advanced without sending")
            : sent ? tr("Evidencia de envío registrada", "Send evidence recorded") : tr("Sin evidencia de envío", "No send evidence"))}
        {fact(tr("Documento vigente", "Current document"), prepared
          ? `${tr("Versión", "Version")} ${prepared.version} · ${prepared === sent ? tr("Enviado", "Sent") : tr("Preparado · no acredita envío", "Prepared · not send evidence")}` : missing)}
      </dl>
      {r?.offers?.map(o => <div key={o.id} className="space-y-3 border-t pt-3">
        <h3 className="font-semibold">{tr("Versión", "Version")} {o.version}</h3>
        <RecordFacts source={o} lang={lang} fields={[["id", "Referencia de revisión", "Revision reference"], ["preparedAt", "Preparada", "Prepared"],
          ["acceptedAt", "Aceptada por proveedor de envío", "Accepted by delivery provider"], ["deliveryState", "Resultado de envío", "Delivery outcome"],
          ["deliveryLanguage", "Idioma del envío", "Delivery language"],
          ["supersededAt", "Sustituida", "Superseded"], ["deadline", "Vigencia congelada", "Frozen validity"]]} />
        <RecordFacts source={o.delivery} lang={lang} fields={[["channel", "Canal con evidencia", "Channel with evidence"], ["recipient", "Destinatario registrado", "Recorded recipient"], ["messageId", "Referencia del proveedor", "Provider reference"]]} />
      </div>)}
      <p className="text-xs">{tr("Abrir WhatsApp o preparar un documento no acredita entrega ni lectura. No se documenta un envío por canal cuando falta evidencia.", "Opening WhatsApp or preparing a document does not establish delivery or reading. No channel send is asserted without evidence.")}</p>
      <p className="text-xs text-muted-foreground">{tr("El envío no acredita pago ni realización. Los importes conciliados y documentos históricos tienen su propio espacio.", "Sending does not establish payment or performance. Reconciled amounts and historical documents have their own workspaces.")}</p>
      <div className="flex flex-wrap gap-2">
        {go("stage", tr("Abrir etapa", "Open stage"))}
        {go("finance", tr("Ofertas y pagos", "Offers & payments"))}
        {go("activity", tr("Actividad e historial", "Activity & history"))}
      </div>
    </RecordSection>
    <RecordSection id="finance-evidence" title={tr("Ofertas y pagos · hechos guardados", "Offers & payments · saved facts")}>
      {evidence.isLoading ? <p role="status">{tr("Cargando…", "Loading…")}</p> : evidence.isError || evidence.data?.documents?.state !== "available"
        ? <p role="alert">{tr("No se pudieron verificar las ofertas y pagos.", "Offers and payments could not be verified.")}<Button variant="link" onClick={() => evidence.refetch()}>{tr("Reintentar", "Retry")}</Button></p>
        : evidence.data.documents.data?.map((section, index) => <div key={index} className="space-y-2 border-b pb-3">
          <h3 className="font-semibold">{section.title}</h3><ul className="space-y-2 text-sm">{section.lines.map((line, i) => <li key={i} className="whitespace-pre-wrap break-words">{line}</li>)}</ul>
        </div>)}
      {evidence.isLoading ? <p role="status">{tr("Cargando comprobantes y ajustes…", "Loading receipts and adjustments…")}</p> : evidence.isError || evidence.data?.ledger?.state === "unavailable" ? <p role="alert">{tr("No se pudieron verificar comprobantes y ajustes.", "Receipts and adjustments could not be verified.")}</p>
        : (["receipts", "adjustments"] as const).map(group => <div key={group} className="space-y-3">
          <h3 className="font-semibold">{group === "receipts" ? tr("Comprobantes y referencias", "Receipts & references") : tr("Ajustes guardados", "Saved adjustments")}</h3>
          {evidence.data?.ledger?.data?.[group]?.length ? evidence.data.ledger.data[group].map(row => <RecordFacts key={row.id} source={row} lang={lang}
            fields={Object.entries({
              id: ["Referencia", "Reference"], offerRevisionId: ["Oferta vinculada", "Linked offer"], amount: ["Importe", "Amount"], currency: ["Moneda", "Currency"],
              reference: ["Referencia financiera", "Financial reference"], evidenceReference: ["Evidencia", "Evidence"], status: ["Estado", "Status"],
              exception: ["Excepción", "Exception"], source: ["Origen del comprobante", "Receipt source"], effectiveAt: ["Fecha efectiva", "Effective date"],
              verifiedAt: ["Verificado", "Verified"], verifiedBy: ["Verificado por", "Verified by"], transactionFee: ["Cargo de transacción", "Transaction fee"],
              feeEvidence: ["Evidencia del cargo", "Fee evidence"], baseOfferRevisionId: ["Oferta original", "Original offer"], reason: ["Motivo", "Reason"],
              changes: ["Cambios", "Changes"], originalTotal: ["Total original", "Original total"], agreedTotal: ["Total acordado", "Agreed total"],
              revisedTotal: ["Total revisado", "Revised total"], difference: ["Diferencia", "Difference"], kind: ["Tipo de ajuste", "Adjustment type"],
              amountDue: ["Importe pendiente", "Amount due"], sentAt: ["Enviado", "Sent"], createdAt: ["Registrado", "Recorded"],
            }).filter(([key]) => key in row).map(([key, labels]) => [key, labels[0], labels[1]])} />) : <p className="text-sm">{missing}</p>}
        </div>)}
      <p className="text-xs">{tr("Los comprobantes recibidos no son pagos verificados. Las operaciones financieras permanecen en Ofertas y pagos.", "Received receipts are not verified payments. Financial operations remain in Offers & payments.")}</p>
    </RecordSection>
    <RecordSection id="outcomes" title={tr("Confirmación, servicio y desenlace", "Confirmation, service & outcome")}>
      {evidence.isLoading ? <p role="status">{tr("Cargando…", "Loading…")}</p> : evidence.isError || evidence.data?.outcomes?.state !== "available"
        ? <p role="alert">{tr("No se pudo verificar el servicio ni su desenlace.", "Service and outcome could not be verified.")}</p>
        : <div className="space-y-4">
          {(["services", "cancellations", "refunds", "completions", "confirmations"] as const).map((group, index) => <div key={group} className="space-y-3">
            <h3 className="font-semibold">{[tr("Servicio", "Service"), tr("Cancelación", "Cancellation"), tr("Reembolsos", "Refunds"), tr("Realización acreditada", "Documented performance"), tr("Comunicación de confirmación · antecedente", "Confirmation communication · recorded evidence")][index]}</h3>
            {evidence.data?.outcomes.data?.[group]?.length ? evidence.data.outcomes.data[group].map((row, i) => <RecordFacts key={i} source={row} lang={lang}
              fields={Object.entries({ id: ["Referencia", "Reference"], serviceNumber: ["Número de servicio", "Service number"], stage: ["Etapa de servicio", "Service stage"],
                assignmentId: ["Asignación", "Assignment"], status: ["Estado", "Status"], reasonCode: ["Motivo", "Reason"], reason: ["Explicación", "Explanation"],
                initiator: ["Solicitante", "Initiator"], requestedAt: ["Solicitada", "Requested"], refundAmount: ["Importe de reembolso", "Refund amount"],
                amount: ["Importe", "Amount"], currency: ["Moneda", "Currency"], reference: ["Referencia financiera", "Financial reference"],
                evidenceReference: ["Evidencia", "Evidence"], completedAt: ["Realizada", "Performed"], actorId: ["Autor registrado", "Recorded actor"],
                serviceId: ["Servicio vinculado", "Linked service"], createdAt: ["Registrado", "Recorded"], updatedAt: ["Actualizado", "Updated"],
                startedAt: ["Inicio registrado", "Recorded start"], finishedAt: ["Fin registrado", "Recorded finish"], cancelledAt: ["Cancelado", "Cancelled"],
                cancellationReason: ["Motivo de cancelación operativa", "Operational cancellation reason"], exceptionReason: ["Excepción operativa", "Operational exception"],
                safeError: ["Resultado de comunicación", "Communication outcome"], reservationStatus: ["Reserva al confirmar · histórica", "Reservation at confirmation · historical"],
                reservationIssues: ["Observaciones de reserva", "Reservation issues"], offerRevisionId: ["Oferta vinculada", "Linked offer"],
                offerVersion: ["Versión de oferta", "Offer version"], serviceStart: ["Inicio acordado al confirmar", "Agreed start at confirmation"], timezone: ["Zona horaria", "Timezone"],
              }).filter(([key]) => key in row || (key === "currency" && (group === "refunds" || group === "cancellations"))).map(([key, labels]) => [key, labels[0], labels[1]])} />) : <p className="text-sm">{missing}</p>}
          </div>)}
        </div>}
      <p className="text-xs">{tr("Pago, confirmación de venta y realización son hechos diferentes. La etapa administrativa no acredita ninguno.", "Payment, booking confirmation and performance are different facts. Administrative placement establishes none of them.")}</p>
      {commercial.isError ? <p role="alert">{tr("No se pudo verificar el desenlace comercial.", "The commercial outcome could not be verified.")}</p>
        : <RecordFacts source={commercial.data?.lossClosure} lang={lang} fields={[["reasonCode", "Motivo de pérdida", "Loss reason"],
          ["explanation", "Explicación de pérdida", "Loss explanation"], ["actorId", "Autor del cierre", "Closure actor"], ["createdAt", "Pérdida registrada", "Loss recorded"],
          ["offerRevisionId", "Oferta al cierre", "Offer at closure"]]} />}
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
