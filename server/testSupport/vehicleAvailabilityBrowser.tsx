import React from "react";
import "../../client/src/index.css";
import { createRoot } from "react-dom/client";
import { useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { PartnerFleetManager } from "../../client/src/components/mover/PartnerFleetManager";
import { PartnerOperationsAgenda } from "../../client/src/components/mover/PartnerOperationsAgenda";
import MoverDocuments from "../../client/src/pages/mover/MoverDocuments";
import { VehicleAvailabilityFixture } from "./vehicleAvailabilityContext";

function Route() {
  const [location] = useLocation();
  if (location.includes("/documents")) return <MoverDocuments />;
  if (location.includes("/calendar")) return <PartnerOperationsAgenda />;
  return <PartnerFleetManager />;
}

function App() {
  const [queryClient] = React.useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return <QueryClientProvider client={queryClient}><VehicleAvailabilityFixture><Route /></VehicleAvailabilityFixture><Toaster /></QueryClientProvider>;
}

createRoot(document.getElementById("root")!).render(<App />);
