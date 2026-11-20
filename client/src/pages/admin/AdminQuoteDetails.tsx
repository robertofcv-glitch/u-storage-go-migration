import { formatQuantity } from "@shared/numberPresentation";
import { BiddingReadNotice } from "@/components/quote/BiddingReadNotice";
import { sendWithIntent } from "@/lib/outboundIntent";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { inventoryEstimateCopy, validSubmissionInventory } from "@shared/quoteSubmission";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { 
  Truck, MapPin,
  Home, Clock, Mail, ArrowLeft, Download,
  Send, Package, User, Phone, Gavel,
  AlertCircle, Eye, FileDown, Loader2, FileText, Star, MessageSquare, ThumbsUp, ThumbsDown,
  Warehouse
} from "lucide-react";
import { InventoryEditor } from "@/components/quote/InventoryEditor";
import { QuoteLifecycleSummary } from "@/components/quote/QuoteLifecycleSummary";
import { useManualSourcing } from "@/components/quote/ManualSourcingPanel";
import { useTranslation } from "react-i18next";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow, format } from "date-fns";
import { es, enUS } from "date-fns/locale";
import { useLocation, useRoute } from "wouter";
import { useState, useEffect } from "react";
import type { ReactNode } from "react";
import { useToast } from "@/hooks/use-toast";
import { PublicFeatureNotice, featureReady, usePublicFeatures } from "@/components/availability/PublicFeatureNotice";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useWorkflowStatuses } from "@/hooks/useWorkflowStatuses";
import { StorageMoveContext } from "@/components/quote/StorageMoveContext";
import { getStorageMoveContext } from "@shared/storageMoveContext";
import { AdminCommercialLifecycle } from "@/components/quote/AdminCommercialLifecycle";
import { NuevaReviewAction } from "@/components/quote/NuevaReviewAction";
import { CommercialActionSlotMount, CommercialActionSlotProvider } from "@/components/quote/CommercialActionSlot";
import { quoteStageForRecord, QUOTE_STAGE } from "@shared/workflowStages";
import { quoteDeadlineOverdue, quotePendingAction, quoteWorkspaceStage } from "@shared/quoteWorkspace";
import { COMMERCIAL_LABELS } from "@shared/quoteLifecycle";
import { SuperAdminDelete } from "@/components/admin/SuperAdminDelete";
import { deletionReturnPath } from "@/lib/adminDeletion";
import { AdminLeadOrigin } from "@/components/quote/AdminLeadOrigin";
import { QuoteActivityWorkspace } from "@/components/quote/QuoteActivityWorkspace";
import { AncillarySelectionSummary } from "@/components/quote/AncillarySelectionSummary";
import { QuoteViewingBoundary } from "@/components/quote/QuoteViewingBoundary";
import { ReservationSummaryDownload } from "@/components/quote/ReservationSummaryDownload";

interface CrmOutboxEntry {
  id: string;
  provider: string;
  partner: string;
  eventType: string;
  status: string;
  attempts: number;
  lastError: string | null;
  externalId: string | null;
  sentAt: string | null;
  dryRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface QuoteDetails {
  id: string;
  quoteNumber: string | null;
  userId: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  isPartial: boolean | null;
  fromAddress: string;
  toAddress: string;
  moveDate: string | null;
  moveAvailabilityStart: string | null;
  moveAvailabilityEnd: string | null;
  preferredMoveDates: string[];
  blockedMoveDates: string[];
  homeSize: string;
  storageOption: string | null;
  needsInsurance: boolean | null;
  needsPacking: boolean | null;
  needsUnpacking: boolean | null;
  needsBox: boolean | null;
  clientNotes: string | null;
  status: string | null;
  workflowStatus: string | null;
  commercialStage?: string | null;
  biddingMetadataUnavailable?: boolean;
  commercialState?: import("@shared/quoteLifecycle").CommercialState;
  estimatedCost: string | null;
  estimatedCostHigh: string | null;
  estimatedCurrency: string | null;
  inventoryLoad?: import("@shared/inventoryLoad").InventoryLoad;
  requiredVehicleVolumeM3?: number | string | null;
  requiredVehicleWeightKg?: number | null;
  requiredCrewCount?: number | null;
  suggestedPrice: string | null;
  finalPrice: string | null;
  workflowMode?: string | null;
  priceProposalAmount?: string | null;
  priceProposalCurrency?: string | null;
  priceProposalNote?: string | null;
  priceClientResponse?: string | null;
  priceClientChangeRequest?: string | null;
  paymentDeadline?: string | null;
  collectionStatus?: string | null;
  adminNotes: string | null;
  assignedMoverProfileId: string | null;
  biddingOpensAt: string | null;
  biddingClosesAt: string | null;
  clientConfirmedAt: string | null;
  partner: string | null;
  quoteOrigin?: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  landingPage: string | null;
  referrerUrl: string | null;
  storageBranchId: string | null;
  serviceMode?: string | null;
  storageBranchBrand?: string | null;
  storageBranchGooglePlaceId?: string | null;
  storageBranchName?: string | null;
  storageBranchAddress?: string | null;
  storageBranchSnapshot?: unknown;
  eligibilityCheckedAt?: string | null;
  eligibilityVersion?: number | null;
  storageMoveType: string | null;
  storageBranchDistanceKm: string | null;
  storageSizeLabel: string | null;
  storageSizeM2: string | null;
  storageAccepted: boolean | null;
  storageAcceptedAt: string | null;
  storageContractStatus?: string | null;
  storageRentalIntent?: string | null;
  storageSelectedUnitSnapshot?: {
    code?: string;
    usableSizeM2?: number | string;
    dimensions?: string;
    floor?: string | number;
    priceMxn?: number | string;
    promotion?: string;
    characteristics?: string[];
  } | null;
  storageAvailabilityStatus?: string | null;
  storageAvailabilityCheckedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  followUpOwnerId?: string | null;
  creator?: { id?: string; fullName?: string | null; email?: string | null } | null;
  followUpOwner?: { id?: string; fullName?: string | null; email?: string | null } | null;
  createdBy?: { id?: string; fullName?: string | null; email?: string | null } | null;
  followUpOwnerUser?: { id?: string; fullName?: string | null; email?: string | null } | null;
  user: {
    id: string;
    fullName: string | null;
    email: string | null;
    phone: string | null;
  } | null;
  inventoryItems: Array<{
    id: string;
    itemName: string;
    room: string | null;
    category: string | null;
    quantity: number;
    notes: string | null;
    measuredLengthM?: string | null;
    measuredWidthM?: string | null;
    measuredHeightM?: string | null;
  }>;
  quoteServices: Array<{ id?: string; service: { id: string; nameEn: string; nameEs: string }; creator?: { fullName?: string | null; email?: string | null } | null; followUpOwner?: { id?: string; fullName?: string | null; email?: string | null } | null }>;
  quoteAddOns: Array<{ addOn: { id: string; nameEn: string; nameEs: string } }>;
  finalReview?: { ancillarySelections?: Array<{ id: string; identity?: string; name?: string; nameEs?: string; description?: string; descriptionEs?: string; pricingMode?: "fixed" | "review" | "percentage" | "catalog"; currency?: string; fixedAmount?: string | null; percentageRate?: string | null; itemQuantities?: Record<string, number>; items?: Array<{ id: string; name: string; nameEs: string; unitPrice: string | null; active: boolean }>; legacyFlag?: string | null }> } | null;
  invitations: Array<{
    id: string;
    status: string;
    createdAt: string;
    viewedAt: string | null;
    respondedAt: string | null;
    moverProfile: {
      id: string;
      companyName: string;
      contactEmail: string | null;
    };
  }>;
  bids: Array<{
    id: string;
    amount: string;
    originalAmount: string | null;
    isOriginalPrice: boolean | null;
    adjustmentReason: string | null;
    currency: string;
    status: string;
    adminReviewStatus: string | null;
    adminReviewNote: string | null;
    adminReviewedAt: string | null;
    proposedMoveDate: string | null;
    validUntil: string | null;
    estimatedHours: number | null;
    crewSize: number | null;
    vehiclesNeeded: number | null;
    notes: string | null;
    submittedAt: string | null;
    clientPreferenceRank: number | null;
    clientPreferenceUpdatedAt: string | null;
    moverProfile: {
      id: string;
      companyName: string;
      contactEmail: string | null;
    };
  }>;
  assignedMover: {
    id: string;
    companyName: string;
    contactEmail: string | null;
    contactPhone: string | null;
  } | null;
}

interface QuoteDocument {
  id: string;
  quoteId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  version: number;
  createdAt: string;
}

interface StatusHistoryEntry {
  id: string;
  quoteId: string;
  fromStatus: string | null;
  toStatus: string;
  changedBy: string | null;
  note: string | null;
  createdAt: string;
}

interface ClientUser {
  id: string;
  fullName: string | null;
  email: string | null;
}

interface QuoteRating {
  id: string;
  quoteId: string;
  raterUserId: string;
  targetUserId: string;
  moverProfileId: string | null;
  direction: string;
  starRating: number;
  excellenceCategories: string[];
  improvementCategories: string[];
  createdAt: string;
  comments?: {
    publicComment: string | null;
    privateComment: string | null;
  } | null;
  aiTags?: Array<{
    tag: string;
    tagEs: string | null;
    sentiment: string;
  }>;
  rater?: {
    id: string;
    fullName: string | null;
    email: string | null;
  } | null;
}

const homeSizeLabels: Record<string, { es: string; en: string }> = {
  studio: { es: 'Estudio', en: 'Studio' },
  '1br': { es: '1 Habitación', en: '1 Bedroom' },
  '2br': { es: '2 Habitaciones', en: '2 Bedrooms' },
  '3br': { es: '3 Habitaciones', en: '3 Bedrooms' },
  '4br': { es: '4+ Habitaciones', en: '4+ Bedrooms' },
  house: { es: 'Casa', en: 'House' },
  office: { es: 'Oficina', en: 'Office' },
};

const bidStatusColors: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-800',
  submitted: 'bg-blue-100 text-blue-800',
  withdrawn: 'bg-red-100 text-red-800',
  accepted: 'bg-green-100 text-green-800',
  rejected: 'bg-red-100 text-red-800',
};

