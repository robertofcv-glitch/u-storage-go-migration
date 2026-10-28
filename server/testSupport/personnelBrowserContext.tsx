import React, { createContext, useContext, useEffect, useState } from "react";
const Context = createContext<any>(null);
export function PersonnelCompanyFixture({ children }: { children: React.ReactNode }) {
  const [companyId, setCompanyId] = useState("company-a");
  const [role, setRole] = useState("owner");
  useEffect(() => {
    const listener = (e: any) => { if (e.detail.companyId) setCompanyId(e.detail.companyId); if (e.detail.role) { setRole(e.detail.role); (window as any).__personnelRole = e.detail.role; } };
    window.addEventListener("personnel-company", listener);
    return () => window.removeEventListener("personnel-company", listener);
  }, []);
  const permissions = role === "owner" ? ["company:read", "company:manage", "fleet:manage", "availability:manage", "dispatch:manage"] : ["company:read"];
  const active = { company: { id: companyId, companyName: companyId, operatingTimezone: "America/Mexico_City" },
    membership: { id: "synthetic", role, status: "active" }, permissions };
  return <Context.Provider value={{ active, can: (permission: string) => permissions.includes(permission) }}>{children}</Context.Provider>;
}
export const usePartnerCompany = () => useContext(Context);
export function DashboardLayout({ children }: { children: React.ReactNode }) { return <>{children}</>; }
