import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { QuoteViews } from "../../client/src/components/quote/sales/QuoteViews";
import { AdminCommercialLifecycle } from "../../client/src/components/quote/AdminCommercialLifecycle";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage("es");
const quotes = await (await fetch("/__fixture/pricing-quotes")).json();
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>
  <main>
    <section data-testid="saved-quote-cards"><QuoteViews quotes={quotes} spanish view="board" onOpen={() => {}} /></section>
    {quotes.map((quote: any) => <section key={quote.id} data-testid={`saved-details-${quote.id}`}>
      <AdminCommercialLifecycle quoteId={quote.id} quote={quote} lang="es" activeTab="details" />
    </section>)}
  </main>
</QueryClientProvider>);
