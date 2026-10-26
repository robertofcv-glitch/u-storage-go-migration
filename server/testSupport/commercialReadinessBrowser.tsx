// Synthetic component entry only; never served by application routes.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { AdminCommercialLifecycle } from "../../client/src/components/quote/AdminCommercialLifecycle";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

const lang = new URLSearchParams(location.search).get("lang") === "es" ? "es" : "en";
await i18n.changeLanguage(lang);
const client = new QueryClient({ defaultOptions: { queries: { retry: false,
  queryFn: async ({ queryKey }) => {
    const response = await fetch(String(queryKey[0]));
    if (!response.ok) throw new Error("Synthetic request unavailable");
    return response.json();
  },
} } });
createRoot(document.getElementById("root")!).render(<ClerkProvider>
  <QueryClientProvider client={client}><AdminCommercialLifecycle quoteId="synthetic"
    quote={{ id: "synthetic", commercialStage: null, isPartial: false, workflowStatus: "old_invalid",
      workflowMode: "dispatch", contactName: "Synthetic customer", fromAddress: "Synthetic origin",
      toAddress: "Synthetic destination", inventoryItems: [] }} lang={lang} />
  </QueryClientProvider>
</ClerkProvider>);
