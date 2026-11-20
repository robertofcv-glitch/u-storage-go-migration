// Test-only entry for the isolated browser harness, never an application route.
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import i18n from "../../client/src/lib/i18n";
import { SuperAdminDelete } from "../../client/src/components/admin/SuperAdminDelete";
import { ClerkProvider } from "@clerk/react";
import { Route, Switch } from "wouter";
import AdminQuotes from "../../client/src/pages/admin/AdminQuotes";
import AdminQuoteDetails from "../../client/src/pages/admin/AdminQuoteDetails";
import AdminUsuarios from "../../client/src/pages/admin/AdminUsuarios";
import AdminUserDetails from "../../client/src/pages/admin/AdminUserDetails";
import AdminCompanyDetails from "../../client/src/pages/admin/AdminCompanyDetails";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en");
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false,
  queryFn: async ({ queryKey, signal }) => {
    const res = await fetch(String(queryKey[0]), { signal });
    if (!res.ok) throw new Error("fixture-request-failed");
    return res.json();
  },
} } });
function Fixture() {
  const [deleted, setDeleted] = useState("");
  return <QueryClientProvider client={queryClient}>
    <main className="mx-auto max-w-3xl space-y-4 p-6">
      <h1 className="text-2xl font-bold">Synthetic admin deletion fixture</h1>
      {(["quotes", "users", "companies"] as const).map(kind =>
        <section key={kind} data-delete-kind={kind}><SuperAdminDelete kind={kind} id={kind === "quotes"
          ? new URLSearchParams(location.search).get("quoteId") || "synthetic-quotes" : `synthetic-${kind}`}
          onDeleted={() => setDeleted(kind)} /></section>)}
      <p data-testid="deleted-kind">{deleted}</p><Toaster />
    </main>
  </QueryClientProvider>;
}
function RoutedFixture() {
  useEffect(() => {
    // Synthetic tests can request a real identity-query refresh, not grant rights.
    const refresh = () => { void queryClient.invalidateQueries({ queryKey: ["/api/impersonate/current"] }); };
    window.addEventListener("fixture-refresh-identity", refresh);
    return () => window.removeEventListener("fixture-refresh-identity", refresh);
  }, []);
  return <QueryClientProvider client={queryClient}><PartnerCompanyProvider><Switch>
    <Route path="/admin/dashboard/quotes/:quoteId" component={AdminQuoteDetails} />
    <Route path="/admin/dashboard/quotes" component={AdminQuotes} />
    <Route path="/admin/dashboard/users/:userId" component={AdminUserDetails} />
    <Route path="/admin/dashboard/companies/:companyId" component={AdminCompanyDetails} />
    <Route path="/admin/dashboard/usuarios" component={AdminUsuarios} />
  </Switch><Toaster /></PartnerCompanyProvider></QueryClientProvider>;
}
createRoot(document.getElementById("root")!).render(<ClerkProvider>{location.pathname === "/__deletion-fixture" ? <Fixture /> : <RoutedFixture />}</ClerkProvider>);
