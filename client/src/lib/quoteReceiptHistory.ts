import { quoteBrowserSession as sessionStorage } from "./quoteBrowserSession";

// Only a public reference is retained, scoped to this browser history entry.
// A reference never authorizes private quote access.
export function readQuoteReceipt(surface: string): string {
  const receipt = window.history.state?.quoteReceipt;
  if (receipt?.surface === surface && typeof receipt.reference === "string" && receipt.reference) return receipt.reference;
  return sessionStorage.getItem(`quote_latest_receipt_${surface}`) ||
    (surface === "public" ? sessionStorage.getItem("quote_submission_receipt") : "") || "";
}

export function rememberQuoteReceipt(surface: string, reference: string): void {
  if (reference) sessionStorage.setItem(`quote_latest_receipt_${surface}`, reference);
  else sessionStorage.removeItem(`quote_latest_receipt_${surface}`);
  if (reference) {
    let history: string[] = [];
    try { history = JSON.parse(sessionStorage.getItem("quote_reference_history") || "[]"); } catch {}
    sessionStorage.setItem("quote_reference_history", JSON.stringify(
      [reference, ...history.filter(value => value !== reference)].slice(0, 10)));
  }
  window.history.replaceState({
    ...window.history.state, quoteReceipt: { surface, reference },
  }, "", window.location.href);
}
