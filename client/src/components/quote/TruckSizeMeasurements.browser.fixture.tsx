import { createRoot } from "react-dom/client";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "@/lib/i18n";
import { Toaster } from "@/components/ui/toaster";
import { InventoryEditor } from "./InventoryEditor";
import { PreliminaryEstimateNotice, TruckSizeNotice } from "./TruckSizeNotice";
import "@/index.css";

const sofa = { id: "sofa-1", quoteId: "quote-1", itemName: "Sofá grande", category: "sofas_large", room: "Sala", quantity: 1 };
const sizeEvidence = { version: 1, methodology: "size-aware-v1", changedSelection: true, preliminary: true,
  drivers: [{ truck: "2.5 Ton", items: [{ label: "Sofá grande", category: "sofas_large", basis: "category",
    dimensions: { lengthM: 3.2, widthM: 1, heightM: 0.9 }, reasons: ["too_long"] }] }],
  oversized: [{ label: "Escultura", category: "sculptures", basis: "category",
    dimensions: { lengthM: 9, widthM: 3, heightM: 3 }, reasons: ["too_long", "too_tall"], fallbackTruck: "2.5 Ton" }] };

// Synthetic server for the non-draft inventory editor: records PATCH bodies.
const patches: unknown[] = [];
(window as any).__patches = patches;
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.endsWith("/api/inventory-categories")) return Response.json([
    { id: "c1", key: "sofas_large", labelEs: "Salas grandes", labelEn: "Large sofas", avgWeightKg: "80" },
  ]);
  if (url.includes("/api/inventory/") && init?.method === "PATCH") {
    patches.push(JSON.parse(String(init.body)));
    return Response.json({ ok: true });
  }
  return nativeFetch(input, init);
};

function Fixture() {
  const [draft, setDraft] = useState<any[]>([sofa]);
  return <main className="min-h-[100dvh] w-full space-y-4 p-3 sm:p-6">
    <section data-testid="review-editor">
      <InventoryEditor quoteId="quote-1" items={draft} isLocked={false} draftMode onDraftItemsChange={setDraft} />
      <pre data-testid="draft-json">{JSON.stringify(draft)}</pre>
    </section>
    <section data-testid="saved-editor">
      <InventoryEditor quoteId="quote-2" items={[{ ...sofa, id: "sofa-2", quoteId: "quote-2", measuredLengthM: "2.10" }]}
        isLocked={false} allowMeasurements />
    </section>
    <section data-testid="customer-editor">
      <InventoryEditor quoteId="quote-3" items={[{ ...sofa, id: "sofa-3", quoteId: "quote-3" }]} isLocked={false} />
    </section>
    <TruckSizeNotice evidence={sizeEvidence} lang="es" testId="estimate-truck-size" />
    <section data-testid="public-fallback"><strong>$3,000 – $3,900 MXN</strong>
      <PreliminaryEstimateNotice evidence={sizeEvidence} lang="es" />
    </section>
    <section data-testid="historical-fallback">
      <PreliminaryEstimateNotice evidence={{ ...sizeEvidence, preliminary: undefined }} lang="es" />
    </section>
    <TruckSizeNotice evidence={{ ...sizeEvidence, methodology: "older" }} lang="es" testId="legacy-truck-size" />
    <Toaster />
  </main>;
}

void i18n.changeLanguage("es").then(() => {
  createRoot(document.getElementById("root")!).render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Fixture /></QueryClientProvider>);
});
