import { useState } from "react";
import { createRoot } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import "@/index.css";
import { AddressAutocomplete } from "@/components/ui/address-autocomplete";
import { AdminCityCoverage } from "./AdminCityCoverage";

const i18n = createInstance();
void i18n.init({ lng: new URLSearchParams(window.location.search).get("lang") || "en", fallbackLng: "en", resources: {}, initImmediate: false });

function Fixture() {
  const [address, setAddress] = useState("");
  const [editor, setEditor] = useState(false);
  return <I18nextProvider i18n={i18n}>
    <main className="mx-auto max-w-4xl space-y-8 p-4">
      <label className="block text-sm font-semibold">Pickup address</label>
      <AddressAutocomplete
        value={address}
        onChange={value => setAddress(value)}
        allowBranchSelection={false}
        coverageEndpoint="from"
        contextAddress="5 Branch Plaza, Test City"
        contextPlaceId="place-destination"
        contextBranchId="branch-destination"
        placeholder="Search a pickup address"
        data-testid="coverage-address-input"
      />
      <p data-testid="retained-address">{address}</p>
      <button type="button" onClick={() => setEditor(value => !value)}>{editor ? "Close editor" : "Open editor"}</button>
      {editor && <AdminCityCoverage cityId="test-city" cityName="Test City" />}
    </main>
  </I18nextProvider>;
}

createRoot(document.getElementById("root")!).render(<Fixture />);
