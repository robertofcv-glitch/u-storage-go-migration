import { z } from "zod";

export const administrativeProgressionInput = z.object({
  key: z.string().uuid(),
  action: z.enum(["advance", "reopen"]),
  acknowledgeNoSend: z.literal(true),
  notes: z.string().trim().max(2000).optional(),
}).strict();

type ProgressionQuote = {
  isPartial?: boolean | null; commercialStage?: string | null; commercialState?: string | null;
  workflowStatus?: string | null; advancedWithoutSending?: boolean; finalReview?: any;
};
export function administrativeProgressionAvailable(quote: ProgressionQuote): boolean {
  if (quote.isPartial) return false;
  if (quote.commercialStage) return ["submitted_new", "under_review", "sent"].includes(quote.commercialStage);
  // Submitted legacy rows may have no formal commercial stage. Administrative
  // placement still must not reopen an actual sent/terminal workflow.
  return !/sent|awaiting_decision|accepted_pending|confirmed|completed|closed|cancelled|lost|paid/.test(
    quote.workflowStatus || quote.commercialState || "");
}
/** Administrative work placement is never evidence of email delivery or money. */
export function administrativelyAdvanced(quote: ProgressionQuote): boolean {
  return administrativeProgressionAvailable(quote) &&
    (quote.advancedWithoutSending === true ||
      ["advanced_without_sending", "delivery_confirmed"].includes(quote.finalReview?.administrativeProgression?.kind));
}

/** Delivery evidence stays truthful; the team's next-stage placement is manual. */
export function manualSendConfirmationPending(quote: ProgressionQuote): boolean {
  return (quote.commercialStage ?? quote.commercialState) === "sent" &&
    quote.finalReview?.manualSendConfirmationRequired === true && !administrativelyAdvanced(quote);
}

const OUTCOME_STAGES = ["confirmed", "completed", "cancelled", "lost"];
/** Team work-queue placement shared by Sales and the quote page. Returns null
 * when the stored/classified commercial stage already applies. This never
 * changes the stored classification used by guards, finance or delivery. */
export function administrativePlacement(quote: ProgressionQuote): "under_review" | "sent" | "confirmed" | "lost" | null {
  // Explicit staff placement never changes paid, sent or customer-acceptance evidence.
  const outcome = quote.finalReview?.administrativeOutcome;
  if (!quote.isPartial && outcome?.kind === "advanced_with_warnings" && outcome?.actorId && outcome?.recordedAt &&
      ["confirmed", "lost"].includes(outcome.target) &&
      !["completed", "cancelled", "lost"].includes(quote.commercialState ?? quote.commercialStage ?? ""))
    return outcome.target;
  // Booked, performed or closed outcomes stay authoritative.
  if (OUTCOME_STAGES.includes(quote.commercialState ?? quote.commercialStage ?? "")) return null;
  if (manualSendConfirmationPending(quote)) return "under_review";
  if (administrativelyAdvanced(quote)) return "sent";
  return null;
}
export function administrativeWorkStage<S extends string>(stage: S, quote: ProgressionQuote): S | "under_review" | "sent" | "confirmed" | "lost" {
  if (["completed", "cancelled", "lost"].includes(stage)) return stage;
  return administrativePlacement({ ...quote, commercialState: quote.commercialState ?? stage }) ?? stage;
}
