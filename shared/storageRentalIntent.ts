/**
 * A moving quote does not require a storage reservation. At each wizard save,
 * record the absence of a selected unit explicitly rather than leaving the
 * rental decision unset. Selecting a unit expresses intent, not confirmation.
 */
export function storageRentalIntentForQuote(
  contractStatus: string | null | undefined,
  selectedUnit: { code?: string } | null | undefined,
): "reserve" | "no_reservation" {
  return contractStatus === "needs_unit" && selectedUnit?.code
    ? "reserve"
    : "no_reservation";
}
