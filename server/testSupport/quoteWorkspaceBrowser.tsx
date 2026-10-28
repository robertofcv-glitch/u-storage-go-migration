// Test-only entry: served by the isolated browser harness, never by app routes.
import React from "react";
import { PlatformSelect } from "../../client/src/components/ui/platform-select";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import i18n from "../../client/src/lib/i18n";
import AdminQuoteDetails from "../../client/src/pages/admin/AdminQuoteDetails";
import AdminQuotes from "../../client/src/pages/admin/AdminQuotes";
import AdminAssistedQuote from "../../client/src/pages/admin/AdminAssistedQuote";
import { Route } from "wouter";
import ClientQuoteDetails from "../../client/src/pages/client/ClientQuoteDetails";
import ClientQuotes from "../../client/src/pages/client/ClientQuotes";
import "../../client/src/index.css";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import { useWorkflowStatuses } from "../../client/src/hooks/useWorkflowStatuses";
import { usePartnerStatuses } from "../../client/src/hooks/usePartnerStatuses";

function StatusOptionsFixture() {
  const workflows = useWorkflowStatuses();
  const partners = usePartnerStatuses();
  return <div>
    <label>Partner status<PlatformSelect>{partners.getStatusOptions().map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</PlatformSelect></label>
    <label>Catalog status<PlatformSelect>{workflows.getStatusOptions().map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</PlatformSelect></label>
    <label>Commercial status<PlatformSelect>{workflows.getCommercialStatusOptions().map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</PlatformSelect></label>
  </div>;
}

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en");
const queryClient = new QueryClient({ defaultOptions: { queries: {
  retry: false, refetchOnWindowFocus: false,
  queryFn: async ({ queryKey }) => {
    const response = await fetch(String(queryKey[0]));
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    return response.json();
  },
} } });
function AdminQuoteRoutes() {
  return <>
    <Route path="/admin/dashboard/quotes"><AdminQuotes /></Route>
    <Route path="/admin/dashboard/quotes/:quoteId"><AdminQuoteDetails /></Route>
    <Route path="/admin/dashboard/quotes/assisted/:draftId"><AdminAssistedQuote /></Route>
  </>;
}
const Page = location.pathname === "/__quote-status-hooks" ? StatusOptionsFixture
  : location.pathname.startsWith("/admin/dashboard/quotes") ? AdminQuoteRoutes
  : location.pathname.startsWith("/admin") ? AdminQuoteDetails
    : location.pathname === "/dashboard/quotes" ? ClientQuotes : ClientQuoteDetails;
createRoot(document.getElementById("root")!).render(
  <ClerkProvider><QueryClientProvider client={queryClient}><PartnerCompanyProvider><Page /></PartnerCompanyProvider></QueryClientProvider></ClerkProvider>,
);
