import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "../../client/src/lib/i18n";
import AdminPartners from "../../client/src/pages/admin/AdminPartners";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") === "es" ? "es" : "en");
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
    <AdminPartners />
  </QueryClientProvider>,
);
