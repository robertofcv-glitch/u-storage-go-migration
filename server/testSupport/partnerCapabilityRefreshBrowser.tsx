import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { PartnerCompanyProvider, usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { useOperationalSetup } from "@/hooks/useOperationalSetup";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";

function Resource() {
  const access = useOperationalSetup();
  const request = usePartnerRequest();
  const [draft, setDraft] = useState("");
  const resource = useQuery({ queryKey: ["mover-work", access.companyId], enabled: access.canRead,
    queryFn: ({ signal }) => request<{ method: string }>("/api/partner/work", { signal }), retry: false });
  return <section><p>Company: {access.companyId}</p><p>Can edit: {String(access.can("fleet:manage"))}</p>
    <p>Method: {resource.isError ? "technical error" : resource.data?.method}</p>
    <label>Unsaved draft<input value={draft} onChange={e => setDraft(e.target.value)} /></label></section>;
}
function Workspace() {
  const company = usePartnerCompany();
  if (company.switching || company.loading) return <p>Checking access</p>;
  if (!company.active || company.error) return <p>No authorized company</p>;
  return <Resource />;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}>
  <PartnerCompanyProvider><Workspace /></PartnerCompanyProvider>
</QueryClientProvider>);
