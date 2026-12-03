import test from "node:test";
import assert from "node:assert/strict";
import { PDFParse } from "pdf-parse";
import { reservationSummaryPdf, summaryFilename } from "./reservationSummaryPdf";
import { reservationSummarySections } from "./reservationSummarySections";
import type { ReservationSummaryData } from "./reservationSummaryData";
import { reservationSummaryEstimates } from "./reservationSummaryEstimates";

function fixture(): ReservationSummaryData {
  return { quote: { id: "summary", quoteNumber: "Q/../001", contactName: "Saved customer",
    fromAddress: "Current origin", toAddress: "Current destination", homeSize: "studio", serviceMode: "general_point_to_point",
    estimatedCost: "1000.00", estimatedCostHigh: "2000.00", estimatedCurrency: "MXN",
    priceProposalVersion: 1, moveAvailabilityStart: "2030-10-01", moveAvailabilityEnd: "2030-10-03",
    preferredMoveDates: ["2030-10-02"], blockedMoveDates: ["2030-10-03"],
    clientNotes: "Complete customer notes", adminNotes: "SECRET_INTERNAL",
    finalReview: { preparationDraft: { amount: "999999", paymentAuthorization: "SECRET_AUTH" } },
  }, inventory: [{ itemName: "Chair", quantity: 2, room: "Living room", notes: "Fragile" }],
  services: [], addOns: [], customer: null, creator: { fullName: "Creator", email: "creator@example.test" },
  owner: null, stage: "submitted_new", generatedAt: new Date("2030-09-01T10:00:00Z"),
  offers: [], states: [], decisions: [], windows: [], charges: [], receipts: [], chargeReceipts: [] } as unknown as ReservationSummaryData;
}

test("no-document intake is bilingual, explicit about absent history/final price and allowlisted", async () => {
  for (const lang of ["es", "en"] as const) {
    const data = fixture(), before = JSON.stringify(data);
    const text = reservationSummarySections(data, lang).flatMap(s => [s.title, ...s.lines]).join("\n");
    assert.match(text, lang === "es" ? /No hay evidencia histórica/ : /No preserved historical evidence/);
    assert.match(text, lang === "es" ? /No establecido/ : /Not established/);
    assert.match(text, /Fragile/); assert.match(text, /Complete customer notes/);
    assert.doesNotMatch(text, /SECRET_|999999/);
    const bytes = await reservationSummaryPdf(data, lang);
    const parser = new PDFParse({ data: bytes });
    try {
      const parsed = await parser.getText();
      assert.match(parsed.text, /Saved customer/); assert.match(parsed.text, /Chair/);
      assert.match(parsed.text, lang === "es" ? /Página 1/ : /Page 1/);
    } finally { await parser.destroy(); }
    assert.equal(JSON.stringify(data), before);
    assert.match(summaryFilename("Q/../001", lang), /^(Resumen|Summary)_Q____001\.pdf$/);
  }
});

test("preserved ranges, frozen revisions, supplemental payments and long inventory remain separate", async () => {
  for (const lang of ["es", "en"] as const) {
    const data = fixture();
    data.quote.finalReview = { estimateHistory: { original: { low: "500", high: "700", currency: "MXN" },
      previous: { low: "800", high: "900", currency: "MXN" } } };
    data.inventory = Array.from({ length: 130 }, (_, i) => ({ itemName: `Inventory item ${i}`, quantity: 2,
      room: "Office", category: "furniture", notes: `${"Long saved note ".repeat(8)} END-${i}` })) as any;
    const frozenQuote = { ...data.quote, fromAddress: "Frozen origin", storageOption: "existing",
      storageBranchName: "Saved branch", storageExistingAreaM2: "6.5", storageExistingHeightM: "2.5",
      storageSelectedUnitSnapshot: { code: "UNIT-7", usableSizeM2: 6.5, dimensions: "2 × 3", floor: 1,
        priceMxn: 900, promotion: "Saved promotion", characteristics: ["Ground access"], token: "SECRET_UNIT" } };
    data.offers = [1, 2].map(version => ({ id: `offer-${version}`, version, amount: "3500.00", currency: "MXN",
      preparedAt: new Date("2030-01-01T00:00:00Z"), deadline: new Date("2030-02-01T00:00:00Z"),
      paymentRequest: { authorization: "SECRET_PAYMENT", hostedUrl: "SECRET_TOKEN" },
      snapshot: { quote: frozenQuote, details: { originAccess: "Floor 1; elevator", destinationAccess: "Ground floor" },
        inventory: [{ itemName: "Frozen desk", quantity: 1, notes: "Original scope", measuredLengthM: "1.37", measuredWidthM: "0.83", measuredHeightM: "2.19" }], services: [], addOns: [],
        subtotal: "3000", taxes: "400", fees: "100", terms: "Saved exact terms", exclusions: "Saved exclusions",
        agreedServiceStart: "2030-02-03T16:00:00Z", serviceTimezone: "America/Mexico_City",
        appointmentContext: { destination: { timezone: "America/Tijuana" } },
        sourcingCommitmentId: "SECRET_PARTNER", fingerprints: { audit: "SECRET_AUDIT" } } })) as any;
    data.states = [{ offerRevisionId: "offer-1", acceptedAt: new Date("2030-01-02"), supersededAt: new Date("2030-01-03"), pdfEs: "STORED_BYTES_ES", pdfEn: "STORED_BYTES_EN" },
      { offerRevisionId: "offer-2", deliveryState: "prepared" }] as any;
    data.charges = [{ id: "charge", offerRevisionId: "offer-1", concept: "Separate additional stairs", amount: "500", currency: "MXN", token: "SECRET_CHARGE" }] as any;
    data.receipts = [{ offerRevisionId: "offer-1", amount: "3500", currency: "MXN", status: "verified" }];
    data.chargeReceipts = [{ chargeId: "charge", amount: "500", currency: "MXN", status: "awaiting_validation" }];
    const before = JSON.stringify(data);
    const parser = new PDFParse({ data: await reservationSummaryPdf(data, lang) });
    try {
      const parsed = await parser.getText();
      assert.ok(parsed.total > 5);
      for (const word of ["END-129", "Frozen origin", "Current origin", "Frozen desk", "Saved exact terms", "Saved exclusions",
        "UNIT-7", "Separate additional stairs", "America/Mexico_City", "America/Tijuana", "1.37", "0.83", "2.19"]) assert.ok(parsed.text.includes(word), word);
      assert.match(parsed.text, lang === "es" ? /Hay diferencias/ : /current request differs/);
      assert.match(parsed.text, lang === "es" ? /Vencida/ : /Expired/);
      assert.match(parsed.text, lang === "es" ? /Sustituida/ : /Superseded/);
      assert.match(parsed.text, lang === "es" ? /Preparada; no enviada/ : /Prepared; not sent/);
      assert.doesNotMatch(parsed.text, /SECRET_|STORED_BYTES/);
    } finally { await parser.destroy(); }
    assert.equal(JSON.stringify(data), before, "read-only renderer must not alter contractual bytes or saved data");
  }
});

