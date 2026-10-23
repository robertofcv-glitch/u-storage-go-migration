import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AdminAncillaryServices, AncillaryServicePicker } from "../../client/src/components/admin/AncillaryServices";
import { FinalQuoteReview } from "../../client/src/components/quote/FinalQuoteReview";
import "../../client/src/index.css";

const params = new URLSearchParams(location.search);
const es = params.get("lang") === "es";
function Fixture() {
  const [ids, setIds] = useState<string[]>(params.get("missing") ? ["retained"] : []);
  return <main className="mx-auto max-w-5xl space-y-4 p-4">
    {params.get("mode") === "settings" ? <AdminAncillaryServices isSpanish={es} />
      : params.get("mode") === "review" ? <FinalQuoteReview quoteId="fixture" lang={es ? "es" : "en"} canPrepare />
      : <><AncillaryServicePicker ids={ids} isSpanish={es} onChange={setIds}
        retainedLabels={{ retained: { name: "Frozen old scope", nameEs: "Alcance anterior" } }} />
        <output data-testid="selection">{ids.join(",")}</output></>}
  </main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({
  defaultOptions: { queries: { retry: false } },
})}><Fixture /></QueryClientProvider>);
