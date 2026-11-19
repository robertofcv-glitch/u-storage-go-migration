import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { Route, Switch } from "wouter";
import { AdminRoute } from "../../client/src/components/ProtectedRoute";
import AdminCommunications from "../../client/src/pages/admin/AdminCommunications";
import AdminCommunicationSettings from "../../client/src/pages/admin/AdminCommunicationSettings";
import AdminInbox from "../../client/src/pages/admin/AdminInbox";
import AdminWhatsAppInboxRedirect from "../../client/src/pages/admin/AdminWhatsAppInboxRedirect";
import AdminWhatsAppInbox from "../../client/src/pages/admin/AdminWhatsAppInbox";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage("en");
const client = new QueryClient({ defaultOptions: { queries: { retry: false,
  queryFn: async ({ queryKey }) => {
    const response = await fetch(String(queryKey[0]));
    if (!response.ok) throw new Error("Synthetic request failed");
    return response.json();
  },
} } });
createRoot(document.getElementById("root")!).render(
  <ClerkProvider><QueryClientProvider client={client}><PartnerCompanyProvider>
    <AdminRoute><Switch>
      <Route path="/admin/dashboard/communications" component={AdminCommunications} />
      <Route path="/admin/dashboard/communication-settings" component={AdminCommunicationSettings} />
      <Route path="/admin/dashboard/inbox" component={AdminInbox} />
      <Route path="/admin/dashboard/whatsapp-inbox/legacy" component={AdminWhatsAppInbox} />
      <Route path="/admin/dashboard/whatsapp-inbox" component={AdminWhatsAppInboxRedirect} />
    </Switch></AdminRoute>
  </PartnerCompanyProvider></QueryClientProvider></ClerkProvider>,
);
