import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Clock3, History, Loader2, Plus, RefreshCw, Search, Truck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { actualTrucksStageAllowed, canRecordActualTrucks, type ActualTruckInput, type ActualTruckRevision, type ActualTruckSnapshot, type ActualTrucksView } from "@shared/serviceActualTrucks";

type Lang = "es" | "en";
type FleetVehicle = {
  vehicleId: string;
  moverProfileId: string;
  name: string;
  licensePlate: string;
  companyName: string;
  truckType: string;
};
type DraftTruck =
  | { rowId: string; source: "platform"; vehicleId: string; name: string; licensePlate: string; companyName: string; truckType: string; notes: string }
  | { rowId: string; source: "off_platform"; name: string; licensePlate: string; companyName: string; truckType: string; notes: string };
type ServiceActualTrucksProps = {
  serviceId: string;
  service: any;
  permissions: string[];
  accessKey: string;
  lang: Lang;
  onChanged: () => void;
};

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const createKey = () => crypto.randomUUID();
const emptyDraft = (): DraftTruck[] => [];

function snapshotToDraft(trucks: ActualTruckSnapshot[] = []): DraftTruck[] {
  return trucks.map((truck, index) => truck.source === "platform"
    ? { rowId: `saved-${index}-${truck.vehicleId || ""}`, source: "platform", vehicleId: truck.vehicleId || "",
      name: truck.name || "", licensePlate: truck.licensePlate || "", companyName: truck.companyName || "",
      truckType: truck.truckType || "", notes: truck.notes || "" }
    : { rowId: `saved-${index}-${truck.name}`, source: "off_platform", name: truck.name || "",
      licensePlate: truck.licensePlate || "", companyName: truck.companyName || "",
      truckType: truck.truckType || "", notes: truck.notes || "" });
}

