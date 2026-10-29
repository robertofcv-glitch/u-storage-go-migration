import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Switch } from "wouter";
import i18n from "../../client/src/lib/i18n";
import AdminPartners from "../../client/src/pages/admin/AdminPartners";
import AdminPartnerDocuments from "../../client/src/pages/admin/AdminPartnerDocuments";
import MoverCompatibility from "../../client/src/pages/admin/MoverCompatibility";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") === "es" ? "es" : "en");
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
    <header data-testid="persistent-shell">Synthetic persistent dashboard</header>
    <Switch>
      <Route path="/admin/dashboard/movers/:moverId" component={MoverCompatibility} />
      <Route path="/admin/dashboard/partner-documents" component={AdminPartnerDocuments} />
      <Route><AdminPartners /></Route>
    </Switch>
  </QueryClientProvider>,
);
