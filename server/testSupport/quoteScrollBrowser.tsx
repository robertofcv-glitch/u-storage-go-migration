import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import AdminQuotes from "../../client/src/pages/admin/AdminQuotes";
import i18n from "../../client/src/lib/i18n";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import { DashboardLayout } from "../../client/src/components/layout/DashboardLayout";
import "../../client/src/index.css";

await i18n.changeLanguage("es");
const client = new QueryClient({ defaultOptions: { queries: {
  retry: false, refetchOnWindowFocus: false,
  queryFn: async ({ queryKey }) => (await fetch(String(queryKey[0]))).json(),
} } });
createRoot(document.getElementById("root")!).render(
  <ClerkProvider><QueryClientProvider client={client}><PartnerCompanyProvider>
    <DashboardLayout userType="admin" links={[]}><AdminQuotes /></DashboardLayout>
  </PartnerCompanyProvider></QueryClientProvider></ClerkProvider>,
);
