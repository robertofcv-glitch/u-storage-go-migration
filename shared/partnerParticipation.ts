import { moverLifecycle } from "./moverLifecycle";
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
  profile: { partnerStatus: string | null },
  settings: ParticipationSettings | null | undefined,
  method: PartnerSourcingMethod,
  companyActive = true,
) {
  return companyActive && moverLifecycle(profile.partnerStatus) === "active" &&
    !!settings?.enabled && settings[method] === true;
}
