import assert from "node:assert/strict";
import test from "node:test";
import { finalOfferPdf } from "./finalOfferPdf";
import { finalOfferShare } from "@shared/finalOfferDelivery";
import { PDFParse } from "pdf-parse";

test("new bilingual PDFs and sharing text round typed quantities while retaining raw evidence and authored text", async () => {
  const offer = { quoteId: "exact-reference", version: 1, amount: "1234.567", currency: "MXN",
    preparedAt: "2030-01-01T00:00:00Z", deadline: "2030-02-01T00:00:00Z",
    paymentRequest: { instructions: "Reviewed instructions", method: "bank_transfer" },
    snapshot: { quote: { quoteNumber: "006.678", contactPhone: "", storageExistingAreaM2: 6.6000000000000005, storageExistingHeightM: 2.678 },
      details: {}, inventory: [], services: [], addOns: [], terms: "Historical words 6.678 stay exact",
      subtotal: "6.678", taxes: "0", fees: null,
      ancillaryBreakdown: { baseSubtotal: "1234.567", addOnTotal: "6.678", lines: [
        { name: "Handling", nameEs: "Maniobras", amount: "6.678", currency: "MXN", pricingMode: "percentage", percentageRate: "6.678", percentageBase: "1234.567" },
      ] },
    } };
  const before = structuredClone(offer);
  for (const lang of ["es", "en"] as const) {
    const pdf = await finalOfferPdf(offer, lang);
    const parser = new PDFParse({ data: pdf });
    try {
      const { text } = await parser.getText();
      for (const expected of ["6.6 m²", "2.68 m", "6.68%", "1,234.57 MXN", "0.00 MXN", "— MXN", "006.678", offer.snapshot.terms]) assert.ok(text.includes(expected), expected);
      assert.doesNotMatch(text, /6\.6000000000000005|NaN|Infinity/);
    } finally { await parser.destroy(); }
    const shared = finalOfferShare(offer, "https://example.test", lang);
    assert.ok(shared.message.includes("1,234.57 MXN"));
    assert.ok(shared.message.includes(offer.snapshot.terms));
    assert.equal(shared.sentByApplication, false);
    assert.deepEqual(offer, before);
  }
});
