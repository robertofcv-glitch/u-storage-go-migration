import type { ReactNode } from "react";
import { useSearch } from "wouter";
import { partnerCan } from "@shared/partnerAccess";

declare global { interface Window { setupTestCompany: string; setupTestMembershipIds: Record<string, string> } }
// Test-only synthetic context: never imported by production code.
export function usePartnerCompany() {
  const params = new URLSearchParams(useSearch());
  const id = params.get("partnerCompany") || window.setupTestCompany;
  const role = params.get("role") || "owner";
  return {
    active: { company: { id, companyName: "Synthetic Mover" }, membership: { id: window.setupTestMembershipIds?.[id] || `${id}-${role}`, role, status: "active" }, permissions: [] },
    can: (permission: string) => partnerCan(role, permission),
  };
}
export function DashboardLayout({ children }: { children: ReactNode }) { return <main className="mx-auto max-w-6xl p-3">{children}</main>; }
