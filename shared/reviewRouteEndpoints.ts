import { getStorageMoveContext, type StorageMoveQuoteLike } from "./storageMoveContext";

export type ReviewBranch = {
  id: string; name: string; brand: string; address: string; googlePlaceId: string;
  lat?: number | string | null; lng?: number | string | null;
};
type RouteQuote = StorageMoveQuoteLike & {
  fromPlaceId?: string | null; toPlaceId?: string | null;
  fromBranchId?: string | null; toBranchId?: string | null;
  finalReview?: { endpointIdentities?: Record<string, string | null | undefined> } | null;
};

/** Saved selectors outrank legacy direction. Text alone never identifies a warehouse. */
export function reviewRouteEndpoints(quote: RouteQuote, catalog: ReviewBranch[] = []) {
  const legacy = getStorageMoveContext(quote);
  const saved = quote.finalReview?.endpointIdentities;
  const raw = quote.storageBranchSnapshot as Partial<ReviewBranch> | null;
  const snapshot = raw?.id && raw.name ? {
    id: raw.id, name: raw.name, brand: raw.brand || quote.storageBranchBrand || "U-Storage",
    address: raw.address || quote.storageBranchAddress || "", googlePlaceId: raw.googlePlaceId || quote.storageBranchGooglePlaceId || "",
    lat: raw.lat, lng: raw.lng,
  } : null;
  const endpoint = (side: "from" | "to", retained: ReviewBranch | null | undefined) => {
    const branchKey = `${side}BranchId` as const;
    const placeKey = `${side}PlaceId` as const;
    const explicitBranch = saved && Object.prototype.hasOwnProperty.call(saved, branchKey)
      ? saved[branchKey] : quote[branchKey];
    const branchId = explicitBranch !== undefined ? explicitBranch : retained?.id ||
      (quote.storageMoveType === (side === "from" ? "out_of_storage" : "into_storage") ? quote.storageBranchId : null);
    const branch = branchId ? (retained?.id === branchId ? retained :
      snapshot?.id === branchId ? snapshot : catalog.find(item => item.id === branchId)) : null;
    const placeId = saved && Object.prototype.hasOwnProperty.call(saved, placeKey)
      ? saved[placeKey] : quote[placeKey];
    return { branchId: branchId || null, placeId: placeId || null, branch: branch || null,
      unspecified: explicitBranch === undefined && !branchId &&
        quote.storageMoveType === (side === "from" ? "out_of_storage" : "into_storage") };
  };
  return { from: endpoint("from", legacy.originBranch), to: endpoint("to", legacy.destinationBranch) };
}
