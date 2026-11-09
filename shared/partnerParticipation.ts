import { companyOperationalAccess } from "./companyOperationalAccess";
export type ParticipationSettings = {
  enabled: boolean;
  directAllocation: boolean;
  bidding: boolean;
  version: number;
};
export type PartnerSourcingMethod = "directAllocation" | "bidding";

export function participationView(settings?: ParticipationSettings | null) {
  return {
    reviewed: !!settings,
    enabled: settings?.enabled ?? false,
    directAllocation: settings?.directAllocation ?? false,
    bidding: settings?.bidding ?? false,
    version: settings?.version ?? 0,
  };
}

/** Internal designation never substitutes for review, resources or acceptance. */
export function isPartnerEligible(
  profile: Parameters<typeof companyOperationalAccess>[0],
  settings: ParticipationSettings | null | undefined,
  method: PartnerSourcingMethod,
  companyActive = true,
) {
  return companyOperationalAccess(profile, companyActive).allowed &&
    !!settings?.enabled && settings[method] === true;
}
