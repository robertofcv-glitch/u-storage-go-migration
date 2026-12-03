import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlatformSelect } from "@/components/ui/platform-select";
import { schedulePatternSchema, type VehiclePattern } from "@shared/vehicleAvailability";
import { wallClockToUTC } from "@shared/timezone";

type Vehicle = { id: string; name: string; isActive: boolean; availabilityRevision: number; availabilityPattern: VehiclePattern | null };
async function request<T>(url: string, body?: unknown, method = "GET"): Promise<T> {
  const r = await fetch(url, { method, credentials: "include", headers: { "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const result = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(result.message || "Could not load or save fleet availability"), { status: r.status });
  return result;
}

/** Company-scoped staff editor; never borrows a Mover membership or changes a service. */
export function CompanyFleetSchedule({ companyId, timezone, es }: { companyId: string; timezone: string; es: boolean }) {
  const t = (a: string, b: string) => es ? a : b;
  const base = `/api/admin/operations/partners/${encodeURIComponent(companyId)}/resources`;
  const qc = useQueryClient();
  const fleet = useQuery({ queryKey: ["company-fleet-schedule", companyId], retry: false,
    queryFn: () => request<Vehicle[]>(`${base}/fleet`) });
  const authority = useQuery({ queryKey: ["company-fleet-schedule-authority", companyId], retry: false,
    queryFn: () => request<{ canManage: boolean }>(`${base}/capabilities`) });
  const [vehicleId, setVehicleId] = useState("");
  const [pattern, setPattern] = useState<VehiclePattern | null>(null);
  const [preview, setPreview] = useState<{ revision: number; commitments: unknown[]; after: unknown[] } | null>(null);
  const [pending, setPending] = useState<any>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [saved, setSaved] = useState(false);
  const choose = (id: string) => {
    setVehicleId(id); setPreview(null); setError(""); setSaved(false);
    setPattern(fleet.data?.find(row => row.id === id)?.availabilityPattern || {
      baseline: "unavailable", weekdays: [1, 2, 3, 4, 5], blockCount: 1, closingTime: "18:00",
      effectiveFrom: new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()),
    });
  };
  const edit = (patch: Partial<VehiclePattern>) => { setPattern(current => current && ({ ...current, ...patch })); setPreview(null); setSaved(false); };
  const run = async (save: boolean) => {
    if (busy || !pattern || !authority.data?.canManage) return;
    setBusy(true); setError(""); setSaved(false);
    try {
      if (!save) {
        const from = wallClockToUTC(`${pattern.effectiveFrom}T00:00`, timezone);
        setPreview(await request(`${base}/fleet/${encodeURIComponent(vehicleId)}/schedule/preview`, {
          expectedCompanyId: companyId, pattern, from: from.toISOString(), to: new Date(+from + 7 * 86400000).toISOString(),
        }, "POST"));
      } else {
        const body = pending || { expectedCompanyId: companyId, pattern: structuredClone(pattern), expectedRevision: preview!.revision, confirmed: true };
        setPending(body);
        await request(`${base}/fleet/${encodeURIComponent(vehicleId)}/schedule`, body, "PUT");
        setPending(null); setPreview(null); setSaved(true);
        await qc.invalidateQueries({ queryKey: ["company-fleet-schedule", companyId] });
        await qc.invalidateQueries({ predicate: q => q.queryKey[0] === "/api/admin/operations/partners" ||
          q.queryKey[0] === "mover-resources" && q.queryKey[1] === companyId ||
          typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/admin/dispatch/") });
      }
    } catch (cause: any) {
      setError(cause.message);
      if (cause.status && cause.status < 500 && cause.status !== 408) { setPending(null); setPreview(null); }
    } finally { setBusy(false); }
  };
  const weekdays = es ? ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return <section className="space-y-3 rounded-xl border bg-card p-4" data-testid="company-fleet-schedule">
    <h3 className="font-semibold">{t("Programar unidades", "Schedule vehicles")}</h3>
    <p className="text-xs text-muted-foreground">{t("Configura las vans reales de esta empresa. No crea una reserva ni autoriza la operación del Mover. Los compromisos vigentes siguen protegidos.", "Configure this company's actual vans. This creates no reservation or Mover operating authority. Existing commitments remain protected.")} · {timezone}</p>
    {(fleet.isError || authority.isError) && <p role="alert">{t("No se pudo verificar la flota o tu autoridad.", "Fleet or authority could not be verified.")}<Button variant="outline" onClick={() => { void fleet.refetch(); void authority.refetch(); }}>{t("Reintentar", "Retry")}</Button></p>}
    <fieldset className="space-y-3" disabled={!authority.data?.canManage || busy || !!pending}>
      <Label>{t("Unidad", "Vehicle")}<PlatformSelect aria-label={t("Unidad", "Vehicle")} value={vehicleId} onChange={e => choose(e.target.value)}>
        <option value="">{t("Selecciona una unidad", "Choose a vehicle")}</option>
        {fleet.data?.map(v => <option key={v.id} value={v.id}>{v.name}{!v.isActive ? t(" · Inactiva", " · Inactive") : ""}</option>)}
      </PlatformSelect></Label>
      {vehicleId && pattern && <>
        <p className="text-xs">{t("Estado guardado", "Saved state")}: {fleet.data?.find(v => v.id === vehicleId)?.availabilityPattern
          ? JSON.stringify(fleet.data.find(v => v.id === vehicleId)!.availabilityPattern)
          : t("Sin patrón; no disponible automáticamente", "No pattern; not automatically available")}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Label>{t("Base", "Baseline")}<PlatformSelect aria-label={t("Base", "Baseline")} value={pattern.baseline} onChange={e => edit({ baseline: e.target.value as VehiclePattern["baseline"] })}>
            <option value="unavailable">{t("No disponible", "Unavailable")}</option><option value="available">{t("Disponible", "Available")}</option>
          </PlatformSelect></Label>
          <Label>{t("Vigente desde", "Effective from")}<Input type="date" value={pattern.effectiveFrom} onChange={e => edit({ effectiveFrom: e.target.value })} /></Label>
          <Label>{t("Cierre diario", "Daily closing")}<Input type="time" value={pattern.closingTime} onChange={e => edit({ closingTime: e.target.value })} /></Label>
        </div>
        <Label>{t("Bloques por día", "Blocks per day")}<PlatformSelect aria-label={t("Bloques por día", "Blocks per day")} value={String(pattern.blockCount)} onChange={e => edit({ blockCount: Number(e.target.value) as 1 | 2 | 3 })}>
          {[1, 2, 3].map(n => <option key={n} value={n}>{n}</option>)}
        </PlatformSelect></Label>
        <div className="flex flex-wrap gap-3">{weekdays.map((day, index) => <label key={day} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={pattern.weekdays.includes(index)}
          onChange={e => edit({ weekdays: e.target.checked ? [...pattern.weekdays, index].sort() : pattern.weekdays.filter(d => d !== index) })} />{day}</label>)}</div>
        <Button variant="outline" onClick={() => void run(false)} disabled={!schedulePatternSchema.safeParse(pattern).success}>{t("Previsualizar horario", "Preview schedule")}</Button>
        {preview && <div className="space-y-2 text-sm"><p>{t("Intervalos previstos", "Preview intervals")}: {preview.after.length} · {t("Compromisos existentes", "Existing commitments")}: {preview.commitments.length}</p>
          <Button onClick={() => void run(true)} disabled={preview.commitments.length > 0}>{t("Guardar horario", "Save schedule")}</Button></div>}
      </>}
    </fieldset>
    {pending && <Button variant="outline" onClick={() => void run(true)} disabled={busy}>{t("Reintentar horario", "Retry schedule")}</Button>}
    {saved && <p role="status">{t("Horario guardado. La disponibilidad efectiva se actualizó.", "Schedule saved. Effective availability refreshed.")}</p>}
    {error && <p role="alert">{error}</p>}
    {authority.data && !authority.data.canManage && <p className="text-xs">{t("Solo lectura; se requiere gestión de Movers para cambiar su flota.", "Read only; Movers management is required to change fleet records.")}</p>}
  </section>;
}
