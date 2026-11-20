import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "../../client/src/lib/i18n";
import { QuoteWizard } from "../../client/src/components/quote/QuoteWizard";
import "../../client/src/index.css";
import { draftAddressReview } from "../../shared/quoteAddressSelection";

const fixture = await (await fetch("/__fixture/storage")).json();
// These storage/ancillary fixtures begin with previously selected endpoints.
// Typed-only and selection/edit regressions use estimateSelectionBrowser instead.
fixture.draft = { ...fixture.draft, finalReview: draftAddressReview({
  ...fixture.draft, fromPlaceId: "fixture-selected-origin", toPlaceId: "fixture-selected-destination",
}, fixture.draft) };
await i18n.changeLanguage(fixture.language);
const client = new QueryClient({ defaultOptions: { queries: { retry: false, queryFn: async ({ queryKey }) =>
  (await fetch(String(queryKey[0]))).json() } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>
  <QuoteWizard skipAccountStep={fixture.skipAccountStep ?? true} submitBeforeAccess={fixture.submitBeforeAccess}
    assistedMode={fixture.assisted} assistedSessionId={fixture.assisted ? "fixture-draft" : undefined}
    initialDraftData={fixture.draft} onSubmit={data => { void fetch("/__fixture/submitted", { method: "POST", body: JSON.stringify(data) }); }} />
</QueryClientProvider>);
