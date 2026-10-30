// Isolated entry only; real pages and shell, synthetic identity and API responses.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { Route } from "wouter";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import { AdminRoute } from "../../client/src/components/ProtectedRoute";
import { DashboardLayout } from "../../client/src/components/layout/DashboardLayout";
import { getAdminSidebarLinks } from "../../client/src/lib/adminSidebar";
import AdminAssistedQuote from "../../client/src/pages/admin/AdminAssistedQuote";
import Quote from "../../client/src/pages/Quote";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en");
const client = new QueryClient({ defaultOptions: { queries: { retry: false,
  queryFn: async ({ queryKey }) => {
    const response = await fetch(String(queryKey[0]));
    if (!response.ok) throw new Error("Synthetic request failed");
    return response.json();
  },
} } });
createRoot(document.getElementById("root")!).render(
  <ClerkProvider><QueryClientProvider client={client}><PartnerCompanyProvider>
    {location.pathname.startsWith("/admin") ? <AdminRoute><DashboardLayout userType="admin" links={getAdminSidebarLinks(i18n.language)}>
      <Route path="/admin/dashboard/quotes/assisted/:draftId"><AdminAssistedQuote /></Route>
      <Route path="/admin/dashboard/quotes/assisted"><AdminAssistedQuote /></Route>
    </DashboardLayout></AdminRoute> : <Quote />}
  </PartnerCompanyProvider></QueryClientProvider></ClerkProvider>,
);
