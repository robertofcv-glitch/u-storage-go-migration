import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "wouter";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { PlatformSelect } from "@/components/ui/platform-select";
import MoverCalendar from "@/pages/mover/MoverCalendar";
import { PartnerCapacityAssessment } from "@/components/mover/PartnerCapacityAssessment";
import type { Partner } from "./types";
import { CompanyFleetSchedule } from "./CompanyFleetSchedule";
import {
  AlertCircle, ArrowDownLeft, ArrowUpRight, ChevronRight, CircleHelp,
  Clock3, FileText, LoaderCircle, Pencil, Plus, RefreshCw, ShieldCheck,
  Truck, UserRound, X,
} from "lucide-react";

type Vehicle = {
  id: string; name: string; make: string | null; model: string | null;
  registration: string | null; truckTypeId: string | null; isActive: boolean;
  availabilityRevision: number; availabilityPattern: unknown; updatedAt: string;
};
type Person = {
  id: string; name: string; role: "driver" | "helper" | "other"; identityKind: string;
  phone: string | null; email: string | null; licenseClass: string | null;
  licenseExpiresOn: string | null; operationalNotes: string | null; weeklyHours: unknown;
  isActive: boolean; updatedAt: string; linkedAccount: { id: string; fullName: string | null; email: string | null } | null;
  retiredIdentity: boolean;
};
type TruckType = { id: string; nameEs: string; name: string; capacityKg: number | null; capacityM3: number | null; isActive: boolean };
type Context = {
  documents: { available: boolean; requirements: { id: string; nameEs: string; nameEn: string; status: string }[]; message?: string };
  history: {
    available: boolean;
    jobs: { id: string; status: string; startsAt: string; endsAt: string }[];
    allocations: { id: string; crewId: string | null; vehicleId: string | null; kind: string; startsAt: string; endsAt: string; removedAt: string | null }[];
    message?: string;
  };
};
type ResourceKind = "personnel" | "fleet";
type Draft = {
  name: string; role: "driver" | "helper" | "other"; make: string; model: string;
  registration: string; truckTypeId: string; phone: string; email: string;
  licenseClass: string; licenseExpiresOn: string; operationalNotes: string; isActive: boolean;
};
const emptyDraft = (): Draft => ({
  name: "", role: "driver", make: "", model: "", registration: "", truckTypeId: "",
  phone: "", email: "", licenseClass: "", licenseExpiresOn: "", operationalNotes: "", isActive: true,
});
const statusLabel: Record<string, { en: string; es: string }> = {
  approved: { en: "Approved", es: "Aprobado" }, missing: { en: "Missing", es: "Pendiente" },
  submitted: { en: "Submitted", es: "Enviado" }, rejected: { en: "Rejected", es: "Rechazado" },
  expired: { en: "Expired", es: "Vencido" },
};
const dateTime = (value: string, es: boolean, timezone?: string | null) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(es ? "es" : "en", { dateStyle: "medium", timeStyle: "short", timeZone: timezone || "UTC" }).format(date);
  } catch {
    return new Intl.DateTimeFormat(es ? "es" : "en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(date);
  }
};
const hasPattern = (pattern: unknown) => {
  if (pattern == null || pattern === "") return false;
  if (Array.isArray(pattern)) return pattern.length > 0;
  if (typeof pattern === "object") return Object.keys(pattern).length > 0;
  return Boolean(pattern);
};
const shortDate = (value: string | null, es: boolean) => {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(es ? "es" : "en", { dateStyle: "medium" }).format(date);
};
async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { credentials: "include", signal });
  if (!response.ok) throw new Error(`${response.status}`);
  return response.json() as Promise<T>;
}

function RetryPanel({ es, onRetry, message, error }: { es: boolean; onRetry: () => void; message?: string; error?: unknown }) {
  if (!message && error instanceof Error && error.message === "503") message = es
    ? "La configuración técnica de estos registros no está disponible. Solicita verificar los requisitos de este entorno y reintenta; aprobar la empresa no instala esa configuración."
    : "Technical setup for these records is unavailable. Ask for this environment's prerequisites to be verified, then retry; company approval does not install that setup.";
  if (!message && error instanceof Error && error.message === "403") message = es
    ? "El acceso a estos registros ya no está autorizado." : "Access to these records is no longer authorized.";
  return <div className="flex flex-col gap-3 rounded-xl border border-destructive/25 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between">
    <div className="flex items-start gap-3"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive"/><div><p className="text-sm font-medium">{es ? "No se pudo cargar esta información" : "This information could not be loaded"}</p><p className="mt-1 text-xs text-muted-foreground">{message || (es ? "No se mostrará como una lista vacía." : "Unavailable data is not being shown as an empty list.")}</p></div></div>
    <Button variant="outline" size="sm" onClick={onRetry}><RefreshCw className="mr-2 h-3.5 w-3.5"/>{es ? "Reintentar" : "Retry"}</Button>
  </div>;
}

