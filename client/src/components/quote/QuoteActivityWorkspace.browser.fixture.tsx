import React from "react";
import "@/index.css";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { QuoteActivityWorkspace } from "@/components/quote/QuoteActivityWorkspace";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main className="min-h-[100dvh] bg-[#f3eff4] p-3 sm:p-8">
      <QuoteActivityWorkspace quoteId="activity-fixture" serviceId={new URLSearchParams(location.search).has("service") ? "service-fixture" : undefined}
        serviceHistory={<p>Independent service history</p>}
        lang={new URLSearchParams(location.search).get("lang") === "es" ? "es" : "en"} active onNavigateToStage={() => { document.body.dataset.stageOpened = "true"; }}
        documents={<section aria-label="PDF Documents" className="rounded-xl border bg-card p-4"><h2>PDF Documents</h2><a href="/fixture.pdf">Saved quote.pdf</a></section>} />
    </main>
  </QueryClientProvider>,
);
