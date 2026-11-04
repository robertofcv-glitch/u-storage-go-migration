import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AdminPricing from "../../client/src/pages/admin/AdminPricing";
import { Toaster } from "../../client/src/components/ui/toaster";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage("es");
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>
  <main className="p-4"><AdminPricing /></main><Toaster />
</QueryClientProvider>);
