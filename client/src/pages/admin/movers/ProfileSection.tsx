import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requestJson, useMoverProfile } from "./api";
import type { MoverProfile, ProfileResponse } from "./types";

const editableKeys = [
  "companyName", "businessEmail", "contactPhone", "contactWhatsApp", "website", "description", "taxId", "insuranceInfo",
  "serviceAreas", "moveTypes", "vehicleTypes", "fleetSize", "crewSize", "yearsInBusiness", "operatingHours",
  "operatingTimezone", "serviceCapabilities", "travelBufferMinutes", "turnaroundBufferMinutes",
] as const;
type ProfileField = typeof editableKeys[number];
type Draft = Record<ProfileField, string>;
const arrayKeys = ["serviceAreas", "moveTypes", "vehicleTypes", "serviceCapabilities"] as const;
const numericKeys = ["fleetSize", "crewSize", "yearsInBusiness", "travelBufferMinutes", "turnaroundBufferMinutes"] as const;

function serialize(profile: MoverProfile): Draft {
  const draft = {} as Draft;
  for (const key of editableKeys) {
    const value = profile[key];
    (draft as any)[key] = Array.isArray(value) ? value.join(", ") : value == null ? "" : String(value);
  }
  return draft;
}
function patchFor(draft: Draft, profile: MoverProfile): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const key of editableKeys) {
    const entered = draft[key].trim();
    const next = (arrayKeys as readonly string[]).includes(key)
      ? (entered ? entered.split(",").map((v) => v.trim()).filter(Boolean) : [])
      : (numericKeys as readonly string[]).includes(key)
        ? (entered === "" ? null : Number(entered))
        : (entered || null);
    const current = profile[key];
    const normalizedCurrent = Array.isArray(current) ? current : (arrayKeys as readonly string[]).includes(key) ? [] : current ?? null;
    const equal = Array.isArray(next) && Array.isArray(normalizedCurrent)
      ? next.length === normalizedCurrent.length && next.every((value, index) => value === normalizedCurrent[index])
      : next === normalizedCurrent;
    if (!equal) patch[key] = next;
  }
  return patch;
}

