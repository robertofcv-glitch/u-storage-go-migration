import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "../../client/src/lib/i18n";
import { QuoteBiddingPanel } from "../../client/src/components/quote/QuoteBiddingPanel";
import { PartnerBidInvitations } from "../../client/src/components/mover/PartnerBidInvitations";
import "../../client/src/index.css";
const p = new URLSearchParams(location.search), lang = p.get("lang") === "es" ? "es" : "en";
await i18n.changeLanguage(lang);
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
})}><main className="mx-auto max-w-4xl p-4">
  {p.get("mode") === "partner" ? <PartnerBidInvitations /> : <QuoteBiddingPanel quoteId="synthetic" lang={lang} editable />}
</main></QueryClientProvider>);
