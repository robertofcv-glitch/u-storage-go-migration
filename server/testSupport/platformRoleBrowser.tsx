// Isolated editor fixture; never imported by the production application.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AdminPlatformRoles from "../../client/src/pages/admin/AdminPlatformRoles";
import { Toaster } from "../../client/src/components/ui/toaster";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(window.location.search).get("locale") || "en");
const client = new QueryClient({ defaultOptions: { queries: { retry: false, queryFn: async ({ queryKey, signal }) => {
  const response = await fetch(String(queryKey[0]), { signal });
  if (!response.ok) throw new Error("Could not read role fixture");
  return response.json();
} } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>
  <main className="p-4"><AdminPlatformRoles /></main><Toaster />
</QueryClientProvider>);
