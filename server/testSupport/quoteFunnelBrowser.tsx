// Loaded exclusively by the disposable browser harness, not an app route.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { QuoteFunnelPanel } from "../../client/src/components/analytics/QuoteFunnelPanel";
import "../../client/src/index.css";
const lang = new URLSearchParams(location.search).get("lang") === "es" ? "es" : "en";
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <main className="mx-auto max-w-7xl p-4"><QuoteFunnelPanel lang={lang} /></main>
  </QueryClientProvider>,
);
