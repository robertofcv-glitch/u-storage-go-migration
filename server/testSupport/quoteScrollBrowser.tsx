import React from "react";
import { createRoot } from "react-dom/client";
import { QuoteViews } from "../../client/src/components/quote/sales/QuoteViews";
import "../../client/src/index.css";

const quotes = Array.from({ length: 40 }, (_, index) => ({
  id: String(index), quoteNumber: `SCROLL-${index}`, contactName: `Customer ${index}`,
  commercialState: index < 20 ? "draft" : "submitted_new",
  fromAddress: "Origin", toAddress: "Destination",
}));
function Fixture() {
  const [view, setView] = React.useState<"list" | "board">("board");
  return <div className="sales-workspace sales-quotes-page" data-contained="true"
    style={{ padding: 20, "--sales-quotes-results-height": "550px" } as React.CSSProperties}>
    <div className="sales-quotes-toolbar">
      <h1>Quotes</h1><input aria-label="Search quotes" />
      <button onClick={() => setView(view === "board" ? "list" : "board")}>Switch view</button>
    </div>
    <section className="sales-worklist-results">
      <div className="sales-quotes-results-card"><div className="sales-quotes-results-content">
        <div className="sales-quotes-view">
          <QuoteViews quotes={quotes} spanish={false} view={view} onOpen={() => {}} />
        </div>
      </div></div>
    </section>
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
