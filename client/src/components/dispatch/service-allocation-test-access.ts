export function useOperationalSetup() {
  return { can: () => true };
}
export function usePartnerCompany() {
  return { active: { company: { id: new URLSearchParams(window.location.search).get("company") || "company-1" } } };
}
