import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { PlatformAdminInvitations } from "../../client/src/components/admin/PlatformAdminInvitations";
import AdminInvitation from "../../client/src/pages/AdminInvitation";
import { AdminRoleRecovery } from "../../client/src/components/admin/AdminRoleRecovery";
import { Route, Switch, useLocation } from "wouter";
import "../../client/src/index.css";
const i18n = createInstance();
await i18n.init({ lng: new URLSearchParams(location.search).get("lang") || "en", resources: {} });
const client = new QueryClient({ defaultOptions: { queries: { retry: false,
  queryFn: async ({ queryKey }) => (await fetch(String(queryKey[0]))).json() } } });
function Fixture() {
  const [location] = useLocation();
  return <Switch>
    <Route path="/__invitation-manager"><div className="p-4"><PlatformAdminInvitations /></div></Route>
    <Route path="/admin-invitation"><AdminInvitation /></Route>
    <Route path="/__role-recovery"><AdminRoleRecovery roles={[{ slug: "operations", name: "Operations" }]} /></Route>
    <Route><div data-testid="destination">{location}</div></Route>
  </Switch>;
}
createRoot(document.getElementById("root")!).render(<I18nextProvider i18n={i18n}>
  <QueryClientProvider client={client}><Fixture /></QueryClientProvider>
</I18nextProvider>);
