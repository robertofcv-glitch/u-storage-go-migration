import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { AdminAncillaryServices, AncillaryServicePicker } from "../../client/src/components/admin/AncillaryServices";
import { FinalQuoteReview } from "../../client/src/components/quote/FinalQuoteReview";
import { AdminCommercialLifecycle } from "../../client/src/components/quote/AdminCommercialLifecycle";
import { AncillarySelectionSummary } from "../../client/src/components/quote/AncillarySelectionSummary";
import "../../client/src/index.css";

const params = new URLSearchParams(location.search);
const es = params.get("lang") === "es";
function Fixture() {
  const queryClient = useQueryClient();
  const [ids, setIds] = useState<string[]>(params.get("missing") ? ["retained"] : JSON.parse(sessionStorage.getItem("ancillary-ids") || "[]"));
  const [quote, setQuote] = useState<any>(null);
  React.useEffect(() => {
    if (["workspace", "summary"].includes(params.get("mode") || "")) fetch("/api/admin/quotes/fixture").then(r => r.json()).then(setQuote);
    const refresh = () => { void queryClient.invalidateQueries(); };
    window.addEventListener("ancillary-refetch", refresh);
    return () => window.removeEventListener("ancillary-refetch", refresh);
  }, []);
  return <main className="mx-auto max-w-5xl space-y-4 p-4">
    {params.get("mode") === "settings" ? <AdminAncillaryServices isSpanish={es} />
      : params.get("mode") === "review" ? <FinalQuoteReview quoteId="fixture" lang={es ? "es" : "en"} canPrepare />
      : params.get("mode") === "summary" ? <AncillarySelectionSummary quote={quote || {}} isSpanish={es} />
      : params.get("mode") === "workspace" ? <AdminCommercialLifecycle quoteId="fixture" quote={quote} lang={es ? "es" : "en"} activeTab="details" />
      : <><AncillaryServicePicker ids={ids} isSpanish={es} onChange={values => { setIds(values); sessionStorage.setItem("ancillary-ids", JSON.stringify(values)); }}
        retainedLabels={{ retained: { name: "Frozen old scope", nameEs: "Alcance anterior" } }} />
        <output data-testid="selection">{ids.join(",")}</output></>}
  </main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({
  defaultOptions: { queries: { retry: false } },
})}><Fixture /></QueryClientProvider>);
