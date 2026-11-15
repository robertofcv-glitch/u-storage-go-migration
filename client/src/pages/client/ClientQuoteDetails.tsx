import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { finiteQuantity, formatAmount, formatQuantity } from "@shared/numberPresentation";
import { AppointmentSummary } from "@/components/quote/AppointmentSummary";
import { requestedDayLabel, intervalLabel } from "@shared/quoteDateDisplay";
import { formatAppointment } from "@shared/cityTime";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Package, Truck, MapPin, Home, Loader2, ArrowLeft, Calendar, DollarSign, Clock, AlertCircle, Star, CheckCircle, CheckCircle2, Building2, Gavel, ShieldCheck, Send, RefreshCw, Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useRoute } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { format, formatDistanceToNow } from "date-fns";
import { es, enUS } from "date-fns/locale";
import { InventoryEditor } from "@/components/quote/InventoryEditor";
import { RatingForm, StarRating } from "@/components/ratings/RatingComponents";
import { useEffect, useState } from "react";
import { StorageMoveContext } from "@/components/quote/StorageMoveContext";
import { normalizeQuoteStage, quoteStageForRecord, QUOTE_STAGE, QUOTE_STAGE_LABELS } from "@shared/workflowStages";
import { PublicFeatureNotice } from "@/components/availability/PublicFeatureNotice";
import { customerQuoteStageLabel, customerOfferItemName, quoteWorkspaceStage } from "@shared/quoteWorkspace";
import { AncillarySelectionSummary } from "@/components/quote/AncillarySelectionSummary";
import { ancillarySummarySelections } from "@shared/ancillaryServices";
import { useClientFetch, useClientWorkspace } from "@/components/client/ClientWorkspace";
import { ExistingStorageAssessment } from "@/components/quote/ExistingStorageAssessment";
import { OptionalMoveOutStorageSize } from "@/components/quote/OptionalMoveOutStorageSize";
import { savedInventoryLoad } from "@shared/inventoryLoad";
import { storageTransfer } from "@shared/storageTransfer";
import { inventoryEstimateCopy, validSubmissionInventory } from "@shared/quoteSubmission";
import { frozenFinalOfferPresentation } from "@shared/finalOfferPresentation";

interface QuoteDetails {
  canAct?: boolean;
  id: string; quoteNumber: string | null; fromAddress: string | null; toAddress: string | null;
  moveDate: string | null; homeSize: string | null; workflowStatus: string | null; status: string | null;
  workflowMode?: string | null; isPartial: boolean | null; estimatedCost: string | null; estimatedCostHigh: string | null;
  commercialStage?: string | null;
  commercialState?: import("@shared/quoteLifecycle").CommercialState;
  estimatedCurrency: string | null; needsInsurance: boolean | null; needsPacking: boolean | null;
  needsUnpacking: boolean | null; needsBox: boolean | null; storageOption: string | null; createdAt: string | null;
  updatedAt: string | null; assignedMoverProfileId: string | null;
  assignedMover?: { id: string; companyName: string; userId: string } | null;
  inventoryItems: Array<{ id: string; itemName: string; room: string | null; category: string | null; quantity: number }>;
  userRating?: { id: string; starRating: number; createdAt: string } | null;
  bids?: Array<{ id: string; amount: string; status: string; notes: string | null; adjustmentReason: string | null; createdAt: string; moverProfile: { id: string; companyName: string; companyLogo: string | null; city: string | null; state: string | null } }>;
  priceProposalAmount?: string | null; priceProposalCurrency?: string | null; priceProposalNote?: string | null;
  priceProposalVersion?: number;
  priceClientResponse?: string | null;
  serviceMode?: string | null; storageMoveType?: string | null;
  storageBranchId?: string | null; storageBranchBrand?: string | null; storageBranchGooglePlaceId?: string | null;
  storageBranchName?: string | null; storageBranchAddress?: string | null; storageBranchSnapshot?: unknown;
   storageSizeLabel?: string | null; storageReservationStatus?: string | null;
   storageContractStatus?: string | null; storageRentalIntent?: string | null;
   storageExistingAreaM2?: string | number | null; storageExistingHeightM?: string | number | null;
   storageOriginAreaM2?: string | number | null; storageOriginHeightM?: string | number | null;
   storageSelectedUnitSnapshot?: { code?: string; usableSizeM2?: number | string; dimensions?: string; floor?: string | number; priceMxn?: number | string; promotion?: string } | null;
   storageAvailabilityStatus?: string | null; storageAvailabilityCheckedAt?: string | null;
  finalReview?: { ancillarySelections?: Array<{ id: string; identity?: string; name?: string; nameEs?: string; description?: string; descriptionEs?: string; pricingMode?: "fixed" | "review" | "percentage" | "catalog"; currency?: string; fixedAmount?: string | null; percentageRate?: string | null; itemQuantities?: Record<string, number>; items?: Array<{ id: string; name: string; nameEs: string; unitPrice: string | null; active: boolean }>; legacyFlag?: string | null }> } | null;
    paymentDeadline?: string | null; collectionStatus?: string | null; collectionState?: string | null; collection?: { status?: string | null; deadline?: string | null } | null;
}

interface DispatchDetail {
  quote: Partial<QuoteDetails>;
  activeOffer: {
    id: string;
    version: number;
    amount: string;
    currency: string;
    paymentTerms?: string | null;
    terms?: string | null;
    deadline?: string | null;
    note?: string | null;
  } | null;
  assignment: {
    moverProfileId?: string; startsAt: string; endsAt: string; status: string; vehicleCount?: number;
    vehicles?: Array<{ vehicle?: { name?: string; vehicleType?: string; capacity?: string } }>;
  } | null;
}
import { CustomerPriceAdjustments } from "@/components/quote/CustomerPriceAdjustments";

interface FinalOffer {
  priceAdjustments?: import("@/components/quote/CustomerPriceAdjustments").CustomerAdjustments;
  id: string;
  version: number;
  amount: string;
  currency: string;
  deadline: string;
  timezone?: string | null;
  serviceTimezone?: string | null;
  payable?: boolean;
  status?: string | null;
  refundStatus?: string | null;
  refundAmount?: string | null;
  cancellation?: { status?: string | null; refundStatus?: string | null; refundAmount?: string | null } | null;
  snapshot: {
    communicationVersion?: number;
    quote?: Partial<QuoteDetails>;
    inventory?: QuoteDetails["inventoryItems"];
    services?: unknown[];
    addOns?: unknown[];
    details?: { originAccess?: string; destinationAccess?: string; agreedHours?: string; specialRequirements?: string };
    terms?: string;
    exclusions?: string;
    subtotal?: string;
    taxes?: string;
    fees?: string;
    policyVersion?: string;
    paymentRequirement?: string;
    ancillaryBreakdown?: {
      baseSubtotal?: string;
      addOnTotal?: string;
      lines?: Array<{ id: string; identity: string; name: string; nameEs: string; description?: string; descriptionEs?: string; pricingMode: string; currency: string; amount: string; quantity: 1 }>;
    };
  };
  paymentRequest?: { instructions?: string; hostedUrl?: string; linkVerification?: string };
  acceptedAt?: string | null;
}

