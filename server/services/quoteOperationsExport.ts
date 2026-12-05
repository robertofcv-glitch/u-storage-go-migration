import { getStorageMoveContext, type StorageMoveQuoteLike } from "@shared/storageMoveContext";
import { COMMERCIAL_LABELS } from "@shared/quoteLifecycle";
import { salesStage, type SalesQuoteLike } from "@shared/quoteSalesWorkspace";
import { administrativeWorkStage } from "@shared/quoteAdministrativeProgression";
import { LOSS_REASON_LABELS } from "@shared/quoteFinance";
import type { QuoteAcquisition } from "@shared/quoteAttribution";
import { analysisColumn, pickAnalysisFields, QUOTE_ANALYSIS_FIELDS, RELATED_ANALYSIS_FIELDS, safeAnalysisValue,
  type AnalysisSection, type QuoteAnalysisData } from "./quoteAnalysisFields";

export type OperationsQuote = StorageMoveQuoteLike & SalesQuoteLike & Record<string, any> & {
  id: string;
  utmCampaign?: string | null;
  utmContent?: string | null;
  acquisition?: QuoteAcquisition | null;
  quoteNumber?: string | null;
  workflowStatus?: string | null;
  fromAddress?: string | null;
  toAddress?: string | null;
  moveDate?: Date | string | null;
  moveAvailabilityStart?: string | null; moveAvailabilityEnd?: string | null;
  preferredMoveDates?: string[]; blockedMoveDates?: string[];
  createdAt?: Date | string | null;
};

export function toQuoteOperationsRow(quote: OperationsQuote) {
  const context = getStorageMoveContext(quote);
  const branch = context.branch;
  return {
    quote_id: quote.id,
    quote_number: quote.quoteNumber ?? "",
    workflow_status: quote.workflowStatus ?? "",
    commercial_state: salesStage(quote),
    commercial_stage_es: COMMERCIAL_LABELS[salesStage(quote)].es,
    commercial_stage_en: COMMERCIAL_LABELS[salesStage(quote)].en,
    service_mode: context.serviceMode,
    is_storage_connected: context.isBranchConnected ? "true" : "false",
    move_direction: context.direction ?? "",
    branch_id: branch?.id ?? "",
    branch_external_id: branch?.externalId ?? "",
    branch_brand: branch?.brand ?? "",
    branch_name: branch?.name ?? "",
    branch_address: branch?.address ?? "",
    branch_google_place_id: branch?.googlePlaceId ?? "",
    origin_address: quote.fromAddress ?? "",
    destination_address: quote.toAddress ?? "",
    move_date: quote.moveDate ? new Date(quote.moveDate).toISOString().slice(0, 10) : "",
    availability_start: quote.moveAvailabilityStart || "",
    availability_end: quote.moveAvailabilityEnd || "",
    preferred_calendar_dates: quote.preferredMoveDates?.join("; ") || "",
    blocked_calendar_dates: quote.blockedMoveDates?.join("; ") || "",
    eligibility_checked_at: context.eligibilityCheckedAt
      ? new Date(context.eligibilityCheckedAt).toISOString()
      : "",
    eligibility_version: context.eligibilityVersion?.toString() ?? "",
    created_at: quote.createdAt ? new Date(quote.createdAt).toISOString() : "",
  };
}

function csvCell(value: unknown): string {
  const raw = value == null ? "" : typeof value === "object" ? JSON.stringify(safeAnalysisValue(value)) : String(value);
  // Quoting alone does not stop Excel/Sheets from evaluating a formula.
  const text = /^[\s\u0000-\u001f]*[=+\-@]/.test(raw) && !/^-?\d+(?:\.\d+)?$/.test(raw) ? `'${raw}` : raw;
  return `"${text.replace(/"/g, '""')}"`;
}

