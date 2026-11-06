import React, { createContext, useContext, useEffect, useState } from "react";
const Context = createContext<any>(null);
export function DocumentCompanyFixture({ children }: { children: React.ReactNode }) {
  const [id, setId] = useState("company-a");
  const [role, setRole] = useState("owner");
  useEffect(() => {
    const listener = (event: any) => { if (event.detail.id) setId(event.detail.id); if (event.detail.role) setRole(event.detail.role); };
    window.addEventListener("document-company", listener);
    return () => window.removeEventListener("document-company", listener);
  }, []);
  const access = { company: { id, companyName: id }, membership: { role }, permissions: role === "owner" ? ["company:read", "company:manage"] : ["company:read"] };
  return <Context.Provider value={{ active: access, can: (permission: string) => access.permissions.includes(permission) }}><React.Fragment key={`${id}:${role}`}>{children}</React.Fragment></Context.Provider>;
}
export const usePartnerCompany = () => useContext(Context);
export function DashboardLayout({ children }: { children: React.ReactNode }) { return <>{children}</>; }
const identityFixture = { sessionId: "synthetic-document-session", data: {
  user: { id: "synthetic-document-operator", activePlatformRole: "operations", effectivePermissions: ["module:companies", "action:companies:manage"] },
  isImpersonated: false,
} };
export const useCurrentIdentity = () => identityFixture;
export const useAuth = () => ({ sessionData: identityFixture.data, identityError: null });
