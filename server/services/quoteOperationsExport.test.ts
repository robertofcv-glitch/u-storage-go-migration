import test from "node:test";
import assert from "node:assert/strict";
import { getTableColumns } from "drizzle-orm";
import { quotes } from "@shared/schema";
import { QUOTE_ANALYSIS_FIELDS, safeAnalysisValue, type QuoteAnalysisData } from "./quoteAnalysisFields";
import { buildQuoteOperationsCsv, quoteOperationsCsvChunks, toQuoteAnalysisRow } from "./quoteOperationsExport";
import { makeAcquisitionTouch } from "@shared/quoteAttribution";

test("analysis export exposes both touches without guessing historical fields", () => {
  const now = Date.now();
  const first = makeAcquisitionTouch({ capturedAt: now - 1000, landingPage: "/",
    utmSource: "U-Storage.com.mx", utmCampaign: "A", utmContent: "t1-a-ola1" })!;
  const latest = makeAcquisitionTouch({ capturedAt: now, landingPage: "/about",
    utmSource: "newsletter", utmCampaign: "B" })!;
  const row = toQuoteAnalysisRow(quote({ acquisition: { version: 1, first, latest } }));
  assert.equal(row.first_touch_utm_source, "U-Storage.com.mx");
  assert.equal(row.first_touch_utm_content, "t1-a-ola1");
  assert.equal(row.latest_touch_utm_campaign, "B");
  assert.equal(row.first_touch_arrived_at_utc, new Date(now - 1000).toISOString());
  const old = toQuoteAnalysisRow(quote({ utmSource: "legacy", acquisition: null }));
  assert.equal(old.first_touch_utm_source, null);
  assert.equal(old.latest_touch_arrived_at_utc, null);
});

const quote = (extra: Record<string, any> = {}) => ({
  id: "q1", quoteNumber: "TEST-1", isPartial: false, commercialState: "lost",
  serviceMode: "general_point_to_point", fromAddress: "Origen", toAddress: "Destino",
  estimatedCost: "1000.00", estimatedCostHigh: "1500.00", estimatedCurrency: "USD",
  finalPrice: "1250.00", commercialClosedReason: "competitor_selected", ...extra,
});
const state = (rows: Record<string, any>[]) => ({ status: "available" as const, rows });
const related: QuoteAnalysisData = { q1: {
  activity: state([{ id: "a", actionType: "commercial.lost", createdAt: "2026-12-01T00:00:00Z",
    metadata: { reasonCode: "competitor_selected", explanation: "Eligió otra empresa,\npor precio y fecha." } }]),
  stage_history: state([{ toStatus: "confirmed", createdAt: "2026-11-25T12:00:00Z" }]),
  payments: state([{ amount: "0.10", currency: "MXN", status: "verified" }, { amount: "0.20", currency: "MXN", status: "verified" },
    { amount: "900.00", currency: "MXN", status: "awaiting_validation" }, { amount: "2.50", currency: "USD", status: "verified" }]),
  offers: state([{ id: "accepted", version: 1, amount: "1200.00", currency: "MXN" },
    { id: "draft", version: 2, amount: "1400.00", currency: "USD" }]),
  offer_delivery: state([{ offerRevisionId: "accepted", acceptedAt: "2026-11-25T12:00:00Z" }]),
} };

