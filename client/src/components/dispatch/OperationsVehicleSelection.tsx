import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, RefreshCw, ShieldCheck, Truck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlatformSelect } from "@/components/ui/platform-select";
import { Textarea } from "@/components/ui/textarea";
import { wallClockToUTC, utcToWallClockInput } from "@shared/timezone";
import { describeSizeBlocker, evaluateGroupSizeFit, type ItemRequirement, type SizeFit, type TruckDimensionRow } from "@shared/vehicleFit";

type PartnerOption = { id: string; companyName: string; operatingTimezone?: string | null };
type VehicleRow = { vehicle: { id: string; name: string; moverProfileId: string; isActive?: boolean } };
type Selection = { vehicleIds: string[]; moverProfileId: string; startsAt: string; endsAt: string; jobKey: string; actorId: string; at: string };
type SelectionState = { version: number; selection: Selection | null; canSelect: boolean;
  vehicleIssues?: Array<{ vehicleId: string; issues: string[] }>;
  sizeRequirements?: ItemRequirement[]; vehicleTrucks?: Array<{ vehicleId: string; truck: TruckDimensionRow | null }> };
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", headers: { "Content-Type": "application/json" }, ...init });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw Object.assign(new Error(typeof body?.message === "string" ? body.message : "Unable to load or validate service vehicles."), { status: response.status });
  }
  return response.json();
}

