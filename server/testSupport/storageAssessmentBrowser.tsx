import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { ExistingStorageAssessment } from "../../client/src/components/quote/ExistingStorageAssessment";
import { OptionalMoveOutStorageSize } from "../../client/src/components/quote/OptionalMoveOutStorageSize";
import { useReportedStorageSizes } from "../../client/src/hooks/useReportedStorageSizes";
import "../../client/src/index.css";

function AssessmentFixture() {
  const [branch, setBranch] = useState("a");
  const [area, setArea] = useState("");
  const [height, setHeight] = useState("");
  const [volume, setVolume] = useState<string>("10");
  const [out, setOut] = useState(false);
  const [es, setEs] = useState(true);
  const [assisted, setAssisted] = useState(true);
  const [opted, setOpted] = useState(true);
  const [readOnly, setReadOnly] = useState(false);
  const sizes = useReportedStorageSizes(branch, true);
  const common = { referenceScope: branch, isSpanish: es, area, height, options: sizes.options, loading: sizes.loading, failed: sizes.failed,
    assistedMode: assisted, readOnly, onChange: (a: string, h: string) => { setArea(a); setHeight(h); }, onRetry: sizes.retry };
  return <main className="mx-auto max-w-5xl p-4">
    <button onClick={() => { setBranch(branch === "a" ? "b" : "a"); setArea(""); setHeight(""); }}>Switch branch</button>
    <button onClick={() => { setOut(!out); setArea(""); setHeight(""); }}>Switch direction</button>
    <button onClick={() => setEs(!es)}>Switch language</button>
    <button onClick={() => setAssisted(!assisted)}>Switch audience</button>
    <button onClick={() => setReadOnly(!readOnly)}>Switch read-only</button>
    <label>Inventory volume<input className="w-full min-w-0" aria-label="Inventory volume" value={volume} onChange={e => setVolume(e.target.value)} /></label>
    {out ? <OptionalMoveOutStorageSize {...common} optedIn={opted} onOptInChange={setOpted} inventoryVolume={volume ? Number(volume) : null} />
      : <ExistingStorageAssessment {...common} volume={volume ? Number(volume) : null} />}
  </main>;
}
createRoot(document.getElementById("root")!).render(<AssessmentFixture />);
