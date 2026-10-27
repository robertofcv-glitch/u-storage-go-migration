import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import i18next from "i18next";
import { I18nextProvider } from "react-i18next";
import { PlatformSelect } from "../../client/src/components/ui/platform-select";
import { Calendar } from "../../client/src/components/ui/calendar";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "../../client/src/components/ui/dialog";
import { Button } from "../../client/src/components/ui/button";
import "../../client/src/index.css";

const es = new URLSearchParams(location.search).get("lang") === "es";
const i18n = i18next.createInstance();
void i18n.init({ lng: es ? "es" : "en", initImmediate: false, resources: {} });
function Fixture() {
  const [value, setValue] = useState("");
  const [parent, setParent] = useState("a");
  const [child, setChild] = useState("");
  const [writes, setWrites] = useState(0);
  const [payload, setPayload] = useState("");
  const [ready, setReady] = useState(false);
  const [date, setDate] = useState<Date>();
  const [dirty, setDirty] = useState(false);
  return <main className="mx-auto max-w-xl space-y-4 p-4">
    <h1>{es ? "Controles de plataforma" : "Platform controls"}</h1>
    <output aria-label="writes">{writes}</output>
    <output aria-label="dirty">{String(dirty)}</output>
    <form className="space-y-3" onChangeCapture={() => setDirty(true)} onSubmit={event => {
      event.preventDefault();
      setPayload(String(new FormData(event.currentTarget).get("choice")));
    }}>
      <label>{es ? "Selección obligatoria" : "Required choice"}<PlatformSelect className="block w-full" name="choice" required value={value}
        onChange={event => { setValue(event.target.value); setWrites(n => n + 1); }}>
        <option value="">{es ? "Sin selección" : "No selection"}</option>
        <option value="blocked" disabled>{es ? "No disponible" : "Unavailable"}</option>
        <option value="first">{es ? "Primera opción" : "First option"}</option>
        <option value="second">{es ? "Segunda opción" : "Second option"}</option>
      </PlatformSelect></label>
      <Button type="submit">Submit</Button>
      <Button type="button" onClick={() => setValue("")}>Clear</Button>
      <output aria-label="payload">{payload}</output>
      <PlatformSelect aria-label="Uncontrolled" name="uncontrolled" defaultValue="first">
        <option value="first">First</option><option value="second">Second</option>
      </PlatformSelect>
      <Button type="reset">Reset</Button>
    </form>
    <label>Parent<PlatformSelect value={parent} onChange={event => { setParent(event.target.value); setChild(""); }}>
      <option value="a">Company A</option><option value="b">Company B</option>
    </PlatformSelect></label>
    <label>Child<PlatformSelect value={child} onChange={event => setChild(event.target.value)}>
      <option value="">None</option><option value={parent}>Person {parent}</option>
    </PlatformSelect></label>
    <label>Action<PlatformSelect value="" onChange={() => setWrites(n => n + 1)}>
      <option value="">Choose action</option><option value="apply">Apply</option>
    </PlatformSelect></label>
    <label>Declined confirmation<PlatformSelect value="first" onChange={() => setWrites(n => n + 1)}>
      <option value="first">First</option><option value="second">Second</option>
    </PlatformSelect></label>
    <label>Uncontrolled action<PlatformSelect defaultValue="" onChange={event => {
      setWrites(n => n + 1); event.target.value = "";
    }}><option value="">Choose action</option><option value="apply">Apply</option></PlatformSelect></label>
    <PlatformSelect aria-label="Disabled" disabled><option>Disabled</option></PlatformSelect>
    <Dialog><DialogTrigger asChild><Button>Dialog</Button></DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogTitle>{es ? "Opciones en diálogo" : "Dialog choices"}</DialogTitle>
        <label>{es ? "Usuario existente" : "Existing user"}<PlatformSelect value={value} onChange={event => setValue(event.target.value)}>
          <option value="">None</option>
          {Array.from({ length: 30 }, (_, n) => <option key={n} value={`account-${n}`}>
            {`Synthetic Account ${n} · account-${n}@example.test · long-company-name-with-no-spaces`}
          </option>)}
        </PlatformSelect></label>
      </DialogContent>
    </Dialog>
    <label>Recovery<PlatformSelect disabled={!ready}><option value="">None</option>{ready && <option value="ready">Ready</option>}</PlatformSelect></label>
    {!ready && <p role="alert">Choices unavailable</p>}
    <Button onClick={() => setReady(true)}>Retry</Button>
    <Calendar aria-label="Calendar" mode="single" selected={date} onSelect={setDate}
      defaultMonth={new Date(2026, 9, 1)} captionLayout="dropdown" startMonth={new Date(2025, 0)} endMonth={new Date(2027, 11)} />
    <output aria-label="date">{date?.toLocaleDateString("en-CA")}</output>
  </main>;
}
createRoot(document.getElementById("root")!).render(<I18nextProvider i18n={i18n}><Fixture /></I18nextProvider>);