const lockedStages = new Set<string>([
  QUOTE_STAGE.SENT,
  QUOTE_STAGE.AWAITING_DECISION,
  QUOTE_STAGE.ACCEPTED_PENDING_BOOKING_PAYMENT,
  QUOTE_STAGE.CLOSED_WON,
  QUOTE_STAGE.CLOSED_LOST,
  QUOTE_STAGE.CANCELLED,
  QUOTE_STAGE.EXPIRED,
]);
const legacyLockedStatuses = new Set(["bidding_closed", "selection"]);
const statusLabels: Record<string, { es: string; en: string }> = {
  intake: { es: "Recibido", en: "Received" }, triage: { es: "En revisión", en: "Under review" },
  solicited: { es: "Solicitud enviada", en: "Request sent" }, price_awaiting_client: { es: "Tu aprobación", en: "Your approval" },
  dispatch_planning: { es: "Coordinando despacho", en: "Coordinating dispatch" },
  assignment_pending_partner: { es: "Confirmando equipo", en: "Confirming your crew" },
  bidding_open: { es: "Recibiendo ofertas", en: "Receiving bids" }, bidding_closed: { es: "Ofertas cerradas", en: "Bidding closed" },
  selection: { es: "Selección", en: "Selection" }, confirmed: { es: "Confirmado", en: "Confirmed" },
  scheduled: { es: "Programado", en: "Scheduled" }, in_progress: { es: "En proceso", en: "In progress" },
  completed: { es: "Completado", en: "Completed" }, cancelled: { es: "Cancelado", en: "Cancelled" },
  sent: { es: QUOTE_STAGE_LABELS.sent.es, en: QUOTE_STAGE_LABELS.sent.en },
  awaiting_decision: { es: QUOTE_STAGE_LABELS.awaiting_decision.es, en: QUOTE_STAGE_LABELS.awaiting_decision.en },
  accepted_pending_booking_payment: { es: QUOTE_STAGE_LABELS.accepted_pending_booking_payment.es, en: QUOTE_STAGE_LABELS.accepted_pending_booking_payment.en },
  closed_won: { es: QUOTE_STAGE_LABELS.closed_won.es, en: QUOTE_STAGE_LABELS.closed_won.en },
  closed_lost: { es: QUOTE_STAGE_LABELS.closed_lost.es, en: QUOTE_STAGE_LABELS.closed_lost.en },
  expired: { es: QUOTE_STAGE_LABELS.expired.es, en: QUOTE_STAGE_LABELS.expired.en },
};
const homeSizeLabels: Record<string, { es: string; en: string }> = {
  studio: { es: "Estudio", en: "Studio" }, "1br": { es: "1 recámara", en: "1 bedroom" }, "2br": { es: "2 recámaras", en: "2 bedrooms" },
  "3br": { es: "3 recámaras", en: "3 bedrooms" }, "4br": { es: "4+ recámaras", en: "4+ bedrooms" }, house: { es: "Casa", en: "House" },
  office: { es: "Oficina", en: "Office" }, commercial: { es: "Comercial", en: "Commercial" },
};

const copy = (lang: "es" | "en", esText: string, enText: string) => lang === "es" ? esText : enText;

