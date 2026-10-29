import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PartnerCapacityAssessment } from "../../client/src/components/mover/PartnerCapacityAssessment";
import "../../client/src/index.css";

function Fixture() {
  const [company, setCompany] = useState("company-a");
  const [es, setEs] = useState(true);
  const [operations, setOperations] = useState(true);
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <button onClick={() => setCompany(v => v === "company-a" ? "company-b" : "company-a")}>Switch company</button>
    <button onClick={() => setEs(v => !v)}>Language</button>
    <button onClick={() => setOperations(v => !v)}>Commercial mode</button>
    <PartnerCapacityAssessment key={`${company}:${es}:${operations}`} companyId={company} companyName={company} scope={operations ? "synthetic-operations" : "synthetic-commercial"}
      es={es} operationsMode={operations} quoteId={operations ? undefined : "quote-synthetic"}
      initialWindow={{ startsAt: "2030-01-07T10:00", endsAt: "2030-01-07T12:00", timezone: "America/Tijuana" }}/>
  </QueryClientProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
