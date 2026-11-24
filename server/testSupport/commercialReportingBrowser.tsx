import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18next from "i18next";
import { I18nextProvider } from "react-i18next";
import AdminOverview from "../../client/src/pages/admin/AdminOverview";
import AdminAnalytics from "../../client/src/pages/admin/AdminAnalytics";
import "../../client/src/index.css";

const params = new URLSearchParams(location.search);
const i18n = i18next.createInstance();
await i18n.init({ lng: params.get("lang") || "es", fallbackLng: "es", resources: { es: { translation: {} }, en: { translation: {} } },
  interpolation: { escapeValue: false } });
createRoot(document.getElementById("root")!).render(
  <I18nextProvider i18n={i18n}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: {
      retry: false, queryFn: async ({ queryKey }) => {
        const response = await fetch(String(queryKey[0]));
        if (!response.ok) throw new Error("Fixture read failed");
        return response.json();
      },
    } } })}>
      {params.get("view") === "analytics" ? <AdminAnalytics /> : <AdminOverview />}
    </QueryClientProvider>
  </I18nextProvider>,
);