function displayDate(value: string, lang: Lang) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(lang === "es" ? "es" : "en", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function ServiceActualTrucks({ serviceId, service, permissions, accessKey, lang, onChanged }: ServiceActualTrucksProps) {
  const es = lang === "es";
  const text = (spanish: string, english: string) => es ? spanish : english;
  const contextKey = `${serviceId}:${accessKey}`;
  const record = service?.actualTrucks as ActualTrucksView | undefined;
  const canEdit = canRecordActualTrucks(permissions) && actualTrucksStageAllowed(service || {});
  const [draft, setDraft] = useState<DraftTruck[]>(() => record ? snapshotToDraft(record.trucks) : emptyDraft());
  const [reason, setReason] = useState("");
  const [fleetQuery, setFleetQuery] = useState("");
  const [fleetResults, setFleetResults] = useState<FleetVehicle[]>([]);
  const [fleetBusy, setFleetBusy] = useState(false);
  const [fleetError, setFleetError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [localView, setLocalView] = useState<ActualTrucksView | undefined>(record ? clone(record) : undefined);
  const [draftDirty, setDraftDirty] = useState(false);
  const mountedContext = useRef(contextKey);
  const activeContext = useRef(contextKey);
  const contextEpoch = useRef(0);
  const lock = useRef(false);
  const requestGeneration = useRef(0);
  const keys = useRef(new Map<string, string>());
  const currentView = localView ?? record;
  const currentVersion = currentView?.version ?? 0;

  if (activeContext.current !== contextKey) {
    activeContext.current = contextKey;
    contextEpoch.current += 1;
  }
  useEffect(() => {
    if (mountedContext.current === contextKey) return;
    mountedContext.current = contextKey;
    requestGeneration.current += 1;
    lock.current = false;
    setBusy(false);
    setDraft(record ? snapshotToDraft(record.trucks) : emptyDraft());
    setReason("");
    setFleetQuery("");
    setFleetResults([]);
    setFleetError("");
    setError("");
    setConflict(false);
    setLocalView(record ? clone(record) : undefined);
    setDraftDirty(false);
  }, [contextKey]); // Context changes retire the previous form; normal refetches do not.

  useEffect(() => {
    if (mountedContext.current !== contextKey || !record) return;
    // Keep the revision being corrected latched while editing. An incidental
    // refetch must not grant authority to overwrite a newer writer's revision.
    if (!draftDirty && !lock.current && (!localView || record.version >= localView.version)) {
      setLocalView(clone(record));
      setDraft(snapshotToDraft(record.trucks));
      setReason("");
    }
  }, [record, contextKey, draftDirty]);

  const markEdited = (next: DraftTruck[]) => {
    setDraft(next);
    setDraftDirty(true);
    setError("");
  };
  const addOffPlatform = () => {
    if (!canEdit || busy) return;
    markEdited([...draft, { rowId: createKey(), source: "off_platform", name: "", licensePlate: "", companyName: "", truckType: "", notes: "" }]);
  };
  const searchFleet = async () => {
    const query = fleetQuery.trim();
    if (!canEdit || query.length < 2 || busy || fleetBusy) return;
    const generation = ++requestGeneration.current;
    const epoch = contextEpoch.current;
    setFleetBusy(true);
    setFleetError("");
    setFleetResults([]);
    try {
      const response = await fetch(`/api/admin/services/${encodeURIComponent(serviceId)}/actual-trucks/fleet?q=${encodeURIComponent(query)}`, { credentials: "include" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.message || text("No se pudo buscar la flota.", "Could not search the fleet."));
      if (activeContext.current !== contextKey || contextEpoch.current !== epoch || generation !== requestGeneration.current) return;
      if (!Array.isArray(body?.vehicles)) throw new Error(text("Respuesta de flota no válida.", "Invalid fleet response."));
      setFleetResults(body.vehicles);
    } catch (cause: any) {
      if (activeContext.current === contextKey && contextEpoch.current === epoch && generation === requestGeneration.current) setFleetError(cause?.message || text("No se pudo buscar la flota.", "Could not search the fleet."));
    } finally {
      if (activeContext.current === contextKey && contextEpoch.current === epoch && generation === requestGeneration.current) setFleetBusy(false);
    }
  };
  const addPlatformTruck = (vehicle: FleetVehicle) => {
    if (!canEdit || busy || draft.some(item => item.source === "platform" && item.vehicleId === vehicle.vehicleId)) return;
    markEdited([...draft, {
      rowId: createKey(), source: "platform", vehicleId: vehicle.vehicleId,
      name: vehicle.name || "", licensePlate: vehicle.licensePlate || "", companyName: vehicle.companyName || "",
      truckType: vehicle.truckType || "", notes: "",
    }]);
  };
  const updateOffPlatform = (rowId: string, field: "name" | "licensePlate" | "companyName" | "truckType" | "notes", value: string) => {
    markEdited(draft.map(item => item.rowId === rowId && item.source === "off_platform" ? { ...item, [field]: value } : item));
  };
  const removeTruck = (rowId: string) => markEdited(draft.filter(item => item.rowId !== rowId));

  const save = async () => {
    if (lock.current || busy || !canEdit || !draftDirty || draft.length < 1 || !reason.trim()) return;
    const trucks: ActualTruckInput[] = draft.map(truck => truck.source === "platform"
      ? { source: "platform", vehicleId: truck.vehicleId }
      : { source: "off_platform", name: truck.name.trim(), licensePlate: truck.licensePlate.trim(),
        companyName: truck.companyName.trim(), truckType: truck.truckType.trim(), notes: truck.notes.trim() });
    const payload = { expectedVersion: currentVersion, reason: reason.trim(), trucks };
    const signature = JSON.stringify(payload);
    if (!keys.current.has(signature)) keys.current.set(signature, createKey());
    const requestContext = contextKey;
    const epoch = contextEpoch.current;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/services/${encodeURIComponent(serviceId)}/actual-trucks`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: keys.current.get(signature), ...payload }),
      });
      const body = await response.json().catch(() => ({}));
      if (activeContext.current !== requestContext || contextEpoch.current !== epoch) return;
      if (response.status === 409) {
        setConflict(true);
        setError(text("El registro cambió en otra sesión. Recarga para revisar la versión vigente.", "This record changed in another session. Reload to review the current version."));
        return;
      }
      if (!response.ok) throw new Error(body?.message || text("No se pudo guardar el registro.", "Could not save the record."));
      if (!Number.isInteger(body.version) || body.version < 1 || !Array.isArray(body.trucks) ||
          body.revision?.version !== body.version)
        throw new Error(text("No se pudo verificar la respuesta. Reintenta el mismo registro.", "The response could not be verified. Retry the same record."));
      const savedView: ActualTrucksView = {
        version: body.version,
        trucks: Array.isArray(body.trucks) ? body.trucks : [],
        history: body.revision
          ? [body.revision as ActualTruckRevision, ...(currentView?.history || []).filter(item => item.version !== body.revision.version)]
          : currentView?.history || [],
      };
      setLocalView(savedView);
      setDraft(snapshotToDraft(savedView.trucks));
      setDraftDirty(false);
      setReason("");
      setConflict(false);
      keys.current.delete(signature);
      onChanged();
    } catch (cause: any) {
      if (activeContext.current === requestContext && contextEpoch.current === epoch) setError(cause?.message || text("No se pudo guardar el registro.", "Could not save the record."));
      // Keep the exact payload key after network ambiguity; resubmitting is always a deliberate staff action.
    } finally {
      if (activeContext.current === requestContext && contextEpoch.current === epoch) {
        lock.current = false;
        setBusy(false);
      }
    }
  };

  const reloadCurrent = async () => {
    if (lock.current || reloading) return;
    const requestContext = contextKey;
    const epoch = contextEpoch.current;
    setReloading(true);
    setError("");
    try {
      onChanged();
      const response = await fetch(`/api/admin/services/${encodeURIComponent(serviceId)}`, { credentials: "include" });
      const body = await response.json().catch(() => ({}));
      if (activeContext.current !== requestContext || contextEpoch.current !== epoch) return;
      if (!response.ok || !body?.actualTrucks) throw new Error(body?.message || text("No se pudo recargar el registro vigente.", "Could not reload the current record."));
      const fresh = body.actualTrucks as ActualTrucksView;
      setLocalView(clone(fresh));
      setDraft(snapshotToDraft(fresh.trucks));
      setReason("");
      setDraftDirty(false);
      setConflict(false);
      setFleetResults([]);
      setError("");
    } catch (cause: any) {
      if (activeContext.current === requestContext && contextEpoch.current === epoch) setError(cause?.message || text("No se pudo recargar el registro vigente.", "Could not reload the current record."));
    } finally {
      if (activeContext.current === requestContext && contextEpoch.current === epoch) setReloading(false);
    }
  };

  const history = currentView?.history || [];
  const dirty = draftDirty || reason.trim().length > 0;
  const duplicatePlatform = new Set(draft.filter(item => item.source === "platform").map(item => item.source === "platform" ? item.vehicleId : ""));
  const invalidDraft = draft.length < 1 || draft.length > 50 ||
    draft.some(item => item.source === "platform" ? !item.vehicleId : !item.name.trim() || !item.companyName.trim());
  const canSave = canEdit && dirty && !invalidDraft && !!reason.trim() && !busy && !conflict;

  const truckLabel = (truck: ActualTruckSnapshot | DraftTruck) => truck.source === "platform"
    ? text("Flota de plataforma", "Platform fleet")
    : text("Fuera de plataforma", "Off-platform");
  const renderSnapshot = (truck: ActualTruckSnapshot) => <div key={`${truck.source}-${truck.vehicleId || truck.name}`} className="min-w-0">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-medium text-foreground">{truck.name || text("Camión sin nombre", "Unnamed truck")}</span>
      {truck.licensePlate && <span className="font-mono text-xs text-muted-foreground">{truck.licensePlate}</span>}
      <span className="rounded-full bg-[hsl(var(--muted))] px-2 py-0.5 text-[11px]">{truckLabel(truck)}</span>
    </div>
    <p className="mt-1 text-xs text-muted-foreground">{[truck.companyName, truck.truckType].filter(Boolean).join(" · ") || text("Sin detalles adicionales", "No additional details")}</p>
    {truck.notes && <p className="mt-1 whitespace-pre-wrap text-sm">{truck.notes}</p>}
  </div>;

  return <section className="min-w-0 space-y-4 [overflow-wrap:anywhere]" data-testid="service-actual-trucks">
    <Card className="overflow-hidden border-[hsl(var(--border))] bg-[hsl(var(--card))]">
      <CardHeader className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.28)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[hsl(var(--primary)/0.1)] text-[hsl(var(--primary))]"><Truck className="h-5 w-5" /></span>
            <div>
              <CardTitle className="text-lg">{text("Camiones realmente utilizados", "Trucks actually used")}</CardTitle>
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{text("Registro histórico independiente de la planificación. No se deduce de una asignación.", "A historical record separate from planning. It is never inferred from an assignment.")}</p>
            </div>
          </div>
          {currentView && <div className="rounded-lg border bg-background px-3 py-2 text-right">
            <span className="block font-mono text-[11px] uppercase tracking-wide text-muted-foreground">{text("Versión", "Version")}</span>
            <span className="font-mono text-lg font-semibold">v{currentView.version}</span>
          </div>}
        </div>
      </CardHeader>
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div role="note" className="flex gap-3 rounded-xl border border-amber-300/70 bg-amber-50/70 p-3 text-sm text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{text(
            "La declaración del personal documenta lo que se reportó históricamente. No demuestra preparación ni ejecución, no cambia el acuerdo original, los pagos ni las asignaciones planificadas, y no reserva recursos ni reabre el servicio.",
            "This staff attestation documents what was reported historically. It does not prove readiness or execution, change the original agreement, payments, or planned assignments, reserve resources, or reopen the service.",
          )}</p>
        </div>

        {!currentView ? <div data-testid="service-actual-trucks-unavailable" role="status" className="rounded-xl border border-dashed border-amber-400/70 bg-amber-50/40 p-5">
          <p className="font-medium">{text("Registro no disponible", "Record unavailable")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{text("No se recibió el historial de camiones reales. Esto no significa que no se usaron camiones.", "The actual-truck record was not provided. This does not mean no trucks were used.")}</p>
        </div> : <>
          <div className="rounded-xl border p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="font-semibold">{text("Registro vigente", "Current record")}</h3>
              <span className="text-xs text-muted-foreground">{currentView.trucks.length} {text("camiones", "trucks")}</span>
            </div>
            {currentView.trucks.length ? <ul className="divide-y">
              {currentView.trucks.map((truck, index) => <li key={`${truck.source}-${truck.vehicleId || truck.name}-${index}`} className="py-3 first:pt-0 last:pb-0">{renderSnapshot(truck)}</li>)}
            </ul> : <div className="rounded-lg bg-[hsl(var(--muted)/0.45)] p-3 text-sm text-muted-foreground">
              {text("Aún no hay camiones registrados como utilizados.", "No trucks have been recorded as used yet.")}
            </div>}
          </div>

          {canEdit && <div className="space-y-4 rounded-xl border border-[hsl(var(--primary)/0.28)] bg-[hsl(var(--primary)/0.025)] p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold">{text(currentView.trucks.length ? "Corregir registro" : "Registrar camiones", currentView.trucks.length ? "Correct record" : "Record trucks")}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{text("La lista siguiente reemplazará el registro vigente. Explica por qué se registra o corrige.", "The list below will replace the current record. Explain why it is being recorded or corrected.")}</p>
              </div>
              {draftDirty && <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-900">{text("Cambios sin guardar", "Unsaved changes")}</span>}
            </div>

            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div>
                <Label htmlFor="actual-trucks-fleet-search">{text("Buscar flota", "Search fleet")}</Label>
                <div className="mt-1 flex gap-2">
                  <Input id="actual-trucks-fleet-search" className="w-0 min-w-0 flex-1" value={fleetQuery} onChange={event => setFleetQuery(event.target.value)}
                    onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void searchFleet(); } }}
                    placeholder={text("Nombre, placa o empresa", "Name, plate, or company")} disabled={busy || fleetBusy} />
                  <Button type="button" variant="outline" onClick={() => void searchFleet()} disabled={fleetQuery.trim().length < 2 || busy || fleetBusy}>
                    {fleetBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                    <span className="ml-2">{text("Buscar", "Search")}</span>
                  </Button>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{text("Busca con al menos 2 caracteres. Añade cada vehículo realmente utilizado.", "Search with at least 2 characters. Add each vehicle actually used.")}</p>
              </div>
              <div className="flex items-end"><Button type="button" variant="outline" onClick={addOffPlatform} disabled={busy || draft.length >= 50}>
                <Plus className="mr-2 h-4 w-4" />{text("Añadir externo", "Add external")}
              </Button></div>
            </div>

            {fleetError && <p role="alert" className="text-sm text-destructive">{fleetError}</p>}
            {fleetResults.length > 0 && <div className="max-h-64 overflow-auto rounded-lg border bg-background" aria-label={text("Resultados de flota", "Fleet results")}>
              {fleetResults.map(vehicle => {
                const alreadyAdded = duplicatePlatform.has(vehicle.vehicleId);
                return <div key={vehicle.vehicleId} className="flex flex-wrap items-center justify-between gap-3 border-b p-3 last:border-0">
                  <div className="min-w-0">
                    <p className="font-medium">{vehicle.name || text("Camión sin nombre", "Unnamed truck")} <span className="font-mono text-xs text-muted-foreground">{vehicle.licensePlate}</span></p>
                    <p className="text-xs text-muted-foreground">{[vehicle.companyName, vehicle.truckType].filter(Boolean).join(" · ")}</p>
                  </div>
                  <Button type="button" size="sm" variant="secondary" onClick={() => addPlatformTruck(vehicle)} disabled={busy || alreadyAdded || draft.length >= 50}>
                    <Plus className="mr-1 h-3.5 w-3.5" />{text(alreadyAdded ? "Añadido" : "Añadir", alreadyAdded ? "Added" : "Add")}
                  </Button>
                </div>;
              })}
            </div>}
            {fleetQuery.trim().length >= 2 && !fleetBusy && !fleetError && fleetResults.length === 0 && <p className="text-sm text-muted-foreground">{text("No hay resultados. Prueba otra búsqueda.", "No results. Try another search.")}</p>}

            {draft.length > 0 && <div className="space-y-3">
              {draft.map((truck, index) => <div key={truck.rowId} className="rounded-lg border bg-background p-3 sm:p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2"><span className="grid h-6 w-6 place-items-center rounded-full bg-[hsl(var(--muted))] font-mono text-xs">{String(index + 1).padStart(2, "0")}</span>
                    <span className="text-sm font-semibold">{truck.source === "platform" ? text("Vehículo de flota", "Fleet vehicle") : text("Vehículo externo", "External vehicle")}</span>
                  </div>
                  <Button type="button" size="sm" variant="ghost" aria-label={text("Quitar camión", "Remove truck")} onClick={() => removeTruck(truck.rowId)} disabled={busy}>
                    <X className="mr-1 h-4 w-4" />{text("Quitar", "Remove")}
                  </Button>
                </div>
                {truck.source === "platform"
                  ? <div className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                      <p><span className="text-muted-foreground">{text("Vehículo", "Vehicle")}: </span>{truck.name || truck.vehicleId}</p>
                      <p><span className="text-muted-foreground">{text("Placa", "Plate")}: </span><span className="font-mono">{truck.licensePlate || "—"}</span></p>
                      <p><span className="text-muted-foreground">{text("Empresa", "Company")}: </span>{truck.companyName || "—"}</p>
                      <p><span className="text-muted-foreground">{text("Tipo", "Type")}: </span>{truck.truckType || "—"}</p>
                    </div>
                  : <div className="grid gap-3 sm:grid-cols-2">
                      <div><Label htmlFor={`truck-name-${truck.rowId}`}>{text("Nombre", "Name")} *</Label><Input id={`truck-name-${truck.rowId}`} value={truck.name} maxLength={200} onChange={event => updateOffPlatform(truck.rowId, "name", event.target.value)} disabled={busy} /></div>
                      <div><Label htmlFor={`truck-company-${truck.rowId}`}>{text("Empresa", "Company")} *</Label><Input id={`truck-company-${truck.rowId}`} value={truck.companyName} maxLength={200} onChange={event => updateOffPlatform(truck.rowId, "companyName", event.target.value)} disabled={busy} /></div>
                      <div><Label htmlFor={`truck-plate-${truck.rowId}`}>{text("Placa", "License plate")}</Label><Input id={`truck-plate-${truck.rowId}`} value={truck.licensePlate} maxLength={100} onChange={event => updateOffPlatform(truck.rowId, "licensePlate", event.target.value)} disabled={busy} /></div>
                      <div><Label htmlFor={`truck-type-${truck.rowId}`}>{text("Tipo", "Truck type")}</Label><Input id={`truck-type-${truck.rowId}`} value={truck.truckType} maxLength={200} onChange={event => updateOffPlatform(truck.rowId, "truckType", event.target.value)} disabled={busy} /></div>
                      <div className="sm:col-span-2"><Label htmlFor={`truck-notes-${truck.rowId}`}>{text("Notas", "Notes")}</Label><Textarea id={`truck-notes-${truck.rowId}`} value={truck.notes} maxLength={1000} rows={2} onChange={event => updateOffPlatform(truck.rowId, "notes", event.target.value)} disabled={busy} /></div>
                    </div>}
              </div>)}
            </div>}

            <div>
              <Label htmlFor="actual-trucks-reason">{text("Motivo del registro o corrección", "Record or correction reason")} *</Label>
              <Textarea id="actual-trucks-reason" value={reason} maxLength={2000} rows={3} disabled={busy}
                placeholder={text("Indica qué se confirmó y por qué se registra ahora.", "Describe what was confirmed and why it is being recorded now.")}
                onChange={event => { setReason(event.target.value); setDraftDirty(true); setError(""); }} />
              <p className="mt-1 text-xs text-muted-foreground">{reason.length}/2000</p>
            </div>

            {conflict && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <span>{text("La versión del servidor es distinta. Recarga para ver el registro actual; tus cambios locales se descartarán.", "The server version differs. Reload to see the current record; your local changes will be discarded.")}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => void reloadCurrent()} disabled={reloading}>
                {reloading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                {text("Recargar y descartar", "Reload and discard")}
              </Button>
            </div>}
            {error && !conflict && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <p className="max-w-xl text-xs text-muted-foreground">{text("Se guardará una nueva versión histórica. Un error de conexión no reintenta automáticamente; puedes volver a guardar el mismo contenido.", "Saving creates a new historical version. Connection errors are not retried automatically; you can deliberately submit the same content again.")}</p>
              <Button type="button" onClick={() => void save()} disabled={!canSave}>
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
                {busy ? text("Guardando", "Saving") : text("Guardar registro", "Save record")}
              </Button>
            </div>
          </div>}
          {!canEdit && <p className="rounded-lg border bg-[hsl(var(--muted)/0.35)] p-3 text-sm text-muted-foreground">
            {text("Solo lectura. Se requiere permiso operativo y una etapa compatible para registrar o corregir.", "Read only. An operations permission and an eligible service stage are required to record or correct.")}
          </p>}
        </>}
      </CardContent>
    </Card>

    {currentView && <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2"><History className="h-4 w-4 text-[hsl(var(--primary))]" /><CardTitle className="text-base">{text("Historial de cambios", "Change history")}</CardTitle></div>
        <p className="text-sm text-muted-foreground">{text("Cada versión conserva quién informó el cambio, cuándo y por qué.", "Each version preserves who reported the change, when, and why.")}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        {history.length === 0 ? <p className="rounded-lg bg-[hsl(var(--muted)/0.4)] p-3 text-sm text-muted-foreground">{text("Todavía no hay revisiones históricas.", "There are no historical revisions yet.")}</p>
          : history.map((revision: ActualTruckRevision) => <details key={revision.version} className="group rounded-xl border bg-background">
            <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 p-3 [&::-webkit-details-marker]:hidden">
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-[hsl(var(--primary)/0.08)] font-mono text-xs font-semibold text-[hsl(var(--primary))]">v{revision.version}</span>
                <div><p className="font-medium">{revision.actorName || text("Personal de operaciones", "Operations staff")}</p>
                  <p className="flex items-center gap-1 text-xs text-muted-foreground"><Clock3 className="h-3 w-3" />{displayDate(revision.at, lang)}{revision.activeRole ? ` · ${revision.activeRole}` : ""}</p>
                </div>
              </div>
              <span className="text-xs text-muted-foreground group-open:hidden">{text("Ver detalle", "View details")}</span>
              <span className="hidden text-xs text-muted-foreground group-open:inline">{text("Ocultar", "Hide")}</span>
            </summary>
            <div className="space-y-3 border-t px-3 py-3">
              <div><p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{text("Motivo", "Reason")}</p><p className="whitespace-pre-wrap text-sm">{revision.reason || "—"}</p></div>
              <div className="grid gap-3 md:grid-cols-2">
                <div><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{text("Valores anteriores", "Previous values")}</p>
                  {revision.before?.length ? <ul className="space-y-2">{revision.before.map((item, index) => <li key={`before-${revision.version}-${index}`} className="rounded-lg bg-[hsl(var(--muted)/0.35)] p-2.5">{renderSnapshot(item)}</li>)}</ul>
                    : <p className="text-sm text-muted-foreground">{text("Sin valores anteriores", "No previous values")}</p>}</div>
                <div><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{text("Valores registrados", "Recorded values")}</p>
                  {revision.trucks?.length ? <ul className="space-y-2">{revision.trucks.map((item, index) => <li key={`after-${revision.version}-${index}`} className="rounded-lg bg-[hsl(var(--muted)/0.35)] p-2.5">{renderSnapshot(item)}</li>)}</ul>
                    : <p className="text-sm text-muted-foreground">{text("No hay camiones en esta versión", "No trucks in this version")}</p>}</div>
              </div>
            </div>
          </details>)}
      </CardContent>
    </Card>}
  </section>;
}

export default ServiceActualTrucks;
