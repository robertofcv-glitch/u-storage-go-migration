import { useQuery } from "@tanstack/react-query";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { companyProfileSetup } from "@shared/companyProfileSetup";

export function usePartnerDetails(enabled = true) {
  const dispatchRequest = usePartnerRequest();
  const { active } = usePartnerCompany();
  return useQuery({
    queryKey: ["partner-company", active?.company.id, active?.membership.id, active?.membership.role, active?.membership.status, [...(active?.permissions || [])].sort().join(",")],
    queryFn: ({ signal }) => dispatchRequest<{ company: any; membership: any; permissions: string[] | Record<string, boolean>; setup?: ReturnType<typeof companyProfileSetup> }>("/api/partner/company", { signal }),
    enabled: enabled && !!active,
    retry: false,
    staleTime: 30000,
  });
}
