// Test-only entry; provider and API responses are synthetic, application guards
// and identity refresh are the real implementations.
import React from "react";
import { createRoot } from "react-dom/client";
import { Route, Switch } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import { AdminRoute } from "../../client/src/components/ProtectedRoute";
import AdminPlatformRoles from "../../client/src/pages/admin/AdminPlatformRoles";
import AdminQuotes from "../../client/src/pages/admin/AdminQuotes";
import AdminAssistedSales from "../../client/src/pages/admin/AdminAssistedSales";
import AdminQuoteStages from "../../client/src/pages/admin/AdminQuoteStages";
import AdminAssistedQuote from "../../client/src/pages/admin/AdminAssistedQuote";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";
import { useAssistedCaptureNavigation } from "../../client/src/hooks/useAssistedCaptureNavigation";

const fixtureLanguage = new URLSearchParams(window.location.search).get("lang") || sessionStorage.getItem("fixture-language") || "en";
sessionStorage.setItem("fixture-language", fixtureLanguage);
await i18n.changeLanguage(fixtureLanguage);
const client = new QueryClient({ defaultOptions: { queries: {
  retry: false, queryFn: async ({ queryKey }) => {
    const response = await fetch(String(queryKey[0]));
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    return response.json();
  },
} } });
(window as any).refreshFixtureIdentity = () => client.invalidateQueries({ queryKey: ["/api/impersonate/current"] });
function Routes() {
  useAssistedCaptureNavigation();
  return <AdminRoute><Switch>
      <Route path="/admin/dashboard/assisted-sales"><AdminAssistedSales /></Route>
      <Route path="/admin/dashboard/quote-stages"><AdminQuoteStages /></Route>
      <Route path="/admin/dashboard/roles/:id"><AdminPlatformRoles /></Route>
      <Route path="/admin/dashboard/quotes/assisted/:draftId"><AdminAssistedQuote /></Route>
      <Route path="/admin/dashboard/quotes/assisted"><AdminAssistedQuote /></Route>
      <Route path="/admin/dashboard/quotes"><AdminQuotes /></Route>
    </Switch></AdminRoute>;
}
createRoot(document.getElementById("root")!).render(
  <ClerkProvider><QueryClientProvider client={client}><PartnerCompanyProvider>
    <Routes />
  </PartnerCompanyProvider></QueryClientProvider></ClerkProvider>,
);
