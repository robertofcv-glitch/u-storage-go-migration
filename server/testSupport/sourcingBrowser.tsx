import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "../../client/src/lib/i18n";
import { QuoteSourcingPanel } from "../../client/src/components/quote/QuoteSourcingPanel";
import { PartnerDirectProposals } from "../../client/src/components/mover/PartnerDirectProposals";
import { AdminDispatchConsole } from "../../client/src/components/dispatch/AdminDispatchConsole";
import "../../client/src/index.css";

const params = new URLSearchParams(location.search), lang = params.get("lang") === "es" ? "es" : "en";
await i18n.changeLanguage(lang);
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
window.addEventListener("fixture-refresh-partners", () => {
  void queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes", "synthetic", "sourcing", "partners"] });
});
window.addEventListener("fixture-refresh-sourcing", () => {
  void queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes"] });
});
function SourcingFixture() {
  const [quoteId, setQuoteId] = useState("synthetic");
  useEffect(() => {
    const change = (event: Event) => setQuoteId((event as CustomEvent).detail);
    window.addEventListener("fixture-change-quote", change);
    return () => window.removeEventListener("fixture-change-quote", change);
  }, []);
  return <QuoteSourcingPanel quoteId={quoteId} lang={lang} serviceId={params.get("mode") === "service" ? "service" : undefined} />;
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <main className="mx-auto max-w-5xl p-4">
      {params.get("mode") === "operations" ? <AdminDispatchConsole quoteId="synthetic" quote={{ workflowStatus: "confirmed", priceClientResponse: "accepted" }} lang={lang} />
        : params.get("mode") === "partner" ? <PartnerDirectProposals /> : <SourcingFixture />}
    </main>
  </QueryClientProvider>,
);
