import { createRoot } from "react-dom/client";
import { PaidAdjustmentPanel } from "./PaidAdjustmentPanel";
import { CustomerPriceAdjustments } from "./CustomerPriceAdjustments";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const client = new QueryClient();
const finance = {
  canAmend: true, canManageAdjustments: true, canOperate: true, canApprove: true,
  quoteReviewVersion: 5, timezone: "America/Mexico_City", adjustments: { items: [], pending: null },
};
const customerData = {
  pending: true, items: [{
    id: "customer-adjustment", version: 2, reference: "UST-42 · Ajuste 2 · v2", status: "awaiting_settlement",
    settlementStatus: "awaiting_refund", kind: "decrease", currency: "MXN", originalTotal: "10000.00", agreedTotal: "10000.00",
    revisedTotal: "8000.00", difference: "-2000.00", amountDue: "2000.00", changes: "Menos inventario", terms: { scope: "Menos cajas", storage: "Bodega 2" },
    documentPath: "/api/client/quotes/fixture/price-adjustments/customer-adjustment/pdf", manualPaymentInstructions: null,
    remainingPayment: null, refunds: [{ amount: "2000.00", currency: "MXN", status: "failed" }, { amount: "2000.00", currency: "MXN", status: "processing" }],
  }],
};
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main className="min-h-[100dvh] bg-[#f7f1f8] p-3">{new URLSearchParams(location.search).has("customer")
      ? <CustomerPriceAdjustments data={customerData} lang="es" />
      : <PaidAdjustmentPanel quoteId="adjustment-fixture" lang="en" finance={finance} onRefresh={() => undefined} />}</main>
  </QueryClientProvider>,
);