export function ResourcesSection({ type, partner, scope, es }: { type: "personnel" | "fleet" | "availability"; partner: Partner; scope: string; es: boolean }) {
  if (type === "availability") {
    return <section className="space-y-4">
      <header><p className="workspace-kicker">{es ? "RECURSOS" : "RESOURCES"}</p><h2 className="mt-1 text-2xl">{es ? "Disponibilidad efectiva" : "Effective availability"}</h2><p className="mt-1 text-sm text-muted-foreground">{es ? "La programación no equivale a aprobación ni acceso a la plataforma." : "Scheduling is separate from approval and platform access."}</p></header>
      <CompanyFleetSchedule key={`${scope}:${partner.id}`} companyId={partner.id} timezone={partner.operatingTimezone || "America/Mexico_City"} es={es} />
      <div className="overflow-hidden rounded-xl border bg-card p-3 sm:p-5"><MoverCalendar operationsView={{ company: partner, scope }}/></div>
      <PartnerCapacityAssessment key={`${scope}:${partner.id}:${partner.operatingTimezone || "America/Mexico_City"}:capacity`} companyId={partner.id} companyName={partner.companyName} scope={scope} es={es} operationsMode initialWindow={{ timezone: partner.operatingTimezone || "America/Mexico_City" }}/>
    </section>;
  }
  return <ResourceManager key={`${scope}:${partner.id}:${type}`} kind={type} partner={partner} scope={scope} es={es}/>;
}