export const QUOTE_EXPORT_VERSION = "quote-analysis-v3";
const jsonQuoteFields = new Set(["preferredMoveDates", "blockedMoveDates", "finalReview", "storageBranchSnapshot", "storageSelectedUnitSnapshot", "storageVerifiedFields"]);
const person = (value: any) => pickAnalysisFields(value, "id fullName firstName lastName email phone");
const personName = (value: any) => value?.fullName || [value?.firstName, value?.lastName].filter(Boolean).join(" ");
const iso = (value: any) => value ? safeAnalysisValue(new Date(value)) : "";
const time = (value: any) => value ? new Date(value).getTime() : 0;

export function toQuoteAnalysisRow(quote: OperationsQuote, related: QuoteAnalysisData = {}, generatedAt = new Date().toISOString(), exportId = "") {
  const row: Record<string, any> = { ...toQuoteOperationsRow(quote) };
  for (const key of QUOTE_ANALYSIS_FIELDS) row[`quote_${analysisColumn(key)}${jsonQuoteFields.has(key) ? "_json" : ""}`] = safeAnalysisValue(quote[key]);
  const stage = administrativeWorkStage(salesStage(quote), quote);
  const data = related[quote.id] || {};
  const inventory: any[] = quote.inventoryItems || [];
  const quantityKnown = inventory.filter(item => item.quantity != null && Number.isFinite(Number(item.quantity)) && Number(item.quantity) >= 0);
  const history = data.stage_history?.rows || [];
  const scheduled = history.filter(event => event.toStatus === "confirmed").sort((a, b) => time(a.createdAt) - time(b.createdAt));
  const losses = [
    ...(data.activity?.rows || []).filter(e => e.actionType === "commercial.lost").map(e => ({
      code: e.metadata?.reasonCode, explanation: e.metadata?.explanation || e.metadata?.notes, at: e.createdAt })),
    ...(data.lossEvents || []).map(e => ({ code: e.data?.reasonCode || e.reason, explanation: e.data?.explanation || e.data?.notes, at: e.createdAt })),
    ...(data.finance_events?.rows || []).filter(e => e.type === "quote.lost").map(e => ({
      code: e.data?.reasonCode || e.reason, explanation: e.data?.explanation || e.data?.notes, at: e.createdAt })),
    ...history.filter(e => e.toStatus === "lost").map(e => ({ code: "", explanation: e.note, at: e.createdAt })),
  ].sort((a, b) => time(b.at) - time(a.at) || Number(!!b.explanation) - Number(!!a.explanation));
  const currentCode = stage === "lost" ? quote.commercialClosedReason || losses.find(e => e.code)?.code || "" : "";
  const currentLoss = losses.find(e => e.explanation && (!currentCode || !e.code || e.code === currentCode));
  const gross: Record<string, string> = {};
  const totals = new Map<string, bigint>();
  for (const receipt of data.payments?.rows || []) if (receipt.status === "verified") {
    if (!/^-?\d+(?:\.\d{1,2})?$/.test(String(receipt.amount))) throw new Error("Invalid stored receipt amount");
    const [whole, fraction = ""] = String(receipt.amount).split(".");
    const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0")) * (String(receipt.amount).startsWith("-") ? -1n : 1n);
    totals.set(receipt.currency, (totals.get(receipt.currency) || 0n) + minor);
  }
  for (const [currency, minor] of [...totals].sort()) gross[currency] =
    `${minor < 0n ? "-" : ""}${(minor < 0n ? -minor : minor) / 100n}.${String((minor < 0n ? -minor : minor) % 100n).padStart(2, "0")}`;
  // Separate, spreadsheet-friendly touches. Do not reconstruct missing history
  // from the ambiguous legacy flat fields.
  for (const model of ["first", "latest"] as const) {
    const touch = model === "first" ? quote.acquisition?.first
      : quote.acquisition?.latest || quote.acquisition?.first;
    for (const key of ["utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm",
      "landingPage", "referringHost", "classification", "channel"] as const)
      row[`${model}_touch_${analysisColumn(key)}`] = touch?.[key] ?? null;
    row[`${model}_touch_arrived_at_utc`] = touch ? iso(new Date(touch.capturedAt)) : null;
  }
  Object.assign(row, {
    export_id: exportId, export_schema_version: QUOTE_EXPORT_VERSION, export_generated_at_utc: generatedAt,
    current_stage: stage, current_stage_es: COMMERCIAL_LABELS[stage].es, current_stage_en: COMMERCIAL_LABELS[stage].en,
    commercial_evidence_unavailable: quote.commercialEvidenceUnavailable ?? null,
    price_range_low: quote.estimatedCost, price_range_high: quote.estimatedCostHigh, price_range_currency: quote.estimatedCurrency,
    final_price: quote.finalPrice, final_price_currency: "",
    final_price_currency_basis: "not_recorded",
    // The legacy finalPrice field has no independent currency column. Do not
    // manufacture one by borrowing the estimate/proposal currency.
    latest_offer_amount: null, latest_offer_currency: null,
    accepted_offer_amount: null, accepted_offer_currency: null,
    loss_reason_code: currentCode, loss_reason_es: LOSS_REASON_LABELS[currentCode]?.es || currentCode,
    loss_reason_en: LOSS_REASON_LABELS[currentCode]?.en || currentCode,
    loss_explanation: stage === "lost" ? currentLoss?.explanation || "" : "",
    loss_closed_at: stage === "lost" ? iso(losses[0]?.at) : "",
    last_loss_reason_code: losses.find(e => e.code)?.code || "",
    last_loss_explanation: losses.find(e => e.explanation)?.explanation || "",
    loss_evidence_status: data.activity?.status || "not_loaded",
    loss_finance_events_data_status: data.lossEventStatus || "not_loaded",
    customer_account_json: person(quote.user),
    customer_name: quote.contactName || personName(quote.user), customer_email: quote.contactEmail || quote.user?.email || "",
    customer_phone: quote.contactPhone || quote.user?.phone || "",
    creator_json: person(quote.creator), follow_up_owner_json: person(quote.followUpOwner),
    company_json: data.company || null, owner_at_send_json: data.ownerAtSend || null,
    owner_at_confirmation_json: data.ownerAtConfirmation || null,
    assigned_mover_json: pickAnalysisFields(quote.assignedMover, "id companyId companyName contactName city state serviceAreas"),
    submitted_at: iso(data.generator?.submittedAt),
    lead_generator_id: data.generator?.leadGeneratorId || "", lead_generator_name: data.generator?.generatorName || "",
    lead_generator_email: data.generator?.generatorEmail || "", generator_kind: data.generator?.generatorKind || "",
    generator_data_status: data.generatorStatus || "not_loaded",
    inventory_item_count: inventory.length, inventory_known_quantity: quantityKnown.reduce((sum, item) => sum + Number(item.quantity), 0),
    inventory_unknown_quantity_count: inventory.length - quantityKnown.length,
    inventory_json: inventory.map(item => pickAnalysisFields(item, "id itemName room category quantity notes measuredLengthM measuredWidthM measuredHeightM")),
    services_json: (quote.quoteServices || []).map((item: any) => ({
      ...pickAnalysisFields(item, "id createdByAdminId followUpOwnerId"),
      catalog_basis: "current_catalog",
      service: pickAnalysisFields(item.service, "id name nameEs description descriptionEs basePrice active"),
    })),
    add_ons_json: (quote.quoteAddOns || []).map((item: any) => ({ ...pickAnalysisFields(item.addOn, "id name nameEs description descriptionEs price active"), catalog_basis: "current_catalog" })),
    invitations_json: (quote.invitations || []).map((item: any) => pickAnalysisFields(item, "id roundId quoteId moverProfileId invitedBy status message dueAt quotedAmount quotedCurrency emailSentAt emailStatus viewedAt respondedAt declineReason createdAt biddingMetadataAvailability")),
    bids_json: (quote.bids || []).map((item: any) => pickAnalysisFields(item, "id roundId invitationId moverProfileId originalAmount amount currency isOriginalPrice adjustmentReason availabilityStart availabilityEnd proposedMoveDate estimatedHours crewSize vehiclesNeeded includedServices extraFees notes status submittedAt validUntil adminReviewStatus adminReviewedAt adminReviewedBy adminReviewNote userSelectedAt clientPreferenceRank finalApprovalAt finalApprovedBy createdAt updatedAt bidTerms biddingMetadataAvailability")),
    first_programmed_at: iso(scheduled[0]?.createdAt), last_programmed_at: iso(scheduled.at(-1)?.createdAt),
    gross_verified_receipts_by_currency_json: data.payments?.status === "available" ? gross : null,
    acquisition_json: safeAnalysisValue(quote.acquisition), campaign_evidence_json: safeAnalysisValue(quote.campaignEvidence),
    acquisition_data_status: quote.acquisitionAvailable === true ? "available" : quote.acquisitionAvailable === false ? "unavailable_schema" : "not_loaded",
  });
  const latestOffer = [...(data.offers?.rows || [])].sort((a, b) => b.version - a.version)[0];
  if (latestOffer) { row.latest_offer_amount = latestOffer.amount; row.latest_offer_currency = latestOffer.currency; }
  const acceptedIds = new Set((data.offer_delivery?.rows || []).filter(state => state.acceptedAt && !state.supersededAt).map(state => state.offerRevisionId));
  const accepted = [...(data.offers?.rows || [])].filter(offer => acceptedIds.has(offer.id)).sort((a, b) => b.version - a.version)[0];
  if (accepted) { row.accepted_offer_amount = accepted.amount; row.accepted_offer_currency = accepted.currency; }
  const selectedBid = (quote.bids || []).find((bid: any) => bid.id === quote.selectedBidId);
  if (quote.finalPrice != null && selectedBid?.currency && Number(quote.finalPrice) === Number(selectedBid.amount)) {
    row.final_price_currency = selectedBid.currency; row.final_price_currency_basis = "selected_bid";
  }
  for (const section of Object.keys(RELATED_ANALYSIS_FIELDS) as AnalysisSection[]) {
    const state = data[section];
    row[`${section}_data_status`] = state?.status || "not_loaded";
    row[`${section}_count`] = state?.status === "available" ? state.rows.length : null;
    row[`${section}_json`] = state?.status === "available" ? state.rows.map(record => pickAnalysisFields(record, RELATED_ANALYSIS_FIELDS[section])) : null;
  }
  return row;
}

