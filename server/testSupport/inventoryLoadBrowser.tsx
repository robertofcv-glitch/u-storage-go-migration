import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { InventoryChat } from "../../client/src/components/quote/InventoryChat";
import "../../client/src/lib/i18n";
import "../../client/src/index.css";

function Fixture() {
  const [items, setItems] = useState<any[]>([]);
  const [estimate, setEstimate] = useState<any>(null);
  return <>
    <InventoryChat externalItems={items} onItemsChange={setItems} onComplete={setItems}
      onEstimateChange={(cost) => setEstimate(cost)} />
    <pre data-testid="captured-items">{JSON.stringify(items)}</pre>
    <pre data-testid="captured-estimate">{JSON.stringify(estimate)}</pre>
  </>;
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Fixture />
  </QueryClientProvider>,
);
