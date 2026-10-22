import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import AdminDatabase from "../../client/src/pages/admin/AdminDatabase";

const i18n = createInstance();
await i18n.init({ lng: "es", fallbackLng: "es", resources: { es: { translation: {} } }, interpolation: { escapeValue: false } });
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <I18nextProvider i18n={i18n}><QueryClientProvider client={queryClient}><AdminDatabase /></QueryClientProvider></I18nextProvider>,
);
