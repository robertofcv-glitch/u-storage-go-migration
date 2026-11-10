// Isolated browser entry only; never imported by production routes.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { useLocation } from "wouter";
import i18n from "../../client/src/lib/i18n";
import { AdminCommercialLifecycle } from "../../client/src/components/quote/AdminCommercialLifecycle";
import AdminServiceDetails from "../../client/src/pages/admin/AdminServiceDetails";
import AdminServices from "../../client/src/pages/admin/AdminServices";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en");
const qc = new QueryClient({ defaultOptions: { queries: { retry: false, queryFn: async ({ queryKey }) => {
  const r = await fetch(String(queryKey[0])); if (!r.ok) throw new Error("Fixture request failed"); return r.json();
} } } });
function App() {
  const [path] = useLocation();
  if (path === "/admin/dashboard/services") return <AdminServices />;
  return path.includes("/services/")
    ? <AdminServiceDetails />
    : <main className="p-4"><AdminCommercialLifecycle quoteId="handoff-quote" lang={i18n.language === "es" ? "es" : "en"}
      quote={{ id: "handoff-quote", commercialStage: "confirmed", workflowStatus: "closed_won", workflowMode: "dispatch" }} /></main>;
}
createRoot(document.getElementById("root")!).render(
  <ClerkProvider><QueryClientProvider client={qc}><PartnerCompanyProvider><App /></PartnerCompanyProvider></QueryClientProvider></ClerkProvider>,
);
