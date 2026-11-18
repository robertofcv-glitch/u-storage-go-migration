import { PlatformSelect } from "@/components/ui/platform-select";
import { historicalCatchup, historicalCatchupWarning } from "@shared/historicalQuotation";
import { formatAmount, formatQuantity } from "@shared/numberPresentation";
import { useEffect, useRef, useState } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, CheckCircle2, ClipboardCheck, Download, ExternalLink, FileCheck2, Loader2, RefreshCw, Send, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { canonical, publicPaymentUrl } from "@shared/finalOffer";
import { ancillaryBreakdown } from "@shared/ancillaryServices";
import { reconcileInclusiveTotal, priceDateDraft } from "@shared/reviewPreparation";
import { QuotePaymentPreparation } from "./QuotePaymentPreparation";
import { FinalOfferPaymentOperations } from "./FinalOfferPaymentOperations";
import { QuotePaymentReconciliation } from "./QuotePaymentReconciliation";
import { QuotePaymentLinkRecords } from "./QuotePaymentLinkRecords";
import { QuoteAdministrativeAdvance } from "./QuoteAdministrativeAdvance";
import { FinalOfferDelivery, type DeliveryReadiness, type PaymentReadiness } from "./FinalOfferDelivery";
import { resolveLocalTime, localTimeCandidates, formatAppointment, type Disambiguation } from "@shared/cityTime";
import { AppointmentSummary } from "./AppointmentSummary";
import { isValidTimezone } from "@shared/timezone";
import type { GuidedStepId } from "./GuidedReviewSteps";
import { inferOriginCity, reviewDefaultCity } from "@shared/inferOriginCity";
import { getStorageMoveContext } from "@shared/storageMoveContext";
import { ReviewCallSummary } from "./ReviewCallSummary";
import { RouteAddressSummary } from "./RouteAddressSummary";
import { reviewRouteEndpoints } from "@shared/reviewRouteEndpoints";
import { ReviewDrivingMap } from "./ReviewDrivingMap";
import { CommercialActionGuidance, CommercialFieldError, type CommercialBlocker } from "./CommercialActionGuidance";
import { ReviewInventorySummary } from "./ReviewInventorySummary";
import { TruckSizeNotice } from "./TruckSizeNotice";
import type { ReviewInventorySource } from "@shared/reviewInventorySummary";
import { estimateStatusText, latestSavedEstimate, type EstimateRange, type EstimateApplicability, type EstimateMetrics } from "@shared/estimateEvidence";
import { UsgIcon } from "@/components/brand/UsgIcon";
import { RequestedScheduleContext } from "./RequestedScheduleContext";
import { ManualSourcingPanel, useManualSourcing, manualSourcingKey } from "./ManualSourcingPanel";
import { inventoryEstimateCopy, validSubmissionInventory } from "@shared/quoteSubmission";
import { utcToWallClockInput } from "@shared/timezone";
import { COMMERCIAL_POLICY, paymentPolicyText } from "@shared/quoteFinance";
import { savedPriceAgreement, savedReviewCompletion, manualAssignmentComplete, acceptedAssignmentComplete } from "@shared/reviewCompletion";

type Lang = "es" | "en";
type ReviewDetails = { originAccess: string; destinationAccess: string; agreedHours: string; specialRequirements: string };
type Checklist = Record<"inventory" | "route" | "timing" | "contact" | "scope" | "pricing", boolean>;
type FinalOffer = {
  id: string; version: number; amount: string; currency: string; deadline: string; snapshot: any;
  guided?: boolean; guidedCurrent?: boolean;
  paymentRequest?: { instructions?: string; hostedUrl?: string; linkVerification?: string; method?: string };
  paymentReadiness?: PaymentReadiness;
  acceptedAt?: string | null; supersededAt?: string | null; deliveryState?: string | null;
  deactivationEvidence?: string | null;
};
type ReviewPayload = {
  routeAddresses?: { fromAddress: string; toAddress: string; endpoints?: ReturnType<typeof reviewRouteEndpoints> };
  routeCities?: { classification?: "local" | "intercity" | "unresolved"; pickup: { cityId?: string; city?: string; timezone?: string; issue?: string }; destination: { cityId?: string; city?: string; timezone?: string; issue?: string } };
  availability?: "setup_required";
  readOnly?: boolean;
  sourcingRequired?: boolean;
   appointmentSetup?: { pickup?: { city: string; timezone: string }; destination?: { city: string; timezone: string }; needsReview: boolean; message?: string };
  delivery?: DeliveryReadiness;
  quoteReviewVersion: number; details: ReviewDetails; contactOutcome: string;
  checklist: Checklist; missing: string[]; calculated: boolean; offers: FinalOffer[];
  checkEvidence?: Partial<Record<keyof Checklist, {
    actorId?: string | null; actorName?: string | null; checkedAt?: string | null;
    reviewedAt?: string | null; reviewVersion?: number | null;
    [key: string]: unknown;
  }>>;
  preparationDraft?: Record<string, string | boolean | null> | null;
  standardDefaults?: {
    terms?: string | null; paymentInstructions?: string | null; policyVersion?: string | null;
  } | null;
  guidedPriceEvidence?: {
    id?: string | null; actorId?: string | null; actorName?: string | null; at?: string | null; fingerprints?: Record<string, unknown>; preparationHash?: string;
    reviewVersion?: number | null; appointmentInstant?: string | null;
    amount?: string | null; currency?: string | null;
  } | null;
  requestedSchedule?: {
    requestedDate?: string | null; requestedTime?: string | null;
    availabilityStart?: string | null; availabilityEnd?: string | null;
    preferredDates?: string[]; blockedDates?: string[]; timezone?: string | null; proposedLocal?: string | null;
  } | null;
  calculationState?: "fresh" | "stale" | "unknown";
  estimateInventoryEligible?: boolean;
  estimateApplicability?: EstimateApplicability;
  displayedEstimate?: (EstimateRange & { at: string | null; source: string; metrics?: EstimateMetrics }) | null;
  lastCalculation?: {
    at?: string;
    metrics?: EstimateMetrics | null;
    summary?: Record<string, unknown> | null;
    inputs?: Record<string, unknown> | null;
    result?: { low: number; high: number; currency: string; summary?: Record<string, unknown> | null; [key: string]: unknown };
  } | null;
  calculationHistory?: Array<{ id: string; createdAt: string; actorId: string | null; metadata: any }>;
  agreedPrice?: { amount: string | null; currency: string | null };
  estimateHistory?: {
    original: { low: string; high: string; currency: string } | null;
    previous: { low: string; high: string; currency: string } | null;
    current: { low: string; high: string; currency: string };
    staleChanges: string[];
  };
   ancillary?: { selected?: Array<{ id: string; identity: string; name: string; nameEs: string; pricingMode: "review" | "fixed" | "percentage" | "catalog"; currency: "MXN" | "USD"; fixedAmount: string | null; percentageRate?: string | null; items?: Array<{ id: string; name: string; nameEs: string; unitPrice: string | null; active: boolean }>; itemQuantities?: Record<string, number>; active?: boolean; unavailable?: boolean; reconfirmed?: boolean }>; fingerprint?: string };
};
type SourcingReadiness = {
  availability?: "setup_required";
  required?: boolean;
  issue?: string | null;
   route?: "manual" | "direct" | "bidding" | null;
  readiness?: string[];
  customerPrice?: { amount: string; currency: string } | null;
   current?: { id: string; status: string; method?: string; startsAt?: string; endsAt?: string; timezone?: string; confirmation?: { note?: string; confirmedAt?: string } | null } | null;
  canConfirmInternal?: boolean;
};

const tx = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;
const groups: Array<{ key: keyof Checklist; es: string; en: string }> = [
  { key: "inventory", es: "Inventario", en: "Inventory" },
  { key: "route", es: "Ruta y accesos", en: "Route & access" },
  { key: "timing", es: "Horario acordado", en: "Agreed timing" },
  { key: "contact", es: "Contacto confirmado", en: "Contact confirmed" },
  { key: "scope", es: "Alcance del servicio", en: "Service scope" },
  { key: "pricing", es: "Estimación confirmada", en: "Estimate confirmed" },
];
const blankDetails: ReviewDetails = { originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "" };
const money = (amount?: string, currency = "MXN") => `${formatAmount(amount)} ${currency}`;
const validDecimal = (value: string) => /^\d{1,8}(\.\d{1,2})?$/.test(value);
const readinessText = (lang: Lang, value: string) => {
  const labels: Record<string, [string, string]> = {
    missing_customer_price: ["Falta guardar el precio al cliente.", "Customer price is not saved."],
    missing_selection: ["Falta una selección de socio.", "Partner selection is missing."],
    partner_acceptance_pending: ["La respuesta del socio sigue pendiente.", "Partner response is pending."],
    direct_setup_disabled: ["La asignación directa no está configurada.", "Direct allocation setup is disabled."],
    expired: ["La propuesta del socio venció.", "Partner proposal has expired."],
    job_changed: ["El alcance del trabajo cambió; sourcing requiere revisión.", "The job scope changed; sourcing needs review."],
    partner_ineligible: ["El socio ya no es elegible.", "Partner is no longer eligible."],
    bid_changed: ["La propuesta de licitación cambió.", "The selected bid changed."],
    declined: ["La propuesta fue rechazada.", "The proposal was declined."],
    cancelled: ["La propuesta fue cancelada.", "The proposal was cancelled."],
    manual_confirmation_required: ["Falta la confirmación manual auditada; elegir Manual no autoriza enviar.", "Separate audited manual confirmation is required; choosing Manual does not authorize sending."],
    participation_setup_required: ["La participación del Mover no pudo verificarse; revisa Operaciones → Movers.", "Mover participation could not be verified; review Operations → Movers."],
    bidding_setup_disabled: ["Licitación no está habilitada.", "Bidding is not enabled."],
  };
  const label = labels[value];
  return label ? tx(lang, label[0], label[1]) : value.replaceAll("_", " ");
};

async function request<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method, credentials: "include",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw Object.assign(new Error(problem?.message || problem?.error || `Request failed (${response.status})`),
      { status: response.status, fields: problem?.fields });
  }
  return response.json();
}

