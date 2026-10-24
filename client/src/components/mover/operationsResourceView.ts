import type { PartnerCompany } from "@/contexts/PartnerCompanyContext";

/** Operations reuses resource views read-only; it never changes active membership. */
export type OperationsResourceView = { company: PartnerCompany; scope: string };
export function resourceRead(view: OperationsResourceView | undefined, resource: string) {
  return view ? `/api/admin/operations/partners/${encodeURIComponent(view.company.id)}/resources/${resource}` : `/api/partner/dispatch/${resource}`;
}
