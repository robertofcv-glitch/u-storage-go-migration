import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CircleCheck, Clock3, RefreshCw, Save } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GuidedReviewSteps, type GuidedStep, type GuidedStepId } from "@/components/quote/GuidedReviewSteps";
import { QuoteFinancePanel } from "@/components/quote/QuoteFinancePanel";
import { ServiceAllocation } from "@/components/dispatch/ServiceAllocation";
import { ServiceWorkingInventory } from "./ServiceWorkingInventory";
import { ServicePriceRangePreview } from "./ServicePriceRangePreview";
import { ServiceBranchPicker } from "./ServiceBranchPicker";
import { AddressAutocomplete, type UStorageBranch } from "@/components/ui/address-autocomplete";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PlatformSelect } from "@/components/ui/platform-select";
import { hasPlatformPermission } from "@shared/platformAdmin";
import { serviceCommandPermissions } from "@shared/servicePreparation";
import { SERVICE_WORKING_SECTIONS, acceptedServiceRouteEndpoints, initialServiceWorkingDetails, normalizeServiceWorkingDetails, type ServiceWorkingDetails, type ServiceWorkingSection } from "@shared/serviceWorkingDetails";
import { formatAppointment, localInput, localTimeCandidates, resolveLocalTime } from "@shared/cityTime";
import { isValidTimezone } from "@shared/timezone";
import { ServiceIcon } from "./ServiceJourneyPresentation";

