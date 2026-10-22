// Test-only component entry. Never mounted by application routes.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { QuoteFinancePanel } from "../../client/src/components/quote/QuoteFinancePanel";
import "../../client/src/index.css";

const lang = new URLSearchParams(location.search).get("lang") === "en" ? "en" : "es";
const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><main className="mx-auto max-w-5xl p-3 sm:p-6">
    <QuoteFinancePanel quoteId="finance-browser-fixture" lang={lang} />
  </main></QueryClientProvider>,
);
