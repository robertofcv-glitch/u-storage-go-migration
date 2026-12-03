// Isolated fixture: real editors and live contest share a browser query cache.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import AdminAdminDetails from "../../client/src/pages/admin/AdminAdminDetails";
import AdminUserDetails from "../../client/src/pages/admin/AdminUserDetails";
import ContestTab from "../../client/src/components/admin/contest/ContestTab";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage("es");
const client = new QueryClient({ defaultOptions: { queries: {
  retry: false, refetchOnWindowFocus: false,
  queryFn: async ({ queryKey }) => {
    const response = await fetch(String(queryKey[0]));
    if (!response.ok) throw new Error("Fixture request failed");
    return response.json();
  },
} } });
(window as any).seedFrozenContestCache = () => {
  client.setQueryData(["/api/admin/contests", "retained-scope", "photo", "old"], { name: "Frozen Edgar" });
  client.setQueryData(["/api/admin/contests", "retained-scope", "email-photo", "old"], { name: "Frozen Edgar" });
};
(window as any).contestCache = () => client.getQueryCache().getAll().map(q => ({
  key: q.queryKey, invalidated: q.state.isInvalidated, data: q.state.data,
}));
const Editor = location.pathname.includes("/admins/") ? AdminAdminDetails : AdminUserDetails;
createRoot(document.getElementById("root")!).render(<ClerkProvider><QueryClientProvider client={client}>
  <PartnerCompanyProvider><section aria-label="Account editor"><Editor /></section>
    <section aria-label="Live contest"><ContestTab mode="configuration" /></section>
    <section aria-label="Live leaderboard"><ContestTab /></section>
  </PartnerCompanyProvider>
</QueryClientProvider></ClerkProvider>);
