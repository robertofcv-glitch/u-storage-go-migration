import { companyProfileSetup } from "./companyProfileSetup";

/** Company-wide access only. Never evidence of resource compliance, document
 * approval, dispatch fit, membership, or financial authority. */
export function companyOperationalAccess(profile: {
  partnerStatus?: string | null; operatingToolsOverride?: boolean | null;
  companyName?: unknown; onboardingComplete?: boolean | null;
}, relationshipActive = true) {
  const active = profile.partnerStatus === "active";
  const exception = active && profile.operatingToolsOverride === true;
  const profileComplete = companyProfileSetup(profile).complete;
  return { allowed: relationshipActive && active && (exception || profileComplete), exception, profileComplete,
    code: !relationshipActive ? "COMPANY_RELATIONSHIP_REQUIRED" : !active ? "COMPANY_NOT_ACTIVE" : exception ? "ADMINISTRATIVE_EXCEPTION" :
      profileComplete ? "ALLOWED" : "PROFILE_COMPLETION_REQUIRED" };
}