type ExportOptions = { related?: QuoteAnalysisData; generatedAt?: string; exportId?: string };
export function quoteOperationsHeaders() {
  return Object.keys(toQuoteAnalysisRow({ id: "", serviceMode: "general_point_to_point" }, {}, "2000-01-01T00:00:00Z", ""));
}
/** Keeps large downloads from allocating a second whole-file CSV in memory. */
export function* quoteOperationsCsvChunks(quotes: OperationsQuote[], options: ExportOptions = {}): Generator<string> {
  const generatedAt = options.generatedAt || new Date().toISOString();
  const headers = quoteOperationsHeaders();
  yield headers.map(csvCell).join(",");
  for (const quote of quotes) {
    const row = toQuoteAnalysisRow(quote, options.related, generatedAt, options.exportId);
    yield "\r\n" + headers.map(header => csvCell(row[header])).join(",");
  }
}
export function buildQuoteOperationsCsv(quotes: OperationsQuote[], options: ExportOptions = {}) {
  const generatedAt = options.generatedAt || new Date().toISOString();
  return { csv: [...quoteOperationsCsvChunks(quotes, { ...options, generatedAt })].join(""), rowCount: quotes.length,
    columnCount: quoteOperationsHeaders().length, schemaVersion: QUOTE_EXPORT_VERSION, generatedAt };
}
export function quoteOperationsCsv(quotes: OperationsQuote[]): string {
  return buildQuoteOperationsCsv(quotes).csv;
}