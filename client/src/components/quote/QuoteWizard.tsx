import { PreliminaryEstimateNotice } from "./TruckSizeNotice";
import type { SizeConstraintEvidence } from "@shared/truckSizeConstraint";
import { Button } from "@/components/ui/button";
import { presentationNumberFormatter } from "@shared/numberPresentation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import { useTranslation } from "react-i18next";
import { lazy, Suspense, useState, useMemo, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, ArrowRight, MapPin, X, User, Mail, Phone, ExternalLink, Clock, RefreshCw, AlertTriangle } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Separator } from "@/components/ui/separator";
import { AddressAutocomplete, UStorageBranch } from "@/components/ui/address-autocomplete";
import { InventorySummary } from "@/components/quote/InventorySummary";
import { MessageCircle } from "lucide-react";
import { getQuoteAttribution } from "@/lib/attribution";
import { quoteBrowserSession as sessionStorage } from "@/lib/quoteBrowserSession";
import { UsgIcon } from "@/components/brand/UsgIcon";
import { useStorageServicePolicy } from "@/hooks/useStorageServicePolicy";
import { MoveDatePreferences } from "@/components/quote/MoveDatePreferences";
import { checkCoverage, type CoverageResult } from "@/components/coverage/coverage-api";
import { CoverageRecoveryDialog } from "@/components/coverage/CoverageRecoveryDialog";
import { CoverageCommercialContact } from "@/components/coverage/CoverageCommercialContact";
import { restoreQuoteEndpoints } from "@shared/quoteEndpointSelection";
import { restoredAddressPlaceId, selectedPlaceId } from "@shared/quoteAddressSelection";
import { inventoryEstimateCopy, validSubmissionInventory } from "@shared/quoteSubmission";
import { storageRentalIntentForQuote } from "@shared/storageRentalIntent";
import { positiveStorageMeasurement } from "@shared/existingStorageAssessment";
import { ExistingStorageAssessment } from "./ExistingStorageAssessment";
import { TransferSizeComparison } from "./TransferSizeComparison";
import { estimateFailure, estimateFailureMessage, verifiedEstimate, type EstimateFailure } from "@/lib/estimateRecovery";
import { OptionalMoveOutStorageSize } from "./OptionalMoveOutStorageSize";
import { CommercialActionGuidance } from "./CommercialActionGuidance";
import { useReportedStorageSizes } from "@/hooks/useReportedStorageSizes";
import { quoteRecoveryKind, quoteRecoveryMessage } from "@shared/quoteLimitRecovery";
import { quoteRequest } from "@/lib/quoteRequest";
import { quoteValidationMessages, quoteValidationStep, quoteDateIssueMessage, availabilityIsPast } from "@/lib/quoteValidation";
import { historicalCatchup } from "@shared/historicalQuotation";
import { AncillaryServicePicker, type AncillaryService } from "@/components/admin/AncillaryServices";
import { fallbackAncillaryServices, legacyAncillaryServices, restoreAncillaryIds } from "@shared/ancillaryServices";
import { applyClaraAncillaryChanges } from "@shared/claraAncillary";
import {
  firstNonBlockedAvailableDate,
  moveDatePreferencesSchema,
} from "@shared/moveDatePreferences";

const generateSessionId = () => `qs_${crypto.randomUUID()}`;
const InventoryChat = lazy(() => import("./InventoryChat").then(module => ({ default: module.InventoryChat })));
const VisualInventoryPicker = lazy(() => import("./VisualInventoryPicker").then(module => ({ default: module.VisualInventoryPicker })));

export interface QuoteFormData {
  fromAddress: string;
  toAddress: string;
  date: string;
  availabilityStart: string;
  availabilityEnd: string;
  preferredDates: string[];
  blockedDates: string[];
  homeSize: string;
  storage: string;
  needsInsurance: boolean;
  needsPacking: boolean;
  needsUnpacking: boolean;
  needsBox: boolean;
  addOnIds?: string[];
  addOnQuantities?: Record<string, Record<string, number>>;
  clientNotes?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  name?: string;
  email?: string;
  partialQuoteId?: string;
  partner?: string;
  fromBranchId?: string | null;
  toBranchId?: string | null;
  storageContractStatus?: 'existing' | 'needs_unit' | null;
  storageExistingAreaM2?: number | null;
  storageExistingHeightM?: number | null;
  storageOriginAreaM2?: number | null;
  storageOriginHeightM?: number | null;
  moveDate?: string;
  moveAvailabilityStart?: string;
  moveAvailabilityEnd?: string;
  preferredMoveDates?: string[];
  blockedMoveDates?: string[];
  storageOption?: string;
  inventoryItems?: Array<{ id: string; name: string; room: string; category: string; quantity: number }>;
  estimatedCost?: number;
  estimatedCostHigh?: number;
  estimatedCurrency?: string;
  storageSelectedUnitCode?: string | null;
  storageRentalStart?: string | null;
  storageSizeM2?: number;
  storageHandoffProvenance?: string;
  storageRentalIntent?: 'reserve' | 'no_reservation' | null;
  storageSelectedUnitSnapshot?: unknown;
  storageAvailabilityStatus?: string | null;
  storageAvailabilityCheckedAt?: string | null;
  reservationClaim?: string;
  exchangeId?: string;
  reservationProvenance?: string;
  reservationCampaign?: string;
  reservationUnitCode?: string;
  reservationRentalStart?: string;
  reservationUnitSizeM2?: number;
}

export interface ReservationContext {
  destinationBranch?: { id?: string; name?: string; address?: string };
  unit?: { code?: string; name?: string; usableSizeM2?: number; capacityM3?: number };
  rentalStart?: string;
  claim?: string;
  exchangeId?: string;
  provenance?: string;
  campaign?: string;
  confirmed?: boolean;
  contact?: { name?: string; email?: string; phone?: string };
}

export interface PartnerTheme {
  id: string;
  name: string;
  primaryColor: string;
  secondaryColor: string;
  logo?: string;
  headerText?: string;
}

import { useClientFetch } from "@/components/client/ClientWorkspace";

interface QuoteWizardProps {
  skipAccountStep?: boolean;
  /** Public submit-first flow: collect contact details, never require signup. */
  submitBeforeAccess?: boolean;
  isSubmitting?: boolean;
  onSubmit: (data: QuoteFormData) => void;
  onCancel?: () => void;
  initialFromAddress?: string;
  initialToAddress?: string;
  initialFromPlaceId?: string;
  initialToPlaceId?: string;
  initialFromBranchId?: string;
  initialToBranchId?: string;
  initialContactName?: string;
  initialContactEmail?: string;
  initialContactPhone?: string;
  partnerTheme?: PartnerTheme;
  onStepChange?: (step: number) => void;
  /** Keeps assisted sales drafts isolated from public quote sessions and endpoints. */
  assistedMode?: boolean;
  assistedSessionId?: string;
  initialDraftData?: any;
  reservationContext?: ReservationContext;
  /** Allows reservation redemption claims to bind to the exact quote session. */
  quoteSessionId?: string;
}

type StepType = 'details' | 'contact' | 'inventory' | 'services' | 'review' | 'account';

