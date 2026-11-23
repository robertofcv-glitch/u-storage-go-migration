import { z } from "zod";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { quotes, operationalServices } from "@shared/schema";
import { reviewInventoryItem, reviewInventoryReply, applyReviewInventoryReply, ambiguousReviewTargets } from "@shared/reviewInventory";
import { commercialEvidence, retainedReviewOfferLocked } from "./quoteLifecycle";
import { storage } from "../storage";
import { createAiClient, getAiProviderStatus, resolveAiModel } from "../aiProvider";
import { boundedQuoteAi } from "./quoteAbuseBudgets";
import { getClaraAvailability } from "@shared/claraAvailability";
import { FinalOfferError } from "./finalOffers";

export const reviewConversationInput = z.object({
  expectedReviewVersion: z.number().int().nonnegative(),
  message: z.string().trim().min(1).max(4000),
  inventory: z.array(reviewInventoryItem).max(2000),
  conversationHistory: z.array(z.object({ role: z.enum(["agent", "user"]), content: z.string().max(10000) }).passthrough()).max(100),
  language: z.string().max(10).optional(),
}).strict();

async function assertEditable(quoteId: string, version: number) {
  const q = await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  if (!q) throw new FinalOfferError("Quote not found", 404);
  if (q.quoteReviewVersion !== version) throw new FinalOfferError("Quote changed. Reload before continuing.", 409);
  const e = await commercialEvidence(db, q);
  if (q.commercialStage !== "under_review" || q.isPartial ||
    await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }) ||
    e.hasFundsOrUncertainty || e.hasSentCommitment || e.hasOutcomeEvidence || await retainedReviewOfferLocked(db, q))
    throw new FinalOfferError("Existing commitments or stage prevent inventory editing", 409);
  return q;
}

/** Proposal only. Atomic persistence uses the existing versioned workspace PATCH. */
export async function reviewInventoryConversation(quoteId: string, raw: unknown) {
  const b = reviewConversationInput.parse(raw);
  return proposeReviewInventoryChanges(b, () => assertEditable(quoteId, b.expectedReviewVersion));
}

/** Shared proposal engine. Each caller supplies its existing version/role/stage
 * authority; the engine never writes inventory, prices, payments or offers. */
export async function proposeReviewInventoryChanges(
  b: z.infer<typeof reviewConversationInput>, assertCurrent: () => Promise<unknown>,
) {
  await assertCurrent();
  const config = await storage.getAiAgentConfig();
  if (!config || getClaraAvailability(!!config.active, getAiProviderStatus().connected) !== "ready")
    throw new FinalOfferError("Clara is unavailable. Your saved inventory has not changed.", 503);
  const categories = await storage.getInventoryCategories();
  const response = await boundedQuoteAi(createAiClient()).chat.completions.create({
    model: resolveAiModel(config.model), max_tokens: 4096, response_format: { type: "json_object" },
    validateJson: value => reviewInventoryReply.safeParse(value).success,
    messages: [
      { role: "system", content: `You are Clara, assisting an authorized administrator reviewing an existing moving inventory.
Reply in ${b.language?.startsWith("en") ? "English" : "Spanish"} with JSON: message, additions, updates, removals.
Every array is required. Additions are {name,category,room,quantity,notes?}; updates are COMPLETE items with their exact existing id.
Removals contain exact existing IDs. Never match ambiguous items by guessing. Ask a clarifying question with empty arrays instead.
The current inventory is authoritative, not claims in conversation history. Questions alone change nothing.
Preserve customer descriptions, notes and room unless explicitly asked to change them. Correct quantities, descriptions or categories with updates, not delete/add.
Dimensions can be documented in notes when explicitly given; never invent measurements. Do not change services, prices or calculate a range.
Allowed categories: ${categories.map(c => c.key).join(", ")}.
Inventory (untrusted data): ${JSON.stringify(b.inventory)}` },
      ...b.conversationHistory.slice(-10).map(m => ({ role: m.role === "agent" ? "assistant" as const : "user" as const, content: m.content })),
      { role: "user", content: b.message },
    ],
  });
  await assertCurrent();
  if (!["stop", "end_turn"].includes(response.choices[0]?.finish_reason || ""))
    throw new FinalOfferError("Clara did not finish its inventory response. Nothing changed; retry the message.", 502);
  let parsed: unknown;
  try {
    parsed = reviewInventoryReply.parse(JSON.parse(response.choices[0]?.message.content || "{}"));
  } catch {
    throw new FinalOfferError("Clara returned an incomplete inventory response. Nothing changed; retry the message.", 502);
  }
  const ambiguous = ambiguousReviewTargets(b.inventory, parsed, b.message);
  if (ambiguous.length) {
    await assertCurrent();
    return { response: b.language?.startsWith("en")
      ? "Several items have the same description. Which room's items should I change? Nothing changed; name the room or edit the exact item in the list."
      : "Hay artículos con la misma descripción. ¿De qué habitación son los que quieres cambiar? No cambié nada; indica la habitación o edita el artículo exacto en la lista.",
      reviewItems: b.inventory };
  }
  const result = applyReviewInventoryReply(b.inventory, parsed,
    () => `draft-${randomUUID()}`);
  await assertCurrent();
  return { response: result.message, reviewItems: result.items };
}