export default function ClientQuoteDetails() {
  const fetch = useClientFetch();
  const workspace = useClientWorkspace();
  const workspaceQuery = `workspace=${encodeURIComponent(workspace?.id || "personal")}`;
  const { i18n } = useTranslation();
  const lang = i18n.language === "es" ? "es" : "en";
  const locale = lang === "es" ? es : enUS;
  const [, setLocation] = useLocation();
  const [, params] = useRoute("/dashboard/quotes/:quoteId");
  const quoteId = params?.quoteId;
  const { user: authUser } = useAuth();
  const queryClient = useQueryClient();
  const [ratingSubmitted, setRatingSubmitted] = useState(false);
  const [changeNote, setChangeNote] = useState("");
  const [finalTermsAccepted, setFinalTermsAccepted] = useState(false);
  const [actionError, setActionError] = useState("");
  const [isResponding, setIsResponding] = useState(false);

  const sidebarLinks = [
    { href: "/dashboard", label: copy(lang, "Resumen", "Overview"), icon: Home },
    { href: "/dashboard/moves", label: copy(lang, "Mis mudanzas", "My moves"), icon: Truck },
    { href: "/dashboard/quotes", label: copy(lang, "Cotizaciones", "Quotes"), icon: Package },
    { href: "/dashboard/saved", label: copy(lang, "Guardado", "Saved"), icon: MapPin },
  ];
  const { data, isLoading, isError, refetch } = useQuery<{ quote: QuoteDetails }>({
    queryKey: [`/api/client/quotes/${quoteId}`],
    queryFn: async () => { const r = await fetch(`/api/client/quotes/${quoteId}`, { credentials: "include" }); if (!r.ok) throw new Error("quote"); return r.json(); },
    enabled: !!quoteId && !!authUser,
  });
  const canAct = data?.quote?.canAct !== false;
  const isDispatch = data?.quote?.workflowMode === "dispatch" && canAct;
  const { data: dispatchData, isLoading: dispatchLoading } = useQuery<DispatchDetail>({
    queryKey: [`/api/client/dispatch/quotes/${quoteId}/detail`],
    queryFn: async () => { const r = await fetch(`/api/client/dispatch/quotes/${quoteId}/detail`, { credentials: "include" }); if (!r.ok) throw new Error("dispatch"); return r.json(); },
    enabled: !!quoteId && !!authUser && isDispatch,
  });
  const finalOfferQuery = useQuery<{ offer: FinalOffer | null; revisions?: Array<{ id: string; version: number; amount: string; currency: string; superseded: boolean }> }>({
    queryKey: [`/api/client/quotes/${quoteId}/final-offer`],
    queryFn: async () => { const r = await fetch(`/api/client/quotes/${quoteId}/final-offer`, { credentials: "include" }); if (!r.ok) throw new Error("final-offer"); return r.json(); },
    enabled: !!quoteId && !!authUser && isDispatch,
  });
  useEffect(() => { setFinalTermsAccepted(false); }, [finalOfferQuery.data?.offer?.id]);

  const respond = async (response: "accepted" | "rejected" | "change_requested") => {
    if ((response === "change_requested" || response === "rejected") && !changeNote.trim()) { setActionError(copy(lang, response === "rejected" ? "Agrega una razón para rechazar la propuesta." : "Agrega una nota para solicitar cambios.", response === "rejected" ? "Add a reason for declining the proposal." : "Add a note to request a change.")); return; }
    setIsResponding(true); setActionError("");
    try {
      const r = await fetch(`/api/client/dispatch/quotes/${quoteId}/price-response`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ response, proposalVersion: quote.priceProposalVersion, ...(changeNote.trim() ? { note: changeNote.trim() } : {}) }) });
      if (!r.ok) { const body = await r.json().catch(() => null); throw new Error(body?.message || "response"); }
      setChangeNote("");
      await Promise.all([refetch(), queryClient.invalidateQueries({ queryKey: [`/api/client/dispatch/quotes/${quoteId}/detail`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/client/quotes/${quoteId}/final-offer`] })]);
    } catch (e) { setActionError(e instanceof Error ? e.message : copy(lang, "No pudimos guardar tu respuesta.", "We could not save your response.")); }
    finally { setIsResponding(false); }
  };

  if (isLoading || (isDispatch && (dispatchLoading || finalOfferQuery.isLoading))) return <DashboardLayout links={sidebarLinks} userType="client"><div className="space-y-4 p-2"><div className="h-8 w-56 animate-pulse rounded bg-[#eadfd8]" /><div className="grid gap-4 lg:grid-cols-2"><div className="h-44 animate-pulse rounded-xl bg-[#f1e9e4]" /><div className="h-44 animate-pulse rounded-xl bg-[#f1e9e4]" /></div><div className="h-48 animate-pulse rounded-xl bg-[#f1e9e4]" /></div></DashboardLayout>;
  if (isError || !data?.quote) return <DashboardLayout links={sidebarLinks} userType="client"><div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 text-center"><AlertCircle className="h-12 w-12 text-[#8d3f3a]" /><h2 className="text-xl">{copy(lang, "No encontramos esta cotización", "We couldn't find this quote")}</h2><p className="text-muted-foreground">{copy(lang, "Intenta actualizar o vuelve a tus cotizaciones.", "Try refreshing or return to your quotes.")}</p><div className="flex gap-2"><Button variant="outline" onClick={() => refetch()}><RefreshCw className="mr-2 h-4 w-4" />{copy(lang, "Reintentar", "Try again")}</Button><Button onClick={() => setLocation("/dashboard/quotes")}><ArrowLeft className="mr-2 h-4 w-4" />{copy(lang, "Volver", "Back")}</Button></div></div></DashboardLayout>;

  const activeOffer = dispatchData?.activeOffer;
  const finalOffer = finalOfferQuery.data?.offer || null;
  const presentation = finalOffer && (finalOffer.snapshot.communicationVersion || 0) >= 5
    ? frozenFinalOfferPresentation(finalOffer)
    : null;
  const quote = {
    ...data.quote,
    ...(dispatchData?.quote || {}),
    ...(finalOffer?.snapshot?.quote || {}),
    ...(finalOffer ? {
      fromAddress: finalOffer.snapshot.quote?.fromAddress ?? null,
      toAddress: finalOffer.snapshot.quote?.toAddress ?? null,
      moveDate: finalOffer.snapshot.quote?.moveDate ?? null,
      inventoryItems: finalOffer.snapshot.inventory ?? finalOffer.snapshot.quote?.inventoryItems ?? [],
    } : {}),
    ...(activeOffer ? {
      priceProposalAmount: activeOffer.amount,
      priceProposalVersion: activeOffer.version,
      priceProposalCurrency: activeOffer.currency,
      priceProposalNote: activeOffer.note,
      paymentDeadline: activeOffer.deadline,
    } : {}),
    // A frozen offer describes scope, not the live commercial/payment state.
    commercialStage: data.quote.commercialStage,
    commercialState: data.quote.commercialState,
    workflowStatus: data.quote.workflowStatus,
    isPartial: data.quote.isPartial,
  };
  const status = quote.workflowStatus || "intake";
  const liveCommercialStage = quoteWorkspaceStage(quote);
  const canonicalStage = quoteStageForRecord({ ...quote, commercialStage: liveCommercialStage === "needs_review" ? "under_review" : liveCommercialStage });
  const statusLabel = customerQuoteStageLabel(quote, lang);
  const isPriceAwaiting = isDispatch && !!activeOffer && !finalOffer && !finalOfferQuery.isError && [QUOTE_STAGE.SENT, QUOTE_STAGE.AWAITING_DECISION].includes(canonicalStage as any) && !quote.priceClientResponse;
  const isOfferVisible = isDispatch && !!activeOffer && !finalOffer && !finalOfferQuery.isError && ([QUOTE_STAGE.SENT, QUOTE_STAGE.AWAITING_DECISION] as string[]).includes(canonicalStage);
  const isPriceRejected = isDispatch && !finalOffer && (canonicalStage === QUOTE_STAGE.CLOSED_LOST || canonicalStage === QUOTE_STAGE.CANCELLED || quote.priceClientResponse === "rejected");
  const isAssignmentPending = isDispatch && status === "assignment_pending_partner";
  const isConfirmed = isDispatch && liveCommercialStage === "confirmed";
  const serviceOutcomeClosed = isDispatch && ["completed", "cancelled"].includes(liveCommercialStage);
  const assignment = dispatchData?.assignment;
  const assignedPartner = quote.assignedMover;
  const collection = quote.collection;
  const hasCollectionData = Boolean(collection || quote.collectionStatus || quote.collectionState || quote.paymentDeadline);
  const offerTimezone = finalOffer?.timezone || finalOffer?.serviceTimezone || (finalOffer?.snapshot as any)?.serviceTimezone || "";
  const offerDeadlineText = (() => {
     if (presentation?.validUntil) return presentation.validUntil;
     const validUntil = finalOffer?.deadline;
     if (!validUntil) return "—";
     return formatAppointment(validUntil, { timezone: offerTimezone }, lang);
  })();
  const cancellationStatusValue = finalOffer?.cancellation?.status || (quote as any).cancellationStatus || (quote as any).cancellation?.status;
  const refundStatusValue = finalOffer?.refundStatus || finalOffer?.cancellation?.refundStatus || (quote as any).refundStatus || (quote as any).cancellation?.refundStatus;
  const cancellationStatus = typeof cancellationStatusValue === "string" ? cancellationStatusValue : cancellationStatusValue?.status || "";
  const refundStatus = typeof refundStatusValue === "string" ? refundStatusValue : refundStatusValue?.status || "";
  const offerCancelled = canonicalStage === QUOTE_STAGE.CANCELLED || ["cancelled", "canceled"].includes((finalOffer?.status || "").toLowerCase()) || (cancellationStatus || "").toLowerCase() === "cancelled";
  const offerExpired = !isConfirmed && (canonicalStage === QUOTE_STAGE.EXPIRED || (finalOffer?.status || "").toLowerCase() === "expired" || (!!finalOffer?.deadline && new Date(finalOffer.deadline).getTime() <= Date.now()));
  const offerPayable = (finalOffer?.payable === true) && !isConfirmed && !serviceOutcomeClosed && !offerCancelled && !offerExpired;
  const canRespondToFinalOffer = canAct && !isConfirmed && !serviceOutcomeClosed && !offerCancelled && !offerExpired;
  const customAncillarySelections = ancillarySummarySelections(quote);
  const storageInventoryVolume = savedInventoryLoad(
    (quote.finalReview as any)?.inventoryLoad, quote.inventoryItems || [],
  )?.volumeM3 ?? null;
  const transfer = storageTransfer(quote.storageBranchSnapshot);

  return <DashboardLayout links={sidebarLinks} userType="client">
    <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-5 [overflow-wrap:anywhere]">
      {quote.storageContractStatus === "existing" && quote.storageMoveType === "into_storage" &&
        <ExistingStorageAssessment readOnly assistedMode={false} isSpanish={lang === "es"}
          area={String(quote.storageExistingAreaM2 ?? "")} height={String(quote.storageExistingHeightM ?? "")}
          volume={storageInventoryVolume} options={[]} loading={false} onChange={() => {}} onRetry={() => {}} />}
      {(quote.storageMoveType === "out_of_storage" || transfer) &&
        <OptionalMoveOutStorageSize readOnly assistedMode={false} isSpanish={lang === "es"}
          optedIn={transfer ? transfer.originAreaM2 != null || transfer.originHeightM != null
            : quote.storageExistingAreaM2 != null || quote.storageExistingHeightM != null}
          area={String(transfer ? transfer.originAreaM2 ?? "" : quote.storageExistingAreaM2 ?? "")}
          height={String(transfer ? transfer.originHeightM ?? "" : quote.storageExistingHeightM ?? "")}
          inventoryVolume={storageInventoryVolume} options={[]} loading={false} failed={false}
          onOptInChange={() => {}} onChange={() => {}} onRetry={() => {}} />}
      {!canAct && <p role="status" className="rounded border bg-muted p-4 text-sm">{copy(lang, "Acceso de consulta. Solo el cliente autorizado puede editar, aceptar, pagar, cancelar o calificar esta cotización.", "Read-only access. Only the authorized customer may edit, accept, pay, cancel or rate this quote.")}</p>}
      <header className="flex items-start gap-3"><Button variant="ghost" size="icon" onClick={() => setLocation("/dashboard/quotes")} aria-label={copy(lang, "Volver", "Back")}><ArrowLeft className="h-5 w-5" /></Button><div className="flex-1"><div className="flex flex-wrap items-center gap-2"><p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#8d3f3a]">U-Storage Go</p><Badge className="border-0 bg-[#351d3d] text-[#fff8f2]">{statusLabel}</Badge></div><h1 className="mt-1 text-3xl text-[#241a27]">{quote.quoteNumber || quote.id.slice(0, 8)}</h1>{quote.createdAt && <p className="text-sm text-muted-foreground">{copy(lang, "Creado", "Created")} {formatDistanceToNow(new Date(quote.createdAt), { addSuffix: true, locale })}</p>}</div></header>

      {isDispatch && <Card className="overflow-hidden border-[#d9c4bd] bg-[#fff8f2] shadow-sm"><CardContent className="p-5"><div className="flex items-start gap-4"><div className="rounded-full bg-[#351d3d] p-3 text-[#f7b17c]"><ShieldCheck className="h-5 w-5" /></div><div><h2 className="text-lg text-[#351d3d]">{copy(lang, "Un equipo, una respuesta clara", "One team, one clear answer")}</h2><p className="mt-1 text-sm leading-6 text-[#644f59]">{copy(lang, "U-Storage Go coordina tu servicio directamente. No estás comparando subastas: te acompañamos desde la propuesta hasta la confirmación.", "U-Storage Go coordinates your service directly. You are not comparing an auction: we stay accountable from proposal through confirmation.")}</p></div></div></CardContent></Card>}
      {isDispatch && ["solicited", "triage", "intake"].includes(status) && <Card className="border-[#d9c4bd] bg-[#f7f1ed]"><CardContent className="flex items-start gap-4 p-5"><Clock className="mt-1 h-6 w-6 shrink-0 text-[#b85631]" /><div><h2 className="text-lg text-[#351d3d]">{copy(lang, "Estamos revisando tu solicitud", "We are reviewing your request")}</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">{copy(lang, "Nuestro equipo está validando los detalles de tu mudanza antes de preparar una propuesta clara. No necesitas hacer nada por ahora.", "Our team is validating your move details before preparing a clear proposal. There is nothing you need to do right now.")}</p></div></CardContent></Card>}

       {isDispatch && finalOfferQuery.isError && <Card className="border-[#d9c4bd] bg-[#fff8f2]"><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4"><p role="alert" className="text-sm text-[#8d3f3a]">{copy(lang, "No pudimos cargar la oferta final.", "We could not load the final offer.")}</p><Button variant="outline" onClick={() => finalOfferQuery.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{copy(lang, "Reintentar", "Retry")}</Button></CardContent></Card>}
       <CustomerPriceAdjustments data={finalOffer?.priceAdjustments} lang={lang} />
       {!!finalOfferQuery.data?.revisions?.some(r => r.superseded) && <details className="rounded-lg border p-3 text-sm">
         <summary className="cursor-pointer">{copy(lang, "Revisiones anteriores · no pagables", "Prior revisions · not payable")}</summary>
         <ul className="mt-2 space-y-2">{finalOfferQuery.data.revisions.filter(r => r.superseded).map(r => <li key={r.id}>
           <a className="underline" target="_blank" rel="noreferrer" href={`/api/client/quotes/${quoteId}/final-offers/${r.id}/pdf?language=${lang}`}>v{r.version} · {formatAmount(r.amount, lang)} {r.currency}</a>
         </li>)}</ul></details>}
       {isDispatch && finalOffer && <Card className="overflow-hidden border-[#ee9c68] bg-[#fff8f2] shadow-sm">
          <CardHeader className="bg-[#351d3d] text-[#fff8f2]"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#f7b17c]">{copy(lang, "Oferta final", "Final offer")} · v{presentation?.revision ?? finalOffer.version}{presentation?.reference ? ` · ${presentation.reference}` : ""}</p><CardTitle className="mt-1 text-[#fff8f2]">{copy(lang, "Tu cotización final", "Your final quotation")}</CardTitle></div><Badge className="border border-white/20 bg-white/10 text-white">{copy(lang, "Pago completo requerido", "Full payment required")}</Badge></div></CardHeader>
         <CardContent className="space-y-5 p-5">
             <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-[#644f59]">{copy(lang, "Total de la oferta", "Offer total")}</p><p className="text-4xl font-semibold text-[#351d3d]">{presentation?.total ?? formatAmount(finalOffer.amount, lang)} <span className="text-base font-normal">{presentation?.currency ?? finalOffer.currency}</span></p>{presentation?.customerName && <p className="mt-1 text-sm text-[#644f59]">{presentation.customerName}</p>}</div><p className="text-sm text-[#644f59]">{copy(lang, "Válida hasta", "Valid until")}<br /><strong>{offerDeadlineText}</strong></p></div>
            {(offerCancelled || offerExpired || refundStatus) && <div role="status" className={`rounded-lg border p-3 text-sm ${offerCancelled || offerExpired ? "border-amber-200 bg-amber-50 text-amber-950" : "border-[#d9c4bd] bg-[#f7f1ed] text-[#644f59]"}`}>
              {offerCancelled ? copy(lang, "Esta oferta está cancelada.", "This offer is cancelled.") : offerExpired ? copy(lang, "Esta oferta venció y ya no se puede aceptar.", "This offer has expired and can no longer be accepted.") : null}
              {cancellationStatus && <p>{copy(lang, "Estado de cancelación", "Cancellation status")}: <b>{cancellationStatus}</b></p>}
              {refundStatus && <p>{copy(lang, "Estado del reembolso", "Refund status")}: <b>{refundStatus}</b>{finalOffer.refundAmount || finalOffer.cancellation?.refundAmount ? ` · ${formatAmount(finalOffer.refundAmount || finalOffer.cancellation?.refundAmount, lang)} ${finalOffer.currency}` : ""}</p>}
            </div>}
           <div className="grid gap-3 md:grid-cols-2">
               <div className="rounded-lg border border-[#ead9cf] bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wider text-[#8d3f3a]">{copy(lang, "Alcance congelado", "Frozen scope")}</p>{presentation ? <ul className="mt-2 space-y-1 text-sm text-[#644f59]">{presentation.scope.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul> : <><p className="mt-2 text-sm font-medium">{quote.inventoryItems?.length || 0} {copy(lang, "grupos de inventario", "inventory groups")}</p><ul className="mt-2 space-y-1 text-sm text-[#644f59]">{quote.inventoryItems?.map((item, index) => <li key={item.id || index}>{item.quantity} × {item.itemName}{item.room ? ` · ${item.room}` : ""}</li>)}</ul>{finalOffer.snapshot.services?.length ? <p className="mt-3 text-sm"><b>{copy(lang, "Servicios", "Services")}:</b> {finalOffer.snapshot.services.map(item => customerOfferItemName(item, lang)).join(", ")}</p> : null}{finalOffer.snapshot.addOns?.length ? <p className="mt-2 text-sm"><b>{copy(lang, "Adicionales", "Add-ons")}:</b> {finalOffer.snapshot.addOns.map(item => customerOfferItemName(item, lang)).join(", ")}</p> : null}</>}{presentation?.conditions.length ? <div className="mt-3 border-t border-[#ead9cf] pt-3"><p className="text-xs font-semibold uppercase tracking-wider text-[#8d3f3a]">{copy(lang, "Condiciones", "Conditions")}</p><ul className="mt-1 space-y-1 text-sm text-[#644f59]">{presentation.conditions.map((item, index) => <li key={`condition-${index}`}>{item}</li>)}</ul></div> : null}</div>
              <div className="space-y-3 rounded-lg border border-[#ead9cf] bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wider text-[#8d3f3a]">{copy(lang, "Ruta y horario acordado", "Route & agreed timing")}</p><div><p className="text-xs text-muted-foreground">{copy(lang, "Origen", "Origin")}</p><p className="break-words text-sm [overflow-wrap:anywhere]">{presentation?.fromAddress ?? quote.fromAddress ?? "—"}</p></div><div><p className="text-xs text-muted-foreground">{copy(lang, "Destino", "Destination")}</p><p className="break-words text-sm [overflow-wrap:anywhere]">{presentation?.toAddress ?? quote.toAddress ?? "—"}</p></div>{presentation?.routeImage ? <img className="w-full rounded-md" src={presentation.routeImage} alt={copy(lang, "Ruta de servicio", "Service route")} /> : presentation?.routeImageNotice && <p className="rounded-md bg-[#f7f1ed] p-3 text-xs leading-5 text-[#644f59]">{presentation.routeImageNotice}</p>}<AppointmentSummary snapshot={finalOffer.snapshot} lang={lang} />{presentation?.serviceDate && <p className="text-sm"><b>{copy(lang, "Fecha del servicio", "Service date")}:</b> {presentation.serviceDate}</p>}<p className="text-sm"><b>{copy(lang, "Días solicitados", "Requested days")}:</b> {requestedDayLabel(quote, lang)}</p><p className="text-sm"><b>{copy(lang, "Horas acordadas", "Agreed hours")}:</b> {finalOffer.snapshot.details?.agreedHours || "—"}</p><p className="text-sm"><b>{copy(lang, "Acceso en origen", "Origin access")}:</b> {finalOffer.snapshot.details?.originAccess || "—"}</p><p className="text-sm"><b>{copy(lang, "Acceso en destino", "Destination access")}:</b> {finalOffer.snapshot.details?.destinationAccess || "—"}</p>{finalOffer.snapshot.details?.specialRequirements && <p className="text-sm"><b>{copy(lang, "Requisitos especiales", "Special requirements")}:</b> {finalOffer.snapshot.details.specialRequirements}</p>}</div>
           </div>
           <div className="grid gap-3 md:grid-cols-2">
             {presentation?.routeImage && <p className="text-xs leading-5 text-muted-foreground">{presentation.routeImageAttribution} · <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">Licencia de datos</a> · <a className="underline" href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer">Geoapify</a></p>}
             <div className="rounded-lg bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wider text-[#8d3f3a]">{copy(lang, "Términos revisados", "Reviewed terms")}</p><p className="mt-2 whitespace-pre-wrap text-sm">{finalOffer.snapshot.terms || "—"}</p><p className="mt-3 text-sm"><b>{copy(lang, "Exclusiones", "Exclusions")}:</b> {finalOffer.snapshot.exclusions || copy(lang, "Ninguna indicada", "None stated")}</p><p className="mt-2 text-sm"><b>{copy(lang, "Política", "Policy")}:</b> {finalOffer.snapshot.policyVersion || "—"}</p></div>
              <div className="rounded-lg bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wider text-[#8d3f3a]">{copy(lang, "Desglose", "Price breakdown")}</p><div className="mt-2 space-y-2 text-sm">
                {finalOffer.snapshot.ancillaryBreakdown && <><p className="flex justify-between"><span>{copy(lang, "Base del servicio", "Service base")}</span><b>{formatAmount(finalOffer.snapshot.ancillaryBreakdown.baseSubtotal, lang)} {finalOffer.currency}</b></p>
                  {(finalOffer.snapshot.ancillaryBreakdown.lines || []).map((line: any) => <div key={line.id} className="space-y-1">
                    <div className="flex justify-between gap-3"><span>{lang === "es" ? line.nameEs || line.name : line.name} × {line.quantity || 1}{(lang === "es" ? line.descriptionEs : line.description) && <span className="block text-xs text-muted-foreground">{lang === "es" ? line.descriptionEs : line.description}</span>}</span><b>{formatAmount(line.amount, lang)} {line.currency}</b></div>
                    {line.pricingMode === "percentage" && <p className="text-xs text-muted-foreground">{formatQuantity(line.percentageRate, lang)}% · {copy(lang, "base", "base")} {formatAmount(line.percentageBase, lang)} {line.currency}</p>}
                    {!!line.itemLines?.length && <div className="ml-3 space-y-1 border-l pl-3">{line.itemLines.map((entry: any) => <p key={entry.id} className="flex justify-between gap-3 text-xs text-muted-foreground"><span>{lang === "es" ? entry.nameEs || entry.name : entry.name} × {entry.quantity} · {formatAmount(entry.unitPrice, lang)} {line.currency} {copy(lang, "por unidad", "each")}</span><b>{formatAmount(entry.amount, lang)} {line.currency}</b></p>)}</div>}
                  </div>)}
                  <p className="flex justify-between border-t pt-2"><span>{copy(lang, "Base + adicionales", "Base + add-ons")}</span><b>{formatAmount(finiteQuantity(finalOffer.snapshot.ancillaryBreakdown.baseSubtotal) == null || finiteQuantity(finalOffer.snapshot.ancillaryBreakdown.addOnTotal) == null ? null : Number(finalOffer.snapshot.ancillaryBreakdown.baseSubtotal) + Number(finalOffer.snapshot.ancillaryBreakdown.addOnTotal), lang)} {finalOffer.currency}</b></p></>}
                <p className="flex justify-between"><span>{copy(lang, "Subtotal", "Subtotal")}</span><b>{formatAmount(finalOffer.snapshot.subtotal, lang)} {finalOffer.currency}</b></p><p className="flex justify-between"><span>{copy(lang, "Impuestos", "Taxes")}</span><b>{formatAmount(finalOffer.snapshot.taxes, lang)} {finalOffer.currency}</b></p><p className="flex justify-between"><span>{copy(lang, "Cargos", "Fees")}</span><b>{formatAmount(finalOffer.snapshot.fees, lang)} {finalOffer.currency}</b></p><p className="flex justify-between border-t pt-2 text-base"><span>{copy(lang, "Total", "Total")}</span><b>{formatAmount(finalOffer.amount, lang)} {finalOffer.currency}</b></p></div></div>
           </div>
            {offerPayable ? <div className="rounded-lg border border-[#d9c4bd] bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wider text-[#8d3f3a]">{copy(lang, "Pago", "Payment")}</p><p className="mt-2 text-sm">{finalOffer.paymentRequest?.instructions || "—"}</p>{finalOffer.paymentRequest?.hostedUrl && <a href={`/api/client/quotes/${quote.id}/final-offers/${finalOffer.id}/checkout?${workspaceQuery}`} className="mt-3 inline-flex items-center rounded-md bg-[#b85631] px-4 py-2 text-sm font-semibold text-white hover:bg-[#94452a]">{copy(lang, "Continuar al pago", "Continue to payment")}<ArrowLeft className="ml-2 h-4 w-4 rotate-180" /></a>}<a href={`/api/client/quotes/${quote.id}/final-offers/${finalOffer.id}/pdf?${workspaceQuery}`} target="_blank" rel="noreferrer" className="ml-3 inline-flex items-center rounded-md border border-[#d9c4bd] px-4 py-2 text-sm font-semibold text-[#351d3d]">{copy(lang, "Descargar PDF", "Download PDF")}</a></div> : <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">{copy(lang, "El pago no está disponible para esta oferta.", "Payment is not available for this offer.")}<a href={`/api/client/quotes/${quote.id}/final-offers/${finalOffer.id}/pdf?${workspaceQuery}`} target="_blank" rel="noreferrer" className="ml-3 underline">{copy(lang, "Descargar PDF", "Download PDF")}</a></div>}
            {isDispatch && canRespondToFinalOffer && [QUOTE_STAGE.SENT, QUOTE_STAGE.AWAITING_DECISION].includes(canonicalStage as any) && !quote.priceClientResponse && <div className="space-y-3 border-t border-[#ead9cf] pt-4">
             <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={finalTermsAccepted} onChange={event => setFinalTermsAccepted(event.target.checked)} className="mt-1" /><span>{copy(lang, `He revisado la oferta v${finalOffer.version}, su alcance, total, exclusiones y términos. Aceptar no confirma el servicio: se requiere pago verificado del 100%.`, `I reviewed offer v${finalOffer.version}, its scope, total, exclusions and terms. Acceptance does not confirm the service: 100% verified payment is required.`)}</span></label>
             <Button disabled={!finalTermsAccepted || isResponding || !!finalOffer.deadline && new Date(finalOffer.deadline) <= new Date()} onClick={() => respond("accepted")}>{isResponding ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}{copy(lang, "Aceptar oferta final", "Accept final offer")}</Button>
             <label htmlFor="final-offer-change-note" className="block text-sm font-medium">{copy(lang, "¿Necesitas un cambio? Cuéntanos qué debemos revisar.", "Need a change? Tell us what we should review.")}</label><textarea id="final-offer-change-note" value={changeNote} onChange={event => setChangeNote(event.target.value)} rows={2} maxLength={2000} className="w-full rounded-lg border border-[#d9c4bd] bg-white p-3 text-sm" />
             {actionError && <p role="alert" className="text-sm text-[#8d3f3a]">{actionError}</p>}
             <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!changeNote.trim() || isResponding} onClick={() => respond("change_requested")}>{copy(lang, "Solicitar un cambio", "Request a change")}</Button><Button variant="ghost" disabled={!changeNote.trim() || isResponding} onClick={() => respond("rejected")}>{copy(lang, "Rechazar con motivo", "Decline with reason")}</Button></div>
           </div>}
         </CardContent>
       </Card>}
       {isOfferVisible && <Card className="border-[#ee9c68] bg-[#fff4eb] shadow-sm"><CardHeader><CardTitle className="flex items-center gap-2 text-[#351d3d]"><DollarSign className="h-5 w-5 text-[#b85631]" />{copy(lang, "Propuesta de precio", "Price proposal")}</CardTitle></CardHeader><CardContent className="space-y-4"><div className="rounded-xl bg-[#351d3d] p-5 text-[#fff8f2]"><p className="text-sm text-[#f4cdb5]">{copy(lang, "Precio propuesto por tu equipo de operaciones", "Price proposed by your operations team")}</p><p className="mt-1 text-4xl font-semibold">{formatQuantity(activeOffer.amount, lang)} <span className="text-base font-normal text-[#f4cdb5]">{activeOffer.currency || "MXN"}</span></p>{activeOffer.note && <p className="mt-3 border-t border-white/20 pt-3 text-sm text-[#f7dfd1]">{activeOffer.note}</p>}</div>{canonicalStage === QUOTE_STAGE.SENT && <p className="text-sm text-muted-foreground">{copy(lang, "La propuesta fue enviada. Te avisaremos cuando esté lista para tu decisión.", "The proposal was sent. We will let you know when it is ready for your decision.")}</p>}{isPriceAwaiting && <><div><label htmlFor="change-note" className="text-sm font-medium">{copy(lang, "Nota para el equipo (obligatoria si solicitas cambios o rechazas)", "Note for the team (required when requesting changes or declining)")}</label><textarea id="change-note" value={changeNote} onChange={e => setChangeNote(e.target.value)} maxLength={2000} rows={3} className="mt-2 w-full rounded-lg border border-[#d9c4bd] bg-[#fffdfb] p-3 text-sm outline-none focus:ring-2 focus:ring-[#ee9c68]" placeholder={copy(lang, "¿Qué te gustaría revisar?", "What would you like us to review?")} /></div>{actionError && <p role="alert" className="text-sm font-medium text-[#8d3f3a]">{actionError}</p>}<div className="flex flex-col gap-2 sm:flex-row"><Button disabled={isResponding} onClick={() => respond("accepted")} className="bg-[#b85631] text-white hover:bg-[#94452a]">{isResponding ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle className="mr-2 h-4 w-4" />}{copy(lang, "Aceptar precio", "Accept price")}</Button><Button disabled={isResponding || !changeNote.trim()} variant="outline" onClick={() => respond("change_requested")}><Send className="mr-2 h-4 w-4" />{copy(lang, "Solicitar un cambio", "Request a change")}</Button><Button disabled={isResponding || !changeNote.trim()} variant="outline" onClick={() => respond("rejected")}><AlertCircle className="mr-2 h-4 w-4" />{copy(lang, "Rechazar propuesta", "Decline proposal")}</Button></div></>}</CardContent></Card>}
       {isPriceRejected && <Card className="border-[#d9c4bd] bg-[#f7f1ed]"><CardContent className="flex items-start gap-4 p-5"><AlertCircle className="mt-1 h-6 w-6 shrink-0 text-[#8d3f3a]" /><div><h2 className="text-lg text-[#351d3d]">{copy(lang, "Propuesta rechazada", "Proposal declined")}</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">{copy(lang, "Esta cotización se cerró porque rechazaste la propuesta de precio. Puedes contactar a soporte si deseas iniciar una nueva solicitud.", "This quote was closed because you declined the price proposal. Contact support if you would like to start a new request.")}</p></div></CardContent></Card>}

      {isAssignmentPending && <Card className="border-[#d9c4bd] bg-[#f7f1ed]"><CardContent className="flex items-start gap-4 p-5"><Clock className="mt-1 h-6 w-6 shrink-0 text-[#b85631]" /><div><h2 className="text-lg text-[#351d3d]">{copy(lang, "Estamos confirmando tu equipo", "We are confirming your moving team")}</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">{copy(lang, "Tu precio fue aceptado. Nuestro equipo está cerrando la disponibilidad; te mostraremos los datos del Mover cuando la asignación esté confirmada.", "Your price was accepted. Our team is finalizing availability; Mover details will appear once the assignment is confirmed.")}</p></div></CardContent></Card>}
      {isDispatch && status === "dispatch_planning" && <Card className="border-[#d9c4bd] bg-[#f7f1ed]"><CardContent className="flex items-start gap-4 p-5"><Clock className="mt-1 h-6 w-6 text-[#b85631]" /><p className="text-sm leading-6 text-[#644f59]">{copy(lang, "Precio aceptado. Estamos organizando la asignación y te avisaremos cuando esté confirmada.", "Price accepted. We are arranging the assignment and will let you know when it is confirmed.")}</p></CardContent></Card>}

      {isConfirmed && <Card className="border-[#a9c9b5] bg-[#f1f8f2]"><CardHeader><CardTitle className="flex items-center gap-2 text-[#28513b]"><CheckCircle className="h-5 w-5" />{copy(lang, "Servicio confirmado", "Service confirmed")}</CardTitle></CardHeader><CardContent className="grid gap-4 sm:grid-cols-2"><div><p className="text-xs font-semibold uppercase tracking-wider text-[#52745e]">{copy(lang, "Mover confirmado", "Confirmed Mover")}</p><p className="mt-1 font-semibold">{assignedPartner?.companyName || copy(lang, "Mover confirmado", "Confirmed Mover")}</p></div>{assignment && <><div><p className="text-xs font-semibold uppercase tracking-wider text-[#52745e]">{copy(lang, "Intervalo operativo (hora local del origen; no es cita de entrega)", "Operating interval (origin-local time; not a delivery appointment)")}</p><p className="mt-1 font-semibold">{intervalLabel(assignment.startsAt, assignment.endsAt, offerTimezone, lang)}</p></div><div><p className="text-xs font-semibold uppercase tracking-wider text-[#52745e]">{copy(lang, "Vehículos asignados", "Allocated vans")}</p><p className="mt-1 flex items-center gap-2 font-semibold"><Truck className="h-4 w-4" />{assignment.vehicleCount || assignment.vehicles?.length || 0}</p>{assignment.vehicles?.length ? <p className="mt-1 text-sm text-muted-foreground">{assignment.vehicles.map(v => [v.vehicle?.name, v.vehicle?.vehicleType, v.vehicle?.capacity].filter(Boolean).join(" · ")).join(", ")}</p> : null}</div></>}</CardContent></Card>}

       <StorageMoveContext quote={quote} lang={lang} compact />
        {hasCollectionData && <><PublicFeatureNotice feature="payments" /><Card className="border-[#ee9c68] bg-[#fff8f2]"><CardContent className="flex flex-wrap items-center justify-between gap-3 p-5"><div><p className="text-sm font-semibold text-[#351d3d]">{copy(lang, "Estado del pago", "Payment status")}</p><p className="mt-1 text-sm text-muted-foreground">{collection?.status || quote.collectionStatus || quote.collectionState || copy(lang, "Pendiente", "Pending")}</p></div>{(quote.paymentDeadline || collection?.deadline) && <div className="text-right"><p className="text-xs uppercase tracking-wider text-muted-foreground">{copy(lang, "Fecha límite", "Deadline")}</p><p className="mt-1 flex items-center gap-1 font-semibold text-[#8d3f3a]"><Clock className="h-4 w-4" />{format(new Date(quote.paymentDeadline || collection?.deadline || ""), "PPP p", { locale })}</p></div>}</CardContent></Card></>}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card><CardHeader><CardTitle className="flex items-center gap-2"><MapPin className="h-5 w-5 text-[#b85631]" />{copy(lang, "Ubicaciones", "Locations")}</CardTitle></CardHeader><CardContent className="space-y-4"><div><p className="text-sm text-muted-foreground">{copy(lang, "Origen", "Origin")}</p><p className="mt-1">{quote.fromAddress || "-"}</p></div><div><p className="text-sm text-muted-foreground">{copy(lang, "Destino", "Destination")}</p><p className="mt-1">{quote.toAddress || "-"}</p></div></CardContent></Card>
          <Card><CardHeader><CardTitle className="flex items-center gap-2"><Calendar className="h-5 w-5 text-[#b85631]" />{copy(lang, "Detalles de la mudanza", "Move details")}</CardTitle></CardHeader>
            <CardContent><div className="grid grid-cols-2 gap-4"><div><p className="text-sm text-muted-foreground">{copy(lang, "Días solicitados", "Requested days")}</p><p className="mt-1">{requestedDayLabel(quote, lang)}</p></div><div><p className="text-sm text-muted-foreground">{copy(lang, "Tamaño", "Size")}</p><p className="mt-1 flex items-center gap-2"><Home className="h-4 w-4" />{homeSizeLabels[quote.homeSize || ""]?.[lang] || quote.homeSize || "-"}</p></div></div>
              <div className="mt-4 border-t border-[#ead9cf] pt-3"><p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#8d3f3a]">{copy(lang, "Servicios adicionales solicitados", "Requested additional services")}</p><AncillarySelectionSummary quote={quote} isSpanish={lang === "es"} /><p className="mt-2 text-xs text-muted-foreground">{copy(lang, "La estimación base no incluye estos servicios.", "The base estimate excludes these services.")}</p></div>
              {quote.storageOption && quote.storageOption !== "none" && <p className="mt-3 text-sm"><b>{copy(lang, "Almacenaje (separado)", "Storage (separate)")}:</b> {quote.storageOption}</p>}
            </CardContent>
          </Card>
        </div>

      {!isDispatch && quote.bids?.length ? <Card><CardHeader><CardTitle className="flex items-center gap-2"><Gavel className="h-5 w-5" />{copy(lang, "Ofertas recibidas", "Offers received")} ({quote.bids.length})</CardTitle></CardHeader><CardContent><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{quote.bids.map(bid => <Card key={bid.id} className={bid.status === "selected" || bid.status === "accepted" ? "border-2 border-[#a9c9b5] bg-[#f1f8f2]" : ""}><CardContent className="p-4"><div className="flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#351d3d]/10">{bid.moverProfile.companyLogo ? <img src={bid.moverProfile.companyLogo} alt={bid.moverProfile.companyName} className="h-11 w-11 rounded-full object-cover" /> : <Building2 className="h-5 w-5 text-[#351d3d]" />}</div><div><h3 className="font-semibold">{bid.moverProfile.companyName}</h3><p className="text-xs text-muted-foreground">{[bid.moverProfile.city, bid.moverProfile.state].filter(Boolean).join(", ")}</p></div></div><p className="mt-4 rounded-lg bg-[#f9e0ce] p-3 text-center text-2xl font-semibold">{formatQuantity(bid.amount, lang)} <span className="text-xs">MXN</span></p>{bid.notes && <p className="mt-3 text-sm text-muted-foreground">{bid.notes}</p>}</CardContent></Card>)}</div></CardContent></Card> : null}

       {!finalOffer && !validSubmissionInventory(quote.inventoryItems) && <p role="status">{inventoryEstimateCopy[lang]}</p>}
       {quote.estimatedCost && validSubmissionInventory(quote.inventoryItems) && !isPriceAwaiting && <Card><CardContent className="flex items-center justify-between p-5"><div><p className="text-sm text-muted-foreground">{copy(lang, "Estimación", "Estimate")}{customAncillarySelections.length > 0 ? ` · ${copy(lang, "base, sin adicionales", "base, excluding add-ons")}` : ""}</p><p className="text-2xl font-semibold">{formatQuantity(quote.estimatedCost, lang)} – {formatQuantity(quote.estimatedCostHigh || quote.estimatedCost, lang)} <span className="text-sm font-normal">{quote.estimatedCurrency || "MXN"}</span></p></div><Info className="h-5 w-5 text-[#b85631]" /></CardContent></Card>}

      <InventoryEditor quoteId={quote.id} items={(quote.inventoryItems || []).map(item => ({ ...item, quoteId: quote.id }))} isLocked={!canAct || !!finalOffer || lockedStages.has(canonicalStage) || legacyLockedStatuses.has(status)} onItemsChange={() => refetch()} onRecalculate={() => refetch()} defaultCollapsed />
      {(lockedStages.has(canonicalStage) || legacyLockedStatuses.has(status)) && <Card className="border-[#e7c58f] bg-[#fff7e5]"><CardContent className="flex items-start gap-3 p-4 text-sm text-[#725421]"><Clock className="mt-0.5 h-5 w-5 shrink-0" /><p>{copy(lang, "El inventario está bloqueado porque tu solicitud ya entró en coordinación operativa. Así protegemos el precio y la asignación acordados. Si necesitas un cambio, contacta a soporte.", "Inventory is locked because your request is already in operational coordination. This protects the agreed price and assignment. Contact support if you need a change.")}</p></CardContent></Card>}

      {quote.workflowStatus === "completed" && <>{quote.userRating || ratingSubmitted ? <Card className="border-[#a9c9b5] bg-[#f1f8f2]"><CardContent className="flex flex-col items-center gap-3 p-6 text-center"><CheckCircle className="h-10 w-10 text-[#39734e]" /><h2>{copy(lang, "Gracias por tu calificación", "Thank you for your rating")}</h2>{quote.userRating && <StarRating rating={quote.userRating.starRating} size="md" showLabel />}</CardContent></Card> : canAct ? quote.assignedMover ? <RatingForm quoteId={quote.id} targetUserId={quote.assignedMover.userId} moverProfileId={quote.assignedMoverProfileId || undefined} direction="client_to_partner" companyName={quote.assignedMover.companyName} onSuccess={() => { setRatingSubmitted(true); refetch(); }} /> : <Card><CardContent className="flex items-center gap-3 p-5"><Star className="h-5 w-5 text-[#b85631]" /><p>{copy(lang, "La calificación estará disponible cuando se asigne un Mover.", "Rating will be available once a Mover is assigned.")}</p></CardContent></Card> : null}</>}
    </div>
  </DashboardLayout>;
}