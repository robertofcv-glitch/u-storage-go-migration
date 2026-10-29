import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "../../client/src/lib/i18n";
import ClientQuoteDetails from "../../client/src/pages/client/ClientQuoteDetails";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "es");
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><ClientQuoteDetails /></QueryClientProvider>,
);
