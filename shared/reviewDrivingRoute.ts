import { reviewRouteEndpoints } from "./reviewRouteEndpoints";

export type RoutePoint = { lat: number; lng: number };
export type SavedRouteEndpoints = ReturnType<typeof reviewRouteEndpoints>;
export function savedRouteIdentity(fromAddress: string, toAddress: string, endpoints?: SavedRouteEndpoints) {
  return JSON.stringify([fromAddress.trim(), toAddress.trim(), ...(["from", "to"] as const).map(side => [
    endpoints?.[side].placeId || "", endpoints?.[side].branchId || "",
    endpoints?.[side].branch?.address || "", endpoints?.[side].branch?.googlePlaceId || "",
  ])]);
}
export type ReviewDrivingRoute = {
  quoteId: string;
  endpointIdentity: string;
} & ({
  success: true; path: RoutePoint[]; distanceKm: number; durationMinutes: number;
  departureTime: string; timeZone: string;
} | {
  success: false; code: string; distanceKm: null; durationMinutes: null;
});
