// Isolated test entry only; no real identity, delivery or external tracking.
import React from "react";
import { createRoot } from "react-dom/client";
import { Link, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "../../client/src/lib/i18n";
import { PublicArrivalCapture } from "../../client/src/components/PublicArrivalCapture";
import { QuoteWizard } from "../../client/src/components/quote/QuoteWizard";
import { AdminLeadOrigin } from "../../client/src/components/quote/AdminLeadOrigin";
import QRLanding from "../../client/src/pages/QRLanding";
import { getAttribution } from "../../client/src/lib/attribution";
import { useEmbedResize } from "../../client/src/lib/embed";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en");
const client = new QueryClient({ defaultOptions: { queries: { retry: false, queryFn: async ({ queryKey }) => (await fetch(String(queryKey[0]))).json() } } });
function Embed() {
  useEmbedResize(true);
  return <p>Embedded fixture ready</p>;
}
function Surface() {
  const assisted = window.location.search.includes("fixture_assisted=1");
  const [location] = useLocation();
  if (/^\/qr\/?$/i.test(location)) return <QRLanding />;
  if (location === "/embed/u-storage") return <Embed />;
  if (location === "/origin") return <AdminLeadOrigin lang={i18n.language === "es" ? "es" : "en"}
    quote={{ acquisition: getAttribution()?.acquisition, quoteOrigin: "public" }} />;
  return <>
    <nav><Link href={assisted ? "/quote?fixture_assisted=1" : "/quote"}>Start quote</Link> <Link href="/origin">Origin evidence</Link></nav>
    {location === "/quote" ? <QuoteWizard assistedMode={assisted} skipAccountStep submitBeforeAccess initialDraftData={{
      fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "medium",
      finalReview: { endpointIdentities: { fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
        fromPlaceId: "fixture-origin", toPlaceId: "fixture-destination" } },
      moveAvailabilityStart: "2035-11-20", moveAvailabilityEnd: "2035-11-20",
      preferredMoveDates: ["2035-11-20"], blockedMoveDates: [],
      contactName: "Synthetic client", contactEmail: "origin@example.test",
    }} onSubmit={() => {}} /> : <h1>Public landing fixture</h1>}
  </>;
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><PublicArrivalCapture /><Surface /></QueryClientProvider>,
);
