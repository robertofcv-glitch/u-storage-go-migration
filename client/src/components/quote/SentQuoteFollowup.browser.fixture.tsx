import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SentQuoteFollowup } from "@/components/quote/SentQuoteFollowup";
import "@/index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const params = new URLSearchParams(location.search);
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main className="min-h-[100dvh] bg-[#f3eff4] p-3 sm:p-8">
      <SentQuoteFollowup quoteId="sent-followup-fixture" lang={params.get("lang") === "es" ? "es" : "en"}
        advancedWithoutSending={params.get("unsent") === "true"} onOpenFinance={() => document.body.dataset.financeOpened = "true"} />
    </main>
  </QueryClientProvider>,
);
