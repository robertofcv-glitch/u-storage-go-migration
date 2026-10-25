export function usePartnerCompany() {
  // Browser fixture only: this bypasses auth claims and supplies a deterministic
  // company context so the rendered UI can be tested without Clerk.
  const role = new URLSearchParams(window.location.search).get("role") || "owner";
  return {
    active: {
      company: { id: "company-54", companyName: "Mudanzas Horizonte", operatingTimezone: "America/Mexico_City" },
      membership: { id: `membership-${role}`, role, status: "active" },
      permissions: ["*"],
    },
    companies: [],
    loading: false,
    error: false,
    can: () => true,
    switchCompany: () => undefined,
    switching: false,
    switchError: false,
    refetch: () => undefined,
  };
}