export default function AdminQuoteDetails() {
  return <QuoteViewingBoundary managed={<ManagedQuoteDetails />} />;
}

function ManagedQuoteDetails() {
  const { t, i18n } = useTranslation();
  const [_, setLocation] = useLocation();
  const [match, params] = useRoute("/admin/dashboard/quotes/:quoteId");
  const quoteId = params?.quoteId;
  const cleanupReturn = deletionReturnPath(new URLSearchParams(window.location.search).get("cleanupReturn"));
  const returnAfterCleanup = () => setLocation(cleanupReturn
    ? `${cleanupReturn}?deletionPreview=${encodeURIComponent(cleanupReturn.split("/").at(-1)!)}`
    : "/admin/dashboard/quotes", { replace: true });
  const locale = i18n.language === 'es' ? es : enUS;
  const lang = i18n.language === 'es' ? 'es' : 'en';
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: publicFeatures, isLoading: crmFeatureLoading, isError: crmFeatureError } = usePublicFeatures();
  const crmReady = !crmFeatureLoading && !crmFeatureError && featureReady(publicFeatures, "crm");
  const [selectedClient, setSelectedClient] = useState<string>('');
  const [reassignDialogOpen, setReassignDialogOpen] = useState(false);
  const [sendingPdf, setSendingPdf] = useState(false);
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [selectedPartners, setSelectedPartners] = useState<string[]>([]);
  const [inviteDeadline, setInviteDeadline] = useState('');
  const [inviteMessage, setInviteMessage] = useState('');
  const [countdownText, setCountdownText] = useState<string | null>(null);
  const [removeInvitationId, setRemoveInvitationId] = useState<string | null>(null);
  const [removeNote, setRemoveNote] = useState('');
  const [editDeadlineDialogOpen, setEditDeadlineDialogOpen] = useState(false);
  const [newDeadline, setNewDeadline] = useState('');
  const [deadlineNote, setDeadlineNote] = useState('');
  const [closeBiddingDialogOpen, setCloseBiddingDialogOpen] = useState(false);
  const [closeBiddingNote, setCloseBiddingNote] = useState('');
  const [selectedFollowUpOwner, setSelectedFollowUpOwner] = useState('');
  const [selectedServiceOwner, setSelectedServiceOwner] = useState<Record<string, string>>({});
  const [quoteWorkspaceTab, setQuoteWorkspaceTab] = useState<"stage" | "details" | "activity" | "finance">("stage");
  useEffect(() => {
    const navigate = (event: Event) => {
      const tab = (event as CustomEvent<{ tab?: string }>).detail?.tab;
      const mapping: Record<string, "stage" | "details" | "activity" | "finance"> = {
        workspace: "stage", details: "details", activity: "activity", offers: "finance",
      };
      if (tab && mapping[tab]) setQuoteWorkspaceTab(mapping[tab]);
    };
    window.addEventListener("quote-workspace-navigate", navigate);
    return () => window.removeEventListener("quote-workspace-navigate", navigate);
  }, []);
  const { statuses, getStatusLabel, getStatusColor, getStatusDescription } = useWorkflowStatuses();
  const commercialStateQuery = useQuery<{ stage: import("@shared/quoteLifecycle").CommercialState;
    workQueueStage?: import("@shared/quoteLifecycle").CommercialState; advancedWithoutSending?: boolean }>({
    queryKey: [`/api/admin/quotes/${quoteId}/commercial`], enabled: !!quoteId,
  });

  const { data: quoteData, isLoading, refetch, error: quoteLoadError } = useQuery<{ quote?: QuoteDetails } | QuoteDetails>({
    queryKey: [`/api/admin/quotes/${quoteId}`],
    enabled: !!quoteId,
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}`, { credentials: "include" });
      const body = await response.json();
      if (!response.ok) throw Object.assign(new Error(body.message || "Quote unavailable"), { code: body.code });
      return body;
    },
  });

  const { data: documentsData, refetch: refetchDocuments } = useQuery<{ documents: QuoteDocument[] }>({
    queryKey: [`/api/admin/quotes/${quoteId}/documents`],
    enabled: !!quoteId,
  });

  const { data: historyData } = useQuery<{ history: StatusHistoryEntry[] }>({
    queryKey: [`/api/admin/quotes/${quoteId}/history`],
    enabled: !!quoteId,
  });

  const { data: clientsData } = useQuery<{ users: ClientUser[] }>({
    queryKey: ['/api/admin/users'],
  });
  const { data: teamData } = useQuery<{ teamMembers: ClientUser[] }>({
    queryKey: ['/api/admin/assisted-quotes/team-members'],
  });

  const { data: ratingsData } = useQuery<QuoteRating[]>({
    queryKey: [`/api/quotes/${quoteId}/ratings`],
    enabled: !!quoteId,
  });

  const { data: activePartnersData } = useQuery<{ partners: Array<{ id: string; companyName: string; user: { fullName: string } }> }>({
    queryKey: ['/api/admin/active-partners'],
    enabled: inviteDialogOpen,
  });

  const { data: crmOutboxData, isError: crmOutboxError } = useQuery<{ entries: CrmOutboxEntry[] }>({
    queryKey: [`/api/admin/quotes/${quoteId}/crm-outbox`],
    enabled: !!quoteId,
  });

  const retryCrmMutation = useMutation({
    mutationFn: async (entryId: string) => {
      if (!crmReady) throw new Error(lang === 'es' ? 'La disponibilidad del CRM no se pudo verificar' : 'CRM availability could not be verified');
      const res = await fetch(`/api/admin/crm/outbox/${entryId}/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) throw new Error('Failed to retry CRM delivery');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/crm-outbox`] });
      toast({
        title: lang === 'es' ? 'Reintento programado' : 'Retry scheduled',
        description: lang === 'es' ? 'El envío al CRM se reintentará en breve' : 'CRM delivery will be retried shortly',
      });
    },
    onError: () => {
      toast({
        title: lang === 'es' ? 'Error' : 'Error',
        description: lang === 'es' ? 'No se pudo reintentar el envío' : 'Could not retry delivery',
        variant: 'destructive',
      });
    },
  });

  // Get active partners for invitations (only partners with 'active' status can be invited)
  const moverProfiles = (activePartnersData?.partners || [])
    .map((p) => ({ id: p.id, companyName: p.companyName || p.user?.fullName || 'Unknown' }));

  const quote = (quoteLoadError ? undefined : quoteData && 'quote' in quoteData ? quoteData.quote : quoteData) as QuoteDetails | undefined;
  const preliminaryInventoryEligible = validSubmissionInventory(quote?.inventoryItems);
  const verifiedReview = useQuery<{
    preparationDraft?: { amount?: string; currency?: string };
    offers?: Array<{ amount: string; currency: string; version: number; acceptedAt?: string | null; supersededAt?: string | null; snapshot?: unknown }>;
  }>({
    queryKey: [`/api/admin/quotes/${quoteId}/final-review`],
    enabled: !!quoteId && quote?.workflowMode === "dispatch",
  });
  const verifiedSourcing = useQuery<{
    availability?: string; route?: string | null; current?: { status: string; packet?: { partner?: { companyName?: string } } } | null;
  }>({
    queryKey: [`/api/admin/quotes/${quoteId}/sourcing`],
    enabled: !!quoteId && quote?.workflowMode === "dispatch",
  });
  const verifiedManual = useManualSourcing(quoteId || "", !!quoteId && quote?.workflowMode === "dispatch");
  const sentPrice = verifiedReview.data?.offers?.find(offer => offer.snapshot && offer.acceptedAt && !offer.supersededAt);
  const savedPrice = verifiedReview.data?.preparationDraft;
  const hasSavedPrice = savedPrice?.amount && Number.isFinite(Number(savedPrice.amount)) && Number(savedPrice.amount) > 0 && /^[A-Z]{3}$/.test(savedPrice.currency || "");
  const verifiedPriceKind = verifiedReview.isError ? (lang === "es" ? "Precio sin verificar" : "Price unverified")
    : sentPrice ? (lang === "es" ? `Oferta enviada v${sentPrice.version}` : `Sent offer v${sentPrice.version}`)
      : hasSavedPrice ? (lang === "es" ? "Borrador guardado" : "Saved draft")
        : preliminaryInventoryEligible && quote?.estimatedCost ? (lang === "es" ? "Estimación" : "Estimate")
          : (lang === "es" ? "Precio final" : "Final price");
  const verifiedPriceAmount = verifiedReview.isError ? "—"
    : sentPrice ? `${formatQuantity(sentPrice.amount, lang)} ${sentPrice.currency}`
      : hasSavedPrice ? `${formatQuantity(savedPrice.amount, lang)} ${savedPrice.currency}`
        : preliminaryInventoryEligible && quote?.estimatedCost ? `${formatQuantity(quote.estimatedCost, lang)}${quote.estimatedCostHigh ? ` – ${formatQuantity(quote.estimatedCostHigh, lang)}` : ""} ${quote.estimatedCurrency || "—"}`
          : (lang === "es" ? "Pendiente" : "Pending");
  const verifiedPriceLabel = `${verifiedPriceKind}: ${verifiedPriceAmount}`;
  const sourcingHeader = verifiedManual.isSuccess && verifiedManual.data.route === "manual"
    ? (lang === "es" ? `Manual · Mover pendiente · Recursos no reservados · ${verifiedManual.data.authority && !verifiedManual.data.blocker ? "Autorizado" : "Autorización pendiente"}`
      : `Manual · Mover pending · Resources not reserved · ${verifiedManual.data.authority && !verifiedManual.data.blocker ? "Authorized" : "Authority pending"}`)
    : verifiedSourcing.isError || verifiedSourcing.data?.availability === "setup_required"
    ? (lang === "es" ? "Mover y método sin verificar" : "Mover and route unverified")
    : verifiedSourcing.data?.route || verifiedSourcing.data?.current
      ? `${verifiedSourcing.data.route === "manual" ? "Manual override" : verifiedSourcing.data.route === "direct" ? (lang === "es" ? "Asignación directa" : "Direct allocation") : verifiedSourcing.data.route === "bidding" ? (lang === "es" ? "Licitación" : "Bidding") : (lang === "es" ? "Método pendiente" : "Route pending")} · ${verifiedSourcing.data.current?.packet?.partner?.companyName || (lang === "es" ? "Mover pendiente" : "Mover pending")} · ${verifiedSourcing.data.current?.status === "accepted" ? (lang === "es" ? "Términos aceptados; recursos por separado" : "Terms accepted; resources separate") : (lang === "es" ? "Confirmación pendiente" : "Confirmation pending")}`
      : undefined;
  const documents = documentsData?.documents || [];
  const history = historyData?.history || [];

  // Countdown timer for bidding deadline
  useEffect(() => {
    const isBiddingActive = quote?.workflowStatus === 'bidding_open' || quote?.workflowStatus === 'bidding';
    if (!quote?.biddingClosesAt || !isBiddingActive) {
      setCountdownText(null);
      return;
    }

    const updateCountdown = () => {
      const now = new Date().getTime();
      const deadline = new Date(quote.biddingClosesAt!).getTime();
      const diff = deadline - now;

      if (diff <= 0) {
        setCountdownText(lang === 'es' ? 'Licitación cerrada' : 'Bidding closed');
        return;
      }

      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);

      if (days > 0) {
        setCountdownText(`${days}d ${hours}h ${minutes}m`);
      } else if (hours > 0) {
        setCountdownText(`${hours}h ${minutes}m ${seconds}s`);
      } else {
        setCountdownText(`${minutes}m ${seconds}s`);
      }
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [quote?.biddingClosesAt, quote?.workflowStatus, lang]);
  const clients = clientsData?.users || [];
  const teamMembers = teamData?.teamMembers || [];
  const ratings = ratingsData || [];

  const reassignMutation = useMutation({
    mutationFn: async (newUserId: string) => {
      const res = await fetch(`/api/admin/quotes/${quoteId}/reassign`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: newUserId }),
      });
      if (!res.ok) throw new Error('Failed to reassign quote');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      toast({
        title: lang === 'es' ? 'Cotización reasignada' : 'Quote reassigned',
        description: lang === 'es' ? 'La cotización ha sido asignada al nuevo cliente' : 'The quote has been assigned to the new client',
      });
      setSelectedClient('');
      setReassignDialogOpen(false);
    },
    onError: () => {
      toast({
        title: lang === 'es' ? 'Error' : 'Error',
        description: lang === 'es' ? 'No se pudo reasignar la cotización' : 'Could not reassign the quote',
        variant: 'destructive',
      });
    },
  });

  const followUpOwnerMutation = useMutation({
    mutationFn: async (ownerId: string) => {
      const res = await fetch(`/api/admin/assisted-quotes/drafts/${quoteId}/follow-up-owner`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ followUpOwnerId: ownerId }),
      });
      if (!res.ok) throw new Error('Failed to assign follow-up owner');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
      setSelectedFollowUpOwner('');
      toast({ title: lang === 'es' ? 'Seguimiento asignado' : 'Follow-up assigned' });
    },
    onError: () => toast({ title: lang === 'es' ? 'No se pudo asignar el seguimiento' : 'Could not assign follow-up', variant: 'destructive' }),
  });

  const recordFollowUpMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/admin/assisted-quotes/drafts/${quoteId}/follow-ups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ channel: 'unspecified' }),
      });
      if (!res.ok) throw new Error('Failed to record follow-up');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      toast({ title: lang === 'es' ? 'Primera atención registrada' : 'First follow-up recorded' });
    },
    onError: () => toast({ title: lang === 'es' ? 'No se pudo registrar la atención' : 'Could not record follow-up', variant: 'destructive' }),
  });

  const serviceOwnerMutation = useMutation({
    mutationFn: async ({ serviceId, ownerId }: { serviceId: string; ownerId: string }) => {
       const res = await fetch(`/api/admin/quote-services/${serviceId}/follow-up-owner`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ followUpOwnerId: ownerId }),
      });
      if (!res.ok) throw new Error('Failed to assign service follow-up');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
      toast({ title: lang === 'es' ? 'Seguimiento del servicio asignado' : 'Service follow-up assigned' });
    },
    onError: () => toast({ title: lang === 'es' ? 'No se pudo asignar el servicio' : 'Could not assign service follow-up', variant: 'destructive' }),
  });

  const bidReviewMutation = useMutation({
    mutationFn: async ({ bidId, status, note }: { bidId: string; status: 'approved' | 'rejected'; note?: string }) => {
      const res = await fetch(`/api/admin/bids/${bidId}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, note }),
      });
      if (!res.ok) throw new Error('Failed to review bid');
      return res.json();
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
      toast({
        title: variables.status === 'approved' 
          ? (lang === 'es' ? 'Oferta aprobada' : 'Bid approved')
          : (lang === 'es' ? 'Oferta rechazada' : 'Bid rejected'),
        description: variables.status === 'approved'
          ? (lang === 'es' ? 'La oferta ahora está visible para el cliente' : 'The bid is now visible to the client')
          : (lang === 'es' ? 'La oferta ha sido rechazada' : 'The bid has been rejected'),
      });
    },
    onError: () => {
      toast({
        title: lang === 'es' ? 'Error' : 'Error',
        description: lang === 'es' ? 'No se pudo procesar la oferta' : 'Could not process the bid',
        variant: 'destructive',
      });
    },
  });

  const finalizePartnerMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/admin/quotes/${quoteId}/finalize-partner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) throw new Error('Failed to finalize Mover');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
      toast({
        title: lang === 'es' ? 'Mover finalizado' : 'Mover finalized',
        description: lang === 'es' ? 'El Mover ha sido confirmado' : 'The Mover has been confirmed',
      });
    },
    onError: () => {
      toast({
        title: lang === 'es' ? 'Error' : 'Error',
        description: lang === 'es' ? 'No se pudo finalizar el Mover' : 'Could not finalize the Mover',
        variant: 'destructive',
      });
    },
  });

  const bulkInviteMutation = useMutation({
    mutationFn: async ({ moverProfileIds, dueAt, message }: { moverProfileIds: string[]; dueAt?: string; message?: string }) => {
      const res = await fetch(`/api/admin/quotes/${quoteId}/bulk-invitations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          moverProfileIds,
          dueAt,
          message,
          quotedAmount: quote?.suggestedPrice || (preliminaryInventoryEligible ? quote?.estimatedCost : undefined)
        }),
      });
      if (!res.ok) throw new Error('Failed to send invitations');
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
      toast({
        title: lang === 'es' ? 'Invitaciones enviadas' : 'Invitations sent',
        description: lang === 'es' 
          ? `Se enviaron ${data.count} invitaciones a Movers`
          : `${data.count} Mover invitations sent`,
      });
      setInviteDialogOpen(false);
      setSelectedPartners([]);
      setInviteDeadline('');
      setInviteMessage('');
    },
    onError: () => {
      toast({
        title: lang === 'es' ? 'Error' : 'Error',
        description: lang === 'es' ? 'No se pudieron enviar las invitaciones' : 'Could not send invitations',
        variant: 'destructive',
      });
    },
  });

  const handleSendInvitations = () => {
    if (selectedPartners.length === 0) return;
    bulkInviteMutation.mutate({
      moverProfileIds: selectedPartners,
      dueAt: inviteDeadline || undefined,
      message: inviteMessage || undefined,
    });
  };

  // Remove partner from bidding
  const removeInvitationMutation = useMutation({
    mutationFn: async ({ invitationId, note }: { invitationId: string; note?: string }) => {
      const res = await fetch(`/api/admin/invitations/${invitationId}/withdraw`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      });
      if (!res.ok) throw new Error('Failed to remove Mover');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
      toast({
        title: lang === 'es' ? 'Mover removido' : 'Mover removed',
        description: lang === 'es' ? 'El Mover ha sido removido de la licitación' : 'The Mover has been removed from bidding',
      });
      setRemoveInvitationId(null);
      setRemoveNote('');
    },
    onError: () => {
      toast({
        title: lang === 'es' ? 'Error' : 'Error',
        description: lang === 'es' ? 'No se pudo remover el Mover' : 'Could not remove the Mover',
        variant: 'destructive',
      });
    },
  });

  // Update bidding deadline
  const updateDeadlineMutation = useMutation({
    mutationFn: async ({ deadline, note }: { deadline: string; note?: string }) => {
      const res = await fetch(`/api/admin/quotes/${quoteId}/bidding-deadline`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deadline, note }),
      });
      if (!res.ok) throw new Error('Failed to update deadline');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
      toast({
        title: lang === 'es' ? 'Fecha actualizada' : 'Deadline updated',
        description: lang === 'es' ? 'La fecha límite de licitación ha sido actualizada' : 'The bidding deadline has been updated',
      });
      setEditDeadlineDialogOpen(false);
      setNewDeadline('');
      setDeadlineNote('');
    },
    onError: () => {
      toast({
        title: lang === 'es' ? 'Error' : 'Error',
        description: lang === 'es' ? 'No se pudo actualizar la fecha' : 'Could not update the deadline',
        variant: 'destructive',
      });
    },
  });

  // Close bidding manually
  const closeBiddingMutation = useMutation({
    mutationFn: async ({ note }: { note?: string }) => {
      const res = await fetch(`/api/admin/quotes/${quoteId}/close-bidding`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      });
      if (!res.ok) throw new Error('Failed to close bidding');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
      queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] });
      toast({
        title: lang === 'es' ? 'Licitación cerrada' : 'Bidding closed',
        description: lang === 'es' ? 'La licitación ha sido cerrada exitosamente' : 'Bidding has been closed successfully',
      });
      setCloseBiddingDialogOpen(false);
      setCloseBiddingNote('');
    },
    onError: () => {
      toast({
        title: lang === 'es' ? 'Error' : 'Error',
        description: lang === 'es' ? 'No se pudo cerrar la licitación' : 'Could not close bidding',
        variant: 'destructive',
      });
    },
  });

  const togglePartnerSelection = (profileId: string) => {
    setSelectedPartners(prev => 
      prev.includes(profileId) 
        ? prev.filter(id => id !== profileId)
        : [...prev, profileId]
    );
  };

  const handleSendPdf = async () => {
    if (!quote) return;
    setSendingPdf(true);
    try {
      await sendWithIntent(`/api/quotes/${quoteId}/pdf/send`, {
        email: quote.contactEmail || quote.user?.email,
        language: lang,
      });
      toast({
        title: lang === 'es' ? 'PDF enviado' : 'PDF sent',
        description: lang === 'es' ? 'El PDF ha sido enviado por correo' : 'The PDF has been sent by email',
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
      ]);
      // Explicitly refetch documents to show the newly generated PDF
      await refetchDocuments();
    } catch (error: any) {
      toast({
        title: lang === 'es' ? 'Error' : 'Error',
        description: error.message || (lang === 'es' ? 'No se pudo enviar el PDF' : 'Could not send the PDF'),
        variant: 'destructive',
      });
    } finally {
      setSendingPdf(false);
    }
  };

  const sidebarLinks = getAdminSidebarLinks(i18n.language);

  if (isLoading) {
    return (
      <DashboardLayout links={sidebarLinks} userType="admin">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-8 w-8 animate-spin text-action" />
        </div>
      </DashboardLayout>
    );
  }

  const discardedDraft = (quoteLoadError as (Error & { code?: string }) | null)?.code === "ASSISTED_DRAFT_DISCARDED";
  if (quoteLoadError && !discardedDraft) return <DashboardLayout links={sidebarLinks} userType="admin"><div role="alert" className="space-y-3">
    <p>{lang === "es" ? "No se pudo cargar la cotización. Puede que ya no exista o que el acceso no esté disponible." : "Could not load the quote. It may no longer exist or access may be unavailable."}</p>
    <Button variant="outline" onClick={() => refetch()}>{lang === "es" ? "Reintentar" : "Retry"}</Button>
    <Button variant="outline" onClick={returnAfterCleanup}>{lang === "es" ? "Volver" : "Go back"}</Button>
  </div></DashboardLayout>;
  if (!quote || discardedDraft) {
    return (
      <DashboardLayout links={sidebarLinks} userType="admin">
        <div className="flex flex-col items-center justify-center h-64 gap-4">
          <AlertCircle className="h-12 w-12 text-red-500" />
          <p className="text-lg text-muted-foreground">
            {discardedDraft
              ? (lang === 'es' ? 'Esta cotización fue descartada. Su historial se conserva y no puede continuarse.' : 'This quote was discarded. Its history is retained and it cannot be continued.')
              : (lang === 'es' ? 'Cotización no encontrada' : 'Quote not found')}
          </p>
          <Button variant="outline" onClick={() => setLocation('/admin/dashboard/quotes')} data-testid="button-back-not-found">
            <ArrowLeft className="h-4 w-4 mr-2" />
            {lang === 'es' ? 'Volver a cotizaciones' : 'Back to quotes'}
          </Button>
        </div>
      </DashboardLayout>
    );
  }

  const currentStatus = quoteStageForRecord(quote);
  const isWon = currentStatus === QUOTE_STAGE.CLOSED_WON;
  const commercialStateVerified = commercialStateQuery.isSuccess && !commercialStateQuery.isError;
  // Team work-queue placement (same rule as Sales). The stored commercial
  // classification remains authoritative for guards, finance and delivery.
  const commercialStage = commercialStateVerified
    ? commercialStateQuery.data.workQueueStage || commercialStateQuery.data.stage : quoteWorkspaceStage(quote);
  const advancedWithoutSending = commercialStateVerified && commercialStage === "sent" &&
    commercialStateQuery.data.advancedWithoutSending === true;
  const commercialStageLabel = commercialStateVerified
    ? `${COMMERCIAL_LABELS[commercialStage][lang]}${advancedWithoutSending ? (lang === "es" ? " · sin enviar" : " · not sent") : ""}`
    : commercialStateQuery.isError
      ? (lang === "es" ? "No se pudo verificar la etapa comercial" : "Commercial stage could not be verified")
      : (lang === "es" ? "Verificando etapa comercial" : "Verifying commercial stage");
  const pendingQuoteAction = quotePendingAction({ ...quote, commercialState: commercialStage }, lang);
  const homeLabel = homeSizeLabels[quote.homeSize]?.[lang] || quote.homeSize;
  const isStartedDraft = commercialStage === "draft";
  const draftOrigin = (quote.quoteOrigin || "").toLowerCase();
  const customerDetails: ReactNode = (
    <Card className="border-[#4e2069]/15 bg-[#fffdfa]">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><User className="h-5 w-5" />{lang === "es" ? "Cliente" : "Customer"}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5 md:grid-cols-2">
        <div>
          <p className="text-sm font-medium text-muted-foreground">{lang === "es" ? "Cliente asociado" : "Associated customer"}</p>
          {quote.user ? (
            <div className="mt-1 flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted"><User className="h-4 w-4 text-primary" /></div>
              <div><p className="font-medium">{quote.user.fullName || quote.user.email}</p><p className="text-sm text-muted-foreground">{quote.user.email}</p></div>
            </div>
          ) : <p className="mt-1 text-amber-600">{lang === "es" ? "Sin cliente asociado" : "No customer associated"}</p>}
          <Dialog open={reassignDialogOpen} onOpenChange={setReassignDialogOpen}>
            <DialogTrigger asChild><Button variant="link" size="sm" className="h-auto px-0 text-action" data-testid="button-reassign-quote">{lang === "es" ? "Reasignar cliente" : "Reassign customer"}</Button></DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{lang === "es" ? "Reasignar cotización" : "Reassign quote"}</DialogTitle>
                <DialogDescription>{lang === "es" ? "Selecciona el cliente asociado a esta cotización." : "Select the customer associated with this quote."}</DialogDescription>
              </DialogHeader>
              <div className="space-y-4 pt-2">
                <Select value={selectedClient} onValueChange={setSelectedClient}>
                  <SelectTrigger data-testid="select-new-client"><SelectValue placeholder={lang === "es" ? "Seleccionar cliente" : "Select customer"} /></SelectTrigger>
                  <SelectContent>{clients.map(client => <SelectItem key={client.id} value={client.id} data-testid={`select-item-client-${client.id}`}>{client.fullName || client.email} ({client.email})</SelectItem>)}</SelectContent>
                </Select>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setReassignDialogOpen(false)} data-testid="button-cancel-reassign">{lang === "es" ? "Cancelar" : "Cancel"}</Button>
                  <Button onClick={() => reassignMutation.mutate(selectedClient)} disabled={!selectedClient || reassignMutation.isPending} data-testid="button-confirm-reassign">
                    {reassignMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{lang === "es" ? "Reasignar" : "Reassign"}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>
        <div>
          <p className="text-sm font-medium text-muted-foreground">{lang === "es" ? "Contacto" : "Contact"}</p>
          <div className="mt-1 space-y-1 text-sm">
            <p className="flex items-center gap-2"><User className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="min-w-0 break-all">{quote.contactName?.trim() || quote.user?.fullName?.trim() || (lang === "es" ? "Nombre no proporcionado" : "Name not provided")}</span></p>
            <p className="flex items-center gap-2"><Mail className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="min-w-0 break-all">{quote.contactEmail?.trim() || quote.user?.email?.trim() || (lang === "es" ? "Correo no proporcionado" : "Email not provided")}</span></p>
            <p className="flex items-center gap-2"><Phone className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="min-w-0 break-all">{quote.contactPhone?.trim() || quote.user?.phone?.trim() || (lang === "es" ? "Teléfono no proporcionado" : "Phone not provided")}</span></p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
  const routeStorageDetails: ReactNode = (
    <div className="space-y-4">
      <Card className="border-[#4e2069]/15 bg-[#fffdfa]">
        <CardHeader><CardTitle className="flex items-center gap-2"><MapPin className="h-5 w-5" />{lang === "es" ? "Ruta y vivienda" : "Route & home"}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{lang === "es" ? "Origen" : "Origin"}</p><p className="mt-1 break-words font-medium">{quote.fromAddress?.trim() || (lang === "es" ? "Origen no proporcionado" : "Origin not provided")}</p></div>
          <div><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{lang === "es" ? "Destino" : "Destination"}</p><p className="mt-1 break-words font-medium">{quote.toAddress?.trim() || (lang === "es" ? "Destino no proporcionado" : "Destination not provided")}</p></div>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-2 border-t pt-3">
            <Home className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm font-medium">{lang === "es" ? "Tamaño de vivienda" : "Home size"}:</span><Badge variant="secondary">{homeLabel || "—"}</Badge>
          </div>
        </CardContent>
      </Card>
      {Boolean(quote.storageOption && quote.storageOption !== "none" || quote.storageBranchId || quote.storageMoveType || quote.storageAccepted != null || quote.storageContractStatus || quote.storageSizeLabel || quote.storageSizeM2 || quote.storageSelectedUnitSnapshot) && <Card className="border-[#4e2069]/15 bg-[#fffdfa]" data-testid="storage-recommendation-section">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Warehouse className="h-5 w-5 text-action" />{lang === "es" ? "Contexto de bodega" : "Storage context"}</CardTitle>
          <CardDescription>{lang === "es" ? "Datos guardados al reservar, independientes del catálogo actual." : "Booking-time facts, independent of the current catalog."}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <StorageMoveContext quote={quote} lang={lang} />
          {(quote.storageBranchDistanceKm || getStorageMoveContext(quote).branch?.googlePlaceId) && <dl className="grid gap-3 text-xs sm:grid-cols-2">
            {quote.storageBranchDistanceKm && <div><dt className="text-muted-foreground">{lang === "es" ? "Distancia guardada" : "Saved distance"}</dt><dd>{formatQuantity(quote.storageBranchDistanceKm, lang)} km</dd></div>}
            {getStorageMoveContext(quote).branch?.googlePlaceId && <div><dt className="text-muted-foreground">Google Place ID</dt><dd className="break-all">{getStorageMoveContext(quote).branch?.googlePlaceId}</dd></div>}
          </dl>}
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={quote.storageAccepted ? "border-green-200 bg-green-100 text-green-800" : quote.storageAccepted === false ? "border-slate-200 bg-slate-100 text-slate-700" : "border-amber-200 bg-amber-100 text-amber-800"} data-testid="status-storage-decision">
              {quote.storageAccepted ? (lang === "es" ? "Aceptada" : "Accepted") : quote.storageAccepted === false ? (lang === "es" ? "No aceptada" : "Declined") : (lang === "es" ? "Sin respuesta" : "No response")}
            </Badge>
            {quote.storageContractStatus && <Badge variant="secondary">{quote.storageContractStatus === "existing" ? (lang === "es" ? "Contrato existente" : "Existing contract") : (lang === "es" ? "Requiere unidad" : "Unit needed")}</Badge>}
            {quote.storageOption && quote.storageOption !== "none" && <Badge variant="outline">{quote.storageOption}</Badge>}
          </div>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <div><p className="text-muted-foreground">{lang === "es" ? "Tamaño sugerido" : "Suggested size"}</p><p className="font-medium" data-testid="text-storage-size">{quote.storageSizeLabel || "—"}{quote.storageSizeM2 ? ` · ${formatQuantity(quote.storageSizeM2, lang)} m²` : ""}</p></div>
            <div><p className="text-muted-foreground">{lang === "es" ? "Decisión registrada" : "Decision recorded"}</p><p className="font-medium">{quote.storageAcceptedAt ? format(new Date(quote.storageAcceptedAt), "PPp", { locale }) : "—"}</p></div>
            {quote.storageSelectedUnitSnapshot && <div className="rounded-md border border-[#ead9d0] bg-[#fffaf6] p-3 sm:col-span-2" data-testid="text-storage-unit-snapshot">
              <p className="text-muted-foreground">{lang === "es" ? "Unidad seleccionada al reservar" : "Unit selected at booking"}</p>
              <p className="font-medium">{formatQuantity(quote.storageSelectedUnitSnapshot.usableSizeM2, lang)} m² · {quote.storageSelectedUnitSnapshot.dimensions || "—"} · {lang === "es" ? "Piso" : "Floor"} {quote.storageSelectedUnitSnapshot.floor ?? "—"}{quote.storageSelectedUnitSnapshot.priceMxn != null ? ` · $${formatQuantity(quote.storageSelectedUnitSnapshot.priceMxn, lang)} MXN/${lang === "es" ? "mes" : "mo"}` : ""}</p>
              {quote.storageSelectedUnitSnapshot.code && <p className="text-xs text-muted-foreground">{lang === "es" ? "Código" : "Code"}: {quote.storageSelectedUnitSnapshot.code}</p>}
              {quote.storageSelectedUnitSnapshot.promotion && <p className="text-xs text-green-700">{quote.storageSelectedUnitSnapshot.promotion}</p>}
              {quote.storageAvailabilityCheckedAt && <p className="text-xs text-muted-foreground">{lang === "es" ? "Disponibilidad consultada" : "Availability checked"}: {format(new Date(quote.storageAvailabilityCheckedAt), "PPp", { locale })}</p>}
            </div>}
          </div>
        </CardContent>
      </Card>}
    </div>
  );
  const inventoryServicesDetails: ReactNode = (
    <div className="space-y-4">
      <InventoryEditor
        quoteId={quote.id}
        items={quote.inventoryItems.map(item => ({ id: item.id, quoteId: quote.id, itemName: item.itemName, category: item.category, room: item.room, quantity: item.quantity, notes: item.notes, measuredLengthM: item.measuredLengthM, measuredWidthM: item.measuredWidthM, measuredHeightM: item.measuredHeightM }))}
        isLocked
        allowMeasurements
        onItemsChange={() => refetch()}
        onRecalculate={() => refetch()}
        defaultCollapsed
      />
      {quote.inventoryItems.some(item => item.notes) && <dl className="space-y-2 text-sm">{quote.inventoryItems.filter(item => item.notes).map(item =>
        <div key={item.id}><dt className="font-semibold">{item.itemName}</dt><dd className="whitespace-pre-wrap">{item.notes}</dd></div>)}</dl>}
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Package className="h-5 w-5" />{lang === "es" ? "Adicionales y servicios" : "Add-ons & services"}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div><p className="mb-2 text-sm font-medium">{lang === "es" ? "Selecciones adicionales" : "Additional selections"}</p><AncillarySelectionSummary quote={quote} isSpanish={lang === "es"} /></div>
          {quote.quoteServices?.length > 0 && <div className="space-y-2 border-t pt-3">
            {quote.quoteServices.map(item => {
              const serviceKey = item.id || item.service.id;
              return <div key={serviceKey} className="flex flex-col gap-2 rounded-md border bg-muted/20 p-3 text-sm md:flex-row md:items-center md:justify-between">
                <div><p className="font-medium">{lang === "es" ? item.service.nameEs : item.service.nameEn}</p><p className="text-xs text-muted-foreground">{lang === "es" ? "Creador" : "Creator"}: {item.creator?.fullName || item.creator?.email || "—"} · {lang === "es" ? "Seguimiento" : "Follow-up"}: {item.followUpOwner?.fullName || item.followUpOwner?.email || "—"}</p></div>
                {!isWon && <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Select value={selectedServiceOwner[serviceKey] || ""} onValueChange={value => setSelectedServiceOwner(current => ({ ...current, [serviceKey]: value }))}>
                    <SelectTrigger className="h-8 w-full max-w-[180px]"><SelectValue placeholder={lang === "es" ? "Asignar seguimiento" : "Assign follow-up"} /></SelectTrigger>
                    <SelectContent>{teamMembers.map(member => <SelectItem key={member.id} value={member.id}>{member.fullName || member.email}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button size="sm" variant="outline" className="h-8" disabled={!selectedServiceOwner[serviceKey] || !item.id || serviceOwnerMutation.isPending} onClick={() => item.id && serviceOwnerMutation.mutate({ serviceId: item.id, ownerId: selectedServiceOwner[serviceKey] })}>{lang === "es" ? "Asignar" : "Assign"}</Button>
                </div>}
              </div>;
            })}
          </div>}
        </CardContent>
      </Card>
    </div>
  );
  const assignmentLegacyDetails: ReactNode = quote.workflowMode === "dispatch" ? null : isWon ? (
    <p className="text-sm">{lang === "es" ? "Mover asignado · registro histórico" : "Assigned Mover · historical record"}: {quote.assignedMover
      ? `${quote.assignedMover.companyName} · ${quote.assignedMover.contactEmail || "—"} · ${quote.assignedMover.contactPhone || "—"}`
      : (lang === "es" ? "Sin registro" : "No record")}</p>
  ) : (
    <details className="rounded-xl border border-[#4e2069]/15 bg-[#fffdfa] p-4">
      <summary className="cursor-pointer font-semibold">{lang === "es" ? "Gestión de licitación heredada" : "Legacy bidding management"}</summary>
      <div className="mt-4 space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Gavel className="h-5 w-5" />{lang === "es" ? "Ofertas de Movers" : "Mover bids"}<Badge variant="secondary">{quote.bids.length}</Badge></CardTitle>
            {(quote.biddingOpensAt || quote.biddingClosesAt || quote.workflowStatus === "bidding_open" || quote.workflowStatus === "bidding") && <CardDescription className="space-y-2">
              {quote.biddingOpensAt && <p>{lang === "es" ? "Apertura" : "Opens"}: {format(new Date(quote.biddingOpensAt), "PPp", { locale })}</p>}
              <div className="flex flex-wrap items-center gap-2"><span>{lang === "es" ? "Cierre" : "Closes"}: {quote.biddingClosesAt ? format(new Date(quote.biddingClosesAt), "PPp", { locale }) : (lang === "es" ? "Sin fecha" : "No deadline")}</span>
                <Button size="sm" variant="outline" onClick={() => { if (quote.biddingClosesAt) { const date = new Date(quote.biddingClosesAt); setNewDeadline(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`); } else setNewDeadline(""); setEditDeadlineDialogOpen(true); }}>{lang === "es" ? "Editar cierre" : "Edit deadline"}</Button>
                {(quote.workflowStatus === "bidding_open" || quote.workflowStatus === "bidding") && <Button size="sm" variant="outline" onClick={() => setCloseBiddingDialogOpen(true)}>{lang === "es" ? "Cerrar licitación" : "Close bidding"}</Button>}
              </div>
              {countdownText && <p>{lang === "es" ? "Tiempo restante" : "Time remaining"}: {countdownText}</p>}
            </CardDescription>}
          </CardHeader>
          <CardContent className="space-y-3">
            {quote.bids.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">{lang === "es" ? "Sin ofertas todavía" : "No bids yet"}</p> : quote.bids.map(bid => (
              <div key={bid.id} className="rounded-lg border bg-slate-50 p-3" data-testid={`bid-${bid.id}`}>
                <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-medium">{bid.moverProfile.companyName}</p><p className="text-xs text-muted-foreground">{bid.moverProfile.contactEmail}</p></div><p className="font-semibold">${formatQuantity(bid.amount, lang)} {bid.currency}</p></div>
                {bid.originalAmount && parseFloat(bid.amount) !== parseFloat(bid.originalAmount) && <p className="mt-1 text-xs text-muted-foreground">{lang === "es" ? "Precio original" : "Original price"}: ${formatQuantity(bid.originalAmount, lang)}{bid.adjustmentReason ? ` · ${bid.adjustmentReason}` : ""}</p>}
                {bid.isOriginalPrice === false && <Badge variant="outline">{lang === "es" ? "Precio modificado" : "Modified price"}</Badge>}
                {bid.clientPreferenceRank != null && <p className="text-xs">#{bid.clientPreferenceRank} · {lang === "es" ? "Preferencia del cliente" : "Customer preference"}</p>}
                <div className="mt-2 flex flex-wrap gap-2"><Badge className={bidStatusColors[bid.status] || "bg-gray-100"}>{bid.status}</Badge>{bid.adminReviewStatus && <Badge variant="outline">{bid.adminReviewStatus}</Badge>}{bid.clientPreferenceRank !== null && <Badge variant="secondary">#{bid.clientPreferenceRank} {lang === "es" ? "Preferida por cliente" : "Client preferred"}</Badge>}</div>
                {(bid.estimatedHours || bid.crewSize || bid.vehiclesNeeded || bid.proposedMoveDate) && <p className="mt-2 text-xs text-muted-foreground">{bid.estimatedHours != null && `${formatQuantity(bid.estimatedHours, lang)} h · `}{bid.crewSize && `${bid.crewSize} ${lang === "es" ? "personas" : "crew"} · `}{bid.vehiclesNeeded && `${bid.vehiclesNeeded} ${lang === "es" ? "vehículos" : "vehicles"} · `}{bid.proposedMoveDate && `${lang === "es" ? "Fecha propuesta" : "Proposed date"}: ${format(new Date(bid.proposedMoveDate), "PP", { locale })}`}</p>}
                {bid.notes && <p className="mt-2 text-sm">{bid.notes}</p>}
                {bid.adminReviewStatus === "pending" && bid.status === "submitted" && <div className="mt-3 flex gap-2 border-t pt-3">
                  <Button size="sm" onClick={() => bidReviewMutation.mutate({ bidId: bid.id, status: "approved" })} disabled={bidReviewMutation.isPending}>{lang === "es" ? "Aprobar" : "Approve"}</Button>
                  <Button size="sm" variant="destructive" onClick={() => bidReviewMutation.mutate({ bidId: bid.id, status: "rejected" })} disabled={bidReviewMutation.isPending}>{lang === "es" ? "Rechazar" : "Reject"}</Button>
                </div>}
                {bid.adminReviewNote && <p className="mt-2 text-xs text-muted-foreground">{bid.adminReviewNote}</p>}
                {bid.adminReviewedAt && <p className="mt-2 text-xs text-muted-foreground">{lang === "es" ? "Revisada" : "Reviewed"}: {format(new Date(bid.adminReviewedAt), "PPp", { locale })}</p>}
              </div>
            ))}
            <div className="border-t pt-4">
              <Dialog open={inviteDialogOpen} onOpenChange={open => {
                setInviteDialogOpen(open);
                if (open && quote.biddingClosesAt) {
                  const deadline = new Date(quote.biddingClosesAt);
                  setInviteDeadline(`${deadline.getFullYear()}-${String(deadline.getMonth() + 1).padStart(2, "0")}-${String(deadline.getDate()).padStart(2, "0")}T${String(deadline.getHours()).padStart(2, "0")}:${String(deadline.getMinutes()).padStart(2, "0")}`);
                }
              }}>
                <DialogTrigger asChild><Button>{lang === "es" ? "Invitar Movers" : "Invite Movers"}</Button></DialogTrigger>
                <DialogContent className="max-h-[80vh] max-w-lg overflow-y-auto">
                  <DialogHeader><DialogTitle>{lang === "es" ? "Invitar Movers a ofertar" : "Invite Movers to bid"}</DialogTitle><DialogDescription>{lang === "es" ? "Selecciona los Movers y agrega la fecha límite." : "Select Movers and set a bid deadline."}</DialogDescription></DialogHeader>
                  <div className="space-y-4">
                    <p className="font-semibold">{quote.suggestedPrice || preliminaryInventoryEligible && quote.estimatedCost ? `$${formatQuantity(quote.suggestedPrice || quote.estimatedCost, lang)} ${quote.estimatedCurrency || "MXN"}` : inventoryEstimateCopy[lang]}</p>
                    <div><Label htmlFor="invite-deadline">{lang === "es" ? "Fecha límite" : "Bid deadline"}</Label><Input id="invite-deadline" type="datetime-local" value={inviteDeadline} onChange={event => setInviteDeadline(event.target.value)} /></div>
                    <div><Label htmlFor="invite-message">{lang === "es" ? "Mensaje" : "Message"}</Label><Textarea id="invite-message" value={inviteMessage} onChange={event => setInviteMessage(event.target.value)} rows={2} /></div>
                    <Select onValueChange={value => { if (value && !selectedPartners.includes(value)) setSelectedPartners([...selectedPartners, value]); }}>
                      <SelectTrigger><SelectValue placeholder={lang === "es" ? "Selecciona un Mover" : "Select a Mover"} /></SelectTrigger>
                      <SelectContent>{moverProfiles.filter(profile => !quote.invitations.some(invitation => invitation.moverProfile.id === profile.id) && !selectedPartners.includes(profile.id)).map(profile => <SelectItem key={profile.id} value={profile.id}>{profile.companyName}</SelectItem>)}</SelectContent>
                    </Select>
                    <div className="flex flex-wrap gap-2">{selectedPartners.map(partnerId => <Badge key={partnerId} variant="secondary">{moverProfiles.find(partner => partner.id === partnerId)?.companyName || partnerId}<button type="button" className="ml-2" onClick={() => setSelectedPartners(selectedPartners.filter(id => id !== partnerId))}>×</button></Badge>)}</div>
                    <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setInviteDialogOpen(false)}>{lang === "es" ? "Cancelar" : "Cancel"}</Button><Button onClick={handleSendInvitations} disabled={!selectedPartners.length || bulkInviteMutation.isPending}>{bulkInviteMutation.isPending ? (lang === "es" ? "Enviando…" : "Sending…") : (lang === "es" ? "Enviar invitaciones" : "Send invitations")}</Button></div>
                  </div>
                </DialogContent>
              </Dialog>
            </div>
            {quote.invitations.length > 0 && <div className="space-y-2 border-t pt-4"><p className="font-medium">{lang === "es" ? "Invitaciones enviadas" : "Sent invitations"}</p>{quote.invitations.map(invitation => <div key={invitation.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2" data-testid={`invitation-${invitation.id}`}><span className={invitation.status === "withdrawn" ? "line-through text-muted-foreground" : ""}>{invitation.moverProfile.companyName}</span><div className="flex items-center gap-2"><Badge variant="outline">{invitation.status}</Badge>{invitation.status !== "withdrawn" && invitation.status !== "bid_submitted" && <Button size="sm" variant="outline" onClick={() => setRemoveInvitationId(invitation.id)}>{lang === "es" ? "Quitar" : "Remove"}</Button>}</div></div>)}</div>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Truck className="h-5 w-5" />{lang === "es" ? "Mover asignado (registro)" : "Assigned Mover (record)"}</CardTitle></CardHeader>
          <CardContent>{quote.assignedMover ? <div className="space-y-1"><p className="font-semibold">{quote.assignedMover.companyName}</p><p className="text-sm text-muted-foreground">{quote.assignedMover.contactEmail || "—"}</p>{quote.assignedMover.contactPhone && <p className="text-sm text-muted-foreground">{quote.assignedMover.contactPhone}</p>}</div> : <p className="text-sm text-muted-foreground">{lang === "es" ? "No hay Mover registrado como asignado." : "No Mover is recorded as assigned."}</p>}</CardContent>
        </Card>
        <Dialog open={removeInvitationId !== null} onOpenChange={open => { if (!open) setRemoveInvitationId(null); }}>
          <DialogContent><DialogHeader><DialogTitle>{lang === "es" ? "Quitar Mover" : "Remove Mover"}</DialogTitle><DialogDescription>{lang === "es" ? "Retira la invitación de la licitación." : "Withdraw this invitation from bidding."}</DialogDescription></DialogHeader><div className="space-y-3"><Label htmlFor="remove-note">{lang === "es" ? "Nota opcional" : "Optional note"}</Label><Textarea id="remove-note" value={removeNote} onChange={event => setRemoveNote(event.target.value)} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setRemoveInvitationId(null); setRemoveNote(""); }}>{lang === "es" ? "Cancelar" : "Cancel"}</Button><Button variant="destructive" onClick={() => removeInvitationId && removeInvitationMutation.mutate({ invitationId: removeInvitationId, note: removeNote })} disabled={removeInvitationMutation.isPending}>{lang === "es" ? "Quitar" : "Remove"}</Button></div></div></DialogContent>
        </Dialog>
        <Dialog open={editDeadlineDialogOpen} onOpenChange={setEditDeadlineDialogOpen}>
          <DialogContent><DialogHeader><DialogTitle>{lang === "es" ? "Editar cierre" : "Edit deadline"}</DialogTitle></DialogHeader><div className="space-y-3"><Label htmlFor="new-deadline">{lang === "es" ? "Fecha límite" : "Bid deadline"}</Label><Input id="new-deadline" type="datetime-local" value={newDeadline} onChange={event => setNewDeadline(event.target.value)} /><Label htmlFor="deadline-note">{lang === "es" ? "Nota opcional" : "Optional note"}</Label><Textarea id="deadline-note" value={deadlineNote} onChange={event => setDeadlineNote(event.target.value)} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setEditDeadlineDialogOpen(false); setNewDeadline(""); setDeadlineNote(""); }}>{lang === "es" ? "Cancelar" : "Cancel"}</Button><Button onClick={() => updateDeadlineMutation.mutate({ deadline: newDeadline, note: deadlineNote })} disabled={updateDeadlineMutation.isPending || !newDeadline}>{lang === "es" ? "Guardar" : "Save"}</Button></div></div></DialogContent>
        </Dialog>
        <Dialog open={closeBiddingDialogOpen} onOpenChange={setCloseBiddingDialogOpen}>
          <DialogContent><DialogHeader><DialogTitle>{lang === "es" ? "Cerrar licitación" : "Close bidding"}</DialogTitle></DialogHeader><div className="space-y-3"><Label htmlFor="close-bidding-note">{lang === "es" ? "Nota opcional" : "Optional note"}</Label><Textarea id="close-bidding-note" value={closeBiddingNote} onChange={event => setCloseBiddingNote(event.target.value)} /><div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setCloseBiddingDialogOpen(false); setCloseBiddingNote(""); }}>{lang === "es" ? "Cancelar" : "Cancel"}</Button><Button variant="destructive" onClick={() => closeBiddingMutation.mutate({ note: closeBiddingNote })} disabled={closeBiddingMutation.isPending}>{lang === "es" ? "Cerrar licitación" : "Close bidding"}</Button></div></div></DialogContent>
        </Dialog>
      </div>
    </details>
  );
  const supportingDetails: ReactNode = quote.clientNotes || quote.adminNotes ? (
    <div className="space-y-4">
      {quote.clientNotes && <Card><CardHeader><CardTitle>{lang === "es" ? "Notas del cliente" : "Customer notes"}</CardTitle></CardHeader><CardContent><p className="whitespace-pre-wrap">{quote.clientNotes}</p></CardContent></Card>}
      {quote.adminNotes && <Card><CardHeader><CardTitle className="flex items-center gap-2"><FileText className="h-5 w-5" />{lang === "es" ? "Notas de administración" : "Admin notes"}</CardTitle></CardHeader><CardContent><p className="whitespace-pre-wrap">{quote.adminNotes}</p></CardContent></Card>}
    </div>
  ) : null;
  const attributionDetails: ReactNode = <AdminLeadOrigin quote={quote} lang={lang} />;
  const diagnosticsDetails: ReactNode = (crmOutboxData?.entries?.length ?? 0) > 0 || crmOutboxError ? (
    <Card data-testid="crm-sync-section">
      <CardHeader><CardTitle className="flex items-center gap-2"><Send className="h-5 w-5 text-blue-500" />{lang === "es" ? "Sincronización CRM" : "CRM sync"}</CardTitle><CardDescription>{lang === "es" ? "Estado registrado de entrega al CRM del Mover." : "Recorded delivery status to the Mover CRM."}</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <PublicFeatureNotice feature="crm" staff />
        {crmOutboxError && <p role="alert" className="text-sm text-red-600">{lang === "es" ? "No se pudo actualizar el diagnóstico de CRM; se muestran los registros disponibles." : "CRM diagnostics could not be refreshed; available records are shown."}</p>}
        {(crmOutboxData?.entries || []).map(entry => {
          const statusConfig: Record<string, { label: string; labelEs: string; className: string }> = {
            sent: { label: "Sent", labelEs: "Enviado", className: "border-green-200 bg-green-100 text-green-800" },
            pending: { label: "Pending", labelEs: "Pendiente", className: "border-amber-200 bg-amber-100 text-amber-800" },
            dry_run: { label: "Dry run (awaiting credentials)", labelEs: "Simulación (esperando credenciales)", className: "border-blue-200 bg-blue-100 text-blue-800" },
            failed: { label: "Failed", labelEs: "Fallido", className: "border-red-200 bg-red-100 text-red-800" },
            retired: { label: "Retired at go-live (not sent)", labelEs: "Retirado al salir en vivo (no enviado)", className: "border-gray-200 bg-gray-100 text-gray-700" },
          };
          const config = statusConfig[entry.status] || statusConfig.pending;
          return <div key={entry.id} className="rounded-lg border p-4" data-testid={`crm-entry-${entry.id}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2"><Badge variant="outline" className={config.className}>{lang === "es" ? config.labelEs : config.label}</Badge><Badge variant="secondary">{entry.partner}</Badge><span className="text-xs text-muted-foreground">{entry.eventType}</span></div>
                <p className="text-xs text-muted-foreground">{lang === "es" ? "Intentos" : "Attempts"}: {entry.attempts}{entry.sentAt && ` · ${lang === "es" ? "Enviado" : "Sent"}: ${format(new Date(entry.sentAt), "PPp", { locale })}`}{!entry.sentAt && entry.dryRunAt && ` · ${lang === "es" ? "Registrado" : "Recorded"}: ${format(new Date(entry.dryRunAt), "PPp", { locale })}`}</p>
                {entry.externalId && <p className="break-all font-mono text-xs text-muted-foreground">Salesforce ID: {entry.externalId}</p>}
                {entry.lastError && <p className="text-xs text-red-600">{entry.lastError}</p>}
                {entry.status === "dry_run" && <p className="text-xs text-blue-700">{lang === "es" ? "Se enviará al configurar las credenciales de Salesforce." : "It will send once Salesforce credentials are configured."}</p>}
              </div>
              {(entry.status === "failed" || entry.status === "pending") && <Button variant="outline" size="sm" onClick={() => { if (crmReady) retryCrmMutation.mutate(entry.id); }} disabled={retryCrmMutation.isPending || !crmReady}>{lang === "es" ? "Reintentar" : "Retry"}</Button>}
            </div>
          </div>;
        })}
      </CardContent>
    </Card>
  ) : null;
  const ratingsDetails: ReactNode = ratings.length ? (
    <Card data-testid="quote-ratings-section">
      <CardHeader><CardTitle className="flex items-center gap-2"><Star className="h-5 w-5 text-amber-500" />{lang === "es" ? "Calificaciones" : "Ratings"}</CardTitle><CardDescription>{lang === "es" ? "Calificaciones registradas para esta mudanza." : "Ratings recorded for this move."}</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        {ratings.map(rating => <div key={rating.id} className="rounded-lg border p-4" data-testid={`rating-${rating.id}`}>
          <div className="flex flex-wrap items-center justify-between gap-2"><Badge variant={rating.direction === "client_to_partner" ? "default" : "secondary"}>{rating.direction === "client_to_partner" ? (lang === "es" ? "Cliente → Mover" : "Client → Mover") : (lang === "es" ? "Mover → Cliente" : "Mover → Client")}</Badge><div className="flex items-center gap-1">{[1, 2, 3, 4, 5].map(star => <Star key={star} className={`h-4 w-4 ${star <= rating.starRating ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"}`} />)}<span className="ml-1 text-sm font-medium">{rating.starRating}/5</span></div><span className="text-xs text-muted-foreground">{format(new Date(rating.createdAt), "PP", { locale })}</span></div>
          <p className="mt-2 text-sm text-muted-foreground">{lang === "es" ? "Por" : "By"}: <span className="font-medium text-foreground">{rating.rater?.fullName || rating.rater?.email || "—"}</span></p>
          {(rating.excellenceCategories?.length > 0 || rating.improvementCategories?.length > 0) && <div className="mt-3 flex flex-wrap gap-2">{rating.excellenceCategories?.map(category => <Badge key={category} variant="outline" className="border-green-300 bg-green-50 text-green-700"><ThumbsUp className="mr-1 h-3 w-3" />{category}</Badge>)}{rating.improvementCategories?.map(category => <Badge key={category} variant="outline" className="border-orange-300 bg-orange-50 text-orange-700"><ThumbsDown className="mr-1 h-3 w-3" />{category}</Badge>)}</div>}
          {rating.comments?.publicComment && <div className="mt-3 rounded-lg bg-slate-50 p-3"><p className="mb-1 flex items-center gap-2 text-xs text-muted-foreground"><MessageSquare className="h-3 w-3" />{lang === "es" ? "Comentario público" : "Public comment"}</p><p className="text-sm">{rating.comments.publicComment}</p></div>}
          {rating.comments?.privateComment && <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3"><p className="mb-1 flex items-center gap-2 text-xs text-amber-700"><Eye className="h-3 w-3" />{lang === "es" ? "Comentario privado" : "Private comment"}</p><p className="text-sm text-amber-900">{rating.comments.privateComment}</p></div>}
          {rating.aiTags?.length ? <div className="mt-3 flex flex-wrap gap-1 border-t pt-3">{rating.aiTags.map((tag, index) => <Badge key={`${tag.tag}-${index}`} variant="outline">{lang === "es" && tag.tagEs ? tag.tagEs : tag.tag}</Badge>)}</div> : null}
        </div>)}
      </CardContent>
    </Card>
  ) : null;
  const detailsContent = {
    customer: customerDetails,
    routeStorage: routeStorageDetails,
    inventoryServices: inventoryServicesDetails,
    assignmentLegacy: assignmentLegacyDetails,
    supporting: supportingDetails,
    attribution: attributionDetails,
    diagnostics: diagnosticsDetails,
    ratings: ratingsDetails,
  };
  
  return (
    <DashboardLayout links={sidebarLinks} userType="admin">
      <div className="flex flex-col gap-4 lg:gap-6">
        <BiddingReadNotice unavailable={quote.biddingMetadataUnavailable} spanish={lang === "es"} />
        <div className="flex flex-wrap gap-2">
          {cleanupReturn && <Button variant="outline" onClick={returnAfterCleanup}>{lang === "es" ? "Volver al registro y actualizar vista previa" : "Return to record and refresh preview"}</Button>}
          <SuperAdminDelete kind="quotes" id={quote.id} onDeleted={returnAfterCleanup} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 max-w-full items-center gap-4">
            <Button variant="ghost" size="icon" onClick={() => setLocation('/admin/dashboard/quotes')} data-testid="button-back-to-quotes">
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div className="min-w-0">
              <div className="flex items-center gap-3 flex-wrap">
          <h1 className="break-words text-lg font-bold tracking-tight text-foreground">
                  {quote.quoteNumber || quote.id.slice(0, 8)}
                </h1>
                 <Badge className="border-0 bg-[#351d3d] text-[#fff8f2]" data-testid="badge-service-type">
                   {lang === 'es' ? getStorageMoveContext(quote).labels.serviceEs : getStorageMoveContext(quote).labels.serviceEn}
                 </Badge>
                 {getStorageMoveContext(quote).labels.directionEs && (
                   <Badge variant="outline" className="border-[#b85631] text-[#8d3f3a]">
                     {lang === 'es' ? getStorageMoveContext(quote).labels.directionEs : getStorageMoveContext(quote).labels.directionEn}
                   </Badge>
                 )}
                 {isStartedDraft && (
                  <Badge variant="outline" className="border-amber-500 text-amber-600">
                     {lang === 'es' ? 'Iniciada' : 'Started'}
                  </Badge>
                )}
                 {isStartedDraft && draftOrigin === "public" && <Badge variant="outline">{lang === "es" ? "Origen · Pública" : "Source · Public"}</Badge>}
                 {isStartedDraft && draftOrigin === "assisted" && <Badge variant="outline">{lang === "es" ? "Origen · Asistida" : "Source · Assisted"}</Badge>}
                {countdownText && (
                  <Badge className="bg-orange-500 text-white animate-pulse" data-testid="bidding-countdown">
                    <Clock className="h-3 w-3 mr-1" />
                    {countdownText}
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                {lang === 'es' ? 'Creado' : 'Created'} {formatDistanceToNow(new Date(quote.createdAt), { addSuffix: true, locale })}
              </p>
            </div>
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-2 [&_button]:h-auto [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:break-words">
            {isStartedDraft && ["public", "assisted"].includes(draftOrigin) && (
              <Button variant="outline" size="sm" onClick={() => setLocation(`/admin/dashboard/quotes/assisted/${encodeURIComponent(quote.id)}`)} data-testid="button-continue-started-quote">
                {lang === "es" ? "Continuar solicitud" : "Continue request"}
              </Button>
            )}
            {<Button variant="outline" size="sm" onClick={() => { setQuoteWorkspaceTab("stage"); setTimeout(() => document.querySelector('[data-testid="commercial-guard-controls"]')?.scrollIntoView({ behavior: "smooth", block: "start" }), 0); }} data-testid="button-record-follow-up">
              <Clock className="h-4 w-4 mr-2" />
              {lang === 'es' ? 'Registrar contacto' : 'Record contact'}
            </Button>}
            <ReservationSummaryDownload quoteId={quote.id} lang={lang} />
            {isWon && (
              <Button className="h-auto max-w-full whitespace-normal break-words" onClick={() => setLocation('/admin/dashboard/services')} data-testid="button-manage-service">
                <Truck className="h-4 w-4 mr-2" />
                {lang === 'es' ? 'Gestionar en Servicios' : 'Manage in Services'}
              </Button>
            )}
            {documents.length > 0 && (
              <Button 
                variant="outline" 
                size="sm" 
                onClick={() => window.open(`/api/quotes/${quoteId}/pdf/${documents[0].id}/download`, '_blank')}
                data-testid="button-download-pdf"
              >
                <Download className="h-4 w-4 mr-2" />
                {lang === 'es' ? 'Descargar PDF histórico' : 'Download historical PDF'}
              </Button>
            )}
          </div>
        </div>

        <QuoteLifecycleSummary
          lang={lang}
          stage={commercialStage}
          advancedWithoutSending={advancedWithoutSending}
          verification={commercialStateQuery.isError ? "error" : commercialStateVerified ? "verified" : "loading"}
          reference={quote.quoteNumber || quote.id.slice(0, 8)}
          customer={quote.contactName || quote.user?.fullName || quote.contactEmail || quote.user?.email || (lang === "es" ? "Cliente sin nombre" : "Unnamed customer")}
          owner={quote.followUpOwner?.fullName || quote.followUpOwnerUser?.fullName || quote.followUpOwner?.email || quote.followUpOwnerUser?.email || (lang === "es" ? "Sin asignar" : "Unassigned")}
          amount={verifiedPriceAmount}
          amountLabel={verifiedPriceKind}
          sourcing={commercialStage === "under_review" ? sourcingHeader : undefined}
          deadline={quote.paymentDeadline ? format(new Date(quote.paymentDeadline), "PP p", { locale }) : (lang === "es" ? "Sin fecha límite" : "No deadline set")}
          deadlineOverdue={commercialStateVerified && quoteDeadlineOverdue({ ...quote, commercialState: commercialStage })}
          nextAction={commercialStateQuery.isError
            ? (lang === "es" ? "Verificar la etapa actual antes de actuar" : "Verify the current stage before acting")
            : !commercialStateVerified
              ? (lang === "es" ? "Esperar la verificación de la etapa comercial" : "Wait for commercial stage verification")
              : pendingQuoteAction}
        />
        <CommercialActionSlotProvider>
          <div className="w-full min-w-0 space-y-3" data-testid="commercial-stage-actions">
            <CommercialActionSlotMount />
            {commercialStateVerified && commercialStage === "submitted_new" && <NuevaReviewAction key={quote.id} quoteId={quote.id} lang={lang} />}
          </div>

        <nav aria-label={lang === 'es' ? 'Espacios de trabajo de cotización' : 'Quote workspaces'} className="grid scroll-mt-[260px] grid-cols-2 gap-2 rounded-xl border border-[#4e2069]/10 bg-[#f7f1f8] p-1.5 sm:grid-cols-4" role="tablist">
          {([
            ["stage", lang === 'es' ? "Espacio de etapa" : "Stage workspace"],
            ["details", lang === 'es' ? "Todos los detalles" : "All details"],
            ["activity", lang === 'es' ? "Actividad e historial" : "Activity / history"],
            ["finance", lang === 'es' ? "Ofertas y pagos" : "Offers / payments"],
          ] as const).map(([key, label]) => (
            <button key={key} type="button" role="tab" data-quote-tab={key} tabIndex={quoteWorkspaceTab === key ? 0 : -1} aria-selected={quoteWorkspaceTab === key} aria-controls={`quote-workspace-${key}`} onClick={() => setQuoteWorkspaceTab(key)} onKeyDown={event => {
              const tabKeys = ["stage", "details", "activity", "finance"] as const;
              const current = tabKeys.indexOf(key);
              const nextIndex = event.key === "ArrowRight" ? (current + 1) % tabKeys.length
                : event.key === "ArrowLeft" ? (current + tabKeys.length - 1) % tabKeys.length
                  : event.key === "Home" ? 0 : event.key === "End" ? tabKeys.length - 1 : -1;
              if (nextIndex >= 0) {
                event.preventDefault();
                const next = tabKeys[nextIndex];
                setQuoteWorkspaceTab(next);
                (event.currentTarget.parentElement?.querySelector(`[data-quote-tab="${next}"]`) as HTMLButtonElement | null)?.focus();
              }
            }} className={`min-h-10 min-w-0 whitespace-normal break-words rounded-lg px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6c00] ${quoteWorkspaceTab === key ? "bg-white text-[#351d3d] shadow-sm" : "text-[#6d6075] hover:bg-white/70"}`}>
              <span className="block">{label}</span>
              {key === "stage" && <span className="mt-0.5 block text-xs font-normal leading-snug">{commercialStageLabel}</span>}
            </button>
          ))}
        </nav>

        <AdminCommercialLifecycle
          key={quote.id}
          quoteId={quote.id}
          quote={quote}
          lang={lang}
          onSendPdf={handleSendPdf}
          sendingPdf={sendingPdf}
          statusHistory={history}
          activeTab={quoteWorkspaceTab}
          onNavigate={setQuoteWorkspaceTab}
          detailsContent={detailsContent}
        />
        </CommercialActionSlotProvider>
        <div
          id="quote-workspace-activity"
          role="tabpanel"
          aria-hidden={quoteWorkspaceTab !== "activity"}
          className={`${quoteWorkspaceTab === "activity" ? "block" : "hidden"} min-w-0`}
        >
          {quoteId && <QuoteActivityWorkspace quoteId={quoteId} lang={lang} active={quoteWorkspaceTab === "activity"} onNavigateToStage={() => setQuoteWorkspaceTab("stage")} documents={
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileDown className="h-5 w-5" />
                {lang === 'es' ? 'Documentos PDF' : 'PDF Documents'}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {documents.length === 0 ? (
                <div className="text-center py-8">
                  <p className="text-muted-foreground mb-4">
                    {lang === 'es' ? 'No hay documentos generados' : 'No documents generated'}
                  </p>
                  <Button variant="outline" onClick={handleSendPdf} disabled={sendingPdf} data-testid="button-generate-send-pdf">
                    {sendingPdf ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <FileText className="h-4 w-4 mr-2" />}
                    {lang === 'es' ? 'Generar y enviar PDF' : 'Generate and send PDF'}
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  {documents.map((doc) => (
                    <div key={doc.id} className="flex items-center justify-between p-3 bg-slate-50 rounded-lg" data-testid={`document-${doc.id}`}>
                      <div className="flex items-center gap-3">
                        <FileText className="h-5 w-5 text-red-500" />
                        <div>
                          <p className="font-medium">{doc.fileName}</p>
                          <p className="text-xs text-muted-foreground">
                            v{doc.version} - {(doc.fileSize / 1024).toFixed(1)} KB - {format(new Date(doc.createdAt), 'PP', { locale })}
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button 
                          variant="ghost" 
                          size="icon"
                          onClick={() => window.open(`/api/quotes/${quoteId}/pdf/${doc.id}/preview`, '_blank')}
                          data-testid={`button-preview-doc-${doc.id}`}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button 
                          variant="ghost" 
                          size="icon"
                          onClick={() => window.open(`/api/quotes/${quoteId}/pdf/${doc.id}/download`, '_blank')}
                          data-testid={`button-download-doc-${doc.id}`}
                        >
                          <Download className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
          } />}
        </div>

      </div>
    </DashboardLayout>
  );
}