export function ProfileSection({ id, scope, companyName }: { id: string; scope: string; companyName: string }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const client = useQueryClient();
  const query = useMoverProfile(id, scope, true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState(false);
  const saveController = useRef<AbortController | null>(null);
  const activeRecord = useRef({ id, scope });
  activeRecord.current = { id, scope };
  useEffect(() => {
    activeRecord.current = { id, scope };
    setDraft(null); setSaved(false);
    return () => {
      activeRecord.current = { id: "", scope: "retired" };
      saveController.current?.abort();
      saveController.current = null;
    };
  }, [id, scope]);
  useEffect(() => {
    if (query.data?.profile) setDraft(serialize(query.data.profile));
  }, [query.data?.profile, id, scope]);
  const profile = query.data?.profile;
  const unavailableFields = query.data?.unavailableFields || [];
  const fields = useMemo(() => ([
    ["companyName", es?"Nombre legal":"Company name", "text"], ["businessEmail", es?"Correo comercial":"Business email", "email"],
    ["contactPhone", es?"Teléfono":"Contact phone", "tel"], ["contactWhatsApp", "WhatsApp", "tel"],
    ["website", es?"Sitio web":"Website", "url"], ["taxId", es?"Identificación fiscal":"Tax ID", "text"],
    ["fleetSize", es?"Tamaño de flota":"Fleet size", "number"], ["crewSize", es?"Tamaño del equipo":"Crew size", "number"],
    ["yearsInBusiness", es?"Años en operación":"Years in business", "number"], ["operatingHours", es?"Horario":"Operating hours", "text"],
    ["operatingTimezone", es?"Zona horaria":"Operating timezone", "text"],
    ["travelBufferMinutes", es?"Margen de viaje (min)":"Travel buffer (min)", "number"],
    ["turnaroundBufferMinutes", es?"Margen entre servicios (min)":"Turnaround buffer (min)", "number"],
  ] as const), [es]);
  const mutation = useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      const controller = new AbortController();
      saveController.current?.abort();
      saveController.current = controller;
      return requestJson<ProfileResponse>(`/api/admin/operations/partners/${encodeURIComponent(id)}/profile`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), signal: controller.signal,
      });
    },
    onSuccess: (result) => {
      if (activeRecord.current.id !== id || activeRecord.current.scope !== scope) return;
      client.setQueryData([`/api/admin/operations/partners/${encodeURIComponent(id)}/profile`, scope], result);
      setDraft(serialize(result.profile));
      setSaved(true);
      void client.invalidateQueries({ queryKey: ["/api/admin/operations/partners", scope] });
      void client.invalidateQueries({ queryKey: [`/api/admin/operations/partners/${encodeURIComponent(id)}`, scope] });
      void client.invalidateQueries({ queryKey: [`/api/admin/operations/partners/${encodeURIComponent(id)}/readiness`, scope] });
    },
    onError: (error) => {
      if (activeRecord.current.id !== id || activeRecord.current.scope !== scope || error.name === "AbortError") return;
    },
  });
  const onChange = (key: ProfileField, value: string) => { setSaved(false); setDraft((current) => current ? { ...current, [key]: value } : current); };
  const changedFields = draft && profile ? Object.fromEntries(Object.entries(patchFor(draft, profile)).filter(([key]) => !unavailableFields.includes(key))) : {};
  const dirty = Object.keys(changedFields).length > 0;
  const save = () => { if (dirty) mutation.mutate(changedFields); };
  if (query.isLoading) return <section className="space-y-3" aria-label={es?"Cargando perfil":"Loading profile"}><div className="workspace-skeleton h-12"/><div className="workspace-skeleton h-72"/></section>;
  if (query.isError || !profile || !draft) return <section role="alert" className="rounded-xl border bg-card p-5"><p>{query.error?.message==="403"?(es?"Acceso denegado al perfil.":"Profile access was denied."):(es?"El perfil editable no está disponible.":"The editable canonical profile is unavailable.")}</p><Button className="mt-3" variant="outline" onClick={() => void query.refetch()}>{es?"Reintentar":"Retry"}</Button></section>;
  const response = query.data;
  const listFields = [
    ["serviceAreas", es?"Zonas de servicio":"Service areas"], ["moveTypes", es?"Tipos de mudanza":"Move types"],
    ["vehicleTypes", es?"Tipos de vehículo":"Vehicle types"], ["serviceCapabilities", es?"Capacidades de servicio":"Service capabilities"],
  ] as const;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="workspace-kicker">{es?"Perfil canónico":"Canonical profile"}</p><h2 className="mt-1 text-2xl">{es?"Información general y cobertura":"General information & coverage"}</h2><p className="mt-1 text-sm text-muted-foreground">{es?"Los cambios se guardan en el perfil operativo de la empresa.":"Changes save to the mover's canonical operational profile."}</p></div><div className="flex gap-2"><Button variant="outline" onClick={() => { setDraft(serialize(profile)); setSaved(false); }} disabled={mutation.isPending||!dirty}>{es?"Descartar":"Discard"}</Button><Button onClick={save} disabled={mutation.isPending||!dirty}>{mutation.isPending?(es?"Guardando…":"Saving…"):(es?"Guardar perfil":"Save profile")}</Button></div></div>
    {mutation.isError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">{es?"No se pudo guardar el perfil.":"Profile could not be saved."} {mutation.error.message}</p>}
    {saved && <p role="status" className="text-sm text-emerald-800">{es?"Perfil guardado.":"Profile saved."}</p>}
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <h3 className="font-semibold">{es ? "Confirmar perfil para aprobación" : "Confirm profile for approval"}</h3>
      <p className="text-sm text-muted-foreground">{profile.onboardingComplete
        ? (es ? "La finalización del perfil está confirmada. La activación de la empresa se administra desde el Resumen." : "Profile completion is confirmed. Company activation is managed in Overview.")
        : (es ? "Revisa los datos y confirma explícitamente la finalización. Esto no aprueba documentos ni activa la empresa." : "Review the details and explicitly confirm completion. This does not approve documents or activate the company.")}</p>
      {!profile.onboardingComplete && <Button disabled={mutation.isPending || unavailableFields.includes("onboardingComplete") || !draft.companyName.trim() || draft.companyName.trim().length > 200}
        onClick={() => mutation.mutate({ ...changedFields, onboardingComplete: true })}>
        {mutation.isPending ? (es ? "Guardando…" : "Saving…") : (es ? "Guardar y confirmar perfil completo" : "Save and confirm profile complete")}
      </Button>}
    </section>
    {unavailableFields.length > 0 && <p role="status" className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">{es ? "Algunos campos opcionales no están preparados en este entorno y no se pueden editar. El resto del perfil sigue disponible." : "Some optional fields are not prepared in this environment and cannot be edited. The rest of the profile remains available."}</p>}
    <Card><CardHeader><CardTitle>{es?"Contacto y negocio":"Business and contact"}</CardTitle></CardHeader><CardContent className="grid gap-4 sm:grid-cols-2">
      {fields.map(([key,label,type])=><div key={key} className="space-y-1.5"><Label htmlFor={`profile-${key}`}>{label}</Label><Input id={`profile-${key}`} disabled={unavailableFields.includes(key)} type={type} min={type==="number"?0:undefined} step="1" value={draft[key as ProfileField]} onChange={(e)=>onChange(key as ProfileField,e.target.value)} /></div>)}
      <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="profile-description">{es?"Descripción":"Description"}</Label><Textarea id="profile-description" disabled={unavailableFields.includes("description")} rows={4} value={draft.description || ""} onChange={(e)=>onChange("description",e.target.value)}/></div>
      <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="profile-insurance">{es?"Información de seguro":"Insurance information"}</Label><Textarea id="profile-insurance" disabled={unavailableFields.includes("insuranceInfo")} rows={3} value={draft.insuranceInfo || ""} onChange={(e)=>onChange("insuranceInfo",e.target.value)}/></div>
    </CardContent></Card>
    <Card><CardHeader><CardTitle>{es?"Cobertura y servicios":"Coverage and services"}</CardTitle></CardHeader><CardContent className="grid gap-4 sm:grid-cols-2">
      {listFields.map(([key,label])=><div key={key} className="space-y-1.5"><Label htmlFor={`profile-${key}`}>{label}</Label><Input id={`profile-${key}`} disabled={unavailableFields.includes(key)} value={draft[key]} onChange={(e)=>onChange(key,e.target.value)} aria-describedby={`hint-${key}`}/><p id={`hint-${key}`} className="text-xs text-muted-foreground">{es?"Separa cada valor con una coma.":"Separate entries with commas."}</p></div>)}
    </CardContent></Card>
    <Card><CardHeader><CardTitle>{es?"Identidad de cuenta":"Account identity"}</CardTitle></CardHeader><CardContent className="grid gap-2 text-sm sm:grid-cols-2"><div><p className="text-xs text-muted-foreground">{es?"Propietario":"Owner"}</p><p>{response?.owner?.fullName || (es?"No disponible":"Unavailable")}</p></div><div><p className="text-xs text-muted-foreground">{es?"Correo de cuenta":"Account email"}</p><p>{response?.owner?.email || "—"}</p></div><div><p className="text-xs text-muted-foreground">{es?"Nombre sincronizado":"Synchronized company name"}</p><p>{companyName}</p></div></CardContent></Card>
  </div>;
}
