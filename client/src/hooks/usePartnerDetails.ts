import { useQuery } from "@tanstack/react-query";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";

export function usePartnerDetails() {
  const dispatchRequest = usePartnerRequest();
  const { active } = usePartnerCompany();
  return useQuery({
    queryKey: ["partner-company", active?.company.id],
    queryFn: ({ signal }) => dispatchRequest<{ company: any; membership: any; permissions: string[] | Record<string, boolean> }>("/api/partner/company", { signal }),
    enabled: !!active,
    staleTime: 30000,
  });
}
