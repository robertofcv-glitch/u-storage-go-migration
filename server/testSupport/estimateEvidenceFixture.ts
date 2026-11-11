import { eq } from "drizzle-orm";
import { quotes, inventoryItems } from "@shared/schema";
import { estimateInputs } from "@shared/estimateEvidence";

/** Synthetic prior-input evidence for tests that intentionally exercise recalculation. */
export async function seedChangedEstimateEvidence(db: any, q: any) {
  const items = await db.select().from(inventoryItems).where(eq(inventoryItems.quoteId, q.id));
  const original = { low: "1000.00", high: "2000.00", currency: "MXN",
    inputs: estimateInputs({ ...q, fromAddress: "Synthetic original pickup before edit" }, items),
    evidenceId: `synthetic:${q.id}`, provenance: "synthetic_test_calculation" };
  await db.update(quotes).set({ finalReview: { ...q.finalReview, estimateHistory: { original, previous: null, staleChanges: ["origin"] } } })
    .where(eq(quotes.id, q.id));
}
