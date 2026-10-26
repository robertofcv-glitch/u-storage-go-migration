// Isolated browser entry only; never installed as an application route.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { AdminCompaniesUsers } from "../../client/src/pages/admin/AdminCompaniesUsers";
import { Toaster } from "../../client/src/components/ui/toaster";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en");
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false,
  queryFn: async ({ queryKey, signal }) => {
    const res = await fetch(String(queryKey[0]), { signal });
    if (!res.ok) throw new Error("Synthetic request failed");
    return res.json();
  },
} } });
createRoot(document.getElementById("root")!).render(
  <ClerkProvider><QueryClientProvider client={queryClient}>
    <main className="mx-auto max-w-4xl p-4"><AdminCompaniesUsers /></main><Toaster />
  </QueryClientProvider></ClerkProvider>,
);