export function QuoteWizard({ 
  skipAccountStep = false, 
  submitBeforeAccess = false,
  isSubmitting = false,
  onSubmit, 
  onCancel,
  initialFromAddress = "",
  initialToAddress = "",
  initialFromPlaceId = "",
  initialToPlaceId = "",
  initialFromBranchId,
  initialToBranchId,
  initialContactName = "",
  initialContactEmail = "",
  initialContactPhone = "",
  partnerTheme,
  onStepChange,
  assistedMode = false,
  assistedSessionId,
  initialDraftData: suppliedInitialDraftData,
  reservationContext,
  quoteSessionId: providedQuoteSessionId,
}: QuoteWizardProps) {
  const clientFetch = useClientFetch();
  const fetch: typeof globalThis.fetch = (input, init) => quoteRequest(clientFetch, input, init);
  const { t, i18n } = useTranslation();
  const [step, setStep] = useState(1);
  const [highestVisitedStep, setHighestVisitedStep] = useState(1);
  const [showStepWarning, setShowStepWarning] = useState<string | null>(null);
  const [calendarTimezone, setCalendarTimezone] = useState<string | null>(null);
  const advancingStep = useRef(false);
  const advancingSignature = useRef("");
  const [isAdvancingStep, setIsAdvancingStep] = useState(false);
  const navigationVersion = useRef(0);
  useEffect(() => () => { ++navigationVersion.current; }, []);
  
  const primaryColor = partnerTheme?.primaryColor || "#4E2069";
  const secondaryColor = partnerTheme?.secondaryColor || "#FF6C00";
  
  // Generate a stable session ID that persists across re-renders
  const quoteSessionId = useMemo(() => {
    if (providedQuoteSessionId) return providedQuoteSessionId;
    const storageKey = assistedMode
      ? `ruku_assisted_quote_session_id_${assistedSessionId || "new"}`
      : 'ruku_quote_session_id';
    const existingSessionId = sessionStorage.getItem(storageKey);
    if (existingSessionId) {
      return existingSessionId;
    }
    const newSessionId = generateSessionId();
    sessionStorage.setItem(storageKey, newSessionId);
    return newSessionId;
  }, [assistedMode, assistedSessionId, providedQuoteSessionId]);

  // Recover only information this browser entered, never fetch private quote
  // data using a draft capability or a browser session.
  const [localDraft] = useState(() => {
    if (!submitBeforeAccess || assistedMode) return null;
    try { return JSON.parse(sessionStorage.getItem(`ruku_quote_draft_${quoteSessionId}`) || "null"); }
    catch { return null; }
  });
  const initialDraftData = suppliedInitialDraftData || localDraft;
  
  // Persist partialQuoteId to sessionStorage to survive component remounts
  const [partialQuoteId, setPartialQuoteIdState] = useState<string | null>(() => {
    if (assistedMode && assistedSessionId) return assistedSessionId;
    const stored = sessionStorage.getItem(`ruku_partial_quote_${quoteSessionId}`);
    return stored || null;
  });
  
  const setPartialQuoteId = (id: string | null) => {
    partialQuoteIdRef.current = id;
    if (id) {
      sessionStorage.setItem(`ruku_partial_quote_${quoteSessionId}`, id);
    } else {
      sessionStorage.removeItem(`ruku_partial_quote_${quoteSessionId}`);
    }
    setPartialQuoteIdState(id);
  };
  const partialQuoteIdRef = useRef(partialQuoteId);
  
  const [inventoryItems, setInventoryItems] = useState<Array<{id: string; name: string; room: string; category: string; quantity: number}>>([]);
  const latestInventory = useRef(inventoryItems);
  latestInventory.current = inventoryItems;
  const inventoryEligible = validSubmissionInventory(inventoryItems);
  const inventoryRevision = useRef({ signature: "", version: 0 });
  const inventoryKey = JSON.stringify(inventoryItems);
  if (inventoryRevision.current.signature !== inventoryKey) {
    inventoryRevision.current = { signature: inventoryKey, version: inventoryRevision.current.version + 1 };
  }
  const [savedEstimatedCost, setEstimatedCost] = useState<{low: number; high: number; currency: string} | null>(null);
  const estimatedCost = inventoryEligible ? savedEstimatedCost : null;
  useEffect(() => {
    setEstimatedCost(null);
    setTruckRecommendation(null);
    setDrivingRoute(null);
    setInventoryVolumeEstimate(null);
  }, [inventoryKey]);
  const [drivingRoute, setDrivingRoute] = useState<{
    distanceKm: number; durationMinutes: number; departureTime: string; timeZone: string;
  } | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [estimateRecovery, setEstimateRecovery] = useState<EstimateFailure | null>(null);
  const [estimateRetryBlocked, setEstimateRetryBlocked] = useState(false);
  useEffect(() => {
    const remaining = estimateRecovery?.retryAt ? Date.parse(estimateRecovery.retryAt) - Date.now() : 0;
    setEstimateRetryBlocked(remaining > 0);
    if (remaining > 0) {
      const timer = setTimeout(() => setEstimateRetryBlocked(false), Math.min(remaining, 2_147_483_647));
      return () => clearTimeout(timer);
    }
  }, [estimateRecovery]);
  const [routeCalculating, setRouteCalculating] = useState(false);
  const [truckRecommendation, setTruckRecommendation] = useState<{
    totalWeightKg: number;
    totalVolumeM3?: number;
    truckUsableVolumeM3?: number;
    totalItemCount?: number;
    recommendedTruck: string;
    truckBreakdown?: Array<{name: string; count: number; capacityKg?: number; capacityM3?: number}>;
    truckCount: number;
    includedMovers: number;
    estimatedHours: number;
    constrainingFactor?: 'weight' | 'volume';
    sizeConstraint?: SizeConstraintEvidence;
  } | null>(null);
  const isSpanish = i18n.language === "es";
  // Display only: keep the original area on the selected option and all requests.
  const storageAreaFormatter = useMemo(() => presentationNumberFormatter(
    isSpanish ? "es-MX" : "en-US",
    { maximumFractionDigits: 2 },
  ), [isSpanish]);

  // U-Storage branch recommendation (services step)
  const [storageRec, setStorageRec] = useState<{
    moveType: 'into_storage' | 'out_of_storage';
    branch: {
      id: string;
      externalId: string;
      brand: string;
      name: string;
      region: string | null;
      address: string;
      googlePlaceId: string;
      lat: string;
      lng: string;
      mapsUrl: string | null;
      url: string | null;
      priceFromMxn: string | null;
    };
    distanceKm: number;
    suggestedTier: { key: string; labelEs: string; labelEn: string; m2: number; volumeM3: number; example: string } | null;
    reservationUrl: string | null;
  } | null>(null);
  const [storageRecLoading, setStorageRecLoading] = useState(false);
  const [storageRecFetchedFor, setStorageRecFetchedFor] = useState<string | null>(null);
  const [storageAvailabilityRetry, setStorageAvailabilityRetry] = useState(0);
  const [storageRecError, setStorageRecError] = useState<string | null>(null);
  const [storageDecision, setStorageDecision] = useState<'accepted' | 'declined' | null>(null);
  const [storageContractStatus, setStorageContractStatus] = useState<'existing' | 'needs_unit' | null>(null);
  const [existingArea, setExistingArea] = useState("");
  const [existingHeight, setExistingHeight] = useState("");
  const [originArea, setOriginArea] = useState("");
  const [originHeight, setOriginHeight] = useState("");
  const [moveOutSizeOptedIn, setMoveOutSizeOptedIn] = useState(() =>
    initialDraftData?.storageMoveType === "out_of_storage" &&
    (positiveStorageMeasurement(initialDraftData?.storageExistingAreaM2) !== null ||
      positiveStorageMeasurement(initialDraftData?.storageExistingHeightM) !== null) ||
      positiveStorageMeasurement(initialDraftData?.storageOriginAreaM2 ??
        initialDraftData?.storageBranchSnapshot?.transfer?.originAreaM2 ??
        initialDraftData?.storageBranchSnapshot?.originEvidence?.areaM2) !== null ||
      positiveStorageMeasurement(initialDraftData?.storageOriginHeightM ??
        initialDraftData?.storageBranchSnapshot?.transfer?.originHeightM ??
        initialDraftData?.storageBranchSnapshot?.originEvidence?.heightM) !== null);
  const [moveOutMeasurementsAvailable, setMoveOutMeasurementsAvailable] = useState(true);
  const [inventoryVolumeEstimate, setInventoryVolumeEstimate] = useState<{ signature: string; volume: number | null } | null>(null);
  const inventorySignature = JSON.stringify(inventoryItems);
  const currentInventoryVolume = inventoryItems.length > 0 && inventoryVolumeEstimate?.signature === inventorySignature
    ? inventoryVolumeEstimate.volume : null;
  const storageContext = useRef<string | null>(initialDraftData?.storageBranchId && initialDraftData?.storageMoveType
    ? `${initialDraftData.storageBranchId}|${initialDraftData.storageMoveType}` : null);
  const existingDestinationActive = storageContractStatus === "existing"
    && (storageRec?.moveType || initialDraftData?.storageMoveType) === "into_storage";
  const moveOutSizeActive = moveOutSizeOptedIn &&
    (storageRec?.moveType || initialDraftData?.storageMoveType) === "out_of_storage";
  const existingMeasurements = {
    storageExistingAreaM2: existingDestinationActive ? positiveStorageMeasurement(existingArea)
      : moveOutSizeActive ? positiveStorageMeasurement(originArea) : null,
    storageExistingHeightM: existingDestinationActive ? positiveStorageMeasurement(existingHeight)
      : moveOutSizeActive ? positiveStorageMeasurement(originHeight) : null,
  };
  const [selectedStorageOption, setSelectedStorageOption] = useState<any>(() =>
    initialDraftData?.storageContractStatus === "needs_unit" ? initialDraftData.storageSelectedUnitSnapshot || null : null);
  const assistedSaveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const saveVersion = useRef(0);
  const pendingSave = useRef<{ key: string; promise: Promise<boolean> } | null>(null);
  const [storageAvailability, setStorageAvailability] = useState<{
    status: 'available' | 'unavailable' | 'wrong_branch' | 'no_availability' | string;
    checkedAt?: string | null;
    options?: any[];
    message?: string;
  } | null>(null);
  const [eligibilitySelection, setEligibilitySelection] = useState<{
    fromBranchId: string | null;
    toBranchId: string | null;
  }>({ fromBranchId: null, toBranchId: null });
  const [selectedBranches, setSelectedBranches] = useState<{ from: UStorageBranch | null; to: UStorageBranch | null }>({ from: null, to: null });
  const isBranchTransfer = Boolean(selectedBranches.from?.id && selectedBranches.to?.id);
  const hydrationIdentity = useRef<(side: "from" | "to") => string>(() => "");
  const retireOriginMeasurements = () => {
    setOriginArea("");
    setOriginHeight("");
    setMoveOutSizeOptedIn(false);
  };
  const retireDestinationMeasurements = () => {
    setExistingArea("");
    setExistingHeight("");
    setSelectedStorageOption(null);
  };
  const retireExistingMeasurements = retireOriginMeasurements;
  const reportedSizes = useReportedStorageSizes(
    selectedBranches.to?.id || (!selectedBranches.from?.id ? null : selectedBranches.from.id),
    (skipAccountStep ? step === 3 : step === 4) && (existingDestinationActive || (moveOutSizeOptedIn && !isBranchTransfer)),
  );
  const originReportedSizes = useReportedStorageSizes(
    selectedBranches.from?.id || null,
    (skipAccountStep ? step === 3 : step === 4) && (isBranchTransfer || moveOutSizeOptedIn),
  );
  const activeStorageValues = useRef({ existingArea, existingHeight, originArea, originHeight, storageContractStatus, moveOutSizeOptedIn });
  activeStorageValues.current = { existingArea, existingHeight, originArea, originHeight, storageContractStatus, moveOutSizeOptedIn };
  const [originPlaceId, setOriginPlaceId] = useState<string | undefined>(() => initialDraftData
    ? restoredAddressPlaceId(initialDraftData, "from") : selectedPlaceId(initialFromPlaceId));
  const [destinationPlaceId, setDestinationPlaceId] = useState<string | undefined>(() => initialDraftData
    ? restoredAddressPlaceId(initialDraftData, "to") : selectedPlaceId(initialToPlaceId));
  const [addressSelectionAttempted, setAddressSelectionAttempted] = useState(false);
  const [coverageRecoveryOpen, setCoverageRecoveryOpen] = useState(false);
  const [coverageFailureCode, setCoverageFailureCode] = useState<string | undefined>();
  const [coverageEvidence, setCoverageEvidence] = useState<CoverageResult | null>(null);
  const [verifiedOriginCity, setVerifiedOriginCity] = useState<{ name: string; timezone: string } | null>(null);
  const coverageRequestVersion = useRef(0);
  const [fromLocation, setFromLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [toLocation, setToLocation] = useState<{ lat: number; lng: number } | null>(null);
  const { policy: servicePolicy, state: policyState, retry: retryPolicy } = useStorageServicePolicy();
  const [branchHydrationAttempt, setBranchHydrationAttempt] = useState(0);
  const [persistenceError, setPersistenceError] = useState<{ message: string; retryable: boolean; reference?: string; code?: string } | null>(null);
  const [retryingMeasurements, setRetryingMeasurements] = useState(false);
  const [addressValidating, setAddressValidating] = useState(false);
  const [addressValidationError, setAddressValidationError] = useState<{
    message?: string;
    nearestName?: string;
    nearestRegion?: string | null;
    nearestDistanceKm?: number;
    retryable?: boolean;
  } | null>(null);
  const [ancillaryState, setAncillaryState] = useState({ loading: true, error: false, missing: false });
  const [ancillaryCatalog, setAncillaryCatalog] = useState<AncillaryService[]>([]);
  const ancillaryRevision = useRef(0);
  const restorationAncillaryCatalog = useMemo(() => [...legacyAncillaryServices(), ...fallbackAncillaryServices()], []);
  const [addOnQuantities, setAddOnQuantities] = useState<Record<string, Record<string, number>>>(() =>
    initialDraftData?.addOnQuantities || Object.fromEntries((initialDraftData?.finalReview?.ancillarySelections || [])
      .filter((item: any) => item.itemQuantities).map((item: any) => [item.id, item.itemQuantities])));
  const normalizedAddOnQuantities = useMemo(() => Object.fromEntries(
    Object.entries(addOnQuantities).map(([serviceId, items]) => [
      serviceId,
      Object.fromEntries(Object.entries(items).filter(([, quantity]) => Number.isInteger(quantity) && quantity > 0)),
    ]).filter(([, items]) => Object.keys(items as Record<string, number>).length > 0),
  ), [addOnQuantities]);
  const [ancillaryLabels, setAncillaryLabels] = useState<Record<string, { name: string; nameEs: string }>>(() =>
    Object.fromEntries([...restorationAncillaryCatalog, ...(initialDraftData?.finalReview?.ancillarySelections || [])].map(item => [item.id, { name: item.name, nameEs: item.nameEs }])));

  useEffect(() => {
    if (!initialFromBranchId && !initialToBranchId) return;
    const initialFromIdentity = hydrationIdentity.current("from");
    const initialToIdentity = hydrationIdentity.current("to");
    let active = true;
    fetch('/api/ustorage/branches', { credentials: 'include' })
      .then((res) => {
        if (!res.ok) throw new Error("branches");
        return res.json();
      })
      .then((data) => {
        if (!active) return;
        const hydrateFrom = Boolean(initialFromBranchId && hydrationIdentity.current("from") === initialFromIdentity);
        const hydrateTo = Boolean(initialToBranchId && hydrationIdentity.current("to") === initialToIdentity);
        if (!hydrateFrom && !hydrateTo) return;
        const branches = (data.branches || []) as UStorageBranch[];
        const from = initialFromBranchId
          ? branches.find((branch) => branch.id === initialFromBranchId) || null
          : null;
        const to = initialToBranchId
          ? branches.find((branch) => branch.id === initialToBranchId) || null
          : null;
        setSelectedBranches(current => ({
          from: hydrateFrom ? from : current.from,
          to: hydrateTo ? to : current.to,
        }));
        setEligibilitySelection(current => ({
          fromBranchId: hydrateFrom ? from?.id || null : current.fromBranchId,
          toBranchId: hydrateTo ? to?.id || null : current.toBranchId,
        }));
        if (hydrateFrom && from) form.setValue("fromAddress", from.address);
        if (hydrateTo && to) form.setValue("toAddress", to.address);
        if ((hydrateFrom && !from) || (hydrateTo && !to)) {
          setAddressValidationError({
            message: isSpanish
              ? "Una sucursal seleccionada ya no está disponible. Busca otra sucursal oficial."
              : "A selected branch is no longer available. Search for another official branch.",
            retryable: false,
          });
        }
      })
      .catch(() => { if (active && (
        (initialFromBranchId && hydrationIdentity.current("from") === initialFromIdentity) ||
        (initialToBranchId && hydrationIdentity.current("to") === initialToIdentity)
      )) setAddressValidationError({
        message: isSpanish
          ? "No pudimos verificar la sucursal seleccionada. Intenta de nuevo."
          : "We couldn't verify the selected branch. Please try again.",
        retryable: true,
      }); });
    // Initial query-string selections are hydrated only once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { active = false; };
  }, [branchHydrationAttempt]);

  useEffect(() => {
    onStepChange?.(step);
  }, [step, onStepChange]);

  // Fetch the U-Storage branch recommendation when the user reaches the services
  // step. Refetches if the origin/destination addresses changed since last fetch.
  useEffect(() => {
    const stepType = (skipAccountStep
      ? ['details', 'inventory', 'services', 'review']
      : submitBeforeAccess ? ['details', 'contact', 'inventory', 'services', 'review']
      : ['details', 'contact', 'inventory', 'services', 'review', 'account'])[step - 1];
    if (stepType !== 'services') return;
    const fromAddress = form.getValues('fromAddress');
    const toAddress = form.getValues('toAddress');
    if (!fromAddress || !toAddress) return;
    const fromBranchId = selectedBranches.from?.id || null;
    const toBranchId = selectedBranches.to?.id || null;
    const fetchKey = JSON.stringify([fromAddress.trim().toLowerCase(), toAddress.trim().toLowerCase(),
      fromBranchId, toBranchId, currentInventoryVolume]);
    if (storageRecFetchedFor === fetchKey) return;
    let cancelled = false;
    const controller = new AbortController();
    setStorageRecLoading(true);
    setStorageRecError(null);
    if (assistedMode || (fromBranchId && storageContext.current !== `${fromBranchId}|out_of_storage`) ||
        (toBranchId && storageContext.current !== `${toBranchId}|into_storage`)) setStorageRec(null);
    fetch('/api/quotes/storage-recommendation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      signal: controller.signal,
      body: JSON.stringify({
        fromAddress,
        toAddress,
        fromBranchId,
        toBranchId,
        volumeM3: currentInventoryVolume,
      }),
    })
      .then(async res => {
        const data = await res.json();
        if (!res.ok) throw Object.assign(new Error("Branch verification failed"), { code: data?.code });
        return data;
      })
      .then(async data => {
        if (cancelled) return;
         const recommendation = data?.recommendation || null;
         const availability = recommendation?.availability || data?.availability || null;
        // A two-branch journey is always classified against the destination:
        // the legacy service type remains into_storage while both identities
        // stay present in the endpoint selection.
        const selectedBranch = selectedBranches.to || selectedBranches.from;
        const expectedMoveType = selectedBranches.to ? "into_storage" : "out_of_storage";
        if (selectedBranch && (recommendation?.branch?.id !== selectedBranch.id ||
            recommendation?.moveType !== expectedMoveType)) {
          throw new Error("Selected branch was not verified");
        }
        const rec = !selectedBranch || recommendation?.branch?.id === selectedBranch.id
          ? recommendation
          : null;
        setStorageRec(rec);
        setMoveOutMeasurementsAvailable(data.existingMeasurementsAvailable !== false);
         setStorageAvailability(
           rec && rec.moveType === 'into_storage' ? availability : null,
         );
        const nextContext = rec ? `${rec.branch.id}|${rec.moveType}` : null;
          const preserveAssistedDecision = nextContext !== null && storageContext.current === nextContext;
          storageContext.current = nextContext;
          if (!preserveAssistedDecision) {
            setSelectedStorageOption(null);
            setExistingArea("");
            setExistingHeight("");
          }
         const defaultContractStatus = rec?.moveType === 'out_of_storage'
           ? 'existing'
           : rec?.moveType === 'into_storage'
               ? (preserveAssistedDecision ? activeStorageValues.current.storageContractStatus : null)
             : null;
          const refreshedSelectedOption = preserveAssistedDecision && defaultContractStatus === "needs_unit"
            ? availability?.options?.find((option: any) => option.code === selectedStorageOption?.code) || null
            : null;
          setSelectedStorageOption(refreshedSelectedOption);
         setStorageContractStatus(defaultContractStatus);
          if (rec?.moveType === 'into_storage') form.setValue('storage', defaultContractStatus === 'existing' ? 'none' : 'need');
         if (rec?.moveType === 'out_of_storage') form.setValue('storage', 'ustorage');
        // Addresses changed: reset any previous decision and persist the new
        // (or cleared) classification on the quote right away.
        if (!preserveAssistedDecision) setStorageDecision(null);
        const endpointSelection = {
          fromBranchId: selectedBranches.from?.id || null,
          toBranchId: selectedBranches.to?.id || null,
        };
        setEligibilitySelection(endpointSelection);
        const saved = await savePartialQuote(rec ? {
          ...endpointSelection,
          storageBranchDistanceKm: rec.distanceKm,
          storageSizeLabel: rec.suggestedTier ? (isSpanish ? rec.suggestedTier.labelEs : rec.suggestedTier.labelEn) : undefined,
          storageSizeM2: rec.suggestedTier?.m2,
          storageAccepted: null,
            storageContractStatus: defaultContractStatus,
             ...{
               storageExistingAreaM2: preserveAssistedDecision && defaultContractStatus === "existing"
                 ? positiveStorageMeasurement(rec?.moveType === "out_of_storage"
                   ? activeStorageValues.current.originArea : activeStorageValues.current.existingArea) : null,
               storageExistingHeightM: preserveAssistedDecision && defaultContractStatus === "existing"
                 ? positiveStorageMeasurement(rec?.moveType === "out_of_storage"
                   ? activeStorageValues.current.originHeight : activeStorageValues.current.existingHeight) : null,
               storageOriginAreaM2: fromBranchId && activeStorageValues.current.moveOutSizeOptedIn
                 ? positiveStorageMeasurement(activeStorageValues.current.originArea) : null,
               storageOriginHeightM: fromBranchId && activeStorageValues.current.moveOutSizeOptedIn
                 ? positiveStorageMeasurement(activeStorageValues.current.originHeight) : null,
               storageSelectedUnitCode: refreshedSelectedOption?.code || null,
               storageSelectedUnitSnapshot: refreshedSelectedOption,
             },
             storageRentalIntent: storageRentalIntentForQuote(defaultContractStatus, refreshedSelectedOption),
           storageAvailabilityStatus: rec?.moveType === 'into_storage' ? availability?.status || null : null,
           storageAvailabilityCheckedAt: rec?.moveType === 'into_storage' ? availability?.checkedAt || null : null,
        } : {
          ...endpointSelection,
          storageBranchDistanceKm: null,
          storageSizeLabel: null,
          storageSizeM2: null,
          storageAccepted: null,
           storageContractStatus: null,
           storageAvailabilityStatus: null,
           storageAvailabilityCheckedAt: null,
           storageSelectedUnitSnapshot: null,
           storageExistingAreaM2: null, storageExistingHeightM: null,
        });
        // A null/mismatched selected branch or a failed save is not a cached
        // verification. Re-entering or retrying must recheck the same identity.
        if (!cancelled && saved) setStorageRecFetchedFor(fetchKey);
      })
      .catch(err => {
        if (cancelled) return;
        if (assistedMode) setStorageRec(null);
        setStorageRecError(eligibilityMessage(err?.code, isSpanish
          ? "No pudimos verificar la sucursal. Intenta de nuevo o vuelve a Detalles para revisar la sucursal seleccionada."
          : "We couldn't verify the branch. Retry or return to Details to check the selected branch."));
      })
      .finally(() => {
        if (!cancelled) setStorageRecLoading(false);
      });
    return () => { cancelled = true; controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, storageAvailabilityRetry,
    selectedBranches.from?.id, selectedBranches.to?.id]);

  // Define step order based on user state
  // Logged-in users: Details -> Inventory -> Services -> Review (4 steps)
  // Non-logged users: Details -> Contact -> Inventory -> Services -> Review -> Account (6 steps)
  const stepOrder: StepType[] = skipAccountStep 
    ? ['details', 'inventory', 'services', 'review']
    : submitBeforeAccess ? ['details', 'contact', 'inventory', 'services', 'review']
    : ['details', 'contact', 'inventory', 'services', 'review', 'account'];
  
  const totalSteps = stepOrder.length;
  const currentStepType = stepOrder[step - 1];

  const formSchema = z.object({
    fromAddress: z.string().trim().min(5, isSpanish ? "Ingresa la dirección completa de origen (mínimo 5 caracteres)." : "Enter the full pickup address (at least 5 characters)."),
    toAddress: z.string().trim().min(5, isSpanish ? "Ingresa la dirección completa de destino (mínimo 5 caracteres)." : "Enter the full destination address (at least 5 characters)."),
    date: z.string().default(""),
    availabilityStart: z.string().min(1, isSpanish ? "Selecciona la fecha inicial de disponibilidad." : "Select the first available date."),
    availabilityEnd: z.string().min(1, isSpanish ? "Completa la fecha final del rango o confirma un solo día." : "Complete the end of the range or confirm a single day."),
    preferredDates: z.array(z.string()),
    blockedDates: z.array(z.string()).default([]),
    homeSize: z.string().min(1, isSpanish ? "Selecciona el tamaño de la mudanza." : "Select the move size."),
    storage: z.enum(["none", "need", "ustorage", "other"]).optional(),
    needsInsurance: z.boolean().default(false),
    needsPacking: z.boolean().default(false),
    needsUnpacking: z.boolean().default(false),
    needsBox: z.boolean().default(false),
    addOnIds: z.array(z.string()).default([]),
    clientNotes: z.string().optional(),
    contactName: z.string().optional(),
    contactEmail: z.string().email(t('quote.form.validation.email')).optional().or(z.literal('')),
    contactPhone: z.string().optional(),
    name: z.string().optional(),
    email: z.string().email(t('quote.form.validation.email')).optional().or(z.literal('')),
  }).superRefine((values, context) => {
    const result = moveDatePreferencesSchema.safeParse({
      availabilityStart: values.availabilityStart,
      availabilityEnd: values.availabilityEnd,
      preferredDates: values.preferredDates,
      blockedDates: values.blockedDates,
    });
    if (!result.success && values.availabilityStart && values.availabilityEnd) {
      for (const issue of result.error.issues) context.addIssue({
        code: "custom",
        path: [String(issue.path[0] || "availabilityStart")],
        message: quoteDateIssueMessage(issue.message, isSpanish),
      });
    }
  });

  const form = useForm<z.input<typeof formSchema>, unknown, z.output<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      fromAddress: initialFromAddress,
      toAddress: initialToAddress,
      date: reservationContext?.rentalStart || "",
      availabilityStart: reservationContext?.rentalStart || "",
      availabilityEnd: reservationContext?.rentalStart || "",
      preferredDates: [],
      blockedDates: [],
      homeSize: "medium",
      storage: "none",
      needsInsurance: false,
      needsPacking: false,
      needsUnpacking: false,
      needsBox: false,
      addOnIds: [],
      clientNotes: "",
      contactName: initialContactName,
      contactEmail: initialContactEmail,
      contactPhone: initialContactPhone,
      name: initialContactName,
      email: initialContactEmail,
    },
    mode: "onSubmit"
  });
  // Date/contact initialization must not invalidate an unchanged endpoint.
  // Each side is independent: editing pickup cannot retire a reserved destination.
  hydrationIdentity.current = side => JSON.stringify([
    form.getValues(side === "from" ? "fromAddress" : "toAddress"),
    selectedBranches[side]?.id || null,
    side === "from" ? originPlaceId : destinationPlaceId,
  ]);

  useEffect(() => {
    const subscription = form.watch((_values, { name }) => {
      if (name === "fromAddress" || name === "toAddress") {
        coverageRequestVersion.current++;
        setVerifiedOriginCity(null);
        setDrivingRoute(null);
        setEstimatedCost(null);
        setRouteError(null);
      }
    });
    return () => subscription.unsubscribe();
  }, [form]);

  // Reservation dates are defaults, not locks: the customer can edit them in
  // the normal date step. Keep the exchange claim attached to every save.
  useEffect(() => {
    if (!reservationContext?.rentalStart || initialDraftData) return;
    form.setValue("date", reservationContext.rentalStart);
    form.setValue("availabilityStart", reservationContext.rentalStart);
    form.setValue("availabilityEnd", reservationContext.rentalStart);
    form.setValue("preferredDates", [reservationContext.rentalStart]);
  }, [form, initialDraftData, reservationContext?.rentalStart]);

  useEffect(() => {
    if (!initialDraftData) return;
    form.reset({
      fromAddress: initialDraftData.fromAddress === "Pending" ? "" : initialDraftData.fromAddress || "",
      toAddress: initialDraftData.toAddress === "Pending" ? "" : initialDraftData.toAddress || "",
      date: initialDraftData.moveDate ? String(initialDraftData.moveDate).slice(0, 10) : "",
      availabilityStart: initialDraftData.moveAvailabilityStart || "",
      availabilityEnd: initialDraftData.moveAvailabilityEnd || "",
      preferredDates: initialDraftData.preferredMoveDates || [],
      blockedDates: initialDraftData.blockedMoveDates || [],
      homeSize: initialDraftData.homeSize === "Pending" ? "medium" : initialDraftData.homeSize || "medium",
      storage: initialDraftData.storageOption || "none",
      needsInsurance: Boolean(initialDraftData.needsInsurance),
      needsPacking: Boolean(initialDraftData.needsPacking),
      needsUnpacking: Boolean(initialDraftData.needsUnpacking),
      needsBox: Boolean(initialDraftData.needsBox),
      addOnIds: restoreAncillaryIds(initialDraftData, restorationAncillaryCatalog),
      clientNotes: initialDraftData.clientNotes || "",
      contactName: initialDraftData.contactName || initialContactName,
      contactEmail: initialDraftData.contactEmail || initialContactEmail,
      contactPhone: initialDraftData.contactPhone || initialContactPhone,
      name: initialDraftData.contactName || initialContactName,
      email: initialDraftData.contactEmail || initialContactEmail,
    });
    setAddOnQuantities(initialDraftData.addOnQuantities || Object.fromEntries(
      (initialDraftData.finalReview?.ancillarySelections || []).filter((item: any) => item.itemQuantities)
        .map((item: any) => [item.id, item.itemQuantities]),
    ));
    setInventoryItems((initialDraftData.inventoryItems || []).map((item: any) => ({
      id: item.id,
      name: item.name || item.itemName,
      room: item.room || "unassigned",
      category: item.category || "other",
      quantity: item.quantity,
    })));
    if (validSubmissionInventory(initialDraftData.inventoryItems) && initialDraftData.estimatedCost) {
      setEstimatedCost({
        low: Number(initialDraftData.estimatedCost),
        high: Number(initialDraftData.estimatedCostHigh || initialDraftData.estimatedCost),
        currency: initialDraftData.estimatedCurrency || "MXN",
      });
    }
    const restoredEndpoints = restoreQuoteEndpoints<UStorageBranch>(initialDraftData);
    setOriginPlaceId(restoredAddressPlaceId(initialDraftData, "from"));
    setDestinationPlaceId(restoredAddressPlaceId(initialDraftData, "to"));
    setEligibilitySelection(restoredEndpoints.selection);
    setSelectedBranches(restoredEndpoints.branches);
    setStorageContractStatus(initialDraftData.storageContractStatus || null);
    setExistingArea(initialDraftData.storageExistingAreaM2 == null ? "" : String(initialDraftData.storageExistingAreaM2));
    setExistingHeight(initialDraftData.storageExistingHeightM == null ? "" : String(initialDraftData.storageExistingHeightM));
    const transferSnapshot = initialDraftData.storageBranchSnapshot?.transfer;
    const restoredOriginArea = initialDraftData.storageOriginAreaM2 ?? transferSnapshot?.originAreaM2 ??
      initialDraftData.storageBranchSnapshot?.originEvidence?.areaM2 ??
      (initialDraftData.storageMoveType === "out_of_storage" ? initialDraftData.storageExistingAreaM2 : null);
    const restoredOriginHeight = initialDraftData.storageOriginHeightM ?? transferSnapshot?.originHeightM ??
      initialDraftData.storageBranchSnapshot?.originEvidence?.heightM ??
      (initialDraftData.storageMoveType === "out_of_storage" ? initialDraftData.storageExistingHeightM : null);
    setOriginArea(restoredOriginArea == null ? "" : String(restoredOriginArea));
    setOriginHeight(restoredOriginHeight == null ? "" : String(restoredOriginHeight));
    setSelectedStorageOption(initialDraftData.storageSelectedUnitSnapshot || null);
    setStorageDecision(initialDraftData.storageAccepted === true ? "accepted" : initialDraftData.storageAccepted === false ? "declined" : null);
    if (initialDraftData.storageAvailabilityStatus) {
      setStorageAvailability({
        status: initialDraftData.storageAvailabilityStatus,
        checkedAt: initialDraftData.storageAvailabilityCheckedAt || null,
        options: initialDraftData.storageSelectedUnitSnapshot ? [initialDraftData.storageSelectedUnitSnapshot] : [],
      });
    }
  }, [form, initialContactEmail, initialContactName, initialContactPhone, initialDraftData]);

  // Save all current form data to the database
  const eligibilityMessage = (code?: string, fallback?: string) => {
    const messages: Record<string, { es: string; en: string }> = {
      COVERAGE_OUTSIDE: {
        es: "Una dirección está fuera del área de servicio. Tus datos se conservan; cambia la dirección o contacta al equipo Comercial.",
        en: "An address is outside the service area. Your input is preserved; change the address or contact our Commercial team.",
      },
      COVERAGE_INTERCITY_DISABLED: {
        es: "El origen y destino deben estar en la misma ciudad cubierta. Tus datos se conservan.",
        en: "Pickup and destination must be in the same covered city. Your input is preserved.",
      },
      COVERAGE_AMBIGUOUS: {
        es: "La dirección está en un límite compartido y requiere revisión. Tus datos se conservan.",
        en: "This address is on a shared boundary and needs review. Your input is preserved.",
      },
      BRANCH_UNAVAILABLE: {
        es: "La sucursal seleccionada ya no está disponible. Selecciona otra sucursal oficial.",
        en: "The selected branch is no longer available. Select another official branch.",
      },
      BRANCH_NOT_FOUND: {
        es: "Ya no encontramos la sucursal seleccionada. Selecciona otra sucursal oficial.",
        en: "We can no longer find the selected branch. Select another official branch.",
      },
      DIRECTION_DISABLED: {
        es: "Ese sentido de traslado ya no está disponible. Elige una sucursal en el otro extremo.",
        en: "That move direction is no longer available. Choose a branch at the other endpoint.",
      },
      GENERAL_MOVES_DISABLED: {
        es: "Servicios exclusivos hacia y desde bodegas de U-Storage.",
        en: "The move must start or end at an official U-Storage branch.",
      },
      BRANCH_MOVES_DISABLED: {
        es: "Los traslados hacia o desde sucursales no están disponibles temporalmente.",
        en: "Moves to or from branches are temporarily unavailable.",
      },
      ELIGIBILITY_UNAVAILABLE: {
        es: "No pudimos verificar la cobertura. Intenta de nuevo.",
        en: "We couldn't verify coverage. Please try again.",
      },
      QUOTE_SAVING_UNAVAILABLE: {
        es: "No podemos guardar tu cotización temporalmente. Tus datos siguen en este formulario. Intenta de nuevo.",
        en: "Quote saving is temporarily unavailable. Your details are still in this form. Please try again.",
      },
      STORAGE_MEASUREMENTS_UNAVAILABLE: {
        es: moveOutSizeActive
          ? "Las medidas opcionales de origen no se guardaron: su guardado aún no está habilitado en este entorno. Los valores siguen en este formulario. Reintenta cuando se habilite o elige continuar sin estas medidas."
          : "Las medidas de la bodega existente no se guardaron: su guardado aún no está habilitado en este entorno. Los valores siguen en este formulario. Se necesita la habilitación aprobada por separado antes de poder guardarlas y completar esta solicitud.",
        en: moveOutSizeActive
          ? "Optional origin measurements were not saved: recording is not enabled in this environment yet. Values remain in this form. Retry once recording is enabled, or choose to continue without these measurements."
          : "Existing-unit measurements were not saved: recording is not enabled in this environment yet. Values remain in this form. The separately approved rollout is needed before these measurements can be saved and this request completed.",
      },
    };
    const localized = code ? messages[code] : undefined;
    return localized
      ? (isSpanish ? localized.es : localized.en)
      : fallback || (isSpanish
        ? "No pudimos guardar tu cotización. Revisa las ubicaciones e intenta de nuevo."
        : "We couldn't save your quote. Check the locations and try again.");
  };

  const retryLock = useRef(false);
  const retryAvailability = (retrySave = false) => {
    if (retrySave && persistenceError) {
      // Retry the retained input, not just the policy lookup. Clearing the
      // error before an acknowledged write would imply rejected values saved.
      if (retryLock.current || advancingStep.current) return;
      retryLock.current = true;
      setRetryingMeasurements(true);
      void savePartialQuote().finally(() => {
        retryLock.current = false;
        setRetryingMeasurements(false);
      });
      return;
    }
    retryPolicy();
    setBranchHydrationAttempt((value) => value + 1);
    // A successful read-side policy/branch check cannot acknowledge a rejected
    // write. Only a later confirmed save may dismiss its persistence notice.
  };

  const localMeasurementContext = () => {
    const branch = selectedBranches.to || selectedBranches.from;
    const transfer = selectedBranches.from && selectedBranches.to;
    const hasOriginEvidence = Boolean(selectedBranches.from && moveOutSizeOptedIn);
    const originM2 = hasOriginEvidence ? positiveStorageMeasurement(originArea) : null;
    const originHeightM = hasOriginEvidence ? positiveStorageMeasurement(originHeight) : null;
    return {
      storageBranchId: branch?.id || null,
      storageBranchSnapshot: branch ? {
        ...branch,
        ...(transfer ? { transfer: {
          origin: selectedBranches.from,
          destination: selectedBranches.to,
          originAreaM2: originM2,
          originHeightM,
        } } : {}),
        ...(hasOriginEvidence ? { originEvidence: { areaM2: originM2, heightM: originHeightM } } : {}),
      } : null,
      storageMoveType: selectedBranches.to ? "into_storage" : selectedBranches.from ? "out_of_storage" : null,
      storageOriginAreaM2: hasOriginEvidence ? originM2 : null,
      storageOriginHeightM: hasOriginEvidence ? originHeightM : null,
    };
  };

  // Read current React state through a ref after awaits, not the initiating render.
  const inputSignature = useRef<() => string>(() => "");
  inputSignature.current = () => {
    // Account defaults are copied from contact on the review transition; they
    // are not new evidence for the earlier capture steps.
    const { name: _name, email: _email, ...values } = form.getValues();
    return JSON.stringify([
      values, latestInventory.current, activeStorageValues.current,
      originArea, originHeight,
      selectedBranches, selectedStorageOption, normalizedAddOnQuantities,
      originPlaceId, destinationPlaceId,
    ]);
  };
  const savePartialQuote = async (overrides: Record<string, any> = {}): Promise<boolean> => {
    const signature = inputSignature.current();
    const originatingNavigation = navigationVersion.current;
    const values = form.getValues();
    const legacyMoveDate = values.preferredDates[0] || firstNonBlockedAvailableDate(
      values.availabilityStart,
      values.availabilityEnd,
      values.blockedDates ?? [],
    );
    const attribution = assistedMode ? null : getQuoteAttribution();
    const totalQuantity = inventoryItems.reduce((sum, item) => sum + (item.quantity || 1), 0);
    console.log(`[QuoteWizard] Saving partial quote ${partialQuoteId || 'new'}:`, {
      lineItems: inventoryItems.length,
      totalQuantity,
      step: currentStepType
    });
      const requestBody = {
          id: partialQuoteId,
          fromAddress: values.fromAddress,
          toAddress: values.toAddress,
          fromPlaceId: selectedPlaceId(selectedBranches.from?.googlePlaceId || originPlaceId) ?? null,
          toPlaceId: selectedPlaceId(selectedBranches.to?.googlePlaceId || destinationPlaceId) ?? null,
          moveDate: legacyMoveDate || values.date,
          moveAvailabilityStart: values.availabilityStart,
          moveAvailabilityEnd: values.availabilityEnd,
          preferredMoveDates: values.preferredDates,
          blockedMoveDates: values.blockedDates,
          homeSize: values.homeSize || "medium",
          contactName: values.contactName || undefined,
          contactEmail: values.contactEmail || undefined,
          contactPhone: values.contactPhone || undefined,
          storageOption: values.storage || "none",
          needsInsurance: values.needsInsurance || false,
          needsPacking: values.needsPacking || false,
          needsUnpacking: values.needsUnpacking || false,
          needsBox: values.needsBox || false,
          addOnIds: values.addOnIds || [],
          addOnQuantities: normalizedAddOnQuantities,
          clientNotes: values.clientNotes || undefined,
          estimatedCost: estimatedCost ? estimatedCost.low : undefined,
          estimatedCostHigh: estimatedCost ? estimatedCost.high : undefined,
          estimatedCurrency: estimatedCost ? estimatedCost.currency : undefined,
          truckRecommendation: truckRecommendation || undefined,
          inventoryItems: inventoryItems,
          partner: partnerTheme?.id || attribution?.partner || undefined,
          acquisition: assistedMode ? undefined : attribution?.acquisition,
          campaignEvidence: assistedMode ? undefined : attribution?.campaignEvidence,
          utmSource: attribution?.utmSource || undefined,
          utmMedium: attribution?.utmMedium || undefined,
          utmCampaign: attribution?.utmCampaign || undefined,
          utmTerm: attribution?.utmTerm || undefined,
          utmContent: attribution?.utmContent || undefined,
          landingPage: attribution?.landingPage || undefined,
          referrerUrl: attribution?.referrerUrl || undefined,
          quoteSessionId,
           reservationClaim: reservationContext?.claim,
           exchangeId: reservationContext?.exchangeId || reservationContext?.claim,
           reservationProvenance: reservationContext?.provenance,
           reservationCampaign: reservationContext?.campaign,
           reservationUnitCode: reservationContext?.unit?.code,
           reservationRentalStart: reservationContext?.rentalStart,
           reservationUnitSizeM2: reservationContext?.unit?.usableSizeM2,
           storageSelectedUnitCode: reservationContext?.unit?.code || selectedStorageOption?.code || null,
           storageSelectedUnitSnapshot: reservationContext?.unit
             ? { ...reservationContext.unit, source: reservationContext.confirmed ? "verified_handoff" : "customer_entered" }
             : selectedStorageOption || null,
           storageRentalStart: reservationContext?.rentalStart || null,
           storageSizeM2: reservationContext?.unit?.usableSizeM2 || undefined,
           storageHandoffProvenance: reservationContext?.confirmed ? "ustorage_confirmed" : "manual",
          ...eligibilitySelection,
          ...(storageRec ? {
            storageBranchDistanceKm: storageRec.distanceKm,
            storageSizeLabel: storageRec.suggestedTier ? (isSpanish ? storageRec.suggestedTier.labelEs : storageRec.suggestedTier.labelEn) : undefined,
            storageSizeM2: storageRec.suggestedTier?.m2,
            ...(storageDecision ? { storageAccepted: storageDecision === 'accepted' } : {}),
             storageContractStatus,
             storageAvailabilityStatus: storageAvailability?.status || null,
             storageAvailabilityCheckedAt: storageAvailability?.checkedAt || null,
             storageSelectedUnitSnapshot: selectedStorageOption || null,
             storageSelectedUnitCode: selectedStorageOption?.code || null,
             storageRentalIntent: storageRentalIntentForQuote(storageContractStatus, selectedStorageOption),
             storageReservationStatus: selectedStorageOption ? 'not_started' : null,
          } : {}),
            ...existingMeasurements,
          storageOriginAreaM2: selectedBranches.from && moveOutSizeOptedIn ? positiveStorageMeasurement(originArea) : null,
          storageOriginHeightM: selectedBranches.from && moveOutSizeOptedIn ? positiveStorageMeasurement(originHeight) : null,
          ...overrides,
      };
    const key = JSON.stringify(requestBody);
    if (pendingSave.current?.key === key) return pendingSave.current.promise;
    const version = ++saveVersion.current;
    const execute = async (): Promise<boolean> => {
    // Collapse superseded queued snapshots; never send an older edit after a
    // newer one. In-flight writes finish before the newest queued snapshot.
    if (version !== saveVersion.current) return false;
    try {
       const postPartialQuote = async (id: string | null) => {
         const send = () => fetch(assistedMode && assistedSessionId
            ? `/api/admin/assisted-quotes/drafts/${assistedSessionId}`
            : assistedMode ? "/api/admin/assisted-quotes/drafts" : "/api/quotes/partial", {
           method: assistedMode && assistedSessionId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json", "Accept-Language": isSpanish ? "es" : "en" },
          credentials: "include",
           body: JSON.stringify({ ...requestBody, id, assistedSessionId: assistedSessionId || undefined }),
        });
        // Save browser-entered input before attempting the network write, so a
        // budget rejection followed by refresh cannot discard unsent inventory.
        if (submitBeforeAccess && !assistedMode)
          sessionStorage.setItem(`ruku_quote_draft_${quoteSessionId}`, JSON.stringify({ ...requestBody, ...localMeasurementContext(),
            finalReview: { endpointIdentities: { fromAddress: requestBody.fromAddress, toAddress: requestBody.toAddress,
              fromPlaceId: requestBody.fromPlaceId, toPlaceId: requestBody.toPlaceId } } }));
        const response = await send();
        const responseData = await response.json().catch(() => ({}));
        return { response, responseData };
      };
      let { response: res, responseData: data } = await postPartialQuote(partialQuoteIdRef.current);
      if (res.status === 404 && partialQuoteIdRef.current && data.message === "Quote not found") {
        console.warn(`[QuoteWizard] Stored partial quote ${partialQuoteId} no longer exists; creating a replacement`);
        setPartialQuoteId(null);
        ({ response: res, responseData: data } = await postPartialQuote(null));
      }
      // Retain acknowledged draft identity even if the user edited while saving.
      // The next queued write must update this draft, never create another.
      if (res.ok && !data.submitted && (data.quote?.id || data.draft?.id || data.id)) {
        setPartialQuoteId(data.quote?.id || data.draft?.id || data.id);
      }
      if (version !== saveVersion.current || signature !== inputSignature.current()) return false;
      if (!res.ok) {
        const code = data.code || data.error?.code;
        if(code?.startsWith("COVERAGE_")) {
          setCoverageFailureCode(code);setCoverageEvidence({...data,ok:false});
          setCoverageRecoveryOpen(true);
        }
        setPersistenceError({
          code,
          message: code?.startsWith("QUOTE_BUDGET_")
            ? quoteRecoveryMessage(quoteRecoveryKind(code), isSpanish, assistedMode)
            : code?.startsWith("COVERAGE_")
            ? (isSpanish?"Revisa el área de servicio. Tus datos se conservan.":"Review the service area. Your input is preserved.")
            :eligibilityMessage(code, data.message),
          retryable: (res.status >= 500 && !code?.startsWith("QUOTE_BUDGET_")) || code === "ELIGIBILITY_UNAVAILABLE",
          reference: res.headers.get("X-Request-ID") || undefined,
        });
        if (originatingNavigation === navigationVersion.current &&
            ["BRANCH_UNAVAILABLE", "BRANCH_NOT_FOUND", "DIRECTION_DISABLED", "GENERAL_MOVES_DISABLED", "BRANCH_MOVES_DISABLED"].includes(code)) {
          setSelectedBranches({ from: null, to: null });
          setEligibilitySelection({ fromBranchId: null, toBranchId: null });
          setStep(1);
        }
        return false;
      }
      if (data.submitted) {
        setPersistenceError({
          message: isSpanish ? "Esta cotización ya se envió. Usa Solicitar otra cotización desde la confirmación; tus cambios no se enviaron."
            : "This quote was already submitted. Use Create another quote from confirmation; your changes were not submitted.",
          retryable: false, reference: data.reference,
        });
        return false;
      }
      if (typeof (data.quote?.id || data.draft?.id || data.id) !== "string") {
        setPersistenceError({
          message: isSpanish
            ? "No pudimos confirmar el guardado. Tus datos siguen en este formulario. Intenta de nuevo."
            : "We couldn't confirm the save. Your details remain in this form. Please try again.",
          retryable: true,
        });
        return false;
      }
      setPersistenceError(null);
      if (submitBeforeAccess && !assistedMode) {
        sessionStorage.setItem(`ruku_quote_draft_${quoteSessionId}`, JSON.stringify({ ...requestBody, ...localMeasurementContext(),
          finalReview: { endpointIdentities: { fromAddress: requestBody.fromAddress, toAddress: requestBody.toAddress,
            fromPlaceId: requestBody.fromPlaceId, toPlaceId: requestBody.toPlaceId } } }));
      }
      const savedQuote = data.quote || data.draft;
      if (typeof savedQuote?.storageExistingMeasurementsAvailable === "boolean") {
        setMoveOutMeasurementsAvailable(savedQuote.storageExistingMeasurementsAvailable);
      }
       if (data.quote?.id || data.draft?.id || data.id) {
         setPartialQuoteId(data.quote?.id || data.draft?.id || data.id);
      }
      return true;
    } catch (error) {
      console.error("Error saving partial quote:", error);
      if (version !== saveVersion.current || signature !== inputSignature.current()) return false;
      setPersistenceError({
        message: error instanceof Error && error.message === "QUOTE_REQUEST_TIMEOUT"
          ? (isSpanish
            ? "El servicio tardó demasiado. No pudimos confirmar el guardado. Tus datos siguen en este formulario; vuelve a intentar en esta misma cotización."
            : "The service took too long. We couldn't confirm the save. Your details remain in this form; retry in this same quote.")
          : isSpanish
          ? "No pudimos conectar con el servicio. Intenta de nuevo."
          : "We couldn't connect to the service. Please try again.",
        retryable: true,
      });
      return false;
    }
    };
    // Serialize the entire acknowledgement, not just fetch headers. This also
    // orders Retry, recommendation writes and measurement autosaves for guests.
    const pending = assistedSaveQueue.current.then(execute, execute);
    assistedSaveQueue.current = pending.catch(() => {});
    pendingSave.current = { key, promise: pending };
    void pending.finally(() => {
      if (pendingSave.current?.promise === pending) pendingSave.current = null;
    });
    return pending;
  };

  // Debounce measurements, but serialize assisted writes so an older autosave
  // cannot arrive after a newer ownership choice or final review save.
  const latestSave = useRef(savePartialQuote);
  latestSave.current = savePartialQuote;
  useEffect(() => {
    if (!(existingDestinationActive || moveOutSizeActive || (isBranchTransfer && moveOutSizeOptedIn)) ||
        !storageRec || !partialQuoteId) return;
    const timer = setTimeout(() => {
      // Next already owns persistence for this snapshot. A redundant debounce
      // must not supersede its acknowledgement; actual newer edits still queue.
      if (advancingStep.current && advancingSignature.current === inputSignature.current()) return;
      void latestSave.current();
    }, 500);
    return () => clearTimeout(timer);
  }, [existingDestinationActive, moveOutSizeActive, isBranchTransfer, moveOutSizeOptedIn,
    existingArea, existingHeight, originArea, originHeight, partialQuoteId, storageRec]);

  const nextStep = async () => {
    if (routeCalculating) return;
    const version = navigationVersion.current;
    const signature = inputSignature.current();
    const stillCurrent = () => version === navigationVersion.current && signature === inputSignature.current();
    let validatedSelection = eligibilitySelection;
    // Validate based on current step type
    if (currentStepType === 'details') {
      const isValid = await form.trigger([
        'fromAddress',
        'toAddress',
        'availabilityStart',
        'availabilityEnd',
        'preferredDates',
        'blockedDates',
      ], { shouldFocus: true });
      if (!stillCurrent() || !isValid) return;

      setAddressSelectionAttempted(true);
      const missingFrom = !selectedBranches.from && !selectedPlaceId(originPlaceId);
      const missingTo = !selectedBranches.to && !selectedPlaceId(destinationPlaceId);
      if (missingFrom || missingTo) {
        if (missingFrom) form.setError("fromAddress", { type: "selection", message: isSpanish
          ? "Selecciona una dirección de Google o una sucursal oficial."
          : "Select a Google address or an official branch." });
        if (missingTo) form.setError("toAddress", { type: "selection", message: isSpanish
          ? "Selecciona una dirección de Google o una sucursal oficial."
          : "Select a Google address or an official branch." });
        form.setFocus(missingFrom ? "fromAddress" : "toAddress");
        return;
      }

      // During restricted launch, a verified branch selection is the authority.
      setAddressValidating(true);
      setAddressValidationError(null);
      try {
        if (policyState !== 'ready' || !servicePolicy) {
          setAddressValidationError({ retryable: true });
          return;
        }
        const hasFrom = Boolean(selectedBranches.from);
        const hasTo = Boolean(selectedBranches.to);
        if (!servicePolicy.generalMovesEnabled && !servicePolicy.branchMovesEnabled) {
          setAddressValidationError({
            message: isSpanish
              ? "El servicio está temporalmente fuera de cobertura. Intenta más tarde."
              : "Service coverage is temporarily unavailable. Please try again later.",
            retryable: false,
          });
          return;
        }
        if (!servicePolicy.generalMovesEnabled && !hasFrom && !hasTo) {
          setAddressValidationError({
            message: isSpanish
              ? "Selecciona una sucursal U-Storage oficial como origen o destino."
              : "Select an official U-Storage branch as the origin or destination.",
            retryable: false,
          });
          return;
        }
        if (hasTo && !servicePolicy.intoStorageEnabled) {
          setAddressValidationError({
            message: isSpanish
              ? "Los traslados hacia una sucursal no están disponibles. Selecciona una sucursal como origen."
              : "Moves into a branch are unavailable. Select a branch as the origin.",
            retryable: false,
          });
          return;
        }
        if (hasFrom && !servicePolicy.outOfStorageEnabled) {
          setAddressValidationError({
            message: isSpanish
              ? "Los traslados desde una sucursal no están disponibles. Selecciona una sucursal como destino."
              : "Moves out of a branch are unavailable. Select a branch as the destination.",
            retryable: false,
          });
          return;
        }
        validatedSelection = { fromBranchId: selectedBranches.from?.id || null, toBranchId: selectedBranches.to?.id || null };
        setEligibilitySelection(validatedSelection);
        if (!servicePolicy.generalMovesEnabled && !selectedBranches.from && !selectedBranches.to) {
          setAddressValidationError({ retryable: true });
          return;
        }
        const endpointSnapshot = {
          fromAddress: form.getValues("fromAddress"),
          toAddress: form.getValues("toAddress"),
          fromPlaceId: selectedBranches.from?.googlePlaceId || originPlaceId,
          toPlaceId: selectedBranches.to?.googlePlaceId || destinationPlaceId,
          fromBranchId: selectedBranches.from?.id || null,
          toBranchId: selectedBranches.to?.id || null,
        };
        const requestVersion = ++coverageRequestVersion.current;
        const coverage = await checkCoverage(endpointSnapshot);
        if (!stillCurrent()) return;
        const currentEndpoints = {
          fromAddress: form.getValues("fromAddress"),
          toAddress: form.getValues("toAddress"),
          fromPlaceId: selectedBranches.from?.googlePlaceId || originPlaceId,
          toPlaceId: selectedBranches.to?.googlePlaceId || destinationPlaceId,
          fromBranchId: selectedBranches.from?.id || null,
          toBranchId: selectedBranches.to?.id || null,
        };
        if (requestVersion !== coverageRequestVersion.current || JSON.stringify(endpointSnapshot) !== JSON.stringify(currentEndpoints)) return;
        if (!coverage.ok) {
          setCoverageFailureCode(coverage.code);
          setCoverageEvidence(coverage);
          setCoverageRecoveryOpen(false);
          setAddressValidationError({
            message: isSpanish ? "Revisa la cobertura de tus direcciones." : "Please review coverage for your addresses.",
            retryable: false,
          });
          return;
        }
        setCoverageFailureCode(undefined);
        setCoverageEvidence(null);
        setVerifiedOriginCity(coverage.from ? { name: coverage.from.cityName, timezone: coverage.from.timezone } : null);
        const pickupTimezone = coverage.from?.timezone || calendarTimezone;
        if (!(assistedMode && historicalCatchup.enabled) && availabilityIsPast(form.getValues("availabilityStart"), pickupTimezone)) {
          const message = isSpanish
            ? "La fecha inicial ya pasó en la zona horaria del origen. Selecciona una fecha disponible desde hoy; tus direcciones se conservan."
            : "The start date is in the past in the pickup time zone. Choose an available date from today; your addresses are preserved.";
          form.setError("availabilityStart", { type: "manual", message });
          setShowStepWarning(message);
          return;
        }
      } catch (err) {
        console.error('Error validating storage address:', err);
        const code = (err as { code?: string })?.code;
        if (code) {
          setCoverageFailureCode(code);
          setCoverageEvidence((err as { result?: CoverageResult }).result || null);
          setCoverageRecoveryOpen(false);
          setAddressValidationError({
            message: code === "COVERAGE_OUTSIDE"
              ? (isSpanish ? "Una dirección está fuera del área de servicio. Tus datos se conservan; cambia la dirección o contacta al equipo Comercial." : "An address is outside the service area. Your input is preserved; change the address or contact our Commercial team.")
              : (isSpanish ? "No pudimos confirmar la cobertura. Tu cotización sigue guardada." : "We couldn't confirm coverage. Your quote is still saved."),
            retryable: !["COVERAGE_OUTSIDE", "COVERAGE_INTERCITY_DISABLED", "COVERAGE_AMBIGUOUS"].includes(code),
          });
        } else setAddressValidationError({ retryable: true });
        return;
      } finally {
        setAddressValidating(false);
      }
      
      // For logged-in users, save partial quote after details step (creates the quote)
      if (skipAccountStep) {
        if (!await savePartialQuote(validatedSelection) || !stillCurrent()) return;
      }
    }
    
    if (currentStepType === 'contact') {
      const values = form.getValues();
      if (submitBeforeAccess && !z.string().trim().email().safeParse(values.contactEmail).success) {
        form.setError("contactEmail", { type: "manual", message: t('quote.form.validation.email') }, { shouldFocus: true });
        return;
      }
      const hasEmailOrPhone = (values.contactEmail && values.contactEmail.length > 0) || 
                              (values.contactPhone && values.contactPhone.length > 0);
      if (!values.contactName) {
        form.setError("contactName", { type: "manual", message: t('quote.form.validation.required') }, { shouldFocus: true });
        return;
      }
      if (!hasEmailOrPhone) {
        form.setError("contactEmail", { type: "manual", message: isSpanish ? "Ingresa email o teléfono" : "Enter email or phone" }, { shouldFocus: true });
        return;
      }
      // For non-logged users, save partial quote after contact step (creates the quote with placeholder user)
      if (!await savePartialQuote() || !stillCurrent()) return;
    }
    
    if (currentStepType === 'inventory') {
      const isValid = await form.trigger(['homeSize'], { shouldFocus: true });
      if (!stillCurrent() || !isValid) return;
      if (!validSubmissionInventory(latestInventory.current)) {
        setShowStepWarning(isSpanish
          ? "Agrega al menos un artículo al inventario para continuar con la precotización. Cada cantidad debe ser un número entero mayor que cero."
          : "Add at least one item to the inventory to continue with the preliminary quote. Each quantity must be a positive whole number.");
        return;
      }
      setInventoryVolumeEstimate(null);
      const requestedInventory = JSON.stringify(inventoryItems);
      const requestedRevision = inventoryRevision.current.version;
      const requestedFrom = form.getValues('fromAddress');
      const requestedTo = form.getValues('toAddress');
      let acceptedEstimate: any = null;
      const inputsStillCurrent = () => validSubmissionInventory(latestInventory.current) &&
        inventoryRevision.current.version === requestedRevision && JSON.stringify(latestInventory.current) === requestedInventory &&
        form.getValues('fromAddress') === requestedFrom && form.getValues('toAddress') === requestedTo;
      const rejectChangedInputs = () => {
        setDrivingRoute(null);
        setEstimatedCost(null);
        setTruckRecommendation(null);
        setInventoryVolumeEstimate(null);
        const recovery = estimateFailure(0, null, new Headers());
        setEstimateRecovery(recovery);
        setRouteError(estimateFailureMessage(recovery, isSpanish, assistedMode));
      };
      
      // Recalculate estimate based on current inventory before moving to next step
      if (inventoryItems.length > 0 || (form.getValues('fromAddress') && form.getValues('toAddress'))) {
        setRouteCalculating(true);
        setRouteError(null);
        setEstimateRecovery(null);
        setDrivingRoute(null);
        setEstimatedCost(null);
        setTruckRecommendation(null);
        try {
          const calcRes = await fetch('/api/quotes/calculate-estimate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              items: inventoryItems,
              originCity: form.getValues('fromAddress'),
              originCountry: 'MX',
              quoteSessionId,
              quoteId: partialQuoteId,
              fromAddress: form.getValues('fromAddress'),
              toAddress: form.getValues('toAddress'),
              fromPlaceId: selectedPlaceId(selectedBranches.from?.googlePlaceId || originPlaceId) ?? null,
              toPlaceId: selectedPlaceId(selectedBranches.to?.googlePlaceId || destinationPlaceId) ?? null,
              fromBranchId: selectedBranches.from?.id ?? null,
              toBranchId: selectedBranches.to?.id ?? null,
            })
          });
          const calcData = await calcRes.json().catch(() => null);
          if (!stillCurrent()) { rejectChangedInputs(); return; }
          // Inventory controls remain editable during a request. Evidence for
          // earlier inputs must not advance the current draft.
          if (!inputsStillCurrent()) { rejectChangedInputs(); return; }
          setInventoryVolumeEstimate({
            signature: inventorySignature,
            volume: calcRes.ok && verifiedEstimate(calcData) ? positiveStorageMeasurement(calcData.truckRecommendation?.totalVolumeM3) : null,
          });
          if (!calcRes.ok || !verifiedEstimate(calcData)) {
            const recovery = estimateFailure(calcRes.ok ? 502 : calcRes.status, calcRes.ok ? null : calcData, calcRes.headers);
            setEstimateRecovery(recovery);
            setRouteError(estimateFailureMessage(recovery, isSpanish, assistedMode));
            return;
          }
          acceptedEstimate = calcData;
          setDrivingRoute({
            distanceKm: calcData.distanceKm,
            durationMinutes: calcData.durationMinutes,
            departureTime: calcData.trafficDepartureTime,
            timeZone: calcData.trafficTimeZone,
          });
          if (calcData.estimatedCost) {
            setEstimatedCost(calcData.estimatedCost);
          }
          if (calcData.truckRecommendation) {
            setTruckRecommendation(calcData.truckRecommendation);
          }
        } catch (err) {
          setEstimatedCost(null);
          const recovery = estimateFailure(0, null, new Headers());
          setEstimateRecovery(recovery);
          setRouteError(estimateFailureMessage(recovery, isSpanish, assistedMode));
          return;
        } finally {
          setRouteCalculating(false);
        }
      }
      
      // Save inventory/home size selection
      if (partialQuoteId) {
        if (!await savePartialQuote({
          ...(acceptedEstimate ? {
            estimatedCost: acceptedEstimate.estimatedCost?.low,
            estimatedCostHigh: acceptedEstimate.estimatedCost?.high,
            estimatedCurrency: acceptedEstimate.estimatedCost?.currency,
            truckRecommendation: acceptedEstimate.truckRecommendation,
          } : {}),
          storageContractStatus,
          storageRentalIntent: storageRentalIntentForQuote(storageContractStatus, selectedStorageOption),
          storageSelectedUnitCode: selectedStorageOption?.code || null,
          storageSelectedUnitSnapshot: selectedStorageOption || null,
        })) return;
      }
      if (!stillCurrent() || !inputsStillCurrent()) { rejectChangedInputs(); return; }
    }
    
    if (currentStepType === 'services') {
      if ((moveOutSizeActive || (isBranchTransfer && moveOutSizeOptedIn)) &&
          ((originArea.trim() && positiveStorageMeasurement(originArea) === null) ||
           (originHeight.trim() && positiveStorageMeasurement(originHeight) === null))) {
        setShowStepWarning(isSpanish
          ? "Revisa las medidas opcionales: usa números mayores que cero o continúa sin indicar el tamaño."
          : "Check the optional measurements: use positive numbers or continue without a size.");
        return;
      }
      if (ancillaryState.loading || ancillaryState.error || ancillaryState.missing) {
        setShowStepWarning(isSpanish
          ? "Verifica el catálogo de servicios y retira cualquier servicio no disponible antes de continuar."
          : "Verify the service catalog and remove unavailable services before continuing.");
        return;
      }
      const isValid = await form.trigger(['storage'], { shouldFocus: true });
      if (!stillCurrent() || !isValid) return;
      if ((selectedBranches.from || selectedBranches.to) && (!storageRec || storageRecLoading)) {
        setShowStepWarning(isSpanish ? "Verifica la sucursal antes de continuar. Intenta de nuevo." : "Verify the branch before continuing. Please retry.");
        return;
      }
      if (storageRec?.moveType === 'into_storage' && !storageContractStatus) {
        setShowStepWarning(assistedMode
          ? (isSpanish ? "Indica si el cliente ya cuenta con una bodega." : "Choose whether the customer already has a storage unit.")
          : (isSpanish ? 'Selecciona si ya tienes un contrato o necesitas una bodega.' : 'Choose whether you already have a contract or need a storage unit.'));
        return;
      }
      if (existingDestinationActive && (!positiveStorageMeasurement(existingArea) || !positiveStorageMeasurement(existingHeight))) {
        setShowStepWarning(isSpanish ? "Captura el área de la bodega en m² y su altura estimada en metros: ambas deben ser números finitos mayores que cero." : "Enter the unit area in m² and estimated height in meters: both must be finite numbers greater than zero.");
        return;
      }
      if (storageRec?.moveType === 'out_of_storage') {
        form.setValue('storage', 'ustorage');
        setStorageContractStatus('existing');
      }
      // Save services and add-ons selection
      if (partialQuoteId) {
        if (!await savePartialQuote({
          storageContractStatus: storageContractStatus || (storageRec?.moveType === 'out_of_storage' ? 'existing' : null),
          storageRentalIntent: storageRentalIntentForQuote(storageContractStatus, selectedStorageOption),
          storageSelectedUnitCode: selectedStorageOption?.code || null,
          storageSelectedUnitSnapshot: selectedStorageOption || null,
        })) return;
      }
    }
    
    if (currentStepType === 'review') {
      // Save final state before account step (for guests) or submit (for logged users)
      if (partialQuoteId) {
        if (!await savePartialQuote()) return;
      }
      // Sync contact fields to account fields for the account step
      const contactName = form.getValues('contactName');
      const contactEmail = form.getValues('contactEmail');
      if (contactName && !form.getValues('name')) {
        form.setValue('name', contactName);
      }
      if (contactEmail && !form.getValues('email')) {
        form.setValue('email', contactEmail);
      }
    }
    
    if (!stillCurrent()) {
      setShowStepWarning(isSpanish
        ? "Los datos cambiaron durante la verificación. Revisa este paso y vuelve a intentar."
        : "Your details changed during verification. Review this step and try again.");
      return;
    }
    const newStep = step + 1;
    if (currentStepType === 'inventory' && stepOrder[newStep - 1] === 'services') {
      setStorageRecLoading(true);
      setStorageRec(null);
      setStorageAvailability(null);
      setStorageRecFetchedFor(null);
    }
    setStep(newStep);
    if (newStep > highestVisitedStep) {
      setHighestVisitedStep(newStep);
    }
    return true;
  };

  const advanceOnce = async () => {
    if (advancingStep.current || retryLock.current) return;
    ++navigationVersion.current;
    const signature = inputSignature.current();
    advancingSignature.current = signature;
    setShowStepWarning(null);
    advancingStep.current = true;
    setIsAdvancingStep(true);
    try {
      const moved = await nextStep();
      // Keep the same activation locked while AnimatePresence replaces the
      // outgoing step. A fast second click must not act on unseen controls.
      if (moved) await new Promise(resolve => setTimeout(resolve, 350));
    }
    finally {
      if (signature !== inputSignature.current()) setShowStepWarning(isSpanish
        ? "Los datos cambiaron durante la verificación. Revisa este paso y vuelve a intentar."
        : "Your details changed during verification. Review this step and try again.");
      advancingStep.current = false;
      setIsAdvancingStep(false);
    }
  };

  const prevStep = () => {
    if (!advancingStep.current && !retryLock.current) {
      ++navigationVersion.current;
      setShowStepWarning(null);
      setStep(s => Math.max(1, s - 1));
    }
  };

  const handleStepClick = (targetStep: number, stepLabel: string) => {
    if (routeCalculating || advancingStep.current || retryLock.current) return;
    const inventoryStep = stepOrder.indexOf('inventory') + 1;
    if (targetStep > inventoryStep && (!drivingRoute || routeError)) {
      setStep(inventoryStep);
      setShowStepWarning(isSpanish
        ? "Verifica el trayecto desde el paso de inventario antes de continuar."
        : "Verify the driving route from the inventory step before continuing.");
      return;
    }
    if (targetStep <= highestVisitedStep) {
      // Previously visited does not mean current edits have been saved. Forward
      // navigation must use the same validation/persistence gate as Next.
      if (targetStep > step) {
        if (targetStep === step + 1) void advanceOnce();
        else setShowStepWarning(isSpanish
          ? "Usa Siguiente Paso para verificar y guardar tus cambios antes de avanzar."
          : "Use Next to verify and save your changes before continuing.");
        return;
      }
      ++navigationVersion.current;
      setStep(targetStep);
      setShowStepWarning(null);
    } else {
      setShowStepWarning(isSpanish 
        ? `Completa los pasos anteriores para llegar a "${stepLabel}"`
        : `Complete previous steps to reach "${stepLabel}"`);
    }
  };

  const handleFormSubmit = async (values: z.infer<typeof formSchema>) => {
    if (isSubmitting || advancingStep.current || retryLock.current) return;
    // Enter in an earlier input is Next, never an early final submission.
    if (step < totalSteps) { await advanceOnce(); return; }
    if (!validSubmissionInventory(latestInventory.current)) {
      setShowStepWarning(isSpanish
        ? "Agrega al menos un artículo al inventario para poder enviar la precotización. Cada cantidad debe ser un número entero mayor que cero."
        : "Add at least one item to the inventory to submit the preliminary quote. Each quantity must be a positive whole number.");
      setStep(stepOrder.indexOf("inventory") + 1);
      return;
    }
    if (ancillaryState.loading || ancillaryState.error || ancillaryState.missing) {
      setShowStepWarning(isSpanish
        ? "No se puede enviar hasta cargar el catálogo y resolver servicios no disponibles."
        : "Submission is blocked until the catalog loads and unavailable selections are resolved.");
      setStep(stepOrder.indexOf("services") + 1);
      return;
    }
    const selectedCatalogServices = ancillaryCatalog.filter(item => values.addOnIds.includes(item.id) && item.pricingMode === "catalog");
    const missingCatalogQuantity = selectedCatalogServices.find(item =>
      !Object.values(addOnQuantities[item.id] || {}).some(quantity => Number.isInteger(quantity) && quantity >= 1),
    );
    if (missingCatalogQuantity) {
      setShowStepWarning(isSpanish
        ? "Selecciona al menos un artículo para cada servicio de catálogo."
        : "Select at least one item for each catalog service.");
      setStep(stepOrder.indexOf("services") + 1);
      return;
    }
    if (isBranchTransfer && moveOutSizeOptedIn &&
        ((originArea.trim() && positiveStorageMeasurement(originArea) === null) ||
          (originHeight.trim() && positiveStorageMeasurement(originHeight) === null))) {
      setShowStepWarning(isSpanish
        ? "Revisa las medidas opcionales del origen: usa números mayores que cero o continúa sin indicar el tamaño."
        : "Check the optional origin measurements: use positive numbers or continue without a size.");
      setStep(stepOrder.indexOf("services") + 1);
      return;
    }
    if (selectedBranches.to && (!storageContractStatus
      || (storageContractStatus === "existing" && (!positiveStorageMeasurement(existingArea) || !positiveStorageMeasurement(existingHeight))))) {
      setShowStepWarning(isSpanish ? "Confirma la bodega y captura área y altura estimada positivas." : "Confirm the unit and enter positive area and estimated height.");
      setStep(stepOrder.indexOf("services") + 1);
      return;
    }
    if (submitBeforeAccess && !skipAccountStep && !z.string().trim().email().safeParse(values.contactEmail).success) {
      form.setError("contactEmail", { type: "manual", message: t('quote.form.validation.email') });
      setStep(stepOrder.indexOf("contact") + 1);
      return;
    }
    // Persist final review edits and inventory before the server-controlled
    // transition. Submission never creates a replacement quote.
    if (!await savePartialQuote()) return;
    const legacyMoveDate = values.preferredDates[0] || firstNonBlockedAvailableDate(
      values.availabilityStart,
      values.availabilityEnd,
      values.blockedDates,
    ) || values.date;
    const normalizedValues = {
      ...values,
      date: legacyMoveDate,
      ...eligibilitySelection,
      ...existingMeasurements,
      storageOriginAreaM2: selectedBranches.from && moveOutSizeOptedIn ? positiveStorageMeasurement(originArea) : null,
      storageOriginHeightM: selectedBranches.from && moveOutSizeOptedIn ? positiveStorageMeasurement(originHeight) : null,
      storageContractStatus,
      storageRentalIntent: storageRentalIntentForQuote(storageContractStatus, selectedStorageOption),
      storageSelectedUnitCode: selectedStorageOption?.code || null,
      storageSelectedUnitSnapshot: selectedStorageOption || null,
      storageAvailabilityStatus: storageAvailability?.status || null,
      storageAvailabilityCheckedAt: storageAvailability?.checkedAt || null,
    };
    if (skipAccountStep || submitBeforeAccess) {
      onSubmit({
        ...normalizedValues,
        addOnQuantities: normalizedAddOnQuantities,
        ...eligibilitySelection,
        partialQuoteId: partialQuoteId || undefined,
        moveDate: normalizedValues.date,
        moveAvailabilityStart: values.availabilityStart,
        moveAvailabilityEnd: values.availabilityEnd,
        preferredMoveDates: values.preferredDates,
        blockedMoveDates: values.blockedDates,
        storageOption: values.storage,
        inventoryItems,
        estimatedCost: estimatedCost?.low,
        estimatedCostHigh: estimatedCost?.high,
        estimatedCurrency: estimatedCost?.currency,
         reservationClaim: reservationContext?.claim,
         exchangeId: reservationContext?.exchangeId || reservationContext?.claim,
         reservationProvenance: reservationContext?.provenance,
         reservationCampaign: reservationContext?.campaign,
         reservationUnitCode: reservationContext?.unit?.code,
         reservationRentalStart: reservationContext?.rentalStart,
         reservationUnitSizeM2: reservationContext?.unit?.usableSizeM2,
         storageSelectedUnitCode: reservationContext?.unit?.code || selectedStorageOption?.code || null,
         storageRentalStart: reservationContext?.rentalStart || null,
         storageSizeM2: reservationContext?.unit?.usableSizeM2 || undefined,
         storageHandoffProvenance: reservationContext?.confirmed ? "ustorage_confirmed" : "manual",
      } as QuoteFormData);
    } else {
      let hasError = false;
      
      // Email is required if not provided in contact step
      const hasContactEmail = values.contactEmail && values.contactEmail.length > 0;
      if (!hasContactEmail && !values.email) {
        form.setError("email", { type: "manual", message: t('quote.form.validation.required') });
        hasError = true;
      }
      
      if (hasError) return;
      
      // Use contact fields if name/email not set
      const finalValues = {
        ...normalizedValues,
        name: values.name || values.contactName,
        email: values.email || values.contactEmail,
         partialQuoteId: partialQuoteId || undefined,
         ...eligibilitySelection
      };
      onSubmit({
        ...finalValues,
        addOnQuantities: normalizedAddOnQuantities,
        reservationClaim: reservationContext?.claim,
        exchangeId: reservationContext?.exchangeId || reservationContext?.claim,
        reservationProvenance: reservationContext?.provenance,
        reservationCampaign: reservationContext?.campaign,
        reservationUnitCode: reservationContext?.unit?.code,
        reservationRentalStart: reservationContext?.rentalStart,
        reservationUnitSizeM2: reservationContext?.unit?.usableSizeM2,
        storageSelectedUnitCode: reservationContext?.unit?.code || selectedStorageOption?.code || null,
        storageRentalStart: reservationContext?.rentalStart || null,
        storageSizeM2: reservationContext?.unit?.usableSizeM2 || undefined,
        storageHandoffProvenance: reservationContext?.confirmed ? "ustorage_confirmed" : "manual",
      } as QuoteFormData);
    }
  };

  const getStepLabel = (stepType: StepType) => {
    switch (stepType) {
      case 'details': return t('quote.steps.details');
      case 'contact': return isSpanish ? "Contacto" : "Contact";
      case 'inventory': return t('quote.steps.inventory');
      case 'services': return t('quote.steps.services');
      case 'review': return t('quote.steps.review');
      case 'account': return t('quote.steps.account');
    }
  };

  return (
    <div className={`quote-wizard w-full ${assistedMode ? "quote-wizard--assisted" : ""}`}>
      {reservationContext && (
        <Card className="mb-6 border-[#4E2069]/20 bg-[#faf7fc]">
          <CardContent className="p-4 md:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-[#4E2069]">
                  {reservationContext.confirmed
                    ? (isSpanish ? "Reserva verificada" : "Verified reservation")
                    : (isSpanish ? "Contexto de reserva" : "Reservation context")}
                </p>
                <p className="mt-1 font-semibold text-slate-900">
                  {reservationContext.destinationBranch?.name || (isSpanish ? "Sucursal de destino" : "Destination branch")}
                  {reservationContext.confirmed && reservationContext.destinationBranch?.id && <span className="ml-2 text-xs font-medium text-emerald-700">{isSpanish ? "verificada" : "verified"}</span>}
                </p>
                {reservationContext.destinationBranch?.address && (
                  <p className="text-sm text-slate-600">{reservationContext.destinationBranch.address}</p>
                )}
              </div>
              <div className="text-left text-sm text-slate-600 md:text-right">
                {reservationContext.unit?.code && <p><span className="font-medium">{isSpanish ? "Unidad" : "Unit"}:</span> {reservationContext.unit.code}{reservationContext.confirmed && <span className="ml-1 text-xs text-emerald-700">{isSpanish ? "(verificada)" : "(verified)"}</span>}</p>}
                {reservationContext.unit?.name && <p>{reservationContext.unit.name}</p>}
                {reservationContext.rentalStart && <p><span className="font-medium">{isSpanish ? "Inicio de renta" : "Rental start"}:</span> {reservationContext.rentalStart}{reservationContext.confirmed && <span className="ml-1 text-xs text-emerald-700">{isSpanish ? "(verificado)" : "(verified)"}</span>}</p>}
                {reservationContext.unit?.capacityM3 && (
                  <p className="text-xs">{isSpanish ? `Capacidad orientativa: ${storageAreaFormatter.format(reservationContext.unit.capacityM3)} m³` : `Guidance capacity: ${storageAreaFormatter.format(reservationContext.unit.capacityM3)} m³`}</p>
                )}
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-500">
              {isSpanish
                ? "La capacidad es solo una guía para preparar tu mudanza; no aparta inventario. Puedes cambiar los datos no verificados."
                : "Capacity is guidance only for planning your move; it does not reserve inventory. You can edit any non-verified details."}
            </p>
          </CardContent>
        </Card>
      )}
      {/* Partner branding header */}
      {partnerTheme && (
        <div className="mb-6 text-center">
          <div className="flex items-center justify-center gap-3 mb-2">
            {partnerTheme.logo && (
              <img src={partnerTheme.logo} alt={partnerTheme.name} className="h-10 object-contain" />
            )}
          </div>
          {partnerTheme.headerText && (
            <p className="text-lg font-semibold" style={{ color: primaryColor }}>
              {partnerTheme.headerText}
            </p>
          )}
        </div>
      )}

      <div className={`mb-8 rounded-2xl bg-[#F4EFF7] px-4 py-5 sm:px-8 ${assistedMode ? "quote-wizard__stepper" : ""}`}>
        <div className="flex justify-between items-center relative">
           <div className="absolute left-0 right-0 top-1/2 h-0.5 bg-[#D9D0DF] -z-10" />
          <motion.div 
            className="absolute h-0.5 -z-5"
            style={{ 
              backgroundColor: secondaryColor,
              left: 0,
              top: '50%',
              translateY: '-50%'
            }}
            initial={{ width: '0%' }}
            animate={{ width: `${((step - 1) / (totalSteps - 1)) * 100}%` }}
            transition={{ duration: 0.5, ease: "easeInOut" }}
          />
          {stepOrder.map((stepType, index) => {
            const stepNumber = index + 1;
            const isVisited = stepNumber <= highestVisitedStep;
            const isCompleted = step > stepNumber;
            const isCurrent = step === stepNumber;
            const navigationLocked = isAdvancingStep || retryingMeasurements || routeCalculating;
            const canNavigate = isVisited && !isCurrent && !navigationLocked;
            const stepLabel = getStepLabel(stepType);
            
            return (
              <motion.div 
                key={stepType}
                className={`flex flex-col items-center gap-2 px-2 transition-colors relative cursor-pointer ${assistedMode ? "quote-wizard__step" : ""}`}
                style={{ color: isVisited ? primaryColor : '#94a3b8' }}
                onClick={() => handleStepClick(stepNumber, stepLabel)}
                role="button"
                aria-label={stepLabel}
                tabIndex={navigationLocked ? -1 : 0}
                aria-disabled={navigationLocked}
                aria-current={isCurrent ? "step" : undefined}
                onKeyDown={event => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    handleStepClick(stepNumber, stepLabel);
                  }
                }}
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                data-testid={`step-indicator-${stepType}`}
              >
                <motion.div 
                  className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold border-2 transition-all ${canNavigate ? 'hover:ring-2 hover:ring-offset-2' : ''}`}
                  style={isCompleted ? {
                    borderColor: secondaryColor,
                    backgroundColor: secondaryColor,
                     color: '#24152E'
                  } : isCurrent ? {
                    borderColor: primaryColor,
                    backgroundColor: primaryColor,
                     color: '#FBF9F6',
                    boxShadow: `0 0 0 4px ${primaryColor}20`
                  } : isVisited ? {
                    borderColor: secondaryColor,
                     backgroundColor: '#FBF9F6',
                    color: secondaryColor
                  } : {
                    borderColor: '#cbd5e1',
                     backgroundColor: '#FBF9F6',
                    color: '#94a3b8'
                  }}
                  animate={isCurrent ? { scale: [1, 1.1, 1] } : {}}
                  transition={{ duration: 0.5, repeat: isCurrent ? Infinity : 0, repeatDelay: 2 }}
                >
                  {isCompleted ? (
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  ) : (
                    stepNumber
                  )}
                </motion.div>
                <span className={`text-xs font-medium uppercase tracking-wider hidden sm:block ${canNavigate ? 'hover:underline' : ''}`}>
                  {stepLabel}
                </span>
              </motion.div>
            );
          })}
        </div>
        
        <AnimatePresence>
          {showStepWarning && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="mt-3 text-center"
            >
              <span role="alert" className="inline-flex items-center gap-2 px-4 py-2 bg-amber-50 text-amber-700 text-sm rounded-full border border-amber-200">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                {showStepWarning}
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <Card className={`shadow-[0_18px_55px_rgba(78,32,105,0.12)] border-0 ring-1 ring-[#D9D0DF] rounded-2xl overflow-hidden ${assistedMode ? "quote-wizard__card" : ""}`}>
        <CardHeader className={`bg-[#FBF9F6] border-b pb-6 relative ${assistedMode ? "quote-wizard__header" : ""}`}>
          {onCancel && (
            <Button 
              type="button"
              variant="ghost" 
              size="icon" 
              onClick={onCancel}
              className="absolute right-4 top-4"
              data-testid="button-close-wizard"
            >
              <X className="h-5 w-5" />
            </Button>
          )}
          <CardTitle className={`text-2xl text-center text-[#24152E] ${onCancel ? "px-10" : ""} ${assistedMode ? "quote-wizard__title" : ""}`}>{t('quote.title')}</CardTitle>
          <CardDescription className="text-center text-[#6D6075]">
            {t('quote.stepOf', { current: step, total: totalSteps })}
          </CardDescription>
        </CardHeader>
        
        <CardContent className={`quote-wizard__body min-w-0 ${assistedMode ? "p-3 sm:p-4" : "p-4 sm:p-8"}`}>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(handleFormSubmit, errors => {
              setShowStepWarning(quoteValidationMessages(errors, isSpanish).join(" "));
              const invalidStep = stepOrder.indexOf(quoteValidationStep(Object.keys(errors)[0]) as StepType);
              if (invalidStep >= 0) setStep(invalidStep + 1);
            })} className={assistedMode ? "space-y-4" : "space-y-8"}>
              {persistenceError && (
                <div
                  className="mb-6 flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between"
                  role="alert"
                  data-testid="alert-quote-save-error"
                >
                  <div>
                    <p>{persistenceError.message}</p>
                    {coverageFailureCode && <Button type="button" size="sm" variant="outline" onClick={()=>setCoverageRecoveryOpen(true)}>{isSpanish?"Ver área de servicio":"View service area"}</Button>}
                    {coverageFailureCode === "COVERAGE_OUTSIDE" && <CoverageCommercialContact isSpanish={isSpanish} />}
                    {persistenceError.reference && (
                      <p className="mt-1 text-xs">
                        {isSpanish ? "Referencia de soporte" : "Support reference"}: {persistenceError.reference}
                      </p>
                    )}
                  </div>
                  {persistenceError.code === "STORAGE_MEASUREMENTS_UNAVAILABLE" && moveOutSizeOptedIn &&
                    (!isBranchTransfer || storageContractStatus !== "existing") && (
                    <Button type="button" variant="outline" onClick={() => {
                      retireExistingMeasurements();
                      setPersistenceError(null);
                    }}>{isSpanish ? "Continuar sin medidas de origen" : "Continue without origin measurements"}</Button>
                  )}
                  {persistenceError.retryable && (
                    <Button type="button" variant="outline" size="sm" disabled={retryingMeasurements || isAdvancingStep} onClick={() => retryAvailability(true)}>
                      {isSpanish ? "Reintentar" : "Try again"}
                    </Button>
                  )}
                </div>
              )}
              <AnimatePresence mode="wait">
                {currentStepType === 'details' && (
                  <motion.div
                    key="details"
                    data-assisted-compact-step={assistedMode ? "details" : undefined}
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    className="space-y-6"
                  >
                    <div className="rounded-lg border border-[#4E2069]/20 bg-[#4E2069]/5 px-4 py-3 text-sm text-slate-700">
                      {policyState === "loading"
                        ? (isSpanish ? "Verificando cobertura disponible…" : "Checking available coverage…")
                        : policyState === "error"
                          ? (isSpanish
                            ? "No pudimos consultar la cobertura. Reintenta antes de continuar."
                            : "We couldn't check coverage. Try again before continuing.")
                            : !servicePolicy?.branchMovesEnabled && !servicePolicy?.generalMovesEnabled
                              ? (isSpanish
                                ? "El servicio no está disponible temporalmente. Vuelve a intentarlo más tarde."
                                : "Service is temporarily unavailable. Please try again later.")
                            : servicePolicy?.generalMovesEnabled
                            ? (isSpanish
                              ? "Escribe una dirección o busca una sucursal por nombre, por ejemplo: U-Storage Polanco. Las sucursales oficiales se identifican en los resultados."
                              : "Enter an address or search for a branch by name, for example: U-Storage Polanco. Official branches are identified in the results.")
                            : (isSpanish
                              ? "Escribe una dirección o sucursal, por ejemplo: U-Storage Polanco. El origen o destino debe ser una sucursal oficial."
                              : "Enter an address or branch, for example: U-Storage Polanco. The origin or destination must be an official branch.")}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <FormField
                        control={form.control}
                        name="fromAddress"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-base font-semibold flex items-center gap-2">
                              <UsgIcon name="pin" size={19} className="text-[#FF6C00]" /> {t('quote.form.from')}
                            </FormLabel>
                            <FormControl>
                              <AddressAutocomplete 
                                value={field.value}
                                coverageEndpoint="from"
                                nearbyLocation={!selectedBranches.to ? toLocation : null}
                                contextPlaceId={selectedBranches.to?.googlePlaceId || destinationPlaceId}
                                contextBranchId={selectedBranches.to?.id}
                                contextAddress={form.getValues("toAddress")}
                                allowBranchSelection={Boolean(servicePolicy?.branchMovesEnabled && servicePolicy?.outOfStorageEnabled)}
                                selectedBranch={selectedBranches.from}
                                disabled={Boolean(selectedBranches.from) || addressValidating}
                                onChange={(v, placeId) => {
                                  field.onChange(v);
                                  setOriginPlaceId(placeId);
                                  form.clearErrors("fromAddress");
                                  setCoverageFailureCode(undefined);
                                  setCoverageEvidence(null);
                                  if (!placeId) setFromLocation(null);
                                  setAddressValidationError(null);
                                }}
                                onLocationSelect={setFromLocation}
                                onBranchSelect={(branch) => {
                                  if (branch.id !== selectedBranches.from?.id) retireOriginMeasurements();
                                  setFromLocation(null);
                                  setOriginPlaceId(branch.googlePlaceId);
                                  setSelectedBranches((current) => ({ ...current, from: branch }));
                                  setEligibilitySelection((current) => ({ ...current, fromBranchId: branch.id }));
                                }}
                                onClearSelection={() => {
                                  retireOriginMeasurements();
                                  setSelectedBranches((current) => ({ ...current, from: null }));
                                  setEligibilitySelection((current) => ({ ...current, fromBranchId: null }));
                                  setFromLocation(null);
                                  setOriginPlaceId(undefined);
                                  field.onChange("");
                                }}
                                placeholder="e.g. Av. Paseo de la Reforma 505, CDMX"
                                className="h-12 text-lg bg-slate-50"
                                data-testid="input-quote-from-address"
                              />
                            </FormControl>
                            <FormMessage />
                            <p className={addressSelectionAttempted && !selectedBranches.from && !originPlaceId ? "text-sm text-destructive" : "text-xs text-muted-foreground"}
                              data-testid="from-address-selection" aria-live="polite">
                              {selectedBranches.from || originPlaceId
                                ? (isSpanish ? "Ubicación seleccionada." : "Location selected.")
                                : (isSpanish ? "Selecciona una sugerencia de Google o una sucursal oficial; escribir no confirma la ubicación."
                                  : "Select a Google suggestion or an official branch; typing does not confirm the location.")}
                            </p>
                          </FormItem>
                        )}
                      />
                      
                      <FormField
                        control={form.control}
                        name="toAddress"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-base font-semibold flex items-center gap-2">
                              <UsgIcon name="route" size={19} className="text-[#4E2069]" /> {t('quote.form.to')}
                            </FormLabel>
                            <FormControl>
                              <AddressAutocomplete 
                                value={field.value}
                                coverageEndpoint="to"
                                nearbyLocation={!selectedBranches.from ? fromLocation : null}
                                contextPlaceId={selectedBranches.from?.googlePlaceId || originPlaceId}
                                contextBranchId={selectedBranches.from?.id}
                                contextAddress={form.getValues("fromAddress")}
                                allowBranchSelection={Boolean(servicePolicy?.branchMovesEnabled && servicePolicy?.intoStorageEnabled)}
                                selectedBranch={selectedBranches.to}
                                disabled={Boolean(selectedBranches.to) || addressValidating}
                                onChange={(v, placeId) => {
                                  field.onChange(v);
                                  setDestinationPlaceId(placeId);
                                  form.clearErrors("toAddress");
                                  setCoverageFailureCode(undefined);
                                  setCoverageEvidence(null);
                                  if (!placeId) setToLocation(null);
                                  setAddressValidationError(null);
                                }}
                                onLocationSelect={setToLocation}
                                onBranchSelect={(branch) => {
                                  if (branch.id !== selectedBranches.to?.id) retireDestinationMeasurements();
                                  setToLocation(null);
                                  setDestinationPlaceId(branch.googlePlaceId);
                                  setSelectedBranches((current) => ({ ...current, to: branch }));
                                  setEligibilitySelection((current) => ({ ...current, toBranchId: branch.id }));
                                }}
                                onClearSelection={() => {
                                  retireDestinationMeasurements();
                                  setSelectedBranches((current) => ({ ...current, to: null }));
                                  setEligibilitySelection((current) => ({ ...current, toBranchId: null }));
                                  setToLocation(null);
                                  setDestinationPlaceId(undefined);
                                  field.onChange("");
                                }}
                                placeholder={isSpanish ? "Ej: U-Storage Roma" : "e.g. U-Storage Roma"}
                                className="h-12 text-lg bg-slate-50"
                                data-testid="input-quote-to-address"
                              />
                            </FormControl>
                            <FormMessage />
                            <p className={addressSelectionAttempted && !selectedBranches.to && !destinationPlaceId ? "text-sm text-destructive" : "text-xs text-muted-foreground"}
                              data-testid="to-address-selection" aria-live="polite">
                              {selectedBranches.to || destinationPlaceId
                                ? (isSpanish ? "Ubicación seleccionada." : "Location selected.")
                                : (isSpanish ? "Selecciona una sugerencia de Google o una sucursal oficial; escribir no confirma la ubicación."
                                  : "Select a Google suggestion or an official branch; typing does not confirm the location.")}
                            </p>
                          </FormItem>
                        )}
                      />
                    </div>

                    {addressValidationError && (
                      <div
                        className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
                        data-testid="alert-storage-address-error"
                      >
                        {addressValidationError.message ? (
                          <div className="flex items-center justify-between gap-3">
                            <p>{addressValidationError.message}</p>
                            {addressValidationError.retryable && (
                              <Button type="button" variant="outline" size="sm" onClick={() => retryAvailability()}>
                                {isSpanish ? "Reintentar" : "Try again"}
                              </Button>
                            )}
                          </div>
                        ) : addressValidationError.retryable ? (
                          <div className="flex items-center justify-between gap-3">
                          <p>
                            {isSpanish
                              ? "No pudimos verificar tus direcciones en este momento. Por favor intenta de nuevo."
                              : "We couldn't verify your addresses right now. Please try again."}
                          </p>
                           <Button type="button" variant="outline" size="sm" onClick={() => retryAvailability()}>
                            {isSpanish ? "Reintentar" : "Try again"}
                          </Button>
                          </div>
                        ) : (
                          <>
                            <p className="font-semibold mb-1">
                              {isSpanish
                                ? "Selecciona una sucursal U-Storage oficial"
                                : "Select an official U-Storage branch"}
                            </p>
                            <p>
                              {isSpanish
                                ? "Servicios exclusivos hacia y desde bodegas de U-Storage."
                                : "During launch, your origin or destination must be a verified branch."}
                            </p>
                          </>
                        )}
                        {coverageFailureCode && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setCoverageRecoveryOpen(true)}>
                          {isSpanish ? "Ver área de servicio" : "View service area"}
                        </Button>}
                        {coverageFailureCode === "COVERAGE_OUTSIDE" && <CoverageCommercialContact isSpanish={isSpanish} />}
                        {addressValidationError.nearestName && (
                          <p className="mt-2 text-destructive">
                            {isSpanish ? "Sucursal más cercana: " : "Nearest location: "}
                            <span className="font-medium">
                              {addressValidationError.nearestName}
                              {addressValidationError.nearestRegion ? ` (${addressValidationError.nearestRegion})` : ""}
                            </span>
                            {typeof addressValidationError.nearestDistanceKm === "number" &&
                              ` — ${storageAreaFormatter.format(addressValidationError.nearestDistanceKm)} km`}
                          </p>
                        )}
                      </div>
                    )}

                    <MoveDatePreferences
                      onTimezoneChange={setCalendarTimezone}
                      originAddress={form.watch("fromAddress")}
                      originPlaceId={selectedBranches.from?.googlePlaceId || originPlaceId}
                      originBranchId={selectedBranches.from?.id}
                      verifiedOriginCity={verifiedOriginCity}
                      availabilityStart={form.watch("availabilityStart")}
                      allowPastDates={assistedMode && historicalCatchup.enabled}
                      availabilityEnd={form.watch("availabilityEnd")}
                      preferredDates={form.watch("preferredDates")}
                      blockedDates={form.watch("blockedDates") ?? []}
                      onAvailabilityStartChange={(value) => {
                        form.setValue("availabilityStart", value, { shouldDirty: true, shouldValidate: true });
                      }}
                      onAvailabilityEndChange={(value) => {
                        form.setValue("availabilityEnd", value, { shouldDirty: true, shouldValidate: true });
                      }}
                      onPreferredDatesChange={(dates) => {
                        form.setValue("preferredDates", dates, { shouldDirty: true, shouldValidate: true });
                      }}
                      onBlockedDatesChange={(dates) => {
                        form.setValue("blockedDates", dates, { shouldDirty: true, shouldValidate: true });
                      }}
                      isSpanish={isSpanish}
                      primaryColor={primaryColor}
                      error={form.formState.errors.availabilityStart?.message || form.formState.errors.availabilityEnd?.message ||
                        form.formState.errors.preferredDates?.message || form.formState.errors.blockedDates?.message}
                    />
                  </motion.div>
                )}

                {currentStepType === 'contact' && (
                  <motion.div
                    key="contact"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    className="space-y-6"
                  >
                    <div className="text-center mb-6">
                      <h3 className="text-xl font-bold mb-2" style={{ color: primaryColor }}>
                        {isSpanish ? "¿Cómo te contactamos?" : "How can we reach you?"}
                      </h3>
                      <p className="text-slate-500">
                        {isSpanish 
                          ? "Ingresa tu nombre y correo electrónico o número de teléfono" 
                          : "Enter your name and email or phone number"}
                      </p>
                    </div>

                    <FormField
                      control={form.control}
                      name="contactName"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-base font-semibold flex items-center gap-2">
                            <User className="w-4 h-4" style={{ color: primaryColor }} /> {isSpanish ? "Nombre" : "Name"} *
                          </FormLabel>
                          <FormControl>
                            <Input 
                              placeholder={isSpanish ? "Tu nombre completo" : "Your full name"}
                              autoComplete="name"
                              className="h-12 text-lg bg-slate-50" 
                              {...field} 
                              data-testid="input-contact-name"
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <FormField
                        control={form.control}
                        name="contactEmail"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-base font-semibold flex items-center gap-2">
                              <Mail className="w-4 h-4" style={{ color: secondaryColor }} /> {isSpanish ? "Correo electrónico" : "Email"}
                            </FormLabel>
                            <FormControl>
                              <Input 
                                type="email"
                                inputMode="email"
                                autoComplete="email"
                                autoCapitalize="none"
                                spellCheck={false}
                                placeholder="tu@correo.com"
                                className="h-12 text-lg bg-slate-50" 
                                {...field} 
                                data-testid="input-contact-email"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="contactPhone"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-base font-semibold flex items-center gap-2">
                              <Phone className="w-4 h-4" style={{ color: primaryColor }} /> {isSpanish ? "Teléfono" : "Phone"}
                            </FormLabel>
                            <FormControl>
                              <Input 
                                type="tel"
                                inputMode="tel"
                                autoComplete="tel"
                                placeholder="+52 55 1234 5678"
                                className="h-12 text-lg bg-slate-50" 
                                {...field} 
                                data-testid="input-contact-phone"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>

                    <p className="text-sm text-center text-slate-400">
                      {isSpanish 
                        ? "* Puedes ingresar correo, teléfono o ambos" 
                        : "* You can enter email, phone, or both"}
                    </p>
                  </motion.div>
                )}

                {currentStepType === 'inventory' && (
                  <motion.div
                    key="inventory"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    className="w-full"
                  >
                    {/* Full width on desktop, stacked on mobile for better usability */}
                    <div className="quote-inventory-layout">
                      {/* Visual Inventory Picker - full width on mobile, 60% on desktop */}
                      <div className="quote-inventory-catalog min-w-0 bg-white rounded-xl border border-slate-200 p-3 sm:p-4 overflow-hidden">
                        {!inventoryEligible && <p role="status" data-testid="inventory-estimate-required" className="mb-3 text-sm">{inventoryEstimateCopy[isSpanish ? "es" : "en"]}</p>}
                        <Suspense fallback={<p role="status">{isSpanish ? "Cargando inventario…" : "Loading inventory…"}</p>}><VisualInventoryPicker
                          items={inventoryItems}
                          onItemsChange={setInventoryItems}
                        /></Suspense>
                      </div>
                      
                      {/* Clara Chat - full width on mobile, 40% on desktop */}
                      <div className="quote-inventory-conversation min-w-0">
                        <div className="flex items-center gap-2 mb-2">
                          <MessageCircle className="w-5 h-5" style={{ color: primaryColor }} />
                          <h3 className="text-lg font-semibold" style={{ color: primaryColor }}>
                            {isSpanish ? "Habla con Clara" : "Chat with Clara"}
                          </h3>
                        </div>
                        <Suspense fallback={<p role="status">{isSpanish ? "Cargando Clara…" : "Loading Clara…"}</p>}><InventoryChat
                          ancillarySelection={{ ids: form.watch("addOnIds") || [], quantities: normalizedAddOnQuantities, revision: ancillaryRevision.current }}
                          estimatedCurrency={estimatedCost?.currency || initialDraftData?.estimatedCurrency || "MXN"}
                          onAncillaryChanges={(changes, before, catalog) => {
                            const next = applyClaraAncillaryChanges({
                              ids: form.getValues("addOnIds") || [], quantities: addOnQuantities, revision: ancillaryRevision.current,
                            }, before, changes);
                            ++ancillaryRevision.current;
                            form.setValue("addOnIds", next.ids, { shouldDirty: true });
                            setAddOnQuantities(next.quantities);
                            setAncillaryLabels(previous => ({ ...previous, ...Object.fromEntries(catalog.map(item => [item.id, { name: item.name, nameEs: item.nameEs }])) }));
                            for (const flag of ["needsInsurance", "needsBox", "needsPacking", "needsUnpacking"] as const) {
                              // Unknown retained selections keep their exact IDs; never guess aliases by name.
                              const known = [...restorationAncillaryCatalog, ...catalog];
                              form.setValue(flag, known.some(item => item.legacyFlag === flag && next.ids.includes(item.id)), { shouldDirty: true });
                            }
                          }}
                          onComplete={(items) => {
                            setInventoryItems(items);
                          }} 
                          onItemsChange={(items) => setInventoryItems(items)}
                          externalItems={inventoryItems}
                          originCity={form.getValues('fromAddress')}
                          originCountry="MX"
                        /></Suspense>
                      </div>
                    </div>
                  </motion.div>
                )}

                {currentStepType === 'services' && (
                  <motion.div
                    key="services"
                    data-assisted-compact-step={assistedMode ? "services" : undefined}
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    className="space-y-6"
                  >
                    {storageRecError && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                      <p>{storageRecError}</p>
                      <Button type="button" variant="outline" className="mt-2" onClick={() => { setStorageRecFetchedFor(null); setStorageAvailabilityRetry(value => value + 1); }}>{isSpanish ? "Reintentar" : "Retry"}</Button>
                    </div>}
                    {storageRec?.moveType === 'out_of_storage' ? (
                      <div className="rounded-xl border-2 border-[#4E2069] bg-[#F7F1FA] p-5" data-testid="storage-move-out">
                        <h2 className="text-lg font-bold text-[#351d3d]">{assistedMode ? (isSpanish ? 'Traslado desde la bodega del cliente' : "Moving out of the customer's storage unit") : (isSpanish ? 'Traslado desde tu bodega' : 'Moving out of your storage unit')}</h2>
                        <p className="mt-2 text-sm text-slate-700">{assistedMode
                          ? (isSpanish ? 'El origen del cliente es una sucursal U-Storage aprobada. Coordina la salida de sus pertenencias; no necesita rentar otra bodega.' : "The customer's origin is an approved U-Storage branch. Coordinate the move out of their unit; they do not need to rent another one.")
                          : isSpanish
                          ? 'Tu origen es una sucursal U-Storage aprobada. Coordinaremos la salida de tus pertenencias; no necesitas rentar otra bodega.'
                          : 'Your origin is an approved U-Storage branch. We will coordinate the move out of your unit; you do not need to rent another one.'}</p>
                        <Badge className="mt-3 bg-[#4E2069]">{isSpanish ? 'Bodega existente' : 'Existing unit'}</Badge>
                        <div className="mt-4">
                          {!moveOutMeasurementsAvailable && moveOutSizeOptedIn && <p role="alert" className="mb-3 text-sm text-red-800">{isSpanish
                            ? "Estas medidas aún no se pueden guardar. Se mantienen aquí, pero el guardado se rechazará. Reintenta después de habilitar el registro o elige continuar sin este dato."
                            : "These measurements cannot be saved yet. They remain here, but saving will be rejected. Retry after recording is enabled or choose to continue without this information."}</p>}
                          {moveOutMeasurementsAvailable || moveOutSizeOptedIn ? <OptionalMoveOutStorageSize
                            referenceScope={storageRec?.branch?.id}
                            isSpanish={isSpanish} assistedMode={assistedMode} optedIn={moveOutSizeOptedIn}
                            onOptInChange={value => {
                              setMoveOutSizeOptedIn(value);
                               if (!value) { setOriginArea(""); setOriginHeight(""); }
                            }}
                             area={originArea} height={originHeight}
                             onChange={(area, height) => { setOriginArea(area); setOriginHeight(height); }}
                            inventoryVolume={currentInventoryVolume}
                            options={originReportedSizes.options}
                            loading={originReportedSizes.loading}
                            failed={originReportedSizes.failed}
                            onRetry={originReportedSizes.retry}
                          /> : <p className="text-sm text-slate-600">{isSpanish
                            ? "El registro opcional del tamaño aún no está habilitado. Puedes continuar; elegiremos el camión según tu inventario."
                            : "Optional size recording is not enabled yet. You can continue; your inventory will guide truck selection."}</p>}
                        </div>
                      </div>
                    ) : storageRec?.moveType === 'into_storage' ? (
                      <div className="space-y-4">
                        <div>
                          <h2 className="text-lg font-bold" style={{ color: primaryColor }}>{assistedMode ? (isSpanish ? '¿El cliente ya cuenta con una bodega?' : 'Does the customer already have a storage unit?') : (isSpanish ? '¿Ya tienes contrato en esta sucursal?' : 'Do you already have a contract at this branch?')}</h2>
                          <p className="mt-1 text-sm text-slate-600">{storageRec.branch.name}</p>
                        </div>
                        <RadioGroup value={storageContractStatus || undefined} onValueChange={async (value) => {
                          const status = value as 'existing' | 'needs_unit';
                          setStorageContractStatus(status);
                          setStorageDecision(status === 'existing' ? 'declined' : null);
                          setSelectedStorageOption(null);
                          setExistingArea("");
                          setExistingHeight("");
                          setShowStepWarning(null);
                          form.setValue('storage', status === 'existing' ? 'none' : 'need');
                          if (partialQuoteId) await savePartialQuote({
                            storageContractStatus: status,
                            storageRentalIntent: status === 'needs_unit' ? null : 'no_reservation',
                            storageAccepted: status === 'needs_unit' ? null : false,
                            storageSelectedUnitSnapshot: null,
                            storageSelectedUnitCode: null,
                            storageExistingAreaM2: null, storageExistingHeightM: null,
                          });
                        }} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <label htmlFor="storage-contract-needs-unit" className="[&:has([data-state=checked])>div]:border-primary cursor-pointer">
                              <RadioGroupItem id="storage-contract-needs-unit" value="needs_unit" className="sr-only" />
                              <div className="rounded-lg border-2 border-slate-200 p-4 hover:border-primary/50"><div className="font-semibold">{assistedMode ? (isSpanish ? 'No, el cliente necesita una bodega' : 'No, the customer needs a storage unit') : (isSpanish ? 'Necesito una bodega U-Storage' : 'I need a U-Storage unit')}</div><p className="mt-1 text-xs text-muted-foreground">{isSpanish ? 'Consulta opciones disponibles.' : 'See currently available options.'}</p></div>
                          </label>
                          <label htmlFor="storage-contract-existing" className="[&:has([data-state=checked])>div]:border-primary cursor-pointer">
                              <RadioGroupItem id="storage-contract-existing" value="existing" className="sr-only" />
                              <div className="rounded-lg border-2 border-slate-200 p-4 hover:border-primary/50"><div className="font-semibold">{assistedMode ? (isSpanish ? 'Sí, el cliente ya cuenta con una bodega' : 'Yes, the customer already has a storage unit') : (isSpanish ? 'Ya tengo una bodega' : 'I already have a storage unit')}</div><p className="mt-1 text-xs text-muted-foreground">{assistedMode ? (isSpanish ? 'Captura su área y altura estimada.' : 'Enter its area and estimated height.') : (isSpanish ? 'Indica el área y la altura estimada de tu bodega.' : 'Enter your unit’s area and estimated height.')}</p></div>
                          </label>
                        </RadioGroup>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-slate-200 p-4 text-sm text-slate-600">
                        {storageRecLoading
                          ? (assistedMode ? (isSpanish ? 'Verificando la sucursal para la mudanza del cliente…' : "Checking the branch for the customer's move…") : (isSpanish ? 'Verificando la relación de tu mudanza con una sucursal U-Storage…' : 'Checking how your move relates to a U-Storage branch…'))
                          : (isSpanish ? 'No hay una sucursal verificada para este traslado. Revisa la selección en Detalles.' : 'No branch is verified for this move. Check the selection in Details.')}
                      </div>
                    )}

                    {isBranchTransfer && (
                      <section className="space-y-4 rounded-xl border-2 border-[#4E2069]/20 bg-[#F7F1FA]/50 p-4" data-testid="storage-transfer-endpoints">
                        <div>
                          <h2 className="text-lg font-bold text-[#351d3d]">{isSpanish ? "Traslado entre bodegas U-Storage" : "Transfer between U-Storage branches"}</h2>
                          <p className="mt-1 text-sm text-slate-600">{isSpanish
                            ? "La bodega de origen y la de destino son independientes. Puedes indicar opcionalmente el tamaño del origen."
                            : "Origin and destination units are independent. Origin size information is optional."}</p>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="rounded-lg border border-[#d9c4bd] bg-white/70 p-3">
                            <p className="text-xs font-semibold uppercase tracking-wide text-[#644f59]">{isSpanish ? "Origen" : "Origin"}</p>
                            <p className="mt-1 font-semibold text-[#351d3d]">{selectedBranches.from?.brand} · {selectedBranches.from?.name}</p>
                            <p className="mt-1 text-sm text-slate-600">{selectedBranches.from?.address}</p>
                          </div>
                          <div className="rounded-lg border border-[#d9c4bd] bg-white/70 p-3">
                            <p className="text-xs font-semibold uppercase tracking-wide text-[#644f59]">{isSpanish ? "Destino" : "Destination"}</p>
                            <p className="mt-1 font-semibold text-[#351d3d]">{selectedBranches.to?.brand} · {selectedBranches.to?.name}</p>
                            <p className="mt-1 text-sm text-slate-600">{selectedBranches.to?.address}</p>
                          </div>
                        </div>
                        <OptionalMoveOutStorageSize
                          referenceScope={selectedBranches.from?.id}
                          isSpanish={isSpanish} assistedMode={assistedMode} optedIn={moveOutSizeOptedIn}
                          onOptInChange={value => {
                            setMoveOutSizeOptedIn(value);
                            if (!value) { setOriginArea(""); setOriginHeight(""); }
                          }}
                          area={originArea} height={originHeight}
                          onChange={(area, height) => { setOriginArea(area); setOriginHeight(height); }}
                          inventoryVolume={currentInventoryVolume}
                          options={originReportedSizes.options}
                          loading={originReportedSizes.loading}
                          failed={originReportedSizes.failed}
                          onRetry={originReportedSizes.retry}
                        />
                      </section>
                    )}

                    {existingDestinationActive && !moveOutMeasurementsAvailable && (
                      <p role="status" className="text-sm text-amber-800">
                        {isSpanish
                          ? "El guardado de medidas de bodega aún no está habilitado. Las medidas ingresadas no se guardarán; el sistema rechazará el intento de guardarlas."
                          : "Saving existing-bodega measurements is not enabled yet. Entered measurements will not be saved; the system will reject attempts to save them."}
                      </p>
                    )}
                    {existingDestinationActive && <ExistingStorageAssessment assistedMode={assistedMode} isSpanish={isSpanish} area={existingArea} height={existingHeight} volume={currentInventoryVolume}
                      referenceScope={storageRec?.branch?.id}
                      options={reportedSizes.options} loading={reportedSizes.loading} failed={reportedSizes.failed}
                      onChange={(area, height) => { setExistingArea(area); setExistingHeight(height); }}
                      onRetry={reportedSizes.retry} />}

                    {isBranchTransfer && <TransferSizeComparison
                      isSpanish={isSpanish}
                      originArea={moveOutSizeOptedIn ? positiveStorageMeasurement(originArea) : null}
                      originHeight={moveOutSizeOptedIn ? positiveStorageMeasurement(originHeight) : null}
                      destinationArea={storageContractStatus === "existing"
                        ? positiveStorageMeasurement(existingArea)
                        : positiveStorageMeasurement(selectedStorageOption?.usableSizeM2)}
                      destinationHeight={storageContractStatus === "existing"
                        ? positiveStorageMeasurement(existingHeight)
                        : positiveStorageMeasurement(selectedStorageOption?.heightM ??
                          (Number(selectedStorageOption?.capacityM3) > 0 && Number(selectedStorageOption?.usableSizeM2) > 0
                            ? Number(selectedStorageOption.capacityM3) / Number(selectedStorageOption.usableSizeM2) : null))}
                    />}

                    {storageRec?.moveType === 'into_storage' && storageContractStatus === 'needs_unit' && (
                      <div className="space-y-4 rounded-xl border-2 border-[#FF6C00] bg-[#FFF1E6] p-5" data-testid="storage-availability-options">
                        <div>
                          <h3 className="font-bold text-slate-900">{assistedMode ? (isSpanish ? 'Opciones disponibles en la sucursal del cliente' : "Available options at the customer's branch") : (isSpanish ? 'Opciones disponibles en tu sucursal' : 'Available options at your branch')}</h3>
                          {storageRec.suggestedTier && <p className="mt-1 text-sm text-slate-700">{assistedMode
                            ? (isSpanish ? `Recomendación por el inventario del cliente: ${storageRec.suggestedTier.labelEs} (${storageAreaFormatter.format(storageRec.suggestedTier.m2)} m²)` : `Recommended from the customer's inventory: ${storageRec.suggestedTier.labelEn} (${storageAreaFormatter.format(storageRec.suggestedTier.m2)} m²)`)
                            : isSpanish
                            ? `Recomendación por tu inventario: ${storageRec.suggestedTier.labelEs} (${storageAreaFormatter.format(storageRec.suggestedTier.m2)} m²)`
                            : `Recommended from your inventory: ${storageRec.suggestedTier.labelEn} (${storageAreaFormatter.format(storageRec.suggestedTier.m2)} m²)`}</p>}
                        </div>
                        {storageAvailability?.checkedAt && <p className="flex items-center gap-1 text-xs text-slate-600"><Clock className="h-3.5 w-3.5" />{isSpanish ? 'Consultado' : 'Checked'} {new Date(storageAvailability.checkedAt).toLocaleString(isSpanish ? 'es-MX' : 'en-US')}</p>}
                        {storageAvailability?.status !== 'available' ? (
                          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                            <p>{storageAvailability?.status === 'wrong_branch'
                              ? (isSpanish ? 'La información recibida no corresponde a esta sucursal.' : 'The availability response did not match this branch.')
                              : storageAvailability?.status === 'no_availability'
                                ? (isSpanish ? 'No hay unidades disponibles en este momento.' : 'No units are currently available.')
                                : (isSpanish ? 'No pudimos consultar disponibilidad ahora.' : 'We could not check availability right now.')}</p>
                            <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => { setStorageRecFetchedFor(null); setStorageAvailability(null); setStorageAvailabilityRetry((value) => value + 1); }}>
                              <RefreshCw className="mr-2 h-3.5 w-3.5" />{isSpanish ? 'Intentar de nuevo' : 'Try again'}
                            </Button>
                            <p className="mt-3 text-xs">{isSpanish ? 'Tu cotización puede continuar sin seleccionar una unidad.' : 'Your quote can continue without selecting a unit.'}</p>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {(storageAvailability.options || []).length > 0
                              && (storageAvailability.options || []).every((option: any) => option.fit === 'too_small')
                              && <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                                <p>{isSpanish
                                  ? 'Las opciones disponibles en esta sucursal son menores que el espacio estimado para todo tu inventario. Puedes elegir una, pero es posible que necesites reducir lo que guardarás o contratar espacio adicional.'
                                  : 'The available options at this branch are smaller than the estimated space for all your inventory. You may choose one, but you may need to store fewer items or rent additional space.'}</p>
                              </div>}
                            <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                              {(storageAvailability.options || []).map((option: any, index: number) => {
                              const selected = selectedStorageOption?.code === option.code;
                              const characteristics = Array.isArray(option.characteristics) ? option.characteristics : [];
                              const price = option.priceMxn != null ? Number(option.priceMxn) : null;
                              const fitWarning = option.fit === 'too_small';
                              const isLarger = option.fit === 'larger';
                              return <button type="button" key={option.code || index} aria-pressed={selected} aria-label={`${isSpanish ? 'Seleccionar bodega de' : 'Select'} ${storageAreaFormatter.format(option.usableSizeM2)} m²`} onClick={async () => {
                                setSelectedStorageOption(option);
                                setStorageDecision('accepted');
                                if (partialQuoteId) await savePartialQuote({ storageRentalIntent: 'reserve', storageAccepted: true, storageSelectedUnitCode: option.code, storageSelectedUnitSnapshot: option, storageReservationStatus: 'not_started', storageSizeM2: option.usableSizeM2 });
                              }} className={`group relative min-h-[326px] overflow-hidden rounded-[3px] border-2 bg-white text-left shadow-[0_2px_0_rgba(36,21,46,0.04)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_12px_24px_rgba(78,32,105,0.14)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#FF6C00]/35 ${selected ? 'border-[#4E2069] shadow-[0_0_0_3px_#FF6C00,0_12px_24px_rgba(78,32,105,0.16)]' : option.recommended ? 'border-[#91bec8]' : 'border-[#b7d2d7]'}`} data-testid={`storage-option-${option.code || index}`}>
                                <div className={`flex h-8 items-center justify-end px-3 text-[11px] font-bold italic tracking-wide text-[#334b52] ${option.recommended ? 'bg-[#98c4cd]' : 'bg-[#d5e3e3]'}`}>
                                  {option.recommended ? (isSpanish ? 'Bodega recomendada' : 'Recommended unit') : (isSpanish ? 'Bodega' : 'Storage unit')}
                                </div>
                                <div className="flex min-h-[294px] flex-col p-5">
                                  <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] gap-4">
                                    <div>
                                      <p className="text-[18px] font-extrabold leading-tight text-[#4E2069]">{isSpanish ? 'Tamaño' : 'Size'}</p>
                                      <p className="mt-2 text-[17px] font-extrabold tracking-tight text-[#24212a]">{storageAreaFormatter.format(option.usableSizeM2)} m²</p>
                                      <p className="mt-1 text-xs font-bold text-[#24212a]">{option.dimensions || '—'}</p>
                                    </div>
                                    <div className="space-y-2 text-sm text-[#24212a]">
                                      <p><span className="font-extrabold text-[#4E2069]">{isSpanish ? 'Piso:' : 'Floor:'}</span> {option.floor || '—'}</p>
                                      <p><span className="font-extrabold text-[#4E2069]">{isSpanish ? 'Altura:' : 'Height:'}</span> {option.heightM != null ? `${storageAreaFormatter.format(option.heightM)} m` : '—'}</p>
                                      {option.capacityM3 != null && <p className="text-xs text-[#5b5360]"><span className="font-bold">{isSpanish ? 'Capacidad:' : 'Capacity:'}</span> {presentationNumberFormatter(isSpanish ? "es" : "en", { maximumFractionDigits: 1 }).format(option.capacityM3)} m³</p>}
                                    </div>
                                  </div>
                                  {characteristics.length > 0 && <div className="mt-4 flex flex-wrap gap-1.5">{characteristics.map((characteristic: string, characteristicIndex: number) => <span key={`${characteristic}-${characteristicIndex}`} className="rounded-sm bg-[#f0e9f2] px-2 py-1 text-[11px] font-semibold text-[#4E2069]">{characteristic}</span>)}</div>}
                                  <div className="mt-auto pt-5 text-center">
                                    {price != null && <p className="text-[20px] font-extrabold tracking-tight text-[#24212a]">${storageAreaFormatter.format(price)} <span className="text-xs font-bold">MXN/mes</span></p>}
                                    {option.promotion && <p className="mt-1 text-sm font-bold text-[#e56b21]">{option.promotion}</p>}
                                    {fitWarning && <p className="mt-3 flex items-start gap-1.5 rounded-sm bg-[#fff3df] px-2 py-1.5 text-left text-[11px] font-semibold leading-snug text-[#754815]"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{isSpanish ? 'Puede que no quepa todo tu inventario estimado.' : 'Your estimated inventory may not all fit.'}</p>}
                                    {isLarger && <p className="mt-3 rounded-sm bg-[#edf4fb] px-2 py-1.5 text-left text-[11px] font-semibold leading-snug text-[#28537a]">{isSpanish ? 'Tendrás espacio adicional; el precio puede ser mayor.' : 'You will have extra space; the price may be higher.'}</p>}
                                  </div>
                                  <div className={`mt-4 flex h-10 items-center justify-center text-sm font-extrabold transition-colors ${selected ? 'bg-[#4E2069] text-white' : 'bg-[#f47721] text-white group-hover:bg-[#df6414]'}`}>
                                    {selected ? (isSpanish ? 'Seleccionada' : 'Selected') : (isSpanish ? 'Seleccionar' : 'Select')}
                                  </div>
                                </div>
                              </button>;
                              })}
                            </div>
                          </div>
                        )}
                        <p className="text-sm text-slate-700">{isSpanish
                          ? "La selección es una preferencia para tu solicitud de mudanza, no una reserva ni garantía de disponibilidad. Después de enviar podrás intentar reservar por separado en U-Storage."
                          : "Selection is a preference for your moving request, not a reservation or guaranteed availability. After submitting, you can try to reserve separately at U-Storage."}</p>
                      </div>
                    )}

                    {storageRec?.moveType === 'out_of_storage' && (
                      <input type="hidden" value="ustorage" {...form.register('storage')} />
                    )}
                    {/* Show general-move choices only after branch verification has
                        completed and confirmed no U-Storage-specific journey applies. */}
                    {!storageRecLoading && !storageRec && (
                      <FormField
                        control={form.control}
                        name="storage"
                        render={({ field }) => (
                          <FormItem className="space-y-4">
                            <FormLabel className="text-lg font-bold" style={{ color: primaryColor }}>{t('quote.form.storage.question')}</FormLabel>
                            <FormControl>
                              <RadioGroup onValueChange={field.onChange} defaultValue={field.value} className="grid grid-cols-1 gap-4 md:grid-cols-2">
                              <FormItem>
                                <FormLabel className="[&:has([data-state=checked])>div]:border-primary [&:has([data-state=checked])>div]:bg-primary/5 cursor-pointer">
                                  <FormControl>
                                    <RadioGroupItem value="none" className="sr-only" />
                                  </FormControl>
                                  <div className="rounded-lg border-2 border-slate-200 p-4 hover:border-primary/50 transition-all">
                                    <div className="font-semibold text-slate-900">{t('quote.form.storage.options.none')}</div>
                                  </div>
                                </FormLabel>
                              </FormItem>

                              <FormItem>
                                <FormLabel className="[&:has([data-state=checked])>div]:border-primary [&:has([data-state=checked])>div]:bg-primary/5 cursor-pointer">
                                  <FormControl>
                                    <RadioGroupItem value="need" className="sr-only" />
                                  </FormControl>
                                  <div className="rounded-lg border-2 border-slate-200 p-4 hover:border-primary/50 transition-all">
                                    <div className="font-semibold text-slate-900">{t('quote.form.storage.options.need')}</div>
                                  </div>
                                </FormLabel>
                              </FormItem>

                              <FormItem>
                                <FormLabel className="[&:has([data-state=checked])>div]:border-primary [&:has([data-state=checked])>div]:bg-primary/5 cursor-pointer">
                                  <FormControl>
                                    <RadioGroupItem value="ustorage" className="sr-only" />
                                  </FormControl>
                                  <div className="rounded-lg border-2 border-slate-200 p-4 hover:border-primary/50 transition-all">
                                    <div className="font-semibold text-slate-900">{t('quote.form.storage.options.ustorage')}</div>
                                  </div>
                                </FormLabel>
                              </FormItem>

                              <FormItem>
                                <FormLabel className="[&:has([data-state=checked])>div]:border-primary [&:has([data-state=checked])>div]:bg-primary/5 cursor-pointer">
                                  <FormControl>
                                    <RadioGroupItem value="other" className="sr-only" />
                                  </FormControl>
                                  <div className="rounded-lg border-2 border-slate-200 p-4 hover:border-primary/50 transition-all">
                                    <div className="font-semibold text-slate-900">{t('quote.form.storage.options.other')}</div>
                                  </div>
                                </FormLabel>
                              </FormItem>
                            </RadioGroup>
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                    )}
                    />
                    )}

                    {storageRec && storageRec.moveType === ('legacy' as never) && (
                      <div
                        className="rounded-xl border-2 p-5 space-y-3"
                        style={{ borderColor: '#FF6C00', backgroundColor: '#FFF1E6' }}
                        data-testid="card-storage-recommendation"
                      >
                        <div className="flex items-start justify-between gap-3 flex-wrap">
                          <div>
                            <div className="font-bold text-slate-900 text-base" data-testid="text-storage-rec-title">
                              {storageRec.moveType === 'into_storage'
                                ? (isSpanish ? '¡Tu destino está cerca de una bodega U-Storage!' : 'Your destination is near a U-Storage branch!')
                                : (isSpanish ? '¡Tu origen está cerca de una bodega U-Storage!' : 'Your origin is near a U-Storage branch!')}
                            </div>
                            <p className="text-sm text-slate-600 mt-1">
                              {isSpanish
                                ? `Sucursal ${storageRec.branch.name}${storageRec.branch.region ? ` (${storageRec.branch.region})` : ''} a ${storageAreaFormatter.format(storageRec.distanceKm)} km`
                                : `${storageRec.branch.name} branch${storageRec.branch.region ? ` (${storageRec.branch.region})` : ''}, ${storageAreaFormatter.format(storageRec.distanceKm)} km away`}
                            </p>
                          </div>
                          {storageRec.branch.priceFromMxn && (
                            <div className="text-sm font-semibold text-[#FF6C00]" data-testid="text-storage-rec-price">
                              {isSpanish ? 'Desde' : 'From'} ${storageAreaFormatter.format(storageRec.branch.priceFromMxn)} MXN/mes
                            </div>
                          )}
                        </div>
                        {storageRec.suggestedTier && (
                          <p className="text-sm text-slate-700" data-testid="text-storage-rec-size">
                            {isSpanish
                              ? `Según tu inventario, te recomendamos una bodega: ${storageRec.suggestedTier.labelEs} — ${storageRec.suggestedTier.example}`
                              : `Based on your inventory, we recommend: ${storageRec.suggestedTier.labelEn} — ${storageRec.suggestedTier.example}`}
                          </p>
                        )}
                        {storageDecision !== 'accepted' ? (
                          <div className="flex gap-3 flex-wrap">
                            <Button
                              type="button"
                              style={{ backgroundColor: '#FF6C00', color: '#24152E' }}
                              className="hover:opacity-90"
                              data-testid="button-storage-accept"
                               onClick={async () => {
                                 const endpointSelection = storageRec.moveType === 'out_of_storage'
                                   ? { fromBranchId: storageRec.branch.id, toBranchId: null }
                                   : { fromBranchId: null, toBranchId: storageRec.branch.id };
                                 if (partialQuoteId) {
                                   const saved = await savePartialQuote({
                                     ...endpointSelection,
                                    storageBranchDistanceKm: storageRec.distanceKm,
                                    storageSizeLabel: storageRec.suggestedTier ? (isSpanish ? storageRec.suggestedTier.labelEs : storageRec.suggestedTier.labelEn) : undefined,
                                    storageSizeM2: storageRec.suggestedTier?.m2,
                                    storageAccepted: true,
                                  });
                                   if (!saved) return;
                                }
                                 const selectedBranch: UStorageBranch = {
                                   id: storageRec.branch.id,
                                   brand: storageRec.branch.brand,
                                   name: storageRec.branch.name,
                                   region: storageRec.branch.region,
                                   address: storageRec.branch.address,
                                   googlePlaceId: storageRec.branch.googlePlaceId,
                                   lat: storageRec.branch.lat,
                                   lng: storageRec.branch.lng,
                                   mapsUrl: storageRec.branch.mapsUrl || undefined,
                                 };
                                 setEligibilitySelection(endpointSelection);
                                 if (storageRec.moveType === "out_of_storage") {
                                   setSelectedBranches({ from: selectedBranch, to: null });
                                   form.setValue("fromAddress", selectedBranch.address);
                                 } else {
                                   setSelectedBranches({ from: null, to: selectedBranch });
                                   form.setValue("toAddress", selectedBranch.address);
                                 }
                                 setStorageDecision('accepted');
                                 form.setValue('storage', 'ustorage');
                              }}
                            >
                              {isSpanish ? 'Sí, me interesa la bodega' : 'Yes, I want the storage unit'}
                            </Button>
                            {storageDecision !== 'declined' && (
                              <Button
                                type="button"
                                variant="outline"
                                data-testid="button-storage-decline"
                                 onClick={async () => {
                                  if (partialQuoteId) {
                                     const saved = await savePartialQuote({
                                       ...eligibilitySelection,
                                      storageBranchDistanceKm: storageRec.distanceKm,
                                      storageAccepted: false,
                                    });
                                     if (!saved) return;
                                  }
                                   setStorageDecision('declined');
                                }}
                              >
                                {isSpanish ? 'No, gracias' : 'No, thanks'}
                              </Button>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-3 flex-wrap">
                            <span className="text-sm font-semibold text-success" data-testid="text-storage-accepted">
                              {isSpanish ? 'Bodega agregada a tu cotización' : 'Storage added to your quote'}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    <Separator className="my-8" />

                    <div className="space-y-4">
                      <h3 className="text-lg font-bold" style={{ color: primaryColor }}>{t('quote.form.addons.title')}</h3>
                      <AncillaryServicePicker
                        currency={estimatedCost?.currency || initialDraftData?.estimatedCurrency || "MXN"}
                        retainedLabels={ancillaryLabels}
                        ids={form.watch("addOnIds") || []}
                        quantities={addOnQuantities}
                        onQuantitiesChange={quantities => {
                          ++ancillaryRevision.current;
                          setAddOnQuantities(quantities);
                        }}
                        isSpanish={isSpanish}
                        onAvailabilityChange={setAncillaryState}
                        onCatalogLoaded={(catalog) => {
                          setAncillaryCatalog(catalog);
                          setAncillaryLabels(previous => ({ ...previous, ...Object.fromEntries(catalog.map(item => [item.id, { name: item.name, nameEs: item.nameEs }])) }));
                          const chosen = catalog.filter(item => (form.getValues("addOnIds") || []).includes(item.id));
                          form.setValue("needsInsurance", chosen.some(item => item.legacyFlag === "needsInsurance"));
                          form.setValue("needsBox", chosen.some(item => item.legacyFlag === "needsBox"));
                          form.setValue("needsPacking", chosen.some(item => item.legacyFlag === "needsPacking"));
                          form.setValue("needsUnpacking", chosen.some(item => item.legacyFlag === "needsUnpacking"));
                        }}
                        onChange={(ids: string[], catalog: AncillaryService[]) => {
                          ++ancillaryRevision.current;
                          form.setValue("addOnIds", ids, { shouldDirty: true });
                          setAddOnQuantities(current => Object.fromEntries(Object.entries(current).filter(([id]) => ids.includes(id))));
                          const chosen = catalog.filter(item => ids.includes(item.id));
                          form.setValue("needsInsurance", chosen.some(item => item.legacyFlag === "needsInsurance"), { shouldDirty: true });
                          form.setValue("needsBox", chosen.some(item => item.legacyFlag === "needsBox"), { shouldDirty: true });
                          form.setValue("needsPacking", chosen.some(item => item.legacyFlag === "needsPacking"), { shouldDirty: true });
                          form.setValue("needsUnpacking", chosen.some(item => item.legacyFlag === "needsUnpacking"), { shouldDirty: true });
                        }}
                      />

                      {/* Additional Notes Section */}
                      <div className="mt-6 pt-6 border-t">
                        <FormField
                          control={form.control}
                          name="clientNotes"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-base font-semibold">
                                {isSpanish ? 'Notas y Comentarios Adicionales' : 'Additional Notes and Comments'}
                              </FormLabel>
                              <p className="text-sm text-slate-500 mb-2">
                                {isSpanish 
                                  ? 'Incluye cualquier detalle adicional, solicitudes especiales o aclaraciones sobre tu mudanza.'
                                  : 'Include any additional details, special requests, or clarifications about your move.'}
                              </p>
                              <FormControl>
                                <Textarea
                                  {...field}
                                  placeholder={isSpanish 
                                    ? 'Ej: Tengo un piano que requiere cuidado especial, necesito que lleguen antes de las 9am...'
                                    : 'Ex: I have a piano that requires special care, I need you to arrive before 9am...'}
                                  className="min-h-[100px] resize-y"
                                  data-testid="textarea-client-notes"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                    </div>
                  </motion.div>
                )}

                {currentStepType === 'review' && (
                  <motion.div
                    key="review"
                    data-assisted-compact-step={assistedMode ? "review" : undefined}
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    className="space-y-6"
                  >
                    <div className="rounded-xl bg-slate-50 p-6 space-y-4 border">
                      <h3 className="font-bold text-lg" style={{ color: primaryColor }}>{t('quote.summary')}</h3>
                      <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                        <div className="col-span-2 sm:col-span-1">
                          <span className="text-slate-500 block">{t('quote.form.fromLabel')}</span>
                          <span className="font-medium text-lg break-words">{form.getValues('fromAddress')}</span>
                        </div>
                        <div className="col-span-2 sm:col-span-1">
                          <span className="text-slate-500 block">{t('quote.form.toLabel')}</span>
                          <span className="font-medium text-lg break-words">{form.getValues('toAddress')}</span>
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-500 block">
                            {isSpanish ? "Disponibilidad" : "Availability"}
                          </span>
                          <span className="font-medium text-lg">
                            {form.getValues("availabilityStart")} — {form.getValues("availabilityEnd")}
                          </span>
                          {form.getValues("preferredDates").length > 0 ? (
                            <span className="mt-1 block text-sm text-slate-600">
                              {(isSpanish ? "Preferencias: " : "Preferences: ")}
                              {form.getValues("preferredDates").map((date, index) => `${index + 1}) ${date}`).join(" · ")}
                            </span>
                          ) : (
                            <span className="mt-1 block text-sm text-slate-600">
                              {isSpanish ? "Todos los días disponibles funcionan igual." : "All available dates work equally well."}
                            </span>
                          )}
                          {(form.getValues("blockedDates") ?? []).length > 0 && (
                            <span className="mt-1 block text-sm text-slate-600">
                              {(isSpanish ? "No disponibles: " : "Unavailable: ")}
                              {(form.getValues("blockedDates") ?? []).join(" · ")}
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="text-slate-500 block">{t('quote.form.sizeLabel')}</span>
                          <span className="font-medium text-lg capitalize">{form.getValues('homeSize')}</span>
                        </div>
                        {!skipAccountStep && (
                          <div className="col-span-2">
                            <span className="text-slate-500 block">{isSpanish ? "Contacto" : "Contact"}</span>
                            <span className="font-medium text-lg">
                              {form.getValues('contactName')} 
                              {form.getValues('contactEmail') && ` • ${form.getValues('contactEmail')}`}
                              {form.getValues('contactPhone') && ` • ${form.getValues('contactPhone')}`}
                            </span>
                          </div>
                        )}
                        <div className="col-span-2">
                          <span className="text-slate-500 block">{t('quote.form.storage.label')}</span>
                          <span className="font-medium text-lg">
                            {form.getValues('storage') === 'none' ? t('quote.form.storage.options.none') :
                             form.getValues('storage') === 'need' ? t('quote.form.storage.options.need') :
                             form.getValues('storage') === 'ustorage' ? t('quote.form.storage.options.ustorage') :
                             t('quote.form.storage.options.other')}
                          </span>
                        </div>
                        {storageRec?.moveType === 'into_storage' && (
                          <div className="col-span-2 rounded-lg border border-[#4E2069]/20 bg-[#4E2069]/5 p-3" data-testid="storage-review-snapshot">
                            <span className="text-slate-500 block">{isSpanish ? 'Decisión de bodega' : 'Storage decision'}</span>
                            <span className="font-semibold">{storageContractStatus === 'existing'
                              ? (assistedMode ? (isSpanish ? 'El cliente ya cuenta con una bodega' : 'The customer already has a storage unit') : (isSpanish ? 'Ya tengo contrato en esta sucursal' : 'I already have a contract at this branch'))
                              : (assistedMode ? (isSpanish ? 'El cliente necesita una bodega' : 'The customer needs a storage unit') : (isSpanish ? 'Necesito una bodega' : 'I need a storage unit'))}</span>
                            {existingDestinationActive && <ExistingStorageAssessment assistedMode={assistedMode} readOnly isSpanish={isSpanish} area={existingArea} height={existingHeight} volume={currentInventoryVolume}
                              options={[]} loading={false} onChange={() => {}} onRetry={() => {}} />}
                            {isBranchTransfer && moveOutSizeOptedIn && <div className="mt-3">
                              <OptionalMoveOutStorageSize readOnly
                                isSpanish={isSpanish} assistedMode={assistedMode} optedIn area={originArea} height={originHeight}
                                inventoryVolume={currentInventoryVolume} options={[]} loading={false} failed={false}
                                onOptInChange={() => {}} onChange={() => {}} onRetry={() => {}} />
                            </div>}
                            {selectedStorageOption && <span className="mt-1 block text-sm text-slate-700">{storageAreaFormatter.format(selectedStorageOption.usableSizeM2)} m² · {selectedStorageOption.dimensions || '—'} · {selectedStorageOption.floor || '—'} {selectedStorageOption.priceMxn != null ? `· $${storageAreaFormatter.format(selectedStorageOption.priceMxn)} MXN/mes` : ''}</span>}
                            {isBranchTransfer && <div className="mt-3">
                              <TransferSizeComparison
                                isSpanish={isSpanish}
                                originArea={moveOutSizeOptedIn ? positiveStorageMeasurement(originArea) : null}
                                originHeight={moveOutSizeOptedIn ? positiveStorageMeasurement(originHeight) : null}
                                destinationArea={storageContractStatus === "existing"
                                  ? positiveStorageMeasurement(existingArea)
                                  : positiveStorageMeasurement(selectedStorageOption?.usableSizeM2)}
                                destinationHeight={storageContractStatus === "existing"
                                  ? positiveStorageMeasurement(existingHeight)
                                  : positiveStorageMeasurement(selectedStorageOption?.heightM ??
                                    (Number(selectedStorageOption?.capacityM3) > 0 && Number(selectedStorageOption?.usableSizeM2) > 0
                                      ? Number(selectedStorageOption.capacityM3) / Number(selectedStorageOption.usableSizeM2) : null))}
                              />
                            </div>}
                          </div>
                        )}
                        {moveOutSizeActive && <div className="col-span-2"><OptionalMoveOutStorageSize readOnly
                          isSpanish={isSpanish} assistedMode={assistedMode} optedIn area={existingArea} height={existingHeight}
                          inventoryVolume={currentInventoryVolume} options={[]} loading={false} failed={false}
                          onOptInChange={() => {}} onChange={() => {}} onRetry={() => {}} /></div>}
                        <div className="col-span-2 rounded-lg border border-[#FF6C00]/25 bg-[#FF6C00]/5 p-3">
                          <span className="text-slate-500 block">{isSpanish ? "Servicio y sucursal" : "Service and branch"}</span>
                          <span className="font-semibold text-base">
                            {isBranchTransfer
                              ? (isSpanish ? "Traslado entre sucursales U-Storage" : "Transfer between U-Storage branches")
                              : selectedBranches.to
                              ? (isSpanish ? "Entrada a U-Storage" : "Into U-Storage")
                              : selectedBranches.from
                                ? (isSpanish ? "Salida de U-Storage" : "Out of U-Storage")
                                : (servicePolicy?.generalMovesEnabled ? (isSpanish ? "Mudanza general" : "General move") : "—")}
                          </span>
                          {isBranchTransfer ? <div className="mt-1 grid gap-1 text-sm text-slate-600 sm:grid-cols-2">
                            <span>{isSpanish ? "Origen: " : "Origin: "}{selectedBranches.from?.brand} · {selectedBranches.from?.name}</span>
                            <span>{isSpanish ? "Destino: " : "Destination: "}{selectedBranches.to?.brand} · {selectedBranches.to?.name}</span>
                          </div> : (selectedBranches.to || selectedBranches.from) && (
                            <span className="block text-sm text-slate-600">
                              {(selectedBranches.to || selectedBranches.from)?.brand} · {(selectedBranches.to || selectedBranches.from)?.name}
                            </span>
                          )}
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-500 block">{t('quote.form.addons.title')}</span>
                          <div className="flex flex-wrap gap-2 mt-1">
                            {(form.getValues('addOnIds') || []).map((id) => {
                              const saved = initialDraftData?.finalReview?.ancillarySelections?.find((item: any) => item.id === id);
                              return <span key={id} className="px-2 py-1 bg-[#f0e9f2] text-[#4e2069] rounded-md text-sm font-medium">
                                {saved ? (isSpanish ? saved.nameEs || saved.name : saved.name) : ancillaryLabels[id] ? (isSpanish ? ancillaryLabels[id].nameEs || ancillaryLabels[id].name : ancillaryLabels[id].name) : id}
                              </span>;
                            })}
                            {!(form.getValues('addOnIds') || []).length && (
                              <span className="text-slate-400 italic">{t('common.noneSelected')}</span>
                            )}
                          </div>
                        </div>
                        {form.getValues('clientNotes') && (
                          <div className="col-span-2 mt-2">
                            <span className="text-slate-500 block">
                              {isSpanish ? 'Notas Adicionales' : 'Additional Notes'}
                            </span>
                            <p className="font-medium text-slate-700 whitespace-pre-wrap">
                              {form.getValues('clientNotes')}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                    
                    <div 
                      className="rounded-xl p-8 text-center space-y-4 border"
                      style={{ backgroundColor: `${primaryColor}10`, borderColor: `${primaryColor}30` }}
                    >
                      <h3 className="text-xl font-bold" style={{ color: primaryColor }}>{t('quote.preliminary.title')}</h3>
                      {drivingRoute && (
                        <div className="text-sm text-slate-600" data-testid="driving-route-summary">
                          <p className="font-medium">
                            {storageAreaFormatter.format(drivingRoute.distanceKm)} km · {storageAreaFormatter.format(drivingRoute.durationMinutes)} min
                            {" — "}{isSpanish ? "trayecto en auto" : "driving route"}
                          </p>
                          <p className="mt-1 text-xs">
                            {isSpanish
                              ? "Google Maps · Tráfico estimado a las 8:00 a.m. del próximo día entre semana (Ciudad de México). No incluye carga y descarga ni corresponde necesariamente al día de la mudanza."
                              : "Google Maps · Estimated traffic at 8:00 a.m. on the next weekday (Mexico City time). Excludes loading/unloading and isn't necessarily for moving day."}
                          </p>
                        </div>
                      )}
                      {estimatedCost ? (
                        <>
                          <PreliminaryEstimateNotice evidence={truckRecommendation?.sizeConstraint} lang={isSpanish ? "es" : "en"} />
                          <p className="text-xs text-slate-600">{isSpanish ? "La estimación base no incluye servicios adicionales." : "The base estimate excludes add-on services."}</p>
                          <div className="text-4xl font-black" style={{ color: primaryColor }} data-testid="text-estimated-cost">
                            ${storageAreaFormatter.format(estimatedCost.low)} - ${storageAreaFormatter.format(estimatedCost.high)} {estimatedCost.currency}
                          </div>
                          {truckRecommendation && (
                            <div className="flex flex-wrap justify-center gap-3 text-sm text-slate-600">
                              {truckRecommendation.truckBreakdown && truckRecommendation.truckBreakdown.length > 0 ? (
                                truckRecommendation.truckBreakdown.map((truck, idx) => (
                                  <span key={idx} className="bg-white px-3 py-1 rounded-full border">
                                    <UsgIcon name="truck" size={18} className="mr-1 text-[#4E2069]" />{truck.count}× {truck.name}
                                  </span>
                                ))
                              ) : (
                                <span className="bg-white px-3 py-1 rounded-full border">
                                  <UsgIcon name="truck" size={18} className="mr-1 text-[#4E2069]" />{truckRecommendation.truckCount}× {truckRecommendation.recommendedTruck}
                                </span>
                              )}
                              <span className="bg-white px-3 py-1 rounded-full border">
                                <UsgIcon name="team" size={18} className="mr-1 text-[#4E2069]" />{truckRecommendation.includedMovers} {isSpanish ? "cargadores" : "movers"}
                              </span>
                              <span className="bg-white px-3 py-1 rounded-full border">
                                <UsgIcon name="clock" size={18} className="mr-1 text-[#4E2069]" />~{storageAreaFormatter.format(truckRecommendation.estimatedHours)} {isSpanish ? "horas" : "hours"}
                              </span>
                              <span className="bg-white px-3 py-1 rounded-full border">
                                <UsgIcon name="checklist" size={18} className="mr-1 text-[#4E2069]" />{truckRecommendation.totalItemCount ?? inventoryItems.reduce((sum, item) => sum + item.quantity, 0)} {isSpanish ? "artículos" : "items"}
                              </span>
                              <span className="bg-white px-3 py-1 rounded-full border">
                                {storageAreaFormatter.format(truckRecommendation.totalWeightKg)} kg
                              </span>
                              {truckRecommendation.totalVolumeM3 !== undefined && (
                                <span className="bg-white px-3 py-1 rounded-full border">
                                  <UsgIcon name="box" size={18} className="mr-1 text-[#4E2069]" />{storageAreaFormatter.format(truckRecommendation.totalVolumeM3)} m³
                                </span>
                              )}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="text-4xl font-black" style={{ color: primaryColor }}>{t('quote.preliminary.range')}</div>
                      )}
                      <p className="text-slate-600 max-w-md mx-auto">
                        {t('quote.preliminary.message')}
                      </p>
                    </div>
                  </motion.div>
                )}

                {currentStepType === 'account' && (
                  <motion.div
                    key="account"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    className="space-y-6"
                  >
                    <div className="text-center mb-8">
                      <h3 className="text-xl font-bold mb-2" style={{ color: primaryColor }}>
                        {isSpanish ? "Continúa al registro seguro" : "Continue to secure sign-up"}
                      </h3>
                      <p className="text-slate-500">
                        {isSpanish 
                          ? "Confirma el correo de tu cuenta. Después continuarás en el registro seguro de U-Storage Go."
                          : "Confirm your account email, then continue to secure sign-up with U-Storage Go."}
                      </p>
                    </div>

                    <div className="bg-slate-50 rounded-lg p-4 space-y-2">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="text-slate-500">{isSpanish ? "Nombre:" : "Name:"}</span>
                        <span className="font-medium text-slate-700">{form.getValues('contactName') || form.getValues('name')}</span>
                      </div>
                      {form.getValues('contactPhone') && (
                        <div className="flex items-center gap-2 text-sm">
                          <span className="text-slate-500">{isSpanish ? "Teléfono:" : "Phone:"}</span>
                          <span className="font-medium text-slate-700">{form.getValues('contactPhone')}</span>
                        </div>
                      )}
                      {form.getValues('contactEmail') && (
                        <div className="flex items-center gap-2 text-sm">
                          <span className="text-slate-500">{isSpanish ? "Correo:" : "Email:"}</span>
                          <span className="font-medium text-slate-700">{form.getValues('contactEmail')}</span>
                        </div>
                      )}
                    </div>

                    {!form.getValues('contactEmail') && (
                      <FormField
                        control={form.control}
                        name="email"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-base font-semibold">
                              {isSpanish ? "Correo electrónico" : "Email"} *
                            </FormLabel>
                            <FormControl>
                              <Input 
                                placeholder="tu@correo.com" 
                                type="email" 
                                className="h-12 text-lg"
                                {...field} 
                                data-testid="input-email"
                              />
                            </FormControl>
                            <p className="text-xs text-slate-500 mt-1">
                              {isSpanish ? "Usaremos este correo para iniciar tu registro seguro" : "We’ll use this email to start your secure sign-up"}
                            </p>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    )}

                  </motion.div>
                )}
              </AnimatePresence>

              {Object.keys(form.formState.errors).length > 0 && <div role="alert" data-testid="quote-validation-summary" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                <p className="font-semibold">{isSpanish ? "Para continuar, corrige lo siguiente:" : "To continue, fix the following:"}</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">{quoteValidationMessages(form.formState.errors, isSpanish).map((message, index) => <li key={index}>{message}</li>)}</ul>
                <p className="mt-2">{isSpanish ? "Tus datos se conservan." : "Your entries are preserved."}</p>
              </div>}
              <CommercialActionGuidance lang={isSpanish ? "es" : "en"} blockers={[
                (addressValidating || routeCalculating) && { message: isSpanish ? "Verificación pendiente. Espera el resultado." : "Verification pending. Wait for the result." },
                (isAdvancingStep || retryingMeasurements) && { message: isSpanish ? "Guardado pendiente. Espera el resultado." : "Save pending. Wait for the result." },
                (isSubmitting || form.formState.isSubmitting) && { message: isSpanish ? "Envío pendiente. No vuelvas a enviarlo." : "Submission pending. Do not submit again." },
                currentStepType === "inventory" && estimateRetryBlocked && { message: isSpanish ? "La estimación requiere esperar. Reintenta después de la hora indicada." : "The estimate requires a wait. Retry after the indicated time." },
              ]} />
              {currentStepType === 'inventory' && routeError && (
                <div role="alert" className="text-sm text-red-700 space-y-2" data-testid="driving-route-error">
                  {routeError}
                  {estimateRecovery?.retryAt && <p>{isSpanish ? "Intenta después de: " : "Try again after: "}
                    <time dateTime={estimateRecovery.retryAt}>{new Date(estimateRecovery.retryAt).toLocaleString(isSpanish ? "es-MX" : "en-US")}</time>
                  </p>}
                  {estimateRecovery?.reference && <p>{isSpanish ? "Referencia de soporte: " : "Support reference: "}{estimateRecovery.reference}</p>}
                  {!assistedMode && <p><a className="underline" href="tel:8009660000">{isSpanish ? "Llamar al 800 966 0000" : "Call 800 966 0000"}</a></p>}
                  {estimateRecovery?.kind !== "allowance" && !estimateRecovery?.retryAt && <p>{isSpanish ? "Usa Siguiente para volver a intentar sin borrar tu inventario." : "Use Next to retry without clearing your inventory."}</p>}
                </div>
              )}
              <div data-testid="quote-wizard-footer" className="flex flex-wrap justify-between gap-3 pt-4 border-t">
                {step > 1 ? (
                  <Button type="button" variant="outline" onClick={prevStep} disabled={routeCalculating || isAdvancingStep || retryingMeasurements} className="text-base" data-testid="button-back">
                    <ArrowLeft className="mr-2 w-4 h-4" /> {t('quote.form.back')}
                  </Button>
                ) : (
                  <div />
                )}
                
                {step < totalSteps ? (
                  <Button 
                    type="button" 
                    onClick={advanceOnce}
                    disabled={addressValidating || routeCalculating || isAdvancingStep || retryingMeasurements || (currentStepType === "inventory" && estimateRetryBlocked)}
                    className="text-base px-8"
                    style={{ backgroundColor: primaryColor, color: '#FBF9F6' }}
                    data-testid="button-next"
                  >
                    {addressValidating
                      ? (isSpanish ? "Verificando..." : "Checking...")
                      : isAdvancingStep || retryingMeasurements ? (isSpanish ? "Guardando y verificando…" : "Saving and checking…")
                      : t('quote.form.next')} <ArrowRight className="ml-2 w-4 h-4" />
                  </Button>
                ) : (
                  <Button 
                    type="submit" 
                    disabled={isSubmitting || form.formState.isSubmitting || isAdvancingStep || retryingMeasurements}
                    className="text-[#24152E] text-base px-8 shadow-lg"
                    style={{ backgroundColor: secondaryColor }}
                    data-testid="button-submit-quote"
                  >
                    {isSubmitting ? (isSpanish ? "Enviando..." : "Submitting...") : skipAccountStep || submitBeforeAccess ? t('quote.form.submitQuote') : t('quote.form.createAndSubmit')}
                  </Button>
                )}
              </div>
            </form>
          </Form>
        </CardContent>
      </Card>
      <CoverageRecoveryDialog
        open={coverageRecoveryOpen}
        onOpenChange={setCoverageRecoveryOpen}
        code={coverageFailureCode}
        evidence={coverageEvidence}
        onChangeAddress={() => {
          setCoverageRecoveryOpen(false);
          window.setTimeout(() => document.querySelector<HTMLInputElement>('[data-testid="input-quote-from-address"]')?.focus(), 80);
        }}
      />
    </div>
  );
}
