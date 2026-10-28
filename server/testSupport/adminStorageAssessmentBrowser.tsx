// Isolated component harness, never served by application routes.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { AdminCommercialLifecycle } from "../../client/src/components/quote/AdminCommercialLifecycle";
import "../../client/src/index.css";
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function Fixture() {
  const result = useQuery({ queryKey: ["/api/admin/quotes/storage-review"], queryFn: async () => (await fetch("/api/admin/quotes/storage-review")).json() });
  return result.data ? <AdminCommercialLifecycle quoteId="storage-review" quote={result.data.quote} lang="en" activeTab="details" /> : null;
}
createRoot(document.getElementById("root")!).render(<ClerkProvider><QueryClientProvider client={client}><Fixture /></QueryClientProvider></ClerkProvider>);