export function OperationsVehicleSelection({ quoteId, partners, lang, enabled = true, companyId, onCompanyChange, initialAppointment, onPendingChange }: {
  quoteId: string; partners: PartnerOption[]; lang: "es" | "en"; enabled?: boolean;
  companyId?: string; onCompanyChange?: (id: string) => void; initialAppointment?: { startsAt?: string; timezone?: string } | null;
  onPendingChange?: (pending: boolean) => void;
}) {
  const es = lang === "es";
  const t = (a: string, b: string) => es ? a : b;
  const [localPartnerId, setPartnerId] = useState("");
  const partnerId = companyId ?? localPartnerId;
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [timezone, setTimezone] = useState("");
  const [vehicleIds, setVehicleIds] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [validationError, setValidationError] = useState("");
  const [pendingCommand, setPendingCommand] = useState<Record<string, unknown> | null>(null);
  const qc = useQueryClient();
  const partner = partners.find(item => item.id === partnerId);
  useEffect(() => {
    if (pendingCommand) return; // Preserve the exact uncertain command, never rebase it.
    setStartsAt(initialAppointment?.startsAt && initialAppointment.timezone
      ? utcToWallClockInput(initialAppointment.startsAt, initialAppointment.timezone) : "");
    setEndsAt(""); setVehicleIds([]); setValidationError("");
    setTimezone(initialAppointment?.timezone || partners.find(item => item.id === partnerId)?.operatingTimezone || "");
  }, [partnerId, initialAppointment?.startsAt, initialAppointment?.timezone]);
  const selectionUrl = `/api/admin/dispatch/quotes/${encodeURIComponent(quoteId)}/vehicle-selection?companyId=${encodeURIComponent(partnerId)}`;
  const selection = useQuery<SelectionState>({
    queryKey: ["/api/admin/dispatch/quotes", quoteId, "vehicle-selection", partnerId],
    enabled: enabled && !!partnerId,
    refetchOnMount: "always",
    queryFn: ({ signal }) => api<SelectionState>(selectionUrl, { signal }),
  });
  const fleet = useQuery<VehicleRow[]>({
    queryKey: ["/api/admin/dispatch/fleet", "vehicle-selection"],
    enabled: enabled && selection.data?.canSelect === true,
    queryFn: ({ signal }) => api<VehicleRow[]>("/api/admin/dispatch/fleet", { signal }),
  });
  const sizeRequirements = selection.data?.sizeRequirements || [];
  const sizeFitFor = (ids: string[]): SizeFit | null => !sizeRequirements.length || !ids.length ? null :
    evaluateGroupSizeFit(sizeRequirements, ids.map(id => selection.data?.vehicleTrucks?.find(row => row.vehicleId === id)?.truck ?? null));
  const selectionSize = sizeFitFor(vehicleIds);
  const availableVehicles = (fleet.data || []).filter(row => row.vehicle.moverProfileId === partnerId);
  const unitIssues = (row: VehicleRow) => [...new Set([
    ...(row.vehicle.isActive === false ? ["inactive_vehicle"] : []),
    ...(selection.data?.vehicleIssues?.find(item => item.vehicleId === row.vehicle.id)?.issues || []),
  ])];
  const issueText = (issue: string) => ({
    inactive_vehicle: t("Unidad inactiva en Socios", "Inactive unit in Partners"),
    active_truck_type_required: t("Selecciona un tipo de camión activo en Socios", "Select an active truck type in Partners"),
    capacity_review_required: t("Revisa la capacidad guardada en Socios", "Review saved capacity in Partners"),
  }[issue] || issue);
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`/api/admin/dispatch/quotes/${encodeURIComponent(quoteId)}/vehicle-selection`, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => { setPendingCommand(null); void qc.invalidateQueries({ queryKey: ["/api/admin/dispatch/quotes", quoteId, "vehicle-selection", partnerId] }); },
    onError: (error: Error & { status?: number }) => { if (error.status && error.status < 500 && error.status !== 408) setPendingCommand(null); },
  });
  useEffect(() => {
    onPendingChange?.(!!pendingCommand || save.isPending);
    return () => onPendingChange?.(false);
  }, [pendingCommand, save.isPending, onPendingChange]);
  const validate = () => {
    if (pendingCommand && save.isError) { save.mutate(pendingCommand); return; }
    if (!selection.data?.canSelect || !partner || !startsAt || !endsAt || !timezone || !vehicleIds.length || !reason.trim()) return;
    try {
      const startInstant = wallClockToUTC(startsAt, timezone).toISOString();
      const endInstant = wallClockToUTC(endsAt, timezone).toISOString();
      if (startInstant >= endInstant) {
        setValidationError(t("El fin debe ser posterior al inicio.", "End must be after start."));
        return;
      }
      setValidationError("");
      const body = { moverProfileId: partner.id, vehicleIds: [...vehicleIds], startsAt: startInstant, endsAt: endInstant, key: crypto.randomUUID(), expectedVersion: selection.data.version, reason: reason.trim() };
      setPendingCommand(body); save.mutate(body);
    } catch {
      setValidationError(t("Revisa las horas y la zona horaria IANA.", "Check the times and IANA timezone."));
    }
  };
  return <Card className="border-[#d9d0df] bg-[#fffdfa]" data-testid="operations-vehicle-selection">
    <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base text-[#24152e]"><Truck className="h-4 w-4 text-[#ef7521]" />{t("Preparación de unidades · Operaciones", "Vehicle preparation · Operations")}</CardTitle><p className="text-xs text-[#6d6075]">{t("Selecciona unidades exactas para el servicio. La selección no reserva ni confirma disponibilidad.", "Select the exact service vehicles. This selection does not reserve units or confirm availability.")}</p></CardHeader>
    <CardContent className="space-y-4"><fieldset className="space-y-4" disabled={!enabled || save.isPending || !!pendingCommand}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label>{t("Mover", "Mover")}</Label><PlatformSelect aria-label={t("Mover", "Mover")} className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={partnerId} onChange={event => { setPartnerId(event.target.value); onCompanyChange?.(event.target.value); }}><option value="">{t("Selecciona un socio", "Choose a partner")}</option>{partners.map(item => <option key={item.id} value={item.id}>{item.companyName}</option>)}</PlatformSelect></div>
        <div><Label>{t("Zona horaria del servicio", "Service timezone")}</Label><Input className="mt-1" value={timezone} onChange={event => setTimezone(event.target.value)} placeholder="America/Mexico_City" /></div>
        <div><Label>{t("Inicio exacto", "Exact start")}</Label><Input className="mt-1" type="datetime-local" value={startsAt} onChange={event => setStartsAt(event.target.value)} /></div>
        <div><Label>{t("Fin exacto", "Exact end")}</Label><Input className="mt-1" type="datetime-local" value={endsAt} onChange={event => setEndsAt(event.target.value)} /></div>
      </div>
      {partnerId && selection.isLoading && <div role="status" className="h-14 animate-pulse rounded-lg bg-[#f2edf3]" />}
      {selection.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900"><span>{(selection.error as Error).message}</span><Button size="sm" variant="outline" onClick={() => void selection.refetch()}>{t("Reintentar", "Retry")}</Button></div>}
      {selection.data?.selection?.moverProfileId === partnerId && <div className="rounded-lg border border-[#e7d9c7] bg-[#fffaf4] p-3 text-sm"><p className="font-semibold">{t("Unidades guardadas", "Saved vehicles")} · v{selection.data.version}</p><p className="mt-1 font-mono text-xs">{selection.data.selection.vehicleIds.join(" · ")}</p><p className="mt-1 text-xs text-muted-foreground">{new Date(selection.data.selection.startsAt).toLocaleString()} – {new Date(selection.data.selection.endsAt).toLocaleString()}</p></div>}
      {selection.data?.canSelect === true && <>
        {fleet.isLoading && <div role="status" className="h-16 animate-pulse rounded-lg bg-[#f2edf3]" />}
        {fleet.isError && <p role="alert" className="text-sm text-rose-800">{(fleet.error as Error).message}</p>}
        <fieldset className="space-y-2" disabled={save.isPending || (!!pendingCommand && save.isError)}><legend className="text-sm font-semibold">{t("Unidades exactas", "Exact units")} ({vehicleIds.length})</legend>
          <div className="grid gap-2 sm:grid-cols-2">{availableVehicles.map(row => <label key={row.vehicle.id} className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border p-3 text-sm ${vehicleIds.includes(row.vehicle.id) ? "border-[#ef7521] bg-[#fff3e9]" : "bg-white"}`}><span className="flex flex-wrap items-center gap-2"><input type="checkbox" disabled={unitIssues(row).length > 0} checked={vehicleIds.includes(row.vehicle.id)} onChange={event => setVehicleIds(current => event.target.checked ? [...current, row.vehicle.id] : current.filter(id => id !== row.vehicle.id))} /><Truck className="h-4 w-4 text-[#824b85]" />{row.vehicle.name}<UnitSizeMark fit={sizeFitFor([row.vehicle.id])} es={es} />{unitIssues(row).map(issue => <span key={issue} className="text-xs text-amber-900">{issueText(issue)}</span>)}</span>{vehicleIds.includes(row.vehicle.id) && <Check className="h-4 w-4 text-[#824b85]" />}</label>)}</div>
          <p className="text-xs text-muted-foreground">{t("La validación comprueba disponibilidad completa, márgenes de traslado, reservas y capacidad. Si falla, conserva las unidades y muestra el requisito real; corrige la flota o disponibilidad en Socios y vuelve a validar.", "Validation checks full availability, travel buffers, reservations and capacity. Failures preserve your units and state the actual prerequisite; correct fleet or availability in Partners and validate again.")}</p>
          {selectionSize?.state === "not_fit" && <p role="alert" data-testid="selection-size-not-fit" className="rounded border border-orange-200 bg-orange-50 p-2 text-xs text-orange-950">{t("Ningún vehículo seleccionado lleva", "No selected vehicle carries")}: {selectionSize.blockers.map(b => describeSizeBlocker(b, lang)).join("; ")}</p>}
          {selectionSize?.state === "unknown" && <p data-testid="selection-size-unknown" className="text-xs text-muted-foreground">{t("Medidas sin confirmar", "Dimensions not confirmed")}: {selectionSize.unconfirmed.join(", ")}</p>}
          {!availableVehicles.length && fleet.isSuccess && <p className="rounded border border-dashed p-3 text-sm text-muted-foreground">{t("No hay unidades activas para este Mover.", "No active units are available for this Mover.")}</p>}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"><label className="text-xs font-semibold text-[#6d6075]">{t("Motivo requerido", "Reason required")}<Textarea maxLength={2000} className="mt-1" value={reason} onChange={event => setReason(event.target.value)} /></label><Button className="self-end" onClick={validate} disabled={save.isPending || !startsAt || !endsAt || !timezone.trim() || !vehicleIds.length || !reason.trim() || !fleet.isSuccess || selectionSize?.state === "not_fit"}>{pendingCommand && save.isError ? t("Reintentar misma selección", "Retry same selection") : t("Validar unidades", "Validate vehicles")}<ShieldCheck className="ml-2 h-4 w-4" /></Button></div>
        {validationError && <p role="alert" className="text-sm text-rose-800">{validationError}</p>}
        {save.isError && <p role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-rose-800">{(save.error as Error).message}{pendingCommand && <Button size="sm" variant="outline" onClick={() => save.mutate(pendingCommand)}><RefreshCw className="mr-1 h-3.5 w-3.5" />{t("Reintentar misma selección", "Retry same selection")}</Button>}</p>}
      </>}
      {selection.data && !selection.data.canSelect && <p className="text-xs text-[#6d6075]">{t("Vista de lectura: solo Operaciones con permiso de preparación puede cambiar esta selección.", "Read-only: only Operations with service-prepare permission can change this selection.")}</p>}
    </fieldset>
    {pendingCommand && save.isError && <Button variant="outline" onClick={() => save.mutate(pendingCommand)} disabled={save.isPending}>{t("Reintentar misma selección", "Retry same selection")}</Button>}
    </CardContent>
  </Card>;
}

function UnitSizeMark({ fit, es }: { fit: SizeFit | null; es: boolean }) {
  if (!fit || fit.state === "fit") return null;
  if (fit.state === "unknown") return <Badge variant="outline" className="text-[10px]">{es ? "Medidas sin confirmar" : "Dimensions not confirmed"}</Badge>;
  return <Badge variant="outline" className="border-orange-300 text-[10px] text-orange-900">{fit.blockers.map(b => describeSizeBlocker(b, es ? "es" : "en")).join("; ")}</Badge>;
}
