import { PlatformSelect } from "@/components/ui/platform-select";
import { savedReviewCompletion, manualAssignmentComplete, acceptedAssignmentComplete, sentReviewOffer } from "@shared/reviewCompletion";
import { inventoryEstimateCopy, validSubmissionInventory } from "@shared/quoteSubmission";
import { formatAmount, formatQuantity } from "@shared/numberPresentation";
import { formatAppointment, formatCalendarDate } from "@shared/cityTime";
import { requestedDayLabel } from "@shared/quoteDateDisplay";
import { useEffect, useRef, useState } from "react";
import { ancillaryBreakdown, ancillarySummarySelections, canonicalAncillaryIds, restoreAncillaryIds } from "@shared/ancillaryServices";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { quoteMoveHref } from "@shared/adminWorkspaces";
import { serviceReference } from "@shared/serviceIdentity";
import { ArrowRight, CalendarDays, CheckCircle2, Clock3, FileText, LockKeyhole, MapPin, Package, TriangleAlert, Pencil, Paperclip, Download, Eye, Upload, X, RefreshCw, AlertCircle, CircleDollarSign, ClipboardCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { canContinueAssistedQuote } from "@shared/platformAdmin";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { InventoryEditor } from "@/components/quote/InventoryEditor";
import { ReviewInventoryConversation } from "@/components/quote/ReviewInventoryConversation";
import { CommercialGuardControls } from "@/components/quote/CommercialGuardControls";
import { ReviewPendingChecklist } from "@/components/quote/ReviewPendingChecklist";
import { FinalQuoteReview } from "@/components/quote/FinalQuoteReview";
import { ArchivedQuoteContract } from "@/components/quote/ArchivedQuoteContract";
import { QuoteFinancePanel } from "@/components/quote/QuoteFinancePanel";
import { QuoteSourcingPanel } from "@/components/quote/QuoteSourcingPanel";
import { SentQuoteFollowup } from "@/components/quote/SentQuoteFollowup";
import { QuoteActivityWorkspace } from "@/components/quote/QuoteActivityWorkspace";
import { LossClosureControl } from "@/components/quote/LossClosureControl";
import { hasPlatformManagement, PLATFORM_MANAGEMENT_PERMISSIONS } from "@shared/platformAdmin";
import { QuoteAdministrativeAdvance } from "@/components/quote/QuoteAdministrativeAdvance";
import { NuevaIntake } from "@/components/quote/NuevaIntake";
import { IntakeOperationalDetails } from "@/components/quote/IntakeOperationalDetails";
import { MoveDatePreferences } from "@/components/quote/MoveDatePreferences";
import { CoverageRecoveryDialog } from "@/components/coverage/CoverageRecoveryDialog";
import type { CoverageResult } from "@/components/coverage/coverage-api";
import { ExistingStorageAssessment } from "@/components/quote/ExistingStorageAssessment";
import { OptionalMoveOutStorageSize } from "@/components/quote/OptionalMoveOutStorageSize";
import { ReviewContactPropagation } from "@/components/quote/ReviewContactPropagation";
import { ReviewCallSummary } from "@/components/quote/ReviewCallSummary";
import { positiveStorageMeasurement } from "@shared/existingStorageAssessment";
import { useReportedStorageSizes } from "@/hooks/useReportedStorageSizes";
import { AddressAutocomplete, type UStorageBranch } from "@/components/ui/address-autocomplete";
import { COMMERCIAL_GROUP_LABELS, COMMERCIAL_LABELS, commercialGroup, hasCommercialConfirmation, type CommercialState } from "@shared/quoteLifecycle";
import { LOSS_REASON_LABELS } from "@shared/quoteFinance";
import { quoteDeadlineOverdue } from "@shared/quoteWorkspace";
import { normalizeQuoteStage, quoteStageForRecord, QUOTE_STAGE, type QuoteStage } from "@shared/workflowStages";
import { GuidedReviewSteps, type GuidedStep, type GuidedStepId } from "@/components/quote/GuidedReviewSteps";
import { CommercialActionGuidance } from "./CommercialActionGuidance";
import { estimateStatusText, type EstimateApplicability } from "@shared/estimateEvidence";
import { reviewRouteEndpoints } from "@shared/reviewRouteEndpoints";
import { formatDimensionTriple } from "@shared/catalogDimensions";
import { useManualSourcing } from "./ManualSourcingPanel";

type Props = {
  quoteId: string;
  quote?: {
    id?: string;
    createdByAdminId?: string | null;
    commercialStage?: string | null; isPartial?: boolean | null; quoteOrigin?: string | null;
    commercialClosedReason?: string | null;
    workflowMode?: string | null; workflowStatus?: string | null; priceProposalAmount?: string | null;
    finalPrice?: string | null; priceProposalCurrency?: string | null; priceProposalNote?: string | null;
    priceClientResponse?: string | null; priceClientChangeRequest?: string | null; paymentDeadline?: string | null;
    collectionStatus?: string | null; followUpOwner?: { fullName?: string | null; email?: string | null } | null;
    offers?: any[]; offerHistory?: any[]; estimatedCost?: string | null; estimatedCostHigh?: string | null;
    estimatedCurrency?: string | null; moveDate?: string | null; moveAvailabilityStart?: string | null;
    moveAvailabilityEnd?: string | null; fromAddress?: string | null; toAddress?: string | null;
    homeSize?: string | null; storageOption?: string | null; clientNotes?: string | null;
     inventoryItems?: Array<{ id?: string; itemName: string; quantity: number; category?: string | null; room?: string | null; notes?: string | null;
       measuredLengthM?: string | null; measuredWidthM?: string | null; measuredHeightM?: string | null }>;
    quoteServices?: Array<{ id?: string; serviceId?: string; service?: { id?: string; name?: string; nameEn?: string; nameEs?: string } }>;
    contactName?: string | null; contactEmail?: string | null; contactPhone?: string | null; updatedAt?: string | null; quoteReviewVersion?: number;
    preferredMoveDates?: string[]; blockedMoveDates?: string[];
    needsInsurance?: boolean | null; needsPacking?: boolean | null; needsUnpacking?: boolean | null; needsBox?: boolean | null;
    quoteAddOns?: Array<{ addOn?: { id?: string; nameEn?: string; nameEs?: string } }>;
     finalReview?: { endpointIdentities?: { fromPlaceId?: string | null; toPlaceId?: string | null; fromBranchId?: string | null; toBranchId?: string | null }; ancillarySelections?: Array<{ id: string; identity?: string; name?: string; nameEs?: string; active?: boolean; legacyFlag?: string | null; reconfirmed?: boolean }> } | null;
    user?: { fullName?: string | null; email?: string | null; phone?: string | null } | null;
     requiredVehicleVolumeM3?: number | string | null; requiredVehicleWeightKg?: number | null;
      requiredCrewCount?: number | null;
      inventoryLoad?: import("@shared/inventoryLoad").InventoryLoad;
     storageExistingAreaM2?: number | string | null; storageExistingHeightM?: number | string | null;
     storageContractStatus?: string | null; storageRentalIntent?: string | null; serviceMode?: string | null;
      storageBranchId?: string | null; storageBranchBrand?: string | null; storageBranchName?: string | null; storageMoveType?: string | null;
     storageBranchAddress?: string | null; storageBranchGooglePlaceId?: string | null; storageBranchSnapshot?: unknown;
     fromPlaceId?: string | null; toPlaceId?: string | null; fromBranchId?: string | null; toBranchId?: string | null;
    storageSizeLabel?: string | null; storageSizeM2?: number | string | null; storageSelectedUnitSnapshot?: Record<string, unknown> | null;
     storageReservationStatus?: string | null;
  };
  lang: "es" | "en";
  onSendPdf?: () => void;
  sendingPdf?: boolean;
  statusHistory?: Array<{
    toStatus: string;
    note: string | null;
    createdAt: string;
  }>;
  activeTab?: "stage" | "details" | "activity" | "finance";
  onNavigate?: (tab: "stage" | "details" | "activity" | "finance") => void;
};
const emptyBranchDetails = {
  storageExistingAreaM2: "", storageExistingHeightM: "", storageContractStatus: "", storageRentalIntent: "",
};

const terminalStages: QuoteStage[] = [QUOTE_STAGE.CLOSED_LOST, QUOTE_STAGE.CANCELLED, QUOTE_STAGE.EXPIRED];
const t = (lang: "es" | "en", es: string, en: string) => lang === "es" ? es : en;
const money = (value?: string | null, currency = "MXN") => `${formatAmount(value, "en-US")} ${currency}`;
const snapshotAddOnQuantities = (source: any): Record<string, Record<string, number>> => Object.fromEntries(
  (source?.finalReview?.ancillarySelections || [])
    .filter((item: any) => Object.prototype.hasOwnProperty.call(item, "itemQuantities") && item.itemQuantities && typeof item.itemQuantities === "object")
    .map((item: any) => [item.id, { ...item.itemQuantities }]),
);
const configuredCatalogTotal = (service: any, quantities: Record<string, number>) => {
  const selected = Object.fromEntries(Object.entries(quantities).filter(([, quantity]) => Number.isInteger(quantity) && quantity >= 1 && quantity <= 9999));
  if (!Object.keys(selected).length) return null;
  try {
    return ancillaryBreakdown([service], service.currency, "0", {}, { [service.id]: selected }).lines[0]?.amount || null;
  } catch { return null; }
};
const configuredCatalogItemAmount = (service: any, itemId: string, quantity: number) => {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) return null;
  try {
    return ancillaryBreakdown([service], service.currency, "0", {}, { [service.id]: { [itemId]: quantity } }).lines[0]?.itemLines?.[0]?.amount || null;
  } catch { return null; }
};

async function call(url: string, body: unknown) {
  const response = await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || "Request failed");
  return response.json();
}

type PaidHandoffData = {
  service: { id: string; serviceNumber?: string | null; stage: string; assignmentId: string | null } | null;
  confirmation: { id: string; status: string; providerId: string | null; safeError: string | null; reservation: { status: string; issues: string[]; assignmentId?: string | null }; currentReservation?: { status: string; issues?: string[]; assignmentId?: string | null } | null; payload: { offerRevisionId: string; offerVersion: number; amount: string | number; currency: string; serviceStart: string; timezone: string }; createdAt: string } | null;
  receipts: Array<{ id: string; amount: string | number; currency: string; status: string; reference: string | null }>;
};

