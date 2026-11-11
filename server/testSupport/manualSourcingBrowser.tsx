import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ManualSourcingPanel } from "../../client/src/components/quote/ManualSourcingPanel";
import { FinalQuoteReview } from "../../client/src/components/quote/FinalQuoteReview";
import "../../client/src/index.css";

const step = new URLSearchParams(location.search).get("step");
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <main className="mx-auto max-w-4xl space-y-4 p-4">
      <ManualSourcingPanel quoteId="manual-fixture" lang="es" editable />
      {(step === "price" || step === "delivery") &&
        <FinalQuoteReview quoteId="manual-fixture" lang="es" canPrepare guidedStep={step} />}
    </main>
  </QueryClientProvider>,
);
