export function usePartnerCompany() {
  // Deterministic test context; no Clerk identity claims are used.
  return {
    active: {
      company: { id: "company-54", companyName: "Mudanzas Horizonte", operatingTimezone: "America/Mexico_City" },
      membership: { id: "membership-operative", role: "operative", status: "active" },
      permissions: ["own:read", "assigned-jobs:read"],
    },
    companies: [],
    loading: false,
    error: false,
    can: (permission: string) => ["own:read", "assigned-jobs:read"].includes(permission),
    switchCompany: () => undefined,
    switching: false,
    switchError: false,
    refetch: () => undefined,
  };
}
