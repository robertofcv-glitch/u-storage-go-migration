import React from "react";
import "@/index.css";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SharedDossier } from "@/components/quote/SharedDossier";
import { ServiceEvidenceReview } from "@/components/quote/ServiceEvidenceReview";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const params = new URLSearchParams(location.search);
const lang = params.get("lang") === "es" ? "es" : "en";
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <main className="min-h-[100dvh] bg-[#f3eff4] p-3 sm:p-8">
      {params.get("service-review") === "1"
        ? <ServiceEvidenceReview serviceId="service-fixture" quoteId="dossier-fixture" accessKey="synthetic-service-fixture" lang={lang} onOpenHistory={() => { window.location.hash = "activity-history"; }} />
        : <SharedDossier quoteId="dossier-fixture" serviceId={params.get("service") || undefined} accessKey="synthetic-fixture" lang={lang} active />}
    </main>
  </QueryClientProvider>,
);
