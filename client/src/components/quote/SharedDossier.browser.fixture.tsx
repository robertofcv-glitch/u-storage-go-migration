import React from "react";
import "@/index.css";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SharedDossier } from "@/components/quote/SharedDossier";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const params = new URLSearchParams(location.search);
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <main className="min-h-[100dvh] bg-[#f3eff4] p-3 sm:p-8">
      <SharedDossier quoteId="dossier-fixture" serviceId={params.get("service") || undefined} accessKey="synthetic-fixture" lang={params.get("lang") === "es" ? "es" : "en"} active />
    </main>
  </QueryClientProvider>,
);
