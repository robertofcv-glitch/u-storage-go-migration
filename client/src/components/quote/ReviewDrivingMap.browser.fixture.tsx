import { useState } from "react";
import { createRoot } from "react-dom/client";
import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReviewDrivingMap } from "./ReviewDrivingMap";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function Fixture() {
  const [savedVersion, setSavedVersion] = useState<"A" | "B" | "C">("A");
  const [draftOrigin, setDraftOrigin] = useState("Saved origin A");
  const [visible, setVisible] = useState(true);
  const [lagging, setLagging] = useState(false);
  const [quoteId, setQuoteId] = useState("map-fixture");
  const [missing, setMissing] = useState(false);
  const [lang, setLang] = useState<"es" | "en">("en");
  const savedOrigin = `Saved origin ${savedVersion}`;
  const savedDestination = `Saved destination ${savedVersion}`;
  const endpoints = {
    from: { branchId: `warehouse-${savedVersion}`, placeId: null, branch: { id: `warehouse-${savedVersion}`,
      name: `Warehouse ${savedVersion}`, brand: "U-Storage", address: missing ? "" : savedOrigin, googlePlaceId: "" }, unspecified: false },
    to: { branchId: null, placeId: null, branch: null, unspecified: false },
  };
  return <QueryClientProvider client={client}>
    <main className="mx-auto max-w-4xl space-y-4 p-3 sm:p-6">
      <label className="block text-sm">Draft origin address
        <input aria-label="Draft origin address" value={draftOrigin} onChange={event => setDraftOrigin(event.target.value)}
          className="ml-2 rounded border p-2" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setDraftOrigin(savedOrigin)}>Cancel address edits</button>
        <button type="button" onClick={() => {
          const next = savedVersion === "A" ? "B" : savedVersion === "B" ? "C" : "A";
          setSavedVersion(next); setDraftOrigin(`Saved origin ${next}`);
        }}>Save a different route</button>
        <button type="button" onClick={() => setVisible(value => !value)}>{visible ? "Close route step" : "Open route step"}</button>
        <button type="button" onClick={() => setLagging(value => !value)}>Toggle saved review lag</button>
        <button type="button" onClick={() => setQuoteId(value => value === "map-fixture" ? "second-quote" : "map-fixture")}>Switch quote</button>
        <button type="button" onClick={() => setMissing(value => !value)}>Toggle missing address</button>
        <button type="button" onClick={() => setLang(value => value === "en" ? "es" : "en")}>Switch language</button>
      </div>
      {visible && <ReviewDrivingMap quoteId={quoteId} lang={lang}
        fromAddress={missing ? "" : savedOrigin} toAddress={savedDestination} endpoints={endpoints}
        originWarehouse={`Warehouse ${savedVersion}`} expectedFromAddress={lagging ? "Newly saved address" : missing ? "" : savedOrigin}
        expectedToAddress={savedDestination} expectedOriginBranchId={`warehouse-${savedVersion}`}
        expectedDestinationBranchId={null} />}
    </main>
  </QueryClientProvider>;
}

export default Fixture;
createRoot(document.getElementById("root")!).render(<Fixture />);
