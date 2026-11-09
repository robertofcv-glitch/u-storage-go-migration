import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { usePartnerDetails } from "@/hooks/usePartnerDetails";
import type { PartnerPermission } from "@shared/partnerAccess";
import { companyProfileSetup } from "@shared/companyProfileSetup";
import { companyOperationalAccess } from "@shared/companyOperationalAccess";

/** Profile evidence and role grants are separate; neither grants approval. */
export function useOperationalSetup(staffView = false) {
  const membership = usePartnerCompany();
  const details = usePartnerDetails(!staffView);
  const data = !staffView && !details.isError && details.data?.company.id === membership.active?.company.id
    && details.data?.membership.id === membership.active?.membership.id
    && details.data?.membership.role === membership.active?.membership.role
    && details.data?.membership.status === "active" ? details.data : undefined;
  const grants = data?.permissions;
  const hasRole = (permission: PartnerPermission) => !staffView && membership.can(permission)
    && !!grants && (Array.isArray(grants) ? grants.includes(permission) || grants.includes("*") : !!grants[permission] || !!grants["*"]);
  const setup = data ? data.setup || companyProfileSetup(data.company) : undefined;
  const status = data?.company.partnerStatus;
  const operational = data ? companyOperationalAccess(data.company) : undefined;
  const administrativeOverride = operational?.exception === true;
  const approved = status === "active";
  const canRead = staffView || !!data && hasRole("company:read")
    && !["suspended", "inactive"].includes(status || "");
  const can = (permission: PartnerPermission) => canRead && operational?.allowed === true && hasRole(permission);
  return {
    staffView, setup, approved, administrativeOverride, operationallyActive: operational?.allowed === true, canRead, can, hasRole,
    canComplete: hasRole("company:manage") && !["suspended", "inactive"].includes(status || ""),
    companyId: membership.active?.company.id || "",
    loading: !staffView && details.isLoading,
    unavailable: !staffView && !details.isLoading && !data,
    denied: !staffView && [401, 403].includes(Number((details.error as { status?: number })?.status)),
    retry: () => details.refetch(),
  };
}

export type OperationalSetup = ReturnType<typeof useOperationalSetup>;
