import { quoteBrowserSession as sessionStorage } from "./quoteBrowserSession";

import { clearManagedQuoteDraft } from "./managedSignup";
import { rememberQuoteReceipt } from "./quoteReceiptHistory";

export function restartQuote(surface: string, reservation = false): string {
  for (const key of sessionStorage.keys()) {
    if (key.startsWith("quote_storage_receipt_")) sessionStorage.removeItem(key);
  }
  const key = reservation ? "ruku_reservation_quote_session_id" : "ruku_quote_session_id";
  const previous = sessionStorage.getItem(key);
  if (previous) {
    sessionStorage.removeItem(`ruku_partial_quote_${previous}`);
    sessionStorage.removeItem(`ruku_quote_draft_${previous}`);
  }
  clearManagedQuoteDraft();
  sessionStorage.removeItem("quote_submission_receipt");
  rememberQuoteReceipt(surface, "");
  const next = `${reservation ? "reservation_" : ""}qs_${crypto.randomUUID()}`;
  sessionStorage.setItem(key, next);
  return next;
}
