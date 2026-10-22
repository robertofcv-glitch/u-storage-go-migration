import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OpportunityTimeline } from "../../client/src/components/quote/OpportunityTimeline";
import "../../client/src/index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const lang = new URLSearchParams(location.search).get("lang") === "es" ? "es" : "en";
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <main className="mx-auto max-w-3xl p-4">
      <button onClick={() => {
        // Mirrors real quote mutations invalidating their detail query.
        queryClient.setQueryData(["/api/admin/quotes/fixture"], { id: "fixture" });
        void queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes/fixture"] });
      }}>Fixture mutation</button>
      <button onClick={() => {
        queryClient.setQueryData(["/api/admin/quotes/other"], { id: "other" });
        void queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes/other"] });
      }}>Unrelated mutation</button>
      <OpportunityTimeline quoteId="fixture" lang={lang} active />
    </main>
  </QueryClientProvider>,
);
