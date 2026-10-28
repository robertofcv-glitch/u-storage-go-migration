import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SubmittedStorage } from "../../client/src/components/quote/SubmittedStorage";
import { QuoteSubmissionConfirmation } from "../../client/src/components/quote/QuoteSubmissionConfirmation";
import { restartQuote } from "../../client/src/lib/quoteRestart";
import AdminAssistedQuote from "../../client/src/pages/admin/AdminAssistedQuote";
import { Route } from "wouter";
import i18n from "../../client/src/lib/i18n";
import { ClerkProvider } from "@clerk/react";
import ClientNewQuote from "../../client/src/pages/client/ClientNewQuote";
import ClientDashboard from "../../client/src/pages/ClientDashboard";
import "../../client/src/index.css";

const params = new URLSearchParams(location.search);
const spanish = params.get("lang") === "es";
const assisted = params.get("surface") === "assisted";
await i18n.changeLanguage(spanish ? "es" : "en");
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
if (params.has("cacheFailure")) client.invalidateQueries = async () => { throw new Error("Synthetic cache refresh failure"); };
createRoot(document.getElementById("root")!).render(<ClerkProvider><QueryClientProvider client={client}>
  {params.get("surface") === "client-new" || params.get("surface") === "client-dashboard"
    ? <ClerkProvider>{params.get("surface") === "client-new" ? <ClientNewQuote /> : <ClientDashboard />}</ClerkProvider>
    : params.get("surface") === "assisted-flow" ? <>
      <Route path="/admin/dashboard/quotes/assisted/:draftId"><AdminAssistedQuote /></Route>
      <Route path="/admin/dashboard/quotes/assisted"><AdminAssistedQuote /></Route>
    </>
    : assisted ? <><h1>Solicitud guardada · RK-SAVED</h1><SubmittedStorage reference="RK-SAVED" assistedQuoteId="saved-id" isSpanish={spanish} /></>
    : <QuoteSubmissionConfirmation reference="RK-SAVED" isSpanish={spanish} onRestart={() => { restartQuote("public"); location.assign("/__submitted?restarted=true"); }} />}
</QueryClientProvider></ClerkProvider>);
