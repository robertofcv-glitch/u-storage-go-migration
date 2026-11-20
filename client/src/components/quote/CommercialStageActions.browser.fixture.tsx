import { createRoot } from "react-dom/client";
import { useState } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { CommercialGuardControls } from "@/components/quote/CommercialGuardControls";
import { AdminCommercialLifecycle } from "@/components/quote/AdminCommercialLifecycle";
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
  snapshot: { quote: { contactName: "Synthetic stage customer", contactEmail: "client@example.test", contactPhone: "+525555555555" } },
  paymentReadiness: { state: "existing", ready: true },
  paymentRequest: { method: "existing" },
  deliveryState: "prepared",
};
function ServiceCacheProbe() {
  // Match AdminCommercialLifecycle's shared query contract: a linked row,
  // not the service-list envelope returned by the endpoint.
  const linked = useQuery<any>({ queryKey: ["/api/admin/services?quoteId=guard-fixture"], queryFn: async () => {
    const response = await fetch("/api/admin/services?quoteId=guard-fixture");
    if (!response.ok) throw new Error("Synthetic linked service unavailable");
    return (await response.json()).services?.[0] || null;
  } });
  const list = useQuery<any>({ queryKey: ["/api/admin/services", "all"] });
  return <output data-testid="stage-service-cache">{linked.data?.serviceNumber || "No linked service"} · {list.data?.services?.length || 0}</output>;
}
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
        : params.has("booking") ? <AdminCommercialLifecycle quoteId="guard-fixture" lang={lang}
          quote={{ id: "guard-fixture", commercialStage: "sent", workflowStatus: "sent", workflowMode: "dispatch", inventoryItems: [] }} />
        : <CommercialGuardControls quoteId="guard-fixture" lang={lang} />}
      {actionError && <p data-testid="forwarded-action-error" role="alert">{actionError}</p>}
      {params.has("booking") && <ServiceCacheProbe />}
    </main></CommercialActionSlotProvider>
  </QueryClientProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
