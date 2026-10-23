import { getStorageMoveContext } from "@shared/storageMoveContext";

export function toPartnerSafeQuote(quote: any) {
  const moveContext = getStorageMoveContext(quote);
  return {
    id: quote.id,
    quoteNumber: quote.quoteNumber,
    fromAddress: quote.fromAddress,
    toAddress: quote.toAddress,
    moveDate: quote.moveDate,
    moveAvailabilityStart: quote.moveAvailabilityStart,
    moveAvailabilityEnd: quote.moveAvailabilityEnd,
    preferredMoveDates: quote.preferredMoveDates,
    blockedMoveDates: quote.blockedMoveDates,
    homeSize: quote.homeSize,
    storageOption: quote.storageOption,
    needsInsurance: quote.needsInsurance,
    needsPacking: quote.needsPacking,
    needsUnpacking: quote.needsUnpacking,
    needsBox: quote.needsBox,
    // Requirements are saved scope, never current catalog labels or staff pricing.
    finalReview: { ancillarySelections: (quote.finalReview?.ancillarySelections || []).map((s: any) => ({
      id: s.id, identity: s.identity, name: s.name, nameEs: s.nameEs,
      description: s.description, descriptionEs: s.descriptionEs, legacyFlag: s.legacyFlag,
    })) },
    workflowStatus: quote.workflowStatus,
    priceProposalAmount: quote.priceProposalAmount,
    priceProposalCurrency: quote.priceProposalCurrency,
    // Every partner handoff carries one canonical, persisted move context.
    // Branch details are sourced only from the quote snapshot, never catalog data.
    moveContext,
  };
}