type FinalQuoteReviewProps = {
  quoteId: string; lang: Lang; canPrepare: boolean; linkedService?: boolean; guidedStep?: GuidedStepId;
  inventoryContext?: ReviewInventorySource;
  blocker?: CommercialBlocker;
  preparationBlocker?: CommercialBlocker;
  contactEditsPending?: boolean;
  onOpenFinance?: () => void;
  onAdjustAddresses?: () => void;
  addressDisabled?: boolean;
  routeContext?: {
    fromAddress?: string | null; toAddress?: string | null;
    fromPlaceId?: string | null; toPlaceId?: string | null;
    fromBranchId?: string | null; toBranchId?: string | null;
    finalReview?: { endpointIdentities?: Record<string, string | null | undefined> } | null;
    serviceMode?: string | null; storageMoveType?: string | null; storageBranchId?: string | null;
    storageBranchBrand?: string | null; storageBranchName?: string | null; storageBranchAddress?: string | null;
    storageBranchGooglePlaceId?: string | null; storageBranchSnapshot?: unknown;
  };
};
export function FinalQuoteReview(props: FinalQuoteReviewProps) {
  return <QuoteReview key={props.quoteId} {...props} />;
}
function QuoteReview({ quoteId, lang, canPrepare, blocker, preparationBlocker, contactEditsPending = false, linkedService = false, guidedStep, inventoryContext, onOpenFinance, routeContext, onAdjustAddresses, addressDisabled }: FinalQuoteReviewProps) {
  const queryClient = useQueryClient();
  const manual = useManualSourcing(quoteId);
  const [scheduleDifferenceReason, setScheduleDifferenceReason] = useState("");
  const [scheduleDifferenceAcknowledged, setScheduleDifferenceAcknowledged] = useState(false);
  const reviewKey = [`/api/admin/quotes/${quoteId}/final-review`];
  const offersKey = [`/api/admin/quotes/${quoteId}/final-offers`];
  const reviewMutationKey = ["save-final-review", quoteId];
  const reviewWrites = useIsMutating({ mutationKey: reviewMutationKey });
  const calculationWrites = useIsMutating({ mutationKey: ["recalculate-review", quoteId] });
  const reviewSavePending = reviewWrites + calculationWrites > 0;
  const review = useQuery<ReviewPayload>({
    queryKey: reviewKey,
    queryFn: () => request(`/api/admin/quotes/${quoteId}/final-review`),
    enabled: !!quoteId,
  });
  const sourcing = useQuery<SourcingReadiness>({
    queryKey: [`/api/admin/quotes/${quoteId}/sourcing`],
    queryFn: () => request(`/api/admin/quotes/${quoteId}/sourcing`),
    enabled: !!quoteId,
  });
  const [details, setDetails] = useState<ReviewDetails>(blankDetails);
  const [contactOutcome, setContactOutcome] = useState("");
  const [validate, setValidate] = useState<Array<keyof Checklist>>([]);
  const [amount, setAmount] = useState("");
  const [guidedPriceReason, setGuidedPriceReason] = useState("");
  const [currency, setCurrency] = useState("MXN");
  const [terms, setTerms] = useState("");
  const [exclusions, setExclusions] = useState("");
  const [subtotal, setSubtotal] = useState("");
  const [baseSubtotal, setBaseSubtotal] = useState("");
  const [appliedAncillaryBase, setAppliedAncillaryBase] = useState<string | null>(null);
  const [taxes, setTaxes] = useState("");
  const [fees, setFees] = useState("");
  const [paymentInstructions, setPaymentInstructions] = useState("");
  const [paymentProvider, setPaymentProvider] = useState("existing");
  const [paymentAuthorization, setPaymentAuthorization] = useState("");
  const [hostedUrl, setHostedUrl] = useState("");
  const [paymentEditing, setPaymentEditing] = useState(false);
  const [linkVerification, setLinkVerification] = useState("");
  const [deadline, setDeadline] = useState("");
  const [deadlineOverrideReason, setDeadlineOverrideReason] = useState("");
  const [deadlineOverrideEvidence, setDeadlineOverrideEvidence] = useState("");
  const [agreedServiceStart, setAgreedServiceStart] = useState("");
  const [serviceTimezone, setServiceTimezone] = useState("");
  const [originCityId, setOriginCityId] = useState("");
  const [destinationCityId, setDestinationCityId] = useState("");
  const [serviceDisambiguation, setServiceDisambiguation] = useState("");
  const [deadlineDisambiguation, setDeadlineDisambiguation] = useState("");
  const cityQuery = useQuery<Array<{ id: string; name: string; nameEs?: string | null; timezone: string | null; isActive: boolean; state?: string | null; stateCode?: string | null; countryCode?: string | null }>>({
    queryKey: ["/api/scheduling/cities"],
    queryFn: async () => {
      const rows = await request("/api/scheduling/cities");
      if (!Array.isArray(rows)) throw new Error("City settings are unavailable. Retry or review Settings → Cities.");
      return rows.map(city => ({ ...city, isActive: city.isActive !== false }));
    }, enabled: canPrepare,
  });
  // Only the server's saved endpoint/configuration evidence can remove review.
  const localRoute = review.data?.routeCities?.classification === "local";
  const retainedCity = (endpoint: "pickup" | "destination", id: string) => {
    const saved = review.data?.routeCities?.[endpoint];
    return saved?.cityId && saved.cityId === id && !saved.issue
      ? { id, name: saved.city || "", timezone: saved.timezone || "", isActive: true } : undefined;
  };
  const originCity = (localRoute ? retainedCity("pickup", originCityId) : undefined) ||
    cityQuery.data?.find(city => city.id === originCityId) ||
    (!cityQuery.data ? retainedCity("pickup", originCityId) : undefined);
  const destinationCity = (localRoute ? retainedCity("destination", destinationCityId) : undefined) ||
    cityQuery.data?.find(city => city.id === destinationCityId) ||
    (!cityQuery.data ? retainedCity("destination", destinationCityId) : undefined);
  const storageContext = routeContext ? getStorageMoveContext(routeContext) : null;
  const expectedRouteEndpoints = routeContext ? reviewRouteEndpoints(routeContext) : undefined;
  const originRouteAddress = storageContext?.originBranch?.address ||
    (storageContext?.direction === "out_of_storage" ? storageContext.branch?.address : "") || routeContext?.fromAddress || "";
  const destinationRouteAddress = storageContext?.destinationBranch?.address ||
    (storageContext?.direction === "into_storage" ? storageContext.branch?.address : "") || routeContext?.toAddress || "";
  const routeContextKey = `${originRouteAddress}|${destinationRouteAddress}|${routeContext?.storageBranchId || ""}|${routeContext?.storageMoveType || ""}`;
  const previousRouteContext = useRef(routeContextKey);
  const ownAddressSaveVersion = useRef<number | null>(null);
  const [routeSavePendingVersion, setRouteSavePendingVersion] = useState<number | null>(null);
  useEffect(() => {
    const saved = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.quoteId === quoteId) {
        ownAddressSaveVersion.current = detail.version;
        setRouteSavePendingVersion(detail.version);
      }
    };
    document.addEventListener("review-addresses-saved", saved);
    return () => document.removeEventListener("review-addresses-saved", saved);
  }, [quoteId]);
  const inferenceCities = (cityQuery.data || []).filter(city => city.isActive &&
    typeof city.timezone === "string" && isValidTimezone(city.timezone));
  const reviewDefault = guidedStep === "route" && review.data && cityQuery.isSuccess
    ? reviewDefaultCity(cityQuery.data || []) : undefined;
  const inferredOriginCity = !originCityId && !review.data?.routeCities?.pickup.issue
    ? inferOriginCity(inferenceCities, originRouteAddress) || reviewDefault : undefined;
  const inferredDestinationCity = !destinationCityId && !review.data?.routeCities?.destination.issue
    ? inferOriginCity(inferenceCities, destinationRouteAddress) || reviewDefault : undefined;
  const [originCityExplicitlyReviewed, setOriginCityExplicitlyReviewed] = useState(false);
  const [destinationCityExplicitlyReviewed, setDestinationCityExplicitlyReviewed] = useState(false);
  useEffect(() => {
    if (previousRouteContext.current === routeContextKey) return;
    previousRouteContext.current = routeContextKey;
    setOriginCityExplicitlyReviewed(false);
    setDestinationCityExplicitlyReviewed(false);
  }, [routeContextKey]);
  const originCityReady = !!originCity?.isActive && isValidTimezone(originCity.timezone || "") &&
    (!review.data?.routeCities?.pickup.issue || originCityExplicitlyReviewed);
  const destinationCityReady = !!destinationCity?.isActive && isValidTimezone(destinationCity.timezone || "") &&
    (!review.data?.routeCities?.destination.issue || destinationCityExplicitlyReviewed);
  const routeCitiesReady = originCityReady && destinationCityReady;
  useEffect(() => {
    if (!originCityId && inferredOriginCity?.id) setOriginCityId(inferredOriginCity.id);
    if (!destinationCityId && inferredDestinationCity?.id) setDestinationCityId(inferredDestinationCity.id);
  }, [originCityId, destinationCityId, inferredOriginCity?.id, inferredDestinationCity?.id]);
  const originZone = originCity?.timezone || review.data?.appointmentSetup?.pickup?.timezone || "";
  const destinationZone = destinationCity?.timezone || review.data?.appointmentSetup?.destination?.timezone || "";
  const serviceCandidates = (() => {
    if (!agreedServiceStart || !isValidTimezone(serviceTimezone)) return [];
    try { return localTimeCandidates(agreedServiceStart, serviceTimezone); }
    catch { return []; }
  })();
  useEffect(() => {
    if (originZone && originZone !== serviceTimezone) setServiceTimezone(originZone);
  }, [originZone]);
  const [policyVersion, setPolicyVersion] = useState("");
  const [termsConfirmed, setTermsConfirmed] = useState(false);
  const [baseAmount, setBaseAmount] = useState("");
  const [maneuverAdjustment, setManeuverAdjustment] = useState("");
  const [maneuverReason, setManeuverReason] = useState("");
  const [maneuverEvidence, setManeuverEvidence] = useState("");
  const [deactivateEvidence, setDeactivateEvidence] = useState("");
  const [actionError, setActionError] = useState("");
  const [estimateConfirmationError, setEstimateConfirmationError] = useState("");
  const [serverFields, setServerFields] = useState<string[]>([]);
  const fieldTargets: Record<string, { id: string; label: string; step?: GuidedStepId }> = {
    amount: { id: guidedStep ? "guided-service-amount" : "final-offer-total", label: tx(lang, "Precio del servicio", "Service amount"), step: "price" },
    agreedServiceStart: { id: "guided-service-start", label: tx(lang, "Fecha y hora acordadas", "Agreed date and time"), step: "price" },
    "details.originAccess": { id: "route-origin-access", label: tx(lang, "Acceso en origen", "Origin access"), step: "route" },
    "details.destinationAccess": { id: "route-destination-access", label: tx(lang, "Acceso en destino", "Destination access"), step: "route" },
    "pricingAgreement.reason": { id: "guided-price-reason", label: tx(lang, "Justificación del precio", "Pricing explanation"), step: "price" },
    manualAgreementId: { id: "guided-step-allocation", label: tx(lang, "Asignación confirmada", "Assignment confirmed"), step: "allocation" },
    guidedAgreement: { id: "guided-step-price", label: tx(lang, "Acuerdo guardado", "Saved agreement"), step: "price" },
    deadlineOverrideReason: { id: "guided-validity-reason", label: tx(lang, "Excepción de vigencia", "Validity exception"), step: "price" },
    paymentAuthorization: { id: "guided-payment-authorization", label: tx(lang, "Autorización de pago", "Payment authorization"), step: "delivery" },
    hostedUrl: { id: "guided-payment-url", label: tx(lang, "Enlace de pago", "Payment link"), step: "delivery" },
    inventory: { id: "guided-step-inventory", label: tx(lang, "Inventario", "Inventory"), step: "inventory" },
    scope: { id: "guided-step-inventory", label: tx(lang, "Alcance", "Scope"), step: "inventory" },
    route: { id: "guided-step-route", label: tx(lang, "Direcciones", "Addresses"), step: "route" },
    contact: { id: "guided-step-contact", label: tx(lang, "Cliente", "Customer"), step: "contact" },
    timing: { id: "guided-step-price", label: tx(lang, "Horario", "Schedule"), step: "price" },
    pricing: { id: "guided-step-estimate", label: tx(lang, "Estimación", "Estimate"), step: "estimate" },
  };
  function handleActionError(cause: unknown) {
    const error = cause as Error & { status?: number; fields?: string[] };
    const known = error.status === 400 || error.status === 409 || error.status === 422 ? (error.fields || []).filter(field => !!fieldTargets[field]) : [];
    setServerFields(known);
    setActionError(error.status && error.status >= 500
      ? tx(lang, "El servicio no está disponible. Tus cambios se conservan. Verifica el estado antes de reintentar.", "The service is unavailable. Your edits are preserved. Verify the state before retrying.")
      : error.status === 403 || error.status === 401
      ? tx(lang, "La acción no está autorizada. Verifica tu acceso; tus cambios se conservan.", "The action is not authorized. Check your access; your edits are preserved.")
      : known.length
      ? error.message
      : error.status === 409
      ? tx(lang, "La evidencia o la versión ya no permite esta acción. Revisa los requisitos actuales; tus cambios se conservan.", "Current evidence or version no longer permits this action. Review the current requirements; your edits are preserved.")
       : error.message);
    if (known.length) {
      const target = fieldTargets[known[0]];
      document.dispatchEvent(new CustomEvent("commercial-reveal-step", { detail: { step: target.step, fieldId: target.id } }));
      requestAnimationFrame(() => document.getElementById(target.id)?.focus());
    }
  }
  const [, setVersionEpoch] = useState(0);
  const initializedVersion = useRef<number | null>(null);
  const savedVersion = useRef<number | null>(null);
  const savedDetails = useRef<ReviewDetails>(blankDetails);
  const savedContactOutcome = useRef("");
  const savedPreparationDraft = useRef<Record<string, string | boolean>>({});
  const guidedPreparationMode = guidedStep === "price" || guidedStep === "delivery";
  const guidedAncillaryItems = review.data?.ancillary?.selected || [];
  const guidedAncillaryBreakdown = (() => {
    if (!guidedAncillaryItems.length || !validDecimal(amount)) return null;
    try { return reconcileInclusiveTotal(amount, currency, guidedAncillaryItems as any); }
    catch { return null; }
  })();
  const guidedAddOnTotal = guidedAncillaryBreakdown ? Number(guidedAncillaryBreakdown.addOnTotal || 0) : 0;
  const guidedServiceAmount = guidedAncillaryBreakdown
    ? Number(guidedAncillaryBreakdown.serviceAmount)
    : !guidedAncillaryItems.length && validDecimal(amount) ? Number(amount) : NaN;
  const guidedTotal = validDecimal(amount) ? Number(amount) : NaN;
  const inventoryIneligible = review.data?.estimateInventoryEligible === false ||
    (inventoryContext?.inventoryItems !== undefined && !validSubmissionInventory(inventoryContext.inventoryItems));
  const applicableRange = inventoryIneligible ? null : review.data?.estimateApplicability
    ? review.data.estimateApplicability.range
    : review.data?.estimateHistory?.current ?? review.data?.lastCalculation?.result ?? null;
  const displayedRange = review.data?.displayedEstimate !== undefined ? review.data.displayedEstimate
    : latestSavedEstimate(review.data?.estimateHistory?.original,
      review.data?.lastCalculation?.result ? { ...review.data.lastCalculation, outcome: "succeeded" } : null,
      review.data?.estimateHistory?.current);
  const estimateLow = Number(applicableRange?.low);
  const estimateHigh = Number(applicableRange?.high);
  const estimateCurrency = applicableRange?.currency || "";
  const guidedComparable = Number.isFinite(guidedServiceAmount) && !!applicableRange &&
    currency.toUpperCase() === estimateCurrency.toUpperCase() &&
    Number.isFinite(estimateLow) && Number.isFinite(estimateHigh);
  const guidedOutsideRange = guidedComparable &&
    (guidedServiceAmount < estimateLow || guidedServiceAmount > estimateHigh);
  const completePreparationDraft = {
    ...(scheduleDifferenceReason || scheduleDifferenceAcknowledged ||
      review.data?.preparationDraft?.scheduleDifferenceAcknowledged !== undefined ||
      review.data?.preparationDraft?.scheduleDifferenceReason !== undefined
      ? { scheduleDifferenceReason, scheduleDifferenceAcknowledged } : {}),
    amount, currency, terms, exclusions, subtotal, baseSubtotal, taxes, fees, paymentInstructions, paymentProvider,
    paymentAuthorization, hostedUrl, linkVerification, deadline, deadlineOverrideReason,
    deadlineOverrideEvidence, agreedServiceStart, serviceTimezone, policyVersion, termsConfirmed,
    appliedAncillaryBase: appliedAncillaryBase ?? "", baseAmount, maneuverAdjustment,
    pricingReason: `${maneuverReason.trim()}${maneuverEvidence.trim() ? ` | Contact evidence: ${maneuverEvidence.trim()}` : ""}`,
    originCityId, destinationCityId, serviceDisambiguation, deadlineDisambiguation,
    ...(guidedPreparationMode ? {
      amount: validDecimal(amount) ? guidedTotal.toFixed(2) : "", subtotal: validDecimal(amount) ? guidedTotal.toFixed(2) : "",
      baseSubtotal: Number.isFinite(guidedServiceAmount) ? guidedServiceAmount.toFixed(2) : "",
      taxes: "0", fees: "0", baseAmount: Number.isFinite(guidedServiceAmount) ? guidedServiceAmount.toFixed(2) : "",
      maneuverAdjustment: "0", pricingReason: guidedPriceReason.trim(),
    } : {}),
  };
  const preparationDraft = guidedPreparationMode ? priceDateDraft(completePreparationDraft) : completePreparationDraft;
  // Suggested appointments, inferred cities and normalized totals are not user
  // edits. Preserve actual edits on a newer server version, not hydration defaults.
  const [hydratedPreparation, setHydratedPreparation] = useState<string | null>(null);
  const [hydrationEpoch, setHydrationEpoch] = useState(0);
  const preparationHydrationPending = useRef(false);
  const localPreparation = canonical(preparationDraft);
  // Only sections that actually expose preparation editors can own these
  // drafts. Late city/timezone hydration in Customer, Inventory or Estimate
  // must not manufacture a conflict after a sibling saves.
  const ownsPreparationEditor = !guidedStep || guidedPreparationMode ||
    guidedStep === "route" && (originCityExplicitlyReviewed || destinationCityExplicitlyReviewed);
  const preparationEdited = ownsPreparationEditor && hydratedPreparation !== null && localPreparation !== hydratedPreparation;
  // Guided hydration normalizes totals and supplies display defaults. Compare
  // edits against the hydrated form, not its differently shaped wire payload.
  const preparationDirty = guidedPreparationMode ? preparationEdited :
    canonical(preparationDraft) !== canonical(savedPreparationDraft.current);
  const reviewChangesDirty = JSON.stringify(details) !== JSON.stringify(savedDetails.current)
    || contactOutcome !== savedContactOutcome.current || validate.length > 0;
  const routeCityChanged = guidedStep === "route" &&
    (originCityId !== String(review.data?.preparationDraft?.originCityId || "") ||
      destinationCityId !== String(review.data?.preparationDraft?.destinationCityId || ""));
  const routeCityDraft = routeCityChanged ? {
    ...(review.data?.preparationDraft || {}), originCityId, destinationCityId, serviceTimezone,
  } : null;
  const versionConflict = !!review.data && savedVersion.current !== null && review.data.quoteReviewVersion !== savedVersion.current;
  // An independently saved address correction may advance the version while
  // access notes are being drafted. Rebase only if saved details did not change.
  useEffect(() => {
    if (guidedStep !== "route" || !review.data || !versionConflict ||
      ownAddressSaveVersion.current !== review.data.quoteReviewVersion ||
      JSON.stringify({ ...blankDetails, ...review.data.details }) !== JSON.stringify(savedDetails.current) ||
      details.agreedHours !== savedDetails.current.agreedHours ||
      details.specialRequirements !== savedDetails.current.specialRequirements) return;
    savedVersion.current = review.data.quoteReviewVersion;
    ownAddressSaveVersion.current = null;
    setOriginCityId(String(review.data.preparationDraft?.originCityId || review.data.routeCities?.pickup.cityId || ""));
    setDestinationCityId(String(review.data.preparationDraft?.destinationCityId || review.data.routeCities?.destination.cityId || ""));
    setVersionEpoch(epoch => epoch + 1);
  }, [review.data, guidedStep, versionConflict]);

  useEffect(() => {
    if (!preparationHydrationPending.current) return;
    preparationHydrationPending.current = false;
    setHydratedPreparation(localPreparation);
  }, [localPreparation, hydrationEpoch]);

  useEffect(() => {
    if (!review.data || review.data.availability === "setup_required") return;
    if (initializedVersion.current !== null &&
      (initializedVersion.current === review.data.quoteReviewVersion || preparationEdited || reviewChangesDirty)) return;
    preparationHydrationPending.current = true;
    setHydrationEpoch(epoch => epoch + 1);
    initializedVersion.current = review.data.quoteReviewVersion;
    savedVersion.current = review.data.quoteReviewVersion;
    setDetails({ ...blankDetails, ...review.data.details });
    savedDetails.current = { ...blankDetails, ...review.data.details };
    setContactOutcome(review.data.contactOutcome || "");
    savedContactOutcome.current = review.data.contactOutcome || "";
    const draft = review.data.preparationDraft || {};
    setScheduleDifferenceReason(String(draft.scheduleDifferenceReason || ""));
    setScheduleDifferenceAcknowledged(draft.scheduleDifferenceAcknowledged === true);
    const value = (key: string) => typeof draft[key] === "string" ? draft[key] as string : "";
    const standard = review.data.standardDefaults || {};
    setAmount(guidedPreparationMode
      ? value("amount")
      : value("amount") || value("baseSubtotal")); setCurrency(value("currency") ||
        review.data.estimateApplicability?.range?.currency || review.data.estimateHistory?.current?.currency || "MXN");
    setTerms(value("terms") || standard.terms || "");
    setExclusions(value("exclusions"));
    setSubtotal(value("subtotal")); setBaseSubtotal(value("baseSubtotal"));
    setTaxes(value("taxes")); setFees(value("fees"));
    if (!guidedPreparationMode) {
      setPaymentInstructions(value("paymentInstructions") || standard.paymentInstructions || "");
      setPaymentProvider(value("paymentProvider") || "existing");
      setPaymentAuthorization(value("paymentAuthorization")); setHostedUrl(value("hostedUrl")); setLinkVerification(value("linkVerification"));
    }
    setDeadline(value("deadline")); setDeadlineOverrideReason(value("deadlineOverrideReason"));
    setDeadlineOverrideEvidence(value("deadlineOverrideEvidence"));
    // Customer preferences and Mover intervals are reference evidence, not
    // appointments. Only an existing commercial draft may hydrate this editor.
    setAgreedServiceStart(value("agreedServiceStart"));
    setServiceTimezone(review.data.appointmentSetup?.pickup?.timezone || value("serviceTimezone") || review.data.requestedSchedule?.timezone || "");
    if (!originCityExplicitlyReviewed) setOriginCityId(value("originCityId") || review.data.routeCities?.pickup.cityId || "");
    if (!destinationCityExplicitlyReviewed) setDestinationCityId(value("destinationCityId") || review.data.routeCities?.destination.cityId || "");
    setServiceDisambiguation(value("serviceDisambiguation")); setDeadlineDisambiguation(value("deadlineDisambiguation"));
    setPolicyVersion(value("policyVersion") || standard.policyVersion || "");
    setTermsConfirmed(draft.termsConfirmed === true);
    setBaseAmount(value("baseAmount")); setManeuverAdjustment(value("maneuverAdjustment"));
    const pricingReason = value("pricingReason");
    setGuidedPriceReason(guidedPreparationMode ? pricingReason : "");
    const evidenceSeparator = " | Contact evidence: ";
    const evidenceIndex = pricingReason.indexOf(evidenceSeparator);
    setManeuverReason(evidenceIndex < 0 ? pricingReason : pricingReason.slice(0, evidenceIndex));
    setManeuverEvidence(evidenceIndex < 0 ? "" : pricingReason.slice(evidenceIndex + evidenceSeparator.length));
    setAppliedAncillaryBase(value("appliedAncillaryBase") || null);
    savedPreparationDraft.current = {
      amount: guidedPreparationMode ? value("amount") : value("amount") || value("baseSubtotal"), currency: value("currency") ||
        review.data.estimateApplicability?.range?.currency || review.data.estimateHistory?.current?.currency || "MXN", terms: value("terms") || standard.terms || "", exclusions: value("exclusions"),
      subtotal: value("subtotal"), baseSubtotal: value("baseSubtotal"), taxes: value("taxes"), fees: value("fees"),
      paymentInstructions: value("paymentInstructions") || standard.paymentInstructions || "", paymentAuthorization: value("paymentAuthorization"), paymentProvider: value("paymentProvider") || "existing",
      hostedUrl: value("hostedUrl"), linkVerification: value("linkVerification"), deadline: value("deadline"),
      deadlineOverrideReason: value("deadlineOverrideReason"), deadlineOverrideEvidence: value("deadlineOverrideEvidence"),
      agreedServiceStart: value("agreedServiceStart"), serviceTimezone: review.data.appointmentSetup?.pickup?.timezone || value("serviceTimezone"),
      originCityId: value("originCityId"), destinationCityId: value("destinationCityId"),
      serviceDisambiguation: value("serviceDisambiguation"), deadlineDisambiguation: value("deadlineDisambiguation"),
      policyVersion: value("policyVersion") || standard.policyVersion || "", termsConfirmed: draft.termsConfirmed === true,
      appliedAncillaryBase: value("appliedAncillaryBase"), baseAmount: value("baseAmount"),
      maneuverAdjustment: value("maneuverAdjustment"), pricingReason: value("pricingReason"),
      ...(draft.scheduleDifferenceAcknowledged !== undefined || draft.scheduleDifferenceReason !== undefined
        ? { scheduleDifferenceReason: String(draft.scheduleDifferenceReason || ""),
        scheduleDifferenceAcknowledged: draft.scheduleDifferenceAcknowledged === true } : {}),
    };
  }, [review.data, preparationEdited, reviewChangesDirty]);

  const refresh = async () => Promise.all([
    queryClient.invalidateQueries({ queryKey: manualSourcingKey(quoteId) }),
    queryClient.invalidateQueries({ queryKey: reviewKey }),
    queryClient.invalidateQueries({ queryKey: offersKey }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/administrative-progression`] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/sourcing`] }),
    queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes", quoteId, "sourcing"] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/sourcing/bidding`] }),
    queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes", quoteId, "sourcing", "bidding"] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/commercial`] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/dispatch/quotes/${quoteId}/detail`] }),
  ]);
  const saveReview = useMutation({
    mutationKey: reviewMutationKey,
    mutationFn: (mode: "save" | "withdraw" | undefined) => request(`/api/admin/quotes/${quoteId}/final-review`, "PATCH", mode === "withdraw" ? {
      expectedReviewVersion: savedVersion.current ?? review.data?.quoteReviewVersion ?? 0,
      withdraw: guidedStep,
    } : {
      expectedReviewVersion: savedVersion.current ?? review.data?.quoteReviewVersion ?? 0,
      details: mode !== "save" && guidedStep ? review.data?.details || blankDetails : details, validate,
      ...(!guidedStep && contactOutcome !== savedContactOutcome.current ? { contactOutcome } : {}),
      ...(guidedStep === "route" && routeCityDraft ? { preparationDraft: routeCityDraft } :
        !guidedStep || guidedStep === "price" ? { preparationDraft } : {}),
      ...(mode !== "save" && guidedStep && ["contact", "route", "inventory", "price"].includes(guidedStep) ? { guidedStep } : {}),
    }),
    onSuccess: async (result: any, mode) => {
      if (mode !== "withdraw" && guidedStep === "route" && routeCityDraft) {
        setOriginCityExplicitlyReviewed(false);
        setDestinationCityExplicitlyReviewed(false);
        setHydratedPreparation(localPreparation);
      }
      if (mode === "withdraw" || mode !== "save" && guidedStep && guidedStep !== "price") {
        // This exact authority-only command changed no editor data. Advance
        // only its own token, never a later version discovered by refetch.
        if (savedVersion.current !== null && result.quoteReviewVersion === savedVersion.current + 1)
          savedVersion.current = result.quoteReviewVersion;
        await refresh();
        if (!preparationEdited && !reviewChangesDirty)
          savedVersion.current = queryClient.getQueryData<ReviewPayload>(reviewKey)?.quoteReviewVersion ?? savedVersion.current;
        setVersionEpoch(epoch => epoch + 1);
        return;
      }
      setHydratedPreparation(localPreparation);
      if (!guidedStep || guidedStep === "price") savedPreparationDraft.current = { ...preparationDraft };
      else if (guidedStep === "route" && routeCityDraft) {
        savedPreparationDraft.current = { ...savedPreparationDraft.current, originCityId, destinationCityId, serviceTimezone };
      }
      savedDetails.current = { ...details };
      savedContactOutcome.current = contactOutcome;
      setValidate([]);
      await refresh();
      savedVersion.current = queryClient.getQueryData<ReviewPayload>(reviewKey)?.quoteReviewVersion ?? savedVersion.current;
      setVersionEpoch(epoch => epoch + 1);
    },
    onError: async error => { handleActionError(error); await refresh(); },
  });
  const [focusAppointment, setFocusAppointment] = useState(false);
  useEffect(() => {
    if (!focusAppointment || review.data?.guidedPriceEvidence || reviewSavePending) return;
    const input = document.getElementById("guided-service-start");
    if (input) { input.focus(); setFocusAppointment(false); }
  }, [focusAppointment, review.data?.guidedPriceEvidence, reviewSavePending]);
  const editAgreement = useMutation({
    mutationKey: reviewMutationKey,
    mutationFn: (_target?: "appointment") => request(`/api/admin/quotes/${quoteId}/final-review`, "PATCH", {
      agreementAction: "edit",
      expectedReviewVersion: savedVersion.current ?? review.data?.quoteReviewVersion ?? 0,
      details: review.data?.details || blankDetails,
      validate: [],
    }),
    onSuccess: async (_result, target) => {
      setActionError("");
      await refresh();
      savedVersion.current = queryClient.getQueryData<ReviewPayload>(reviewKey)?.quoteReviewVersion ?? savedVersion.current;
      setVersionEpoch(epoch => epoch + 1);
      if (target === "appointment") setFocusAppointment(true);
    },
    onError: error => { handleActionError(error); void review.refetch(); },
  });
  const recalculate = useMutation({
    mutationKey: ["recalculate-review", quoteId],
    mutationFn: () => request(`/api/admin/quotes/${quoteId}/review-workspace/recalculate`, "POST", {
      expectedReviewVersion: review.data?.quoteReviewVersion ?? 0,
    }),
    onSuccess: async () => {
      setActionError("");
      await refresh();
      // Saved-snapshot actions must not rebase an unrelated dirty editor onto
      // a newer token: its subsequent save still needs conflict recovery.
      if (!preparationEdited && !reviewChangesDirty)
        savedVersion.current = queryClient.getQueryData<ReviewPayload>(reviewKey)?.quoteReviewVersion ?? savedVersion.current;
      setVersionEpoch(epoch => epoch + 1);
    },
    onError: error => {
      handleActionError(error);
      // Calculation rejections name the actual saved-input/pricing correction.
      // Do not replace them with a generic instruction to confirm other steps.
      if ((error as Error & { status?: number }).status === 409)
        setActionError((error as Error).message);
      void refresh();
    },
  });
  // All mounted sections share this lock, including same-tick double clicks.
  function recalculateSaved() {
    if (queryClient.isMutating({ mutationKey: reviewMutationKey }) ||
        queryClient.isMutating({ mutationKey: ["recalculate-review", quoteId] })) return;
    recalculate.mutate();
  }
  const estimateConfirmation = useMutation({
    mutationKey: reviewMutationKey,
    mutationFn: (estimateConfirmed: boolean) => request(`/api/admin/quotes/${quoteId}/final-review`, "PATCH", {
      estimateConfirmed,
      expectedReviewVersion: review.data?.quoteReviewVersion ?? 0,
      details: review.data?.details || blankDetails,
      validate: [],
    }),
    onSuccess: async () => {
      setEstimateConfirmationError("");
      await refresh();
      if (!preparationEdited && !reviewChangesDirty)
        savedVersion.current = queryClient.getQueryData<ReviewPayload>(reviewKey)?.quoteReviewVersion ?? savedVersion.current;
    },
    onError: async error => {
      const failure = error as Error & { status?: number };
      setEstimateConfirmationError(failure.status === 409
        ? tx(lang, "La revisión cambió. Se está actualizando la confirmación vigente.", "The review changed. Refreshing the current confirmation.")
        : failure.status === 401 || failure.status === 403
          ? tx(lang, "No tienes autorización para confirmar esta estimación.", "You are not authorized to confirm this estimate.")
          : tx(lang, "No se pudo guardar la confirmación. Se actualizará el estado desde el servidor.", "Could not save the confirmation. The server state will be refreshed."));
      await review.refetch();
    },
  });
  const sectionConfirmation = useMutation({
    mutationKey: reviewMutationKey,
    mutationFn: ({ key, checked }: { key: keyof Checklist; checked: boolean }) =>
      request(`/api/admin/quotes/${quoteId}/final-review`, "PATCH", {
        expectedReviewVersion: review.data?.quoteReviewVersion ?? 0,
        ...(checked ? { details: review.data?.details || blankDetails, validate: [key] } : { withdraw: key }),
      }),
    onSuccess: async () => {
      setActionError("");
      await refresh();
      if (!preparationEdited && !reviewChangesDirty)
        savedVersion.current = queryClient.getQueryData<ReviewPayload>(reviewKey)?.quoteReviewVersion ?? savedVersion.current;
      setVersionEpoch(epoch => epoch + 1);
    },
    onError: error => { handleActionError(error); void refresh(); },
  });
  const createOffer = useMutation({
    mutationFn: () => {
      const saved = review.data?.preparationDraft || {};
      const guided = guidedPreparationMode;
      const savedText = (key: string, fallback: string) =>
        typeof saved[key] === "string" ? saved[key] as string : fallback;
      const savedLocal = savedText("agreedServiceStart", "");
      const savedZone = savedText("serviceTimezone", "");
      const savedServiceDisambiguation = savedText("serviceDisambiguation", "");
      const savedDeadline = savedText("deadline", "");
      const savedDeadlineDisambiguation = savedText("deadlineDisambiguation", "");
      return request(`/api/admin/quotes/${quoteId}/final-offers`, "POST", {
        expectedReviewVersion: review.data?.quoteReviewVersion ?? 0,
        ...(guided ? { guided: true } : {}),
        ...(guided && manual.data?.route === "manual" ? { manualAgreementId: review.data?.guidedPriceEvidence?.id } : {}),
        amount: guided ? savedText("amount", "") : amount,
        currency: guided ? savedText("currency", "MXN") : currency,
        terms: "", exclusions: "",
        subtotal: guided ? savedText("subtotal", "") : subtotal,
        baseSubtotal: guided ? savedText("baseSubtotal", "") : subtotal,
        taxes: guided ? savedText("taxes", "0") : taxes,
        fees: guided ? savedText("fees", "0") : fees,
        paymentInstructions: guided ? "" : paymentInstructions,
        paymentProvider: guided && paymentProvider === "toku" ? "existing" : paymentProvider,
        pricingAgreement: {
          baseAmount: guided ? savedText("baseAmount", "") : effectiveBaseAmount.toFixed(2),
          maneuverAdjustment: guided ? savedText("maneuverAdjustment", "0") : maneuverAdjustment || "0",
          reason: guided ? savedText("pricingReason", "") :
            `${maneuverReason.trim()} | Contact evidence: ${maneuverEvidence.trim()}`,
        },
        ...(paymentProvider !== "toku" && hostedUrl.trim() ? { hostedUrl: hostedUrl.trim() } : {}),
        ...(!guided && ancillaryItems.length ? { baseSubtotal: exactBaseSubtotal, addOnAmounts: {} } : {}),
        ...(!guided && paymentProvider !== "toku" && !hostedUrl.trim() && paymentInstructions.trim() && paymentAuthorization.trim() ? { paymentAuthorization } : {}),
        ...(!guided && paymentProvider !== "toku" && hostedUrl.trim() && linkVerification.trim() ? { linkVerification: linkVerification.trim() } : {}),
        ...(!guided || savedDeadline ? { deadline: resolveLocalTime(guided ? savedDeadline : deadline,
          guided ? savedZone : serviceTimezone,
          ((guided ? savedDeadlineDisambiguation : deadlineDisambiguation) || undefined) as Disambiguation | undefined).toISOString() } : {}),
        policyVersion: COMMERCIAL_POLICY.version,
        agreedServiceStart: resolveLocalTime(guided ? savedLocal : agreedServiceStart,
          guided ? savedZone : serviceTimezone,
          ((guided ? savedServiceDisambiguation : serviceDisambiguation) || undefined) as Disambiguation | undefined).toISOString(),
        serviceTimezone: guided ? savedZone : serviceTimezone,
        agreedServiceLocal: guided ? savedLocal : agreedServiceStart,
        deadlineLocal: guided ? savedDeadline : deadline,
        originCityId: guided ? savedText("originCityId", "") : originCityId,
        destinationCityId: guided ? savedText("destinationCityId", "") : destinationCityId,
        ...((guided ? savedServiceDisambiguation : serviceDisambiguation)
          ? { serviceDisambiguation: guided ? savedServiceDisambiguation : serviceDisambiguation } : {}),
        ...((guided ? savedDeadlineDisambiguation : deadlineDisambiguation)
          ? { deadlineDisambiguation: guided ? savedDeadlineDisambiguation : deadlineDisambiguation } : {}),
        ...((guided ? savedText("deadlineOverrideReason", "") : deadlineOverrideReason).trim() &&
          (guided ? savedText("deadlineOverrideEvidence", "") : deadlineOverrideEvidence).trim()
          ? { deadlineOverrideReason: (guided ? savedText("deadlineOverrideReason", "") : deadlineOverrideReason).trim(),
            deadlineOverrideEvidence: (guided ? savedText("deadlineOverrideEvidence", "") : deadlineOverrideEvidence).trim() }
          : {}),
      });
    },
    onSuccess: () => {
      setPaymentEditing(false);
      setDeadlineOverrideReason("");
      setDeadlineOverrideEvidence("");
      return refresh();
    },
    onError: async error => {
      handleActionError(error);
      if ((error as Error & { status?: number }).status === 409) await refresh();
    },
  });
  const deactivate = useMutation({
    mutationFn: (id: string) => request(`/api/admin/quotes/${quoteId}/final-offers/${id}/deactivate`, "POST", { evidence: deactivateEvidence.trim() }),
    onSuccess: () => { setDeactivateEvidence(""); return refresh(); },
    onError: handleActionError,
  });
  const reconcile = useMutation({
    mutationFn: (id: string) => request(`/api/admin/quotes/${quoteId}/final-offers/${id}/reconcile`, "POST", {}),
    onSuccess: refresh,
    onError: error => { handleActionError(error); void refresh(); },
  });
  const reopen = useMutation({
    mutationFn: () => request(`/api/admin/quotes/${quoteId}/reopen-inventory-revision`, "POST", {
      expectedReviewVersion: review.data?.quoteReviewVersion ?? 0,
      reason: tx(lang, "Reapertura controlada para preparar una nueva cotización final.", "Controlled reopen to prepare a new final quote."),
    }),
    onSuccess: refresh,
    onError: handleActionError,
  });

  const data = review.data;
  const calculationResult = data?.lastCalculation?.result as (Record<string, unknown> | undefined);
  const calculationSummary = data?.lastCalculation?.summary || calculationResult?.summary as Record<string, unknown> | undefined
    || data?.lastCalculation?.inputs || calculationResult || {};
  const calculationMetric = (...keys: string[]) => {
    const value = keys.map(key => calculationSummary[key]).find(candidate => candidate !== undefined && candidate !== null && candidate !== "");
    return value === undefined ? tx(lang, "Desconocido", "Unknown") : String(value);
  };
  const estimateMetrics = inventoryIneligible ? undefined : displayedRange?.metrics;
  const customerMetrics = [
    ...(estimateMetrics?.truckBreakdown?.length
      ? estimateMetrics.truckBreakdown.filter(item => typeof item?.name === "string" && item.name.trim() &&
          typeof item.count === "number" && Number.isFinite(item.count))
        .map(item => ({ icon: "truck" as const, text: `${formatQuantity(item.count, lang === "es" ? "es-MX" : "en-US")}× ${item.name}` }))
      : typeof estimateMetrics?.recommendedTruck === "string" && estimateMetrics.recommendedTruck.trim()
        ? [{ icon: "truck" as const, text: `${typeof estimateMetrics.truckCount === "number" ? `${formatQuantity(estimateMetrics.truckCount, lang === "es" ? "es-MX" : "en-US")}× ` : ""}${estimateMetrics.recommendedTruck}` }]
        : []),
    ...(typeof estimateMetrics?.includedMovers === "number" && Number.isFinite(estimateMetrics.includedMovers)
      ? [{ icon: "team" as const, text: `${formatQuantity(estimateMetrics.includedMovers, lang === "es" ? "es-MX" : "en-US")} ${tx(lang, "mudanceros incluidos", "included movers")}` }] : []),
    ...(typeof estimateMetrics?.estimatedHours === "number" && Number.isFinite(estimateMetrics.estimatedHours)
      ? [{ icon: "clock" as const, text: `${formatQuantity(estimateMetrics.estimatedHours, lang === "es" ? "es-MX" : "en-US")} ${tx(lang, "horas estimadas", "estimated hours")}` }] : []),
    ...(typeof estimateMetrics?.totalItemCount === "number" && Number.isFinite(estimateMetrics.totalItemCount)
      ? [{ icon: "checklist" as const, text: `${formatQuantity(estimateMetrics.totalItemCount, lang === "es" ? "es-MX" : "en-US")} ${tx(lang, "artículos", "items")}` }] : []),
    ...(typeof estimateMetrics?.totalWeightKg === "number" && Number.isFinite(estimateMetrics.totalWeightKg)
      ? [{ icon: "box" as const, text: `${formatQuantity(estimateMetrics.totalWeightKg, lang === "es" ? "es-MX" : "en-US")} kg` }] : []),
    ...(typeof estimateMetrics?.totalVolumeM3 === "number" && Number.isFinite(estimateMetrics.totalVolumeM3)
      ? [{ icon: "box" as const, text: `${formatQuantity(estimateMetrics.totalVolumeM3, lang === "es" ? "es-MX" : "en-US")} m³` }] : []),
  ];
  const offers = data?.offers || [];
  const ancillaryItems = data?.ancillary?.selected || [];
  const hasAncillaryItems = ancillaryItems.length > 0;
  const effectiveBaseAmount = Number(baseAmount || ((Number(maneuverAdjustment) || 0) === 0 ? baseSubtotal : "")) || 0;
  const exactBaseSubtotal = (Math.round((effectiveBaseAmount + (Number(maneuverAdjustment) || 0)) * 100) / 100).toFixed(2);
  const quantitySelections = Object.fromEntries(ancillaryItems.map(item => [item.id,
    Object.fromEntries(Object.entries(item.itemQuantities || {}).filter(([, quantity]) => Number.isInteger(quantity) && quantity > 0)),
  ]));
  const pricingBreakdown = (() => {
    if (!hasAncillaryItems || !validDecimal(exactBaseSubtotal)) return null;
    try { return ancillaryBreakdown(ancillaryItems as any, currency, exactBaseSubtotal, {}, quantitySelections); }
    catch { return null; }
  })();
  const proposedSubtotal = pricingBreakdown ? Number(pricingBreakdown.subtotal) : 0;
  const ancillaryPricingComplete = !hasAncillaryItems || !!pricingBreakdown;
  const ancillarySubtotalCurrent = !hasAncillaryItems || (!!pricingBreakdown && appliedAncillaryBase === exactBaseSubtotal && subtotal === pricingBreakdown.subtotal);
  const ancillaryCurrenciesMatch = ancillaryItems.every(item => item.currency === currency);
  const ancillaryUnavailableNeedsReconfirmation = ancillaryItems.some(item => item.unavailable || item.active === false);
  const currentOffer = [...offers].sort((left, right) => right.version - left.version).find(offer => !offer.supersededAt) || [...offers].sort((left, right) => right.version - left.version)[0];
  const savedGuidedDraft = data?.preparationDraft || {};
  const savedEvidence = data?.guidedPriceEvidence;
  const completed = savedReviewCompletion(data);
  const localMatchesSavedDraft = !preparationDirty && !reviewChangesDirty && !versionConflict;
  const guidedEvidenceCurrent = savedPriceAgreement(data);
  const currentGuidedEvidence = guidedEvidenceCurrent;
  const offerIsGuided = currentOffer?.guided === true || currentOffer?.snapshot?.taxInclusiveTotal != null;
  const activeOfferStale = !!currentOffer && (currentOffer.guidedCurrent === false || offerIsGuided && !currentGuidedEvidence);
  const offerSendable = !!currentOffer && !currentOffer.supersededAt && !activeOfferStale && currentGuidedEvidence;
  const unresolved = offers.some(offer => ["review", "sending"].includes((offer.deliveryState || "").toLowerCase()));
  const linkDeactivated = !!currentOffer?.deactivationEvidence;
  const externalLinkNeedsReconciliation = !!currentOffer && !currentOffer.supersededAt &&
    currentOffer.paymentRequest?.method !== "toku_bound" &&
    (currentOffer.paymentRequest?.method === "hosted_link" || !!currentOffer.paymentRequest?.hostedUrl) && !linkDeactivated;
  const externalReplacementBlocked = externalLinkNeedsReconciliation && (!offerSendable || paymentEditing);
  const requiredTotal = (Number(subtotal) || 0) + (Number(taxes) || 0) + (Number(fees) || 0);
  const totalMatches = amount !== "" && Math.abs(Number(amount) - requiredTotal) < 0.005;
  const accessTermsHint = tx(lang,
    "Notas opcionales: documenta los datos conocidos de piso, elevador, estacionamiento y restricciones. No impiden preparar ni enviar la cotización.",
    "Optional notes: record known floor, elevator, parking and entry details. They do not prevent preparing or sending the quote.");
  const allValidated = groups.every(group => data?.checklist?.[group.key]);
  const savedOriginCityId = String(data?.preparationDraft?.originCityId || "");
  const guidedOriginSaved = !!savedOriginCityId;
  const savedOriginCity = cityQuery.data?.find(city => city.id === savedOriginCityId);
  const guidedOriginReady = localRoute || guidedOriginSaved && !!savedOriginCity?.isActive &&
    isValidTimezone(savedOriginCity.timezone || "") && !data?.routeCities?.pickup.issue;
  const guidedEstimateReady = !inventoryIneligible && guidedOriginReady &&
    !data?.missing?.some(item => item === "inventory" || item.startsWith("route:"));
  const hasDeadlineOverride = !!deadlineOverrideReason.trim() || !!deadlineOverrideEvidence.trim();
  const deadlineOverrideComplete = !hasDeadlineOverride || (!!deadlineOverrideReason.trim() && !!deadlineOverrideEvidence.trim());
  const serviceTimezoneValid = (() => {
    try { new Intl.DateTimeFormat("en-US", { timeZone: serviceTimezone }).format(); return true; } catch { return false; }
  })();
  const guidedScheduleValid = !guidedPreparationMode || serviceCandidates.length === 1 ||
    (serviceCandidates.length > 1 && !!serviceDisambiguation);
  const adjustmentValid = maneuverAdjustment === "" || /^-?\d{1,8}(\.\d{1,2})?$/.test(maneuverAdjustment);
  const agreementEvidenceValid = guidedPreparationMode
    ? (!guidedOutsideRange || guidedPriceReason.trim().length >= 10)
    : maneuverReason.trim().length >= 10 && maneuverEvidence.trim().length >= 10;
  const agreementBaseValid = ((Number(maneuverAdjustment) || 0) === 0 ? (!baseAmount || validDecimal(baseAmount)) : validDecimal(baseAmount)) && effectiveBaseAmount >= 0;
  const sourcingRequired = data?.sourcingRequired === true || sourcing.data?.required === true;
  const agreementEditLocked = !canPrepare || !!data?.readOnly || linkedService || versionConflict ||
    reviewSavePending || review.isFetching || review.isError;
  const manualAuthorized = manual.isSuccess && manual.data.route === "manual" && !!manual.data.authority && !manual.data.blocker;
  const manualReviewed = manual.isSuccess && manualAssignmentComplete(manual.data);
  const manualPreparationReady = manualAuthorized || guidedPreparationMode && manualReviewed;
  const sourcingAccepted = manualPreparationReady || acceptedAssignmentComplete(sourcing.data);
  const sourcingBlocksOffer = !manualPreparationReady && (sourcing.data?.availability === "setup_required" ||
    sourcingRequired && (!sourcing.isSuccess || !sourcingAccepted || !!sourcing.data?.issue));
  const guidedTotalValid = Number.isFinite(guidedTotal) && guidedTotal > 0 && validDecimal(amount) &&
    !!applicableRange && currency === estimateCurrency &&
    ancillaryCurrenciesMatch && !ancillaryUnavailableNeedsReconfirmation && (!hasAncillaryItems || !!guidedAncillaryBreakdown);
  const canCreate = canPrepare && !data?.readOnly && !reviewSavePending && !contactEditsPending && !preparationBlocker && !linkedService && !sourcingBlocksOffer && data?.calculated && allValidated &&
    (!guidedPreparationMode || !externalReplacementBlocked) && !deactivate.isPending &&
    (guidedPreparationMode ? guidedTotalValid && guidedEvidenceCurrent : totalMatches) && !preparationDirty && !reviewChangesDirty && !versionConflict &&
    adjustmentValid && agreementEvidenceValid && agreementBaseValid && Number(exactBaseSubtotal) >= 0 &&
     (guidedPreparationMode || deadline) && agreedServiceStart && serviceTimezoneValid && guidedScheduleValid && originCityId && destinationCityId && isValidTimezone(destinationZone) && (guidedPreparationMode || deadlineOverrideComplete) && !unresolved && !offers.some(offer => offer.snapshot && offer.acceptedAt && !offer.supersededAt) &&
    (paymentProvider === "toku" || !hostedUrl.trim() || publicPaymentUrl(hostedUrl.trim())) &&
    (guidedPreparationMode || (paymentProvider === "toku" ? currency === "MXN" : hostedUrl.trim() ? true : !paymentInstructions.trim() || paymentAuthorization.trim().length >= 10)) &&
    ancillaryCurrenciesMatch &&
    !ancillaryUnavailableNeedsReconfirmation &&
     (guidedPreparationMode ? guidedTotalValid : hasAncillaryItems
       ? (validDecimal(exactBaseSubtotal) && !!pricingBreakdown && ancillarySubtotalCurrent)
       : (Math.abs((Number(subtotal) || 0) - Number(exactBaseSubtotal)) < 0.005));
  const commonBlockers: Array<CommercialBlocker | false> = [
    !canPrepare && (blocker || { message: tx(lang, "No tienes autorización vigente para esta acción. Verifica el acceso y el estado de la cotización.", "You do not have current authorization for this action. Check access and quote state.") }),
    versionConflict && { message: tx(lang, "La revisión cambió. Conserva tus cambios y verifica la versión actual antes de guardar.", "The review changed. Keep your edits and verify the current version before saving.") },
    linkedService && { message: tx(lang, "Existe un servicio vinculado. Resuelve los cambios con Operaciones.", "A linked service exists. Resolve changes with Operations.") },
    (reviewChangesDirty || preparationEdited) && { message: tx(lang, "Guarda los cambios antes de continuar.", "Save changes before continuing.") },
  ];
  const preparationBlockers: Array<CommercialBlocker | false> = [
    ...commonBlockers,
    guidedPreparationMode && externalReplacementBlocked && {
      message: tx(lang, "Registra la desactivación o conciliación del enlace anterior antes de preparar su reemplazo.",
        "Record deactivation or reconciliation of the previous link before preparing its replacement."),
      step: "delivery", fieldId: "external-link-reconciliation-evidence",
    },
    paymentProvider !== "toku" && !!hostedUrl.trim() && !publicPaymentUrl(hostedUrl.trim()) && {
      message: tx(lang, "Usa una URL HTTPS pública sin credenciales.", "Use a public HTTPS URL without credentials."),
      step: "delivery", fieldId: "guided-payment-url",
    },
    preparationBlocker || false,
    data?.readOnly === true && { message: tx(lang, "Preparación no disponible técnicamente: este entorno está en modo de solo lectura.", "Preparation is technically unavailable: this environment is read-only.") },
    (reviewSavePending || contactEditsPending) && { message: tx(lang, "Guarda los cambios pendientes antes de preparar.", "Save pending edits before preparing.") },
    ...groups.filter(group => !data?.checklist?.[group.key]).map(group => ({
      message: tx(lang, `Falta confirmar: ${group.es}.`, `Confirmation required: ${group.en}.`),
      step: ({ contact: "contact", route: "route", inventory: "inventory", scope: "inventory", pricing: "estimate", timing: "price" } as const)[group.key],
    })),
    !data?.calculated && { message: data?.estimateApplicability ? estimateStatusText(data.estimateApplicability, lang) : tx(lang, "Recalcula la estimación y confírmala en esta sección.", "Recalculate the estimate, then confirm it in this section."), step: "estimate" },
    sourcingBlocksOffer && { message: manual.isError || sourcing.isError
      ? tx(lang, "La asignación no pudo verificarse por un problema técnico. Abre Asignación y reintenta; no falta una aceptación conocida.", "Allocation could not be verified due to a technical problem. Open Allocation and retry; this is not a known missing acceptance.")
      : manual.data?.route === "manual"
      ? tx(lang, "Guarda la nota y marca Asignación confirmada. Si no se puede verificar el registro protegido, reintenta en Asignación.", "Save the note and check Assignment confirmed. If the protected record cannot be verified, retry in Allocation.")
      : tx(lang, "Revisa la asignación vigente y la aceptación del Mover.", "Review the current allocation and Mover acceptance."), step: "allocation" },
    (!originCityId || !destinationCityId || !isValidTimezone(destinationZone)) && { message: tx(lang, "Guarda las ciudades y sus zonas horarias.", "Save the cities and their timezones."), step: "route" },
    (!agreedServiceStart || !serviceTimezoneValid || !guidedScheduleValid) && { message: tx(lang, "Completa una fecha y hora válidas del servicio.", "Complete a valid service date and time."), step: "price", fieldId: "guided-service-start" },
    (guidedPreparationMode ? !guidedTotalValid : !totalMatches) && { message: tx(lang, "Revisa el importe, desglose y moneda.", "Review the amount, breakdown and currency."), step: "price", fieldId: "guided-service-amount" },
    (!adjustmentValid || !agreementEvidenceValid || !agreementBaseValid) && { message: tx(lang, "Completa la justificación del precio y su evidencia.", "Complete the pricing explanation and evidence."), step: "price", fieldId: "guided-price-reason" },
    !guidedPreparationMode && (paymentProvider === "toku" ? currency !== "MXN" : !hostedUrl.trim() && !!paymentInstructions.trim() && paymentAuthorization.trim().length < 10) && { message: tx(lang, "Verifica los datos del pago que se incluirá en esta cotización, o retíralos para proporcionarlo por separado.", "Verify this quotation's payment details, or remove them to provide payment separately."), step: "delivery", fieldId: "guided-payment-url" },
    (!guidedPreparationMode && (!deadline || !deadlineOverrideComplete)) && { message: tx(lang, "Completa la vigencia y la evidencia de excepción si corresponde.", "Complete the deadline and exception evidence when applicable.") },
    (!ancillaryCurrenciesMatch || ancillaryUnavailableNeedsReconfirmation || (!guidedPreparationMode && hasAncillaryItems && !ancillarySubtotalCurrent)) && { message: tx(lang, "Revisa y guarda adicionales, cantidades y moneda.", "Review and save add-ons, quantities and currency."), step: "inventory" },
    unresolved && { message: tx(lang, "El envío está pendiente o sin resolver. Concílialo; no vuelvas a enviar.", "Delivery is pending or unresolved. Reconcile it; do not resend.") },
    offers.some(offer => offer.snapshot && offer.acceptedAt && !offer.supersededAt) && { message: tx(lang, "Ya existe una oferta enviada vigente. Usa la revisión controlada.", "A current sent offer already exists. Use controlled revision.") },
    guidedPreparationMode && !guidedEvidenceCurrent && { message: tx(lang, "Confirma de nuevo el total y el horario guardados antes de preparar.", "Confirm the saved total and schedule again before preparation."), step: "price" },
  ];
  // Rehydrating an unchanged details object after a conflict is not a user edit:
  // keep the command's error visible while adopting authoritative server state.
  useEffect(() => { setActionError(""); setServerFields([]); }, [quoteId, guidedStep,
    details.originAccess, details.destinationAccess, details.agreedHours, details.specialRequirements,
    amount, guidedPriceReason, agreedServiceStart, originCityId, destinationCityId]);
  const updateDetails = (key: keyof ReviewDetails, value: string) => setDetails(current => ({ ...current, [key]: value }));
  const previewPdf = (offer: FinalOffer, client = false) => {
    const url = client
      ? `/api/client/quotes/${quoteId}/final-offers/${offer.id}/pdf`
      : `/api/admin/quotes/${quoteId}/final-offers/${offer.id}/pdf`;
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const lifecycle = (offer: FinalOffer) => {
    const state = (offer.deliveryState || "").toLowerCase();
    if (offer.supersededAt) return { label: tx(lang, "Sustituida", "Superseded"), color: "bg-slate-100 text-slate-700" };
    if (["review", "sending"].includes(state)) return { label: tx(lang, "Envío sin resolver", "Unresolved send"), color: "bg-amber-100 text-amber-900" };
    if (offer.acceptedAt || ["accepted", "provider_accepted"].includes(state)) return { label: tx(lang, "Aceptada por proveedor", "Provider accepted"), color: "bg-emerald-100 text-emerald-900" };
    if (state === "failed") return { label: tx(lang, "Envío rechazado · no aceptado", "Send rejected · not accepted"), color: "bg-amber-100 text-amber-900" };
    if (state && state !== "prepared") return { label: state, color: "bg-amber-100 text-amber-900" };
    return { label: tx(lang, "Preparada · no enviada", "Prepared · not sent"), color: "bg-[#eee6f0] text-[#4e2069]" };
  };

  if (review.isLoading) return <Card className="border-[#d9d0df] bg-white"><CardContent className="space-y-3 p-5"><div className="h-5 w-48 animate-pulse rounded bg-[#eee6f0]" /><div className="h-20 animate-pulse rounded-lg bg-[#f7f1f8]" /><div className="h-9 w-32 animate-pulse rounded bg-[#f7f1f8]" /></CardContent></Card>;
  if (review.isError) return <Card className="border-[#e6b4ac] bg-[#fff8f6]"><CardContent className="flex flex-wrap items-center justify-between gap-3 p-5"><p role="alert" className="text-sm text-[#8e352c]">{tx(lang, "No se pudo cargar la revisión final.", "Could not load final review.")} {(review.error as Error).message}</p><Button variant="outline" onClick={() => review.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{tx(lang, "Reintentar", "Retry")}</Button></CardContent></Card>;
  if (data?.availability === "setup_required") return <Card data-testid="final-review-setup-required" className="border-amber-200 bg-amber-50">
    <CardContent className="space-y-3 p-5">
      <p role="status" className="text-sm text-amber-950">{tx(lang,
        "La configuración de revisión comercial está incompleta. Las ofertas y los compromisos existentes no se pudieron verificar; esto no significa que no existan. Preparar, enviar y cobrar permanece deshabilitado.",
        "Commercial review setup is incomplete. Existing offers and commitments could not be verified; this does not mean none exist. Preparation, sending and payment actions remain disabled.")}</p>
      <Button variant="outline" onClick={() => review.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{tx(lang, "Verificar de nuevo", "Check again")}</Button>
    </CardContent>
  </Card>;
  if (!data) return <Card className="border-[#e6b4ac] bg-[#fff8f6]"><CardContent className="flex items-center justify-between gap-3 p-5"><p role="alert" className="text-sm text-[#8e352c]">{tx(lang, "La revisión final no devolvió datos verificables.", "Final review returned no verifiable data.")}</p><Button variant="outline" onClick={() => review.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{tx(lang, "Reintentar", "Retry")}</Button></CardContent></Card>;

  if (guidedStep) {
    const requestedSchedule = data.requestedSchedule;
    const requestedWindow = requestedSchedule?.availabilityStart || requestedSchedule?.availabilityEnd
      ? `${requestedSchedule.availabilityStart || "—"} – ${requestedSchedule.availabilityEnd || "—"}`
      : tx(lang, "Sin ventana indicada", "No availability window recorded");
    const requestedDates = requestedSchedule?.preferredDates?.length
      ? requestedSchedule.preferredDates.join(", ")
      : tx(lang, "Sin preferencias registradas", "No preferred dates recorded");
    const blockedDates = requestedSchedule?.blockedDates?.length
      ? requestedSchedule.blockedDates.join(", ")
      : tx(lang, "Ninguna registrada", "None recorded");
    const savedAppointmentDisplay = savedGuidedDraft.agreedServiceStart
      ? `${String(savedGuidedDraft.agreedServiceStart).replace("T", " ")} · ${String(savedGuidedDraft.serviceTimezone || "")}`
      : tx(lang, "Sin fecha y hora guardadas", "No saved appointment");
    const allocation = sourcing.data?.current;
    const allocationStart = allocation?.startsAt ? new Date(allocation.startsAt) : null;
    const allocationEnd = allocation?.endsAt ? new Date(allocation.endsAt) : null;
    const allocationWindowValid = !!allocationStart && !!allocationEnd &&
      Number.isFinite(+allocationStart) && Number.isFinite(+allocationEnd) && +allocationStart < +allocationEnd;
    const allocationMinuteExact = allocationWindowValid && allocationStart!.getUTCSeconds() === 0 &&
      allocationStart!.getUTCMilliseconds() === 0;
    const allocationSelectable = sourcing.isSuccess && !sourcing.data?.issue &&
      allocation?.status === "accepted" && allocationMinuteExact && (historicalCatchup.enabled || +allocationStart! > Date.now()) &&
      serviceTimezoneValid;
    const checkButton = (step: "contact" | "route" | "inventory", label: string, checked: boolean) => {
      const dirty = (step === "inventory" && details.specialRequirements !== savedDetails.current.specialRequirements) ||
        (step === "route" && (details.originAccess !== savedDetails.current.originAccess ||
          details.destinationAccess !== savedDetails.current.destinationAccess));
      const contactMissing = step === "contact" && data.missing?.includes("contact");
      const inventoryMissing = step === "inventory" && data.missing?.includes("inventory");
      const scopeMissing = step === "inventory" && data.missing?.some(item => item.startsWith("scope:"));
      const routeMissing = step === "route" && data.missing?.some(item => item.startsWith("route:"));
      const cityIncomplete = step === "route" && routeCityChanged && !routeCitiesReady;
      const cityUnavailable = step === "route" && (!localRoute && (cityQuery.isError || cityQuery.isPending) ||
        data.routeCities?.pickup.issue === "unavailable" || data.routeCities?.destination.issue === "unavailable");
      return <div className="space-y-2">
        {(dirty || step === "route" && routeCityChanged && routeCitiesReady &&
          (checked || originCityExplicitlyReviewed || destinationCityExplicitlyReviewed)) && <Button size="sm" variant="outline" disabled={!canPrepare || linkedService || data.readOnly || versionConflict || reviewSavePending || step === "route" && !cityQuery.isSuccess}
          onClick={() => { setActionError(""); saveReview.mutate("save"); }}>{tx(lang, "Guardar cambios", "Save changes")}</Button>}
        <p className="text-xs text-[#6d6075]">{checked
          ? tx(lang, "Confirmación guardada. Desmarca la casilla para retirarla; editar notas no confirma otros datos.", "Confirmation saved. Uncheck to withdraw it; editing notes does not confirm other information.")
          : step === "contact" && !dirty
          ? tx(lang, "Confirma los datos guardados si son correctos. Si falta algún dato, complétalo, revisa los cambios y actualiza antes de confirmar.", "Confirm the saved details if they are correct. If anything is missing, complete it, review the changes and update before confirming.")
          : step === "route" && !dirty
          ? tx(lang, "Revisa las direcciones y las ciudades disponibles; confirma sin editar si son correctas.", "Review the addresses and available cities; confirm without editing if they are correct.")
          : tx(lang, "Edita y guarda primero; después confirma los datos guardados.", "Edit and save first; then confirm the saved details.")}</p>
        {!checked && <div id={`confirmation-reason-${quoteId}-${step}`}><CommercialActionGuidance lang={lang} blockers={[
          !canPrepare && commonBlockers[0], versionConflict && commonBlockers[1],
          dirty && { message: tx(lang, "Guarda los cambios antes de confirmar.", "Save changes before confirming.") },
          saveReview.isPending && { message: tx(lang, "Guardado pendiente. Espera el resultado.", "Save pending. Wait for the result.") },
          contactMissing && { message: tx(lang, "Falta nombre, correo válido o teléfono guardado. Completa el contacto, pulsa Guardar cambios y confirma el guardado. Después valida Cliente.", "A saved name, valid email or phone is missing. Complete the contact, choose Save changes and confirm the save. Then validate Customer.") },
          step === "contact" && contactEditsPending && { message: tx(lang, "Guarda los cambios del cliente antes de confirmar Cliente.", "Save customer changes before confirming Customer."), step: "contact" },
          inventoryMissing && { message: tx(lang, "Guarda al menos un artículo con nombre y cantidad válida antes de confirmar el inventario.", "Save at least one named item with a valid quantity before confirming inventory.") },
          scopeMissing && { message: tx(lang, "Guarda los requisitos especiales o indica que no hay; resuelve cualquier adicional no disponible antes de confirmar.", "Save special requirements or explicitly state none; resolve any unavailable add-ons before confirming.") },
          routeMissing && { message: tx(lang, "Falta una dirección guardada. Usa Ajustar direcciones para completarla.", "A saved address is missing. Use Adjust addresses to complete it.") },
          cityUnavailable && { message: tx(lang, "No se pudo verificar la configuración de ciudades. Reintenta la carga; las direcciones no faltan.", "City configuration cannot be verified. Retry loading; this is not a missing address.") },
          cityIncomplete && { message: tx(lang, "Selecciona ambas ciudades activas con zona horaria válida.", "Select both active cities with valid timezones.") },
        ]} /></div>}
        {step === "inventory" && <ReviewInventorySummary quote={inventoryContext} lang={lang} />}
        {step === "inventory" && data.calculationState === "fresh" &&
          <TruckSizeNotice evidence={data.lastCalculation?.metrics?.sizeConstraint} lang={lang} testId="inventory-truck-size" />}
        <label data-testid={`guided-confirmation-${step}`} className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${checked ? "border-[#b6cbbd] bg-[#edf7f1] text-[#28513b]" : "border-[#d9d0df] bg-white text-[#4e2069]"}`}>
        <input type="checkbox" aria-label={label} aria-busy={saveReview.isPending}
          aria-describedby={!checked ? `confirmation-reason-${quoteId}-${step}` : undefined}
          checked={checked}
          disabled={!canPrepare || linkedService || data.readOnly || versionConflict || reviewSavePending ||
            !checked && (dirty || step === "contact" && contactEditsPending || !!contactMissing || !!inventoryMissing || !!scopeMissing || !!routeMissing || !!cityUnavailable || cityIncomplete)}
          onChange={event => {
            if (saveReview.isPending) return;
            setActionError(""); setValidate([]);
            saveReview.mutate(event.target.checked ? undefined : "withdraw");
          }} />
        {saveReview.isPending ? tx(lang, "Guardando confirmación…", "Saving confirmation…")
          : step === "inventory" && data.lastCalculation?.metrics?.sizeConstraint?.preliminary
            ? tx(lang, "Confirmo inventario y solución de transporte", "I confirm inventory and the transport solution")
            : label}
      </label></div>;
    };
    const guidanceError = actionError && <div role="alert" className="rounded-lg border border-[#e6b4ac] bg-[#fff3f0] p-3 text-sm text-[#8e352c]">{actionError}
      <CommercialActionGuidance lang={lang} blockers={serverFields.map(field => ({
        message: tx(lang, `Revisa ${fieldTargets[field].label}.`, `Check ${fieldTargets[field].label}.`),
        fieldId: fieldTargets[field].id, step: fieldTargets[field].step,
      }))} /></div>;
    return <div data-testid={`guided-review-content-${guidedStep}`} className="min-w-0 w-full space-y-4">
      {versionConflict && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <span>{tx(lang, "La revisión cambió en el servidor. Tus cambios locales se conservaron; recarga explícitamente para descartarlos y continuar con la versión vigente.", "The server review changed. Local edits are preserved; explicitly reload to discard them and continue with the current version.")}</span>
        <Button variant="outline" size="sm" onClick={() => window.location.reload()}>{tx(lang, "Descartar cambios", "Discard changes")}</Button>
      </div>}
      {guidanceError}
      {guidedStep === "contact" && <section className="space-y-3">
        <p className="text-xs text-[#6d6075]">{tx(lang, "Confirma los datos guardados. El comentario general de llamada se registra fuera de estos pasos.", "Confirm the saved details. Record the general call comment outside these steps.")}</p>
        {checkButton("contact", tx(lang, "Contacto confirmado", "Contact confirmed"), completed.contact)}
      </section>}
      {guidedStep === "route" && <section className="space-y-3">
        <RouteAddressSummary lang={lang}
          onAdjustAddresses={onAdjustAddresses} addressDisabled={addressDisabled}
          originWarehouse={data.routeAddresses?.endpoints?.from.branch?.name ||
            (data.routeAddresses?.endpoints?.from.branchId ? tx(lang, "Sucursal no disponible", "Branch unavailable") :
              data.routeAddresses?.endpoints?.from.unspecified ? tx(lang, "Sucursal no especificada", "Branch not specified") : null)}
          destinationWarehouse={data.routeAddresses?.endpoints?.to.branch?.name ||
            (data.routeAddresses?.endpoints?.to.branchId ? tx(lang, "Sucursal no disponible", "Branch unavailable") :
              data.routeAddresses?.endpoints?.to.unspecified ? tx(lang, "Sucursal no especificada", "Branch not specified") : null)}
          fromAddress={data.routeAddresses?.fromAddress || originRouteAddress || ""}
          toAddress={data.routeAddresses?.toAddress || destinationRouteAddress || ""}
          routeMap={<ReviewDrivingMap
            quoteId={quoteId}
            lang={lang}
            savedReviewReady={routeSavePendingVersion === null || data.quoteReviewVersion >= routeSavePendingVersion}
            fromAddress={data.routeAddresses?.fromAddress || ""}
            toAddress={data.routeAddresses?.toAddress || ""}
            endpoints={data.routeAddresses?.endpoints}
            originWarehouse={data.routeAddresses?.endpoints?.from.branch?.name}
            destinationWarehouse={data.routeAddresses?.endpoints?.to.branch?.name}
            {...(routeContext ? {
              expectedFromAddress: routeContext.fromAddress || "",
              expectedToAddress: routeContext.toAddress || "",
              expectedOriginBranchId: expectedRouteEndpoints?.from.branchId,
              expectedDestinationBranchId: expectedRouteEndpoints?.to.branchId,
              expectedOriginPlaceId: expectedRouteEndpoints?.from.placeId,
              expectedDestinationPlaceId: expectedRouteEndpoints?.to.placeId,
            } : {})}
          />}
          originAccess={details.originAccess} destinationAccess={details.destinationAccess}
          disabled={!canPrepare || versionConflict || saveReview.isPending}
          onAccessChange={updateDetails}
          onCancelAccess={() => setDetails(current => ({ ...current, originAccess: savedDetails.current.originAccess, destinationAccess: savedDetails.current.destinationAccess }))} />
        {routeCitiesReady && <p className="text-xs text-[#6d6075]">{originCity?.name} · {originZone} → {destinationCity?.name} · {destinationZone}</p>}
        {!localRoute && (originCityReady || destinationCityReady) && routeCityChanged && <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm">{tx(lang, "Las ciudades mostradas se guardarán al guardar o confirmar las direcciones. Ciudad de México es la opción predeterminada cuando falta una ciudad; no es evidencia derivada de la dirección.", "The displayed cities will be saved when you save or confirm the addresses. Mexico City is the default when a city is missing; it is not address-derived evidence.")}</p>
        </div>}
        {routeCitiesReady && (cityQuery.isError || data.routeCities?.pickup.issue === "unavailable" || data.routeCities?.destination.issue === "unavailable") &&
          <p role="alert" className="text-sm">{tx(lang, "No se pudo verificar la configuración de ciudades.", "City configuration could not be verified.")}
            <Button variant="link" onClick={() => { void review.refetch(); void cityQuery.refetch(); }}>{tx(lang, "Reintentar", "Retry")}</Button></p>}
        {!localRoute && (!routeCitiesReady || routeCityChanged || originCityExplicitlyReviewed || destinationCityExplicitlyReviewed) && <section className="grid gap-3 rounded-lg border border-[#d9d0df] bg-[#fbf9fb] p-3 sm:grid-cols-2">
          <p className="text-xs text-[#6d6075] sm:col-span-2">{tx(lang, "Las ciudades son necesarias para estimar y acordar horarios, no para volver a capturar direcciones.", "Cities are required for estimation and scheduling, not for re-entering addresses.")}</p>
          {(["origin", "destination"] as const).map(endpoint => {
            const issue = endpoint === "origin" ? data.routeCities?.pickup.issue : data.routeCities?.destination.issue;
            const city = endpoint === "origin" ? originCity : destinationCity;
            return (!city?.isActive || !isValidTimezone(city.timezone || "") || issue) && <p key={endpoint} className="text-xs sm:col-span-2">{tx(lang, endpoint === "origin" ? "Origen" : "Destino", endpoint === "origin" ? "Origin" : "Destination")}: {cityQuery.isError || issue === "unavailable"
              ? tx(lang, "No se pudo cargar la configuración. Reintenta.", "Configuration could not be loaded. Retry.")
              : issue === "conflicting" ? tx(lang, "La evidencia de ciudad es ambigua o contradictoria. Corrige la dirección o revisa Configuración → Ciudades.", "City evidence is ambiguous or conflicting. Correct the address or review Settings → Cities.")
              : issue === "invalid" ? tx(lang, "La ciudad guardada está inactiva o no es válida. Selecciona una ciudad vigente.", "The saved city is inactive or invalid. Select a current city.")
              : tx(lang, "Sin ciudad configurada inequívoca. Selecciona la ciudad correspondiente.", "No unambiguous configured city. Select the applicable city.")}</p>;
          })}
          {(!originCityReady || !data.preparationDraft?.originCityId || originCityExplicitlyReviewed) && <label className="text-sm">{tx(lang, "Ciudad de origen", "Origin city")}<PlatformSelect className="mt-1 block w-full rounded border p-2" disabled={!canPrepare || versionConflict || saveReview.isPending || !cityQuery.isSuccess} value={originCityId} onChange={event => {
            const city = cityQuery.data?.find(row => row.id === event.target.value);
            setOriginCityId(event.target.value); setServiceTimezone(city?.timezone || ""); setServiceDisambiguation(""); setOriginCityExplicitlyReviewed(true);
          }}><option value="">{tx(lang, "Seleccionar ciudad configurada", "Select configured city")}</option>{cityQuery.data?.filter(city => city.isActive && typeof city.timezone === "string" && isValidTimezone(city.timezone)).map(city => <option key={city.id} value={city.id}>{city.name} · {city.timezone}</option>)}</PlatformSelect></label>}
          {(!destinationCityReady || !data.preparationDraft?.destinationCityId || destinationCityExplicitlyReviewed) && <label className="text-sm">{tx(lang, "Ciudad de destino", "Destination city")}<PlatformSelect className="mt-1 block w-full rounded border p-2" disabled={!canPrepare || versionConflict || saveReview.isPending || !cityQuery.isSuccess} value={destinationCityId} onChange={event => { setDestinationCityId(event.target.value); setDestinationCityExplicitlyReviewed(true); }}><option value="">{tx(lang, "Seleccionar ciudad configurada", "Select configured city")}</option>{cityQuery.data?.filter(city => city.isActive && typeof city.timezone === "string" && isValidTimezone(city.timezone)).map(city => <option key={city.id} value={city.id}>{city.name} · {city.timezone}</option>)}</PlatformSelect></label>}
          {(cityQuery.isError || data.routeCities?.pickup.issue === "unavailable" || data.routeCities?.destination.issue === "unavailable") && <p role="alert" className="text-xs text-[#8e352c] sm:col-span-2">{tx(lang, "No se pudo cargar el catálogo de ciudades.", "City settings could not be loaded.")} <Button variant="link" onClick={() => { void cityQuery.refetch(); void review.refetch(); }}>{tx(lang, "Reintentar", "Retry")}</Button></p>}
        </section>}
        <p className="text-xs text-[#6d6075]">{accessTermsHint}</p>
        {checkButton("route", tx(lang, "Direcciones confirmadas", "Addresses confirmed"), completed.route)}
      </section>}
      {guidedStep === "inventory" && <section className="space-y-3">
        <div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Inventario y alcance revisados", "Inventory and scope reviewed")}</h3>
          <p className="text-sm text-[#514657]">{tx(lang, "La confirmación cubre la lista y los grupos de inventario y alcance. Guarda primero cualquier cambio de lista o adicional.", "This confirmation covers the list plus inventory and service-scope groups. Save any list or add-on changes first.")}</p></div>
        <div><Label>{tx(lang, "Requisitos especiales del alcance", "Special scope requirements")}</Label>
          <Textarea disabled={!canPrepare || versionConflict} value={details.specialRequirements} onChange={event => updateDetails("specialRequirements", event.target.value)} rows={2}
            placeholder={tx(lang, "Opcional: instrucciones especiales conocidas sobre artículos o servicios.", "Optional: known special instructions related to items or services.")} /></div>
        {checkButton("inventory", tx(lang, "Inventario confirmado", "Inventory confirmed"),
          completed.inventory)}
      </section>}
      {guidedStep === "estimate" && <section className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Último rango", "Latest range")}</h3>
            <p role="status" className="mt-1 text-xs text-[#6d6075]">{inventoryIneligible ? inventoryEstimateCopy[lang] : data.estimateApplicability ? estimateStatusText(data.estimateApplicability, lang) : data.calculationState === "fresh"
              ? tx(lang, "El cálculo corresponde al alcance guardado vigente.", "Calculation matches the current saved scope.")
              : tx(lang, "Recalcula después de guardar inventario, ruta y alcance.", "Recalculate after saving inventory, route, and scope.")}</p></div>
          <Badge variant="outline">{!inventoryIneligible && data.calculationState === "fresh" ? tx(lang, "Vigente", "Current") : tx(lang, "Pendiente", "Pending")}</Badge>
        </div>
        {inventoryIneligible && <p role="status">{inventoryEstimateCopy[lang]}</p>}
        <div className="space-y-2 rounded-lg bg-[#f7f1f8] p-4">
          <p className="text-xs text-[#6d6075]">{inventoryIneligible ? tx(lang, "Rango histórico · no aplicable al inventario actual", "Historical range · not applicable to current inventory") : tx(lang, "Último rango guardado", "Latest saved range")}</p>
           <p data-testid="applicable-estimate-range" className="text-lg font-semibold text-[#4e2069]">{displayedRange
             ? `${money(String(displayedRange.low), displayedRange.currency)} – ${money(String(displayedRange.high), displayedRange.currency)}`
            : tx(lang, "Sin rango disponible", "No range available")}</p>
          {customerMetrics.length > 0 && <div className="mt-2" data-testid="estimate-customer-metrics">
            <p className="mb-1.5 text-[11px] text-[#6d6075]">{tx(lang, "Orientativo; no es una reserva ni una asignación.", "Estimated guidance; not a reservation or assignment.")}</p>
            <ul className="flex flex-wrap gap-1.5">
              {customerMetrics.map((metric, index) => <li key={`${metric.icon}-${index}`} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#ded2e1] bg-white px-2.5 py-1 text-xs text-[#514657]">
                <UsgIcon name={metric.icon} size={15} className="text-[#4e2069]" /><span>{metric.text}</span>
              </li>)}
            </ul>
          </div>}
          {!inventoryIneligible && <TruckSizeNotice evidence={estimateMetrics?.sizeConstraint} lang={lang} testId="estimate-truck-size" />}
          {displayedRange?.at && <p data-testid="estimate-calculated-at" className="text-xs text-[#6d6075]">{tx(lang, "Calculado", "Calculated")}: {new Date(displayedRange.at).toLocaleString(lang)}</p>}
          <p className="text-xs text-[#6d6075]">{tx(lang, "No reserva recursos ni cambia una oferta ya enviada.", "This does not reserve resources or change an offer already sent.")}</p>
          <details><summary className="cursor-pointer text-xs">{tx(lang, "Historial y detalles", "History and details")}</summary>
            <div className="mt-2 space-y-2 text-xs">
              {([["original", tx(lang, "Original", "Original")], ["previous", tx(lang, "Anterior", "Previous")]] as const).map(([key, label]) =>
                <p key={key}>{label}: {data.estimateHistory?.[key] ? `${money(data.estimateHistory[key]!.low, data.estimateHistory[key]!.currency)} – ${money(data.estimateHistory[key]!.high, data.estimateHistory[key]!.currency)}` : tx(lang, "Sin evidencia", "No evidence")}</p>)}
              <p>{tx(lang, "Camiones", "Trucks")}: {calculationMetric("truckCount")} · {tx(lang, "Cargadores", "Loaders")}: {calculationMetric("loaders")} · {tx(lang, "Horas", "Hours")}: {calculationMetric("hours")}</p>
              {data.calculationHistory?.map(entry => <p key={entry.id}>{new Date(entry.createdAt).toLocaleString(lang)} · {entry.metadata?.outcome || "—"}</p>)}
            </div>
          </details>
        </div>
        {!!recalculate.error && /pricing/i.test((recalculate.error as Error).message) && <a
          href="/admin/dashboard/pricing" target="_blank" rel="noopener noreferrer" className="text-sm underline">
          {tx(lang, "Revisar tarifas", "Review pricing")}</a>}
        <div className="rounded-lg border border-[#d9d0df] bg-[#fbf9fb] p-3">
          <label className="flex cursor-pointer items-start gap-3 text-sm font-medium text-[#24152e]">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#4e2069]"
              aria-label={tx(lang, "Estimación confirmada", "Estimate confirmed")}
              checked={!inventoryIneligible && data.checklist?.pricing === true}
              disabled={inventoryIneligible || !canPrepare || linkedService || data.readOnly ||
                recalculate.isPending || reviewSavePending || review.isFetching || review.isError ||
                !data.checklist?.pricing && (!data.calculated || !data.estimateApplicability?.range) || estimateConfirmation.isPending}
              onChange={event => {
                setEstimateConfirmationError("");
                estimateConfirmation.mutate(event.currentTarget.checked);
              }} />
            <span>{tx(lang, "Estimación confirmada", "Estimate confirmed")}
              <span className="mt-1 block text-xs font-normal text-[#6d6075]">{tx(lang, "Confirma que revisaste el rango aplicable. Recalcular por sí solo no confirma esta sección.", "Confirm that you reviewed the applicable range. Recalculation alone does not confirm this section.")}</span>
            </span>
          </label>
          {estimateConfirmation.isPending && <p className="mt-2 text-xs text-[#6d6075]" role="status">{tx(lang, "Guardando confirmación…", "Saving confirmation…")}</p>}
          {estimateConfirmationError && <p className="mt-2 text-xs text-[#8e352c]" role="alert">{estimateConfirmationError} <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => { setEstimateConfirmationError(""); void review.refetch(); }}>{tx(lang, "Actualizar estado", "Refresh state")}</Button></p>}
        </div>
        <p className="text-xs text-[#6d6075]">{tx(lang, "Recalcular y confirmar usan los datos guardados. Los cambios locales sin guardar se conservan y no se incluyen.", "Recalculation and confirmation use saved information. Unsaved local edits are preserved and are not included.")}</p>
        <CommercialActionGuidance lang={lang} blockers={[
          !canPrepare && commonBlockers[0],
          data.missing?.includes("inventory") && { message: tx(lang, "Guarda un inventario válido antes de recalcular.", "Save valid inventory before recalculating."), step: "inventory" },
          data.missing?.some(item => item.startsWith("route:")) && { message: tx(lang, "Guarda las direcciones antes de recalcular.", "Save addresses before recalculating."), step: "route" },
          !guidedOriginReady && { message: !guidedOriginSaved && originCityReady
            ? tx(lang, "La ciudad de origen aún no está guardada. Confirma las direcciones en Ruta y bodega.", "The origin city is not yet saved. Confirm the addresses in Route & storage.")
            : tx(lang, "Revisa la ciudad de origen: debe estar guardada, activa y tener una zona horaria válida.", "Review the origin city: it must be saved, active and have a valid timezone."), step: "route" },
          recalculate.isPending && { message: tx(lang, "Cálculo pendiente. Espera el resultado.", "Calculation pending. Wait for the result.") },
        ]} />
        <Button disabled={!canPrepare || linkedService || data.readOnly || estimateConfirmation.isPending || reviewSavePending || review.isFetching || review.isError || recalculate.isPending || !guidedEstimateReady}
          onClick={recalculateSaved}>{recalculate.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{tx(lang, "Recalcular rango", "Recalculate range")}</Button>
        {!guidedEstimateReady && <p role="status" className="text-xs text-amber-900">{!guidedOriginReady
          ? tx(lang, "Guarda una ciudad de origen configurada en Ruta y bodega antes de recalcular.", "Save a configured origin city in Route & storage before recalculating.")
          : tx(lang, "Guarda direcciones e inventario válidos antes de calcular; no es necesario confirmar otras secciones.", "Save valid addresses and inventory before calculating; other section approvals are not required.")}</p>}
      </section>}
      {guidedStep === "price" && <section className="space-y-4" data-testid="price-date-only">
        <header><h3 className="font-semibold text-[#24152e]">{tx(lang, "Fecha y hora", "Date and time")}</h3>
          <p className="text-xs text-[#6d6075]">{tx(lang, "Consulta la solicitud y confirma una cita exacta en la hora local del origen.", "Review the request and confirm an exact appointment in the origin's local time.")}</p></header>
        <RequestedScheduleContext schedule={requestedSchedule} lang={lang} />
        {sourcing.isError && <p role="status" className="text-sm text-amber-900">{tx(lang, "No se pudo verificar la propuesta de asignación. No se cambió la cita.", "The allocation proposal could not be verified. The appointment was not changed.")} <Button variant="outline" size="sm" onClick={() => void sourcing.refetch()}>{tx(lang, "Reintentar", "Retry")}</Button></p>}
        {allocation && <aside className="space-y-2 rounded-lg border border-dashed border-[#d9d0df] p-3 text-sm" data-testid="allocation-schedule-reference">
          <h4 className="font-semibold">{tx(lang, "Intervalo propuesto al Mover · no es cita final", "Proposed Mover interval · not a final appointment")}</h4>
          <p>{allocationWindowValid
            ? `${formatAppointment(allocation!.startsAt!, { timezone: serviceTimezoneValid ? serviceTimezone : allocation!.timezone }, lang)} – ${formatAppointment(allocation!.endsAt!, { timezone: serviceTimezoneValid ? serviceTimezone : allocation!.timezone }, lang)}`
            : tx(lang, "Intervalo exacto no disponible", "Exact interval unavailable")}</p>
          <p className="text-xs">{allocationSelectable
            ? tx(lang, "Términos aceptados. Puedes seleccionar su inicio y confirmar después el acuerdo exacto.", "Terms accepted. You may select its start and then confirm the exact agreement.")
            : tx(lang, "Propuesta pendiente, no vigente o sin verificar; no se usa para completar la cita.", "Proposal pending, no longer current or unverified; it is not used to fill the appointment.")}</p>
          {sourcing.data?.issue && <p className="text-xs text-amber-900">{readinessText(lang, sourcing.data.issue)}</p>}
          {allocationWindowValid && !allocationMinuteExact && <p className="text-xs text-amber-900">{tx(lang, "El inicio contiene segundos; selecciona una hora final explícita con precisión de minutos dentro del intervalo.", "The start includes seconds; explicitly select a final minute-precision time within the interval.")}</p>}
          {!data.guidedPriceEvidence && <Button type="button" variant="outline" size="sm"
            disabled={!allocationSelectable || !canPrepare || data.readOnly || versionConflict || saveReview.isPending}
            onClick={() => {
              if (!allocationSelectable) return;
              const local = utcToWallClockInput(allocation!.startsAt!, serviceTimezone);
              const candidates = localTimeCandidates(local, serviceTimezone);
              setAgreedServiceStart(local);
              setServiceDisambiguation(candidates.length > 1
                ? +candidates[0] === +allocationStart! ? "earlier" : "later" : "");
            }}>{tx(lang, "Usar inicio propuesto", "Use proposed start")}</Button>}
        </aside>}
        <section aria-label={tx(lang, "Fecha y hora final", "Final date and time")} data-testid="final-appointment-box" className="space-y-3 rounded-xl border-2 border-[#4e2069]/40 border-l-[6px] bg-white p-4">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold text-[#24152e]">{tx(lang, "Fecha y hora final", "Final date and time")}</h4>
            <Badge variant="outline">{guidedEvidenceCurrent ? tx(lang, "Confirmada", "Confirmed") : data.guidedPriceEvidence ? tx(lang, "Requiere revisión", "Needs review") : tx(lang, "Borrador · sin confirmar", "Draft · unconfirmed")}</Badge>
          </header>
          {data.guidedPriceEvidence && sourcing.data?.route === "manual" && <div className="space-y-2"><Button
            type="button" variant="outline" size="sm" disabled={agreementEditLocked}
            aria-controls="guided-service-start"
            onClick={() => { setActionError(""); editAgreement.mutate("appointment"); }}>
            {editAgreement.isPending && editAgreement.variables === "appointment"
              ? tx(lang, "Abriendo edición…", "Opening edit…") : tx(lang, "Editar fecha", "Edit date")}
          </Button><p className="text-xs text-[#6d6075]">{tx(lang,
            "Editar fecha abre el acuerdo completo y requiere confirmar de nuevo fecha, hora y precio. No actualiza las cotizaciones ya preparadas.",
            "Editing the date opens the whole agreement and requires reconfirming date, time and price. Previously prepared quotations are not updated.")}</p></div>}
          {editAgreement.variables === "appointment" && editAgreement.isPending &&
            <p role="status" className="text-sm">{tx(lang, "Abriendo el acuerdo guardado; la fecha y el precio se conservan.", "Opening the saved agreement; date and price are retained.")}</p>}
          {editAgreement.variables === "appointment" && editAgreement.isError && actionError &&
            <p role="alert" className="text-sm text-[#8e352c]">{actionError}</p>}
          {data.guidedPriceEvidence ? <p className="text-sm font-semibold">{savedAppointmentDisplay}</p> : <fieldset className="space-y-3" disabled={agreementEditLocked}>
            {!routeCitiesReady ? <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{tx(lang, "Vuelve a Ruta y bodega para resolver y guardar las ciudades antes de acordar fecha y hora.", "Return to Route & storage to resolve and save the cities before agreeing date and time.")}</p> : <p className="text-xs text-[#6d6075]">
              {originCity?.name || review.data.appointmentSetup?.pickup?.city} · {serviceTimezone} {destinationZone !== serviceTimezone ? `→ ${destinationCity?.name || review.data.appointmentSetup?.destination?.city} · ${destinationZone}` : ""}</p>}
            <div><Label htmlFor="guided-service-start">{tx(lang, "Fecha y hora acordadas · hora local del origen", "Agreed date and time · origin local time")}</Label>
              <Input id="guided-service-start" aria-invalid={!agreedServiceStart || serviceTimezoneValid && !guidedScheduleValid} aria-describedby="guided-service-start-error" type="datetime-local" value={agreedServiceStart} disabled={agreementEditLocked} onChange={event => { setAgreedServiceStart(event.target.value); setServiceDisambiguation(""); }} /><CommercialFieldError id="guided-service-start-error" message={!agreedServiceStart ? tx(lang, "Selecciona la fecha y hora acordadas.", "Select the agreed date and time.") : undefined} /></div>
            <p className="text-xs text-[#6d6075]">{tx(lang, "Seleccionar no confirma la cita. Confirma fecha, hora y precio juntos con Confirmar acuerdo.", "Selecting does not confirm the appointment. Confirm date, time and price together with Confirm agreement.")}</p>
            {manual.data?.route === "manual" && <div className="space-y-2 rounded-lg border border-amber-300 p-3 text-sm">
              <p>{historicalCatchup.enabled ? historicalCatchupWarning[lang] : tx(lang,
                "Puedes acordar cualquier fecha y hora local futura. La solicitud original se conserva; las diferencias requieren reconocimiento y motivo.",
                "You may agree any future local date and time. The original request is retained; differences require acknowledgment and a reason.")}</p>
              <label className="flex gap-2"><input type="checkbox" checked={scheduleDifferenceAcknowledged} onChange={e => setScheduleDifferenceAcknowledged(e.target.checked)} />
                {tx(lang, "Reconozco las diferencias con la disponibilidad original, incluidas fechas bloqueadas.", "I acknowledge differences from original availability, including blocked dates.")}</label>
              <Textarea aria-label={tx(lang, "Motivo del cambio de horario", "Schedule difference reason")} value={scheduleDifferenceReason} maxLength={2000} onChange={e => setScheduleDifferenceReason(e.target.value)} />
            </div>}
            {serviceCandidates.length > 1 && <label className="block text-sm">{tx(lang, "Esta hora ocurre dos veces; elige una", "This local time occurs twice; choose one")}
              <PlatformSelect className="mt-1 block w-full rounded border p-2" disabled={!canPrepare || versionConflict || saveReview.isPending}
                value={serviceDisambiguation} onChange={event => setServiceDisambiguation(event.target.value)}>
                <option value="">{tx(lang, "Seleccionar ocurrencia", "Select occurrence")}</option>
                <option value="earlier">{tx(lang, "Primera ocurrencia", "Earlier occurrence")}</option>
                <option value="later">{tx(lang, "Segunda ocurrencia", "Later occurrence")}</option>
              </PlatformSelect>
            </label>}
            {agreedServiceStart && serviceTimezoneValid && serviceCandidates.length === 0 && <p role="alert" className="text-xs text-amber-900">{tx(lang, "Esta hora local no existe por el cambio horario. Elige otra hora.", "This local time does not exist due to the timezone transition. Choose another time.")}</p>}
          </fieldset>}
        </section>
        <section aria-label={tx(lang, "Precio final", "Final price")} className="space-y-4 border-t border-[#d9d0df] pt-5" data-testid="final-price-section">
        <header><h3 className="font-semibold text-[#24152e]">{tx(lang, "Precio final", "Final price")}</h3>
          <p className="text-xs text-[#6d6075]">{tx(lang, "Captura una sola vez el total final que pagará el cliente. Impuestos y adicionales configurados ya están incluidos; no se suman por segunda vez.", "Enter the final amount the customer will pay exactly once. Taxes and configured add-ons are already included; nothing is added on top.")}</p></header>
        <div className="rounded-lg border border-dashed border-[#d9d0df] bg-[#fbf9fb] p-3 text-sm" data-testid="guided-range-comparison">
          <h4 className="text-xs font-semibold text-[#6d6075]">{tx(lang, "Último rango preliminar guardado · referencia", "Latest saved preliminary range · reference")}</h4>
          <p className="mt-1 font-semibold">{displayedRange
            ? `${money(String(displayedRange.low), displayedRange.currency)} – ${money(String(displayedRange.high), displayedRange.currency)}`
            : tx(lang, "Sin rango preliminar guardado disponible", "No saved preliminary range available")}</p>
          <p className="mt-1 text-xs">{data.estimateApplicability ? estimateStatusText(data.estimateApplicability, lang) : tx(lang, "Sin verificación vigente del alcance", "Scope is not currently verified")}</p>
          {displayedRange?.at && <p className="mt-1 text-xs">{tx(lang, "Calculado", "Calculated")}: {new Date(displayedRange.at).toLocaleString(lang)}</p>}
          <p className="mt-1 text-xs">{tx(lang, "Rango preliminar aplicable", "Applicable preliminary range")}: {applicableRange && estimateCurrency
            ? `${money(String(applicableRange.low), estimateCurrency)} – ${money(String(applicableRange.high), estimateCurrency)}`
            : tx(lang, "Sin rango verificable vigente", "No verifiable current range")}</p>
          {displayedRange && currency.toUpperCase() !== displayedRange.currency.toUpperCase() && <p className="mt-1 text-xs text-amber-900">{tx(lang, "La moneda no coincide; no se compara ni convierte este rango.", "Currency differs; this range is not compared or converted.")}</p>}
          <p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "El rango corresponde a la base del servicio, no al total con adicionales.", "The range covers the service base, not the total with add-ons.")}</p>
          {customerMetrics.length > 0 && <p className="mt-2 text-xs" data-testid="agreement-pricing-context">
            {tx(lang, "Contexto guardado con el rango", "Context saved with the range")}: {customerMetrics.map(metric => metric.text).join(" · ")}
          </p>}
          <Button type="button" variant="outline" className="mt-3"
            disabled={!canPrepare || linkedService || data.readOnly || reviewSavePending || review.isFetching || review.isError || !guidedEstimateReady}
            onClick={recalculateSaved}>
            {recalculate.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            {tx(lang, "Recalcular rango", "Recalculate range")}
          </Button>
          {recalculate.isPending && <p role="status" className="mt-2 text-xs">{tx(lang, "Calculando con los datos guardados. No cambia el importe ni la fecha y requiere nuevas confirmaciones.", "Calculating saved information. Amount and appointment stay unchanged; new confirmations are required.")}</p>}
          {recalculate.isError && <p role="alert" className="mt-2 text-sm text-[#8e352c]">{(recalculate.error as Error).message}</p>}
          {!guidedEstimateReady && <p className="mt-2 text-xs text-amber-900">{tx(lang, "Revisa el inventario, las direcciones guardadas y la ciudad configurada del origen antes de recalcular.", "Review the inventory, saved addresses and configured origin city before recalculating.")}</p>}
        </div>
        <div className="rounded-lg border border-dashed border-[#d9d0df] p-3 text-sm" data-testid="guided-additions-context">
          <h4 className="font-semibold">{tx(lang, "Adicionales seleccionados · referencia", "Selected add-ons · reference")}</h4>
          {guidedAncillaryItems.length ? <ul className="mt-2 space-y-2">{guidedAncillaryItems.map(item => <li key={item.id}>
            <span className="font-medium">{lang === "es" ? item.nameEs : item.name} · {item.currency}</span>
            {item.items?.filter(entry => (item.itemQuantities?.[entry.id] || 0) > 0).map(entry => <p key={entry.id} className="pl-3 text-xs">{lang === "es" ? entry.nameEs : entry.name} × {formatQuantity(item.itemQuantities![entry.id])}{entry.unitPrice ? ` · ${money(entry.unitPrice, item.currency)}` : tx(lang, " · precio no disponible", " · price unavailable")}</p>)}
            {Object.entries(item.itemQuantities || {}).filter(([id, quantity]) => quantity > 0 && !item.items?.some(entry => entry.id === id)).map(([id, quantity]) =>
              <p key={id} className="pl-3 text-xs text-amber-900">{id} × {formatQuantity(quantity)} · {tx(lang, "Datos de catálogo no disponibles", "Catalog information unavailable")}</p>)}
            <p className="text-xs text-[#6d6075]">{item.pricingMode === "fixed" && item.fixedAmount ? money(item.fixedAmount, item.currency)
              : item.pricingMode === "percentage" && item.percentageRate ? `${item.percentageRate}%`
              : item.pricingMode === "catalog" ? tx(lang, "Según cantidades seleccionadas", "Based on selected quantities") : tx(lang, "Precio sujeto a revisión", "Price requires review")}</p>
            {(item.unavailable || item.active === false) && <p className="text-xs text-amber-900">{tx(lang, "No disponible · revisa la selección", "Unavailable · review the selection")}</p>}
          </li>)}</ul> : <p className="mt-1 text-xs">{Array.isArray(data.ancillary?.selected)
            ? tx(lang, "No hay servicios adicionales seleccionados", "No additional services selected")
            : tx(lang, "No se pudieron verificar los servicios adicionales seleccionados", "Selected additional services could not be verified")}</p>}
        </div>
        {ancillaryItems.length > 0 && (!ancillaryCurrenciesMatch || ancillaryUnavailableNeedsReconfirmation) && <p role="alert" className="text-sm text-amber-900">{tx(lang, "Los adicionales actuales tienen disponibilidad pendiente o moneda incompatible. Revisa la selección; no se convierten precios ni se reemplaza el total guardado.", "Current add-ons have unresolved availability or incompatible currency. Review the selection; prices are not converted and the saved total is not replaced.")}</p>}
        {data.guidedPriceEvidence ? <div className={`space-y-3 rounded-xl border p-4 ${guidedEvidenceCurrent ? "border-[#b6cbbd] bg-[#edf7f1]" : "border-amber-300 bg-amber-50"}`} data-testid="guided-agreement-confirmed">
          <p className={`flex items-center gap-2 text-sm font-semibold ${guidedEvidenceCurrent ? "text-[#28513b]" : "text-amber-950"}`}>
            {guidedEvidenceCurrent ? <CheckCircle2 className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
            {guidedEvidenceCurrent
              ? tx(lang, "Acuerdo confirmado · Precio y fecha guardados", "Agreement confirmed · Price and date saved")
              : tx(lang, "La confirmación requiere revisión", "Confirmation needs review")}
          </p>
          <p className="text-2xl font-bold tabular-nums text-[#24152e]">{money(String(savedGuidedDraft.amount), String(savedGuidedDraft.currency || currency))}</p>
          <p className="text-xs">{tx(lang, "Total del cliente · impuestos y adicionales incluidos", "Customer total · taxes and add-ons included")}</p>
          <p className="text-xs">{tx(lang, "Base del servicio para comparar con la estimación", "Service base used for estimate comparison")}: {savedGuidedDraft.baseAmount ? money(String(savedGuidedDraft.baseAmount), String(savedGuidedDraft.currency || currency)) : "—"}</p>
          <p className="whitespace-pre-wrap text-xs" data-testid="saved-price-considerations">{tx(lang, "Descuentos y consideraciones", "Discounts and considerations")}: {String(savedGuidedDraft.pricingReason || "").trim() || tx(lang, "Sin consideraciones registradas", "No considerations recorded")}</p>
          {!guidedEvidenceCurrent && <p role="alert" className="text-xs text-amber-950">{tx(lang, "Los campos guardados no coinciden con evidencia vigente. El acuerdo no está confirmado para preparar; usa Editar acuerdo y confirma de nuevo.", "Saved fields do not match current evidence. This agreement is not confirmed for preparation; use Edit agreement and confirm again.")}</p>}
          <p className="text-xs">{tx(lang, "Confirmado por", "Confirmed by")} {savedEvidence?.actorName || savedEvidence?.actorId || tx(lang, "actor registrado", "recorded actor")}
            {guidedEvidenceCurrent && savedEvidence?.at ? ` · ${new Date(savedEvidence.at).toLocaleString(lang)}` : ""}</p>
          <Button id="guided-edit-agreement" type="button" variant="outline" size="sm" disabled={agreementEditLocked}
            onClick={() => { setActionError(""); editAgreement.mutate(undefined); }}>
            {editAgreement.isPending ? tx(lang, "Abriendo edición…", "Opening edit…") : tx(lang, "Editar acuerdo", "Edit agreement")}
          </Button>
        </div> : <>
          {data.guidedPriceEvidence && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">{tx(lang, "La evidencia guardada no coincide con los campos locales o la versión vigente. Revisa y confirma de nuevo.", "Saved evidence does not match local fields or the current version. Review and confirm again.")}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="guided-service-amount">{tx(lang, "Total final para el cliente · impuestos incluidos", "Final customer total · taxes included")}</Label><Input id="guided-service-amount" aria-invalid={amount !== "" && (!validDecimal(amount) || !guidedTotalValid)} aria-describedby="guided-service-amount-error" inputMode="decimal" value={amount} disabled={!canPrepare || versionConflict || saveReview.isPending} onChange={event => setAmount(event.target.value)} /><CommercialFieldError id="guided-service-amount-error" message={amount === "" ? tx(lang, "Escribe el total final acordado; no se enviará un cero por campo vacío.", "Enter the agreed final total; an empty field will not be sent as zero.") : !validDecimal(amount) ? tx(lang, "Escribe un importe válido con hasta dos decimales.", "Enter a valid amount with up to two decimals.") : !guidedTotalValid ? tx(lang, "El total no puede reconciliarse exactamente con los adicionales actuales; revisa el importe, disponibilidad y moneda.", "This total cannot be reconciled exactly with current add-ons; review amount, availability, and currency.") : undefined} /></div>
            <div className="rounded-lg border border-[#d9d0df] bg-[#fbf9fb] p-3"><p className="text-xs text-[#6d6075]">{tx(lang, "Adicionales ya incluidos en el total", "Add-ons already included in total")}</p>
              <p className="mt-1 font-semibold">{validDecimal(amount) && guidedAncillaryBreakdown && ancillaryCurrenciesMatch && !ancillaryUnavailableNeedsReconfirmation ? money(String(guidedAddOnTotal), currency) : "—"}</p></div>
          </div>
          <div className="max-w-xs"><Label htmlFor="guided-agreement-currency">{tx(lang, "Moneda del acuerdo", "Agreement currency")}</Label>
            <PlatformSelect id="guided-agreement-currency" value={currency} disabled={!canPrepare || versionConflict || saveReview.isPending} onChange={event => setCurrency(event.target.value)}>
              {[...new Set([currency, estimateCurrency].filter(Boolean))].map(code => <option key={code} value={code}>{code}</option>)}
            </PlatformSelect>
            {estimateCurrency && currency !== estimateCurrency && <p role="alert" className="mt-1 text-xs text-amber-900">{tx(lang, "Confirma el total en la moneda del rango vigente; no se realiza una conversión automática.", "Confirm the total in the current range currency; no automatic conversion is made.")}</p>}
          </div>
          {ancillaryItems.length > 0 && (!guidedAncillaryBreakdown || ancillaryUnavailableNeedsReconfirmation || !ancillaryCurrenciesMatch) && <p role="alert" className="text-sm text-amber-900">{tx(lang, "Los adicionales no pueden reconciliarse con el total actual. Revisa cantidades, disponibilidad y moneda en Detalles completos.", "Add-ons cannot be reconciled with this total. Review quantities, availability, and currency in Full details.")}</p>}
          <div className="flex flex-wrap items-baseline justify-between gap-3 rounded-xl border border-[#4e2069]/20 bg-[#f7f1f8] p-4">
            <div><span className="text-sm font-semibold">{tx(lang, "Total final · impuestos incluidos", "Final total · taxes included")}</span>
              <p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "Base del servicio para comparar con la estimación", "Service base used for estimate comparison")}: {Number.isFinite(guidedServiceAmount) ? money(guidedServiceAmount.toFixed(2), currency) : "—"}</p></div>
            <strong data-testid="guided-tax-inclusive-total" className="text-2xl tabular-nums text-[#4e2069]">{validDecimal(amount) ? money(amount, currency) : "—"}</strong>
          </div>
          <div className="space-y-2 rounded-lg border border-[#d9d0df] p-3">
            <Label htmlFor="guided-price-reason">{tx(lang, "Descuentos y consideraciones", "Discounts and considerations")}</Label>
            <Textarea id="guided-price-reason" maxLength={4000} aria-invalid={guidedOutsideRange && guidedPriceReason.trim().length < 10} aria-describedby="guided-price-reason-help guided-price-reason-error" value={guidedPriceReason} disabled={!canPrepare || versionConflict || reviewSavePending} onChange={event => setGuidedPriceReason(event.target.value)} rows={2} />
            <p id="guided-price-reason-help" className="text-xs text-[#6d6075]">{guidedOutsideRange
              ? tx(lang, "Explica el precio de servicio fuera del rango", "Explain the service price outside the range")
              : tx(lang, "Nota interna opcional, también para importes dentro del rango.", "Optional internal note, including amounts within the range.")}</p>
            <CommercialFieldError id="guided-price-reason-error" message={guidedOutsideRange && guidedPriceReason.trim().length < 10 ? tx(lang, "Explica el precio con al menos 10 caracteres.", "Explain the price in at least 10 characters.") : undefined} />
          </div>
          <details className="rounded-lg border border-[#d9d0df] p-3 text-sm">
            <summary className="cursor-pointer">{tx(lang, "Vigencia de la oferta", "Offer validity")}</summary>
            <p className="my-2 text-xs text-[#6d6075]">{tx(lang, "Por defecto: 48 horas, con el límite de seguridad previo al servicio. Una ampliación requiere la autorización existente de Finanzas.", "Default: 48 hours, bounded by the existing service safety limit. Extensions require existing Finance authority.")}</p>
            <Label htmlFor="guided-validity">{tx(lang, "Vencimiento opcional · hora del origen", "Optional expiry · origin local time")}</Label>
            <Input id="guided-validity" type="datetime-local" value={deadline} disabled={!canPrepare || versionConflict || saveReview.isPending}
              onChange={event => { setDeadline(event.target.value); setDeadlineDisambiguation("");
                if (!event.target.value) { setDeadlineOverrideReason(""); setDeadlineOverrideEvidence(""); } }} />
            {deadline && <div className="mt-2 space-y-2">
              <Label htmlFor="guided-validity-reason">{tx(lang, "Motivo de excepción", "Override reason")}</Label>
              <Input id="guided-validity-reason" value={deadlineOverrideReason} disabled={!canPrepare || versionConflict || saveReview.isPending} onChange={event => setDeadlineOverrideReason(event.target.value)} />
              <Label htmlFor="guided-validity-evidence">{tx(lang, "Evidencia de excepción", "Override evidence")}</Label>
              <Input id="guided-validity-evidence" value={deadlineOverrideEvidence} disabled={!canPrepare || versionConflict || saveReview.isPending} onChange={event => setDeadlineOverrideEvidence(event.target.value)} />
              <Label htmlFor="guided-validity-occurrence">{tx(lang, "Ocurrencia si se repite", "Occurrence if repeated")}</Label>
              <PlatformSelect id="guided-validity-occurrence" value={deadlineDisambiguation} disabled={!canPrepare || versionConflict || saveReview.isPending} onChange={event => setDeadlineDisambiguation(event.target.value)}>
                <option value="">{tx(lang, "Seleccionar si aplica", "Select if applicable")}</option>
                <option value="earlier">{tx(lang, "Primera ocurrencia", "Earlier occurrence")}</option>
                <option value="later">{tx(lang, "Segunda ocurrencia", "Later occurrence")}</option>
              </PlatformSelect>
            </div>}
          </details>
          {!!(saveReview.error || editAgreement.error) && actionError && <p role="alert" className="text-sm text-[#8e352c]">{actionError}</p>}
          <CommercialActionGuidance lang={lang} blockers={[
            !canPrepare && commonBlockers[0], versionConflict && commonBlockers[1],
            !validDecimal(amount) && { message: tx(lang, "Escribe un total final válido con hasta dos decimales.", "Enter a valid final total with up to two decimals."), fieldId: "guided-service-amount" },
            validDecimal(amount) && !guidedTotalValid && { message: tx(lang, "El total debe reconciliarse exactamente con los adicionales y moneda vigentes.", "The total must reconcile exactly with current add-ons and currency.") },
            !agreedServiceStart && { message: tx(lang, "Selecciona la fecha y hora acordadas.", "Select the agreed date and time."), fieldId: "guided-service-start" },
            !serviceTimezoneValid && { message: tx(lang, "Resuelve una zona horaria válida para el servicio.", "Resolve a valid service timezone.") },
            (!data.calculated || !applicableRange) && { message: tx(lang, "Recalcula un rango vigente con los datos guardados. No necesitas aprobar Estimación para guardar este acuerdo.", "Recalculate a current range using saved information. Estimate approval is not required to save this agreement."), step: "estimate" },
            saveReview.isPending && { message: tx(lang, "Guardado pendiente. Espera el resultado.", "Save pending. Wait for the result.") },
          ]} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={!canPrepare || data.readOnly || linkedService || versionConflict || reviewSavePending || review.isFetching || !data.calculated || !applicableRange || !guidedTotalValid || !agreedServiceStart || !serviceTimezoneValid || !guidedScheduleValid || !agreementEvidenceValid}
              onClick={() => { setActionError(""); saveReview.mutate(undefined); }}>
              {saveReview.isPending ? tx(lang, "Guardando…", "Saving…") : tx(lang, "Confirmar acuerdo", "Confirm agreement")}
            </Button>
          </div>
        </>}
        </section>
      </section>}
      {guidedStep === "delivery" && <section className="space-y-4">
        <div className={`rounded-xl border p-4 ${guidedEvidenceCurrent ? "border-[#b6cbbd] bg-[#edf7f1]" : "border-amber-300 bg-amber-50"}`} data-testid="guided-delivery-agreement-summary">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wide text-[#6d6075]">{guidedEvidenceCurrent
                ? tx(lang, "Acuerdo final confirmado", "Confirmed final agreement")
                : tx(lang, "Acuerdo guardado · requiere confirmación vigente", "Saved agreement · current confirmation required")}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[#24152e]">{savedGuidedDraft.amount
                ? money(String(savedGuidedDraft.amount), String(savedGuidedDraft.currency || currency))
                : tx(lang, "Sin total guardado", "No saved total")}</p>
              <p className="mt-1 break-words text-sm">{savedAppointmentDisplay}</p>
              {guidedEvidenceCurrent && <p className="mt-2 text-xs text-[#28513b]">{tx(lang, "Comparación", "Comparison")}: {savedGuidedDraft.baseAmount
                ? money(String(savedGuidedDraft.baseAmount), String(savedGuidedDraft.currency || currency))
                : "—"} {applicableRange && estimateCurrency
                  ? `· ${tx(lang, "rango preliminar", "preliminary range")} ${money(String(applicableRange.low), estimateCurrency)}–${money(String(applicableRange.high), estimateCurrency)} ${estimateCurrency}`
                  : `· ${tx(lang, "sin rango preliminar verificable", "no verifiable preliminary range")}`}</p>}
              <p className="mt-1 break-words text-xs text-[#6d6075]">{tx(lang, "Solicitud original", "Original request")}: {requestedSchedule?.requestedDate || requestedWindow}
                {` · ${requestedSchedule?.requestedTime || tx(lang, "sin hora exacta", "no exact time")} · ${requestedSchedule?.timezone || tx(lang, "zona pendiente", "timezone pending")}`}</p>
              {guidedEvidenceCurrent && savedEvidence?.at && <p className="mt-1 text-xs text-[#28513b]">{tx(lang, "Confirmado", "Confirmed")} · {new Date(savedEvidence.at).toLocaleString(lang)}</p>}
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => document.dispatchEvent(
              new CustomEvent("commercial-reveal-step", { detail: { step: "price" } })
            )}>{tx(lang, "Revisar acuerdo", "Review agreement")}</Button>
          </div>
        </div>
        <section className="space-y-3" data-testid="guided-delivery-payment">
          {(!offerSendable || paymentEditing || currentOffer?.supersededAt) ? <QuotePaymentPreparation
            lang={lang} disabled={!canPrepare || data.readOnly === true || createOffer.isPending || versionConflict}
            value={{ paymentInstructions, paymentAuthorization, paymentProvider, hostedUrl, linkVerification }}
            onChange={value => {
              if (value.paymentProvider !== undefined) setPaymentProvider(value.paymentProvider);
              if (value.hostedUrl !== undefined) setHostedUrl(value.hostedUrl);
              setPaymentInstructions(""); setPaymentAuthorization(""); setLinkVerification("");
            }} /> : <div className="space-y-2 rounded-lg border p-3" data-testid="saved-payment-link">
              <h4 className="font-semibold">{tx(lang, "Pago del cliente", "Customer payment")}</h4>
              <p className="text-xs">{tx(lang, "Adjuntar un enlace no verifica al proveedor ni acredita pago.", "Attaching a link is not provider verification or payment evidence.")}</p>
              {currentOffer.paymentRequest?.hostedUrl && currentOffer.paymentReadiness?.ready
                ? <a className="block break-all underline" href={currentOffer.paymentRequest.hostedUrl} target="_blank" rel="noopener noreferrer">{currentOffer.paymentRequest.hostedUrl}</a>
                : <p className="text-sm">{currentOffer.paymentReadiness?.safeError || (currentOffer.paymentRequest?.hostedUrl
                  ? tx(lang, "Enlace retenido o no disponible. No se puede sustituir como si no existiera.", "Link held or unavailable. It cannot be replaced as though absent.")
                  : tx(lang, "Sin enlace · se proporcionará por separado.", "No link · will be provided separately."))}</p>}
              {!currentOffer.acceptedAt && !unresolved && <Button type="button" variant="outline" size="sm"
                disabled={!canPrepare || data.readOnly === true} onClick={() => {
                  setPaymentProvider("existing"); setHostedUrl(currentOffer.paymentRequest?.hostedUrl || "");
                  setPaymentInstructions(""); setPaymentAuthorization(""); setLinkVerification(""); setPaymentEditing(true);
                }}>{tx(lang, "Cambiar enlace", "Change link")}</Button>}
            </div>}
          {paymentEditing && <p role="status" className="text-xs">{tx(lang,
            "Actualizar prepara otra revisión; no modifica el PDF anterior. Los enlaces retenidos o vencidos requieren la conciliación existente.",
            "Updating prepares another revision; it does not change the previous PDF. Held or expired links require existing reconciliation.")}</p>}
          {paymentEditing && <Button type="button" size="sm" variant="outline" disabled={createOffer.isPending}
            onClick={() => { setPaymentEditing(false); setHostedUrl(""); setPaymentProvider("existing"); setActionError(""); }}>
            {tx(lang, "Cancelar cambio", "Cancel change")}</Button>}
          {(!offerSendable || paymentEditing) && externalLinkNeedsReconciliation && <QuotePaymentReconciliation
            lang={lang} evidence={deactivateEvidence} onChange={setDeactivateEvidence}
            pending={deactivate.isPending} disabled={!canPrepare || data.readOnly === true || versionConflict}
            onSave={() => { setActionError(""); deactivate.mutate(currentOffer.id); }} />}
          {linkDeactivated && (!offerSendable || paymentEditing) && <p role="status" className="text-xs">{tx(lang,
            "Conciliación anterior registrada. Prepara una nueva revisión antes de enviar; el enlace anterior no se reactiva.",
            "Previous reconciliation recorded. Prepare a new revision before sending; the previous link is not reactivated.")}</p>}
          {currentOffer?.paymentRequest?.method === "toku_bound" && paymentEditing && <p role="status" className="text-xs text-amber-950">{tx(lang,
            "Finanzas debe expirar o conciliar el enlace TOKU antes de reemplazarlo. Una declaración manual no lo sustituye.",
            "Finance must expire or reconcile the TOKU link before replacement. A manual assertion cannot replace this.")}</p>}
          {!!deactivate.error && actionError && <p role="alert" className="text-sm text-red-800">{actionError}</p>}
          {offerSendable && !paymentEditing && <FinalOfferPaymentOperations compact quoteId={quoteId} offer={currentOffer}
            lang={lang} canPrepare={canPrepare && allValidated && localMatchesSavedDraft && !reviewSavePending && !contactEditsPending && !preparationBlocker && !sourcingBlocksOffer}
            refresh={refresh} onError={setActionError} />}
          <QuotePaymentLinkRecords key={quoteId} quoteId={quoteId} lang={lang}
            onUseLink={!offerSendable || paymentEditing ? url => {
              setPaymentProvider("existing"); setHostedUrl(url); setLinkVerification("");
              setPaymentInstructions(""); setPaymentAuthorization("");
            } : undefined} />
        </section>
        <section className="space-y-3" data-testid="guided-delivery-email">
        {manual.data?.route === "manual" && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
          {tx(lang, "Al preparar autorizas este total, moneda y cita guardados con asignación manual fuera de la plataforma. No registra aceptación de un Mover, pago, reserva de recursos ni confirmación del servicio. Preparar no envía el correo.", "Preparing authorizes this saved total, currency and appointment with assignment managed manually outside the platform. It records no Mover acceptance, payment, reserved resources or confirmed service. Preparing does not send email.")}
        </p>}
        {!offerSendable || paymentEditing ? <div role={currentOffer ? "alert" : "status"} data-testid={currentOffer ? "guided-stale-offer" : "guided-prepare-offer-panel"}
          className={`space-y-3 rounded-lg border p-4 ${currentOffer ? "border-amber-300 bg-amber-50" : "border-[#d9d0df] bg-[#fbf9fb]"}`}>
          <div><p className="font-semibold text-[#24152e]">{paymentEditing && offerSendable
            ? tx(lang, "Preparar enlace actualizado", "Prepare updated link") : currentOffer
            ? tx(lang, "Borrador congelado desactualizado · no enviar", "Frozen draft is stale · do not send")
            : tx(lang, "Preparar la revisión congelada", "Prepare the frozen revision")}</p>
            <p className="mt-1 text-sm text-[#6d6075]">{paymentEditing && offerSendable
              ? tx(lang, "Confirma la nueva revisión antes de habilitar su envío. La revisión anterior se conserva sin cambios.",
                "Confirm the new revision before enabling its delivery. The previous revision is retained unchanged.") : currentOffer
              ? tx(lang, `La versión v${currentOffer.version} ya no corresponde al alcance, cálculo, asignación, precio o fecha vigentes. Su envío está bloqueado.`, `Revision v${currentOffer.version} no longer matches the current scope, estimate, allocation, price, or schedule. Sending it is blocked.`)
              : tx(lang, "Usa únicamente el precio y horario guardados. La vigencia de 48 horas (o el límite de seguridad cercano al servicio) la calcula el servidor.", "Uses only the saved price and schedule. The server calculates the 48-hour validity (or the nearer service safety limit).")}</p></div>
          {currentOffer && <p className="text-sm font-semibold text-amber-950">{tx(lang, "Importe congelado anterior", "Previous frozen amount")}: {money(currentOffer.amount, currentOffer.currency)}</p>}
          {guidedEvidenceCurrent
            ? <p role="status" className="text-xs text-[#286044]">{tx(lang, "Precio y fecha confirmados", "Price and date confirmed")} · {savedEvidence?.actorName || savedEvidence?.actorId || tx(lang, "Actor registrado", "Recorded actor")}</p>
            : <p role="alert" className="text-xs text-amber-900">{tx(lang, "Confirma de nuevo Precio y fecha; la evidencia guardada no coincide con la preparación vigente.", "Confirm Price & date again; saved evidence does not match the current preparation.")}</p>}
          {!!createOffer.error && actionError && <p role="alert" className="text-sm text-[#8e352c]">{actionError}</p>}
          {!canCreate && <CommercialActionGuidance lang={lang} blockers={preparationBlockers} />}
          <Button data-testid="guided-prepare-offer" disabled={!canCreate || createOffer.isPending}
            onClick={() => { setActionError(""); createOffer.mutate(); }}>
            {createOffer.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileCheck2 className="mr-2 h-4 w-4" />}
            {createOffer.isPending ? tx(lang, "Preparando…", "Preparing…") : currentOffer
              ? tx(lang, "Actualizar cotización", "Update quote")
              : tx(lang, "Preparar cotización", "Prepare quote")}
          </Button>
        </div> : <>
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg bg-[#f7f1f8] p-4">
            <div><p className="text-xs font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Revisión congelada", "Frozen revision")} · v{currentOffer.version}</p>
              <p className="mt-1 text-2xl font-bold text-[#4e2069]">{money(currentOffer.amount, currentOffer.currency)}</p>
              <p className="mt-1 break-all text-sm">{tx(lang, "Destinatario congelado", "Frozen recipient")}: {currentOffer.snapshot?.quote?.contactEmail || "—"}</p></div>
            <Badge className={lifecycle(currentOffer).color}>{lifecycle(currentOffer).label}</Badge>
          </div>
          {currentOffer.snapshot && <div className="grid gap-2 rounded-lg border border-[#d9d0df] p-3 text-sm sm:grid-cols-2">
            {currentOffer.snapshot.contractMode !== "common_policy" && <>
              <p><b>{tx(lang, "Términos históricos", "Historical terms")}:</b> {currentOffer.snapshot.terms || "—"}</p>
              <p><b>{tx(lang, "Exclusiones históricas", "Historical exclusions")}:</b> {currentOffer.snapshot.exclusions || "—"}</p>
            </>}
            <p><b>{tx(lang, "Vigencia", "Valid until")}:</b> {formatAppointment(currentOffer.deadline, currentOffer.snapshot?.appointmentContext?.pickup || { timezone: currentOffer.snapshot?.serviceTimezone }, lang)}</p>
            <div className="sm:col-span-2"><AppointmentSummary snapshot={currentOffer.snapshot} lang={lang} /></div>
          </div>}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => previewPdf(currentOffer)}><Download className="mr-2 h-4 w-4" />{tx(lang, "Ver PDF", "View PDF")}</Button>
          </div>
          {!canCreate && !currentOffer.acceptedAt && <CommercialActionGuidance lang={lang} blockers={preparationBlockers} />}
          <FinalOfferDelivery guided key={currentOffer.id} quoteId={quoteId} offer={currentOffer} lang={lang} canPrepare={canPrepare && allValidated && localMatchesSavedDraft && !reviewSavePending && !contactEditsPending && !preparationBlocker && !sourcingBlocksOffer}
            delivery={data.delivery} refresh={refresh} onError={setActionError} />
        </>}
        </section>
        <QuoteAdministrativeAdvance key={`advance-${quoteId}`} quoteId={quoteId} lang={lang} onChanged={refresh} />
      </section>}
    </div>;
  }

  return <Card className="min-w-0 max-w-full overflow-hidden border-[#4e2069]/20 bg-[#fffdfa] shadow-sm [&_label]:min-w-0">
    <CardHeader className="border-b border-[#4e2069]/10 bg-[#f7f1f8]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#ff6c00]">{tx(lang, "Oferta responsable", "Accountable offer")}</p><CardTitle className="mt-1 flex items-center gap-2 text-[#24152e]"><ClipboardCheck className="h-5 w-5 text-[#ff6c00]" />{tx(lang, "Revisión de cotización final", "Final quote review")}</CardTitle><p className="mt-1 text-sm text-[#6d6075]">{tx(lang, "Valida los datos acordados antes de congelar y enviar la propuesta.", "Validate the agreed customer details before freezing and sending the offer.")}</p></div>
        <Badge variant="outline">{tx(lang, "Revisión", "Review")} v{data?.quoteReviewVersion}</Badge>
      </div>
    </CardHeader>
    <CardContent className="space-y-5 p-4 sm:p-5">
      {manual.data?.route === "manual" && <ManualSourcingPanel quoteId={quoteId} lang={lang}
        editable={canPrepare && !preparationBlocker && !contactEditsPending} authorizeAgreement />}
      <section className="rounded-xl border border-[#d9d0df] bg-white p-4" aria-label={tx(lang, "Resumen de preparación comercial", "Commercial readiness summary")} data-testid="commercial-readiness-summary">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#6d6075]">{tx(lang, "Antes de preparar la oferta", "Before preparing an offer")}</p>
            <h3 className="mt-1 font-semibold text-[#24152e]">{tx(lang, "Una revisión, una decisión", "One review, one decision")}</h3>
          </div>
          <Badge variant="outline">{manual.data?.route === "manual" ? tx(lang, "Asignación manual · Mover pendiente", "Manual assignment · Mover pending") : sourcing.data?.route === "direct" ? tx(lang, "Directa", "Direct") : sourcing.data?.route === "bidding" ? tx(lang, "Licitación", "Bidding") : tx(lang, "Método sin elegir", "Method not chosen")}</Badge>
        </div>
        {sourcing.isLoading && <div className="mt-3 h-8 animate-pulse rounded bg-[#f3eef3]" aria-label={tx(lang, "Cargando sourcing", "Loading sourcing")} />}
        {sourcing.isError && <p role="alert" className="mt-3 rounded-lg bg-[#fff8f6] p-3 text-sm text-[#8e352c]">{tx(lang, "No se pudo verificar el método ni su respuesta.", "Could not verify method or partner response.")} {(sourcing.error as Error).message} <Button size="sm" variant="outline" onClick={() => sourcing.refetch()}>{tx(lang, "Reintentar", "Retry")}</Button></p>}
        {!manualAuthorized && sourcing.data?.availability === "setup_required" && <p role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">{tx(lang, "La configuración de sourcing está pendiente; no se puede verificar la selección o su historial.", "Sourcing setup is incomplete; selection and history cannot be verified.")}</p>}
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg bg-[#fbf9fb] p-3 text-sm">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Sourcing", "Sourcing")}</p>
            <p className="mt-1 font-medium">{sourcing.data?.current ? `${sourcing.data.current.status}${sourcing.data.current.method ? ` · ${sourcing.data.current.method}` : ""}` : tx(lang, "Sin compromiso vigente", "No current commitment")}</p>
          </div>
          <div className="rounded-lg bg-[#fbf9fb] p-3 text-sm">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Precio guardado en preparación", "Saved preparation price")}</p>
            <p className="mt-1 font-medium">{sourcing.data?.customerPrice ? money(sourcing.data.customerPrice.amount, sourcing.data.customerPrice.currency) : tx(lang, "Aún no guardado", "Not saved yet")}</p>
            <p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "Este borrador no es una oferta enviada ni un precio aceptado.", "This draft is not a sent offer or an accepted price.")}</p>
          </div>
          <div className="rounded-lg bg-[#fbf9fb] p-3 text-sm">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Confirmación", "Confirmation")}</p>
            <p className="mt-1 font-medium">{manualAuthorized ? tx(lang, "Autorización manual auditada", "Audited manual authority") : sourcing.data?.current?.confirmation ? tx(lang, "Confirmación interna auditada", "Audited internal confirmation") : sourcing.data?.current?.status === "accepted" ? tx(lang, "Respuesta del socio registrada", "Partner response recorded") : tx(lang, "Pendiente", "Pending")}</p>
          </div>
          <div className="rounded-lg bg-[#fbf9fb] p-3 text-sm">
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Revisión", "Review")}</p>
            <p className="mt-1 font-medium">{data?.missing?.length ? tx(lang, `${data.missing.length} elementos pendientes`, `${data.missing.length} items outstanding`) : allValidated ? tx(lang, "Lista validada", "Checklist validated") : tx(lang, "Validación incompleta", "Validation incomplete")}</p>
          </div>
        </div>
        {!!sourcing.data?.readiness?.length && <ul className="mt-3 space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950" aria-label={tx(lang, "Motivos de preparación pendiente", "Readiness blockers")}>
          {sourcing.data.readiness.map((reason, index) => <li key={`${reason}-${index}`}>• {readinessText(lang, reason)}</li>)}
        </ul>}
        {sourcingRequired && !sourcingAccepted && <p role="status" className="mt-3 text-xs font-medium text-amber-900">{tx(lang, "Para preparar una oferta, sourcing debe tener una selección vigente aceptada.", "A current accepted sourcing selection is required before preparing an offer.")}</p>}
      </section>
      <section id="guided-review-checks" className="scroll-mt-32 rounded-xl border border-[#d9d0df] bg-[#fffdfa] p-3" aria-label={tx(lang, "Resumen de comprobaciones guardadas", "Saved checks summary")} data-testid="review-checklist-sticky">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#6d6075]">{tx(lang, "Comprobaciones guardadas", "Saved checks")}</p>
            <p className="text-sm font-semibold text-[#24152e]">{groups.filter(group => data?.checklist?.[group.key]).length}/{groups.length} · {data?.missing?.length ? tx(lang, `${data.missing.length} pendientes`, `${data.missing.length} pending`) : allValidated ? tx(lang, "Todo revisado", "All reviewed") : tx(lang, "Revisión pendiente", "Review pending")}</p>
          </div>
          <span className="text-[10px] text-[#6d6075]">{tx(lang, "Evidencia del servidor", "Server evidence")}</span>
        </div>
        <ul className="mt-2 grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
          {groups.map(group => {
            const checked = !!data?.checklist?.[group.key];
            const evidence = data?.checkEvidence?.[group.key];
            const checkedAt = evidence?.checkedAt || evidence?.reviewedAt || evidence?.at || evidence?.timestamp;
            const time = typeof checkedAt === "string" && Number.isFinite(Date.parse(checkedAt))
              ? new Date(checkedAt).toLocaleString(lang === "es" ? "es-MX" : "en-US", { dateStyle: "short", timeStyle: "short" })
              : tx(lang, "Hora no disponible", "Time unavailable");
            const actor = evidence?.actorName || evidence?.actorId || evidence?.checkedBy || evidence?.actor;
            return <li key={group.key} className={`min-w-0 rounded-md border px-2 py-1.5 text-xs ${checked ? "border-[#c8dfd1] bg-[#f3f8f4]" : "border-[#ead8bf] bg-[#fffaf1]"}`}>
              <p className="font-semibold text-[#24152e]">{checked ? <Check className="mr-1 inline h-3.5 w-3.5" /> : <span className="mr-1">—</span>}{tx(lang, group.es, group.en)}</p>
              <p className="mt-0.5 break-words text-[#6d6075]">{checked
                ? `${typeof actor === "string" ? actor : tx(lang, "Actor no disponible", "Actor unavailable")} · ${time}`
                : tx(lang, "Pendiente de marcar y guardar", "Not checked and saved")}</p>
            </li>;
          })}
        </ul>
      </section>
      <section className="space-y-3 rounded-xl border p-4" aria-label={tx(lang, "Horario local de la ciudad", "City-local scheduling")}>
        <p className="text-sm">{tx(lang, "Recolección: hora local del origen. Entrega: hora local del destino; no hay una cita de entrega acordada en este formulario.", "Pickup uses the origin's local time. Delivery uses the destination's local time; this form does not agree a delivery appointment.")}</p>
        {cityQuery.isError && <p role="alert">{tx(lang, "No se pudo cargar la configuración de ciudades.", "City settings could not be loaded.")}<Button variant="outline" onClick={() => cityQuery.refetch()}>{tx(lang, "Reintentar", "Retry")}</Button></p>}
        {!localRoute && <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label>{tx(lang, "Ciudad de recolección", "Pickup city")}<PlatformSelect className="mt-1 block w-full rounded border p-2" disabled={!canPrepare || versionConflict} value={originCityId} onChange={event => {
            setOriginCityId(event.target.value);
            setServiceTimezone(cityQuery.data?.find(city => city.id === event.target.value)?.timezone || "");
            setServiceDisambiguation(""); setDeadlineDisambiguation("");
          }}><option value="">{tx(lang, "Seleccionar ciudad configurada", "Select configured city")}</option>{cityQuery.data?.filter(city => city.isActive).map(city => <option key={city.id} value={city.id}>{city.name} · {city.timezone || tx(lang, "Configurar zona horaria", "Timezone setup required")}</option>)}</PlatformSelect></label>
          <label>{tx(lang, "Ciudad de entrega", "Delivery city")}<PlatformSelect className="mt-1 block w-full rounded border p-2" disabled={!canPrepare || versionConflict} value={destinationCityId} onChange={event => setDestinationCityId(event.target.value)}><option value="">{tx(lang, "Seleccionar ciudad configurada", "Select configured city")}</option>{cityQuery.data?.filter(city => city.isActive).map(city => <option key={city.id} value={city.id}>{city.name} · {city.timezone || tx(lang, "Configurar zona horaria", "Timezone setup required")}</option>)}</PlatformSelect></label>
        </div>}
        {(!originCityId || !destinationCityId || !isValidTimezone(serviceTimezone) || !isValidTimezone(destinationZone)) && <p role="alert" className="text-sm text-amber-900">{tx(lang, "Revisa las ciudades y configura zonas IANA válidas en Configuración → Ciudades antes de preparar.", "Review both cities and configure valid IANA zones in Settings → Cities before preparing.")}</p>}
        <p className="text-sm">{tx(lang, "Recolección y vigencia", "Pickup and deadline")}: {originCity?.name || review.data?.appointmentSetup?.pickup?.city || "—"} · {serviceTimezone || "—"}{destinationZone && destinationZone !== serviceTimezone ? ` · ${tx(lang, "Entrega", "Delivery")}: ${destinationCity?.name || review.data?.appointmentSetup?.destination?.city} · ${destinationZone}` : ""}</p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {([{ label: tx(lang, "Recolección: hora repetida", "Pickup: repeated hour"), value: serviceDisambiguation, change: setServiceDisambiguation },
            { label: tx(lang, "Vigencia: hora repetida", "Deadline: repeated hour"), value: deadlineDisambiguation, change: setDeadlineDisambiguation }]).map(field => <label key={field.label} className="text-sm">{field.label}<PlatformSelect className="mt-1 block w-full rounded border p-2" value={field.value} disabled={!canPrepare || versionConflict} onChange={event => field.change(event.target.value)}><option value="">{tx(lang, "Sin selección (se solicita si es necesario)", "No selection (required only for repeated hours)")}</option><option value="earlier">{tx(lang, "Primera ocurrencia", "Earlier occurrence")}</option><option value="later">{tx(lang, "Segunda ocurrencia", "Later occurrence")}</option></PlatformSelect></label>)}
        </div>
      </section>
      <section className="grid gap-2 rounded-xl border border-[#d9d0df] bg-white p-4 sm:grid-cols-3" aria-label={tx(lang, "Historial de estimación", "Estimate history")}>
        {inventoryIneligible && <p role="status" className="sm:col-span-3">{inventoryEstimateCopy[lang]} {tx(lang, "Los rangos guardados son históricos, no aplicables al inventario actual.", "Saved ranges are historical, not applicable to current inventory.")}</p>}
        <p className="sm:col-span-3 text-sm" role="status">{tx(lang, "Rango preliminar", "Preliminary range")}: {data.estimateApplicability ? estimateStatusText(data.estimateApplicability, lang) : data.calculationState === "fresh"
          ? tx(lang, "Calculado con el inventario vigente", "Calculated using current inventory")
          : data.calculationState === "stale" ? tx(lang, "Desactualizado; revisa los cambios y recalcula", "Stale; review changes and recalculate")
          : tx(lang, "Sin evidencia verificable de cálculo", "Calculation evidence unknown")}.
          {" "}{tx(lang, "No reemplaza el precio final acordado. Un cálculo guardado no prueba envío ni lectura del cliente.", "Does not replace the final agreed price. A saved calculation is not proof of customer delivery or reading.")}</p>
        <div className="sm:col-span-3 rounded-lg bg-[#f7f1f8] p-3"><p className="text-xs">{tx(lang, "Último rango guardado", "Latest saved range")}</p><p className="mt-1 text-lg font-semibold">{displayedRange
          ? `${money(String(displayedRange.low), displayedRange.currency)} – ${money(String(displayedRange.high), displayedRange.currency)}`
          : tx(lang, "Sin rango disponible", "No range available")}</p>
          {displayedRange?.at && <p className="text-xs">{tx(lang, "Calculado", "Calculated")}: {new Date(displayedRange.at).toLocaleString(lang)}</p>}</div>
        <details className="sm:col-span-3"><summary className="cursor-pointer text-sm">{tx(lang, "Historial y detalles", "History and details")}</summary><div className="mt-2 grid gap-3 sm:grid-cols-3">
        {[
          [tx(lang, "Estimación original", "Original estimate"), data.estimateHistory?.original],
          [tx(lang, "Estimación anterior", "Previous estimate"), data.estimateHistory?.previous],
          [tx(lang, "Estimación actual", "Current estimate"), data.estimateHistory?.current],
        ].map(([label, estimate]: any) => <div key={label}><p className="text-[10px] font-bold uppercase tracking-wide text-[#6d6075]">{label}</p><p className="mt-1 font-semibold tabular-nums">{estimate?.low != null && estimate?.high != null ? `${money(estimate.low, estimate.currency)} – ${money(estimate.high, estimate.currency)}` : tx(lang, "Desconocido · sin evidencia", "Unknown · no evidence")}</p></div>)}
        <div className="sm:col-span-3 rounded-lg bg-[#fbf9fb] p-3">
          <p className="text-[10px] font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Métricas del último cálculo", "Last calculation metrics")}</p>
          {data.lastCalculation?.result && <p className="mt-1 text-sm font-semibold">{tx(lang, "Rango", "Range")}: {money(String(data.lastCalculation.result.low), data.lastCalculation.result.currency)} – {money(String(data.lastCalculation.result.high), data.lastCalculation.result.currency)} · {data.lastCalculation.at ? new Date(data.lastCalculation.at).toLocaleString(lang) : tx(lang, "hora desconocida", "time unknown")}</p>}
          <dl className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {[
              [tx(lang, "Camiones", "Trucks"), calculationMetric("truckCount", "trucks", "vehicleCount")],
              [tx(lang, "Cargadores", "Loaders"), calculationMetric("loaderCount", "loaders", "crewCount", "includedMovers")],
              [tx(lang, "Horas", "Hours"), calculationMetric("estimatedHours", "hours", "totalHours")],
              [tx(lang, "Artículos", "Items"), calculationMetric("itemCount", "totalItems", "totalUnits")],
              [tx(lang, "Volumen", "Volume"), calculationMetric("volumeM3", "totalVolumeM3", "volume")],
              [tx(lang, "Peso", "Weight"), calculationMetric("weightKg", "totalWeightKg", "weight")],
            ].map(([label, value]) => <div key={label}><dt className="text-[10px] font-bold uppercase tracking-wide text-[#6d6075]">{label}</dt><dd className="mt-0.5 text-sm font-semibold">{value}</dd></div>)}
          </dl>
          <div className="mt-2"><TruckSizeNotice evidence={data.lastCalculation?.metrics?.sizeConstraint ?? (calculationSummary as any).sizeConstraint} lang={lang} testId="calculation-truck-size" /></div>
        </div>
        <p className="sm:col-span-3 text-sm font-semibold">{tx(lang, "Precio de oferta enviada", "Exact sent-offer price")}: {data.agreedPrice?.amount != null && data.agreedPrice.currency
          ? money(data.agreedPrice.amount, data.agreedPrice.currency) : tx(lang, "No registrado", "Not recorded")}.{" "}
          <span className="font-normal">{tx(lang, "Recalcular no cambia este precio ni una oferta enviada.", "Recalculation changes neither this price nor a sent offer.")}</span></p>
        {!!data.calculationHistory?.length && <details className="sm:col-span-3"><summary>{tx(lang, "Evidencia de recálculo", "Recalculation evidence")}</summary><ul className="space-y-2 text-xs">{data.calculationHistory.map(entry => <li key={entry.id}>
          <p>{new Date(entry.createdAt).toLocaleString(lang)} · {tx(lang, "Actor", "Actor")}: {entry.actorId || tx(lang, "Desconocido", "Unknown")} · {entry.metadata?.outcome || tx(lang, "Histórico sin evidencia completa", "Historical evidence incomplete")}</p>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(entry.metadata, null, 2)}</pre>
        </li>)}</ul></details>}
        {!!data.estimateHistory?.staleChanges.length && <p className="sm:col-span-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{tx(lang, "Cambios que requieren recalcular", "Changes requiring recalculation")}: {[...new Set(data.estimateHistory.staleChanges.map(field =>
          field.startsWith("inventory.") ? tx(lang, "Inventario", "Inventory") :
          field.startsWith("services") || field.startsWith("addOns") ? tx(lang, "Servicios y complementos", "Services and add-ons") :
          field.startsWith("intake.") ? tx(lang, "Datos de la solicitud y ruta", "Request details and route") : field))].join(", ")}</p>}
        </div></details>
      </section>
      {actionError && <div role="alert" className="rounded-lg border border-[#e6b4ac] bg-[#fff3f0] p-3 text-sm text-[#8e352c]">{actionError}<button className="ml-2 underline" onClick={() => setActionError("")}>{tx(lang, "Cerrar", "Dismiss")}</button></div>}
      {versionConflict && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <span>{tx(lang, "La revisión cambió en el servidor. Tus cambios locales se conservaron; recarga explícitamente para descartar y continuar con la versión vigente.", "The server review changed. Local edits are preserved; explicitly reload to discard them and continue with the current version.")}</span>
        <Button variant="outline" size="sm" onClick={() => window.location.reload()}>{tx(lang, "Descartar cambios", "Discard changes")}</Button>
      </div>}
      <section className="space-y-3">
        <div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Confirmaciones operativas", "Operational confirmations")}</h3><p className="text-xs text-[#6d6075]">{accessTermsHint}</p></div>
        <div className="grid gap-3 md:grid-cols-2">
          <div><Label>{tx(lang, "Acceso en origen", "Origin access")}</Label><Textarea disabled={!canPrepare || versionConflict} value={details.originAccess} onChange={event => updateDetails("originAccess", event.target.value)} rows={3} placeholder={accessTermsHint} /></div>
          <div><Label>{tx(lang, "Acceso en destino", "Destination access")}</Label><Textarea disabled={!canPrepare || versionConflict} value={details.destinationAccess} onChange={event => updateDetails("destinationAccess", event.target.value)} rows={3} placeholder={accessTermsHint} /></div>
          <div><Label>{tx(lang, "Horas acordadas", "Agreed hours")}</Label><Input disabled={!canPrepare || versionConflict} value={details.agreedHours} onChange={event => updateDetails("agreedHours", event.target.value)} placeholder={tx(lang, "Ej. 6 horas de servicio", "e.g. 6 service hours")} /></div>
          <div><Label>{tx(lang, "Requisitos especiales", "Special requirements")}</Label><Textarea disabled={!canPrepare || versionConflict} value={details.specialRequirements} onChange={event => updateDetails("specialRequirements", event.target.value)} rows={2} /></div>
          <div className="md:col-span-2"><ReviewCallSummary quoteId={quoteId} lang={lang} editable={canPrepare} /></div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[#6d6075]">{tx(lang, "Cada confirmación usa los datos guardados y se guarda por separado. Los cambios locales se guardan con Guardar revisión.", "Each confirmation uses saved information and is saved independently. Save local edits with Save review.")}</p>
          <Button variant="outline" size="sm" disabled={!canPrepare || versionConflict || saveReview.isPending || (!preparationDirty && !reviewChangesDirty)} onClick={() => saveReview.mutate(undefined)}>{saveReview.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}{tx(lang, preparationDirty || reviewChangesDirty ? "Guardar revisión" : "Cambios guardados", preparationDirty || reviewChangesDirty ? "Save review" : "Changes saved")}</Button>
        </div>
        <p role="status" className="text-xs text-[#6d6075]">{preparationDirty ? tx(lang, "Hay preparación sin guardar. La oferta no se habilita hasta guardar y confirmar que la revisión siga vigente.", "Preparation has unsaved changes. Offer creation stays locked until saved and the review remains current.") : tx(lang, "Revisión y preparación guardadas en el servidor.", "Review and preparation are saved on the server.")}</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {groups.map(group => {
            const checked = !!data?.checklist?.[group.key] && (group.key !== "pricing" || !inventoryIneligible);
            return <label key={group.key} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${checked ? "border-[#a8cbbb] bg-[#f0f7f2] text-[#28513b]" : "border-[#e5dfe8] bg-white text-[#514657]"}`}>
              <input type="checkbox" disabled={!canPrepare || linkedService || data.readOnly || reviewSavePending || review.isFetching ||
                estimateConfirmation.isPending || recalculate.isPending || group.key === "contact" && !checked && contactEditsPending ||
                group.key === "pricing" && (inventoryIneligible || !checked && !data.estimateApplicability?.range)}
                checked={checked} onChange={event => group.key === "pricing"
                  ? estimateConfirmation.mutate(event.target.checked)
                  : sectionConfirmation.mutate({ key: group.key, checked: event.target.checked })} />
              {checked ? <CheckCircle2 className="h-4 w-4" /> : <span className="h-4 w-4 rounded-full border border-[#c8bdce]" />}
              {tx(lang, group.es, group.en)}
            </label>;
          })}
        </div>
        {estimateConfirmationError && <p role="alert" className="text-sm text-[#8e352c]">{estimateConfirmationError}</p>}
        {!!data?.missing?.length && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">{tx(lang, "Pendiente de validar:", "Still missing:")} {data.missing.join(", ")}</p>}
      </section>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#d9d0df] bg-[#fbf9f6] p-4">
        <div><p className="font-semibold text-[#24152e]">{tx(lang, "Cálculo comercial", "Commercial calculation")}</p><p className="text-xs text-[#6d6075]">{data.estimateApplicability ? estimateStatusText(data.estimateApplicability, lang) : data?.calculated ? tx(lang, "Cálculo actualizado para esta revisión.", "Calculation is current for this review.") : tx(lang, "Recalcula con las direcciones y el inventario guardados.", "Recalculate using saved addresses and inventory.")}</p></div>
         <Button variant="outline" disabled={!canPrepare || linkedService || data.readOnly || estimateConfirmation.isPending || reviewSavePending || review.isFetching || review.isError || recalculate.isPending || !guidedEstimateReady} onClick={recalculateSaved}>{recalculate.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{tx(lang, "Recalcular rango", "Recalculate range")}</Button>
         <p className="text-xs">{tx(lang, "Se usan las direcciones, el inventario y la ciudad guardados, no los cambios locales sin guardar. No se requieren otras confirmaciones.", "Uses saved addresses, inventory and city, not unsaved local edits. No other approvals are required.")}</p>
         {!!recalculate.error && /pricing/i.test((recalculate.error as Error).message) && <a
           href="/admin/dashboard/pricing" target="_blank" rel="noopener noreferrer" className="text-sm underline">
           {tx(lang, "Revisar tarifas", "Review pricing")}</a>}
         <CommercialActionGuidance lang={lang} blockers={[
           !canPrepare && commonBlockers[0],
           data.missing?.includes("inventory") && { message: tx(lang, "Guarda un inventario válido.", "Save valid inventory."), step: "inventory" },
           data.missing?.some(item => item.startsWith("route:")) && { message: tx(lang, "Guarda las direcciones.", "Save addresses."), step: "route" },
           !guidedOriginReady && { message: tx(lang, "Guarda la ciudad de origen en Ruta y bodega.", "Save the origin city in Route & storage."), step: "route" },
           recalculate.isPending && { message: tx(lang, "Cálculo pendiente. Espera el resultado.", "Calculation pending. Wait for the result.") },
         ]} />
      </div>
       {!!ancillaryItems.length && <section className="space-y-3 rounded-xl border border-[#d9d0df] bg-white p-4">
         <div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Servicios adicionales revisados", "Reviewed add-on services")}</h3><p className="text-xs text-[#6d6075]">{tx(lang, "La base de precio y las cantidades provienen de la configuración y selección guardadas. Los precios pendientes deben configurarse antes de emitir una oferta.", "Pricing basis and quantities come from the saved configuration and selection. Pending prices must be configured before an offer can be issued.")}</p></div>
         <div className="divide-y divide-[#eee8ef]">
            {ancillaryItems.map(item => {
              const calculatedLine = pricingBreakdown?.lines.find(line => line.id === item.id) as any;
              return <div key={item.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><p className="font-medium text-[#24152e]">{lang === "es" ? item.nameEs || item.name : item.name}{(item.unavailable || item.active === false) && <Badge variant="outline" className="ml-2 text-[10px]">{tx(lang, "No disponible", "Unavailable")}</Badge>}</p>
                    <p className="text-xs text-[#6d6075]">{item.pricingMode === "fixed" ? tx(lang, `Precio fijo · ${item.currency} ${item.fixedAmount || "—"}`, `Fixed price · ${item.currency} ${item.fixedAmount || "—"}`)
                      : item.pricingMode === "percentage" ? tx(lang, `${formatQuantity(item.percentageRate, lang)}% del subtotal base`, `${formatQuantity(item.percentageRate, lang)}% of base subtotal`)
                        : item.pricingMode === "catalog" ? tx(lang, "Catálogo · precio por unidad", "Catalog · unit priced")
                          : tx(lang, "Precio pendiente de configurar", "Price pending configuration")}</p>
                  </div>
                  <div className="text-right">
                    {item.pricingMode === "review" && <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900">{tx(lang, "Pendiente", "Pending")}</Badge>}
                    {calculatedLine && <p className="font-semibold">{money(calculatedLine.amount, item.currency)}</p>}
                  </div>
                </div>
                {item.pricingMode === "catalog" && <div className="mt-2 space-y-1 rounded-lg bg-[#faf8fa] p-2">
                  {(calculatedLine?.itemLines || (item.items || []).filter(row => item.itemQuantities?.[row.id]).map(row => ({
                    id: row.id, name: row.name, nameEs: row.nameEs, quantity: item.itemQuantities?.[row.id] || 0, unitPrice: row.unitPrice, amount: null,
                  }))).map((row: any) => <div key={row.id} className="flex justify-between gap-3 text-xs">
                    <span>{lang === "es" ? row.nameEs || row.name : row.name} × {row.quantity} · {row.unitPrice == null ? tx(lang, "Precio pendiente de configurar", "Price pending configuration") : `${money(row.unitPrice, item.currency)} ${tx(lang, "por unidad", "each")}`}</span>
                    <span>{row.amount == null ? "—" : money(row.amount, item.currency)}</span>
                  </div>)}
                </div>}
              </div>;
            })}
         </div>
          <p className="text-xs text-[#6d6075]">{tx(lang, "Base exacta después del ajuste de maniobra", "Exact base after maneuver adjustment")}: <strong>{money(exactBaseSubtotal, currency)}</strong></p>
          {baseAmount !== "" && !validDecimal(baseAmount) && <p role="alert" className="text-xs text-[#8e352c]">{tx(lang, "Usa un importe no negativo con máximo dos decimales.", "Enter a non-negative amount with at most two decimals.")}</p>}
         {!ancillaryCurrenciesMatch && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">{tx(lang, "La moneda de la oferta debe coincidir con la moneda de cada adicional seleccionado antes de calcular el subtotal.", "Offer currency must match each selected add-on currency before calculating the subtotal.")}</p>}
         {ancillaryUnavailableNeedsReconfirmation && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">{tx(lang, "Las selecciones no disponibles se conservan como evidencia, pero no pueden incluirse en una oferta nueva. Revisa los servicios en el intake.", "Unavailable selections are retained as evidence but cannot be included in a new offer. Review services in intake.")}</p>}
         {hasAncillaryItems && !pricingBreakdown && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">{tx(lang, "Precio pendiente de configurar. Completa la base de precio, agrega cantidades de catálogo y configura cada precio pendiente antes de emitir la oferta.", "Price pending configuration. Set the pricing basis, add catalog quantities, and configure every pending price before issuing the offer.")}</p>}
         {hasAncillaryItems && pricingBreakdown && !ancillarySubtotalCurrent && <p data-testid="ancillary-subtotal-not-applied" role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">{tx(lang, "El subtotal base cambió. Aplica el subtotal exacto actualizado antes de preparar la oferta.", "The base subtotal changed. Apply the updated exact subtotal before preparing the offer.")}</p>}
         <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#f7f1f8] p-3 text-sm">
           <p className="text-[#514657]">{tx(lang, "Subtotal exacto según configuración", "Exact subtotal from configured pricing")} = <strong>{ancillaryPricingComplete ? money(pricingBreakdown!.subtotal, currency) : tx(lang, "Precio pendiente de configurar", "Price pending configuration")}</strong></p>
            <Button type="button" variant="outline" disabled={!ancillaryCurrenciesMatch || !ancillaryPricingComplete || ancillaryUnavailableNeedsReconfirmation} onClick={() => { setSubtotal(pricingBreakdown!.subtotal); setBaseSubtotal(exactBaseSubtotal); setAppliedAncillaryBase(exactBaseSubtotal); }}>{tx(lang, "Aplicar al subtotal", "Apply to subtotal")}</Button>
         </div>
         <p className="text-xs text-[#6d6075]">{tx(lang, "El subtotal existente no cambia hasta que pulses Aplicar al subtotal. Revisa después el total exacto.", "The existing subtotal does not change until you select Apply to subtotal. Then review the exact total.")}</p>
       </section>}
      <section className="space-y-3 rounded-xl border border-[#ff6c00]/30 bg-[#fff8f1] p-4">
        <div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Preparar oferta congelada", "Prepare frozen offer")}</h3><p className="text-xs text-[#6d6075]">{tx(lang, "El total debe coincidir exactamente con subtotal + impuestos + cargos. Términos y política quedan en la instantánea. La aceptación del cliente se documenta por separado; no se registra desde esta revisión administrativa.", "Total must exactly equal subtotal + taxes + fees. Terms and policy version are frozen into the snapshot. Customer acknowledgment is recorded separately through acceptance, not by this admin review.")}</p></div>
        <label className="block text-sm">{tx(lang, "Método de preparación de pago", "Payment preparation method")}<PlatformSelect className="ml-2 rounded border p-2" value={paymentProvider} onChange={event => setPaymentProvider(event.target.value)} disabled={!canPrepare}>
          <option value="existing">{tx(lang, "Método existente autorizado", "Authorized existing method")}</option>
          <option value="toku">Toku · {tx(lang, "enlace después de preparar (MXN)", "link after preparation (MXN)")}</option>
        </PlatformSelect></label>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div><Label htmlFor="final-offer-total">{tx(lang, "Total exacto", "Exact total")}</Label><Input id="final-offer-total" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></div>
          <div><Label>{tx(lang, "Moneda", "Currency")}</Label><Input value={currency} maxLength={3} onChange={event => setCurrency(event.target.value.toUpperCase())} /></div>
          <div><Label>{tx(lang, "Subtotal", "Subtotal")}</Label><Input inputMode="decimal" value={subtotal} onChange={event => setSubtotal(event.target.value)} /></div>
          <div><Label>{tx(lang, "Impuestos", "Taxes")}</Label><Input inputMode="decimal" value={taxes} onChange={event => setTaxes(event.target.value)} /></div>
          <div><Label>{tx(lang, "Cargos", "Fees")}</Label><Input inputMode="decimal" value={fees} onChange={event => setFees(event.target.value)} /></div>
          <div><Label>{tx(lang, "Vence (hora local del origen)", "Expires (origin-local time)")} · {originCity?.name} · {serviceTimezone}</Label><Input type="datetime-local" value={deadline} onChange={event => setDeadline(event.target.value)} /></div>
          <div><Label>{tx(lang, "Recolección acordada (hora local del origen)", "Agreed pickup (origin-local time)")} · {originCity?.name} · {serviceTimezone}</Label><Input type="datetime-local" value={agreedServiceStart} onChange={event => setAgreedServiceStart(event.target.value)} /></div>
          <div><Label>{tx(lang, "Zona horaria de recolección y vigencia (ciudad de origen)", "Pickup and deadline timezone (origin city)")}</Label><Input value={serviceTimezone} readOnly placeholder={tx(lang, "Selecciona la ciudad de origen", "Select the origin city")} /></div>
          <div><Label>{tx(lang, "Versión de política", "Policy version")}</Label><Input value={policyVersion} onChange={event => setPolicyVersion(event.target.value)} /></div>
          {paymentProvider !== "toku" && <div><Label>{tx(lang, "Liga de pago (opcional)", "Hosted payment link (optional)")}</Label><Input type="url" value={hostedUrl} onChange={event => setHostedUrl(event.target.value)} /></div>}
          {!hostedUrl.trim() && <div className="sm:col-span-2"><Label>{tx(lang, "Autorización del método de pago existente", "Existing payment method authorization")}</Label><Input value={paymentAuthorization} onChange={event => setPaymentAuthorization(event.target.value)} placeholder={tx(lang, "Quién autorizó el método y cómo se verificaron las instrucciones", "Who authorized this method and how instructions were verified")} /></div>}
          {hostedUrl && <div className="sm:col-span-2"><Label>{tx(lang, "Verificación de liga", "Link verification evidence")}</Label><Input value={linkVerification} onChange={event => setLinkVerification(event.target.value)} /></div>}
        </div>
        <div className="rounded-lg border border-[#e6c8a9] bg-white p-3">
          <h4 className="text-sm font-semibold text-[#24152e]">{tx(lang, "Acuerdo exacto de precio y maniobra", "Exact price and maneuver agreement")}</h4>
          <p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "El ajuste se suma una sola vez al subtotal; los adicionales configurados permanecen calculados por separado. Registra el motivo y evidencia de conversación.", "Adjustment is applied once to the subtotal; configured ancillary charges remain calculated separately. Record the reason and customer-call evidence.")}</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="addon-base-subtotal">{tx(lang, "Base acordada antes del ajuste", "Agreed base before adjustment")}</Label><Input id="addon-base-subtotal" inputMode="decimal" value={baseAmount} onChange={event => setBaseAmount(event.target.value)} placeholder={baseSubtotal || subtotal || "0.00"} /></div>
            <div><Label>{tx(lang, "Ajuste de maniobra (+/−)", "Maneuver adjustment (+/−)")}</Label><Input inputMode="decimal" value={maneuverAdjustment} onChange={event => setManeuverAdjustment(event.target.value)} placeholder="0.00" /></div>
            <div><Label>{tx(lang, "Motivo", "Reason")}</Label><Input value={maneuverReason} onChange={event => setManeuverReason(event.target.value)} /></div>
            <div><Label>{tx(lang, "Evidencia de contacto", "Contact evidence")}</Label><Input value={maneuverEvidence} onChange={event => setManeuverEvidence(event.target.value)} /></div>
          </div>
          {!adjustmentValid && <p role="alert" className="mt-2 text-xs text-[#8e352c]">{tx(lang, "Usa un ajuste decimal firmado con máximo dos decimales.", "Enter a signed decimal adjustment with at most two decimals.")}</p>}
          {!agreementEvidenceValid && <p role="alert" className="mt-2 text-xs text-[#8e352c]">{tx(lang, "El precio exacto requiere motivo y evidencia de contacto (mínimo 10 caracteres cada uno).", "Exact pricing requires a reason and contact evidence (at least 10 characters each).")}</p>}
          <p className="mt-3 text-sm font-semibold">{tx(lang, "Base exacta con ajuste", "Exact base after adjustment")}: {money(exactBaseSubtotal, currency)} · {tx(lang, "Subtotal con adicionales", "Subtotal including ancillary")}: {money(subtotal, currency)} · {tx(lang, "Impuestos", "Taxes")}: {money(taxes, currency)} · {tx(lang, "Cargos", "Fees")}: {money(fees, currency)} · {tx(lang, "Total", "Total")}: {money(String(requiredTotal), currency)}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => { setBaseSubtotal(exactBaseSubtotal); if (!hasAncillaryItems) setSubtotal(exactBaseSubtotal); }}>{tx(lang, "Aplicar base exacta", "Apply exact base")}</Button>
        </div>
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm font-semibold text-amber-950">{tx(lang, "Excepción autorizada de vencimiento · opcional", "Authorized deadline exception · optional")}</p>
          <p className="mt-1 text-xs text-amber-900">{tx(lang, "Solo para aprobación supervisora cuando el inicio del servicio sea inminente o el plazo deba cubrir el servicio. No es un reinicio ordinario del vencimiento; prepara una nueva oferta y requiere motivo y evidencia.", "Only for supervisor review when service starts imminently or the deadline must cover the service. This is not an ordinary expiry reset; it prepares a new offer and requires both reason and evidence.")}</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2"><div><Label>{tx(lang, "Motivo de excepción", "Override reason")}</Label><Input value={deadlineOverrideReason} onChange={event => setDeadlineOverrideReason(event.target.value)} /></div><div><Label>{tx(lang, "Evidencia de excepción", "Override evidence")}</Label><Input value={deadlineOverrideEvidence} onChange={event => setDeadlineOverrideEvidence(event.target.value)} /></div></div>
          {hasDeadlineOverride && !deadlineOverrideComplete && <p role="alert" className="mt-2 text-xs text-[#8e352c]">{tx(lang, "Completa motivo y evidencia para solicitar esta excepción.", "Provide both a reason and evidence to request this exception.")}</p>}
        </div>
        {!serviceTimezoneValid && serviceTimezone && <p role="alert" className="text-xs text-[#8e352c]">{tx(lang, "Ingresa una zona horaria IANA válida.", "Enter a valid IANA timezone.")}</p>}
        <QuotePaymentLinkRecords key={quoteId} quoteId={quoteId} lang={lang} onUseLink={url => {
          setPaymentProvider("existing"); setHostedUrl(url); setLinkVerification("");
          setPaymentInstructions(""); setPaymentAuthorization("");
        }} />
        <div><Label htmlFor="final-offer-payment-instructions">{tx(lang, "Instrucciones de pago", "Payment instructions")}</Label><Textarea id="final-offer-payment-instructions" value={paymentInstructions} onChange={event => setPaymentInstructions(event.target.value)} rows={2} /></div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className={`text-xs ${totalMatches ? "text-[#28513b]" : "text-amber-900"}`}>{tx(lang, "Subtotal ajustado + impuestos + cargos", "Adjusted subtotal + taxes + fees")}: {money(String(requiredTotal), currency)}{totalMatches ? "" : ` · ${tx(lang, "El total no coincide", "Total does not match")}`}</p>
          {!canCreate && <CommercialActionGuidance lang={lang} blockers={preparationBlockers} />}
          <Button onClick={() => { setActionError(""); createOffer.mutate(); }} disabled={!canCreate || createOffer.isPending}>
            {createOffer.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileCheck2 className="mr-2 h-4 w-4" />}{tx(lang, "Preparar oferta final", "Prepare final offer")}
          </Button>
        </div>
        {!canPrepare && <p className="text-xs text-[#6d6075]">{tx(lang, "La preparación está bloqueada por la etapa actual.", "Preparation is locked at the current stage.")}</p>}
      </section>
      {currentOffer && <section className="space-y-3 rounded-xl border border-[#d9d0df] bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wider text-[#6d6075]">{tx(lang, "Instantánea de oferta", "Offer snapshot")} · v{currentOffer.version}</p><p className="mt-1 text-2xl font-bold text-[#4e2069]">{money(currentOffer.amount, currentOffer.currency)}</p><p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "Vence", "Expires")} {formatAppointment(currentOffer.deadline, currentOffer.snapshot?.appointmentContext?.pickup || { timezone: currentOffer.snapshot?.serviceTimezone }, lang)}</p></div><Badge className={lifecycle(currentOffer).color}>{lifecycle(currentOffer).label}</Badge></div>
        {activeOfferStale && <p role="alert" data-testid="guided-stale-offer" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{tx(lang, "Esta oferta guiada ya no coincide con la preparación vigente; el envío y su vista previa están bloqueados.", "This guided offer no longer matches the current preparation; sending and its outgoing preview are blocked.")}</p>}
        {currentOffer.snapshot && <AppointmentSummary snapshot={currentOffer.snapshot} lang={lang} />}
        {currentOffer.snapshot && <div className="grid gap-2 border-t border-[#eee8ef] pt-3 text-sm sm:grid-cols-2">
          {currentOffer.snapshot.contractMode !== "common_policy" && <>
            <p><b>{tx(lang, "Términos históricos", "Historical terms")}:</b> {currentOffer.snapshot.terms || "—"}</p>
            <p><b>{tx(lang, "Exclusiones históricas", "Historical exclusions")}:</b> {currentOffer.snapshot.exclusions || "—"}</p>
          </>}
          <p><b>{tx(lang, "Política", "Policy")}:</b> {currentOffer.snapshot.policyVersion || "—"}</p><p><b>{tx(lang, "Pago", "Payment")}:</b> {tx(lang, "Pago completo", "Full payment")}</p>
        </div>}
        {currentOffer.snapshot?.ancillaryBreakdown && <div className="space-y-2 border-t border-[#eee8ef] pt-3">
          <h4 className="text-sm font-semibold">{tx(lang, "Adicionales congelados", "Frozen add-ons")}</h4>
          <p className="text-xs text-[#6d6075]">{tx(lang, "Base", "Base")}: {money(currentOffer.snapshot.ancillaryBreakdown.baseSubtotal, currentOffer.currency)} · {tx(lang, "Adicionales", "Add-ons")}: {money(currentOffer.snapshot.ancillaryBreakdown.addOnTotal, currentOffer.currency)}</p>
          {(currentOffer.snapshot.ancillaryBreakdown.lines || []).map((line: any) => <div key={line.id} className="space-y-1 text-sm">
            <div className="flex justify-between gap-3"><span>{lang === "es" ? line.nameEs || line.name : line.name} × {line.quantity || 1}</span><span>{money(line.amount, line.currency)}</span></div>
            {line.pricingMode === "percentage" && <p className="text-xs text-[#6d6075]">{formatQuantity(line.percentageRate, lang)}% · {tx(lang, "base", "base")} {money(line.percentageBase, line.currency)}</p>}
            {!!line.itemLines?.length && <div className="ml-3 space-y-1 border-l border-[#e6dce8] pl-3">{line.itemLines.map((entry: any) => <p key={entry.id} className="flex justify-between gap-3 text-xs text-[#6d6075]"><span>{lang === "es" ? entry.nameEs || entry.name : entry.name} × {entry.quantity} · {money(entry.unitPrice, line.currency)} {tx(lang, "por unidad", "each")}</span><span>{money(entry.amount, line.currency)}</span></p>)}</div>}
          </div>)}
        </div>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={activeOfferStale} onClick={() => previewPdf(currentOffer)}><Download className="mr-2 h-4 w-4" />{tx(lang, "Vista previa PDF", "Preview PDF")}</Button>
          {!activeOfferStale && currentOffer.paymentRequest?.hostedUrl && <a className="inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium" href={currentOffer.paymentRequest.hostedUrl} target="_blank" rel="noreferrer"><ExternalLink className="mr-2 h-4 w-4" />{tx(lang, "Abrir liga de pago", "Open payment link")}</a>}
        </div>
        <FinalOfferDelivery key={currentOffer.id} quoteId={quoteId} offer={currentOffer} lang={lang} canPrepare={canPrepare && allValidated && localMatchesSavedDraft && !reviewSavePending && !contactEditsPending && !preparationBlocker && !activeOfferStale && !sourcingBlocksOffer}
          delivery={data?.delivery} refresh={refresh} onError={setActionError} />
        {unresolved && <p className="flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900"><ShieldAlert className="h-4 w-4 shrink-0" />{tx(lang, "El estado del envío es incierto. No vuelvas a enviar; reconcilia el estado antes de continuar.", "Delivery is uncertain. Do not resend; reconcile the state before continuing.")}</p>}
        {unresolved && <><p className="text-xs text-[#6d6075]">{tx(lang, "Consulta si el proveedor aceptó el envío. Esta acción no reenvía la cotización.", "Check whether the provider accepted the send. This action does not resend the quote.")}</p><Button variant="outline" size="sm" disabled={reconcile.isPending} onClick={() => reconcile.mutate(currentOffer.id)}>{tx(lang, "Consultar aceptación", "Check acceptance")}</Button></>}
        {currentOffer.paymentRequest?.method === "toku_bound" && <p className="text-xs text-amber-900">{tx(lang, "La expiración o conciliación del enlace Toku se solicita a Finanzas; no se sustituye con una declaración manual.", "Finance controls Toku link expiry or reconciliation; a manual assertion cannot replace it.")}</p>}
        {!!currentOffer.paymentRequest?.hostedUrl && currentOffer.paymentRequest.method !== "toku_bound" && !linkDeactivated && <div className="space-y-2 border-t border-[#eee8ef] pt-3"><Label>{tx(lang, "Evidencia de desactivación manual", "Manual deactivation evidence")}</Label><Textarea value={deactivateEvidence} onChange={event => setDeactivateEvidence(event.target.value)} placeholder={tx(lang, "Registra confirmación o conciliación realizada fuera de la plataforma.", "Record confirmation or reconciliation completed outside the platform.")} rows={2} /><p className="text-xs text-amber-800">{tx(lang, "La desactivación es manual; la plataforma no la aplica al proveedor.", "Deactivation is manual; the platform does not enforce it with the provider.")}</p><Button variant="outline" size="sm" disabled={!deactivateEvidence.trim() || deactivate.isPending} onClick={() => deactivate.mutate(currentOffer.id)}>{deactivate.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{tx(lang, "Registrar desactivación manual", "Record manual deactivation")}</Button></div>}
      </section>}
      {offers.length > 1 && <section className="space-y-2"><h3 className="text-sm font-semibold text-[#24152e]">{tx(lang, "Historial de ofertas", "Offer history")}</h3>{offers.map(offer => { const state = lifecycle(offer); return <div key={offer.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#eee8ef] p-3"><div><span className="font-semibold">v{offer.version} · {money(offer.amount, offer.currency)}</span><span className="ml-2 text-xs text-[#6d6075]">{offer.acceptedAt ? tx(lang, "Proveedor aceptó solicitud", "Provider accepted request") : tx(lang, "Preparada", "Prepared")}</span></div><div className="flex items-center gap-2"><Badge className={state.color}>{state.label}</Badge><Button variant="ghost" size="sm" onClick={() => previewPdf(offer)}><Download className="mr-1 h-4 w-4" />PDF</Button></div></div>; })}</section>}
      {currentOffer && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3"><p className="text-sm text-amber-950">{tx(lang, "Para reemitir, primero se requiere la reapertura controlada de inventario. Una liga de pago debe quedar reconciliada y desactivada manualmente. El servidor bloquea servicio, fondos y envíos inciertos.", "Reissuing requires a controlled inventory reopen first. Any hosted payment link must be reconciled and manually deactivated. The server blocks linked service, funds, and uncertain sends.")}</p><Button className="mt-2" variant="outline" size="sm" disabled={linkedService || unresolved || reopen.isPending || (!!currentOffer.paymentRequest?.hostedUrl && !linkDeactivated)} onClick={() => reopen.mutate()}>{reopen.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{tx(lang, "Solicitar reapertura controlada", "Request controlled reopen")}</Button></div>}
      <QuoteAdministrativeAdvance key={`advance-${quoteId}`} quoteId={quoteId} lang={lang} onChanged={refresh} />
    </CardContent>
  </Card>;
}
