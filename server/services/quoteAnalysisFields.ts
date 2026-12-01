/** Reviewed business-data allowlists. Never export arbitrary ORM/user/provider objects. */
export const QUOTE_ANALYSIS_FIELDS = `
id quoteNumber userId companyId quoteOrigin createdByAdminId followUpOwnerId commercialStage commercialVersion
ownerAtSendId ownerAtConfirmationId commercialSentAt commercialConfirmedAt commercialClosedReason actingEmployeeId
leadCustomerId contactName contactEmail contactPhone isPartial fromAddress toAddress moveDate moveAvailabilityStart
moveAvailabilityEnd preferredMoveDates blockedMoveDates homeSize storageOption needsInsurance needsPacking
needsUnpacking needsBox clientNotes status workflowStatus workflowMode workflowVersion quoteReviewVersion
sourcingRequired sourcingVersion finalReview biddingStatus estimatedCost estimatedCostHigh requiredVehicleWeightKg
requiredVehicleVolumeM3 requiredCrewCount estimatedCurrency suggestedPrice finalPrice adminNotes assignedMoverProfileId
biddingOpensAt biddingClosesAt clientConfirmedAt priceProposalAmount priceProposalVersion priceProposalCurrency
priceProposalNote priceProposedAt priceProposedBy priceClientRespondedAt priceClientResponse priceClientChangeRequest
selectedBidId partnerSelectionStatus partnerSelectedAt partnerFinalizedAt partner utmSource utmMedium utmCampaign
utmTerm utmContent landingPage referrerUrl estimatedDistanceKm distanceCalculatedAt serviceMode storageBranchId
storageMoveType storageBranchBrand storageBranchGooglePlaceId storageBranchName storageBranchAddress storageBranchSnapshot
eligibilityCheckedAt eligibilityVersion storageBranchDistanceKm storageSizeLabel storageSizeM2 storageAccepted storageAcceptedAt
storageContractStatus storageRentalIntent storageAvailabilityStatus storageSelectedUnitCode storageSelectedUnitSnapshot
storageReservationStatus storageHandoffProvenance storageRentalStart storageVerifiedFields storageAvailabilityCheckedAt createdAt updatedAt
`.trim().split(/\s+/);

export const RELATED_ANALYSIS_FIELDS = {
  audit_history: "id quoteId eventType actorId actorType ownerId entityId revision reasonCode changes createdAt",
  stage_history: "id quoteId fromStatus toStatus actorType actorId note createdAt",
  activity: "id quoteId actionType actorType actorId actorName description descriptionEs metadata createdAt",
  offers: "id quoteId version amount currency terms paymentTerms snapshot preparedAt deadline note sentBy sentAt",
  offer_delivery: "offerRevisionId quoteId acceptedAt supersededAt deliveryState deliveryLanguage updatedAt",
  customer_decisions: "id quoteId offerRevisionId decision note actorId createdAt",
  payments: "id quoteId offerRevisionId amount currency reference source effectiveAt transactionFee status exception actorId verifiedBy verifiedAt createdAt",
  finance_events: "id quoteId entityId type actorId reason data createdAt",
  cancellations: "id quoteId status reasonCode reason initiator requestedBy requestedAt policy calculation approvedBy approvedAt refundStatus refundAmount",
  refunds: "id quoteId cancellationId amount status reference actorId createdAt",
  additional_charges: "id quoteId customerId offerRevisionId amount currency concept expiresAt linkCreatedAt sentAt actorId createdAt",
  additional_receipts: "id quoteId chargeId amount currency reference effectiveAt status actorId verifiedBy verifiedAt createdAt",
  price_adjustments: "id quoteId baseOfferRevisionId status reviewVersion version terms deliveryState reason changes currency originalTotal agreedTotal revisedTotal difference kind amountDue chargeId sentChannel sentAt sentBy resolvedAt resolvedBy resolution actorId createdAt updatedAt",
  operational_services: "id serviceNumber quoteId assignmentId customerId companyId stage snapshot startedAt finishedAt completedAt cancelledAt cancellationReason exceptionReason createdAt updatedAt",
  dispatch_assignments: "id quoteId sourcingCommitmentId moverProfileId startsAt endsAt status proposedBy respondedAt responseNote crewCountRequired vehicleWeightRequiredKg vehicleVolumeRequiredM3 vehicleTypeSnapshot createdAt updatedAt",
  sourcing_commitments: "id quoteId moverProfileId method roundId bidId version current status reviewVersion terms compensation currency startsAt endsAt timezone validUntil selectedBy reason respondedBy membershipId responseNote respondedAt createdAt",
  documents: "id quoteId fileName mimeType fileSize version generatedAt createdAt",
} as const;
export type AnalysisSection = keyof typeof RELATED_ANALYSIS_FIELDS;
export type AnalysisSections = Record<AnalysisSection, { status: "available" | "unavailable_schema" | "restricted"; rows: Record<string, any>[] }>;
export type QuoteAnalysisData = Record<string, Partial<AnalysisSections> & {
  generator?: Record<string, any>; generatorStatus?: string; lossEvents?: Record<string, any>[]; lossEventStatus?: string;
  company?: unknown; ownerAtSend?: unknown; ownerAtConfirmation?: unknown;
}>;

// Includes key names used by frozen agreements and older providers. Do not export
// access URLs, identity documents, signatures, bank credentials or binary files.
const privateKey = /password|secret|token|authorization|cookie|session|apikey|fingerprint|redemption|exchangeid|reservationrefhash|pdf(?:data|es|en)?$|preparedDocument|signature|(?:file|image|audio|video)(?:data|content|base64)|raw(?:payload|request|response|mime)|provider(?:response|request|payload)|bankaccount|accountnumber|routingnumber|clabe|cardnumber|cvv|(?:url|link)$|sendkey|deliverykey|paymentbinding|providerevidence|^key$/i;
const publicAttributionKeys = new Set(["landingurl", "landingpage", "referrerurl", "referrer"]);
export function safeAnalysisValue(value: unknown, depth = 0): any {
  if (value == null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === "string") {
    if (/^(?:data:|blob:)/i.test(value) || (value.length > 200 && /^(?:JVBERi0|iVBORw0KGgo|\/9j\/)/.test(value))) return "[binary omitted]";
    if (/^https?:\/\//i.test(value)) {
      try {
        const url = new URL(value);
        url.username = ""; url.password = "";
        for (const key of [...url.searchParams.keys()]) if (privateKey.test(key.replace(/[^a-z0-9]/gi, ""))) url.searchParams.delete(key);
        url.hash = "";
        return url.toString();
      } catch { return "[invalid URL omitted]"; }
    }
    return value;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (depth >= 30) throw new Error("Export business data exceeds supported nesting");
  if (Array.isArray(value)) return value.map(v => safeAnalysisValue(v, depth + 1));
  if (typeof value === "object") return Object.fromEntries(Object.entries(value)
    .filter(([key]) => (publicAttributionKeys.has(key.toLowerCase()) || !privateKey.test(key.replace(/[^a-z0-9]/gi, ""))) && key !== "__proto__" && key !== "constructor")
    .map(([key, entry]) => [key, safeAnalysisValue(entry, depth + 1)]));
  return null;
}
export function pickAnalysisFields(row: any, fields: string | readonly string[]): Record<string, any> {
  return Object.fromEntries((typeof fields === "string" ? fields.split(" ") : fields)
    .map(key => [key, safeAnalysisValue(row?.[key])]));
}
export const analysisColumn = (key: string) => key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
