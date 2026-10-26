import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Quote from "../../client/src/pages/Quote";
import UStorageEmbed from "../../client/src/pages/UStorageEmbed";
import MudanzaReserva from "../../client/src/pages/MudanzaReserva";
import { QuoteLimitRecovery } from "../../client/src/components/quote/QuoteLimitRecovery";
import { installQuoteLimitObserver } from "../../client/src/lib/quoteLimitFetch";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

const params = new URLSearchParams(location.search);
await i18n.changeLanguage(params.get("lang") || "es");
installQuoteLimitObserver();
const client = new QueryClient({ defaultOptions: { queries: { retry: false, queryFn: async ({ queryKey }) =>
  (await fetch(String(queryKey[0]))).json() } } });
const Page = params.get("surface") === "embed" ? UStorageEmbed : params.get("surface") === "reservation" || location.pathname === "/mudanza/reserva" ? MudanzaReserva : Quote;
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}>
  <QuoteLimitRecovery /><Page />
</QueryClientProvider>);