function PaidHandoffSummary({ data, lang, onService, onRetry, retrying, retryError }: {
  data: PaidHandoffData; lang: "es" | "en"; onService: (id: string) => void; onRetry: () => void; retrying: boolean; retryError?: string;
}) {
  const tr = (es: string, en: string) => t(lang, es, en);
  const currency = (amount: string | number, code: string) => `${formatAmount(amount, lang)} ${code}`;
  const c = data.confirmation;
  const liveReservation = c?.currentReservation;
  const displayedReservation = liveReservation || c?.reservation;
  return <section data-testid="paid-handoff-summary" className="rounded-xl border border-[#d9d0df] bg-white p-4" aria-label={tr("Entrega de venta a operaciones", "Sales-to-operations handoff")}>
    {c?.payload?.serviceStart && <p className="mb-3 text-sm">{tr("Inicio acordado", "Agreed start")}: {new Date(c.payload.serviceStart).toLocaleString(lang === "es" ? "es-MX" : "en-US", { timeZone: c.payload.timezone || "UTC" })} · {c.payload.timezone || "UTC"} · {tr("Oferta", "Offer")} v{c.payload.offerVersion}</p>}
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[11px] font-bold uppercase tracking-[.16em] text-[#6d6075]">{tr("Entrega a Servicios", "Services handoff")}</p><h3 className="mt-1 font-semibold text-[#24152e]">{tr("Pago y comunicación con el cliente", "Payment & customer communication")}</h3><p className="mt-1 text-xs text-[#6d6075]">{tr("La evidencia confirma la reserva pagada; no acredita la realización del servicio ni la asignación de un mudancero.", "Payment evidence confirms the paid booking, not successful service performance or a mover assignment.")}</p></div>
      {data.service?.id ? <Button variant="outline" size="sm" onClick={() => onService(data.service!.id)}>{tr("Abrir servicio operativo", "Open operational service")} · {serviceReference(data.service.serviceNumber, lang)}<ArrowRight className="ml-2 h-4 w-4" /></Button> : <Badge variant="outline">{tr("Servicio no vinculado", "Service not linked")}</Badge>}
    </div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <div className="rounded-lg border border-[#d9d0df] bg-[#fbf9fb] p-3"><p className="text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{tr("Estado operativo", "Operational state")}</p>
        {data.service ? <><p className="mt-1 font-semibold text-[#24152e]">{data.service.stage || tr("Etapa no disponible", "Stage unavailable")}</p><p className="mt-1 text-xs text-[#6d6075]">{data.service.assignmentId ? tr("Asignación registrada", "Assignment recorded") : tr("Sin asignación registrada", "No assignment recorded")}</p></> : <p className="mt-1 text-sm text-[#6d6075]">{tr("El pago no creó ni asignó por sí solo un equipo.", "Payment alone did not create or assign a crew.")}</p>}
        {displayedReservation && <div className="mt-2 border-t border-[#e8e1e9] pt-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{liveReservation ? tr("Estado actual de la reserva", "Current reservation state") : tr("Estado de reserva registrado al confirmar", "Reservation state recorded at confirmation")}</p>
          <p className="mt-1 text-sm">{tr("Reserva", "Reservation")}: <strong>{displayedReservation.status || "—"}</strong></p>
          {(displayedReservation.issues?.length || ["pending", "failed", "review"].includes(displayedReservation.status)) ? <p className="mt-1 text-xs font-medium text-[#8e5a21]">{tr("Requiere seguimiento de operaciones; la reserva aún no equivale a una cuadrilla asignada.", "Operations follow-up is needed; the reservation does not mean a crew is assigned.")}</p> : null}
          {displayedReservation.issues?.length ? <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-[#8e5a21]">{displayedReservation.issues.map((issue, i) => <li key={`current-${i}-${issue}`}>{issue}</li>)}</ul> : null}
          {liveReservation && c?.reservation && <div className="mt-2 border-t border-[#e8e1e9] pt-2"><p className="text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{tr("Resultado histórico al confirmar", "Historical confirmation outcome")}</p><p className="mt-1 text-sm">{tr("Reserva", "Reservation")}: <strong>{c.reservation.status || "—"}</strong></p>{c.reservation.issues?.length > 0 && <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-[#6d6075]">{c.reservation.issues.map((issue, i) => <li key={`audit-${i}-${issue}`}>{issue}</li>)}</ul>}</div>}
        </div>}
      </div>
      <div className="rounded-lg border border-[#d9d0df] p-3"><p className="text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{tr("Comunicación al cliente", "Customer communication")}</p>
        {c ? <><div className="mt-1 flex flex-wrap items-center gap-2"><Badge variant="outline">{c.status.replaceAll("_", " ")}</Badge><span className="text-xs text-[#6d6075]">{c.createdAt ? new Date(c.createdAt).toLocaleDateString(lang === "es" ? "es-MX" : "en-US") : ""}</span></div>{c.safeError && <p className="mt-2 text-sm text-[#8e352c]">{c.safeError}</p>}
          {c.status === "failed" && <Button className="mt-3" size="sm" onClick={onRetry} disabled={retrying}><RefreshCw className={`mr-2 h-4 w-4 ${retrying ? "animate-spin" : ""}`} />{retrying ? tr("Reintentando…", "Retrying…") : tr("Reintentar comunicación", "Retry communication")}</Button>}
          {retryError && <p role="alert" className="mt-2 text-xs text-[#8e352c]">{retryError}</p>}
          {c.status === "pending" && <p className="mt-2 text-xs text-[#6d6075]">{tr("Comunicación pendiente; espera la actualización del proveedor.", "Communication is pending; wait for the provider update.")}</p>}
          {c.status === "suppressed" && <p className="mt-2 text-xs text-[#6d6075]">{tr("Comunicación suprimida; no se enviará ni se puede reintentar desde aquí.", "Communication was suppressed; it cannot be sent or retried here.")}</p>}
          {c.status === "failed" && <p className="mt-2 text-xs text-[#6d6075]">{tr("El intento falló. Solo este estado permite un reintento explícito.", "The attempt failed. Only this state allows an explicit retry.")}</p>}
          {c.status === "review" && <p className="mt-2 text-xs text-[#6d6075]">{tr("En revisión; no se puede enviar ni reintentar desde aquí.", "Under review; it cannot be sent or retried here.")}</p>}
        </> : <p className="mt-1 text-sm text-[#6d6075]">{tr("Aún no hay confirmación de comunicación.", "No communication confirmation is recorded yet.")}</p>}
      </div>
    </div>
    <div className="mt-3 rounded-lg border border-[#d9d0df] p-3"><p className="text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{tr("Comprobantes de pago verificados", "Verified payment receipts")}</p>
      {data.receipts.length ? <div className="mt-2 divide-y divide-[#eee7ef]">{data.receipts.map(item => <div key={item.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span className="font-semibold">{currency(item.amount, item.currency)} <span className="font-normal text-[#6d6075]">· {item.status}</span></span><span className="text-[#6d6075]">{item.reference || "—"}</span></div>)}</div> : <p className="mt-1 text-sm text-[#6d6075]">{tr("Sin comprobantes devueltos en el resumen.", "No receipts returned in the summary.")}</p>}
    </div>
  </section>;
}

export function AdminCommercialLifecycle({ quoteId, quote, lang, statusHistory = [], activeTab = "stage", onNavigate }: Props) {
  const savedEndpoints = reviewRouteEndpoints(quote || {});
  const { user, sessionData } = useAuth();
  const principal = sessionData?.isImpersonated ? sessionData.operatorAccess : user;
  const canContinue = canContinueAssistedQuote(principal?.effectivePermissions || [],
    sessionData?.isImpersonated ? undefined : user?.id, quote || {});
  const [, setLocation] = useLocation();
  const serviceWorkspace = new URLSearchParams(useSearch()).get("workspace");
  const queryClient = useQueryClient();
  const stage = quoteStageForRecord(quote || {});
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspaceEditorMode, setWorkspaceEditorMode] = useState<"all" | "route" | "services">("all");
  const [moveOutDisclosureOpen, setMoveOutDisclosureOpen] = useState(false);
  const [coverageRecoveryOpen,setCoverageRecoveryOpen]=useState(false);
  const [coverageFailure,setCoverageFailure]=useState<CoverageResult|null>(null);
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [inventoryChatBusy, setInventoryChatBusy] = useState(false);
  // Editors currently live in mutually exclusive layouts. Track each source
  // independently so a newly mounted pristine editor can never clear another
  // editor's pending evidence if the layout changes.
  const [contactEditorPending, setContactEditorPending] = useState<Record<string, boolean>>({});
  const contactEditsPending = ["legacy", "guided"].some(editor => contactEditorPending[`${quoteId}:${editor}`]);
  const reportContactPending = (editor: "legacy" | "guided", pending: boolean) =>
    setContactEditorPending(current => ({ ...current, [`${quoteId}:${editor}`]: pending }));
  const contactSavePending = useIsMutating({ mutationKey: ["save-review-contact", quoteId] }) > 0;
  const reviewWritePending = useIsMutating({ mutationKey: ["save-final-review", quoteId] }) > 0;
  const calculationPending = useIsMutating({ mutationKey: ["recalculate-review", quoteId] }) > 0;
  const [reopenInventoryOpen, setReopenInventoryOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [workspaceReason, setWorkspaceReason] = useState("");
  const [intake, setIntake] = useState(() => ({
    contactName: quote?.contactName || "", contactEmail: quote?.contactEmail || "", contactPhone: quote?.contactPhone || "",
    fromAddress: quote?.fromAddress || "", toAddress: quote?.toAddress || "", moveDate: quote?.moveDate?.slice(0, 10) || "",
    fromPlaceId: savedEndpoints.from.placeId || "", toPlaceId: savedEndpoints.to.placeId || "",
    fromBranchId: savedEndpoints.from.branchId || "", toBranchId: savedEndpoints.to.branchId || "",
    storageExistingAreaM2: quote?.storageExistingAreaM2 == null ? "" : String(quote.storageExistingAreaM2), storageExistingHeightM: quote?.storageExistingHeightM == null ? "" : String(quote.storageExistingHeightM),
    storageSizeLabel: quote?.storageSizeLabel || "", storageSizeM2: quote?.storageSizeM2 == null ? "" : String(quote.storageSizeM2),
    storageContractStatus: quote?.storageContractStatus || "", storageRentalIntent: quote?.storageRentalIntent || "",
    moveAvailabilityStart: quote?.moveAvailabilityStart || "", moveAvailabilityEnd: quote?.moveAvailabilityEnd || "",
    preferredMoveDates: quote?.preferredMoveDates?.join(", ") || "", blockedMoveDates: quote?.blockedMoveDates?.join(", ") || "",
    homeSize: quote?.homeSize || "", storageOption: quote?.storageOption || "", clientNotes: quote?.clientNotes || "",
    needsInsurance: !!quote?.needsInsurance, needsPacking: !!quote?.needsPacking, needsUnpacking: !!quote?.needsUnpacking, needsBox: !!quote?.needsBox,
  }));
  const [attachmentError, setAttachmentError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [inventoryDraft, setInventoryDraft] = useState<any[]>(quote?.inventoryItems || []);
  const [selectedAddOnIds, setSelectedAddOnIds] = useState<string[]>(quote?.quoteAddOns?.map(item => item.addOn?.id).filter(Boolean) as string[] || []);
  const [selectedAddOnQuantities, setSelectedAddOnQuantities] = useState<Record<string, Record<string, number>>>(() => snapshotAddOnQuantities(quote));
  const [reconfirmUnavailableIds, setReconfirmUnavailableIds] = useState<string[]>([]);
  const restoredAncillaryQuote = useRef("");
  const seenAddOns = useRef(new Map<string, any>());
  const workspaceDirty = useRef(false);
  const draftReviewVersion = useRef(quote?.quoteReviewVersion || 0);
  const ownSavedVersion = useRef<number | null>(null);
  const [workspaceConflict, setWorkspaceConflict] = useState(false);
  const previousWorkspacePermission = useRef<boolean | undefined>(undefined);

  const service = useQuery({ queryKey: [`/api/admin/services?quoteId=${quoteId}`], queryFn: async () => {
    const response = await fetch(`/api/admin/services?quoteId=${quoteId}`, { credentials: "include" });
    if (!response.ok) throw new Error("Could not check linked service");
    const body = await response.json(); const rows = body.services || body.data || body;
    return Array.isArray(rows) ? rows[0] || null : null;
  }});
  const attachments = useQuery({ queryKey: [`/api/admin/quotes/${quoteId}/attachments`], enabled: stage !== QUOTE_STAGE.SUBMITTED_NEW || activeTab === "details", queryFn: async () => {
    const response = await fetch(`/api/admin/quotes/${quoteId}/attachments`, { credentials: "include" });
    if (!response.ok) throw new Error("Could not load customer files");
    const body = await response.json(); return (body.attachments || body.data || body) as Array<{ id: string; fileName: string; mimeType: string; fileSize: number; createdAt: string }>;
  }});
  const workspace = useQuery({ queryKey: [`/api/admin/quotes/${quoteId}/review-workspace`], enabled: !!quoteId, queryFn: async () => {
    const response = await fetch(`/api/admin/quotes/${quoteId}/review-workspace`, { credentials: "include" });
    if (!response.ok) throw new Error("Could not load review permissions");
    return response.json() as Promise<{ editable: boolean; lockReason?: string | null; availability?: "setup_required" }>;
  }});
  const officialBranches = useQuery<{ branches: UStorageBranch[] }>({
    queryKey: ["/api/ustorage/branches"],
    enabled: stage !== QUOTE_STAGE.SUBMITTED_NEW || workspaceOpen,
    queryFn: async () => {
      const response = await fetch("/api/ustorage/branches", { credentials: "include" });
      if (!response.ok) throw new Error("Could not load official branches");
      return response.json();
    },
  });
  const selectedBranchId = intake.fromBranchId || intake.toBranchId;
  useEffect(() => { setMoveOutDisclosureOpen(false); }, [selectedBranchId, quoteId]);
  useEffect(() => { setContactEditorPending({}); }, [quoteId]);
  const branchSizes = useReportedStorageSizes(selectedBranchId || null,
    workspaceOpen && (intake.storageContractStatus === "existing" || !!intake.fromBranchId));
  // Operational truck requirements are not a fresh inventory measurement.
  const assessmentVolume = quote?.inventoryLoad?.volumeComplete
    && JSON.stringify(inventoryDraft) === JSON.stringify(quote.inventoryItems || [])
    ? quote.inventoryLoad.volumeM3 : null;
  const addOnCatalog = useQuery({
    queryKey: [`/api/admin/quotes/${quoteId}/addon-catalog`],
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/addon-catalog`, { credentials: "include" });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || "Could not load add-on review catalog");
      return response.json();
    },
    enabled: !!quoteId && (stage !== QUOTE_STAGE.SUBMITTED_NEW || activeTab === "details" || workspaceOpen),
  });
  const reviewCatalogItems: any[] = [
    ...(addOnCatalog.data?.addOns || []),
    ...(addOnCatalog.data?.retainedSelections || []).filter((item: any) =>
      !(addOnCatalog.data?.addOns || []).some((choice: any) => choice.id === item.id && choice.priceReady !== false)),
  ];
  const currentChoices: any[] = (addOnCatalog.data?.addOns || []).filter((item: any) => item.active && !item.retired);
  const retainedChoices = selectedAddOnIds.filter(id => !currentChoices.some(item => item.id === id && item.priceReady !== false))
    .map(id => ({ ...(seenAddOns.current.get(id) || ancillarySummarySelections(quote || {}).find(item => item.id === id) ||
      { id, name: id, nameEs: id }), ...reviewCatalogItems.find(item => item.id === id && item.unavailable),
      id, unavailable: true }));
  useEffect(() => {
    for (const item of reviewCatalogItems) seenAddOns.current.set(item.id, item);
  }, [addOnCatalog.data]);
  const commercial = useQuery<{ stage: CommercialState; workQueueStage?: CommercialState; administrativelyAdvanced?: boolean; advancedWithoutSending?: boolean; fallback?: boolean; lossClosure?: { reasonCode: string; explanation: string; previousState: string; offerRevisionId: string | null; actorId: string; createdAt: string } | null }>({
    queryKey: [`/api/admin/quotes/${quoteId}/commercial`],
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/commercial`, { credentials: "include" });
      if (!response.ok) throw new Error("Commercial stage unavailable");
      return response.json();
    },
    enabled: !!quoteId,
  });
  const paidHandoff = useQuery<PaidHandoffData>({
    queryKey: [`/api/admin/quotes/${quoteId}/paid-handoff`],
    enabled: !!quoteId && (commercial.data?.stage === "confirmed" || hasCommercialConfirmation(quote || {})),
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/paid-handoff`, { credentials: "include" });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || "Could not load paid handoff");
      return response.json();
    },
  });
  const adjustmentSummary = useQuery<{ adjustments?: { pending?: { id: string } | null; reconciliationRequired?: boolean } }>({
    queryKey: [`/api/admin/quotes/${quoteId}/finance`],
    enabled: !!quoteId && commercial.data?.stage === "confirmed",
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/finance`, { credentials: "include" });
      if (!response.ok) throw new Error("Adjustment summary unavailable");
      return response.json();
    },
  });
  const retryPaidHandoff = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/paid-handoff/communication/retry`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || "Retry failed");
      return response.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/paid-handoff`] }),
  });
  const reviewDetails = useQuery<{
    details?: { originAccess?: string; destinationAccess?: string; agreedHours?: string; specialRequirements?: string };
    contactOutcome?: string; callSummary?: { text?: string }; checklist?: Record<string, boolean>; checkEvidence?: Record<string, any>;
    guidedPriceEvidence?: { id?: string | null; amount?: string | null; currency?: string | null; appointmentInstant?: string | null; actorId?: string | null; actorName?: string | null; at?: string | null };
    missing?: string[];
    preparationDraft?: Record<string, string | boolean | null>;
    estimateApplicability?: EstimateApplicability;
    offers?: Array<{ supersededAt?: string | null; acceptedAt?: string | null; deliveryState?: string | null; sentAt?: string | null }>;
  }>({
    queryKey: [`/api/admin/quotes/${quoteId}/final-review`],
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/final-review`, { credentials: "include" });
      if (!response.ok) throw new Error("Review details unavailable");
      return response.json();
    },
    enabled: !!quoteId && (activeTab === "details" || stage === QUOTE_STAGE.UNDER_REVIEW) &&
      (quote?.workflowMode === "dispatch" || stage === QUOTE_STAGE.SUBMITTED_NEW || stage === QUOTE_STAGE.UNDER_REVIEW),
  });
  const guidedSourcing = useQuery<{ required?: boolean; route?: string | null; issue?: string | null;
    version?: number; reviewVersion?: number; current?: {
    id: string; status: string; method?: string; issue?: string | null;
    respondedBy?: string | { id?: string | null; name?: string | null } | null; respondedAt?: string | null;
    confirmation?: { confirmedAt?: string; actorId?: string } | null;
  } | null }>({
    queryKey: [`/api/admin/quotes/${quoteId}/sourcing`],
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/sourcing`, { credentials: "include" });
      if (!response.ok) throw new Error("Sourcing status unavailable");
      return response.json();
    },
    enabled: !!quoteId && stage === QUOTE_STAGE.UNDER_REVIEW,
  });
  const guidedManual = useManualSourcing(quoteId, !!quoteId && stage === QUOTE_STAGE.UNDER_REVIEW);
  useEffect(() => {
    if (!quote) return;
    if (workspaceDirty.current && ownSavedVersion.current !== quote.quoteReviewVersion) {
      if (draftReviewVersion.current !== (quote.quoteReviewVersion || 0)) setWorkspaceConflict(true);
      return;
    }
    ownSavedVersion.current = null;
    draftReviewVersion.current = quote.quoteReviewVersion || 0;
     setIntake({ contactName: quote.contactName || "", contactEmail: quote.contactEmail || "", contactPhone: quote.contactPhone || "", fromAddress: quote.fromAddress || "", toAddress: quote.toAddress || "", moveDate: quote.moveDate?.slice(0, 10) || "", fromPlaceId: savedEndpoints.from.placeId || "", toPlaceId: savedEndpoints.to.placeId || "", fromBranchId: savedEndpoints.from.branchId || "", toBranchId: savedEndpoints.to.branchId || "", storageExistingAreaM2: quote.storageExistingAreaM2 == null ? "" : String(quote.storageExistingAreaM2), storageExistingHeightM: quote.storageExistingHeightM == null ? "" : String(quote.storageExistingHeightM), storageSizeLabel: quote.storageSizeLabel || "", storageSizeM2: quote.storageSizeM2 == null ? "" : String(quote.storageSizeM2), storageContractStatus: quote.storageContractStatus || "", storageRentalIntent: quote.storageRentalIntent || "", moveAvailabilityStart: quote.moveAvailabilityStart || "", moveAvailabilityEnd: quote.moveAvailabilityEnd || "", preferredMoveDates: quote.preferredMoveDates?.join(", ") || "", blockedMoveDates: quote.blockedMoveDates?.join(", ") || "", homeSize: quote.homeSize || "", storageOption: quote.storageOption || "", clientNotes: quote.clientNotes || "", needsInsurance: !!quote.needsInsurance, needsPacking: !!quote.needsPacking, needsUnpacking: !!quote.needsUnpacking, needsBox: !!quote.needsBox });
    setInventoryDraft(quote.inventoryItems || []);
    setSelectedAddOnIds(restoreAncillaryIds(quote, reviewCatalogItems.length ? reviewCatalogItems : ancillarySummarySelections(quote)));
    setSelectedAddOnQuantities(snapshotAddOnQuantities(quote));
    setReconfirmUnavailableIds([]);
  }, [quote?.id, quote?.updatedAt]);
  useEffect(() => {
    const items = reviewCatalogItems;
    if (!items.length || !quote) return;
    const key = `${quoteId}:${quote.updatedAt}`;
    const restore = restoredAncillaryQuote.current !== key;
    restoredAncillaryQuote.current = key;
    if (workspaceDirty.current) return;
    setSelectedAddOnIds(current => canonicalAncillaryIds(restore ? restoreAncillaryIds(quote, items) : current, items));
  }, [addOnCatalog.data, quote?.id, quote?.updatedAt]);
  const reviewMutation = useMutation({
    mutationFn: async () => {
      if (workspaceConflict) throw new Error(t(lang, "La cotización cambió. Descarta los cambios para cargar la revisión vigente.", "The quote changed. Discard edits to load the current revision."));
      const routeOnly = workspaceOpen && workspaceEditorMode === "route";
      const savedInventory = inventoryDraft.map(({ id, quoteId: _quoteId, ...item }) => ({
        ...item,
        ...(id && !String(id).startsWith("draft-") ? { id } : {}),
      }));
      const requestIntake = stage === QUOTE_STAGE.UNDER_REVIEW
        ? Object.fromEntries(Object.entries(intake).filter(([key]) =>
          !["contactName", "contactEmail", "contactPhone"].includes(key)))
        : intake;
      for (const measurement of routeOnly && !storagePresent ? [] : [intake.storageExistingAreaM2, intake.storageExistingHeightM, intake.storageSizeM2]) {
        if (measurement.trim() && positiveStorageMeasurement(measurement) === null)
          throw new Error(t(lang, "Las medidas deben ser números finitos mayores que cero.", "Measurements must be finite numbers greater than zero."));
      }
      const normalizedIntake = {
        ...requestIntake,
        needsInsurance: (addOnCatalog.data?.addOns || []).some((item: any) => selectedAddOnIds.includes(item.id) && item.legacyFlag === "needsInsurance"),
        needsBox: (addOnCatalog.data?.addOns || []).some((item: any) => selectedAddOnIds.includes(item.id) && item.legacyFlag === "needsBox"),
        needsPacking: (addOnCatalog.data?.addOns || []).some((item: any) => selectedAddOnIds.includes(item.id) && item.legacyFlag === "needsPacking"),
        needsUnpacking: (addOnCatalog.data?.addOns || []).some((item: any) => selectedAddOnIds.includes(item.id) && item.legacyFlag === "needsUnpacking"),
        moveDate: intake.moveDate || null,
        moveAvailabilityStart: intake.moveAvailabilityStart || null,
        moveAvailabilityEnd: intake.moveAvailabilityEnd || null,
        fromPlaceId: intake.fromPlaceId || null,
        toPlaceId: intake.toPlaceId || null,
        fromBranchId: intake.fromBranchId || null,
        toBranchId: intake.toBranchId || null,
        storageExistingAreaM2: positiveStorageMeasurement(intake.storageExistingAreaM2)?.toString() ?? null,
        storageExistingHeightM: positiveStorageMeasurement(intake.storageExistingHeightM)?.toString() ?? null,
        storageSizeLabel: intake.storageSizeLabel || null,
        storageSizeM2: positiveStorageMeasurement(intake.storageSizeM2)?.toString() ?? null,
        storageContractStatus: intake.fromBranchId ? "existing" : intake.storageContractStatus || null,
        storageRentalIntent: intake.fromBranchId || intake.storageContractStatus === "existing" ? "no_reservation" : intake.storageRentalIntent || null,
        preferredMoveDates: intake.preferredMoveDates.split(",").map(value => value.trim()).filter(Boolean),
        blockedMoveDates: intake.blockedMoveDates.split(",").map(value => value.trim()).filter(Boolean),
        storageOption: intake.storageOption || null,
        clientNotes: intake.clientNotes || null,
      };
       const addOnQuantities = Object.fromEntries(selectedAddOnIds
         .filter(id => Object.keys(selectedAddOnQuantities[id] || {}).length > 0)
         .map(id => [id, selectedAddOnQuantities[id]]));
       // Route corrections must not serialize hidden date, service or inventory
       // forms: a date-only input would truncate an unchanged saved instant.
       const routeKeys = ["fromAddress", "toAddress", "fromPlaceId", "toPlaceId", "fromBranchId", "toBranchId",
         ...(storagePresent ? ["storageExistingAreaM2", "storageExistingHeightM", "storageSizeLabel", "storageSizeM2",
           "storageContractStatus", "storageRentalIntent"] : [])];
       const scopedIntake = routeOnly ? Object.fromEntries(Object.entries(normalizedIntake)
         .filter(([key]) => routeKeys.includes(key))) : normalizedIntake;
       const response = await fetch(`/api/admin/quotes/${quoteId}/review-workspace`, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" },
         // Legacy base-service links are saved scope, not editable extras. Omission
         // preserves every association, including inactive services, on the server.
         body: JSON.stringify({ expectedReviewVersion: draftReviewVersion.current, reason: workspaceReason || undefined,
           intake: scopedIntake, ...(routeOnly ? {} : { inventoryItems: savedInventory, addOnIds: selectedAddOnIds,
             addOnQuantities, reconfirmUnavailableIds }) }) });
       if (!response.ok) {
         const problem=await response.json().catch(()=>null);
         if(problem?.code?.startsWith("COVERAGE_")) setCoverageFailure({...problem,ok:false});
         throw new Error(problem?.message || "Could not save workspace");
       }
      return response.json();
    },
    onSuccess: (result) => {
      if (workspaceEditorMode === "route") document.dispatchEvent(new CustomEvent("review-addresses-saved",
        { detail: { quoteId, version: result.quote?.quoteReviewVersion } }));
      workspaceDirty.current = false;
      ownSavedVersion.current = result.quote?.quoteReviewVersion ?? null;
      setWorkspaceConflict(false);
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] });
      setWorkspaceOpen(false); setInventoryOpen(false); setWorkspaceReason("");
    },
  });
  const reopenInventoryMutation = useMutation({
    mutationFn: () => call(`/api/admin/quotes/${quoteId}/reopen-inventory-revision`, {
      expectedReviewVersion: quote?.quoteReviewVersion || 0,
      reason: reopenReason,
    }),
    onSuccess: async () => {
      setWorkspaceReason(reopenReason);
      setReopenInventoryOpen(false);
      setReopenReason("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/review-workspace`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
      ]);
      setInventoryOpen(true);
    },
  });
  const recalculateMutation = useMutation({
    mutationKey: ["recalculate-review", quoteId],
    mutationFn: async () => {
      const saved = changedFields.length ? await reviewMutation.mutateAsync() : null;
      return call(`/api/admin/quotes/${quoteId}/review-workspace/recalculate`, {
        expectedReviewVersion: saved?.quote?.quoteReviewVersion ?? quote?.quoteReviewVersion ?? 0,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] });
    },
  });
  const uploadAttachment = async (file: File) => {
    setAttachmentError("");
    if (file.size > 10 * 1024 * 1024) { setAttachmentError(t(lang, "El archivo supera el límite de 10 MB.", "File exceeds the 10 MB limit.")); return; }
    const extension = file.name.split(".").pop()?.toLowerCase();
    const mimeByExtension: Record<string, string> = {
      csv: "text/csv", doc: "application/msword",
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      xls: "application/vnd.ms-excel",
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    };
    const mimeType = (extension && mimeByExtension[extension]) || file.type;
    const accepted = /^(image\/(jpeg|png|webp)|application\/pdf|text\/plain|text\/csv|application\/msword|application\/vnd\.ms-excel|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))$/.test(mimeType);
    try {
      if (!accepted) { setAttachmentError(t(lang, "Tipo de archivo no compatible.", "Unsupported file type.")); return; }
      setUploading(true);
      const dataBase64 = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1] || ""); reader.onerror = () => reject(new Error("Could not read file")); reader.readAsDataURL(file); });
      const response = await fetch(`/api/admin/quotes/${quoteId}/attachments`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName: file.name, mimeType, fileSize: file.size, dataBase64 }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || "Upload failed");
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/attachments`] });
    } catch (error) { setAttachmentError((error as Error).message); } finally { setUploading(false); }
  };
  const deleteAttachment = async (id: string) => {
    setAttachmentError("");
    try { const response = await fetch(`/api/admin/quotes/${quoteId}/attachments/${id}`, { method: "DELETE", credentials: "include" }); if (!response.ok) throw new Error("Delete failed"); queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/attachments`] }); }
    catch (error) { setAttachmentError((error as Error).message); }
  };
  const offerAllowed = commercial.isSuccess && !commercial.isFetching && !commercial.isError && commercial.data?.stage === "under_review" &&
    quote?.workflowMode === "dispatch" && stage === QUOTE_STAGE.UNDER_REVIEW && service.isSuccess && !service.data?.id;
  // Manual commercial commands live in CommercialGuardControls, where the
  // server supplies evidence/permission-specific blocked reasons.
  const locked = stage === QUOTE_STAGE.CLOSED_WON || terminalStages.includes(stage) || !!service.data?.id;
  const outcomeEntry = terminalStages.includes(stage)
    ? [...statusHistory].reverse().find(entry => normalizeQuoteStage(entry.toStatus) === stage)
    : undefined;
  const date = (value?: string | null) => !value ? "—" : /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? formatCalendarDate(value, lang) : formatAppointment(value, { timezone: "UTC" }, lang);
  const hasSnapshotOffer = !!(quote?.offers || quote?.offerHistory || []).some((offer: any) => !!offer?.snapshot);
  const editable = commercial.isSuccess && ["draft", "under_review"].includes(commercial.data?.stage || "") &&
    workspace.isSuccess && workspace.data?.editable === true && !locked && !hasSnapshotOffer &&
    (stage === QUOTE_STAGE.DRAFT || stage === QUOTE_STAGE.UNDER_REVIEW);
  const unavailableSelectedIds = selectedAddOnIds.filter(id => {
    return !currentChoices.some(item => item.id === id && item.priceReady !== false);
  });
  const invalidCatalogQuantitySelections = selectedAddOnIds.flatMap(serviceId => {
    const catalogItem = currentChoices.find((item: any) => item.id === serviceId);
    if (unavailableSelectedIds.includes(serviceId)) return [];
    if (!catalogItem || catalogItem.pricingMode !== "catalog") return [];
    const itemById = new Map<string, any>((catalogItem.items || []).map((item: any) => [item.id, item] as [string, any]));
    return Object.entries(selectedAddOnQuantities[serviceId] || {})
      .filter(([itemId, quantity]) => !itemById.get(itemId)?.active || !Number.isInteger(quantity) || quantity < 1 || quantity > 9999)
      .map(([itemId, quantity]) => ({
        serviceId, itemId, quantity, name: itemById.get(itemId)?.name || itemId,
        nameEs: itemById.get(itemId)?.nameEs || itemById.get(itemId)?.name || itemId,
      }));
  });
  const unconfirmedUnavailableIds = unavailableSelectedIds.filter(id => {
    const catalogItem = retainedChoices.find((item: any) => item.id === id);
    return !reconfirmUnavailableIds.includes(id) && !catalogItem?.reconfirmed;
  });
  const canReopenInventory = !hasSnapshotOffer && ([QUOTE_STAGE.SENT, QUOTE_STAGE.AWAITING_DECISION] as QuoteStage[]).includes(stage)
    && service.isSuccess && !service.data?.id;
  const updateAddOnQuantity = (serviceId: string, itemId: string, raw: string) => {
    const quantity = Math.min(9999, Math.max(0, Math.floor(Number(raw) || 0)));
    setSelectedAddOnQuantities(current => {
      const serviceQuantities = { ...(current[serviceId] || {}) };
      if (quantity === 0) delete serviceQuantities[itemId];
      else serviceQuantities[itemId] = quantity;
      const next = { ...current };
      if (Object.keys(serviceQuantities).length) next[serviceId] = serviceQuantities;
      else delete next[serviceId];
      return next;
    });
  };
  const removeAddOnSelection = (id: string) => {
    setSelectedAddOnIds(ids => ids.filter(value => value !== id));
    setSelectedAddOnQuantities(current => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    setReconfirmUnavailableIds(ids => ids.filter(value => value !== id));
  };
  const openInventory = () => {
    if (canReopenInventory) setReopenInventoryOpen(true);
    else setInventoryOpen(true);
  };
  const changedFields = Object.entries(intake).filter(([key, value]) => value !== ({
     contactName: quote?.contactName || "", contactEmail: quote?.contactEmail || "", contactPhone: quote?.contactPhone || "",
     fromAddress: quote?.fromAddress || "", toAddress: quote?.toAddress || "", moveDate: quote?.moveDate?.slice(0, 10) || "",
     fromPlaceId: savedEndpoints.from.placeId || "", toPlaceId: savedEndpoints.to.placeId || "",
     fromBranchId: savedEndpoints.from.branchId || "", toBranchId: savedEndpoints.to.branchId || "",
     storageExistingAreaM2: quote?.storageExistingAreaM2 == null ? "" : String(quote.storageExistingAreaM2), storageExistingHeightM: quote?.storageExistingHeightM == null ? "" : String(quote.storageExistingHeightM),
      storageSizeLabel: quote?.storageSizeLabel || "", storageSizeM2: quote?.storageSizeM2 == null ? "" : String(quote.storageSizeM2),
     storageContractStatus: quote?.storageContractStatus || "", storageRentalIntent: quote?.storageRentalIntent || "",
    moveAvailabilityStart: quote?.moveAvailabilityStart || "", moveAvailabilityEnd: quote?.moveAvailabilityEnd || "", homeSize: quote?.homeSize || "",
    preferredMoveDates: quote?.preferredMoveDates?.join(", ") || "", blockedMoveDates: quote?.blockedMoveDates?.join(", ") || "",
    storageOption: quote?.storageOption || "", clientNotes: quote?.clientNotes || "", needsInsurance: !!quote?.needsInsurance, needsPacking: !!quote?.needsPacking,
    needsUnpacking: !!quote?.needsUnpacking, needsBox: !!quote?.needsBox,
  } as any)[key]).map(([key]) => key);
  if (JSON.stringify(inventoryDraft.map(({ id: _id, quoteId: _quoteId, ...item }: any) => item)) !== JSON.stringify((quote?.inventoryItems || []).map(({ id: _id, quoteId: _quoteId, ...item }: any) => item))) changedFields.push("inventoryItems");
   const originalAddOnIds = restoreAncillaryIds(quote || {}, reviewCatalogItems.length ? reviewCatalogItems : ancillarySummarySelections(quote || {})).sort();
  if (JSON.stringify([...selectedAddOnIds].sort()) !== JSON.stringify(originalAddOnIds)) changedFields.push("addOnIds");
  const originalAddOnQuantities = snapshotAddOnQuantities(quote);
  if (JSON.stringify(selectedAddOnQuantities) !== JSON.stringify(originalAddOnQuantities)) changedFields.push("addOnQuantities");
  useEffect(() => { workspaceDirty.current = changedFields.length > 0; },
    [intake, inventoryDraft, selectedAddOnIds, selectedAddOnQuantities, reconfirmUnavailableIds]);
  const resetWorkspaceDraft = () => {
    if (!quote) return;
    workspaceDirty.current = false;
    draftReviewVersion.current = quote.quoteReviewVersion || 0;
    setWorkspaceConflict(false);
    setIntake({
       contactName: quote.contactName || "", contactEmail: quote.contactEmail || "", contactPhone: quote.contactPhone || "",
       fromAddress: quote.fromAddress || "", toAddress: quote.toAddress || "", moveDate: quote.moveDate?.slice(0, 10) || "",
       fromPlaceId: savedEndpoints.from.placeId || "", toPlaceId: savedEndpoints.to.placeId || "",
       fromBranchId: savedEndpoints.from.branchId || "", toBranchId: savedEndpoints.to.branchId || "",
       storageExistingAreaM2: quote.storageExistingAreaM2 == null ? "" : String(quote.storageExistingAreaM2), storageExistingHeightM: quote.storageExistingHeightM == null ? "" : String(quote.storageExistingHeightM),
        storageSizeLabel: quote.storageSizeLabel || "", storageSizeM2: quote.storageSizeM2 == null ? "" : String(quote.storageSizeM2),
       storageContractStatus: quote.storageContractStatus || "", storageRentalIntent: quote.storageRentalIntent || "",
      moveAvailabilityStart: quote.moveAvailabilityStart || "", moveAvailabilityEnd: quote.moveAvailabilityEnd || "",
      preferredMoveDates: quote.preferredMoveDates?.join(", ") || "", blockedMoveDates: quote.blockedMoveDates?.join(", ") || "",
      homeSize: quote.homeSize || "", storageOption: quote.storageOption || "", clientNotes: quote.clientNotes || "",
      needsInsurance: !!quote.needsInsurance, needsPacking: !!quote.needsPacking, needsUnpacking: !!quote.needsUnpacking, needsBox: !!quote.needsBox,
    });
    setInventoryDraft(quote.inventoryItems || []);
      setSelectedAddOnIds(restoreAncillaryIds(quote, reviewCatalogItems.length ? reviewCatalogItems : ancillarySummarySelections(quote)));
      setSelectedAddOnQuantities(snapshotAddOnQuantities(quote));
      setReconfirmUnavailableIds([]);
    setWorkspaceReason("");
  };
  useEffect(() => {
    if (previousWorkspacePermission.current !== undefined && previousWorkspacePermission.current !== workspace.data?.editable) {
      resetWorkspaceDraft();
      setWorkspaceOpen(false);
      setInventoryOpen(false);
    }
    previousWorkspacePermission.current = workspace.data?.editable;
  }, [workspace.data?.editable]);
  const storageIsNone = [quote?.storageMoveType, quote?.storageOption].some(value =>
    typeof value === "string" && ["none", "no_storage", "without_storage", "no storage"].includes(value.trim().toLowerCase()));
  const storagePresent = !storageIsNone && [quote?.storageMoveType, quote?.storageOption, quote?.storageBranchId]
    .some(value => typeof value === "string" && !!value.trim() && !["none", "no_storage", "without_storage", "no storage"].includes(value.trim().toLowerCase()));
  const showWorkspaceRoute = workspaceEditorMode !== "services";
  const showWorkspaceServices = workspaceEditorMode !== "route";
  const showWorkspaceFullIntake = workspaceEditorMode === "all";
  const showWorkspaceStorage = showWorkspaceFullIntake || (workspaceEditorMode === "route" && storagePresent);
  // Stage workspace follows the team work-queue placement shared with Sales.
  // `commercial.data.stage` (stored classification) still gates edits and offers.
  const commercialStage = !commercial.isError && (commercial.data?.workQueueStage || commercial.data?.stage) || "needs_review";
  const advancedWithoutSending = !commercial.isError && commercialStage === "sent" && commercial.data?.advancedWithoutSending === true;
  // Keep the last successfully verified stage during a background refresh.
  // Gating mount on isFetching makes Nueva's shared observer refetch/unmount in a loop.
  const commercialVerified = commercial.isSuccess && !commercial.isError;
  const stageMessages: Record<CommercialState, { title: string; summary: string; action: string }> = {
    draft: {
      title: t(lang, "Iniciada · completar con el cliente", "Started · complete with the customer"),
      summary: t(lang, "La mudanza está iniciada, pero no enviada. Completa ruta, fechas, inventario y contacto con el cliente antes de formalizar la solicitud.", "The move has been started but not submitted. Complete route, dates, inventory and contact with the customer before submitting the request."),
      action: t(lang, "Continuar con el cliente", "Continue with customer"),
    },
    needs_review: {
      title: t(lang, "Conciliar registro histórico", "Reconcile historical record"),
      summary: t(lang, "La etapa no se puede inferir de etiquetas históricas. Revisa la evidencia antes de cambiar el estado.", "The stage cannot be inferred from historical labels. Review evidence before changing state."),
      action: t(lang, "Ver todos los detalles", "Review all details"),
    },
    submitted_new: {
      title: t(lang, "Nueva solicitud", "New request"),
      summary: t(lang, "Asigna una persona responsable y comienza la revisión del contacto, ruta y alcance.", "Assign an owner, then begin reviewing contact, route, and scope."),
      action: t(lang, "Revisar intake", "Review intake"),
    },
    under_review: {
      title: t(lang, "Validar y preparar propuesta", "Validate and prepare proposal"),
      summary: t(lang, "Confirma contacto, disponibilidad e inventario. La revisión final conserva los términos de la oferta.", "Validate contact, availability, and inventory. Final review preserves the offer terms."),
      action: t(lang, "Ver datos y validación", "Open details and validation"),
    },
    sent: {
      title: t(lang, "Seguimiento de oferta", "Offer follow-up"),
      summary: t(lang, "Registra el seguimiento, la respuesta y evidencia recibida en esta etapa. La verificación financiera permanece en Finanzas.", "Record follow-up, acknowledgment, and received evidence in this stage. Financial verification remains in Finance."),
      action: t(lang, "Ir al seguimiento de esta etapa", "Go to this stage's follow-up"),
    },
    confirmed: {
      title: COMMERCIAL_LABELS.confirmed[lang],
      summary: t(lang, "Pago completo y servicio vinculado, pendiente de ejecución. Aún no cuenta como venta realizada. La ejecución continúa en Servicios.", "Fully paid booking linked to one service, awaiting execution. Not yet a completed-service sale. Execution continues in Services."),
      action: t(lang, "Ver evidencia y pagos", "Review evidence and payments"),
    },
    completed: {
      title: COMMERCIAL_LABELS.completed[lang],
      summary: t(lang, "El servicio vinculado se realizó exitosamente. El cierre conserva actor, fecha y evidencia. Los ajustes financieros no cambian este resultado.", "The linked service was successfully performed. Closure retains actor, time and evidence. Financial adjustments do not change this outcome."),
      action: t(lang, "Ver servicio realizado", "View completed service"),
    },
    cancelled: {
      title: COMMERCIAL_LABELS.cancelled[lang],
      summary: t(lang, "Revisa la política aplicada, obligaciones pendientes y evidencia de reembolso en Finanzas.", "Review the applied policy, outstanding obligations, and refund evidence in Finance."),
      action: t(lang, "Revisar política y reembolso", "Review policy and refund"),
    },
    lost: {
      title: COMMERCIAL_LABELS.lost[lang],
      summary: t(lang, "El motivo y el seguimiento permanecen en el historial; revisa la oportunidad antes de reabrirla.", "The reason and follow-up remain in history; review the opportunity before reopening."),
      action: t(lang, "Ver seguimiento y reapertura", "Review follow-up and reopen"),
    },
  };
  const workspaceStageMessage = commercial.isError ? {
    title: t(lang, "Etapa comercial no verificada", "Commercial stage unverified"),
    summary: t(lang, "Falló la consulta de evidencia. Reintenta la verificación; esto no clasifica la solicitud como histórica ni como Nueva.", "The evidence request failed. Retry verification; this does not classify the request as historical or New."),
    action: t(lang, "Ver detalles guardados", "View saved details"),
  } : !commercialVerified ? {
    title: t(lang, "Verificando etapa comercial", "Verifying commercial stage"),
    summary: t(lang, "Espera la lectura de evidencia antes de iniciar acciones.", "Wait for evidence verification before starting actions."),
    action: t(lang, "Ver detalles guardados", "View saved details"),
  } : advancedWithoutSending ? {
    title: t(lang, "Avanzada sin enviar · seguimiento", "Advanced without sending · follow-up"),
    summary: t(lang, "Se colocó en Enviada con un avance administrativo. No hay correo enviado ni liga de pago entregada registrados, y no se verificó pago ni aceptación.", "Placed in Sent by an administrative move. No sent email or delivered payment link is recorded, and payment and acceptance are not verified."),
    action: stageMessages.sent.action,
  } : stageMessages[commercialStage];
  const paymentDeadline = quote?.paymentDeadline ? new Date(quote.paymentDeadline) : null;
  const deadlineExpired = !!quote && quoteDeadlineOverdue({ commercialStage, paymentDeadline: quote.paymentDeadline });
  const recalculateAndSave = async () => {
    recalculateMutation.mutate();
  };
  const guidedEvidence = reviewDetails.data?.checkEvidence || {};
  const currentSourcing = guidedSourcing.data?.current;
  const manualCurrent = guidedManual.isSuccess && manualAssignmentComplete(guidedManual.data);
  const completed = savedReviewCompletion(reviewDetails.data);
  const sentReview = sentReviewOffer(reviewDetails.data?.offers || quote?.offers || quote?.offerHistory);
  const guidedReviewSteps: GuidedStep[] = [
    { id: "contact", complete: completed.contact, evidence: guidedEvidence.contact },
    { id: "route", complete: completed.route, evidence: guidedEvidence.route },
    { id: "inventory", complete: completed.inventory,
      evidence: guidedEvidence.inventory || guidedEvidence.scope },
    { id: "estimate", complete: completed.estimate,
      summary: reviewDetails.data?.estimateApplicability ? estimateStatusText(reviewDetails.data.estimateApplicability, lang) : undefined,
      evidence: guidedEvidence.pricing },
    { id: "allocation", complete: manualCurrent || guidedSourcing.isSuccess && acceptedAssignmentComplete(guidedSourcing.data),
      summary: guidedManual.data?.route === "manual" ? t(lang,
        manualCurrent ? "Asignación manual confirmada · Recursos no reservados." : "Guarda el método y la nota; después marca Asignación confirmada.",
        manualCurrent ? "Manual assignment confirmed · Resources not reserved." : "Save the method and note, then check Assignment confirmed.") : undefined,
      evidence: manualCurrent ? guidedManual.data.reviewConfirmation : {
        actorId: currentSourcing?.confirmation?.actorId ||
          (typeof currentSourcing?.respondedBy === "string" ? currentSourcing.respondedBy : currentSourcing?.respondedBy?.id),
        actorName: typeof currentSourcing?.respondedBy === "object" ? currentSourcing.respondedBy?.name : undefined,
        at: currentSourcing?.confirmation?.confirmedAt || currentSourcing?.respondedAt,
      } },
    { id: "price", complete: completed.price,
      evidence: reviewDetails.data?.guidedPriceEvidence },
    { id: "delivery", complete: stage === QUOTE_STAGE.SENT || !!sentReview,
      evidence: { at: sentReview?.sentAt || sentReview?.acceptedAt } },
  ];

  return (
    <>
      <CoverageRecoveryDialog open={coverageRecoveryOpen} onOpenChange={setCoverageRecoveryOpen} code={coverageFailure?.code} evidence={coverageFailure}
        onChangeAddress={()=>{setCoverageRecoveryOpen(false);setWorkspaceEditorMode("all");setWorkspaceOpen(true);requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('[data-testid="review-from-address"]')?.focus());}} />
        <section id="quote-workspace-stage" role="tabpanel" aria-label={t(lang, "Espacio de etapa", "Stage workspace")} hidden={activeTab !== "stage"} className="min-w-0 space-y-4 [&_div]:min-w-0 [&_button]:min-w-0 [&_button]:max-w-full [&_button]:whitespace-normal [&_input]:min-w-0 [&_textarea]:min-w-0">
        {commercialStage !== "sent" && (commercialStage !== "under_review" || quote?.workflowMode !== "dispatch") && <Card className="overflow-hidden border-[#4e2069]/20 bg-[#fffdfa] shadow-sm">
          <CardHeader className="border-b border-[#4e2069]/10 bg-[#f7f1f8]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[.18em] text-[#ff6c00]">{t(lang, "Siguiente acción", "Next action")}</p>
                <CardTitle className="mt-1 text-[#24152e]">{workspaceStageMessage.title}</CardTitle>
                <CardDescription className="mt-1 max-w-2xl">{workspaceStageMessage.summary}</CardDescription>
              </div>
              {commercial.isError || commercial.isLoading
                ? <Badge className="bg-[#4e2069] text-white">{commercial.isError ? t(lang, "Etapa no verificada", "Stage unverified") : t(lang, "Verificando etapa…", "Checking stage…")}</Badge>
                : commercialGroup(commercialStage) === "closed"
                  ? <div className="flex flex-wrap items-center gap-1.5"><Badge className="bg-[#4e2069] text-white">{COMMERCIAL_GROUP_LABELS.closed[lang]}</Badge><Badge variant="outline">{COMMERCIAL_LABELS[commercialStage][lang]}</Badge></div>
                  : <Badge className="bg-[#4e2069] text-white" data-testid="workspace-stage-badge">{COMMERCIAL_LABELS[commercialStage][lang]}{advancedWithoutSending ? t(lang, " · sin enviar", " · not sent") : ""}</Badge>}
            </div>
          </CardHeader>
          <CardContent className="space-y-4 p-4 sm:p-5">
            {commercial.isError && <div role="alert" className="rounded-lg border border-[#e6b4ac] bg-[#fff8f6] p-3 text-sm text-[#8e352c]">{t(lang, "No se pudo verificar la etapa comercial. Los cambios permanecen bloqueados.", "Commercial stage could not be verified. Changes remain blocked.")} <Button variant="outline" onClick={() => commercial.refetch()}>{t(lang, "Reintentar", "Retry")}</Button></div>}
            {!commercial.isError && commercial.data?.fallback && <p role="status" data-testid="historical-evidence-warning" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">{t(lang, "Nueva clasifica un flujo histórico sin resolver; no es una nueva solicitud ni elimina obligaciones. Puedes tomar la responsabilidad de revisión sin modificar compromisos existentes. Las acciones posteriores conservan sus validaciones. El historial original permanece disponible en Actividad.", "New classifies an unresolved historical workflow; it is not a new submission and does not remove obligations. You can take review ownership without changing existing commitments. Later actions retain their safeguards. Original history remains available in Activity.")}</p>}
            {paymentDeadline && ["sent", "confirmed", "cancelled"].includes(commercialStage) && <div role={deadlineExpired ? "alert" : "status"} className={`flex items-start gap-3 rounded-xl border p-3 ${deadlineExpired ? "border-[#e6b4ac] bg-[#fff3f0] text-[#8e352c]" : "border-[#d9d0df] bg-white text-[#514657]"}`}>
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div><p className="text-sm font-semibold">{deadlineExpired ? t(lang, "Fecha límite vencida", "Deadline has passed") : t(lang, "Fecha límite de pago", "Payment deadline")}</p><p className="text-xs">{formatAppointment(paymentDeadline, { timezone: [...(quote?.offers || quote?.offerHistory || [])].sort((a: any, b: any) => b.version - a.version).find((o: any) => !o.supersededAt)?.snapshot?.serviceTimezone || (service.data as any)?.snapshot?.timezone }, lang)}</p></div>
            </div>}
            {commercialVerified && commercialStage === "submitted_new" && <NuevaIntake quoteId={quoteId} quote={quote} lang={lang} />}
            {commercialStage === "under_review" && <ReviewContactPropagation key={quoteId} quoteId={quoteId}
              contact={{ contactName: quote?.contactName || quote?.user?.fullName, contactEmail: quote?.contactEmail || quote?.user?.email, contactPhone: quote?.contactPhone || quote?.user?.phone }}
              lang={lang} editable={editable && !reviewWritePending && !calculationPending && !reviewMutation.isPending} onPendingChange={pending => reportContactPending("legacy", pending)} />}
            {commercialStage === "under_review" && contactEditsPending && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">{t(lang, "Guarda los cambios de contacto antes de preparar la oferta.", "Save contact changes before preparing the offer.")}</p>}
            {commercialStage === "under_review" && <div className="rounded-xl border border-[#d9d0df] bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><p className="text-xs font-bold uppercase tracking-wide text-[#6d6075]">{t(lang, "Llamada de revisión", "Customer review call")}</p>
                  <p className="mt-1 font-semibold text-[#24152e]">{quote?.contactName || quote?.user?.fullName || "—"}</p>
                  <p className="mt-1 text-sm text-[#514657]">{quote?.contactEmail || quote?.user?.email || "—"} · {quote?.contactPhone || quote?.user?.phone || "—"}</p>
                  <p className="mt-2 text-xs text-[#6d6075]">{quote?.inventoryItems?.length || 0} {t(lang, "registros de inventario", "inventory records")} · {quote?.quoteServices?.length || 0} {t(lang, "servicios", "services")}</p>
                </div>
                <p className="text-xs text-[#6d6075]">{t(lang, "Consulta el rango aplicable en Estimación.", "See the applicable range in Estimate.")}</p>
              </div>
              <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2" data-testid="review-call-sections">
                <section className="rounded-lg border border-[#d9d0df] bg-[#fffdfa] p-3"><h3 className="font-semibold">{t(lang, "02 · Origen y destino", "02 · Origin & destination")}</h3><p className="mt-1 break-words">{quote?.fromAddress || "—"} → {quote?.toAddress || "—"}</p><p className="mt-1 text-xs text-muted-foreground">{t(lang, "Edita direcciones y sucursales con los selectores oficiales.", "Edit addresses and branches with the official selectors.")}</p></section>
                <section className="rounded-lg border border-[#d9d0df] bg-[#fffdfa] p-3"><h3 className="font-semibold">{t(lang, "03 · Bodega", "03 · Storage")}</h3><p className="mt-1">{quote?.storageBranchName || quote?.storageOption || t(lang, "Sin bodega seleccionada", "No storage selected")}</p>{quote?.storageBranchAddress && <p className="mt-1 text-xs">{quote.storageBranchAddress}</p>}{quote?.storageExistingAreaM2 != null && <p className="mt-1 text-xs">{t(lang, "Existente", "Existing")}: {formatQuantity(quote.storageExistingAreaM2, lang)} m² × {formatQuantity(quote.storageExistingHeightM, lang)} m</p>}{(quote?.storageSizeLabel || quote?.storageSizeM2 != null) && <p className="mt-1 text-xs">{t(lang, "Solicitada", "Requested")}: {quote.storageSizeLabel || "—"} · {quote.storageSizeM2 == null ? "—" : `${formatQuantity(quote.storageSizeM2, lang)} m²`}</p>}<p className="mt-1 text-xs text-[#6d6075]">{t(lang, "Seleccionar sucursal no crea una reserva.", "Selecting a branch does not create a reservation.")}</p></section>
                <section className="rounded-lg border border-[#d9d0df] bg-[#fffdfa] p-3"><h3 className="font-semibold">{t(lang, "04 · Inventario y adicionales", "04 · Inventory & add-ons")}</h3><p className="mt-1">{quote?.homeSize || "—"} · {quote?.inventoryItems?.reduce((n, item) => n + item.quantity, 0) || 0} {t(lang, "unidades", "units")} · {quote?.inventoryItems?.length || 0} {t(lang, "registros", "records")}</p><p className="mt-1">{quote?.quoteAddOns?.map(item => lang === "es" ? item.addOn?.nameEs : item.addOn?.nameEn).filter(Boolean).join(", ") || t(lang, "Sin adicionales", "No add-ons")}</p></section>
                <section className="rounded-lg border p-3"><h3 className="font-semibold">{t(lang, "Fechas y disponibilidad", "Timing and availability")}</h3><p className="mt-1">{quote?.moveAvailabilityStart || "—"} — {quote?.moveAvailabilityEnd || "—"}</p><p className="mt-1">{t(lang, "Día preliminar", "Preliminary day")}: {quote?.moveDate?.slice(0, 10) || "—"}</p><p className="mt-1 text-xs text-muted-foreground">{t(lang, "El inicio final y su zona horaria se acuerdan en la preparación.", "Agree final start and timezone during preparation.")}</p></section>
                <section className="rounded-lg border p-3"><h3 className="font-semibold">{t(lang, "Servicios, notas y requisitos", "Services, notes and requirements")}</h3><p className="mt-1">{quote?.quoteServices?.map(item => lang === "es" ? item.service?.nameEs : item.service?.nameEn).filter(Boolean).join(", ") || t(lang, "Sin servicios base", "No base services")}</p><p className="mt-1 whitespace-pre-wrap break-words">{quote?.clientNotes || t(lang, "Sin notas guardadas", "No saved notes")}</p></section>
              </div>
              <section className="mt-3 rounded-lg border border-[#d9d0df] bg-[#f7f1f8] p-3" aria-label={t(lang, "Estimación actualizada", "Updated estimate")}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#6d6075]">{t(lang, "05 · Estimación actualizada", "05 · Updated estimate")}</p>
                    <p className="mt-1 text-xl font-bold text-[#4e2069]">{validSubmissionInventory(quote?.inventoryItems)
                      ? `${money(quote?.estimatedCost, quote?.estimatedCurrency || "MXN")}${quote?.estimatedCostHigh ? ` — ${money(quote.estimatedCostHigh, quote.estimatedCurrency || "MXN")}` : ""}`
                      : inventoryEstimateCopy[lang]}</p>
                    <p className="mt-1 text-xs text-[#6d6075]">{t(lang, "El rango guardado no sustituye la evidencia de cálculo que aparece en la revisión final.", "The saved range does not replace calculation evidence shown in final review.")}</p>
                  </div>
                  <p className="max-w-sm text-xs text-[#6d6075]">{t(lang, "La estimación original permanece como evidencia. Recalcular usa el alcance guardado vigente; después confirma la estimación en su casilla. No crea una oferta ni reserva recursos.", "The original estimate remains as evidence. Recalculation uses the saved current scope; then confirm the estimate with its checkbox. This does not create an offer or reserve resources.")}</p>
                </div>
              </section>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button onClick={() => { setWorkspaceEditorMode("all"); setWorkspaceOpen(true); }} disabled={!editable}><Pencil className="mr-2 h-4 w-4" />{t(lang, "Editar solicitud", "Edit request")}</Button>
                <Button variant="outline" onClick={openInventory} disabled={!editable && !canReopenInventory}><Package className="mr-2 h-4 w-4" />{t(lang, "Revisar inventario", "Review inventory")}</Button>
                <Button variant="outline" onClick={recalculateAndSave} disabled={!editable || recalculateMutation.isPending || reviewMutation.isPending || workspaceConflict}>
                  <RefreshCw className={`mr-2 h-4 w-4 ${recalculateMutation.isPending ? "animate-spin" : ""}`} />
                  {recalculateMutation.isPending ? t(lang, "Recalculando…", "Recalculating…") : t(lang, "Guardar y recalcular", "Save and recalculate")}
                </Button>
              </div>
              {(reviewMutation.isError || recalculateMutation.isError) && <p role="alert" className="mt-3 text-sm text-[#8e352c]">{((reviewMutation.error || recalculateMutation.error) as Error).message}</p>}
              {changedFields.length > 0 && <p role="status" className="mt-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-950">{t(lang, "Cambios sin guardar", "Unsaved changes")}: {changedFields.join(", ")}. {t(lang, "La preparación queda bloqueada hasta guardar o cancelar.", "Preparation is blocked until you save or cancel.")}</p>}
              <p className="mt-2 text-xs text-[#6d6075]">{t(lang, "Los cambios del intake se guardan juntos y pueden invalidar el cálculo. No se guarda nada hasta confirmar.", "Intake changes save together and may invalidate the calculation. Nothing is saved until you confirm.")}</p>
            </div>}
            {commercialStage === "confirmed" && <div className="rounded-xl border border-[#1e6b50]/25 bg-[#edf7f1] p-4">
              {adjustmentSummary.data?.adjustments?.pending && <div className="mb-2 flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="bg-amber-50 text-amber-950">{t(lang, "Ajuste pendiente", "Adjustment pending")}</Badge>
                <Button size="sm" variant="link" onClick={() => onNavigate?.("finance")}>{t(lang, "Revisar ajuste", "Review adjustment")}</Button>
              </div>}
              {adjustmentSummary.data?.adjustments?.reconciliationRequired && <p role="status" className="mb-2 text-sm text-amber-950">{t(lang, "El ajuste requiere conciliación financiera.", "The adjustment requires finance reconciliation.")}</p>}
              <p className="flex items-center gap-2 font-semibold text-[#1e6b50]"><ClipboardCheck className="h-4 w-4" />{t(lang, "Evidencia confirmada", "Confirmed evidence")}</p>
              <p className="mt-1 text-sm text-[#355b43]">{t(lang, "La confirmación exige pago verificado del total cotizado en la moneda de la oferta. Revisa evidencia y saldos en Finanzas.", "Confirmation requires verified payment of the quoted total in the offer currency. Review evidence and balances in Finance.")}</p>
              {!paidHandoff.data?.confirmation?.payload?.serviceStart && <p className="mt-2 rounded-md border border-[#b6cbbd] bg-white/70 px-3 py-2 text-sm font-semibold text-[#355b43]">{t(lang, "Fecha/hora pendiente. La fecha solicitada no confirma un horario; la confirmación no reserva cuadrilla ni otros recursos.", "Date/time pending. A requested date does not confirm a time; confirmation does not reserve a crew or other resources.")}</p>}
            </div>}
            {paidHandoff.isFetching && <div className="space-y-2 rounded-xl border border-[#d9d0df] bg-white p-4"><div className="h-4 w-48 animate-pulse rounded bg-[#eee7ef]" /><div className="h-3 w-full max-w-lg animate-pulse rounded bg-[#f3eef3]" /></div>}
            {paidHandoff.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e6b4ac] bg-[#fff8f6] p-4 text-sm text-[#8e352c]"><span>{t(lang, "No se pudo cargar el resumen de entrega a Servicios.", "The Services handoff summary could not be loaded.")}</span><Button variant="outline" size="sm" onClick={() => paidHandoff.refetch()}>{t(lang, "Reintentar", "Retry")}</Button></div>}
            {paidHandoff.data && <PaidHandoffSummary data={paidHandoff.data} lang={lang} onService={id => setLocation(quoteMoveHref(id, serviceWorkspace))} onRetry={() => retryPaidHandoff.mutate()} retrying={retryPaidHandoff.isPending} retryError={retryPaidHandoff.isError ? (retryPaidHandoff.error as Error).message : undefined} />}
            {commercialStage === "cancelled" && <div className="rounded-xl border border-[#e6b4ac] bg-[#fff8f6] p-4 text-sm text-[#6f2631]"><b>{t(lang, "Obligaciones preservadas", "Obligations retained")}.</b> {t(lang, "La cancelación no elimina pagos ni ejecuta automáticamente un reembolso. Usa Finanzas para revisar política y evidencia.", "Cancellation does not erase payments or execute a refund automatically. Use Finance to review policy and evidence.")}</div>}
            {commercialStage === "lost" && <div className="rounded-xl border border-[#d9d0df] bg-white p-4 text-sm text-[#514657]"><p className="font-semibold text-[#24152e]">{t(lang, "Motivo y reactivación", "Reason and follow-up")}</p><p className="mt-1">{t(lang, "Revisa la razón estructurada y el seguimiento registrado. La reapertura invalida la oferta anterior y requiere un motivo.", "Review the structured reason and recorded follow-up. Reopening invalidates the previous offer and requires a reason.")}</p></div>}
            {["lost", "cancelled"].includes(commercialStage) && <div className="rounded-lg border p-3 text-sm" data-testid="commercial-closure-reason">
              <b>{t(lang, "Motivo registrado", "Recorded reason")}:</b>
              {commercialStage === "lost" && commercial.data?.lossClosure
                ? <><p className="mt-1">{t(lang, "Categoría", "Category")}: {(LOSS_REASON_LABELS as Record<string, { es: string; en: string }>)[commercial.data.lossClosure.reasonCode]?.[lang] || commercial.data.lossClosure.reasonCode}</p><p className="mt-1 whitespace-pre-wrap">{commercial.data.lossClosure.explanation}</p></>
                : <><p className="mt-1">{quote?.commercialClosedReason || [...statusHistory].reverse().find(entry => ["lost", "closed_lost", "cancelled"].includes(entry.toStatus))?.note || t(lang, "No disponible; revisar historial.", "Not available; review history.")}</p>{commercialStage === "lost" && <p className="mt-1 text-xs text-muted-foreground">{t(lang, "Pérdida histórica sin categoría estructurada; no se asignó una causa.", "Historical loss is uncategorized; no cause has been assigned.")}</p>}</>}
            </div>}
            <div className="flex flex-wrap gap-2">
              {commercialStage !== "submitted_new" && (["confirmed", "completed"].includes(commercialStage) ? <Button onClick={() => setLocation(service.data?.id ? `/admin/dashboard/services/${service.data.id}` : "/admin/dashboard/services")}><ArrowRight className="mr-2 h-4 w-4" />{t(lang, "Ir a Servicios", "Go to Services")}</Button> : <Button disabled={commercialStage === "draft" && !canContinue} onClick={() => {
                if (commercialStage === "draft" && ["public", "assisted"].includes(quote?.quoteOrigin || "")) {
                  setLocation(`/admin/dashboard/quotes/assisted/${quoteId}`);
                  return;
                }
                onNavigate?.(commercialStage === "under_review" || commercialStage === "draft" || commercialStage === "needs_review" ? "details" : commercialStage === "cancelled" || commercialStage === "lost" ? "finance" : "details");
              }}>
                {commercialStage === "cancelled" || commercialStage === "lost" ? <CircleDollarSign className="mr-2 h-4 w-4" /> : <ArrowRight className="mr-2 h-4 w-4" />}
                {workspaceStageMessage.action}
              </Button>)}
              {commercialStage === "under_review" && quote?.workflowMode === "dispatch" && <Button variant="outline" onClick={() => onNavigate?.("finance")}>{t(lang, "Abrir finanzas", "Open finance")}</Button>}
              {commercialStage === "confirmed" && <Button variant="outline" onClick={() => onNavigate?.("finance")}>{t(lang, "Abrir evidencia financiera", "Open finance evidence")}</Button>}
            </div>
          </CardContent>
        </Card>}
        {workspaceConflict && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">{t(lang, "Otra revisión cambió los datos. Tus cambios siguen aquí, pero no pueden sobrescribirla. Descarta tus cambios para cargar los datos actuales.", "Another revision changed the data. Your edits are retained but cannot overwrite it. Discard your changes to load the current data.")}<Button variant="outline" size="sm" className="ml-2" onClick={resetWorkspaceDraft}>{t(lang, "Descartar cambios", "Discard changes")}</Button></div>}
        {commercialStage !== "sent" && (commercialStage !== "under_review" || quote?.workflowMode !== "dispatch") && <CommercialGuardControls key={`guard:${quoteId}`} quoteId={quoteId} lang={lang} />}
        {commercialStage === "under_review" && quote?.workflowMode === "dispatch" &&
          <ReviewCallSummary quoteId={quoteId} lang={lang} editable={offerAllowed && !service.data?.id} />}
        {commercialStage === "under_review" && quote?.workflowMode === "dispatch" && <GuidedReviewSteps lang={lang} steps={guidedReviewSteps} resetKey={quoteId}>
          {(stepId: GuidedStepId) => {
            // Saved-snapshot actions do not consume sibling editors or their
            // stale draft tokens. Actual writes still serialize across sections.
            const contactAction = stepId === "contact";
            const aggregateAction = stepId === "delivery";
            const editorBlocked = aggregateAction && contactEditsPending ||
              aggregateAction && (workspaceConflict || changedFields.length > 0);
            const canReview = offerAllowed && !reviewMutation.isPending && !calculationPending && !reviewWritePending && !contactSavePending && !editorBlocked;
            const reviewBlocker = (contactAction || aggregateAction) && contactEditsPending
              ? { message: t(lang, "Hay datos del cliente sin guardar. Pulsa Guardar cambios y confirma el guardado; después valida Cliente.", "Customer details have unsaved changes. Choose Save changes and confirm the save; then validate Customer."), step: "contact" as const }
              : aggregateAction && workspaceConflict ? { message: t(lang, "La revisión cambió. Resuelve el conflicto sin sobrescribir otra versión.", "The review changed. Resolve the conflict without overwriting another version.") }
              : reviewMutation.isPending || calculationPending || reviewWritePending || contactSavePending ? { message: t(lang, "Hay un guardado pendiente. Espera el resultado.", "A save is pending. Wait for the result.") }
              : aggregateAction && changedFields.length > 0 ? { message: t(lang, "Guarda los cambios de detalles antes de confirmar.", "Save the detail edits before confirming.") }
              : { message: t(lang, "La acción no está autorizada en el estado actual.", "This action is not authorized in the current state.") };
            if (stepId === "contact") return <div className="space-y-4">
              <ReviewContactPropagation key={quoteId} quoteId={quoteId}
                contact={{ contactName: quote?.contactName || quote?.user?.fullName, contactEmail: quote?.contactEmail || quote?.user?.email, contactPhone: quote?.contactPhone || quote?.user?.phone }}
                lang={lang} editable={editable && !reviewWritePending && !calculationPending && !reviewMutation.isPending} onPendingChange={pending => reportContactPending("guided", pending)} compact />
              {contactEditsPending && <p role="status" className="text-sm text-amber-900">{t(lang, "Revisa el impacto y actualiza los datos antes de confirmar Cliente.", "Review the impact and update the details before confirming Customer.")}</p>}
              <FinalQuoteReview key={`${quoteId}:contact`} quoteId={quoteId} lang={lang} canPrepare={canReview} blocker={reviewBlocker} contactEditsPending={contactEditsPending} linkedService={!!service.data?.id} guidedStep="contact" />
            </div>;
            if (stepId === "route") return <div className="space-y-4">
              <FinalQuoteReview key={`${quoteId}:route`} quoteId={quoteId} lang={lang} canPrepare={canReview} blocker={reviewBlocker} linkedService={!!service.data?.id} guidedStep="route"
                addressDisabled={!editable || workspaceConflict}
                onAdjustAddresses={() => { resetWorkspaceDraft(); setWorkspaceEditorMode("route"); setWorkspaceOpen(true); }}
                routeContext={{ fromAddress: quote?.fromAddress, toAddress: quote?.toAddress, serviceMode: quote?.serviceMode,
                  fromBranchId: savedEndpoints.from.branchId, toBranchId: savedEndpoints.to.branchId,
                  fromPlaceId: savedEndpoints.from.placeId, toPlaceId: savedEndpoints.to.placeId,
                  finalReview: quote?.finalReview,
                  storageMoveType: quote?.storageMoveType, storageBranchId: quote?.storageBranchId,
                  storageBranchBrand: quote?.storageBranchBrand, storageBranchName: quote?.storageBranchName,
                  storageBranchAddress: quote?.storageBranchAddress, storageBranchGooglePlaceId: quote?.storageBranchGooglePlaceId,
                  storageBranchSnapshot: quote?.storageBranchSnapshot }} />
            </div>;
            if (stepId === "inventory") return <div className="space-y-4">
              <div className="rounded-lg border border-[#d9d0df] bg-[#fbf9fb] p-3">
                <p className="font-semibold">{t(lang, "Lista guardada", "Saved list")}</p>
                <p className="mt-1 text-xs text-[#6d6075]">{quote?.inventoryItems?.length || 0} {t(lang, "registros", "records")} · {quote?.inventoryItems?.reduce((sum, item) => sum + (item.quantity || 0), 0) || 0} {t(lang, "unidades", "units")}</p>
                <ul className="mt-2 divide-y divide-[#e8e1e9]">{(quote?.inventoryItems || []).slice(0, 12).map((item, index) => <li key={item.id || `${item.itemName}-${index}`} className="flex justify-between gap-3 py-1.5 text-sm"><span className="min-w-0 break-words">{item.itemName}{(() => { const measured = formatDimensionTriple([item.measuredLengthM, item.measuredWidthM, item.measuredHeightM], lang);
                  return measured ? <span className="block text-xs text-[#6d6075]" data-testid={`review-item-measured-${index}`}>{t(lang, "Medidas reales", "Real measurements")}: {measured}</span> : null; })()}</span><span className="shrink-0 text-[#6d6075]">×{item.quantity}</span></li>)}</ul>
                {(quote?.inventoryItems?.length || 0) > 12 && <p className="mt-2 text-xs">{t(lang, `y ${quote!.inventoryItems!.length - 12} más`, `and ${quote!.inventoryItems!.length - 12} more`)}</p>}
              </div>
              <div className="rounded-lg border border-[#d9d0df] bg-white p-3">
                <p className="text-sm font-semibold">{t(lang, "Adicionales del catálogo activo", "Active-catalog add-ons")}</p>
                {selectedAddOnIds.length ? <ul className="mt-2 divide-y divide-[#eee8ef]">{selectedAddOnIds.map(id => {
                  const item = reviewCatalogItems.find(row => row.id === id) || ancillarySummarySelections(quote || {}).find(row => row.id === id);
                  const quantities = selectedAddOnQuantities[id] || {};
                  return <li key={id} className="py-2 text-sm"><div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{lang === "es" ? item?.nameEs || item?.name : item?.name || id}</span><span className="text-xs text-[#6d6075]">{Object.values(quantities).length ? `${Object.values(quantities).reduce((sum, count) => sum + count, 0)} ${t(lang, "unidades", "units")}` : t(lang, "seleccionado", "selected")}</span></div>
                    {!!Object.keys(quantities).length && <p className="mt-1 text-xs text-[#6d6075]">{Object.entries(quantities).map(([itemId, count]) => `${reviewCatalogItems.find(row => row.id === id)?.items?.find((row: any) => row.id === itemId)?.name || itemId} ×${count}`).join(" · ")}</p>}
                  </li>;
                })}</ul> : <p className="mt-1 text-sm text-[#6d6075]">{t(lang, "Sin adicionales seleccionados.", "No add-ons selected.")}</p>}
                {addOnCatalog.isError && <p role="alert" className="mt-2 text-xs text-[#8e352c]">{t(lang, "No se pudo cargar el catálogo.", "Catalog could not be loaded.")} {String((addOnCatalog.error as Error).message)}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={openInventory} disabled={!editable && !canReopenInventory}><Package className="mr-2 h-4 w-4" />{t(lang, "Editar inventario", "Edit inventory")}</Button>
                <Button variant="outline" onClick={() => { resetWorkspaceDraft(); setWorkspaceEditorMode("services"); setWorkspaceOpen(true); }} disabled={!editable || workspaceConflict}><Pencil className="mr-2 h-4 w-4" />{t(lang, "Editar adicionales", "Edit add-ons")}</Button>
              </div>
              <FinalQuoteReview key={`${quoteId}:inventory`} quoteId={quoteId} lang={lang} canPrepare={canReview} blocker={reviewBlocker} linkedService={!!service.data?.id} guidedStep="inventory" inventoryContext={quote} />
            </div>;
            if (stepId === "estimate") return <FinalQuoteReview key={`${quoteId}:estimate`} quoteId={quoteId} lang={lang} canPrepare={canReview} blocker={reviewBlocker} linkedService={!!service.data?.id} guidedStep="estimate" />;
            if (stepId === "allocation") return quote?.workflowMode === "dispatch"
              ? <QuoteSourcingPanel key={`guided:${quoteId}:${editable}`} quoteId={quoteId} lang={lang} editable={editable && !reviewMutation.isPending && !reviewWritePending && !calculationPending && !contactSavePending} />
              : <p className="text-sm text-[#6d6075]">{t(lang, "Esta cotización no requiere asignación de mudancero en esta etapa.", "This quote does not require mover allocation at this stage.")}</p>;
            if (stepId === "price") return <FinalQuoteReview key={`${quoteId}:price`} quoteId={quoteId} lang={lang} canPrepare={canReview} blocker={reviewBlocker} linkedService={!!service.data?.id} guidedStep="price" onOpenFinance={() => onNavigate?.("finance")} />;
            return <FinalQuoteReview key={`${quoteId}:delivery`} quoteId={quoteId} lang={lang} canPrepare={canReview} blocker={reviewBlocker} linkedService={!!service.data?.id} guidedStep="delivery" />;
          }}
        </GuidedReviewSteps>}
        {commercialStage === "sent" && <>
          <SentQuoteFollowup key={quoteId} quoteId={quoteId} lang={lang} advancedWithoutSending={advancedWithoutSending}
            moveContext={[quote?.fromAddress, quote?.toAddress].filter(Boolean).join(" → ")} onOpenFinance={() => onNavigate?.("finance")} />
          <QuoteActivityWorkspace quoteId={quoteId} lang={lang} active={activeTab === "stage"} compact
            onNavigateToStage={() => onNavigate?.("stage")} onOpenHistory={() => onNavigate?.("activity")} />
          {hasPlatformManagement(principal?.effectivePermissions || [], PLATFORM_MANAGEMENT_PERMISSIONS.canManageQuotes) && <LossClosureControl quoteId={quoteId} lang={lang} compact showFundsBlocker customer={quote?.contactName || quote?.user?.fullName || undefined} />}
          {commercial.data?.administrativelyAdvanced && <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm">{t(lang, "Avance administrativo", "Administrative progression")}</summary>
            <div className="mt-3"><QuoteAdministrativeAdvance key={`advance-${quoteId}`} quoteId={quoteId} lang={lang} /></div>
          </details>}
        </>}
        {["confirmed", "completed", "cancelled", "lost"].includes(commercialStage) && <QuoteFinancePanel key={quoteId} quoteId={quoteId} lang={lang} />}
      </section>

      {activeTab === "details" && <>
      <ArchivedQuoteContract draft={reviewDetails.data?.preparationDraft} lang={lang} />
      {commercialStage === "under_review" && <>
        <ReviewPendingChecklist quoteId={quoteId} lang={lang} steps={guidedReviewSteps} onNavigate={() => onNavigate?.("stage")} />
        <Card className="border-[#4e2069]/20 bg-[#fffdfa] shadow-sm">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#ff6c00]">{t(lang, "Siguiente acción", "Next action")}</p>
              <h2 className="mt-1 font-semibold text-[#24152e]">{workspaceStageMessage.title}</h2>
              <p className="mt-1 text-sm text-[#6d6075]">{workspaceStageMessage.summary}</p>
            </div>
            <Button variant="outline" onClick={() => onNavigate?.("stage")} disabled={!onNavigate}>
              <ArrowRight className="mr-2 h-4 w-4" />{workspaceStageMessage.action}
            </Button>
          </CardContent>
        </Card>
      </>}
      {commercialStage === "under_review" && <CommercialGuardControls key={`guard-details:${quoteId}`} quoteId={quoteId} lang={lang} />}
      <Card className="overflow-hidden border-[#4e2069]/20 bg-[#fffdfa] shadow-sm" data-testid="card-canonical-lifecycle">
        <CardContent className="space-y-4 p-4 sm:p-5">
          {(quote?.workflowMode === "dispatch" || commercialStage === "submitted_new") && <section className="rounded-xl border bg-white p-4 text-sm" aria-label={t(lang, "Accesos y horario acordados", "Agreed access and timing")}>
            <h3 className="mb-2 font-semibold">{t(lang, "Accesos y horario acordados", "Agreed access and timing")}</h3>
            {reviewDetails.isLoading ? <p>{t(lang, "Cargando…", "Loading…")}</p> : reviewDetails.isError ? <p role="alert">{t(lang, "No se pudieron cargar los detalles de acceso.", "Access details could not be loaded.")} <Button variant="link" onClick={() => reviewDetails.refetch()}>{t(lang, "Reintentar", "Retry")}</Button></p> : <dl className="grid gap-3 sm:grid-cols-2">
              {([
                [t(lang, "Acceso en origen", "Origin access"), reviewDetails.data?.details?.originAccess],
                [t(lang, "Acceso en destino", "Destination access"), reviewDetails.data?.details?.destinationAccess],
                [t(lang, "Horario acordado", "Agreed hours"), reviewDetails.data?.details?.agreedHours],
                [t(lang, "Requisitos especiales", "Special requirements"), reviewDetails.data?.details?.specialRequirements],
                [t(lang, "Comentario general de llamada", "General call comment"), reviewDetails.data?.callSummary ? reviewDetails.data.callSummary.text : reviewDetails.data?.contactOutcome],
              ]).map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="whitespace-pre-wrap">{value || t(lang, "No documentado", "Not documented")}</dd></div>)}
            </dl>}
          </section>}
          {commercialStage === "submitted_new" && <IntakeOperationalDetails quoteId={quoteId} quote={quote} lang={lang} />}
          {quote?.workflowMode === "dispatch" && <div className="rounded-xl border border-[#4e2069]/15 bg-[#fffdfa] p-4"><QuoteSourcingPanel key={`history:${quoteId}`} quoteId={quoteId} lang={lang} editable={commercialStage === "confirmed" && !workspaceConflict} /></div>}
           <div className="flex flex-col gap-3 rounded-xl border border-[#4e2069]/15 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
             <div className="min-w-0">
               <p className="text-sm font-bold text-[#24152e]">{t(lang, "Espacio de revisión", "Reviewer workspace")}</p>
               <p className="mt-1 text-xs text-[#6d6075]">
                 {quote?.contactName || quote?.user?.fullName || t(lang, "Cliente sin nombre", "Unnamed customer")} · {quote?.contactEmail || quote?.user?.email || "—"} · {quote?.contactPhone || quote?.user?.phone || t(lang, "Sin teléfono", "No phone")}
               </p>
             </div>
             <Button variant={editable ? "default" : "outline"} size="sm" onClick={() => { resetWorkspaceDraft(); setWorkspaceEditorMode("all"); setWorkspaceOpen(true); }} aria-label={t(lang, "Abrir datos de intake", "Open intake details")}>
               <Pencil className="mr-2 h-4 w-4" />{editable ? t(lang, "Editar intake", "Edit intake") : t(lang, "Ver intake bloqueado", "View locked intake")}
             </Button>
           </div>
           <div className="grid gap-3 md:grid-cols-2">
             <div className="rounded-xl border border-[#d9d0df] bg-white p-4">
               <div className="mb-3 flex items-center justify-between">
                 <p className="flex items-center gap-2 text-sm font-bold text-[#24152e]"><Package className="h-4 w-4 text-[#ff6c00]" />{t(lang, "Inventario de la conversación", "Conversation inventory")}</p>
                  <Button variant={editable || canReopenInventory ? "default" : "outline"} size="sm" onClick={openInventory} aria-label={t(lang, "Editar inventario", "Edit inventory")}>
                    {editable || canReopenInventory ? <><Pencil className="mr-2 h-4 w-4" />{t(lang, "Editar inventario", "Edit inventory")}</> : t(lang, "Ver inventario bloqueado", "View locked inventory")}
                 </Button>
               </div>
               <p className="text-2xl font-bold text-[#4e2069]">{quote?.inventoryItems?.reduce((sum, item) => sum + (item.quantity || 0), 0) || 0} <span className="text-sm font-normal text-[#6d6075]">{t(lang, "unidades", "units")}</span></p>
               <p className="mt-1 text-xs text-[#6d6075]">{quote?.inventoryItems?.length || 0} {t(lang, "registros agrupados por habitación", "records grouped by room")} · {editable ? t(lang, "Control accesible por teclado", "Keyboard-accessible control") : t(lang, "Los cambios están bloqueados", "Changes are locked")}</p>
             </div>
             <div className="rounded-xl border border-[#d9d0df] bg-[#fbf9f6] p-4">
               <p className="mb-3 flex items-center gap-2 text-sm font-bold text-[#24152e]"><FileText className="h-4 w-4 text-[#ff6c00]" />{t(lang, "Contexto completo del estimado", "Complete estimate context")}</p>
               <div className="grid gap-2 text-xs sm:grid-cols-2">
                 <span><b>{t(lang, "Disponibilidad", "Availability")}:</b> {date(quote?.moveAvailabilityStart)} — {date(quote?.moveAvailabilityEnd)}</span>
                 <span><b>{t(lang, "Almacenaje", "Storage")}:</b> {quote?.storageOption || t(lang, "No declarado", "Not declared")}</span>
                 <span><b>{t(lang, "Servicios", "Services")}:</b> {quote?.quoteServices?.map(item => lang === "es" ? item.service?.nameEs : item.service?.nameEn).filter(Boolean).join(", ") || t(lang, "Ninguno seleccionado", "None selected")}</span>
                  <span><b>{t(lang, "Adicionales", "Add-ons")}:</b> {(() => {
                    const catalog = reviewCatalogItems.length ? reviewCatalogItems : ancillarySummarySelections(quote || {});
                    return restoreAncillaryIds(quote || {}, catalog).map(id => {
                      const item = quote?.finalReview?.ancillarySelections?.find(s => s.id === id) || catalog.find((s: any) => s.id === id);
                      return item ? (lang === "es" ? item.nameEs || item.name : item.name) : id;
                    }).join(", ") || t(lang, "Ninguno declarado", "None declared");
                  })()}</span>
                 <span><b>{t(lang, "Notas del cliente", "Customer notes")}:</b> {quote?.clientNotes || t(lang, "Sin notas", "No notes")}</span>
               </div>
             </div>
           </div>
           <div className="rounded-xl border border-[#d9d0df] bg-white p-4">
             <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
               <p className="flex items-center gap-2 text-sm font-bold text-[#24152e]"><Paperclip className="h-4 w-4 text-[#ff6c00]" />{t(lang, "Archivos del intake", "Intake files")}</p>
                 <label className={`inline-flex cursor-pointer items-center rounded-md border px-3 py-1.5 text-xs font-semibold ${editable ? "hover:bg-slate-50" : "cursor-not-allowed opacity-50"}`}>
                 <Upload className="mr-2 h-3.5 w-3.5" />{t(lang, "Subir archivo", "Upload file")}
                 <input type="file" className="sr-only" disabled={!editable || uploading} accept="image/*,.pdf,.txt,.doc,.docx,.csv,.xls,.xlsx" onChange={event => { const file = event.target.files?.[0]; if (file) void uploadAttachment(file); event.currentTarget.value = ""; }} />
               </label>
               {uploading && <span className="text-xs text-[#6d6075]">{t(lang, "Subiendo…", "Uploading…")}</span>}
             </div>
             {attachments.isLoading ? <p className="text-xs text-[#6d6075]">{t(lang, "Cargando archivos…", "Loading files…")}</p> :
               attachments.isError ? <p className="text-xs text-[#a52b3b]">{t(lang, "No se pudieron cargar los archivos.", "Files are unavailable.")}</p> :
               !attachments.data?.length ? <p className="text-xs text-[#6d6075]">{t(lang, "No hay imágenes o archivos del cliente.", "No customer images or files retained.")}</p> :
               <div className="grid gap-2 sm:grid-cols-2">{attachments.data.map(file => {
                 const url = `/api/admin/quotes/${quoteId}/attachments/${file.id}/content`;
                 return <div key={file.id} className="flex items-center justify-between gap-2 rounded-lg bg-[#fbf9f6] p-3">
                   <div className="flex min-w-0 items-center gap-2">{file.mimeType.startsWith("image/") ? <img src={`${url}`} alt={file.fileName} className="h-10 w-10 rounded object-cover" /> : <FileText className="h-5 w-5 shrink-0 text-[#4e2069]" />}<div className="min-w-0"><p className="truncate text-xs font-semibold">{file.fileName}</p><p className="text-[10px] text-[#6d6075]">{file.mimeType} · {(file.fileSize / 1024).toFixed(1)} KB · {date(file.createdAt)}</p></div></div>
                   <span className="flex shrink-0 gap-1"><Button variant="ghost" size="icon" aria-label={t(lang, "Vista previa", "Preview")} onClick={() => window.open(url, "_blank")}><Eye className="h-3.5 w-3.5" /></Button><Button variant="ghost" size="icon" aria-label={t(lang, "Descargar", "Download")} onClick={() => window.open(`${url}?download=1`, "_blank")}><Download className="h-3.5 w-3.5" /></Button>{editable && <Button variant="ghost" size="icon" aria-label={t(lang, "Eliminar", "Delete")} onClick={() => void deleteAttachment(file.id)}><X className="h-3.5 w-3.5 text-[#a52b3b]" /></Button>}</span>
                 </div>;
               })}</div>}
             {attachmentError && <p className="mt-2 text-xs text-[#a52b3b]">{attachmentError}</p>}
           </div>

          {(stage === QUOTE_STAGE.DRAFT || stage === QUOTE_STAGE.UNDER_REVIEW) && <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
            <div className="rounded-xl border border-[#d9d0df] bg-white p-4">
              <div className="mb-3 flex items-center justify-between"><p className="flex items-center gap-2 text-sm font-bold text-[#24152e]"><MapPin className="h-4 w-4 text-[#ff6c00]" />{t(lang, "Intake operativo", "Operational intake")}</p><Badge variant="outline">{quote?.homeSize || "—"}</Badge></div>
              <div className="grid gap-3 text-sm sm:grid-cols-2"><div><p className="text-[11px] font-semibold uppercase text-[#6d6075]">{t(lang, "Origen", "Origin")}</p><p className="mt-1 truncate font-medium">{quote?.fromAddress || "—"}</p></div><div><p className="text-[11px] font-semibold uppercase text-[#6d6075]">{t(lang, "Destino", "Destination")}</p><p className="mt-1 truncate font-medium">{quote?.toAddress || "—"}</p></div><div><p className="flex items-center gap-1 text-[11px] font-semibold uppercase text-[#6d6075]"><CalendarDays className="h-3 w-3" />{t(lang, "Fecha / disponibilidad", "Date / availability")}</p><p className="mt-1 font-medium">{date(quote?.moveDate)}{quote?.moveAvailabilityStart ? ` · ${date(quote.moveAvailabilityStart)}` : ""}</p></div><div><p className="flex items-center gap-1 text-[11px] font-semibold uppercase text-[#6d6075]"><Package className="h-3 w-3" />{t(lang, "Particulares", "Particular items")}</p><p className="mt-1 font-medium">{quote?.inventoryItems?.length || 0} {t(lang, "registros", "records")} · {quote?.storageOption || t(lang, "Sin almacenaje", "No storage")}</p></div></div>
              {quote?.clientNotes && <p className="mt-3 border-l-2 border-[#ff6c00] pl-3 text-sm text-[#6d6075]">{quote.clientNotes}</p>}
            </div>
            {!validSubmissionInventory(quote?.inventoryItems) && <p role="status" className="rounded-xl border p-4 text-sm">{inventoryEstimateCopy[lang]}</p>}
            {validSubmissionInventory(quote?.inventoryItems) && <>
            <div className="rounded-xl border border-[#d9d0df] bg-[#fbf9f6] p-4"><p className="mb-3 flex items-center gap-2 text-sm font-bold text-[#24152e]"><CheckCircle2 className="h-4 w-4 text-[#1e6b50]" />{t(lang, "Estimación IA", "AI estimate")}</p><div className="flex items-end gap-2"><span className="text-2xl font-bold tracking-tight text-[#4e2069]">{money(quote?.estimatedCost, quote?.estimatedCurrency || "MXN")}</span>{quote?.estimatedCostHigh && <span className="pb-1 text-sm text-[#6d6075]">— {money(quote.estimatedCostHigh, quote.estimatedCurrency || "MXN")}</span>}</div><p className="mt-2 text-xs text-[#6d6075]">{quote?.estimatedCost ? t(lang, "Rango sugerido por los datos de intake; valida y confirma la estimación en su casilla antes de formalizar.", "Suggested from intake data; review and confirm the estimate with its checkbox before formalizing.") : t(lang, "El inventario cambió. Recalcula y confirma la estimación en su casilla antes de preparar una nueva oferta.", "Inventory changed. Recalculate and confirm the estimate with its checkbox before preparing a new offer.")}</p>{stage === QUOTE_STAGE.UNDER_REVIEW && !quote?.estimatedCost && <><Button className="mt-3 w-full sm:w-auto" size="sm" onClick={() => recalculateMutation.mutate()} disabled={recalculateMutation.isPending}><RefreshCw className={`mr-2 h-4 w-4 ${recalculateMutation.isPending ? "animate-spin" : ""}`} />{recalculateMutation.isPending ? t(lang, "Recalculando…", "Recalculating…") : t(lang, "Recalcular estimado", "Recalculate estimate")}</Button>{recalculateMutation.error && <p role="alert" className="mt-2 text-xs text-[#a52b3b]">{(recalculateMutation.error as Error).message}</p>}</>}<div className="mt-3 flex flex-wrap gap-1.5">{quote?.quoteServices?.map((serviceItem, index) => <Badge key={index} variant="secondary" className="bg-[#eee6f0] text-[#4e2069]">{lang === "es" ? serviceItem.service?.nameEs : serviceItem.service?.nameEn}</Badge>)}</div></div>
            </>}
          </div>}

          {stage === QUOTE_STAGE.ACCEPTED_PENDING_BOOKING_PAYMENT && <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm"><p className="font-semibold">{t(lang, "Términos acordados e inmutables", "Agreed terms are immutable")}</p><p className="mt-1">{service.data?.collection?.status || quote?.collectionStatus || t(lang, "Reserva y pago pendientes", "Booking and payment pending")} {(service.data?.collection?.deadline || quote?.paymentDeadline) ? `· ${date(service.data?.collection?.deadline || quote?.paymentDeadline)}` : ""}</p></div>}
          {stage === QUOTE_STAGE.CLOSED_WON && <div className="rounded-xl border border-[#1e6b50]/25 bg-[#edf7f1] p-4 text-sm"><p className="font-semibold text-[#1e6b50]"><CheckCircle2 className="mr-1 inline h-4 w-4" />{t(lang, "Venta ganada y términos bloqueados", "Won sale with locked terms")}</p><p className="mt-1">{quote?.collectionStatus || t(lang, "Confirmación comercial registrada", "Commercial confirmation recorded")} · {t(lang, "Consulta la evidencia de oferta y pago para los importes vigentes.", "See offer and payment evidence for current amounts.")}</p>{service.data?.id && <Button variant="link" className="h-auto px-0 text-[#4e2069]" onClick={() => setLocation(`/admin/dashboard/services/${service.data.id}`)}>{t(lang, "Abrir servicio operativo", "Open operational service")}<ArrowRight className="ml-2 h-4 w-4" /></Button>}</div>}
          {terminalStages.includes(stage) && <div className="rounded-xl border border-[#a52b3b]/20 bg-[#fff0f1] p-4 text-sm text-[#a52b3b]">
            <p className="font-semibold"><TriangleAlert className="mr-1 inline h-4 w-4" />{t(lang, "Resultado final; controles comerciales bloqueados.", "Final outcome; commercial controls are locked.")}</p>
            <p className="mt-2 text-[#6f2631]"><span className="font-semibold">{t(lang, "Motivo:", "Reason:")}</span> {outcomeEntry?.note || t(lang, "No se registró un motivo en el historial.", "No reason was recorded in the history.")}</p>
            {outcomeEntry?.createdAt && <p className="mt-1 text-xs text-[#8f4b55]">{new Date(outcomeEntry.createdAt).toLocaleString(lang === "es" ? "es-MX" : "en-US")}</p>}
          </div>}
          {service.isLoading && <p className="text-xs text-[#6d6075]"><Clock3 className="mr-1 inline h-3.5 w-3.5" />{t(lang, "Verificando servicio vinculado…", "Checking linked service…")}</p>}
        </CardContent>
      </Card></>}
      {activeTab === "finance" && <section id="quote-workspace-finance" role="tabpanel" aria-label={t(lang, "Ofertas y pagos", "Offers and payments")} className="space-y-4">
        {commercialStage === "under_review" && quote?.workflowMode === "dispatch" && <div className="space-y-3 rounded-xl border border-[#d9d0df] bg-white p-4">
          <div><p className="font-semibold text-[#24152e]">{t(lang, "Configuración y controles avanzados de oferta", "Advanced offer preparation & controls")}</p>
            <p className="mt-1 text-sm text-[#514657]">{t(lang, "Guarda aquí términos, exclusiones, política y método de pago aprobados. La oferta guiada toma los valores confirmados de esta revisión; no se inventa texto estándar.", "Save approved terms, exclusions, policy, and payment setup here. Guided preparation uses approved values from this review; no standard text is invented.")}</p></div>
          <FinalQuoteReview key={`finance-preparation:${quoteId}`} quoteId={quoteId} lang={lang}
            canPrepare={offerAllowed && !reviewMutation.isPending && !calculationPending && !reviewWritePending && !contactSavePending}
            contactEditsPending={contactEditsPending}
            preparationBlocker={contactEditsPending
              ? { message: t(lang, "Guarda los cambios de contacto antes de preparar o enviar.", "Save contact changes before preparing or sending."), step: "contact" }
              : workspaceConflict || changedFields.length > 0
              ? { message: t(lang, "Resuelve los cambios pendientes antes de preparar o enviar.", "Resolve pending edits before preparing or sending.") } : undefined}
            linkedService={!!service.data?.id} />
        </div>}
        <QuoteFinancePanel key={quoteId} quoteId={quoteId} lang={lang} />
        {(!offerAllowed || commercialStage !== "under_review") && quote?.workflowMode === "dispatch" && <details className="rounded-xl border p-4">
          <summary className="cursor-pointer font-semibold">{t(lang, "Ofertas anteriores, documentos y envío", "Offer history, documents and sending")}</summary>
          <div className="mt-4"><FinalQuoteReview quoteId={quoteId} lang={lang} canPrepare={false} linkedService={!!service.data?.id} /></div>
        </details>}
      </section>}
       <Dialog open={workspaceOpen} onOpenChange={open => { if (!open) resetWorkspaceDraft(); setWorkspaceOpen(open); }}>
         <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
           <DialogHeader><DialogTitle>{workspaceEditorMode === "route"
             ? t(lang, "Ajustar direcciones", "Adjust addresses")
             : workspaceEditorMode === "services" ? t(lang, "Revisar servicios y adicionales", "Review services and add-ons")
               : t(lang, "Editar intake de la cotización", "Edit quote intake")}</DialogTitle>
             <DialogDescription>{workspaceEditorMode === "route"
               ? t(lang, "Actualiza solo las direcciones e información de bodega aplicable. La fecha acordada se guarda en Precio y fecha.", "Update only addresses and applicable storage details. The agreed service time is saved in Price & date.")
               : workspaceEditorMode === "services"
                 ? t(lang, "Actualiza los servicios adicionales del catálogo; el alcance base permanece separado.", "Update catalog add-on services; the base scope remains separate.")
                 : t(lang, "Guarda explícitamente los cambios. Los cambios de ruta, inventario o servicios pueden afectar el precio y requieren una nueva revisión comercial.", "Save changes explicitly. Route, inventory, or service changes may affect pricing and require a new commercial revision.")}</DialogDescription></DialogHeader>
           {!editable && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><LockKeyhole className="mr-1 inline h-3.5 w-3.5" />{workspace.data?.availability === "setup_required"
             ? t(lang, "La configuración comercial está incompleta. Se conservan los datos guardados; los compromisos existentes no se pudieron verificar y la edición permanece deshabilitada.", "Commercial setup is incomplete. Saved details are preserved; existing commitments could not be verified and editing remains disabled.")
             : workspace.data?.lockReason || t(lang, "Los datos están bloqueados por la etapa actual.", "Fields are locked at the current lifecycle stage.")}</div>}
            {showWorkspaceRoute && <fieldset disabled={!editable} className="grid gap-3 sm:grid-cols-2">
             <div><Label>{t(lang, "Origen", "Origin")}</Label><AddressAutocomplete value={intake.fromAddress} allowBranchSelection
               aria-label={t(lang, "Dirección de origen", "Origin address")}
               coverageEndpoint="from" contextAddress={intake.toAddress} contextPlaceId={intake.toPlaceId} contextBranchId={intake.toBranchId}
               selectedBranch={officialBranches.data?.branches?.find(branch => branch.id === intake.fromBranchId) ||
                 (savedEndpoints.from.branch?.id === intake.fromBranchId ? { ...savedEndpoints.from.branch, lat: savedEndpoints.from.branch.lat ?? "", lng: savedEndpoints.from.branch.lng ?? "" } : null)}
               onChange={(value, placeId) => setIntake(v => ({ ...v, fromAddress: value, fromPlaceId: placeId || (value === v.fromAddress ? v.fromPlaceId : ""), fromBranchId: value === v.fromAddress ? v.fromBranchId : "", ...(value !== v.fromAddress ? emptyBranchDetails : {}) }))}
               onClearSelection={() => setIntake(v => ({ ...v, fromAddress: "", fromBranchId: "", fromPlaceId: "", ...emptyBranchDetails }))}
               onSelect={() => setIntake(v => ({ ...v, fromBranchId: "", ...emptyBranchDetails }))}
               onBranchSelect={branch => setIntake(v => ({ ...v, ...(branch.id !== v.fromBranchId ? emptyBranchDetails : {}), fromAddress: branch.address, fromPlaceId: branch.googlePlaceId, fromBranchId: branch.id, storageContractStatus: "existing", storageRentalIntent: "no_reservation" }))}
               placeholder={t(lang, "Buscar dirección o sucursal oficial", "Search address or official branch")} data-testid="review-origin" />
               {intake.fromPlaceId && <p className="mt-1 break-all text-[10px] text-muted-foreground">{t(lang, "Identidad oficial", "Official identity")}: {intake.fromPlaceId}</p>}</div>
             <div><Label>{t(lang, "Destino", "Destination")}</Label><AddressAutocomplete value={intake.toAddress} allowBranchSelection
               aria-label={t(lang, "Dirección de destino", "Destination address")}
               coverageEndpoint="to" contextAddress={intake.fromAddress} contextPlaceId={intake.fromPlaceId} contextBranchId={intake.fromBranchId}
               selectedBranch={officialBranches.data?.branches?.find(branch => branch.id === intake.toBranchId) ||
                 (savedEndpoints.to.branch?.id === intake.toBranchId ? { ...savedEndpoints.to.branch, lat: savedEndpoints.to.branch.lat ?? "", lng: savedEndpoints.to.branch.lng ?? "" } : null)}
               onChange={(value, placeId) => setIntake(v => ({ ...v, toAddress: value, toPlaceId: placeId || (value === v.toAddress ? v.toPlaceId : ""), toBranchId: value === v.toAddress ? v.toBranchId : "", ...(value !== v.toAddress ? emptyBranchDetails : {}) }))}
               onClearSelection={() => setIntake(v => ({ ...v, toAddress: "", toBranchId: "", toPlaceId: "", ...emptyBranchDetails }))}
               onSelect={() => setIntake(v => ({ ...v, toBranchId: "", ...emptyBranchDetails }))}
               onBranchSelect={branch => setIntake(v => ({ ...v, ...(branch.id !== v.toBranchId ? emptyBranchDetails : {}), toAddress: branch.address, toPlaceId: branch.googlePlaceId, toBranchId: branch.id }))}
               placeholder={t(lang, "Buscar dirección o sucursal oficial", "Search address or official branch")} data-testid="review-destination" />
               {intake.toPlaceId && <p className="mt-1 break-all text-[10px] text-muted-foreground">{t(lang, "Identidad oficial", "Official identity")}: {intake.toPlaceId}</p>}</div>
              {showWorkspaceFullIntake && <>
              <div><Label>{t(lang, "Fecha de mudanza", "Move date")}</Label><Input type="date" value={intake.moveDate} onChange={e => setIntake(v => ({ ...v, moveDate: e.target.value }))} /></div>
              <div><Label>{t(lang, "Tamaño de vivienda", "Home size")}</Label><Input value={intake.homeSize} onChange={e => setIntake(v => ({ ...v, homeSize: e.target.value }))} /></div>
             <div className="sm:col-span-2 rounded-lg border border-[#d9d0df] bg-[#fbf9f6] p-3">
               <p className="mb-2 text-xs font-bold text-[#514657]">{t(lang, "Ventana, fechas preferidas y no disponibles", "Availability window, preferred and blocked dates")}</p>
               <MoveDatePreferences originAddress={intake.fromAddress} originPlaceId={intake.fromPlaceId} originBranchId={intake.fromBranchId || undefined}
                 availabilityStart={intake.moveAvailabilityStart} availabilityEnd={intake.moveAvailabilityEnd}
                 preferredDates={intake.preferredMoveDates.split(",").map(value => value.trim()).filter(Boolean)} blockedDates={intake.blockedMoveDates.split(",").map(value => value.trim()).filter(Boolean)}
                 onAvailabilityStartChange={value => setIntake(v => ({ ...v, moveAvailabilityStart: value }))} onAvailabilityEndChange={value => setIntake(v => ({ ...v, moveAvailabilityEnd: value }))}
                 onPreferredDatesChange={value => setIntake(v => ({ ...v, preferredMoveDates: value.join(", ") }))} onBlockedDatesChange={value => setIntake(v => ({ ...v, blockedMoveDates: value.join(", ") }))}
                 isSpanish={lang === "es"} primaryColor="#4e2069" />
             </div>
              </>}
              {showWorkspaceStorage && <>
             <div><Label>{t(lang, "Almacenaje", "Storage")}</Label><Input value={intake.storageOption} onChange={e => setIntake(v => ({ ...v, storageOption: e.target.value }))} /></div>
              <div className="sm:col-span-2 grid gap-3 rounded-lg border border-[#d9d0df] bg-white p-3 sm:grid-cols-2">
                <p className="sm:col-span-2 text-xs font-bold text-[#514657]">{t(lang, "Bodega solicitada · no es una reserva", "Requested storage · not a reservation")}</p>
                <div><Label>{t(lang, "Tamaño solicitado", "Requested size")}</Label><Input value={intake.storageSizeLabel} onChange={e => setIntake(v => ({ ...v, storageSizeLabel: e.target.value }))} placeholder={t(lang, "Ej. mediana", "e.g. medium")} /></div>
                <div><Label>{t(lang, "Área solicitada (m²)", "Requested area (m²)")}</Label><Input inputMode="decimal" value={intake.storageSizeM2} onChange={e => setIntake(v => ({ ...v, storageSizeM2: e.target.value }))} placeholder="—" /></div>
                <p className="sm:col-span-2 text-[11px] text-[#6d6075]">{t(lang, "Es una preferencia de tamaño; disponibilidad, contrato y reserva requieren confirmación independiente.", "This is a size preference; availability, contract and reservation require separate confirmation.")}</p>
              </div>
             <div className="sm:col-span-2 grid gap-3 rounded-lg border border-[#d9d0df] bg-[#fbf9f6] p-3 sm:grid-cols-2">
               <p className="sm:col-span-2 text-xs font-bold text-[#514657]">{t(lang, "Bodega existente · medidas confirmadas", "Existing storage · confirmed measurements")}</p>
               {!intake.fromBranchId && <div className="sm:col-span-2"><Label>{t(lang, "Situación de almacenaje", "Storage situation")}</Label><PlatformSelect className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={intake.storageContractStatus} onChange={e => setIntake(v => ({ ...v, storageContractStatus: e.target.value, storageRentalIntent: e.target.value === "existing" ? "no_reservation" : "", ...(e.target.value !== "existing" ? { storageExistingAreaM2: "", storageExistingHeightM: "" } : {}) }))}>
                 <option value="">{t(lang, "Sin confirmar", "Not confirmed")}</option><option value="existing">{t(lang, "Ya tiene contrato", "Existing contract")}</option><option value="needs_unit">{t(lang, "Necesita una unidad", "Needs a unit")}</option>
               </PlatformSelect></div>}
               {!intake.fromBranchId && intake.storageContractStatus === "needs_unit" && <div className="sm:col-span-2"><Label>{t(lang, "Intención de renta", "Rental intent")}</Label><PlatformSelect className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={intake.storageRentalIntent} onChange={e => setIntake(v => ({ ...v, storageRentalIntent: e.target.value }))}>
                 <option value="">{t(lang, "Aún no acordada", "Not agreed")}</option><option value="no_reservation">{t(lang, "Sin reserva", "No reservation")}</option><option value="reserve">{t(lang, "Interés en reservar, sujeto a disponibilidad", "Interested in reserving, subject to availability")}</option>
               </PlatformSelect><p className="mt-1 text-[11px] text-[#6d6075]">{t(lang, "Registrar interés no reserva una unidad ni confirma disponibilidad.", "Recording intent does not reserve a unit or confirm availability.")}</p></div>}
               {intake.storageContractStatus === "existing" && !intake.fromBranchId && <div className="sm:col-span-2"><ExistingStorageAssessment isSpanish={lang === "es"} area={intake.storageExistingAreaM2} height={intake.storageExistingHeightM} volume={assessmentVolume}
                 referenceScope={intake.toBranchId}
                 options={branchSizes.options} loading={branchSizes.loading} failed={branchSizes.failed}
                 onChange={(area, height) => setIntake(v => ({ ...v, storageExistingAreaM2: area, storageExistingHeightM: height }))}
                 onRetry={branchSizes.retry} /></div>}
               {!!intake.fromBranchId && <div className="sm:col-span-2"><OptionalMoveOutStorageSize assistedMode isSpanish={lang === "es"}
                 referenceScope={intake.fromBranchId}
                 optedIn={moveOutDisclosureOpen || !!(intake.storageExistingAreaM2 || intake.storageExistingHeightM)}
                 onOptInChange={value => {
                   setMoveOutDisclosureOpen(value);
                   if (!value) setIntake(v => ({ ...v, storageExistingAreaM2: "", storageExistingHeightM: "" }));
                 }}
                 area={intake.storageExistingAreaM2} height={intake.storageExistingHeightM} inventoryVolume={assessmentVolume}
                 options={branchSizes.options} loading={branchSizes.loading} failed={branchSizes.failed}
                 onChange={(area, height) => setIntake(v => ({ ...v, storageContractStatus: "existing", storageRentalIntent: "no_reservation", storageExistingAreaM2: area, storageExistingHeightM: height }))}
                 onRetry={branchSizes.retry} /></div>}
               <p className="sm:col-span-2 text-[11px] text-[#6d6075]">{t(lang, "Al cambiar domicilio se descarta la identidad anterior. Selecciona una identidad oficial desde el flujo de ubicación antes de guardar cambios de ruta.", "Changing an address clears its previous identity. Select a canonical location identity in the location workflow before saving route changes.")}</p>
             </div>
              </>}
              {showWorkspaceFullIntake && <div className="sm:col-span-2"><Label>{t(lang, "Notas del cliente", "Customer notes")}</Label><Textarea value={intake.clientNotes} onChange={e => setIntake(v => ({ ...v, clientNotes: e.target.value }))} /></div>}
            </fieldset>}
            {showWorkspaceServices && <div className="space-y-3">
             {!!quote?.quoteServices?.length && <section data-testid="review-legacy-scope" className="rounded-lg border bg-muted/30 p-3">
               <h3 className="text-xs font-bold">{t(lang, "Alcance guardado anteriormente · Solo lectura", "Previously saved scope · Read only")}</h3>
               <p className="mt-1 text-xs text-muted-foreground">{t(lang, "Servicios del catálogo anterior conservados en esta cotización, incluidos los inactivos. No son servicios adicionales nuevos ni se les asigna un precio nuevo aquí.", "Services from the previous catalog retained on this quote, including inactive entries. These are not new add-ons and are not newly priced here.")}</p>
               <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                 {quote.quoteServices.map((item, index) => <li key={item.id || item.serviceId || item.service?.id || index}>
                   {lang === "es" ? item.service?.nameEs || item.service?.name || item.service?.nameEn || item.serviceId || item.service?.id || t(lang, "Servicio guardado", "Saved service")
                     : item.service?.name || item.service?.nameEn || item.service?.nameEs || item.serviceId || item.service?.id || "Saved service"}
                 </li>)}
               </ul>
             </section>}
              <section data-testid="review-optional-services" className="w-full min-w-0 rounded-lg border p-3">
                <p className="mb-2 text-xs font-bold">{t(lang, "Servicios adicionales", "Add-on services")}</p>
                <p className="mb-2 text-xs text-muted-foreground">{t(lang, "Opciones del catálogo de Finanzas → Servicios adicionales. La estimación base de mudanza se mantiene separada.", "Options from Finance → Additional services. The core moving estimate remains separate.")}</p>
                {addOnCatalog.isLoading && <div className="space-y-2"><div className="h-4 animate-pulse rounded bg-[#f1ebf2]" /><div className="h-4 animate-pulse rounded bg-[#f1ebf2]" /></div>}
                {addOnCatalog.isError && <div role="alert" className="text-xs text-red-800">{t(lang, "No se pudo cargar el catálogo vigente. Tus selecciones se conservan.", "Could not load the current catalog. Your selections are preserved.")}<Button variant="outline" size="sm" className="ml-2" onClick={() => addOnCatalog.refetch()}>{t(lang, "Reintentar", "Retry")}</Button></div>}
                {!addOnCatalog.isLoading && !addOnCatalog.isError && <>
                  {!addOnCatalog.data?.ready && <div role="status" className="mb-2 rounded bg-amber-50 p-2 text-xs text-amber-900">
                    <p>{t(lang, "La configuración del catálogo está incompleta. No se pueden agregar servicios; las selecciones guardadas se conservan.", "Catalog setup is incomplete. Services cannot be added; saved selections are retained.")}</p>
                    <Button type="button" variant="outline" size="sm" onClick={() => addOnCatalog.refetch()}>{t(lang, "Verificar de nuevo", "Check again")}</Button>
                    {addOnCatalog.data?.canManageCatalog ? <a className="ml-2 underline" href="/admin/dashboard/ancillary-services">{t(lang, "Abrir catálogo en Finanzas", "Open catalog in Finance")}</a> : <p>{t(lang, "Solicita la revisión a una persona autorizada para administrar el catálogo.", "Ask an authorized catalog administrator to review setup.")}</p>}
                  </div>}
                  <Button type="button" variant="outline" size="sm" className="mb-2" onClick={() => addOnCatalog.refetch()} disabled={addOnCatalog.isFetching}>{t(lang, "Actualizar catálogo", "Refresh catalog")}</Button>
                  {addOnCatalog.data?.ready && addOnCatalog.data?.canManageCatalog && <a className="ml-2 text-xs underline" href="/admin/dashboard/ancillary-services">{t(lang, "Abrir catálogo en Finanzas", "Open catalog in Finance")}</a>}
                  {addOnCatalog.data?.ready && !currentChoices.length && <p data-testid="review-extras-empty" className="text-xs text-muted-foreground">{t(lang, "No hay servicios adicionales activos para esta cotización.", "There are no active additional services for this quote.")}</p>}
                  {[...currentChoices.filter(item => !retainedChoices.some(retained => retained.id === item.id)), ...retainedChoices].map((item: any, index: number, entries: any[]) => {
                    const selected = selectedAddOnIds.includes(item.id);
                    const unavailable = item.unavailable === true;
                    const unavailableRetained = unavailable && selected;
                    const retainedSnapshot = quote?.finalReview?.ancillarySelections?.find(snapshot => snapshot.id === item.id);
                    const isReconfirmed = item.reconfirmed === true;
                    const isConfigSelectable = addOnCatalog.data?.ready && !unavailable && item.priceReady !== false;
                    const serviceQuantities = selectedAddOnQuantities[item.id] || {};
                    const selectedQuantityTotal = Object.values(serviceQuantities).reduce((sum, quantity) => sum + quantity, 0);
                    const serviceTotal = item.pricingMode === "catalog" ? configuredCatalogTotal(item, serviceQuantities) : null;
                    return <div key={item.id} data-testid={unavailable ? "review-extra-retained" : "review-extra-choice"} className="border-t py-2">
                      {unavailable && (index === 0 || !entries[index - 1].unavailable) && <p className="mb-2 text-xs font-bold text-amber-900">{t(lang, "Selecciones guardadas no disponibles", "Retained unavailable selections")}</p>}
                      <label className="flex items-start gap-2 text-sm">
                        <Checkbox disabled={!editable || (!isConfigSelectable && !selected)} checked={selected} onCheckedChange={checked => {
                          if (checked === true) {
                            if (isConfigSelectable) setSelectedAddOnIds(ids => [...new Set([...ids, item.id])]);
                          } else removeAddOnSelection(item.id);
                        }} />
                        <span className="flex-1">{lang === "es" ? item.nameEs || item.name : item.name}{unavailable && <Badge variant="outline" className="ml-2 text-[10px]">{t(lang, "No disponible", "Unavailable")}</Badge>}
                          <span className="block text-xs text-muted-foreground">
                            {lang === "es" ? item.descriptionEs : item.description}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {item.pricingMode === "fixed" ? `${item.currency} ${item.fixedAmount}`
                              : item.pricingMode === "percentage" ? `${formatQuantity(item.percentageRate, lang)}% · ${t(lang, "del subtotal base", "of base subtotal")}`
                                : item.pricingMode === "catalog" ? t(lang, "Catálogo por artículo", "Per-item catalog")
                                  : t(lang, "Precio pendiente de configurar", "Price pending configuration")}
                          </span>
                          {item.priceReady === false && !unavailable && <span className="block text-xs text-amber-900">{t(lang, "Activo, pero no listo para una oferta: falta configurar un precio válido en Finanzas.", "Active, but not ready for an offer: configure valid pricing in Finance.")}</span>}
                        </span>
                      </label>
                      {unavailable && <div className="ml-6 text-xs text-muted-foreground"><p>ID: {item.id} · {item.identity || item.id}</p>{Object.entries(selectedAddOnQuantities[item.id] || {}).map(([id, quantity]) => <p key={id}>{(item.items || []).find((row: any) => row.id === id)?.[lang === "es" ? "nameEs" : "name"] || id} × {quantity}</p>)}</div>}
                      {selected && !unavailable && item.pricingMode === "catalog" && <div className="ml-6 mt-2 space-y-2 rounded-md bg-[#fbf9f6] p-2">
                        {(item.items || []).filter((row: any) => row.active).map((row: any) => {
                          const quantity = Math.min(9999, Math.max(0, serviceQuantities[row.id] || 0));
                          const lineAmount = configuredCatalogItemAmount(item, row.id, quantity);
                          return <div key={row.id} className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-x-2 gap-y-1 text-xs sm:grid-cols-[minmax(0,1fr)_5rem_auto]">
                            <span className="min-w-0">{lang === "es" ? row.nameEs || row.name : row.name} · {row.unitPrice == null ? t(lang, "Precio pendiente de configurar", "Price pending configuration") : money(row.unitPrice, item.currency)}</span>
                            <Input aria-label={`${t(lang, "Cantidad", "Quantity")}: ${lang === "es" ? row.nameEs || row.name : row.name}`} disabled={!editable} type="number" min="0" max="9999" step="1" className="h-8 w-20 bg-white" value={quantity} onChange={event => updateAddOnQuantity(item.id, row.id, event.target.value)} />
                            <span className="col-span-2 text-right text-[#6d6075] sm:col-span-1">{lineAmount ? money(lineAmount, item.currency) : row.unitPrice == null && quantity > 0 ? t(lang, "Precio pendiente de configurar", "Price pending configuration") : "—"}</span>
                          </div>;
                        })}
                        <p className="flex justify-between border-t pt-2 text-xs font-semibold text-[#4e2069]">
                          <span>{t(lang, "Total seleccionado", "Selected total")} · {selectedQuantityTotal}</span>
                          <span>{serviceTotal ? money(serviceTotal, item.currency) : selectedQuantityTotal ? t(lang, "Precio pendiente de configurar", "Price pending configuration") : "—"}</span>
                        </p>
                      </div>}
                      {invalidCatalogQuantitySelections.filter(row => row.serviceId === item.id).map(row => <div key={row.itemId} role="alert" className="ml-6 mt-2 flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-950">
                        <span>{t(lang, "Artículo guardado no disponible", "Saved item unavailable")}: {lang === "es" ? row.nameEs : row.name} × {row.quantity}</span>
                        <Button type="button" variant="outline" size="sm" disabled={!editable} onClick={() => updateAddOnQuantity(row.serviceId, row.itemId, "0")}>{t(lang, "Quitar cantidad", "Remove quantity")}</Button>
                      </div>)}
                      {unavailableRetained && <label className="ml-6 mt-2 flex items-start gap-2 rounded bg-amber-50 p-2 text-xs text-amber-950">
                        <Checkbox disabled={!editable || isReconfirmed} checked={reconfirmUnavailableIds.includes(item.id) || isReconfirmed} onCheckedChange={checked => setReconfirmUnavailableIds(ids => checked === true ? [...new Set([...ids, item.id])] : ids.filter(id => id !== item.id))} />
                        <span>{isReconfirmed ? t(lang, "Servicio retenido reconfirmado.", "Retained service reconfirmed.") : t(lang, "Reconfirmar explícitamente el servicio inactivo ya retenido para esta revisión.", "Explicitly reconfirm this already-retained inactive service for this review.")}</span>
                      </label>}
                    </div>;
                  })}
                  {!!invalidCatalogQuantitySelections.length && <p role="alert" className="mt-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950">{t(lang, "Retira cada cantidad de artículo no disponible antes de guardar.", "Remove each unavailable item quantity before saving.")}</p>}
                </>}
              </section>
            </div>}
           {changedFields.length > 0 && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><p className="font-bold">{t(lang, "Cambios pendientes", "Pending changes")} ({changedFields.length})</p><p className="mt-1">{changedFields.join(", ")}. {t(lang, "Recalcula y confirma la estimación en su casilla; una oferta enviada no se modifica.", "Recalculate and confirm the estimate with its checkbox; a sent offer will not be modified.")}</p></div>}
            {unconfirmedUnavailableIds.length > 0 && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">{t(lang, "Reconfirma cada servicio inactivo retenido o retíralo. Si falta su configuración, retira la selección o solicita restaurarla.", "Reconfirm each retained inactive service or remove it. If its configuration is missing, remove the selection or ask for it to be restored.")}</p>}
           <div><Label>{t(lang, "Motivo o contexto (opcional)", "Reason or context (optional)")}</Label><Textarea value={workspaceReason} onChange={e => setWorkspaceReason(e.target.value)} placeholder={t(lang, "Corrección confirmada con el cliente…", "Correction confirmed with customer…")} /></div>
           {reviewMutation.error && <div className="text-sm text-[#a52b3b]"><p>{coverageFailure
             ? t(lang,"No pudimos verificar la cobertura. Tus cambios se conservan.","Coverage could not be verified. Your changes are preserved.")
             :(reviewMutation.error as Error).message}</p>
             {coverageFailure && <Button type="button" variant="outline" className="mt-2" onClick={()=>setCoverageRecoveryOpen(true)}>{t(lang,"Ver cobertura","View coverage")}</Button>}
           </div>}
            <CommercialActionGuidance lang={lang} blockers={[
              !editable && { message: t(lang, "La edición no está autorizada en el estado actual.", "Editing is not authorized in the current state.") },
              reviewMutation.isPending && { message: t(lang, "Guardado pendiente.", "Save pending.") },
              (addOnCatalog.isLoading || addOnCatalog.isError) && { message: t(lang, "Verifica el catálogo de adicionales antes de guardar.", "Verify the add-on catalog before saving.") },
              unconfirmedUnavailableIds.length > 0 && { message: t(lang, "Confirma o retira los adicionales no disponibles.", "Confirm or remove unavailable add-ons.") },
              invalidCatalogQuantitySelections.length > 0 && { message: t(lang, "Corrige las cantidades del catálogo.", "Correct the catalog quantities.") },
              (!intake.fromAddress.trim() || !intake.toAddress.trim()) && { message: t(lang, "Completa las direcciones de origen y destino.", "Complete both origin and destination addresses.") },
            ]} />
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { resetWorkspaceDraft(); setWorkspaceOpen(false); }}><X className="mr-2 h-4 w-4" />{t(lang, "Cancelar", "Cancel")}</Button><Button onClick={() => reviewMutation.mutate()} disabled={!editable || reviewMutation.isPending || workspaceConflict || (workspaceEditorMode !== "route" && (addOnCatalog.isLoading || addOnCatalog.isError || unconfirmedUnavailableIds.length > 0 || invalidCatalogQuantitySelections.length > 0)) || !intake.fromAddress.trim() || !intake.toAddress.trim()}>{reviewMutation.isPending ? t(lang, "Guardando…", "Saving…") : t(lang, "Guardar cambios", "Save changes")}</Button></div>
         </DialogContent>
       </Dialog>
       <Dialog open={inventoryOpen} onOpenChange={setInventoryOpen}>
         <DialogContent className="flex h-[90dvh] max-h-[90vh] flex-col overflow-hidden sm:max-w-4xl">
            <DialogHeader><DialogTitle>{t(lang, "Inventario completo", "Full inventory")}</DialogTitle><DialogDescription>{editable ? t(lang, "Agrega, renombra, recategoriza, ajusta cantidades o elimina artículos. Guarda para invalidar el estimado anterior; recalcula y confirma la estimación en su casilla antes de preparar otra oferta.", "Add, rename, recategorize, adjust quantities, or remove items. Saving invalidates the old estimate; recalculate and confirm it with its checkbox before preparing another offer.") : workspace.data?.lockReason || t(lang, "La etapa actual o un servicio operativo bloquean los cambios.", "The current stage or an operational service locks changes.")}</DialogDescription></DialogHeader>
           <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
           {editable && !workspaceConflict && <ReviewInventoryConversation key={quoteId} quoteId={quoteId} version={draftReviewVersion.current}
             items={inventoryDraft} onChange={setInventoryDraft} onBusyChange={setInventoryChatBusy} />}
           <InventoryEditor key={quoteId} quoteId={quoteId} items={inventoryDraft.map((item: any) => ({ ...item, id: item.id || `${item.itemName}-${item.room || "room"}`, quoteId }))} isLocked={!editable || inventoryChatBusy || reviewMutation.isPending || workspaceConflict} draftMode onDraftItemsChange={setInventoryDraft} defaultCollapsed={false} />
           {workspaceConflict && <p role="alert">{t(lang, "La cotización cambió; descarta los cambios y vuelve a abrir.", "The quote changed; discard edits and reopen.")}</p>}
           {reviewMutation.isError && <p role="alert">{(reviewMutation.error as Error).message}</p>}
           </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t pt-3"><Button variant="outline" onClick={() => { setInventoryDraft((quote?.inventoryItems || []).map(item => ({ ...item }))); setInventoryOpen(false); }}>{t(lang, "Cancelar", "Cancel")}</Button>{editable && <Button onClick={() => reviewMutation.mutate()} disabled={reviewMutation.isPending || inventoryChatBusy || workspaceConflict}>{reviewMutation.isPending ? t(lang, "Guardando…", "Saving…") : t(lang, "Guardar inventario", "Save inventory")}</Button>}</div>
         </DialogContent>
       </Dialog>
       <Dialog open={reopenInventoryOpen} onOpenChange={setReopenInventoryOpen}>
         <DialogContent>
           <DialogHeader>
             <DialogTitle>{t(lang, "Reabrir para corregir inventario", "Reopen to revise inventory")}</DialogTitle>
             <DialogDescription>{t(lang, "La oferta enviada y las respuestas del cliente permanecerán en el historial. La cotización volverá a revisión, se invalidará el estimado y será obligatorio recalcular y enviar una nueva revisión.", "The sent offer and customer responses remain in history. The quote returns to review, its estimate is invalidated, and a recalculation plus a new offer revision will be required.")}</DialogDescription>
           </DialogHeader>
           <div className="space-y-2">
             <Label htmlFor="inventory-revision-reason">{t(lang, "Motivo de la corrección", "Reason for revision")}</Label>
             <Textarea id="inventory-revision-reason" autoFocus value={reopenReason} onChange={event => setReopenReason(event.target.value)} placeholder={t(lang, "Describe lo confirmado con el cliente…", "Describe what was confirmed with the customer…")} />
           </div>
           {reopenInventoryMutation.error && <p role="alert" className="text-sm text-[#a52b3b]">{(reopenInventoryMutation.error as Error).message}</p>}
           <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
             <Button variant="outline" onClick={() => setReopenInventoryOpen(false)}>{t(lang, "Cancelar", "Cancel")}</Button>
             <Button onClick={() => reopenInventoryMutation.mutate()} disabled={!reopenReason.trim() || reopenInventoryMutation.isPending}>{reopenInventoryMutation.isPending ? t(lang, "Reabriendo…", "Reopening…") : t(lang, "Confirmar y editar", "Confirm & edit")}</Button>
           </div>
         </DialogContent>
       </Dialog>
    </>
  );
}
