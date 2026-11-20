import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { QuoteWizard } from "../../client/src/components/quote/QuoteWizard";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "es");
const sessionId = "qs_synthetic_estimate_browser";
const draft = JSON.parse(sessionStorage.getItem(`ruku_quote_draft_${sessionId}`) || "{}");
const client = new QueryClient({ defaultOptions: { queries: { retry: false, queryFn: async ({ queryKey }) =>
  (await fetch(String(queryKey[0]))).json() } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>
  <QuoteWizard assistedMode assistedSessionId="synthetic-estimate-draft" quoteSessionId={sessionId}
    initialDraftData={draft} onSubmit={() => {}} />
</QueryClientProvider>);
