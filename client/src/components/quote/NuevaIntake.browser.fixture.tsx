import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuevaIntake } from "@/components/quote/NuevaIntake";

const params = new URLSearchParams(window.location.search);
const lang = params.get("lang") === "es" ? "es" : "en";
const missing = params.get("missing") === "1";
const quote = {
  id: "nueva-fixture",
  isPartial: false,
  contactName: missing ? null : "María Test",
  contactEmail: missing ? null : "maria@example.test",
  contactPhone: missing ? null : "+52 55 1234 5678",
  user: null,
  fromAddress: missing ? "" : "Av. Insurgentes Sur 123, Roma Norte, Ciudad de México",
  toAddress: missing ? "" : "Calle Lago 24, Anáhuac, Ciudad de México",
  homeSize: missing ? "" : "2br",
  moveDate: missing ? null : "2026-10-18T00:00:00.000Z",
  moveAvailabilityStart: missing ? null : "2026-10-17",
  moveAvailabilityEnd: missing ? null : "2026-10-21",
  preferredMoveDates: missing ? [] : ["2026-10-18"],
  blockedMoveDates: missing ? [] : ["2026-10-19"],
  requiredVehicleVolumeM3: missing ? null : "12.40",
  requiredVehicleWeightKg: missing ? null : 840,
  inventoryItems: missing ? [] : [
    { id: "box-1", itemName: "Cajas medianas", quantity: 12, room: "Sala", notes: "Frágiles; mantener arriba." },
    { id: "sofa-1", itemName: "Sofá", quantity: 1, room: "Sala", notes: null },
  ],
  estimatedCost: "10450.00",
  estimatedCostHigh: "15890.00",
  estimatedCurrency: "MXN",
  storageOption: missing ? null : "existing",
  storageContractStatus: missing ? null : "existing",
  storageExistingAreaM2: missing ? null : 5.5,
  storageExistingHeightM: missing ? null : 2.2,
  serviceMode: "moving",
  quoteServices: [{ service: { nameEs: "Empaque", nameEn: "Packing" } }],
  finalReview: { ancillarySelections: [
    { id: "packing", name: "Packing", nameEs: "Empaque", pricingMode: "review" },
    { id: "saved-boxes", name: "Saved box catalog", nameEs: "Catálogo de cajas guardado", pricingMode: "catalog",
      currency: "MXN", itemQuantities: { "saved-carton": 5 }, items: [
        { id: "saved-carton", name: "Saved cartons", nameEs: "Cajas guardadas", active: false, unitPrice: "25.00" },
      ] },
  ] },
  needsPacking: true,
  needsUnpacking: false,
  needsInsurance: false,
  needsBox: false,
  clientNotes: missing ? null : "Llamar antes de llegar. Hay portero en el edificio.",
  followUpOwnerId: "owner-current",
  followUpOwner: { id: "owner-current", fullName: "Current owner", email: "owner@example.test" },
};

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <main className="min-h-[100dvh] bg-[#f5f0f4] p-3 sm:p-6">
      <NuevaIntake quoteId="nueva-fixture" quote={quote} lang={lang} />
    </main>
  </QueryClientProvider>,
);
