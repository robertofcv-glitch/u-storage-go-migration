import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, CircleCheck, Clock3, Save } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { GuidedReviewSteps, type GuidedStep, type GuidedStepId } from "@/components/quote/GuidedReviewSteps";
import { InventoryEditor } from "@/components/quote/InventoryEditor";
import { QuoteFinancePanel } from "@/components/quote/QuoteFinancePanel";
import { ServiceAllocation } from "@/components/dispatch/ServiceAllocation";
import { AddressAutocomplete } from "@/components/ui/address-autocomplete";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { hasPlatformPermission } from "@shared/platformAdmin";
import { serviceCommandPermissions } from "@shared/servicePreparation";
import { SERVICE_WORKING_SECTIONS, initialServiceWorkingDetails, type ServiceWorkingDetails, type ServiceWorkingSection } from "@shared/serviceWorkingDetails";
import { localInput, localTimeCandidates, resolveLocalTime } from "@shared/cityTime";
import { isValidTimezone } from "@shared/timezone";

type Lang = "es" | "en";
type WorkingRecord = { [key: string]: any; version: number; workingDetails?: ServiceWorkingDetails; workspaceAvailable?: boolean };
const sections: ServiceWorkingSection[] = [...SERVICE_WORKING_SECTIONS];
const sectionForStep: Record<GuidedStepId, ServiceWorkingSection> = {
  contact: "contact", route: "route", inventory: "inventory", estimate: "price",
  price: "price", allocation: "allocation", delivery: "delivery",
};
const stepIds: GuidedStepId[] = ["contact", "route", "inventory", "price", "allocation", "delivery"];
const stepNames: Record<GuidedStepId, [string, string]> = {
  contact: ["Contacto", "Contact"], route: ["Ruta y accesos", "Route & access"],
  inventory: ["Inventario", "Inventory"], estimate: ["Precio y fecha", "Price & date"],
  price: ["Precio y fecha", "Price & date"], allocation: ["Asignación", "Allocation"],
  delivery: ["Ajustes y pagos", "Adjustments & payments"],
};
const stepSummaries: Record<GuidedStepId, [string, string]> = {
  contact: ["Confirma cómo contactar al cliente.", "Confirm how to reach the customer."],
  route: ["Actualiza las direcciones y los accesos del servicio.", "Update service addresses and access notes."],
  inventory: ["Edita una copia operativa; el inventario del acuerdo original permanece intacto.", "Edit an operational copy; the original agreement inventory stays unchanged."],
  estimate: ["La fecha local y el precio propuesto no modifican el acuerdo.", "Local date and proposed price do not amend the agreement."],
  price: ["La fecha local y el precio propuesto no modifican el acuerdo.", "Local date and proposed price do not amend the agreement."],
  allocation: ["Aclara el método de asignación y revisa los recursos.", "Clarify the allocation method and review resources."],
  delivery: ["Deja notas de entrega y accede a las herramientas financieras autorizadas.", "Add handoff notes and open authorized finance tools."],
};
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const createKey = () => crypto.randomUUID();

async function sendCommand(serviceId: string, payload: Record<string, unknown>, key: string) {
  const response = await fetch(`/api/admin/services/${encodeURIComponent(serviceId)}/commands/${String(payload.command)}`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, key }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result?.message || "Could not save preparation"), { status: response.status });
  return result;
}

