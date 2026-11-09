import React from "react";
import "@/index.css";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuevaIntake } from "@/components/quote/NuevaIntake";
import { NuevaReviewAction } from "@/components/quote/NuevaReviewAction";
import { estimateInventoryLoad } from "@shared/inventoryLoad";

const params = new URLSearchParams(window.location.search);
const lang = params.get("lang") === "es" ? "es" : "en";
const missing = params.get("missing") === "1";
const loadMode = params.get("load") || "complete";
const assisted = params.has("assisted");
const storageMode = params.get("storage");
const historical = params.get("estimate");
const itemSeeds = [
  ["Cajas medianas", 12, "boxes", "Sala", "Frágiles; mantener arriba."],
  ["Sofá", 1, "sofa", "Sala", null],
  ["Silla de comedor", 2, "chair", "Comedor", null],
  ["Mesa auxiliar", 1, "table", "Sala", "Desmontar patas."],
  ["Lámpara de piso", 3, "lamp", "Sala", null],
  ["Buró", 1, "table", "Recámara", null],
  ["Cajas de libros", 2, "books", "Estudio", "No apilar más de dos."],
  ["Silla de escritorio", 1, "chair", "Estudio", null],
  ["Mesa de centro", 2, "table", "Sala", null],
  ["Maletas", 1, "luggage", "Recámara", null],
  ["Espejo", 1, "fragile", "Pasillo", "Mantener vertical."],
  ["Cajonera", 2, "dresser", "Recámara", null],
  ["Televisor", 1, "electronics", "Sala", null],
  ["Plantas", 1, "plant", "Balcón", null],
  ["Cajas pequeñas", 2, "boxes", "Cocina", null],
  ["Comedor auxiliar", 2, "table", "Comedor", null],
] as const;
const inventoryItems = missing ? [] : itemSeeds.map(([itemName, quantity, category, room, notes], index) => ({
  id: `inventory-${index + 1}`,
  itemName,
  quantity: loadMode === "invalid" && index === 15 ? 0 : quantity,
  category: loadMode === "partial" && index === 15 ? "unconfigured-category" : category,
  room,
  notes,
  ...(index === 0 ? { unitPrice: "32.00", extendedPrice: "384.00" } : {}),
}));
const categoryAverages = [
  { key: "boxes", avgVolumeM3: 0.08, avgWeightKg: 3.5 },
  { key: "sofa", avgVolumeM3: 1.6, avgWeightKg: 48 },
  { key: "chair", avgVolumeM3: 0.24, avgWeightKg: 7 },
  { key: "table", avgVolumeM3: 0.55, avgWeightKg: 18 },
  { key: "lamp", avgVolumeM3: 0.18, avgWeightKg: 4 },
  { key: "books", avgVolumeM3: 0.04, avgWeightKg: 10 },
  { key: "luggage", avgVolumeM3: 0.12, avgWeightKg: 8 },
  { key: "fragile", avgVolumeM3: 0.3, avgWeightKg: 9 },
  { key: "dresser", avgVolumeM3: 0.8, avgWeightKg: 32 },
  { key: "electronics", avgVolumeM3: 0.22, avgWeightKg: 16 },
  { key: "plant", avgVolumeM3: 0.16, avgWeightKg: 5 },
];
const quote = {
  id: "nueva-fixture",
  isPartial: false,
   quoteOrigin: assisted ? "assisted" : missing ? null : "public",
   createdByAdminId: assisted ? "creator-1" : null,
  partnerName: missing ? null : "Mudanzas del Valle",
  submittedAt: missing ? null : "2026-10-01T11:45:00Z",
   creator: missing ? null : { id: "creator-1", fullName: "Lucía Captura", email: "lucia@example.test", phone: "+52 55 9876 5432" },
   utmSource: missing ? null : "google",
   utmMedium: missing ? null : "cpc",
   utmCampaign: missing ? null : "mudanzas-cdmx",
  contactName: missing ? null : "María Test",
   contactEmail: missing ? null : params.has("long") ? `${"nombrelargo".repeat(10)}@example.test` : "maria@example.test",
   contactPhone: missing ? null : params.has("long") ? "+52 55 1234 5678 extensión 12345678901234567890" : "+52 55 1234 5678",
   user: params.has("staffUser") ? { id: "creator-1", fullName: "STAFF NOT CUSTOMER", email: "staff@example.test", phone: "STAFF PHONE" } : null,
   fromAddress: missing ? "" : params.has("long") ? `Calle con dirección extensa ${"EdificioDeptoReferencia".repeat(12)}, Ciudad de México` : "Av. Insurgentes Sur 123, Roma Norte, Ciudad de México",
  toAddress: missing ? "" : "Calle Lago 24, Anáhuac, Ciudad de México",
  homeSize: missing ? "" : "2br",
  moveDate: missing ? null : "2026-10-18T00:00:00.000Z",
  moveAvailabilityStart: missing ? null : "2026-10-17",
  moveAvailabilityEnd: missing ? null : "2026-10-21",
  preferredMoveDates: missing ? [] : ["2026-10-18"],
  blockedMoveDates: missing ? [] : ["2026-10-19"],
  requiredVehicleVolumeM3: missing ? null : "12.40",
  requiredVehicleWeightKg: missing ? null : 840,
  requiredCrewCount: missing ? null : 3,
  inventoryItems,
   inventoryLoad: missing || loadMode === "missing" ? undefined : estimateInventoryLoad(inventoryItems, categoryAverages, "2026-10-01T11:46:00.000Z", "current"),
   customerEstimate: historical ? {
     estimatedCost: 1234, estimatedCostHigh: 2345, currency: "USD", communicationVerified: false,
     truckRecommendation: {
       breakdown: historical === "mixed" ? [{name: "Camión grande", count: 1}, {name: "Camioneta", count: 2}] : [{name: "Camión grande", count: 2}],
       includedMovers: 5, estimatedHours: 4.5,
     },
     ...(historical === "same" || historical === "changed" ? { inventoryItems: historical === "changed" ? [{itemName:"Previous furniture", quantity:35, category:"furniture"}] : inventoryItems, totalItems: 35,
       totalVolumeM3: estimateInventoryLoad(inventoryItems, categoryAverages).volumeM3,
       totalWeightKg: estimateInventoryLoad(inventoryItems, categoryAverages).weightKg } :
       { totalItems: 20, totalVolumeM3: 10, totalWeightKg: 400 }),
   } : null,
   suggestedPrice: "99999", finalPrice: "88888",
   customerEstimateUnavailable: params.has("historyUnavailable"),
  estimatedCost: missing ? null : "10450.00",
  estimatedCostHigh: missing ? null : "15890.00",
  estimatedCurrency: missing ? null : "MXN",
  storageOption: missing ? null : "existing",
   storageContractStatus: storageMode ? "needs_unit" : null,
  storageExistingAreaM2: missing ? null : 5.5,
  storageExistingHeightM: missing ? null : 2.2,
   serviceMode: storageMode ? "branch_connected" : "general_point_to_point",
   storageMoveType: storageMode === "out" ? "out_of_storage" : storageMode ? "into_storage" : null,
   storageBranchSnapshot: storageMode === "transfer" ? {
     transfer: { origin: { id: "origin", brand: "U-Storage", name: "Roma", address: "Origen sucursal completo", googlePlaceId: "origin-place" },
       destination: { id: "destination", brand: "U-Storage", name: "Polanco", address: "Destino sucursal completo", googlePlaceId: "dest-place" } },
   } : { id: "branch", brand: "U-Storage", name: "Roma", address: "Dirección sucursal completa", googlePlaceId: "place" },
   storageSelectedUnitSnapshot: storageMode ? {code: "UNIT-10", usableSizeM2: 10, dimensions: "2 × 5 m"} : null,
   storageSizeM2: "99", storageSizeLabel: "RECOMMENDATION NOT SELECTED",
  quoteServices: [{ service: { nameEs: "Empaque", nameEn: "Packing" } }],
   finalReview: { ancillarySelections: missing || params.has("emptyAddons") ? [] : [
    { id: "packing", name: "Packing", nameEs: "Empaque", pricingMode: "review" },
    { id: "saved-boxes", name: "Saved box catalog", nameEs: "Catálogo de cajas guardado", pricingMode: "catalog",
      currency: "MXN", itemQuantities: { "saved-carton": 5 }, items: [
        { id: "saved-carton", name: "Saved cartons", nameEs: "Cajas guardadas", active: false, unitPrice: "25.00" },
      ] },
  ] },
   needsPacking: !missing && !params.has("emptyAddons"),
  needsUnpacking: false,
  needsInsurance: false,
  needsBox: false,
  clientNotes: missing ? null : "Llamar antes de llegar. Hay portero en el edificio.",
  followUpOwnerId: "owner-current",
  followUpOwner: { id: "owner-current", fullName: "Current owner", email: "owner@example.test" },
};

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
Object.assign(window, { refreshNuevaCommercial: () => queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes/nueva-fixture/commercial"] }) });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <main className="min-h-[100dvh] bg-[#f5f0f4] p-3 sm:p-6">
    <section data-testid="lifecycle-summary">Lifecycle summary</section>
    <div data-testid="commercial-stage-actions"><NuevaReviewAction quoteId="nueva-fixture" lang={lang} /></div>
    <NuevaIntake quoteId="nueva-fixture" quote={quote} lang={lang} />
    </main>
  </QueryClientProvider>,
);
