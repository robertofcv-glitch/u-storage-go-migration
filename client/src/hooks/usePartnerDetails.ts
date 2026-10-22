import { useQuery } from "@tanstack/react-query";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { dispatchRequest } from "@/components/mover/dispatchApi";

export function usePartnerDetails() {
  const { active } = usePartnerCompany();
  return useQuery({
    queryKey: ["partner-company", active?.company.id],
    queryFn: ({ signal }) => dispatchRequest<{ company: any; membership: any; permissions: string[] | Record<string, boolean> }>("/api/partner/company", { signal }),
    enabled: !!active,
    staleTime: 30000,
  });
}
