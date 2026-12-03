// Isolated rendered fixture; never imported by application routes.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CompanyFleetSchedule } from "../../client/src/pages/admin/movers/CompanyFleetSchedule";
import "../../client/src/index.css";
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CompanyFleetSchedule companyId="a" timezone="America/Mexico_City" es={false} />
  </QueryClientProvider>,
);
