import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import StaffAccess from "../../client/src/pages/StaffAccess";
import { StaffAccessRequests } from "../../client/src/components/admin/StaffAccessRequests";
import "../../client/src/index.css";

const params = new URLSearchParams(location.search);
const i18n = createInstance();
await i18n.init({ lng: params.get("lang") || "es", fallbackLng: "es", resources: {} });
const queryClient = new QueryClient({ defaultOptions: { queries: {
  retry: false, queryFn: async ({ queryKey }) => {
    const response = await fetch(String(queryKey[0]));
    if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
    return response.json();
  },
} } });
createRoot(document.getElementById("root")!).render(
  <I18nextProvider i18n={i18n}><QueryClientProvider client={queryClient}>
    {params.has("review") ? <div className="p-4"><StaffAccessRequests /></div> : <StaffAccess />}
  </QueryClientProvider></I18nextProvider>,
);
