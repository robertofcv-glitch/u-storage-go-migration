import React from "react";
import "@/index.css";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { QuoteActivityWorkspace } from "@/components/quote/QuoteActivityWorkspace";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main className="min-h-[100dvh] bg-[#f3eff4] p-3 sm:p-8">
      <QuoteActivityWorkspace quoteId="activity-fixture" lang="en" active onNavigateToStage={() => { document.body.dataset.stageOpened = "true"; }} />
    </main>
  </QueryClientProvider>,
);