type Lang = "es" | "en";
type WorkingRecord = { [key: string]: any; version: number; workingDetails?: ServiceWorkingDetails; workspaceAvailable?: boolean };
const sections: ServiceWorkingSection[] = [...SERVICE_WORKING_SECTIONS];
const sectionForStep: Record<GuidedStepId, ServiceWorkingSection> = {
  contact: "contact", route: "route", inventory: "inventory", estimate: "appointment",
  price: "price", allocation: "allocation", delivery: "price",
};
const stepIds: GuidedStepId[] = ["contact", "route", "inventory", "estimate", "allocation", "delivery"];
const stepNames: Record<GuidedStepId, [string, string]> = {
  contact: ["Contacto", "Contact"], route: ["Ruta y accesos", "Route & access"],
  inventory: ["Inventario", "Inventory"], estimate: ["Fecha y hora", "Date & time"],
  price: ["Ajustes y pagos", "Adjustments & payments"], allocation: ["Asignación", "Allocation"],
  delivery: ["Ajustes y pagos", "Adjustments & payments"],
};
const stepSummaries: Record<GuidedStepId, [string, string]> = {
  contact: ["Confirma cómo contactar al cliente.", "Confirm how to reach the customer."],
  route: ["Actualiza las direcciones y los accesos del servicio.", "Update service addresses and access notes."],
  inventory: ["Edita una copia operativa; el inventario del acuerdo original permanece intacto.", "Edit an operational copy; the original agreement inventory stays unchanged."],
  estimate: ["Confirma la cita de trabajo en la hora local de la ciudad.", "Confirm the working appointment in the city's local time."],
  price: ["Consulta herramientas financieras autorizadas y registra ajustes propuestos.", "Use authorized finance tools and record proposed adjustments."],
  allocation: ["Aclara el método de asignación y revisa los recursos.", "Clarify the allocation method and review resources."],
  delivery: ["Deja notas de entrega y accede a las herramientas financieras autorizadas.", "Add handoff notes and open authorized finance tools."],
};
const returnSectionLabels: Record<string, [string, string]> = {
  contact: ["Contacto", "Contact"], route: ["Ruta y accesos", "Route & access"],
  inventory: ["Inventario", "Inventory"], appointment: ["Fecha y hora", "Date & time"],
  allocation: ["Asignación", "Allocation"], handoff: ["Ajustes y entrega", "Adjustments & handoff"],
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
  serviceId, service, stage, permissions, accessKey, canFinance, lang, onChanged, active, allocationContent, nextStageContent, evidenceContent, notesOnly = false, allowSubmission = true, onOpenDetails,
}: {
  serviceId: string; service: any; stage: string; permissions: string[]; accessKey: string;
  canFinance: boolean; lang: Lang; onChanged: () => void; active: boolean; allocationContent?: ReactNode; nextStageContent?: ReactNode; evidenceContent?: ReactNode; notesOnly?: boolean; allowSubmission?: boolean; onOpenDetails?: () => void;
}) {
  const es = lang === "es";
  const text = (a: string, b: string) => es ? a : b;
  const preparation = service.preparation as WorkingRecord | undefined;
  const workspaceAvailable = preparation?.workspaceAvailable ?? service.workspaceAvailable;
  const version = preparation?.version ?? service.preparationVersion ?? 0;
  const isConfirmed = stage === "confirmed";
  const isPreparationStage = ["preparing", "operations_preparing", "ready_for_service", "ready_for_departure", "ready_before_departure"].includes(stage);
  const canPrepare = serviceCommandPermissions("begin_preparation").some(capability => hasPlatformPermission(permissions, capability));
  const queryClient = useQueryClient();
  const officialBranches = useQuery<{ branches: UStorageBranch[] }>({
    queryKey: ["/api/ustorage/branches"],
    enabled: active && isPreparationStage,
    retry: false,
    queryFn: async () => {
      const response = await fetch("/api/ustorage/branches", { credentials: "include" });
      if (!response.ok) throw new Error("Could not load official branches");
      const body = await response.json();
      if (!Array.isArray(body?.branches)) throw new Error("Invalid official branch response");
      return body;
    },
  });
  const lock = useRef(false);
  const keys = useRef(new Map<string, string>());
  const [values, setValues] = useState<ServiceWorkingDetails>(() => normalizeServiceWorkingDetails(service, service.quote || {}, service.preparation?.workingDetails));
  const [routeLocations, setRouteLocations] = useState<{
    from: { lat: number; lng: number } | null;
    to: { lat: number; lng: number } | null;
  }>({ from: null, to: null });
  const latestValues = useRef(values);
  latestValues.current = values;
  const [dirty, setDirty] = useState<Set<ServiceWorkingSection>>(() => new Set());
  const [dateInput, setDateInput] = useState("");
  const [originalDateInput, setOriginalDateInput] = useState("");
  const [dateChoice, setDateChoice] = useState<"earlier" | "later" | "">("");
  const [busy, setBusy] = useState(false);
  const [inventoryChatBusy, setInventoryChatBusy] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [submissionResponse, setSubmissionResponse] = useState("");
  useEffect(() => {
    if (!dirty.size && !submissionResponse.trim()) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty.size, submissionResponse]);
  const canEdit = canPrepare && !stale && !preparation?.departedAt && !service.departedAt &&
    !["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(stage);
  const [commandVersion, setCommandVersion] = useState(version);
  const expectedVersion = useRef(version);
  const versionLatched = useRef(false);
  const initializedKey = useRef("");
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const prepKey = `${accessKey}:${serviceId}`;
  const details = preparation?.workingDetails;
  const workflow = details?.preparationWorkflow;
  const workflowHistory = workflow?.history || [];
  const openReturn = workflow?.returned && !workflow.returned.resolvedAt ? workflow.returned : null;
  const baseDetails = useMemo(() => normalizeServiceWorkingDetails(service, service.quote || {}, details), [details, service]);
  const agreedDetails = useMemo(() => initialServiceWorkingDetails(service, service.quote || {}), [service]);
  const reviewed = (section: ServiceWorkingSection) => !dirty.has(section) && !!baseDetails.reviews?.[section];
  const subsectionReviews = [
    ["contact", text("Contacto", "Contact")],
    ["route", text("Ruta", "Route")],
    ["inventory", text("Inventario", "Inventory")],
    ["appointment", text("Cita", "Appointment")],
    ["allocation", text("Asignación", "Allocation")],
    ["price", text("Ajustes y pagos", "Adjustments & payments")],
  ] as const;
  const missingSubsections = subsectionReviews.filter(([section]) => !reviewed(section)).map(([, label]) => label);
  const sectionReview = preparation?.sectionReview;
  const preparationCompleted = sectionReview?.completed === true;
  const appointmentReady = !!dateInput && !!values.appointment.serviceStart;
  const currencyReady = /^[A-Z]{3}$/.test(values.price.currency);
  const totalReady = /^(?:|\d{1,9}(?:\.\d{1,2})?)$/.test(values.price.proposedTotal);
  const timezoneReady = isValidTimezone(values.appointment.timezone);
  const originalStart = agreedDetails.appointment.serviceStart;
  const originalTimezone = agreedDetails.appointment.timezone;
  const originalCity = agreedDetails.appointment.city;
  const missingOriginalZone = !isValidTimezone(agreedDetails.appointment.timezone);
  const appointmentCities = useQuery<Array<{ id: string; name: string; timezone: string; isActive?: boolean }>>({
    queryKey: ["/api/scheduling/cities"], enabled: active && canEdit && missingOriginalZone, retry: false,
    queryFn: async () => {
      const response = await fetch("/api/scheduling/cities", { credentials: "include" });
      if (!response.ok) throw new Error("City settings unavailable");
      const cities = await response.json();
      if (!Array.isArray(cities)) throw new Error("Invalid city settings");
      return cities.filter(city => city.isActive !== false && isValidTimezone(city.timezone));
    },
  });

  useEffect(() => {
    if (initializedKey.current === prepKey && versionLatched.current && version !== expectedVersion.current) {
      setStale(true);
    }
    if (initializedKey.current !== prepKey) {
      initializedKey.current = prepKey;
      const next = clone(baseDetails);
      setValues(next);
      setRouteLocations({ from: null, to: null });
      setDirty(new Set());
      dirtyRef.current = new Set();
      setInventoryChatBusy(false);
      expectedVersion.current = version;
      versionLatched.current = false;
      setCommandVersion(version);
      const zone = next.appointment.timezone;
      try { setDateInput(next.appointment.serviceStart && zone ? localInput(next.appointment.serviceStart, zone) : ""); } catch { setDateInput(""); }
      try { setOriginalDateInput(originalStart && next.appointment.timezone ? localInput(originalStart, next.appointment.timezone) : ""); } catch { setOriginalDateInput(""); }
      setDateChoice("");
      setSubmissionResponse("");
    } else if (details) {
      if (!versionLatched.current && dirtyRef.current.size === 0 && !stale) {
        expectedVersion.current = version;
        setCommandVersion(version);
      }
      setValues(current => {
        const next = clone(current);
         for (const section of sections) if (!dirtyRef.current.has(section)) (next as any)[section] = clone((baseDetails as any)[section]);
         next.reviews = clone(baseDetails.reviews || {});
        return next;
      });
       if (!dirtyRef.current.has("appointment")) {
         try { setDateInput(baseDetails.appointment.serviceStart && baseDetails.appointment.timezone ? localInput(baseDetails.appointment.serviceStart, baseDetails.appointment.timezone) : ""); }
        catch { setDateInput(""); }
         try { setOriginalDateInput(originalStart && baseDetails.appointment.timezone ? localInput(originalStart, baseDetails.appointment.timezone) : ""); }
         catch { setOriginalDateInput(""); }
        setDateChoice("");
      }
    }
  // Keep same-session edits across preparation-version changes and refetches.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepKey, details, service, version, stale]);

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
    if (lock.current || stale || (inventoryChatBusy && (command === "save_details" || command === "review_section" || command === "complete_preparation")) ||
      (command === "complete_preparation" && (!allowSubmission || stage !== "preparing" || dirtyRef.current.size > 0 || missingSubsections.length > 0 || !canEdit))) return;
    lock.current = true; setBusy(true); setError(""); setStale(false);
    const expected = expectedVersion.current;
    let commandSaved = false;
    const keySignature = `${prepKey}:${command}:${expected}:${signature}`;
    if (!keys.current.has(keySignature)) keys.current.set(keySignature, createKey());
    try {
      const result = await sendCommand(serviceId, { command, expectedVersion: expected, ...extra }, keys.current.get(keySignature)!);
      commandSaved = true;
      const returnedVersion = result?.version ?? result?.preparation?.version;
      const nextVersion = Number.isInteger(returnedVersion) ? returnedVersion : expected + 1;
      expectedVersion.current = nextVersion;
      setCommandVersion(nextVersion);
      if (result?.workingDetails || command === "complete_preparation") {
        const queryKey = [`/api/admin/services/${serviceId}`, accessKey];
        queryClient.setQueryData<any>(queryKey, (old: any) => old ? {
          ...old,
          ...(typeof result?.stage === "string" ? { stage: result.stage } : {}),
          preparation: {
            ...old.preparation,
            ...(result?.preparation && typeof result.preparation === "object" ? result.preparation : {}),
            version: nextVersion,
            ...(result?.workingDetails ? { workingDetails: result.workingDetails } : {}),
            ...(result?.sectionReview ? { sectionReview: result.sectionReview } : {}),
          },
        } : old);
      }
      if (command === "save_details" && typeof extra.section === "string") {
        const currentSection = (latestValues.current as any)[extra.section];
        const matchesSaved = extra.section === "price"
          ? currentSection?.proposedTotal === (extra.details as any)?.proposedTotal && currentSection?.currency === (extra.details as any)?.currency
          : JSON.stringify(currentSection) === JSON.stringify(extra.details);
        if (matchesSaved) markClean(extra.section as ServiceWorkingSection);
      }
      if (dirtyRef.current.size === 0) versionLatched.current = false;
      onChanged();
      try {
        await queryClient.invalidateQueries({ queryKey: [`/api/admin/services/${serviceId}`] }, { throwOnError: true });
        if (command === "complete_preparation") setSubmissionResponse("");
      } catch {
        setStale(true);
        setError(text("El cambio se guardó, pero no se pudo verificar el estado vigente. Recarga antes de continuar.", "The change was saved, but the current state could not be verified. Reload before continuing."));
      }
    } catch (cause: any) {
      setError(cause?.message || text("No se pudo guardar.", "Could not save."));
      if (commandSaved || cause?.status === 409 || /stale|version|conflict|versión|actualiz/i.test(cause?.message || "")) setStale(true);
    } finally {
      lock.current = false; setBusy(false);
    }
  };
  const begin = () => run("begin_preparation", {}, "begin");
  const save = (section: ServiceWorkingSection) => {
    const sectionValue = section === "price"
      ? { proposedTotal: values.price.proposedTotal, currency: values.price.currency }
      : clone((values as any)[section]);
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
      await queryClient.invalidateQueries({ queryKey, exact: true }, { throwOnError: true });
      const latest = queryClient.getQueryData<any>(queryKey);
      const latestPreparation = latest?.preparation;
      if (!latest || !latestPreparation) throw new Error(text("No se pudo recargar la versión vigente.", "Could not reload the current version."));
       const fresh = clone(normalizeServiceWorkingDetails(latest, latest.quote || {}, latestPreparation.workingDetails));
      setValues(fresh);
      setRouteLocations({ from: null, to: null });
      setDirty(new Set());
      dirtyRef.current = new Set();
      versionLatched.current = false;
      const freshVersion = Number.isInteger(latestPreparation.version) ? latestPreparation.version : 0;
      expectedVersion.current = freshVersion;
      setCommandVersion(freshVersion);
       try { setDateInput(fresh.appointment.serviceStart && fresh.appointment.timezone ? localInput(fresh.appointment.serviceStart, fresh.appointment.timezone) : ""); }
      catch { setDateInput(""); }
       try { setOriginalDateInput(originalStart && fresh.appointment.timezone ? localInput(originalStart, fresh.appointment.timezone) : ""); }
       catch { setOriginalDateInput(""); }
      setDateChoice("");
      setError(""); setStale(false);
    } catch (cause: any) {
      setError(cause?.message || text("No se pudo recargar la preparación.", "Could not reload preparation."));
    } finally {
      lock.current = false; setBusy(false);
    }
  };
  const stepEvidence = (section: ServiceWorkingSection) => !dirty.has(section) && baseDetails.reviews?.[section]
    ? { actorId: baseDetails.reviews[section]!.actorId, at: baseDetails.reviews[section]!.at } : null;
  const guidedSteps: GuidedStep[] = stepIds.map(id => {
    const section = sectionForStep[id];
    return { id, complete: reviewed(section), evidence: stepEvidence(section) };
  });
  const staleRecovery = stale && <div className="mt-3 space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
    <p>{text("Recargar descartará los cambios locales que aún no se hayan guardado.", "Reloading will discard local changes that have not been saved.")}</p>
    <Button size="sm" variant="outline" data-testid="service-working-refresh-stale" onClick={recover} disabled={busy}>
      {text("Recargar borrador", "Reload draft")}
    </Button>
  </div>;

  if (!isConfirmed && !isPreparationStage) return null;
  if (workspaceAvailable !== true || (!preparation && !isConfirmed && !isPreparationStage)) {
    return <p data-testid="service-working-details-unavailable" role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      {text("El espacio de preparación editable no está configurado en este entorno. El acuerdo original y las referencias del servicio siguen disponibles en las pestañas.", "The editable preparation workspace is not configured in this environment. The original agreement and service references remain available in the tabs.")}
    </p>;
  }
  if (isConfirmed) return <Card data-testid="service-preparation-entry" className="overflow-hidden border-[#4e2069]/20">
    <CardHeader className="border-b border-[#4e2069]/10 bg-[#f7f1f8]">
      <p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#ff6c00]">{text("Etapa · Confirmado", "Stage · Confirmed")}</p>
      <CardTitle className="flex items-center gap-3 text-xl text-[#24152e]"><ServiceIcon icon={CircleCheck} />{text("Preparación del servicio", "Service preparation")}</CardTitle>
      <p className="max-w-3xl text-sm text-[#6d6075]">{text("Revisa la información operativa sección por sección. Los datos faltantes de operación o pago son avisos, no bloquean la entrada.", "Review operational details one section at a time. Missing operational or payment information is advisory and does not block entry.")}</p>
    </CardHeader><CardContent>
      {workspaceAvailable !== true
        ? <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">{text("Falta configurar el contrato de este espacio. El registro original se conserva.", "This workspace contract is not configured. The original record remains intact.")}</p>
        : <Button data-testid="service-begin-preparation" onClick={begin} disabled={!canPrepare || busy}>
           {busy ? text("Iniciando…", "Starting…") : text("Iniciar preparación", "Begin preparation")}
        </Button>}
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      {staleRecovery}
    </CardContent>
  </Card>;

  if (workspaceAvailable !== true || !preparation?.workingDetails) return <>
    <Card data-testid="service-working-details-unavailable" role="status" className="border-amber-300">
      <CardContent className="pt-5"><div className="flex gap-3"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
        <p className="text-sm">{text("No se pudo cargar el contrato de detalles editables. El acuerdo original, el historial y los datos de referencia siguen disponibles.", "The editable details contract is unavailable. The original agreement, history, and reference information remain available.")}</p>
      </div></CardContent>
    </Card>
    {nextStageContent}
  </>;

  const setField = (section: ServiceWorkingSection, key: string, value: unknown) => updateSection(section, { ...(values as any)[section], [key]: value });
  const updateRoute = (update: (route: ServiceWorkingDetails["route"]) => ServiceWorkingDetails["route"]) => {
    versionLatched.current = true;
    setValues(current => ({ ...current, route: update(current.route) }));
    const next = new Set(dirtyRef.current).add("route");
    dirtyRef.current = next;
    setDirty(next);
  };
  const setRouteLocation = (endpoint: "from" | "to", location: { lat: number; lng: number } | null) =>
    setRouteLocations(current => ({ ...current, [endpoint]: location }));
  const saveReviewControls = (section: ServiceWorkingSection) => <div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-4">
    <Button variant="outline" data-testid={`service-working-save-${section}`}
       disabled={!canEdit || busy || inventoryChatBusy || !dirty.has(section) ||
         (section === "price" && (!currencyReady || !totalReady)) ||
         (section === "appointment" && (!appointmentReady || !timezoneReady))}
      onClick={() => save(section)}>
      <Save className="mr-2 h-4 w-4" />{text("Guardar sección", "Save section")}
    </Button>
    <label className={`flex items-center gap-2 text-sm ${!canEdit || dirty.has(section) || busy ? "text-muted-foreground" : ""}`}>
      <input aria-label={text(`Revisé ${section}`, `Reviewed ${section}`)} data-testid={`service-working-review-${section}`} type="checkbox"
        className="h-4 w-4 accent-[#4e2069]" checked={reviewed(section)}
         disabled={!canEdit || dirty.has(section) || busy || inventoryChatBusy} onChange={event => review(section, event.target.checked)} />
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
    if (section === "route") {
      const acceptedEndpoints = acceptedServiceRouteEndpoints(service);
      const fromBranch = officialBranches.data?.branches?.find(branch => branch.id === values.route.fromBranchId) || null;
      const toBranch = officialBranches.data?.branches?.find(branch => branch.id === values.route.toBranchId) || null;
      const chooseBranch = (endpoint: "from" | "to", branch: UStorageBranch) => {
        if (!canEdit || busy) return;
        updateRoute(route => ({ ...route, [`${endpoint}BranchId`]: branch.id,
          [`${endpoint}Address`]: branch.address, [`${endpoint}PlaceId`]: branch.googlePlaceId }));
        setRouteLocation(endpoint, { lat: Number(branch.lat), lng: Number(branch.lng) });
      };
      const branchPicker = (endpoint: "from" | "to") => <ServiceBranchPicker endpoint={endpoint}
        branches={officialBranches.data?.branches || []} loading={officialBranches.isFetching || officialBranches.isPending}
        failed={officialBranches.isError} disabled={!canEdit || busy} lang={lang}
        onRetry={() => void officialBranches.refetch()} onSelect={branch => chooseBranch(endpoint, branch)} />;
      const branchStatus = (endpoint: "from" | "to", branchId: string) => {
        const retained = acceptedEndpoints[endpoint].branch;
        const historical = retained?.id === branchId ? retained : null;
        const resolved = officialBranches.data?.branches.some(branch => branch.id === branchId);
        const summary = historical && !resolved ? <div className="mt-2 rounded-lg border p-3 text-sm"
          data-testid={`service-working-route-retained-${endpoint}`}>
          <strong>{historical.brand} · {historical.name}</strong><p>{historical.address}</p>
          <p className="text-xs text-muted-foreground">{text("Referencia del acuerdo original", "Original agreement reference")}</p>
        </div> : null;
        if (!branchId) return <p data-testid={`service-working-route-branches-missing-${endpoint}`} className="mt-1 text-xs text-muted-foreground">
          {text("Sin sucursal oficial vinculada.", "No official branch linked.")}
        </p>;
        if (officialBranches.data && !officialBranches.isError) return summary;
        const testId = `service-working-route-branches-${officialBranches.isError ? "error" : "loading"}-${endpoint}`;
        return <>{summary}<div data-testid={testId} role="status" className="mt-1 text-xs text-amber-800">
          {officialBranches.isError
            ? text("No se pudo cargar el catálogo de sucursales oficiales guardadas.", "Could not load the saved official branch catalog.")
            : text("Cargando la sucursal oficial guardada…", "Loading the saved official branch…")}
          {officialBranches.isError && <Button type="button" size="sm" variant="outline"
            disabled={officialBranches.isFetching} onClick={() => void officialBranches.refetch()}>
            {text("Reintentar", "Retry")}
          </Button>}
        </div></>;
      };
      const unresolvedBranch = (endpoint: "from" | "to", branchId: string, branch: UStorageBranch | null) =>
          branchId && officialBranches.data && !officialBranches.isError && !branch
          ? <p data-testid={`service-working-route-branches-unresolved-${endpoint}`} role="status" className="mt-1 text-xs text-amber-800">
              {text(`La sucursal guardada (${branchId}) no aparece en el catálogo oficial. Confirma una sucursal o dirección para reemplazarla.`, `The saved branch (${branchId}) is not in the official catalog. Confirm a branch or address to replace it.`)}
            </p>
          : null;
      return <div data-testid="service-working-section-route" className="space-y-4">
      <div><Label>{text("Origen", "Origin")}</Label><AddressAutocomplete aria-label={text("Dirección de origen", "Origin address")} value={values.route.fromAddress}
        selectedBranch={fromBranch} nearbyLocation={routeLocations.to || (toBranch ? { lat: Number(toBranch.lat), lng: Number(toBranch.lng) } : null)}
        onChange={(value, placeId) => updateRoute(route => ({
          ...route,
          fromAddress: value,
          fromPlaceId: placeId || (value === route.fromAddress ? route.fromPlaceId : ""),
          fromBranchId: value === route.fromAddress && !placeId ? route.fromBranchId : "",
        }))}
        onSelect={() => updateRoute(route => ({ ...route, fromBranchId: "" }))}
        onLocationSelect={location => setRouteLocation("from", location)}
        onBranchSelect={branch => chooseBranch("from", branch)}
        onClearSelection={() => updateRoute(route => ({ ...route, fromPlaceId: "", fromBranchId: "" }))}
        contextAddress={values.route.toAddress} contextPlaceId={values.route.toPlaceId} contextBranchId={values.route.toBranchId}
        coverageEndpoint="from" disabled={!canEdit} data-testid="working-origin-address" />
        {branchStatus("from", values.route.fromBranchId)}{unresolvedBranch("from", values.route.fromBranchId, fromBranch)}
        {branchPicker("from")}
        {values.route.fromPlaceId && !values.route.fromBranchId && <p data-testid="working-origin-identity" className="mt-1 text-xs text-muted-foreground">{text("Dirección seleccionada en Google Maps", "Address selected in Google Maps")}</p>}
      </div>
      <div><Label>{text("Destino", "Destination")}</Label><AddressAutocomplete aria-label={text("Dirección de destino", "Destination address")} value={values.route.toAddress}
        selectedBranch={toBranch} nearbyLocation={routeLocations.from || (fromBranch ? { lat: Number(fromBranch.lat), lng: Number(fromBranch.lng) } : null)}
        onChange={(value, placeId) => updateRoute(route => ({
          ...route,
          toAddress: value,
          toPlaceId: placeId || (value === route.toAddress ? route.toPlaceId : ""),
          toBranchId: value === route.toAddress && !placeId ? route.toBranchId : "",
        }))}
        onSelect={() => updateRoute(route => ({ ...route, toBranchId: "" }))}
        onLocationSelect={location => setRouteLocation("to", location)}
        onBranchSelect={branch => chooseBranch("to", branch)}
        onClearSelection={() => updateRoute(route => ({ ...route, toPlaceId: "", toBranchId: "" }))}
        contextAddress={values.route.fromAddress} contextPlaceId={values.route.fromPlaceId} contextBranchId={values.route.fromBranchId}
        coverageEndpoint="to" disabled={!canEdit} data-testid="working-destination-address" />
        {branchStatus("to", values.route.toBranchId)}{unresolvedBranch("to", values.route.toBranchId, toBranch)}
        {branchPicker("to")}
        {values.route.toPlaceId && !values.route.toBranchId && <p data-testid="working-destination-identity" className="mt-1 text-xs text-muted-foreground">{text("Dirección seleccionada en Google Maps", "Address selected in Google Maps")}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="working-origin-access">{text("Acceso en origen", "Origin access")}</Label><Textarea id="working-origin-access" value={values.route.originAccess} onChange={e => setField(section, "originAccess", e.target.value)} disabled={!canEdit} /></div>
        <div><Label htmlFor="working-destination-access">{text("Acceso en destino", "Destination access")}</Label><Textarea id="working-destination-access" value={values.route.destinationAccess} onChange={e => setField(section, "destinationAccess", e.target.value)} disabled={!canEdit} /></div></div>
      {saveReviewControls(section)}
    </div>;
    }
    if (section === "inventory") return <div data-testid="service-working-section-inventory" className="space-y-3">
      <p className="text-sm text-muted-foreground">{text("Esta lista es una copia editable para la operación; nunca cambia el inventario del acuerdo aceptado.", "This is an operational working copy; it never changes the accepted agreement inventory.")}</p>
      <ServiceWorkingInventory key={prepKey} quoteId={String(service.quoteId || "")} serviceId={serviceId}
        accessKey={accessKey} version={commandVersion} items={values.inventory.items as any[]}
        canEdit={canEdit} chatBusy={inventoryChatBusy} lang={lang}
        onItemsChange={items => updateSection("inventory", { items })} onBusyChange={setInventoryChatBusy} />
      {dirty.has("inventory") && <p className="text-xs text-amber-800" data-testid="service-inventory-save-pending">
        {text("Guarda los cambios para actualizar el inventario de preparación.", "Save changes to update the preparation inventory.")}
      </p>}
      {saveReviewControls(section)}
    </div>;
    if (section === "appointment") return <div data-testid="service-working-section-appointment" className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="working-service-city">{text("Ciudad del servicio", "Service city")}</Label><Input id="working-service-city" value={values.appointment.city || text("Sin ciudad registrada", "City not recorded")} readOnly /></div>
        <div><Label htmlFor="working-service-timezone">{text("Zona horaria", "Time zone")}</Label><Input id="working-service-timezone" value={values.appointment.timezone} readOnly /></div>
        {missingOriginalZone && canEdit && <div className="sm:col-span-2">
          <Label htmlFor="working-service-city-choice">{text("Seleccionar ciudad configurada", "Select configured city")}</Label>
          <PlatformSelect id="working-service-city-choice" value={values.appointment.cityId} disabled={busy || !appointmentCities.isSuccess} onChange={event => {
            const city = appointmentCities.data?.find(city => city.id === event.target.value);
            if (!city) return;
            // An unknown historical zone is never guessed. Changing it retires
            // the local input so an explicit city-local time must be entered.
            updateSection("appointment", { ...values.appointment, cityId: city.id, city: city.name, timezone: city.timezone, serviceStart: "" });
            setDateInput(""); setDateChoice("");
          }}>
            <option value="">{text("Seleccionar ciudad", "Select city")}</option>
            {appointmentCities.data?.map(city => <option key={city.id} value={city.id}>{city.name} · {city.timezone}</option>)}
          </PlatformSelect>
          {appointmentCities.isError && <p role="alert">{text("No se pudieron cargar las ciudades.", "Cities could not be loaded.")} <Button variant="outline" onClick={() => appointmentCities.refetch()}>{text("Reintentar", "Retry")}</Button></p>}
        </div>}
        <div className="sm:col-span-2 rounded-lg border border-[#4e2069]/15 bg-[#f7f1f8]/70 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{text("Cita original acordada", "Original agreed appointment")}</p>
          <p className="mt-1 font-medium" data-testid="service-working-original-appointment">
            {originalStart ? formatAppointment(originalStart, { city: originalCity, timezone: originalTimezone }, lang) : text("Sin fecha original disponible", "No original date available")}
          </p>
        </div>
        <div className="sm:col-span-2"><Label htmlFor="working-service-start">{text("Cita de trabajo", "Working appointment")}</Label>
          <Input id="working-service-start" type="datetime-local" value={dateInput} onChange={e => {
            const value = e.target.value;
            setDateInput(value); setDateChoice("");
            try {
              const candidates = value && values.appointment.timezone ? localTimeCandidates(value, values.appointment.timezone) : [];
              setField("appointment", "serviceStart", candidates.length === 1 ? candidates[0].toISOString() : "");
            } catch { setField("appointment", "serviceStart", ""); }
          }} disabled={!canEdit} />
          {dateInput && values.appointment.timezone && (() => {
            try {
              const candidates = localTimeCandidates(dateInput, values.appointment.timezone);
              if (candidates.length > 1) return <fieldset className="mt-2 rounded-md border p-2 text-sm"><legend className="px-1">{text("Hora repetida: elige una ocurrencia", "Repeated local time: choose an occurrence")}</legend>
                {(["earlier", "later"] as const).map(choice => <label key={choice} className="mr-4 inline-flex items-center gap-2"><input type="radio" name="working-time-choice" checked={dateChoice === choice} onChange={() => { setDateChoice(choice); setField("appointment", "serviceStart", resolveLocalTime(dateInput, values.appointment.timezone, choice).toISOString()); }} />{text(choice === "earlier" ? "Primera" : "Segunda", choice)}</label>)}
              </fieldset>;
              if (candidates.length === 1) return null;
              return <p role="alert" className="text-xs text-destructive">{text("Esta hora local no existe; elige otra.", "This local time does not exist; choose another.")}</p>;
            } catch { return <p role="alert" className="text-xs text-destructive">{text("Verifica la zona horaria de la ciudad.", "Check the city's time zone.")}</p>; }
          })()}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{text("La cita de trabajo puede ajustarse, incluso a una fecha pasada. Esto no modifica el acuerdo ni confirma una asignación de Operaciones.", "The working appointment may be adjusted, including to a past date. It does not amend the agreement or confirm an Operations commitment.")}</p>
      {dateInput !== originalDateInput && <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950">{text("La cita de trabajo difiere de la original acordada.", "The working appointment differs from the original agreement.")}</p>}
      {saveReviewControls(section)}
    </div>;
    if (section === "price") return <div data-testid="service-working-section-price" className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="working-proposed-total">{text("Total propuesto", "Proposed total")}</Label><Input id="working-proposed-total" inputMode="decimal" value={values.price.proposedTotal} onChange={e => setField(section, "proposedTotal", e.target.value)} disabled={!canEdit} /></div>
        <div><Label htmlFor="working-proposed-currency">{text("Moneda", "Currency")}</Label><Input id="working-proposed-currency" maxLength={3} value={values.price.currency} onChange={e => setField(section, "currency", e.target.value.toUpperCase())} disabled={!canEdit} /></div>
      </div>
      <p className="text-xs text-muted-foreground">{text("El total es una propuesta operativa; no modifica el precio aceptado ni confirma pagos.", "This is a working proposal; it does not change the accepted price or confirm payment.")}</p>
      <ServicePriceRangePreview key={prepKey} serviceId={serviceId} version={commandVersion} lang={lang}
        inputKey={JSON.stringify([values.route, values.inventory, values.appointment, values.price])}
        canCalculate={canEdit && !busy && !inventoryChatBusy && !dirty.has("route") && !dirty.has("inventory") && !dirty.has("appointment") && !dirty.has("price")} />
      {saveReviewControls(section)}
      {active && canFinance && service.quoteId && <section className="space-y-3 border-t pt-4" data-testid="service-working-finance">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h3 className="font-semibold">{text("Herramientas financieras autorizadas", "Authorized finance tools")}</h3>
            <p className="text-sm text-muted-foreground">{text("Enlaces de cargos adicionales, registro y conciliación de pagos disponibles según tus permisos.", "Additional-charge links, payment recording, and reconciliation are available according to your permissions.")}</p></div>
          <Button type="button" size="sm" variant="outline" onClick={() => queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${service.quoteId}/finance`] })}>
            <RefreshCw className="mr-2 h-4 w-4" />{text("Actualizar finanzas", "Refresh finance")}
          </Button>
        </div>
        <QuoteFinancePanel key={`${service.id}:${service.quoteId}`} quoteId={String(service.quoteId)} lang={lang} contextKey={`${accessKey}:service-preparation`} />
      </section>}
    </div>;
    if (section === "allocation") return <div data-testid="service-working-section-allocation" className="space-y-4">
      {service.fulfillment?.commitment
        ? <div className="rounded-lg border bg-muted/30 p-3" data-testid="service-fulfillment-commitment">
            <p className="text-xs font-semibold uppercase tracking-wide">{text("Horario registrado en asignación", "Recorded allocation schedule")}</p>
            <p className="mt-1 font-medium">{service.fulfillment.commitment.companyName || text("Empresa asignada", "Assigned company")}</p>
            <p className="text-sm">{[service.fulfillment.commitment.startsAt, service.fulfillment.commitment.endsAt].filter(Boolean).map((value: string) => {
              if (!service.fulfillment.commitment.timezone) return value;
              try { return new Intl.DateTimeFormat(es ? "es-MX" : "en-US", { dateStyle: "medium", timeStyle: "short", timeZone: service.fulfillment.commitment.timezone }).format(new Date(value)); }
              catch { return value; }
            }).join(" – ")}</p>
            <p className="mt-1 text-xs text-muted-foreground">{service.fulfillment.commitment.timezone || text("Zona horaria no registrada", "Time zone not recorded")} · {service.fulfillment.commitment.status || text("Estado no indicado", "Status not provided")}</p>
          </div>
        : <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground" data-testid="service-fulfillment-commitment-pending">
            {text("No hay un compromiso confirmado de Operaciones. La cita de trabajo no representa una asignación.", "There is no confirmed Operations commitment. The working appointment is not an allocation.")}
          </p>}
      <fieldset disabled={!canEdit} className="grid gap-3 sm:grid-cols-2">
        <p className="sm:col-span-2 text-xs text-muted-foreground">{text("Elige cómo se gestiona la asignación operativa. La asignación manual se valida con una nota y la revisión explícita de esta sección. No modifica el acuerdo comercial original ni crea reservas en la plataforma.", "Choose how the operational assignment is managed. Validate manual allocation with a note and an explicit review of this section. This does not change the original commercial agreement or create platform reservations.")}</p>
        <legend className="sr-only">{text("Método de asignación", "Allocation method")}</legend>
        {(["undecided", "manual", "platform"] as const).map(method => <label key={method} className="flex items-center gap-2 rounded-lg border p-3 text-sm">
          <input type="radio" name="working-allocation-method" checked={values.allocation.method === method} onChange={() => setField(section, "method", method)} />
          {method === "undecided" ? text("Por definir", "Undecided") : method === "manual" ? text("Asignación manual", "Manual allocation") : text("Plataforma", "Platform")}
        </label>)}
        <div className="sm:col-span-2"><Label htmlFor="working-allocation-note">{text("Nota de asignación", "Allocation note")}</Label><Textarea id="working-allocation-note" value={values.allocation.note} onChange={e => setField(section, "note", e.target.value)} /></div>
      </fieldset>
        {values.allocation.method === "manual"
          ? <p role="status" className="rounded-lg border p-3 text-sm">{text("Asignación gestionada fuera de la plataforma. Guarda una nota y marca esta sección como revisada. No requiere aceptación comercial adicional ni reservas de vehículos o personal en la plataforma.", "Assignment managed outside the platform. Save a note and mark this section reviewed. No additional commercial acceptance or platform vehicle/personnel reservations are required.")}</p>
          : <>
            {!allocationContent && (service.assignmentId || service.assignment?.id) && <ServiceAllocation assignmentId={String(service.assignmentId || service.assignment.id)} companyId={service.mover?.id || service.assignment?.moverProfileId} admin lang={lang} />}
            {allocationContent}
          </>}
      {saveReviewControls(section)}
    </div>;
    return null;
  };

  if (notesOnly) return <Card data-testid="service-optional-notes" className="min-w-0 overflow-hidden border-[#4e2069]/15">
    <CardHeader><CardTitle>{text("Notas operativas opcionales", "Optional operational notes")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <Label htmlFor="working-delivery-note">{text("Notas para la entrega", "Handoff notes")}</Label>
      <Textarea id="working-delivery-note" value={values.delivery.note} onChange={e => setField("delivery", "note", e.target.value)} disabled={!canEdit} />
      <Button variant="outline" data-testid="service-working-save-delivery" disabled={!canEdit || busy || !dirty.has("delivery")} onClick={() => save("delivery")}>
        {text("Guardar notas", "Save notes")}
      </Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {staleRecovery}
    </CardContent>
  </Card>;
  return <section data-testid="service-working-details-workspace" data-revision={version} className="w-full min-w-0 space-y-4">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3 rounded-xl border border-[#4e2069]/20 bg-[#f7f1f8] p-4 sm:p-5">
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#ff6c00]">{text("Preparación Experiencia del Cliente", "Customer Experience preparation")}</p>
        <h2 className="mt-1 flex items-center gap-3 text-xl font-semibold text-[#24152e]"><ServiceIcon icon={CircleCheck} />{text("Detalles de trabajo", "Working details")}</h2>
        <p className="mt-1 max-w-3xl text-sm text-[#6d6075]">{text("Guarda cada sección antes de marcarla como revisada. El registro comercial original no se reescribe.", "Save each section before marking it reviewed. The original commercial record is never rewritten.")}</p>
      </div>
      <p className="inline-flex max-w-full items-center gap-1 rounded-full border border-[#4e2069]/15 bg-white/80 px-3 py-1 text-xs text-[#6d6075]"><Clock3 className="h-4 w-4 shrink-0" />{text("Versión", "Version")} {commandVersion}</p>
    </div>
    {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
      <span>{error}</span>
    </div>}
    {openReturn && <section data-testid="service-return-summary" aria-labelledby="service-return-title" className="min-w-0 space-y-3 rounded-xl border-2 border-[#b56d40] bg-[#fff6eb] p-4">
      <div><p className="text-xs font-bold uppercase tracking-[.14em] text-[#89512e]">{text("Devolución vigente · requiere respuesta", "Current return · response required")}</p>
        <h2 id="service-return-title" className="mt-1 text-lg font-semibold">{text("Operaciones solicita una corrección", "Operations requested a correction")}</h2>
        <p className="mt-2 whitespace-pre-wrap text-sm">{openReturn.explanation}</p>
        <p className="mt-2 text-sm"><strong>{text("Secciones afectadas:", "Affected sections:")}</strong> {openReturn.sections.map((section: string) => returnSectionLabels[section]?.[es ? 0 : 1] || section).join(", ")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{text("Devolución de", "Returned by")} {openReturn.actorId} · {openReturn.at ? new Date(openReturn.at).toLocaleString(es ? "es-MX" : "en-US") : ""}</p>
      </div>
      {workflowHistory.some((event: any) => event.action === "review_operations" && (event.data?.review?.note || event.data?.note)) && <details className="rounded-lg border border-[#e4d3be] bg-white/70 p-3">
        <summary className="cursor-pointer text-sm font-semibold">{text("Comentarios de revisión originales", "Original review comments")}</summary>
        <div className="mt-2 space-y-2">{workflowHistory.filter((event: any) => event.action === "review_operations" && (event.data?.review?.note || event.data?.note)).map((event: any, index: number) => <p key={`${event.at}-${index}`} className="whitespace-pre-wrap text-sm">
          <strong>{event.actorId}</strong> · {event.at ? new Date(event.at).toLocaleString(es ? "es-MX" : "en-US") : ""}: {event.data?.review?.note || event.data?.note}
        </p>)}</div>
      </details>}
      <label className="block text-sm font-medium" htmlFor="service-return-response">{text("Respuesta para Operaciones", "Response to Operations")}
        <Textarea id="service-return-response" data-testid="service-return-response" value={submissionResponse} maxLength={2000} disabled={!canEdit || busy} onChange={event => setSubmissionResponse(event.target.value)} aria-required="true" className="mt-1 bg-white" />
      </label>
      {onOpenDetails && <Button type="button" variant="outline" onClick={onOpenDetails}>{text("Contexto opcional", "Optional context")}</Button>}
      {workflowHistory.filter((event: any) => event.action === "cx_submitted" || event.action === "return_to_cx").length > 0 && <details className="rounded-lg border border-[#e4d3be] bg-white/70 p-3">
        <summary className="cursor-pointer text-sm font-semibold">{text("Ciclos anteriores", "Earlier cycles")}</summary>
        <div className="mt-3 space-y-3">{workflowHistory.filter((event: any) => event.action === "cx_submitted" || event.action === "return_to_cx").map((event: any, index: number) => <div key={`${event.at}-${index}`} className="border-l-2 border-[#c9b99f] pl-3 text-sm">
          <p className="font-medium">{event.action === "return_to_cx" ? text("Devuelto por Operaciones", "Returned by Operations") : text("Enviado a Operaciones", "Submitted to Operations")} · {text("ciclo", "cycle")} {event.cycle}</p>
          <p className="text-xs text-muted-foreground">{event.actorId} · {event.at ? new Date(event.at).toLocaleString(es ? "es-MX" : "en-US") : ""}</p>
          {event.data?.returned?.explanation && <p className="mt-1 whitespace-pre-wrap">{event.data.returned.explanation}</p>}
          {event.data?.submission?.response && <p className="mt-1 whitespace-pre-wrap">{text("Respuesta:", "Response:")} {event.data.submission.response}</p>}
        </div>)}</div>
      </details>}
    </section>}
    <GuidedReviewSteps lang={lang} steps={guidedSteps} resetKey={prepKey} stepIds={stepIds}
      stepOverrides={Object.fromEntries(stepIds.map(id => [id, { es: stepNames[id][0], en: stepNames[id][1], esSummary: stepSummaries[id][0], enSummary: stepSummaries[id][1] }]))}
      progressLabel={text("secciones revisadas", "sections reviewed")}
      eyebrow={text("Preparación de mudanza", "Move preparation")}
      heading={text("Revisa cada sección por separado", "Review each section separately")}>
      {renderStep}
    </GuidedReviewSteps>
    {evidenceContent}
    {allowSubmission && <section aria-label={text("Siguiente paso del servicio", "Next service step")} data-testid="service-progression"
      className="min-w-0 space-y-3 break-words rounded-xl border border-[#d9d0df] bg-[#fffdfa] p-4 [&_button]:h-auto [&_button]:min-h-10 [&_button]:max-w-full [&_button]:whitespace-normal">
      <h2 className="text-lg font-semibold">{text("Siguiente paso", "Next step")}</h2>
      <section className="space-y-3" data-testid="service-preparation-completion">
        {preparationCompleted && !openReturn ? <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950">
          <p className="font-semibold">{text("Preparación finalizada", "Preparation completed")}</p>
          {sectionReview?.completion && <p className="mt-1">{[sectionReview.completion.completedAt || sectionReview.completion.at, sectionReview.completion.actorId].filter(Boolean).join(" · ")}</p>}
          <p className="mt-1">{text("La revisión se guardó; envíala explícitamente a Operaciones para comenzar su checklist.", "Review is saved; explicitly send it to Operations to begin their checklist.")}</p>
        </div> : <p className="text-sm text-muted-foreground">{text("Completa las seis revisiones guardadas y envía la preparación a Operaciones. La asignación y la salida se validan por separado.", "Complete all six saved reviews and send preparation to Operations. Assignment and departure are validated separately.")}</p>}
        {missingSubsections.length > 0 && <p role="status" className="text-sm text-amber-900">
          {text("Falta guardar y revisar:", "Save and review first:")} {missingSubsections.join(", ")}.
        </p>}
        <Button data-testid="service-complete-preparation" onClick={() => run("complete_preparation", openReturn ? { response: submissionResponse.trim() } : {}, JSON.stringify(["section-review", submissionResponse.trim()]))}
          disabled={!canEdit || dirty.size > 0 || busy || inventoryChatBusy || stale || missingSubsections.length > 0 || !!openReturn && !submissionResponse.trim()}>
          {busy ? text("Guardando…", "Saving…") : text("Enviar a Operaciones", "Send to Operations")}
        </Button>
        <div role="status" aria-live="polite" className="space-y-1 text-sm text-amber-900" data-testid="service-progression-status">
          {!canPrepare && <p>{text("Tu rol activo no permite finalizar la preparación.", "Your active role cannot complete preparation.")}</p>}
          {dirty.size > 0 && <p>{text("Hay cambios sin guardar. Guarda y vuelve a revisar las secciones modificadas antes de continuar.", "There are unsaved changes. Save and review the changed sections again before continuing.")}</p>}
          {inventoryChatBusy && <p>{text("Espera a que termine la actualización del inventario.", "Wait for the inventory update to finish.")}</p>}
          {busy && <p>{text("Guardando y verificando el estado con el servidor…", "Saving and verifying the server state…")}</p>}
          {stale && <p>{text("La versión no está vigente o no pudo verificarse. Recarga antes de continuar.", "The version is stale or could not be verified. Reload before continuing.")}</p>}
          {(preparation?.departedAt || service.departedAt) && <p>{text("La salida real ya fue registrada; la preparación no se puede modificar.", "Actual departure is already recorded; preparation cannot be changed.")}</p>}
        </div>
        {staleRecovery}
      </section>
      <fieldset className="min-w-0 space-y-3" disabled={busy || inventoryChatBusy || stale || dirty.size > 0}>
        <legend className="sr-only">{text("Ejecución física independiente", "Separate physical execution")}</legend>
        {preparationCompleted && nextStageContent}
      </fieldset>
    </section>}
    <div className="flex items-center gap-2 text-xs text-muted-foreground"><CircleCheck className="h-4 w-4 text-[#286044]" />
      {text("Una sección se marca revisada solo mediante la casilla después de guardar; guardar no equivale a revisar.", "A section is reviewed only through its checkbox after saving; saving is not a review.")}</div>
  </section>;
}
