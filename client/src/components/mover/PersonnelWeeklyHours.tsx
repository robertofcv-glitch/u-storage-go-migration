import { PlatformSelect } from "@/components/ui/platform-select";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { weeklyHoursSchema } from "@shared/personnel";

type Hours = Array<{ day: number; start: string; end: string }>;

/** Edit a whole schedule before saving; individual keystrokes are not writes. */
export function PersonnelWeeklyHours({ personId, name, companyId, initial, es, onSaved }: {
  personId: string; name: string; companyId: string; initial: Hours | null | undefined;
  es: boolean; onSaved: () => void;
}) {
  const dispatchRequest = usePartnerRequest();
  const saved = JSON.stringify(initial || []);
  const [draft, setDraft] = useState<Hours>(initial || []);
  const [baseline, setBaseline] = useState(saved);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const dirty = JSON.stringify(draft) !== baseline;
  const externallyChanged = baseline !== saved;
  useEffect(() => {
    if (!dirty) { setDraft(JSON.parse(saved)); setBaseline(saved); }
    // Only new server data may replace a clean draft, not a local save state.
  }, [saved]);
  const days = es ? ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const change = (index: number, patch: Partial<Hours[number]>) =>
    setDraft(current => current.map((row, i) => i === index ? { ...row, ...patch } : row));
  const save = async () => {
    const parsed = weeklyHoursSchema.safeParse(draft);
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    setPending(true); setError("");
    try {
      await dispatchRequest(`/api/partner/dispatch/personnel/${personId}/schedule`, {
        method: "PATCH", body: JSON.stringify({ expectedCompanyId: companyId, weeklyHours: draft }),
      });
      if (!mounted.current) return;
      setBaseline(JSON.stringify(draft)); onSaved();
    } catch (e) { if (mounted.current) setError((e as Error).message); }
    finally { if (mounted.current) setPending(false); }
  };
  return <section className="space-y-3 rounded-lg bg-[#f8f3f9] p-3">
    <p className="text-sm font-semibold">{es ? `Horario semanal · ${name}` : `Weekly hours · ${name}`}</p>
    {!draft.length && <p className="text-xs text-muted-foreground">{es ? "Sin horario semanal: solo aplican ventanas explícitas." : "No weekly schedule: only explicit windows apply."}</p>}
    {draft.map((row, i) => <div key={i} className="grid grid-cols-[60px_1fr_1fr_32px] items-center gap-2">
      <PlatformSelect className="min-w-0 rounded border bg-background p-1 text-xs" aria-label={`${es ? "Día" : "Day"} ${i + 1}`} value={row.day} disabled={pending}
        onChange={e => change(i, { day: Number(e.target.value) })}>
        {days.map((day, index) => <option key={day} value={index}>{day}</option>)}
      </PlatformSelect>
      <Input className="min-w-0 px-1" type="time" aria-label={`${es ? "Inicio semanal" : "Weekly start"} ${i + 1}`} value={row.start} disabled={pending} onChange={e => change(i, { start: e.target.value })} />
      <Input className="min-w-0 px-1" type="time" aria-label={`${es ? "Fin semanal" : "Weekly end"} ${i + 1}`} value={row.end} disabled={pending} onChange={e => change(i, { end: e.target.value })} />
      <Button size="icon" variant="ghost" disabled={pending} aria-label={`${es ? "Quitar bloque" : "Remove block"} ${i + 1}`} onClick={() => setDraft(current => current.filter((_, index) => index !== i))}>×</Button>
    </div>)}
    {externallyChanged && dirty && <p role="alert" className="text-xs text-amber-900">{es ? "El horario guardado cambió. Recárgalo antes de guardar." : "The saved schedule changed. Reload it before saving."}</p>}
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={pending} onClick={() => setDraft(current => [...current, { day: 1, start: "08:00", end: "17:00" }])}>{es ? "Agregar bloque semanal" : "Add weekly block"}</Button>
      <Button size="sm" disabled={pending || !dirty || externallyChanged} onClick={() => void save()}>{es ? "Guardar horario semanal" : "Save weekly hours"}</Button>
      {(dirty || externallyChanged) && <Button size="sm" variant="ghost" disabled={pending} onClick={() => { setDraft(JSON.parse(saved)); setBaseline(saved); setError(""); }}>{es ? "Recargar horario" : "Reload schedule"}</Button>}
    </div>
  </section>;
}
