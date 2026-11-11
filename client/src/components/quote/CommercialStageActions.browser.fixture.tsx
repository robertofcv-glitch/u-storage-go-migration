import { createRoot } from "react-dom/client";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CommercialGuardControls } from "@/components/quote/CommercialGuardControls";
import { FinalOfferDelivery } from "@/components/quote/FinalOfferDelivery";
import { FinalQuoteReview } from "@/components/quote/FinalQuoteReview";
import { CommercialActionSlotMount, CommercialActionSlotProvider } from "@/components/quote/CommercialActionSlot";
import "@/index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: {
  retry: false, staleTime: Infinity,
  queryFn: async ({ queryKey }) => {
    const response = await fetch(String(queryKey[0]));
    if (!response.ok) throw new Error("Synthetic read unavailable");
    return response.json();
  },
} } });
const params = new URLSearchParams(window.location.search);
const lang = params.get("lang") === "es" ? "es" : "en";
const canPrepare = !params.has("dirty");
const offer = {
  id: "offer-421", version: 3, deadline: "2030-12-31T00:00:00.000Z",
  snapshot: { quote: { contactEmail: "client@example.test" } },
  paymentReadiness: { state: "existing", ready: true },
  paymentRequest: { method: "existing" },
  deliveryState: "prepared",
};
function Fixture() {
  const [actionError, setActionError] = useState("");
  if (params.has("setup")) return <QueryClientProvider client={queryClient}>
    <FinalQuoteReview quoteId="guard-fixture" lang={lang} canPrepare />
  </QueryClientProvider>;
  return <QueryClientProvider client={queryClient}>
    <CommercialActionSlotProvider><main className="min-h-[100dvh] p-4">
      <div data-testid="fixture-summary">Lifecycle summary</div>
      <div className="mb-4"><CommercialActionSlotMount /></div>
      {params.has("delivery")
        ? <FinalOfferDelivery quoteId="guard-fixture" offer={offer} lang={lang} canPrepare={canPrepare} delivery={{ email: { ready: true, reason: "ready" }, whatsapp: { ready: false, reason: "not_enabled" } }} refresh={async () => undefined} onError={setActionError} />
        : <CommercialGuardControls quoteId="guard-fixture" lang={lang} />}
      {actionError && <p data-testid="forwarded-action-error" role="alert">{actionError}</p>}
    </main></CommercialActionSlotProvider>
  </QueryClientProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