test("missing pricing and a single multi-page note remain explicit and complete", async () => {
  const data = fixture();
  data.quote.estimatedCost = null; data.quote.estimatedCostHigh = null; data.quote.estimatedCurrency = null;
  data.quote.clientNotes = `${"Saved note with accents: colchón, artículos frágiles. ".repeat(300)} LAST-NOTE-LINE`;
  const parser = new PDFParse({ data: await reservationSummaryPdf(data, "es") });
  try {
    const parsed = await parser.getText();
    assert.ok(parsed.total > 3);
    assert.match(parsed.text, /LAST-NOTE-LINE/);
    assert.match(parsed.text, /No establecido/);
    assert.match(parsed.text, /Estimación actual: No registrado/);
    assert.doesNotMatch(parsed.text, /0.00 MXN|999999/);
  } finally { await parser.destroy(); }
});

test("saved route distance, travel minutes and synchronized move hours appear in both PDF languages", async () => {
  for (const lang of ["es", "en"] as const) {
    const data = fixture();
    data.quote.estimatedDistanceKm = "27.35";
    data.savedEstimates = reservationSummaryEstimates({
      distance: { km: 25, durationMinutes: 83.5 },
      pricingBreakdown: { synchronizedHours: 5.75 },
      privatePayload: "SECRET_ROUTE",
    });
    const before = JSON.stringify(data);
    const parser = new PDFParse({ data: await reservationSummaryPdf(data, lang) });
    try {
      const { text } = await parser.getText();
      assert.match(text, lang === "es" ? /Distancia estimada de la ruta \(km\): 27.35/ : /Estimated route distance \(km\): 27.35/);
      assert.match(text, lang === "es" ? /Tiempo estimado de traslado \(min\): 83.5/ : /Estimated travel time \(min\): 83.5/);
      assert.match(text, lang === "es" ? /Duración estimada de la mudanza \(h\): 5.75/ : /Estimated move duration \(h\): 5.75/);
      assert.doesNotMatch(text, /SECRET_ROUTE/);
    } finally { await parser.destroy(); }
    assert.equal(JSON.stringify(data), before);
  }
});

test("missing and invalid estimates remain explicit; recorded zero and distance fallback are preserved", () => {
  assert.deepEqual(reservationSummaryEstimates(undefined), { distanceKm: null, travelMinutes: null, moveHours: null });
  assert.deepEqual(reservationSummaryEstimates({
    distance: { km: -2, durationMinutes: Infinity }, pricingBreakdown: { synchronizedHours: "invalid" },
  }), { distanceKm: null, travelMinutes: null, moveHours: null });
  const data = fixture();
  data.savedEstimates = reservationSummaryEstimates({
    distance: { km: 12.5, durationMinutes: 0 }, pricingBreakdown: { synchronizedHours: 0 },
  });
  const text = reservationSummarySections(data, "en").flatMap(s => s.lines).join("\n");
  assert.match(text, /Estimated route distance \(km\): 12.5/);
  assert.match(text, /Estimated travel time \(min\): 0/);
  assert.match(text, /Estimated move duration \(h\): 0/);
  const absent = reservationSummarySections(fixture(), "es").flatMap(s => s.lines).join("\n");
  assert.match(absent, /Distancia estimada de la ruta \(km\): No registrado/);
  assert.match(absent, /Tiempo estimado de traslado \(min\): No registrado/);
  assert.match(absent, /Duración estimada de la mudanza \(h\): No registrado/);
});
