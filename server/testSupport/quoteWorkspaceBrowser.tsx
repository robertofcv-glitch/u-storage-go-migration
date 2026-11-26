// Test-only entry: served by the isolated browser harness, never by app routes.
import React from "react";
import { PlatformSelect } from "../../client/src/components/ui/platform-select";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import i18n from "../../client/src/lib/i18n";
import AdminQuoteDetails from "../../client/src/pages/admin/AdminQuoteDetails";
import AdminQuotes from "../../client/src/pages/admin/AdminQuotes";
import AdminCommercialOverview from "../../client/src/pages/admin/AdminCommercialOverview";
import AdminAssistedSales from "../../client/src/pages/admin/AdminAssistedSales";
import AdminQuoteStages from "../../client/src/pages/admin/AdminQuoteStages";
import { AdminRoute } from "../../client/src/components/ProtectedRoute";
import { DashboardLayout } from "../../client/src/components/layout/DashboardLayout";
import { DashboardSection } from "../../client/src/components/DashboardSection";
import { getAdminSidebarLinks } from "../../client/src/lib/adminSidebar";
import AdminAssistedQuote from "../../client/src/pages/admin/AdminAssistedQuote";
import { Route, Switch, useLocation } from "wouter";
import ClientQuoteDetails from "../../client/src/pages/client/ClientQuoteDetails";
import ClientQuotes from "../../client/src/pages/client/ClientQuotes";
import "../../client/src/index.css";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import { useWorkflowStatuses } from "../../client/src/hooks/useWorkflowStatuses";
import { usePartnerStatuses } from "../../client/src/hooks/usePartnerStatuses";
import { useAssistedCaptureNavigation } from "../../client/src/hooks/useAssistedCaptureNavigation";

function StatusOptionsFixture() {
  const workflows = useWorkflowStatuses();
  const partners = usePartnerStatuses();
  return <div>
    <label>Partner status<PlatformSelect>{partners.getStatusOptions().map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</PlatformSelect></label>
    <label>Catalog status<PlatformSelect>{workflows.getStatusOptions().map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</PlatformSelect></label>
    <label>Commercial status<PlatformSelect>{workflows.getCommercialStatusOptions().map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</PlatformSelect></label>
  </div>;
}

const fixtureLanguage = new URLSearchParams(location.search).get("lang") || sessionStorage.getItem("fixture-language") || "en";
sessionStorage.setItem("fixture-language", fixtureLanguage);
await i18n.changeLanguage(fixtureLanguage);
const queryClient = new QueryClient({ defaultOptions: { queries: {
  retry: false, refetchOnWindowFocus: false,
  queryFn: async ({ queryKey }) => {
    const response = await fetch(String(queryKey[0]));
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    return response.json();
  },
} } });
(window as any).fixtureRefreshIdentity = () => queryClient.invalidateQueries({ queryKey: ["/api/impersonate/current"] });
(window as any).fixtureRefreshQuote = (id: string) => queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${id}`] });
function AdminQuoteRoutes() {
  useAssistedCaptureNavigation();
  const [, navigate] = useLocation();
  (window as any).fixtureNavigate = navigate;
  return <AdminRoute><DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><DashboardSection><Switch>
    <Route path="/admin/dashboard/commercial-overview"><AdminCommercialOverview /></Route>
    <Route path="/admin/dashboard/assisted-sales"><AdminAssistedSales /></Route>
    <Route path="/admin/dashboard/quote-stages"><AdminQuoteStages /></Route>
    <Route path="/admin/dashboard/quotes/assisted"><AdminAssistedQuote /></Route>
    <Route path="/admin/dashboard/quotes/assisted/:draftId"><AdminAssistedQuote /></Route>
    <Route path="/admin/dashboard/quotes"><AdminQuotes /></Route>
    <Route path="/admin/dashboard/quotes/:quoteId"><AdminQuoteDetails /></Route>
  </Switch></DashboardSection></DashboardLayout></AdminRoute>;
}
const Page = location.pathname === "/__quote-status-hooks" ? StatusOptionsFixture
  : ["/admin/dashboard/commercial-overview", "/admin/dashboard/quotes", "/admin/dashboard/assisted-sales", "/admin/dashboard/quote-stages"].some(path => location.pathname.startsWith(path)) ? AdminQuoteRoutes
  : location.pathname.startsWith("/admin") ? AdminQuoteDetails
    : location.pathname === "/dashboard/quotes" ? ClientQuotes : ClientQuoteDetails;
createRoot(document.getElementById("root")!).render(
  <ClerkProvider><QueryClientProvider client={queryClient}><PartnerCompanyProvider><Page /></PartnerCompanyProvider></QueryClientProvider></ClerkProvider>,
);
