import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18next from "i18next";
import { I18nextProvider } from "react-i18next";
import AdminPartnerDocuments from "../../client/src/pages/admin/AdminPartnerDocuments";
import "../../client/src/index.css";

const params = new URLSearchParams(location.search);
const i18n = i18next.createInstance();
void i18n.init({ lng: params.get("lang") || "en", resources: { en: { translation: {} }, es: { translation: {} } }, initImmediate: false });
createRoot(document.getElementById("root")!).render(
  <I18nextProvider i18n={i18n}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <div className="mx-auto max-w-6xl p-4"><AdminPartnerDocuments /></div>
    </QueryClientProvider>
  </I18nextProvider>,
);
