import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { StorageReferenceSizeGrid } from "../../client/src/components/quote/StorageReferenceSizeGrid";
import { ExistingStorageAssessment } from "../../client/src/components/quote/ExistingStorageAssessment";
import { OptionalMoveOutStorageSize } from "../../client/src/components/quote/OptionalMoveOutStorageSize";
import { StorageMoveContext } from "../../client/src/components/quote/StorageMoveContext";
import { BiddingJobPacket } from "../../client/src/components/quote/BiddingJobPacket";
import { AncillarySelectionSummary } from "../../client/src/components/quote/AncillarySelectionSummary";
import { money } from "../../client/src/components/mover/dispatchApi";
import "../../client/src/index.css";

const options = [
  { usableSizeM2: 6.6000000000000005, heightM: 2.678, capacityM3: 17.678 },
  // Same rounded label, different exact identity.
  { usableSizeM2: 6.600000000000001, heightM: 2.6781, capacityM3: 17.6781 },
];
function Fixture() {
  const lang = new URLSearchParams(location.search).get("lang") === "en" ? "en" : "es";
  const [selected, setSelected] = useState<string | null>(null);
  const [area, setArea] = useState<string>(""), [height, setHeight] = useState<string>("");
  const common = { isSpanish: lang === "es", area, height, options, loading: false, onRetry() {},
    onChange(a: string, h: string) { setArea(a); setHeight(h); } };
  return <main className="mx-auto max-w-4xl space-y-4 p-4">
    <StorageReferenceSizeGrid isSpanish={lang === "es"} options={options} area={area ? Number(area) : null}
      height={height ? Number(height) : null} selectedVariant={selected} testIdPrefix="precision"
      onSelect={(a, h, key) => { setArea(a); setHeight(h); setSelected(key); (window as any).rawSelection = { a, h, key }; }} />
    <ExistingStorageAssessment {...common} area="6.678" height="2.678" volume={10.678} readOnly />
    <OptionalMoveOutStorageSize {...common} area="6.678" height="2.678" inventoryVolume={10.678}
      optedIn onOptInChange={() => {}} failed={false} readOnly />
    <StorageMoveContext lang={lang} quote={{ storageContractStatus: "needs_unit", storageSelectedUnitSnapshot: {
      code: "006.678", usableSizeM2: 6.6000000000000005, priceMxn: "1234.567", floor: 0,
    } } as any} />
    <BiddingJobPacket lang={lang} packet={{ quote: { requiredVehicleWeightKg: 1234.567, requiredVehicleVolumeM3: "6.678" } }} />
    <AncillarySelectionSummary isSpanish={lang === "es"} quote={{ finalReview: { ancillarySelections: [
      { id: "rate", name: "Rate", nameEs: "Porcentaje", pricingMode: "percentage", percentageRate: "6.678", currency: "MXN" },
      { id: "fixed", name: "Fixed", nameEs: "Fijo", pricingMode: "fixed", fixedAmount: "1234.567", currency: "MXN" },
    ] } }} />
    <p data-testid="mover-money">{money("1234.567")}</p>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
