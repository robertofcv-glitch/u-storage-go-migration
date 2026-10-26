import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from "../../client/src/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../../client/src/components/ui/tabs";
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from "../../client/src/components/ui/select";
import { Table, TableBody, TableCell, TableRow } from "../../client/src/components/ui/table";
import { Button } from "../../client/src/components/ui/button";
import { Input } from "../../client/src/components/ui/input";
import { InventoryChat } from "../../client/src/components/quote/InventoryChat";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

function Controls() {
  const es = new URLSearchParams(location.search).get("lang") === "es";
  const [saved, setSaved] = useState(false);
  return <main className="mx-auto max-w-4xl p-4">
    <h1>{es ? "Controles móviles" : "Mobile controls"}</h1>
    <Tabs defaultValue="0">
      <TabsList aria-label="Sections">{Array.from({ length: 8 }, (_, n) => <TabsTrigger key={n} value={String(n)}>{es ? `Configuración de empresa ${n}` : `Company configuration ${n}`}</TabsTrigger>)}</TabsList>
      {Array.from({ length: 8 }, (_, n) => <TabsContent key={n} value={String(n)}>Panel {n}</TabsContent>)}
    </Tabs>
    <Dialog><DialogTrigger asChild><Button>Edit</Button></DialogTrigger>
      <DialogContent><DialogHeader><DialogTitle>{es ? "Actualizar información de la empresa y equipo" : "Update company and team information"}</DialogTitle><DialogDescription>{es ? "Formulario sintético de verificación" : "Synthetic verification form"}</DialogDescription></DialogHeader>
        <form onSubmit={event => { event.preventDefault(); setSaved(true); }} className="space-y-4">
          {Array.from({ length: 12 }, (_, n) => <label key={n} className="block">Field {n}<Input required={n === 0} name={`field-${n}`} autoComplete={n === 0 ? "name" : "off"} /></label>)}
          <Select defaultValue="a"><SelectTrigger aria-label="Company"><SelectValue /></SelectTrigger><SelectContent>{Array.from({ length: 30 }, (_, n) => <SelectItem key={n} value={n === 0 ? "a" : String(n)}>Company {n} — Nombre de una empresa con una descripción muy larga</SelectItem>)}</SelectContent></Select>
          {saved && <p role="status">Saved</p>}
          <DialogFooter><Button type="submit">Save changes</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <Table><TableBody><TableRow>{Array.from({ length: 12 }, (_, n) => <TableCell key={n}>Column {n} <Button aria-label={`Row action ${n}`}>Edit</Button></TableCell>)}</TableRow></TableBody></Table>
  </main>;
}
function InventoryControls() {
  const [items, setItems] = useState<any[]>([]);
  return <main className="mx-auto max-w-4xl p-4">
    <InventoryChat externalItems={items} onItemsChange={setItems} onComplete={() => {}} />
    <output data-testid="uploaded-items">{items.map(item => item.name).join(", ")}</output>
  </main>;
}
const params = new URLSearchParams(location.search);
void i18n.changeLanguage(params.get("lang") || "es").then(() => {
  createRoot(document.getElementById("root")!).render(params.has("inventory")
    ? <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><InventoryControls /></QueryClientProvider>
    : <Controls />);
});
