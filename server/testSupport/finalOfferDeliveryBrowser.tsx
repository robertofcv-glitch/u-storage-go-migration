import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FinalOfferDelivery } from "../../client/src/components/quote/FinalOfferDelivery";
import "../../client/src/index.css";

function Fixture() {
  const [offer, setOffer] = useState<any>(null);
  const [error, setError] = useState("");
  const refresh = async () => { setOffer(await (await fetch("/fixture-state")).json()); };
  useEffect(() => { void refresh(); }, []);
  const lang = new URLSearchParams(location.search).get("lang") === "en" ? "en" : "es";
  return <main className="mx-auto max-w-3xl p-4">
    {error && <p role="alert">{error}</p>}
    {offer && <FinalOfferDelivery quoteId="fixture" offer={offer} lang={lang} canPrepare
      delivery={{ email: { ready: offer.emailReady, reason: offer.emailReady ? "ready" : "prelaunch_paused" },
        whatsapp: { ready: false, reason: "unverified" } }}
      refresh={refresh} onError={setError} />}
  </main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient()}><Fixture /></QueryClientProvider>);