function ResourceManager({ kind, partner, scope, es }: { kind: ResourceKind; partner: Partner; scope: string; es: boolean }) {
  const isFleet = kind === "fleet";
  const resourceLabel = isFleet ? (es ? "vehículo" : "vehicle") : (es ? "persona" : "person");
  const plural = isFleet ? (es ? "Vehículos" : "Vehicles") : (es ? "Personal y conductores" : "People & crew");
  const endpoint = `/api/admin/operations/partners/${encodeURIComponent(partner.id)}/resources`;
  const client = useQueryClient();
  const identity = useCurrentIdentity().data;
  const impersonated = Boolean(identity?.isImpersonated);
  const baseKey = ["mover-resources", partner.id, scope, kind] as const;
  const capabilityKey = ["mover-resource-capability", partner.id, scope] as const;
  const capability = useQuery({
    queryKey: capabilityKey,
    queryFn: ({ signal }) => getJson<{ canManage: boolean }>(`${endpoint}/capabilities`, signal),
    enabled: Boolean(partner.id),
    retry: false,
  });
  const list = useQuery<Vehicle[] | Person[]>({
    queryKey: [...baseKey, "list"],
    queryFn: ({ signal }) => getJson(`${endpoint}/${kind}`, signal),
    enabled: Boolean(partner.id),
    retry: false,
  });
  const truckTypes = useQuery<TruckType[]>({
    queryKey: ["mover-resource-types", partner.id, scope],
    queryFn: ({ signal }) => getJson(`${endpoint}/truck-types`, signal),
    enabled: Boolean(partner.id && isFleet),
    retry: false,
  });
  const canWrite = Boolean(partner.id && capability.data?.canManage && !impersonated && !capability.isError
    && list.isSuccess && (!isFleet || truckTypes.isSuccess));
  const instanceKey = `${scope}:${partner.id}:${kind}`;
  const lifecycle = useRef({ mounted: false, key: instanceKey, canWrite });
  lifecycle.current.key = instanceKey;
  lifecycle.current.canWrite = canWrite;
  useEffect(() => {
    lifecycle.current.mounted = true;
    return () => { lifecycle.current.mounted = false; };
  }, []);
  const mayCommit = () => lifecycle.current.mounted && lifecycle.current.key === instanceKey && lifecycle.current.canWrite;
  const rawSearch = useSearch();
  const params = new URLSearchParams(rawSearch);
  const [, setLocation] = useLocation();
  const selectionParam = isFleet ? "vehicleId" : "crewId";
  const selectedId = params.get(selectionParam);
  const mode = params.get("resourceMode");
  const selected = useMemo(() => (list.data || []).find((row) => row.id === selectedId), [list.data, selectedId]);
  const contextKey = [...baseKey, "context", selectedId];
  const context = useQuery<Context>({
    queryKey: contextKey,
    queryFn: ({ signal }) => getJson(`${endpoint}/${kind}/${encodeURIComponent(selectedId || "")}/context`, signal),
    enabled: Boolean(selectedId && selected),
    retry: false,
  });

  useEffect(() => () => {
    void client.cancelQueries({ queryKey: ["mover-resources", partner.id, scope] });
    client.removeQueries({ queryKey: ["mover-resources", partner.id, scope] });
    void client.cancelQueries({ queryKey: ["mover-resource-capability", partner.id, scope] });
    client.removeQueries({ queryKey: ["mover-resource-capability", partner.id, scope] });
    void client.cancelQueries({ queryKey: ["mover-resource-types", partner.id, scope] });
    client.removeQueries({ queryKey: ["mover-resource-types", partner.id, scope] });
  }, [client, partner.id, scope]);

  const changeUrl = (nextMode: "new" | "edit" | null, id?: string | null) => {
    const next = new URLSearchParams(rawSearch);
    next.delete("resourceMode");
    if (id) next.set(selectionParam, id); else if (!nextMode) next.delete(selectionParam);
    if (nextMode) next.set("resourceMode", nextMode);
    else next.delete("resourceMode");
    setLocation(`${window.location.pathname}?${next.toString()}`);
  };
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [draftIdentity, setDraftIdentity] = useState("");
  const [draftExpectedUpdatedAt, setDraftExpectedUpdatedAt] = useState<string | null>(null);
  const [permissionCheckPending, setPermissionCheckPending] = useState(false);
  const [permissionCheckError, setPermissionCheckError] = useState("");
  useEffect(() => {
    if (capability.isFetched && (!capability.data?.canManage || capability.isError || impersonated) && (mode === "new" || mode === "edit")) {
      setDraft(emptyDraft());
      setDraftIdentity("");
      setDraftExpectedUpdatedAt(null);
      changeUrl(null, selectedId);
    }
  }, [canWrite, capability.isFetched, impersonated, mode, selectedId]);
  const editing = mode === "edit" && Boolean(selected) && canWrite && !(selected && !isFleet && ((selected as Person).retiredIdentity || (selected as Person).identityKind !== "individual"));
  const creating = mode === "new" && canWrite;
  const showForm = creating || editing;
  const formIdentity = `${mode}:${selectedId || "new"}`;
  useEffect(() => {
    if (formIdentity === draftIdentity) return;
    if (!showForm) {
      setDraftIdentity("");
      return;
    }
    const row = editing ? selected : undefined;
    if (!row) {
      setDraft(emptyDraft());
      setDraftExpectedUpdatedAt(null);
    } else if (isFleet) {
      const vehicle = row as Vehicle;
      setDraft({ ...emptyDraft(), name: vehicle.name || "", make: vehicle.make || "", model: vehicle.model || "", registration: vehicle.registration || "", truckTypeId: vehicle.truckTypeId || "", isActive: vehicle.isActive });
      setDraftExpectedUpdatedAt(vehicle.updatedAt);
    } else {
      const person = row as Person;
      setDraft({ ...emptyDraft(), name: person.name || "", role: person.role, phone: person.phone || "", email: person.email || "", licenseClass: person.licenseClass || "", licenseExpiresOn: person.licenseExpiresOn || "", operationalNotes: person.operationalNotes || "", isActive: person.isActive });
      setDraftExpectedUpdatedAt(person.updatedAt);
    }
    setPermissionCheckError("");
    setDraftIdentity(formIdentity);
  }, [draftIdentity, editing, formIdentity, isFleet, selected, showForm]);

  const save = useMutation({
    mutationFn: async () => {
      if (!mayCommit()) throw new Error(es ? "El permiso ya no está disponible." : "Permission is no longer available.");
      const fields = isFleet
        ? { name: draft.name.trim(), make: draft.make.trim() || null, model: draft.model.trim() || null, registration: draft.registration.trim() || null, truckTypeId: draft.truckTypeId || null, isActive: draft.isActive }
        : { name: draft.name.trim(), role: draft.role, phone: draft.phone.trim() || null, email: draft.email.trim() || null, licenseClass: draft.licenseClass.trim() || null, licenseExpiresOn: draft.licenseExpiresOn || null, operationalNotes: draft.operationalNotes.trim() || null, isActive: draft.isActive };
      if (editing && selected) {
        if (!draftExpectedUpdatedAt) throw new Error(es ? "No se pudo verificar la versión del recurso." : "Could not verify the resource version.");
        return apiRequest("PATCH", `${endpoint}/${kind}/${encodeURIComponent(selected.id)}`, { expectedCompanyId: partner.id, expectedUpdatedAt: draftExpectedUpdatedAt, ...fields });
      }
      return apiRequest("POST", `${endpoint}/${kind}`, { expectedCompanyId: partner.id, ...fields });
    },
    onSuccess: async (response) => {
      if (!mayCommit()) return;
      const saved = await response.json() as Vehicle | Person;
      if (!mayCommit()) return;
      const freshCapability = await capability.refetch();
      if (!mayCommit() || !freshCapability.data?.canManage || impersonated || freshCapability.isError) return;
      await client.invalidateQueries({ queryKey: [...baseKey, "list"] });
      await client.invalidateQueries({ queryKey: [...baseKey, "context"] });
      if (!mayCommit()) return;
      changeUrl(null, saved.id);
    },
  });
  const rows = list.data || [];
  const updateDraft = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const selectedRetired = Boolean(selected && !isFleet && ((selected as Person).retiredIdentity || (selected as Person).identityKind !== "individual"));
  const openNew = () => { save.reset(); setDraftIdentity(""); changeUrl("new", null); };
  const closeForm = () => { save.reset(); changeUrl(null, selectedId); };
  const openEdit = () => { save.reset(); setDraftIdentity(""); changeUrl("edit", selectedId); };
  const docsHref = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("section", "documents");
    next.delete("resourceMode");
    next.delete(isFleet ? "crewId" : "vehicleId");
    next.set(selectionParam, id);
    return `/admin/dashboard/partners/${encodeURIComponent(partner.id)}?${next.toString()}`;
  };
  const jobsHref = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("section", "jobs");
    next.delete("resourceMode");
    next.set(selectionParam, id);
    return `/admin/dashboard/partners/${encodeURIComponent(partner.id)}?${next.toString()}`;
  };
  const allocationHref = (id: string, targetKind: "fleet" | "personnel") => {
    const next = new URLSearchParams(params);
    next.set("section", targetKind);
    next.delete("resourceMode");
    next.set(targetKind === "fleet" ? "vehicleId" : "crewId", id);
    return `/admin/dashboard/partners/${encodeURIComponent(partner.id)}?${next.toString()}`;
  };
  const refreshAll = () => {
    void list.refetch();
    void capability.refetch();
    if (isFleet) void truckTypes.refetch();
    if (selectedId) void context.refetch();
  };
  const submitDraft = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPermissionCheckPending(true);
    setPermissionCheckError("");
    try {
      const latest = await capability.refetch();
      if (!latest.data?.canManage || latest.isError || impersonated || !list.isSuccess || (isFleet && !truckTypes.isSuccess) || !mayCommit()) {
        setPermissionCheckError(es ? "No se pudo confirmar el permiso actualizado. El borrador se conserva." : "Current permission could not be confirmed. Your draft is retained.");
        return;
      }
      save.mutate();
    } catch {
      setPermissionCheckError(es ? "No se pudo verificar el permiso. El borrador se conserva." : "Permission could not be verified. Your draft is retained.");
    } finally {
      setPermissionCheckPending(false);
    }
  };

  return <section className="space-y-5">
    <style>{`.resource-input{width:100%;border:1px solid hsl(var(--input));border-radius:.375rem;background:hsl(var(--background));padding:.5rem .75rem;font-size:.875rem;color:hsl(var(--foreground));outline:none}.resource-input:focus-visible{box-shadow:0 0 0 2px hsl(var(--ring))}`}</style>
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="workspace-kicker">{es ? "RECURSOS DE LA EMPRESA" : "COMPANY RESOURCES"}</p><h2 className="mt-1 text-2xl">{plural}</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{es ? "Gestiona la preparación operativa aquí. La aprobación de empresa, la programación y el acceso a la plataforma son controles distintos." : "Manage operational readiness here. Company approval, scheduling and platform account access are separate controls."}</p>
      </div>
      <Button onClick={openNew} disabled={!canWrite}><Plus className="mr-2 h-4 w-4"/>{es ? `Añadir ${resourceLabel}` : `Add ${resourceLabel}`}</Button>
    </header>

    {capability.isError && <RetryPanel es={es} onRetry={() => void capability.refetch()} message={es ? "No se pudo verificar el permiso. Las ediciones están desactivadas." : "Permission could not be verified. Editing is disabled."}/>}
    {capability.isLoading && <div className="h-12 animate-pulse rounded-xl bg-muted/60"/>}
    {capability.data?.canManage && impersonated && <div className="rounded-lg border border-amber-300/60 bg-amber-50/70 p-3 text-sm text-amber-900">{es ? "La gestión de recursos no está disponible durante la suplantación." : "Resource management is unavailable while impersonating."}</div>}
    {capability.data && !capability.data.canManage && <div className="rounded-lg border bg-muted/35 p-3 text-sm text-muted-foreground">{es ? "Acceso de solo lectura. Se requiere el permiso de gestión de Movers." : "Read-only access. Movers management permission is required."}</div>}
    {isFleet && truckTypes.isError && <RetryPanel es={es} onRetry={() => void truckTypes.refetch()} message={es ? "No se pudo cargar el catálogo de camiones. La edición está desactivada." : "Truck-type catalogue failed to load. Editing is disabled."}/>}

    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,.85fr)]">
      <div className="min-w-0 space-y-3">
        {list.isLoading ? <div className="space-y-2" aria-label={es ? "Cargando recursos" : "Loading resources"}>{[0,1,2].map((n) => <div key={n} className="h-[74px] animate-pulse rounded-xl border bg-muted/50"/> )}</div>
          : list.isError ? <RetryPanel es={es} error={list.error} onRetry={() => void list.refetch()}/>
          : rows.length === 0 ? <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center"><span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">{isFleet ? <Truck className="h-5 w-5"/> : <UserRound className="h-5 w-5"/>}</span><h3 className="mt-3 font-semibold">{es ? `Aún no hay ${isFleet ? "vehículos" : "personal"}` : `No ${isFleet ? "vehicles" : "people"} added yet`}</h3><p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{es ? "Los recursos operativos se gestionan aquí, sin cambiar permisos ni aprobación de la empresa." : "Operational resources live here, separate from company approval and account permissions."}</p></div>
          : <div className="overflow-hidden rounded-xl border bg-card">
            <div className="flex items-center justify-between border-b px-4 py-3"><p className="text-xs font-semibold uppercase tracking-[.14em] text-muted-foreground">{es ? "REGISTRO" : "REGISTER"} <span className="ml-2 font-mono tracking-normal">{rows.length}</span></p><Button variant="ghost" size="sm" onClick={refreshAll} aria-label={es ? "Actualizar datos" : "Refresh data"}><RefreshCw className="h-4 w-4"/></Button></div>
            <div className="divide-y">{rows.map((row) => {
              const active = selectedId === row.id;
              const retired = !isFleet && (row as Person).retiredIdentity;
              const person = row as Person;
              const vehicle = row as Vehicle;
              return <button key={row.id} onClick={() => { save.reset(); changeUrl(null, row.id); }} className={`flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/50 ${active ? "bg-primary/[.055]" : ""}`} aria-current={active ? "true" : undefined}>
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${isFleet ? "bg-orange-100 text-orange-800" : "bg-teal-100 text-teal-900"}`}>{isFleet ? <Truck className="h-5 w-5"/> : <UserRound className="h-5 w-5"/>}</span>
                <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="truncate font-medium">{row.name}</span><span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${row.isActive ? "bg-emerald-100 text-emerald-900" : "bg-muted text-muted-foreground"}`}>{row.isActive ? (es ? "Activo" : "Active") : (es ? "Inactivo" : "Inactive")}</span>{retired && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900">{es ? "Identidad retirada" : "Retired identity"}</span>}</span>
                  <span className="mt-1 block truncate text-xs text-muted-foreground">{isFleet ? [vehicle.make, vehicle.model, vehicle.registration].filter(Boolean).join(" · ") || (es ? "Sin detalles de vehículo" : "Vehicle details not provided") : <>{person.role === "driver" ? (es ? "Conductor" : "Driver") : person.role === "helper" ? (es ? "Ayudante" : "Helper") : (es ? "Otro rol" : "Other role")} · {person.email || person.phone || (es ? "Sin contacto" : "No contact")}</>}</span>
                </span><ChevronRight className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${active ? "rotate-90" : ""}`}/>
              </button>;
            })}</div>
          </div>}
      </div>

      <aside className="min-w-0">
        {showForm ? <div className="rounded-xl border bg-card p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3 border-b pb-4"><div><p className="workspace-kicker">{creating ? (es ? "NUEVO RECURSO" : "NEW RESOURCE") : (es ? "EDITAR RECURSO" : "EDIT RESOURCE")}</p><h3 className="mt-1 text-lg font-semibold">{creating ? (es ? `Añadir ${resourceLabel}` : `Add ${resourceLabel}`) : (es ? "Actualizar detalles" : "Update details")}</h3></div><Button variant="ghost" size="icon" onClick={closeForm} aria-label={es ? "Cerrar formulario" : "Close form"}><X className="h-4 w-4"/></Button></div>
          <form className="mt-4 space-y-3" onSubmit={submitDraft}>
            <Field label={es ? "Nombre" : "Name"} required><input className="resource-input" required value={draft.name} onChange={(e) => updateDraft({ name: e.target.value })} autoComplete="off"/></Field>
            {isFleet ? <>
              <div className="grid grid-cols-2 gap-3"><Field label={es ? "Marca" : "Make"}><input className="resource-input" value={draft.make} onChange={(e) => updateDraft({ make: e.target.value })}/></Field><Field label={es ? "Modelo" : "Model"}><input className="resource-input" value={draft.model} onChange={(e) => updateDraft({ model: e.target.value })}/></Field></div>
              <Field label={es ? "Matrícula" : "Registration"}><input className="resource-input" value={draft.registration} onChange={(e) => updateDraft({ registration: e.target.value })}/></Field>
              {truckTypes.isLoading ? <div className="h-10 animate-pulse rounded-md bg-muted"/> : truckTypes.isError ? <RetryPanel es={es} onRetry={() => void truckTypes.refetch()}/> : <Field label={es ? "Tipo de camión" : "Truck type"}><PlatformSelect className="resource-input" value={draft.truckTypeId} onChange={(e) => updateDraft({ truckTypeId: e.target.value })}><option value="">{es ? "Sin especificar" : "Not specified"}</option>{(truckTypes.data || []).map((truckType) => <option key={truckType.id} value={truckType.id}>{es ? truckType.nameEs : truckType.name}{truckType.capacityKg ? ` · ${truckType.capacityKg} kg` : ""}</option>)}</PlatformSelect></Field>}
            </> : <>
              <Field label={es ? "Función operativa" : "Operational role"}><PlatformSelect className="resource-input" value={draft.role} onChange={(e) => updateDraft({ role: e.target.value as Draft["role"] })}><option value="driver">{es ? "Conductor" : "Driver"}</option><option value="helper">{es ? "Ayudante" : "Helper"}</option><option value="other">{es ? "Otro" : "Other"}</option></PlatformSelect></Field>
              <div className="grid grid-cols-2 gap-3"><Field label={es ? "Teléfono" : "Phone"}><input className="resource-input" type="tel" value={draft.phone} onChange={(e) => updateDraft({ phone: e.target.value })}/></Field><Field label="Email"><input className="resource-input" type="email" value={draft.email} onChange={(e) => updateDraft({ email: e.target.value })}/></Field></div>
              <div className="grid grid-cols-2 gap-3"><Field label={es ? "Clase de licencia" : "License class"}><input className="resource-input" value={draft.licenseClass} onChange={(e) => updateDraft({ licenseClass: e.target.value })}/></Field><Field label={es ? "Vence el" : "License expires"}><input className="resource-input" type="date" value={draft.licenseExpiresOn} onChange={(e) => updateDraft({ licenseExpiresOn: e.target.value })}/></Field></div>
              <Field label={es ? "Notas operativas" : "Operational notes"}><textarea className="resource-input min-h-20 resize-y" value={draft.operationalNotes} onChange={(e) => updateDraft({ operationalNotes: e.target.value })}/></Field>
              {editing && selected && <div className="rounded-lg bg-muted/45 p-3 text-xs"><p className="font-medium">{es ? "Acceso a la plataforma (solo lectura)" : "Platform account (read only)"}</p><p className="mt-1 text-muted-foreground">{(selected as Person).linkedAccount ? `${(selected as Person).linkedAccount?.fullName || "—"} · ${(selected as Person).linkedAccount?.email || "—"}` : (es ? "Sin cuenta vinculada" : "No linked account")}</p></div>}
            </>}
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isActive} onChange={(e) => updateDraft({ isActive: e.target.checked })}/>{es ? "Activo para operaciones" : "Active for operations"}</label>
            {(permissionCheckError || save.isError) && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{permissionCheckError || (es ? "No se guardó. Tu borrador sigue aquí; revisa los datos e inténtalo de nuevo." : "Not saved. Your draft is still here; check the details and try again.")} {save.isError && <span className="block pt-1 text-xs">{save.error instanceof Error ? save.error.message : ""}</span>}</div>}
            <div className="flex gap-2 pt-1"><Button type="submit" className="flex-1" disabled={save.isPending || permissionCheckPending || !draft.name.trim() || !canWrite}>{(save.isPending || permissionCheckPending) && <LoaderCircle className="mr-2 h-4 w-4 animate-spin"/>}{es ? "Guardar" : "Save"}</Button><Button type="button" variant="outline" onClick={closeForm}>{es ? "Cancelar" : "Cancel"}</Button></div>
            <p className="text-xs leading-relaxed text-muted-foreground">{es ? "El rol describe el trabajo operativo; no otorga ni modifica acceso de cuenta." : "Role describes operational work; it does not grant or change account access."}</p>
          </form>
        </div> : !selectedId ? <div className="flex min-h-52 flex-col items-center justify-center rounded-xl border border-dashed bg-card/50 px-5 text-center"><CircleHelp className="h-6 w-6 text-muted-foreground"/><p className="mt-3 font-medium">{es ? "Selecciona un recurso" : "Select a resource"}</p><p className="mt-1 max-w-xs text-sm text-muted-foreground">{es ? "El contexto operativo, los documentos y el historial aparecerán aquí." : "Operational context, documents and history will appear here."}</p></div>
          : !selected ? <div className="rounded-xl border bg-card p-5"><p className="text-sm text-muted-foreground">{es ? "El recurso seleccionado ya no está en la lista." : "The selected resource is no longer in this list."}</p><Button variant="outline" size="sm" className="mt-3" onClick={() => changeUrl(null, null)}>{es ? "Volver a la lista" : "Back to list"}</Button></div>
          : <div className="space-y-3">
            <div className="rounded-xl border bg-card p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="workspace-kicker">{es ? "PREPARACIÓN OPERATIVA" : "OPERATIONAL READINESS"}</p><h3 className="mt-1 break-words text-xl font-semibold">{selected.name}</h3></div>
                {canWrite && !selectedRetired && <Button variant="outline" size="sm" onClick={openEdit}><Pencil className="mr-2 h-3.5 w-3.5"/>{es ? "Editar" : "Edit"}</Button>}
              </div>
              <div className="mt-4 flex flex-wrap gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${selected.isActive ? "bg-emerald-100 text-emerald-900" : "bg-muted text-muted-foreground"}`}>{selected.isActive ? (es ? "Activo" : "Active") : (es ? "Inactivo" : "Inactive")}</span>
                {!isFleet && <span className="rounded-full bg-teal-100 px-2.5 py-1 text-xs font-medium text-teal-950">{(selected as Person).role === "driver" ? (es ? "Conductor" : "Driver") : (selected as Person).role === "helper" ? (es ? "Ayudante" : "Helper") : (es ? "Otro rol" : "Other role")}</span>}
                {selectedRetired && <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-950">{(selected as Person).retiredIdentity ? (es ? "Identidad retirada · solo lectura" : "Retired identity · read only") : (es ? "Identidad heredada · solo lectura" : "Legacy identity · read only")}</span>}
              </div>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {isFleet ? <><Fact label={es ? "Marca / modelo" : "Make / model"} value={[(selected as Vehicle).make, (selected as Vehicle).model].filter(Boolean).join(" ") || "—"}/><Fact label={es ? "Matrícula" : "Registration"} value={(selected as Vehicle).registration || "—"}/><Fact label={es ? "Tipo de camión" : "Truck type"} value={(truckTypes.data || []).find((item) => item.id === (selected as Vehicle).truckTypeId)?.[es ? "nameEs" : "name"] || "—"}/><Fact label={es ? "Programación" : "Scheduling"} value={hasPattern((selected as Vehicle).availabilityPattern) ? (es ? "Patrón configurado · ver Disponibilidad" : "Pattern configured · see Availability") : (es ? "Sin patrón · ver Disponibilidad" : "No pattern set · see Availability")}/></>
                  : <><Fact label={es ? "Teléfono" : "Phone"} value={(selected as Person).phone || "—"}/><Fact label="Email" value={(selected as Person).email || "—"}/><Fact label={es ? "Licencia" : "License"} value={[(selected as Person).licenseClass, (selected as Person).licenseExpiresOn ? `${es ? "vence" : "expires"} ${shortDate((selected as Person).licenseExpiresOn, es)}` : null].filter(Boolean).join(" · ") || "—"}/><Fact label={es ? "Horas semanales" : "Weekly hours"} value={(selected as Person).weeklyHours == null ? (es ? "Sin horas registradas" : "No hours recorded") : JSON.stringify((selected as Person).weeklyHours)}/></>}
              </div>
              {!isFleet && <div className="mt-3 rounded-lg border border-teal-900/10 bg-teal-50/60 p-3"><div className="flex items-center gap-2 text-xs font-semibold text-teal-950"><ShieldCheck className="h-4 w-4"/>{es ? "Cuenta de plataforma" : "Platform account"}</div><p className="mt-1 text-sm">{(selected as Person).linkedAccount ? (selected as Person).linkedAccount?.fullName || (selected as Person).linkedAccount?.email : (es ? "Sin cuenta vinculada" : "No linked account")}</p>{(selected as Person).linkedAccount?.fullName && <p className="text-xs text-muted-foreground">{(selected as Person).linkedAccount?.email || "—"}</p>}<p className="mt-1 text-[11px] text-muted-foreground">{es ? "La cuenta y el rol operativo se gestionan por separado." : "Account access and operational role are managed separately."}</p></div>}
              {!isFleet && (selected as Person).operationalNotes && <p className="mt-3 rounded-lg bg-muted/40 p-3 text-sm leading-relaxed">{(selected as Person).operationalNotes}</p>}
            </div>

            <div className="rounded-xl border bg-card p-4">
              <div className="mb-3 flex items-center justify-between"><div><p className="workspace-kicker">{es ? "DOCUMENTACIÓN" : "DOCUMENTS"}</p><h4 className="mt-1 font-semibold">{es ? "Requisitos del recurso" : "Resource requirements"}</h4></div><Link href={docsHref(selected.id)} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"><FileText className="h-3.5 w-3.5"/>{es ? "Documentos" : "Documents"}<ArrowUpRight className="h-3 w-3"/></Link></div>
              {context.isLoading ? <div className="h-14 animate-pulse rounded-lg bg-muted/50"/> : context.isError ? <RetryPanel es={es} onRetry={() => void context.refetch()}/> : context.data?.documents.available ? context.data.documents.requirements.length ? <div className="space-y-2">{context.data.documents.requirements.map((req) => <div key={req.id} className="flex items-center justify-between gap-3 rounded-lg bg-muted/35 px-3 py-2 text-sm"><span>{es ? req.nameEs : req.nameEn}</span><span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-medium ${req.status === "approved" ? "bg-emerald-100 text-emerald-900" : req.status === "rejected" || req.status === "expired" ? "bg-rose-100 text-rose-900" : "bg-amber-100 text-amber-950"}`}>{statusLabel[req.status]?.[es ? "es" : "en"] || req.status}</span></div>)}</div> : <p className="text-sm text-muted-foreground">{es ? "No hay requisitos de documentos registrados." : "No document requirements are recorded."}</p> : <p className="text-sm text-muted-foreground">{context.data?.documents.message || (es ? "La información de documentos no está disponible." : "Document information is unavailable.")}</p>}
            </div>

            <div className="rounded-xl border bg-card p-4">
              <div className="mb-3"><p className="workspace-kicker">{es ? "HISTORIAL OPERATIVO" : "OPERATIONS HISTORY"}</p><h4 className="mt-1 font-semibold">{es ? "Trabajos y asignaciones" : "Jobs & allocations"}</h4></div>
              {context.isLoading ? <div className="h-14 animate-pulse rounded-lg bg-muted/50"/> : context.isError ? <RetryPanel es={es} onRetry={() => void context.refetch()}/> : context.data?.history.available ? <div className="space-y-3">
                {context.data.history.jobs.length ? <div className="space-y-2">{context.data.history.jobs.map((job) => <Link key={job.id} href={jobsHref(selected.id)} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 hover:bg-muted/40"><span className="min-w-0"><span className="block truncate text-sm font-medium">{es ? "Trabajo" : "Job"} · <span className="font-mono">{job.id}</span></span><span className="text-xs text-muted-foreground">{dateTime(job.startsAt, es, partner.operatingTimezone)} — {dateTime(job.endsAt, es, partner.operatingTimezone)}</span></span><span className="flex items-center gap-2 text-xs">{job.status}<ArrowUpRight className="h-3.5 w-3.5"/></span></Link>)}</div> : <p className="text-sm text-muted-foreground">{es ? "No hay trabajos registrados." : "No jobs recorded."}</p>}
                {context.data.history.allocations.length > 0 && <div className="space-y-2 border-t pt-3">{context.data.history.allocations.map((allocation) => {
                  const relatedId = isFleet ? allocation.crewId : allocation.vehicleId;
                  return <div key={allocation.id} className="rounded-lg bg-muted/35 p-3"><div className="flex items-center gap-2 text-xs font-semibold"><Clock3 className="h-3.5 w-3.5"/>{allocation.kind}{allocation.removedAt && <span className="rounded-full bg-muted px-2 py-0.5 font-normal">{es ? "Retirada" : "Removed"}</span>}</div><p className="mt-1 text-xs text-muted-foreground">{dateTime(allocation.startsAt, es, partner.operatingTimezone)} — {dateTime(allocation.endsAt, es, partner.operatingTimezone)}</p>{relatedId && <Link href={allocationHref(relatedId, isFleet ? "personnel" : "fleet")} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">{isFleet ? <ArrowDownLeft className="h-3.5 w-3.5"/> : <Truck className="h-3.5 w-3.5"/>}{isFleet ? (es ? "Ver personal asignado" : "View assigned crew") : (es ? "Ver vehículo asignado" : "View assigned vehicle")} · <span className="font-mono">{relatedId}</span><ArrowUpRight className="h-3 w-3"/></Link>}</div>;
                })}</div>}
              </div> : <p className="text-sm text-muted-foreground">{context.data?.history.message || (es ? "El historial no está disponible." : "History is unavailable.")}</p>}
            </div>
          </div>}
      </aside>
    </div>
  </section>;
}

function Field({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">{label}{required && <span className="ml-1 text-destructive">*</span>}{children}</label>;
}
function Fact({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-muted/35 px-3 py-2"><p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p><p className="mt-1 break-words text-sm">{value}</p></div>;
}
