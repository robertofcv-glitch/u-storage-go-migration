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
  if (quote.commercialStage) return ["submitted_new", "under_review"].includes(quote.commercialStage);
  // Submitted legacy rows may have no formal commercial stage. Administrative
  // placement still must not reopen an actual sent/terminal workflow.
  return !/sent|awaiting_decision|accepted_pending|confirmed|completed|closed|cancelled|lost|paid/.test(
    quote.workflowStatus || quote.commercialState || "");
}
/** Administrative work placement is never evidence of email delivery or money. */
export function administrativelyAdvanced(quote: ProgressionQuote): boolean {
  return administrativeProgressionAvailable(quote) &&
    (quote.advancedWithoutSending === true || quote.finalReview?.administrativeProgression?.kind === "advanced_without_sending");
}