test("every current quote business column is explicitly covered, with only technical access identifiers excluded", () => {
  const excluded = ["quoteSessionId", "storageReservationRefHash", "storageRedemptionRef", "storageExchangeId"];
  assert.deepEqual([...QUOTE_ANALYSIS_FIELDS].sort(), Object.keys(getTableColumns(quotes)).filter(key => !excluded.includes(key)).sort());
});
test("current stage, both range prices, final price and complete loss explanation are separate stable columns", () => {
  const row = toQuoteAnalysisRow(quote(), related);
  assert.equal(row.current_stage, "lost");
  assert.equal(row.current_stage_es, "Cerrada – Perdida");
  assert.equal(row.price_range_low, "1000.00");
  assert.equal(row.price_range_high, "1500.00");
  assert.equal(row.final_price, "1250.00");
  assert.equal(row.final_price_currency_basis, "not_recorded", "never borrow the estimate currency");
  assert.equal(row.loss_reason_code, "competitor_selected");
  assert.equal(row.loss_reason_es, "Eligió otra empresa");
  assert.equal(row.loss_explanation, "Eligió otra empresa,\npor precio y fecha.");
  assert.equal(row.latest_offer_amount, "1400.00");
  assert.equal(row.accepted_offer_amount, "1200.00");
  assert.deepEqual(row.gross_verified_receipts_by_currency_json, { MXN: "0.30", USD: "2.50" });
  const selected = toQuoteAnalysisRow(quote({ selectedBidId: "bid", bids: [{ id: "bid", amount: "1250.00", currency: "MXN" }] }));
  assert.equal(selected.final_price_currency, "MXN");
});
test("reopened leads retain prior loss history without falsely reporting a current loss", () => {
  const row = toQuoteAnalysisRow(quote({ commercialState: "sent", commercialStage: "sent" }), related);
  assert.equal(row.current_stage, "sent");
  assert.equal(row.loss_reason_code, "");
  assert.equal(row.loss_explanation, "");
  assert.match(row.last_loss_explanation, /Eligió/);
});
test("one row per quote, fixed headers on empty files, Unicode/newlines/JSON and formula protection", () => {
  const q = quote({ contactName: '=HYPERLINK("https://invalid.test")', clientNotes: 'Texto, "comillas"\ny línea',
    inventoryItems: [{ itemName: "Sillón", quantity: 2 }, { itemName: "Mesa", quantity: null }],
    user: { id: "u", email: "client@example.test", password: "SECRET_PASSWORD" },
    finalReview: { amount: 1250, nested: { access_token: "SECRET_TOKEN", api_key: "SECRET_API", safe: "kept", raw_response: "SECRET_RAW" },
      pdfData: "SECRET_BINARY", paymentUrl: "https://private.test/SECRET_URL" },
    quoteSessionId: "SECRET_SESSION" });
  const options = { related, exportId: "test-export", generatedAt: "2026-12-01T00:00:00Z" };
  const csv = buildQuoteOperationsCsv([q], options);
  assert.equal(csv.rowCount, 1);
  assert.ok(csv.columnCount > 180);
  assert.equal(csv.csv.split("\r\n")[0], buildQuoteOperationsCsv([]).csv);
  assert.equal(csv.csv, [...quoteOperationsCsvChunks([q], options)].join(""));
  assert.match(csv.csv, /"'=HYPERLINK/);
  assert.match(csv.csv, /Texto, ""comillas""\ny línea/);
  assert.match(csv.csv, /Sillón/);
  assert.doesNotMatch(csv.csv, /SECRET_/);
  const row = toQuoteAnalysisRow(q, related);
  assert.equal(row.inventory_item_count, 2);
  assert.equal(row.inventory_known_quantity, 2);
  assert.equal(row.inventory_unknown_quantity_count, 1);
  assert.equal(row.inventory_json.length, 2);
  assert.deepEqual(safeAnalysisValue({ token: "bad", nested: { bank_account: "bad", signature: "bad", total: 25 } }), { nested: { total: 25 } });
  assert.deepEqual(safeAnalysisValue({ landingUrl: "https://example.test/?utm_source=parent&access_token=SECRET",
    paymentUrl: "https://example.test/private" }), { landingUrl: "https://example.test/?utm_source=parent" });
});
test("unavailable/restricted collections are explicit, not zero financial facts", () => {
  const row = toQuoteAnalysisRow(quote(), { q1: { payments: { status: "restricted", rows: [] }, documents: { status: "unavailable_schema", rows: [] } } });
  assert.equal(row.payments_data_status, "restricted");
  assert.equal(row.payments_count, null);
  assert.equal(row.payments_json, null);
  assert.equal(row.documents_count, null);
  assert.equal(row.gross_verified_receipts_by_currency_json, null);
});
