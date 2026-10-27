/** Matches self-service onboarding: other business fields remain optional. */
export function companyProfileSetup(profile: { companyName?: unknown; onboardingComplete?: boolean | null } | null | undefined) {
  const validName = typeof profile?.companyName === "string" && profile.companyName.trim().length > 0 && profile.companyName.trim().length <= 200;
  return {
    requirementsMet: validName,
    complete: validName && profile?.onboardingComplete === true,
    needsReconciliation: validName && profile?.onboardingComplete !== true,
    unmetRequirements: validName ? [] : [{
      field: "companyName",
      en: "Company name (1–200 nonblank characters)",
      es: "Nombre de la empresa (1–200 caracteres, no vacío)",
    }],
  };
}
