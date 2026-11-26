// Isolated browser entry only; never imported by production routes.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { useLocation } from "wouter";
import i18n from "../../client/src/lib/i18n";
import { AdminCommercialLifecycle } from "../../client/src/components/quote/AdminCommercialLifecycle";
import AdminServiceDetails from "../../client/src/pages/admin/AdminServiceDetails";
import AdminServices, { AdminServiceOverview, AdminServiceStages } from "../../client/src/pages/admin/AdminServices";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import { DashboardLayout } from "../../client/src/components/layout/DashboardLayout";
import { getAdminSidebarLinks } from "../../client/src/lib/adminSidebar";
import "../../client/src/index.css";

const fixtureLanguage = new URLSearchParams(location.search).get("lang") || sessionStorage.getItem("fixture-language") || "en";
sessionStorage.setItem("fixture-language", fixtureLanguage);
await i18n.changeLanguage(fixtureLanguage);
const qc = new QueryClient({ defaultOptions: { queries: { retry: false, queryFn: async ({ queryKey }) => {
  const r = await fetch(String(queryKey[0])); if (!r.ok) throw new Error("Fixture request failed"); return r.json();
} } } });
function App() {
  const [path] = useLocation();
  if (path === "/admin/dashboard/service-overview") return <AdminServiceOverview />;
  if (path === "/admin/dashboard/service-stages") return <AdminServiceStages />;
  if (path === "/admin/dashboard/quotes/source") return <main className="p-4"><AdminCommercialLifecycle quoteId="source"
    activeTab="finance" lang={i18n.language === "es" ? "es" : "en"}
    quote={{ id: "source", commercialStage: "confirmed", workflowMode: "dispatch" }} /></main>;
  if (path === "/admin/dashboard/services") return <AdminServices />;
  return path.includes("/services/")
    ? <AdminServiceDetails />
    : <main className="p-4"><AdminCommercialLifecycle quoteId="handoff-quote" lang={i18n.language === "es" ? "es" : "en"}
      quote={{ id: "handoff-quote", commercialStage: "confirmed", workflowStatus: "closed_won", workflowMode: "dispatch" }} /></main>;
}
const root = document.getElementById("root")!;
const app = root.hasAttribute("data-persistent-dashboard")
  ? <DashboardLayout userType="admin" links={getAdminSidebarLinks(i18n.language)}><App /></DashboardLayout>
  : <App />;
createRoot(root).render(
  <ClerkProvider><QueryClientProvider client={qc}><PartnerCompanyProvider>
    {app}
  </PartnerCompanyProvider></QueryClientProvider></ClerkProvider>,
);