export function ServiceWorkingDetailsWorkspace({
  serviceId, service, stage, permissions, accessKey, canFinance, lang, onChanged, active, allocationContent,
}: {
  serviceId: string; service: any; stage: string; permissions: string[]; accessKey: string;
  canFinance: boolean; lang: Lang; onChanged: () => void; active: boolean; allocationContent?: ReactNode;
}) {
  const es = lang === "es";
  const text = (a: string, b: string) => es ? a : b;
  const preparation = service.preparation as WorkingRecord | undefined;
  const workspaceAvailable = preparation?.workspaceAvailable ?? service.workspaceAvailable;
  const version = preparation?.version ?? service.preparationVersion ?? 0;
  const isConfirmed = stage === "confirmed";
  const isPreparationStage = ["preparing", "ready_for_service", "ready_for_departure", "ready_before_departure"].includes(stage);
  const canPrepare = serviceCommandPermissions("begin_preparation").some(capability => hasPlatformPermission(permissions, capability));
  const queryClient = useQueryClient();
  const lock = useRef(false);
  const keys = useRef(new Map<string, string>());
  const [values, setValues] = useState<ServiceWorkingDetails>(() => initialServiceWorkingDetails(service, service.quote || {}));
  const latestValues = useRef(values);
  latestValues.current = values;
  const [dirty, setDirty] = useState<Set<ServiceWorkingSection>>(() => new Set());
  const [dateInput, setDateInput] = useState("");
  const [dateChoice, setDateChoice] = useState<"earlier" | "later" | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const canEdit = canPrepare && !stale && !preparation?.departedAt && !service.departedAt &&
    !["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(stage);
  const [financeOpen, setFinanceOpen] = useState(false);
  const [commandVersion, setCommandVersion] = useState(version);
  const expectedVersion = useRef(version);
  const versionLatched = useRef(false);
  const initializedKey = useRef("");
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const prepKey = `${accessKey}:${serviceId}`;
  const details = preparation?.workingDetails;
  const baseDetails = useMemo(() => details || initialServiceWorkingDetails(service, service.quote || {}), [details, service]);
  const reviewed = (section: ServiceWorkingSection) => !dirty.has(section) && !!details?.reviews?.[section];
  const priceReady = !dateInput || !!values.price.serviceStart;
  const currencyReady = /^[A-Z]{3}$/.test(values.price.currency);
  const totalReady = /^(?:|\d{1,9}(?:\.\d{1,2})?)$/.test(values.price.proposedTotal);
  const timezoneReady = !values.price.timezone || isValidTimezone(values.price.timezone);

  useEffect(() => {
    if (initializedKey.current !== prepKey) {
      initializedKey.current = prepKey;
      const next = clone(baseDetails);
      setValues(next);
      setDirty(new Set());
      dirtyRef.current = new Set();
      expectedVersion.current = version;
      versionLatched.current = false;
      setCommandVersion(version);
      const zone = next.price.timezone;
      try { setDateInput(next.price.serviceStart && zone ? localInput(next.price.serviceStart, zone) : ""); } catch { setDateInput(""); }
      setDateChoice("");
    } else if (details) {
      if (!versionLatched.current && dirtyRef.current.size === 0 && !stale) {
        expectedVersion.current = version;
        setCommandVersion(version);
      }
      setValues(current => {
        const next = clone(current);
        for (const section of sections) if (!dirtyRef.current.has(section)) (next as any)[section] = clone((details as any)[section]);
        next.reviews = clone(details.reviews || {});
        return next;
      });
      if (!dirtyRef.current.has("price")) {
        try { setDateInput(details.price.serviceStart && details.price.timezone ? localInput(details.price.serviceStart, details.price.timezone) : ""); }
        catch { setDateInput(""); }
        setDateChoice("");
      }
    }
  // Keep same-session edits across preparation-version changes and refetches.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepKey, details, service.quoteId, version, stale]);

  const updateSection = (section: ServiceWorkingSection, value: any) => {
    versionLatched.current = true;
    setValues(current => ({ ...current, [section]: value }));
    const next = new Set(dirtyRef.current).add(section);
    dirtyRef.current = next;
    setDirty(next);
  };
  const markClean = (section: ServiceWorkingSection) => {
    const next = new Set(dirtyRef.current); next.delete(section);
    dirtyRef.current = next;
    if (next.size === 0) versionLatched.current = false;
    setDirty(next);
  };

  const run = async (command: string, extra: Record<string, unknown>, signature: string) => {
    if (lock.current || stale) return;
    lock.current = true; setBusy(true); setError(""); setStale(false);
    const expected = expectedVersion.current;
    const keySignature = `${prepKey}:${command}:${expected}:${signature}`;
    if (!keys.current.has(keySignature)) keys.current.set(keySignature, createKey());
    try {
      const result = await sendCommand(serviceId, { command, expectedVersion: expected, ...extra }, keys.current.get(keySignature)!);
      const nextVersion = Number.isInteger(result?.version) ? result.version : expected + 1;
      expectedVersion.current = nextVersion;
      setCommandVersion(nextVersion);
      if (result?.workingDetails) {
        const queryKey = [`/api/admin/services/${serviceId}`, accessKey];
        queryClient.setQueryData<any>(queryKey, (old: any) => old ? {
          ...old,
          preparation: { ...old.preparation, version: nextVersion, workingDetails: result.workingDetails },
        } : old);
      }
      if (command === "save_details" && typeof extra.section === "string" &&
          JSON.stringify((latestValues.current as any)[extra.section]) === JSON.stringify(extra.details))
        markClean(extra.section as ServiceWorkingSection);
      if (dirtyRef.current.size === 0) versionLatched.current = false;
      onChanged();
      await queryClient.invalidateQueries({ queryKey: [`/api/admin/services/${serviceId}`] });
    } catch (cause: any) {
      setError(cause?.message || text("No se pudo guardar.", "Could not save."));
      if (cause?.status === 409 || /stale|version|conflict|versión|actualiz/i.test(cause?.message || "")) setStale(true);
    } finally {
      lock.current = false; setBusy(false);
    }
  };
  const begin = () => run("begin_preparation", {}, "begin");
  const save = (section: ServiceWorkingSection) => {
    const sectionValue = clone((values as any)[section]);
    run("save_details", { section, details: sectionValue }, JSON.stringify([section, sectionValue]));
  };
  const review = (section: ServiceWorkingSection, checked: boolean) =>
    run("review_section", { section, reviewed: checked }, JSON.stringify([section, checked]));
  const recover = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    const queryKey = [`/api/admin/services/${serviceId}`, accessKey];
    try {
      onChanged();
      await queryClient.invalidateQueries({ queryKey, exact: true });
      const latest = queryClient.getQueryData<any>(queryKey);
      const latestPreparation = latest?.preparation;
      if (!latest || !latestPreparation) throw new Error(text("No se pudo recargar la versión vigente.", "Could not reload the current version."));
      const fresh = clone(latestPreparation.workingDetails || initialServiceWorkingDetails(latest, latest.quote || {}));
      setValues(fresh);
      setDirty(new Set());
      dirtyRef.current = new Set();
      versionLatched.current = false;
      const freshVersion = Number.isInteger(latestPreparation.version) ? latestPreparation.version : 0;
      expectedVersion.current = freshVersion;
      setCommandVersion(freshVersion);
      try { setDateInput(fresh.price.serviceStart && fresh.price.timezone ? localInput(fresh.price.serviceStart, fresh.price.timezone) : ""); }
      catch { setDateInput(""); }
      setDateChoice("");
      setError(""); setStale(false);
    } catch (cause: any) {
      setError(cause?.message || text("No se pudo recargar la preparación.", "Could not reload preparation."));
    } finally {
      lock.current = false; setBusy(false);
    }
  };
  const stepEvidence = (section: ServiceWorkingSection) => !dirty.has(section) && details?.reviews?.[section]
    ? { actorId: details.reviews[section].actorId, at: details.reviews[section].at } : null;
  const guidedSteps: GuidedStep[] = stepIds.map(id => {
    const section = sectionForStep[id];
    return { id, complete: reviewed(section), evidence: stepEvidence(section) };
  });
  const staleRecovery = stale && <div className="mt-3 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
    <p>{text("Recargar descartará los cambios locales que aún no se hayan guardado.", "Reloading will discard local changes that have not been saved.")}</p>
    <Button size="sm" variant="outline" data-testid="service-working-refresh-stale" onClick={recover} disabled={busy}>
      {text("Recargar y descartar cambios", "Reload and discard changes")}
    </Button>
  </div>;

  if (!isConfirmed && !isPreparationStage) return null;
  if (workspaceAvailable !== true || (!preparation && !isConfirmed && !isPreparationStage)) {
    return <p data-testid="service-working-details-unavailable" role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      {text("El espacio de preparación editable no está configurado en este entorno. El acuerdo original y las referencias del servicio siguen disponibles en las pestañas.", "The editable preparation workspace is not configured in this environment. The original agreement and service references remain available in the tabs.")}
    </p>;
  }
  if (isConfirmed) return <Card data-testid="service-preparation-entry">
    <CardHeader><CardTitle>{text("Preparación del servicio", "Service preparation")}</CardTitle>
      <p className="text-sm text-muted-foreground">{text("Revisa la información operativa sección por sección. Los datos faltantes de operación o pago son avisos, no bloquean la entrada.", "Review operational details one section at a time. Missing operational or payment information is advisory and does not block entry.")}</p>
    </CardHeader><CardContent>
      {workspaceAvailable !== true
        ? <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">{text("Falta configurar el contrato de este espacio. El registro original se conserva.", "This workspace contract is not configured. The original record remains intact.")}</p>
        : <Button data-testid="service-begin-preparation" onClick={begin} disabled={!canPrepare || busy}>
          {busy ? text("Iniciando…", "Starting…") : text("Pasar a preparación", "Move to preparation")}
        </Button>}
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      {staleRecovery}
    </CardContent>
  </Card>;

  if (workspaceAvailable !== true || !preparation?.workingDetails) return <Card data-testid="service-working-details-unavailable" role="status" className="border-amber-300">
    <CardContent className="pt-5"><div className="flex gap-3"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
      <p className="text-sm">{text("No se pudo cargar el contrato de detalles editables. El acuerdo original, el historial y los datos de referencia siguen disponibles.", "The editable details contract is unavailable. The original agreement, history, and reference information remain available.")}</p>
    </div></CardContent>
  </Card>;

  const setField = (section: ServiceWorkingSection, key: string, value: unknown) => updateSection(section, { ...(values as any)[section], [key]: value });
  const saveReviewControls = (section: ServiceWorkingSection) => <div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-4">
    <Button variant="outline" data-testid={`service-working-save-${section}`}
      disabled={!canEdit || busy || !dirty.has(section) || (section === "price" && (!priceReady || !currencyReady || !totalReady || !timezoneReady))}
      onClick={() => save(section)}>
      <Save className="mr-2 h-4 w-4" />{text("Guardar sección", "Save section")}
    </Button>
    <label className={`flex items-center gap-2 text-sm ${!canEdit || dirty.has(section) || busy ? "text-muted-foreground" : ""}`}>
      <input aria-label={text(`Revisé ${section}`, `Reviewed ${section}`)} data-testid={`service-working-review-${section}`} type="checkbox"
        className="h-4 w-4 accent-[#4e2069]" checked={reviewed(section)}
        disabled={!canEdit || dirty.has(section) || busy} onChange={event => review(section, event.target.checked)} />
      {text("Revisado", "Reviewed")}
    </label>
    {dirty.has(section) && <span className="text-xs text-amber-800">{text("Guarda los cambios antes de marcar como revisado.", "Save changes before marking this section reviewed.")}</span>}
  </div>;
  const renderStep = (id: GuidedStepId) => {
    const section = sectionForStep[id];
    if (section === "contact") return <div data-testid="service-working-section-contact" className="grid gap-3 sm:grid-cols-2">
      <div><Label htmlFor="working-contact-name">{text("Nombre", "Name")}</Label><Input id="working-contact-name" value={values.contact.name} onChange={e => setField(section, "name", e.target.value)} disabled={!canEdit} /></div>
      <div><Label htmlFor="working-contact-email">{text("Correo", "Email")}</Label><Input id="working-contact-email" type="email" value={values.contact.email} onChange={e => setField(section, "email", e.target.value)} disabled={!canEdit} /></div>
      <div><Label htmlFor="working-contact-phone">{text("Teléfono", "Phone")}</Label><Input id="working-contact-phone" value={values.contact.phone} onChange={e => setField(section, "phone", e.target.value)} disabled={!canEdit} /></div>
      {saveReviewControls(section)}
    </div>;
    if (section === "route") return <div data-testid="service-working-section-route" className="space-y-4">
      <div><Label>{text("Origen", "Origin")}</Label><AddressAutocomplete aria-label={text("Dirección de origen", "Origin address")} value={values.route.fromAddress}
        onChange={(value, placeId) => updateSection("route", { ...values.route, fromAddress: value, fromPlaceId: placeId || "", fromBranchId: "" })}
        onBranchSelect={branch => updateSection("route", { ...values.route, fromBranchId: branch.id, fromAddress: branch.address || values.route.fromAddress })}
        onClearSelection={() => updateSection("route", { ...values.route, fromPlaceId: "", fromBranchId: "" })}
        contextAddress={values.route.toAddress} contextPlaceId={values.route.toPlaceId} contextBranchId={values.route.toBranchId}
        coverageEndpoint="from" disabled={!canEdit} data-testid="working-origin-address" /></div>
      <div><Label>{text("Destino", "Destination")}</Label><AddressAutocomplete aria-label={text("Dirección de destino", "Destination address")} value={values.route.toAddress}
        onChange={(value, placeId) => updateSection("route", { ...values.route, toAddress: value, toPlaceId: placeId || "", toBranchId: "" })}
        onBranchSelect={branch => updateSection("route", { ...values.route, toBranchId: branch.id, toAddress: branch.address || values.route.toAddress })}
        onClearSelection={() => updateSection("route", { ...values.route, toPlaceId: "", toBranchId: "" })}
        contextAddress={values.route.fromAddress} contextPlaceId={values.route.fromPlaceId} contextBranchId={values.route.fromBranchId}
        coverageEndpoint="to" disabled={!canEdit} data-testid="working-destination-address" /></div>
      <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="working-origin-access">{text("Acceso en origen", "Origin access")}</Label><Textarea id="working-origin-access" value={values.route.originAccess} onChange={e => setField(section, "originAccess", e.target.value)} disabled={!canEdit} /></div>
        <div><Label htmlFor="working-destination-access">{text("Acceso en destino", "Destination access")}</Label><Textarea id="working-destination-access" value={values.route.destinationAccess} onChange={e => setField(section, "destinationAccess", e.target.value)} disabled={!canEdit} /></div></div>
      {saveReviewControls(section)}
    </div>;
    if (section === "inventory") return <div data-testid="service-working-section-inventory" className="space-y-3">
      <p className="text-sm text-muted-foreground">{text("Esta lista es una copia editable para la operación; nunca cambia el inventario del acuerdo aceptado.", "This is an operational working copy; it never changes the accepted agreement inventory.")}</p>
      {preparation?.workingInventoryLoad && <p className="rounded-lg border p-3 text-sm" data-testid="working-inventory-load">
        {text("Estimación del inventario guardado", "Saved inventory estimate")}:{" "}
        {preparation.workingInventoryLoad.volumeComplete ? `${preparation.workingInventoryLoad.volumeM3} m³` : text("volumen por completar", "volume incomplete")} ·{" "}
        {preparation.workingInventoryLoad.weightComplete ? `${preparation.workingInventoryLoad.weightKg} kg` : text("peso por completar", "weight incomplete")}
        {dirty.has("inventory") && ` · ${text("Guarda para actualizar", "Save to update")}`}
      </p>}
      <InventoryEditor quoteId={String(service.quoteId || "")} items={values.inventory.items as any[]} isLocked={!canEdit}
        draftMode onDraftItemsChange={items => updateSection("inventory", { items })} allowMeasurements />
      {saveReviewControls(section)}
    </div>;
    if (section === "price") return <div data-testid="service-working-section-price" className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="working-service-timezone">{text("Zona horaria de la ciudad", "City time zone")}</Label><Input id="working-service-timezone" value={values.price.timezone} placeholder="America/Mexico_City" onChange={e => {
          const zone = e.target.value;
          const nextPrice = { ...values.price, timezone: zone };
          if (dateInput) {
            try {
              const candidates = zone ? localTimeCandidates(dateInput, zone) : [];
              nextPrice.serviceStart = candidates.length === 1 ? candidates[0].toISOString() : "";
            } catch { nextPrice.serviceStart = ""; }
            setDateChoice("");
          } else {
            try { setDateInput(values.price.serviceStart && zone ? localInput(values.price.serviceStart, zone) : ""); }
            catch { setDateInput(""); }
          }
          updateSection(section, nextPrice);
        }} disabled={!canEdit} />
          {!!values.price.timezone && !timezoneReady && <p role="alert" className="text-xs text-destructive">{text("Ingresa una zona horaria IANA válida.", "Enter a valid IANA time zone.")}</p>}
        </div>
        <div><Label htmlFor="working-service-start">{text("Fecha y hora acordadas", "Agreed date and time")} {values.price.timezone && `· ${values.price.timezone}`}</Label>
          <Input id="working-service-start" type="datetime-local" value={dateInput} onChange={e => {
            const value = e.target.value;
            setDateInput(value); setDateChoice("");
            try {
              const candidates = value && values.price.timezone ? localTimeCandidates(value, values.price.timezone) : [];
              setField(section, "serviceStart", candidates.length === 1 ? candidates[0].toISOString() : "");
            } catch { setField(section, "serviceStart", ""); }
          }} disabled={!canEdit} />
          {dateInput && values.price.timezone && (() => {
            try {
              const candidates = localTimeCandidates(dateInput, values.price.timezone);
              if (candidates.length > 1) return <fieldset className="mt-2 rounded-md border p-2 text-sm"><legend className="px-1">{text("Hora repetida: elige una ocurrencia", "Repeated local time: choose an occurrence")}</legend>
                {(["earlier", "later"] as const).map(choice => <label key={choice} className="mr-4 inline-flex items-center gap-2"><input type="radio" name="working-time-choice" checked={dateChoice === choice} onChange={() => { setDateChoice(choice); setField("price", "serviceStart", resolveLocalTime(dateInput, values.price.timezone, choice).toISOString()); }} />{text(choice === "earlier" ? "Primera" : "Segunda", choice)}</label>)}
              </fieldset>;
              if (candidates.length === 1) return null;
              return <p role="alert" className="text-xs text-destructive">{text("Esta hora local no existe; elige otra.", "This local time does not exist; choose another.")}</p>;
            } catch { return <p role="alert" className="text-xs text-destructive">{text("Verifica la zona horaria IANA de la ciudad.", "Check the city's IANA time zone.")}</p>; }
          })()}
        </div>
        <div><Label htmlFor="working-proposed-total">{text("Total propuesto", "Proposed total")}</Label><Input id="working-proposed-total" inputMode="decimal" value={values.price.proposedTotal} onChange={e => setField(section, "proposedTotal", e.target.value)} disabled={!canEdit} /></div>
        <div><Label htmlFor="working-proposed-currency">{text("Moneda", "Currency")}</Label><Input id="working-proposed-currency" maxLength={3} value={values.price.currency} onChange={e => setField(section, "currency", e.target.value.toUpperCase())} disabled={!canEdit} /></div>
      </div>
      <p className="text-xs text-muted-foreground">{text("Se aceptan fechas pasadas si reflejan lo acordado. El total es solo una propuesta; no modifica el precio acordado ni sus comprobantes.", "Past dates are allowed when they reflect the agreement. This total is only a proposal; it does not change the agreed price or its receipts.")}</p>
      {saveReviewControls(section)}
    </div>;
    if (section === "allocation") return <div data-testid="service-working-section-allocation" className="space-y-4">
      <fieldset disabled={!canEdit} className="grid gap-3 sm:grid-cols-2">
        <legend className="sr-only">{text("Método de asignación", "Allocation method")}</legend>
        {(["undecided", "manual", "platform"] as const).map(method => <label key={method} className="flex items-center gap-2 rounded-lg border p-3 text-sm">
          <input type="radio" name="working-allocation-method" checked={values.allocation.method === method} onChange={() => setField(section, "method", method)} />
          {method === "undecided" ? text("Por definir", "Undecided") : method === "manual" ? text("Asignación manual", "Manual allocation") : text("Plataforma", "Platform")}
        </label>)}
        <div className="sm:col-span-2"><Label htmlFor="working-allocation-note">{text("Nota de asignación", "Allocation note")}</Label><Textarea id="working-allocation-note" value={values.allocation.note} onChange={e => setField(section, "note", e.target.value)} /></div>
      </fieldset>
        {(service.assignmentId || service.assignment?.id) && <ServiceAllocation assignmentId={String(service.assignmentId || service.assignment.id)} companyId={service.mover?.id || service.assignment?.moverProfileId} admin lang={lang} />}
        {allocationContent}
      {saveReviewControls(section)}
    </div>;
    return <div data-testid="service-working-section-delivery" className="space-y-4">
      <div><Label htmlFor="working-delivery-note">{text("Notas para la entrega operativa", "Operational handoff notes")}</Label><Textarea id="working-delivery-note" value={values.delivery.note} onChange={e => setField(section, "note", e.target.value)} disabled={!canEdit} /></div>
      {saveReviewControls(section)}
      {active && canFinance && service.quoteId && <details className="rounded-lg border bg-muted/20 p-3" open={financeOpen} onToggle={event => setFinanceOpen((event.currentTarget as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer font-semibold">{text("Abrir herramientas autorizadas de ajustes y pagos", "Open authorized adjustments and payment tools")}</summary>
        {financeOpen && <div className="pt-3"><QuoteFinancePanel key={`${service.id}:${service.quoteId}`} quoteId={String(service.quoteId)} lang={lang} contextKey={`${accessKey}:service-preparation`} /></div>}
      </details>}
    </div>;
  };

  return <section data-testid="service-working-details-workspace" data-revision={version} className="space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-[#4e2069]/15 bg-[#f7f1f8] p-4">
      <div><p className="text-xs font-bold uppercase tracking-[.16em] text-[#b85631]">{text("Espacio de Atención al Cliente", "Customer Care workspace")}</p>
        <h2 className="mt-1 text-xl font-semibold text-[#351d3d]">{text("Detalles de trabajo", "Working details")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{text("Guarda cada sección antes de marcarla como revisada. El registro comercial original no se reescribe.", "Save each section before marking it reviewed. The original commercial record is never rewritten.")}</p>
      </div>
      <p className="inline-flex items-center gap-1 rounded-full border bg-white px-3 py-1 text-xs text-muted-foreground"><Clock3 className="h-3.5 w-3.5" />{text("Versión", "Version")} {commandVersion}</p>
    </div>
    {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
      <span>{error}</span>{staleRecovery}
    </div>}
    <GuidedReviewSteps lang={lang} steps={guidedSteps} resetKey={prepKey} stepIds={stepIds}
      stepOverrides={Object.fromEntries(stepIds.map(id => [id, { es: stepNames[id][0], en: stepNames[id][1], esSummary: stepSummaries[id][0], enSummary: stepSummaries[id][1] }]))}
      progressLabel={text("secciones revisadas", "sections reviewed")}
      eyebrow={text("Preparación de mudanza", "Move preparation")}
      heading={text("Revisa cada sección por separado", "Review each section separately")}>
      {renderStep}
    </GuidedReviewSteps>
    <div className="flex items-center gap-2 text-xs text-muted-foreground"><CircleCheck className="h-4 w-4 text-[#286044]" />
      {text("Una sección se marca revisada solo mediante la casilla después de guardar; guardar no equivale a revisar.", "A section is reviewed only through its checkbox after saving; saving is not a review.")}</div>
  </section>;
}
