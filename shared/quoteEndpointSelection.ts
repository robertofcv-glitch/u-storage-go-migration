/**
 * Restore endpoint selectors from the server's persisted classification.
 * Derived fields are read-only: writes send only the two selectors.
 */
export function restoreQuoteEndpoints<T extends { id: string }>(quote: {
  storageBranchId?: string | null;
  storageMoveType?: string | null;
  storageBranchSnapshot?: T | null;
}) {
  const id = quote.storageBranchId || null;
  const fromBranchId = quote.storageMoveType === "out_of_storage" ? id : null;
  const toBranchId = quote.storageMoveType === "into_storage" ? id : null;
  const branch = id && quote.storageBranchSnapshot
    ? { ...quote.storageBranchSnapshot, id }
    : null;
  return {
    selection: { fromBranchId, toBranchId },
    branches: {
      from: fromBranchId ? branch : null,
      to: toBranchId ? branch : null,
    },
  };
}
