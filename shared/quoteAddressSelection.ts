/** Place IDs identify a chosen location; address text alone is not selection. */
export function selectedPlaceId(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,300}$/.test(value) ? value : undefined;
}

type AddressInput = {
  fromAddress?: string; toAddress?: string;
  fromPlaceId?: unknown; toPlaceId?: unknown;
};
type AddressQuote = {
  fromAddress?: string; toAddress?: string;
  finalReview?: Record<string, any> | null;
};

/** Bind saved selections to exact text. Legacy unpaired IDs require selection
 * again; never infer confirmation merely from a nonempty address or coordinates.
 */
export function restoredAddressPlaceId(quote: AddressQuote, side: "from" | "to"): string | undefined {
  const identities = quote.finalReview?.endpointIdentities;
  const address = quote[`${side}Address`];
  return typeof address === "string" && address.trim().length > 0 && identities?.[`${side}Address`] === address
    ? selectedPlaceId(identities?.[`${side}PlaceId`]) : undefined;
}

/** Draft-only metadata update. Merge other review evidence without accepting a
 * caller-authored finalReview object. Omitted IDs survive only unchanged text.
 */
export function draftAddressReview(input: AddressInput, previous: AddressQuote = {}) {
  const identities = { ...previous.finalReview?.endpointIdentities };
  for (const side of ["from", "to"] as const) {
    const address = input[`${side}Address`] ?? previous[`${side}Address`];
    const provided = input[`${side}PlaceId`];
    identities[`${side}Address`] = address;
    identities[`${side}PlaceId`] = (provided !== undefined
      ? selectedPlaceId(provided)
      : address === previous[`${side}Address`] ? restoredAddressPlaceId(previous, side) : undefined) ?? null;
  }
  return { ...previous.finalReview, endpointIdentities: identities };
}
