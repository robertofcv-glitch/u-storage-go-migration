// Only a public reference is retained, scoped to this browser history entry.
// A reference never authorizes private quote access.
export function readQuoteReceipt(surface: string): string {
  const receipt = window.history.state?.quoteReceipt;
  return receipt?.surface === surface && typeof receipt.reference === "string" ? receipt.reference : "";
}

export function rememberQuoteReceipt(surface: string, reference: string): void {
  window.history.replaceState({
    ...window.history.state, quoteReceipt: { surface, reference },
  }, "", window.location.href);
}
