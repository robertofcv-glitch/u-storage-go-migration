import { PlatformSelect } from "@/components/ui/platform-select";
import { formatQuantity } from "@shared/numberPresentation";
import { ClockOccurrenceChoice } from "@/components/quote/ClockOccurrenceChoice";
import type { Disambiguation } from "@shared/cityTime";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { toast } from "sonner";
import { CalendarDays, CarFront, Check, ChevronLeft, ChevronRight, Clock3, FileText, Pencil, Plus, RotateCcw, Save, Settings2, ShieldAlert, Truck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { useOperationalSetup } from "@/hooks/useOperationalSetup";
import { OperationalSetupNotice, OperationalResourceError } from "./OperationalSetupNotice";
import { formatDateTime, formatTime, wallClockToUTC } from "@shared/timezone";
import { schedulePatternSchema } from "@shared/vehicleAvailability";

type TruckType = { id: string; name: string; nameEs: string; capacityKg: number; capacityM3?: string | null };
type Pattern = { baseline: "available" | "unavailable"; weekdays: number[]; blockCount: 1 | 2 | 3; closingTime: string; effectiveFrom: string };
type Vehicle = { id: string; name: string; make?: string | null; model?: string | null; registration?: string | null; vehicleType?: string | null; capacity?: string | null; truckTypeId?: string | null; legacyCapacityNeedsReview?: boolean; legacyCapacityNote?: string | null; truckType?: TruckType | null; isActive: boolean; availabilityRevision: number; availabilityPattern: Pattern | null; updatedAt?: string };
type Interval = { startsAt: string; endsAt: string };
type Reservation = { id: string; assignmentId: string; vehicleId: string; startsAt: string; endsAt: string; status: "tentative" | "confirmed" };
type Window = { id: string; vehicleId: string; startsAt: string; endsAt: string; label?: string | null; isAvailable: boolean };
type Effective = { timezone: string; from: string; to: string; vehicles: Array<{ vehicle: Vehicle; intervals: Interval[]; reservations: Reservation[]; windows: Window[] }> };
type Preview = { before: Interval[]; after: Interval[]; commitments: Reservation[]; revision: number };
type PatternDraft = { key: string; epoch: number; scope: string; vehicleId: string; companyId: string; pattern: Pattern; timezone: string; clockOccurrence?: Disambiguation; request: ReturnType<typeof usePartnerRequest> };
type PatternFailure = Error & { status?: number; commitments?: unknown[]; supportReference?: string };

const isoDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const shiftDate = (date: string, amount: number) => { const next = new Date(`${date}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + amount); return next.toISOString().slice(0, 10); };
const weekStart = (date: string) => shiftDate(date, -new Date(`${date}T12:00:00Z`).getUTCDay());
const dateInZone = (value: string, timezone: string) => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(item => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};

export function PartnerFleetManager({ operationsView }: { operationsView?: import("./operationsResourceView").OperationsResourceView } = {}) {
  const dispatchRequest = usePartnerRequest();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const qc = useQueryClient();
  const membership = usePartnerCompany();
  const access = useOperationalSetup(!!operationsView);
  const active = operationsView || membership.active;
  const can = access.can;
  const companyId = active?.company.id || "";
  const accessKey = operationsView ? `${companyId}:${operationsView.scope}` : `${companyId}:${membership.active?.membership.id || ""}:${membership.active?.membership.role || ""}:${[...(membership.active?.permissions || [])].sort().join(",")}`;
  const resourceRead = (resource: string) => operationsView ? `/api/admin/operations/partners/${encodeURIComponent(companyId)}/resources/${resource}` : `/api/partner/dispatch/${resource}`;
  const readKey = (key: string) => operationsView ? ["/api/admin/operations/partners", companyId, operationsView.scope, key] : [key, companyId, accessKey];
  const timezone = active?.company.operatingTimezone || "America/Mexico_City";
  const [clockOccurrence, setClockOccurrence] = useState<Disambiguation | undefined>();
  const localStamp = (date: string, time: string, zone: string) => wallClockToUTC(`${date}T${time}`, zone, clockOccurrence).toISOString();
  // Today/highlights follow the company, not the browser's current timezone.
  const isoDate = (instant: Date) => dateInZone(instant.toISOString(), timezone);
  const [tab, setTab] = useState<"fleet" | "availability">("fleet");
  const [selectedId, setSelectedId] = useState("");
  const [date, setDate] = useState(() => isoDate(new Date()));
  const [calendarMode, setCalendarMode] = useState<"week" | "month">("week");
  const [vehicleOpen, setVehicleOpen] = useState(false);
  const [vehicleError, setVehicleError] = useState("");
  const [editing, setEditing] = useState<Vehicle | null>(null);
  const [vehicleForm, setVehicleForm] = useState({ name: "", make: "", model: "", registration: "", truckTypeId: "" });
  const [vehicleFilter, setVehicleFilter] = useState<"all" | "active" | "inactive">("all");
  const [editingWindow, setEditingWindow] = useState<Window | null>(null);
  const [windowOpen, setWindowOpen] = useState(false);
  const [windowForm, setWindowForm] = useState({ date: isoDate(new Date()), endDate: isoDate(new Date()), startsAt: "08:00", endsAt: "17:00", label: "", isAvailable: false });
  const [pattern, setPattern] = useState<Pattern>({ baseline: "unavailable", weekdays: [1, 2, 3, 4, 5], blockCount: 1, closingTime: "17:00", effectiveFrom: isoDate(new Date()) });
  const [previewEvidence, setPreviewEvidence] = useState<{ key: string; result: Preview } | null>(null);
  const setPreview = (_value: null) => setPreviewEvidence(null);
  const draftEpoch = useRef(0);
  const [patternSaved, setPatternSaved] = useState(false);
  const initializedPattern = useRef("");
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [override, setOverride] = useState({ fromDate: isoDate(new Date()), toDate: isoDate(new Date()), blockIndex: "0", isAvailable: true });
  const [confirmOverride, setConfirmOverride] = useState(false);
  const [overrideError, setOverrideError] = useState("");
  const [windowError, setWindowError] = useState("");
  const [patternError, setPatternError] = useState("");
  const [patternIssue, setPatternIssue] = useState<"retry" | "revision" | "permission" | "setup" | "commitments">("retry");
  const [patternSupport, setPatternSupport] = useState("");
  const [monthCursor, setMonthCursor] = useState(() => isoDate(new Date()).slice(0, 7));
  const labels = es ? {
    restoreHelp: "Quitar esta excepción restaura el horario base. Otros bloqueos, cierres y reservas siguen vigentes.",
    fleet: "Flotilla operativa", availability: "Disponibilidad", help: "Vehículos, capacidad oficial y estado de operación.", add: "Agregar vehículo", edit: "Editar vehículo", name: "Nombre o alias", make: "Marca", model: "Modelo", plates: "Placas / registro", type: "Tipo oficial de camión", save: "Guardar", cancel: "Cancelar", active: "Activo", inactive: "Inactivo", documents: "Documentos", setup: "Configuración pendiente", noVehicles: "Todavía no hay vehículos en esta flotilla.", retry: "Reintentar", loadError: "No se pudo cargar la flota.", select: "Elige un vehículo", baseline: "Disponibilidad habitual", normallyAvailable: "Normalmente disponible", normallyUnavailable: "Normalmente no disponible", days: "Días aplicables", blocks: "Bloques por día", closing: "Cierre diario", one: "Un bloque · desde 08:00", two: "Dos bloques · 08:00 y 13:00", three: "Tres bloques · 08:00, 11:30 y 15:00", recommended: "Un bloque suele ser más flexible para vehículos grandes; no limita el tamaño.", preview: "Previsualizar cambios", savePattern: "Guardar patrón", effects: "Alcance del cambio", commitments: "Compromisos existentes", noCommitments: "Sin compromisos en el período de vista previa.", blocked: "Hay compromisos; gestiona primero la asignación desde Operaciones.", previewNeeded: "Previsualiza antes de guardar.", week: "Semana", month: "Mes", today: "Hoy", previous: "Anterior", next: "Siguiente", available: "Disponible", unavailable: "Bloqueado", tentative: "Tentativo", confirmed: "Confirmado", override: "Excepción de fecha", addOverride: "Marcar fechas", restore: "Restaurar horario", wholeDay: "Día completo", saveOverride: "Confirmar excepción", scope: "Esta acción aplica", block: "Bloque", day: "Día completo", date: "Fecha", chooseDate: "Selecciona un día para revisar sus intervalos.", activeOnly: "Vehículos activos", openDocs: "Abrir documentos", allDays: "Todos los días", saveError: "No se guardó. Tu configuración sigue disponible para reintentar.", conflict: "El horario cambió en otra sesión. Actualiza la vista previa antes de guardar.",
  } : {
    restoreHelp: "Removing this exception restores the baseline. Other blocks, company closures and reservations still apply.",
    fleet: "Operating fleet", availability: "Availability", help: "Vehicles, official capacity and operating status.", add: "Add vehicle", edit: "Edit vehicle", name: "Name or alias", make: "Make", model: "Model", plates: "Registration", type: "Official truck type", save: "Save", cancel: "Cancel", active: "Active", inactive: "Inactive", documents: "Documents", setup: "Setup needed", noVehicles: "There are no vehicles in this fleet yet.", retry: "Retry", loadError: "Fleet could not be loaded.", select: "Choose a vehicle", baseline: "Usual availability", normallyAvailable: "Normally available", normallyUnavailable: "Normally unavailable", days: "Applicable weekdays", blocks: "Daily blocks", closing: "Daily closing time", one: "One block · from 08:00", two: "Two blocks · 08:00 and 13:00", three: "Three blocks · 08:00, 11:30 and 15:00", recommended: "One block is often more flexible for larger vehicles; vehicle size is not restricted.", preview: "Preview changes", savePattern: "Save pattern", effects: "Change scope", commitments: "Existing commitments", noCommitments: "No commitments in the preview period.", blocked: "Commitments exist; manage the assignment first in Operations.", previewNeeded: "Preview changes before saving.", week: "Week", month: "Month", today: "Today", previous: "Previous", next: "Next", available: "Available", unavailable: "Blocked", tentative: "Tentative", confirmed: "Confirmed", override: "Date exception", addOverride: "Mark dates", restore: "Restore schedule", wholeDay: "Whole day", saveOverride: "Confirm exception", scope: "This change applies to", block: "Block", day: "Whole day", date: "Date", chooseDate: "Select a day to review its intervals.", activeOnly: "Active vehicles", openDocs: "Open documents", allDays: "All days", saveError: "Could not save. Your configuration is still available to retry.", conflict: "The schedule changed in another session. Refresh the preview before saving.",
  };
  const restoreHelp = es
    ? "Al quitar una ventana se restaura la regla habitual; las excepciones negativas y reglas heredadas pueden seguir teniendo prioridad."
    : "Removing a window restores the regular rule; negative exceptions and legacy rules may still take precedence.";
  const fleet = useQuery({ queryKey: readKey("partner-fleet"), enabled: !!companyId && access.canRead, retry: false, queryFn: ({ signal }) => dispatchRequest<Vehicle[]>(resourceRead("fleet"), { signal }) });
  const truckTypes = useQuery({ queryKey: readKey("partner-truck-types"), enabled: !!companyId && access.canRead, retry: false, queryFn: ({ signal }) => dispatchRequest<TruckType[]>(resourceRead("truck-types"), { signal }) });
  const canMutate = can("fleet:manage") && fleet.isSuccess && truckTypes.isSuccess;
  const fleetEditable = canMutate;
  const selected = fleet.data?.find(v => v.id === selectedId) || fleet.data?.[0];
  const committedPattern: Pattern = selected?.availabilityPattern || { baseline: "unavailable", weekdays: [1, 2, 3, 4, 5], blockCount: 1, closingTime: "17:00", effectiveFrom: date };
  const patternDirty = !!selected && JSON.stringify({ ...pattern, weekdays: [...pattern.weekdays].sort() }) !== JSON.stringify(selected.availabilityPattern ? { ...selected.availabilityPattern, weekdays: [...selected.availabilityPattern.weekdays].sort() } : { baseline: "unavailable", weekdays: [1, 2, 3, 4, 5], blockCount: 1, closingTime: "17:00", effectiveFrom: pattern.effectiveFrom });
  const visibleVehicles = (fleet.data || []).filter(v => vehicleFilter === "all" || (vehicleFilter === "active" ? v.isActive : !v.isActive));
  const start = weekStart(date);
  const calendarStart = calendarMode === "week" ? start : shiftDate(`${monthCursor}-01`, -new Date(Number(monthCursor.slice(0, 4)), Number(monthCursor.slice(5, 7)) - 1, 1, 12).getDay());
  const calendarEnd = calendarMode === "week" ? shiftDate(start, 7) : shiftDate(calendarStart, 42);
  const from = localStamp(calendarStart, "00:00", timezone);
  const to = localStamp(calendarEnd, "00:00", timezone);
  const effective = useQuery({ queryKey: [...readKey("partner-effective-availability"), from, to], enabled: !!companyId && access.canRead && tab === "availability", retry: false, queryFn: ({ signal }) => dispatchRequest<Effective>(`${resourceRead("effective-availability")}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { signal }) });
  const canAvailability = can("availability:manage") && fleet.isSuccess && effective.isSuccess;
  const editorScope = `${accessKey}:${access.operationallyActive}:${access.approved}`;
  const draftKey = JSON.stringify([editorScope, selected?.id, selected?.availabilityRevision, pattern, timezone, clockOccurrence]);
  const currentDraft = useRef(draftKey);
  currentDraft.current = draftKey;
  // Read refetches may temporarily remove the fleet row. They retire successful
  // previews, but must not erase a failed attempt's explanation or draft edits.
  const editorDraftKey = JSON.stringify([editorScope, selectedId || selected?.id, pattern, timezone, clockOccurrence]);
  const currentEditorDraft = useRef(editorDraftKey);
  if (currentEditorDraft.current !== editorDraftKey) { currentEditorDraft.current = editorDraftKey; draftEpoch.current++; }
  const preview = previewEvidence?.key === draftKey ? previewEvidence.result : null;
  const patternFailure = (error: PatternFailure) => {
    setPatternError(error.message || labels.saveError);
    setPatternIssue(error.commitments?.length ? "commitments" : error.status === 409 ? "revision"
      : error.status === 401 || error.status === 403 ? "permission" : error.status === 503 ? "setup" : "retry");
    setPatternSupport(error.supportReference || "");
  };
  const editPattern = (next: Pattern) => {
    draftEpoch.current++;
    setPattern(next); setPreview(null); setPatternError(""); setPatternSaved(false);
  };
  const capturePatternDraft = (): PatternDraft => ({ key: draftKey, epoch: draftEpoch.current, scope: editorScope, vehicleId: selected?.id || "", companyId, pattern: structuredClone(pattern), timezone, clockOccurrence, request: dispatchRequest });
  const patternValidation = !schedulePatternSchema.safeParse(pattern).success
    ? (es ? "Selecciona al menos un día, una fecha válida y un cierre posterior al último bloque." : "Choose at least one weekday, a valid date and a closing time after the last block.")
    : pattern.effectiveFrom < isoDate(new Date())
      ? (es ? "La vigencia debe comenzar hoy o después, en la zona horaria de la empresa." : "The effective date must be today or later in the company timezone.") : "";
  const currentScope = useRef(editorScope);
  currentScope.current = editorScope;
  useEffect(() => { currentScope.current = editorScope; return () => { currentScope.current = ""; }; }, [editorScope]);
  const selectedEffective = effective.data?.vehicles.find(row => row.vehicle.id === selected?.id);
  const invalidate = () => {
    for (const key of ["partner-fleet", "partner-effective-availability", "partner-calendar", "partner-availability", "admin-availability-search"]) void qc.invalidateQueries({ queryKey: [key] });
  };
  useEffect(() => {
    setVehicleOpen(false);
    setVehicleError("");
    setOverrideOpen(false);
    setWindowOpen(false);
    setEditingWindow(null);
    setPreview(null);
    setSelectedId("");
    setVehicleForm({ name: "", make: "", model: "", registration: "", truckTypeId: "" });
    setEditing(null);
    setConfirmOverride(false);
    setOverrideError("");
    setWindowError("");
    setPatternError("");
    setClockOccurrence(undefined);
  }, [editorScope]);
  useEffect(() => {
    if (!fleet.data?.length) return;
    if (!selectedId || !fleet.data.some(v => v.id === selectedId)) {
      // Readiness/context refresh retires editor state before the scoped fleet
      // arrives. Restore a deep-linked vehicle only from that company's list,
      // rather than silently editing the first vehicle in a multi-truck fleet.
      const requestedId = new URLSearchParams(window.location.search).get("vehicleId");
      setSelectedId(fleet.data.find(v => v.id === requestedId)?.id || fleet.data[0].id);
    }
  }, [fleet.data, selectedId, companyId]);
  useEffect(() => {
    if (!selected) return;
    const identity = `${companyId}:${selected.id}`;
    if (initializedPattern.current === identity) return;
    initializedPattern.current = identity;
    setPattern(selected.availabilityPattern ? { ...selected.availabilityPattern, weekdays: [...selected.availabilityPattern.weekdays] } : { baseline: "unavailable", weekdays: [1, 2, 3, 4, 5], blockCount: 1, closingTime: "17:00", effectiveFrom: date });
    setPreview(null);
    setPatternError("");
    setPatternSaved(false);
  }, [selected?.id, companyId]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const nextTab = params.get("tab");
    if (nextTab === "availability") setTab("availability");
    const vehicleId = params.get("vehicleId");
    if (vehicleId) setSelectedId(vehicleId);
    const queryDate = params.get("date");
    if (queryDate && /^\d{4}-\d{2}-\d{2}$/.test(queryDate)) { setDate(queryDate); setMonthCursor(queryDate.slice(0, 7)); }
    const handlePop = () => {
      const query = new URLSearchParams(window.location.search);
      setTab(query.get("tab") === "availability" ? "availability" : "fleet");
      if (query.get("vehicleId")) setSelectedId(query.get("vehicleId") || "");
      if (query.get("date")) { setDate(query.get("date") || ""); setMonthCursor((query.get("date") || "").slice(0, 7)); }
    };
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);
  const updateUrl = (nextTab: "fleet" | "availability", vehicleId = selected?.id, nextDate = date) => {
    const query = new URLSearchParams(window.location.search);
    if (nextTab === "availability") query.set("tab", "availability"); else query.delete("tab");
    if (vehicleId) query.set("vehicleId", vehicleId);
    if (nextTab === "availability") query.set("date", nextDate);
    const suffix = query.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${suffix ? `?${suffix}` : ""}`);
    setTab(nextTab);
    setMonthCursor(nextDate.slice(0, 7));
  };
  const vehicleMutation = useMutation({
    mutationFn: () => dispatchRequest(`/api/partner/dispatch/fleet${editing ? `/${editing.id}` : ""}`, { method: editing ? "PATCH" : "POST", body: JSON.stringify({ ...vehicleForm, truckTypeId: vehicleForm.truckTypeId || null, expectedUpdatedAt: editing?.updatedAt, expectedCompanyId: companyId }) }),
    onMutate: () => { setVehicleError(""); return editorScope; },
    onSuccess: (_, __, scope) => { if (scope !== currentScope.current) return; invalidate(); setVehicleOpen(false); toast.success(labels.save); }, onError: (e: Error, _, scope) => { if (scope === currentScope.current) { setVehicleError(e.message || labels.saveError); toast.error(e.message || labels.saveError); } },
  });
  const toggleVehicle = useMutation({
    mutationFn: (v: Vehicle) => dispatchRequest(`/api/partner/dispatch/fleet/${v.id}`, { method: v.isActive ? "DELETE" : "PATCH", body: JSON.stringify({ ...(v.isActive ? {} : { isActive: true }), expectedUpdatedAt: v.updatedAt, expectedCompanyId: companyId }) }),
    onMutate: () => editorScope,
    onSuccess: (_, __, scope) => { if (scope === currentScope.current) invalidate(); }, onError: (e: Error, _, scope) => { if (scope === currentScope.current) toast.error(e.message); },
  });
  const previewMutation = useMutation({
    mutationFn: (draft: PatternDraft) => {
      const fromDate = draft.pattern.effectiveFrom;
      const boundary = (date: string) => wallClockToUTC(`${date}T00:00`, draft.timezone, draft.clockOccurrence).toISOString();
      return draft.request<Preview>(`/api/partner/dispatch/fleet/${draft.vehicleId}/schedule/preview`, { method: "POST", body: JSON.stringify({ pattern: draft.pattern, from: boundary(fromDate), to: boundary(shiftDate(fromDate, 31)), expectedCompanyId: draft.companyId }) });
    },
    onMutate: () => { setPreview(null); setPatternError(""); },
    onSuccess: (result, draft) => {
      if (draft.scope !== currentScope.current || draft.key !== currentDraft.current || draft.epoch !== draftEpoch.current) return;
      // A fresh preview is the explicit recovery for a stale server revision.
      qc.setQueryData<Vehicle[]>(readKey("partner-fleet"), rows => rows?.map(v => v.id === draft.vehicleId ? { ...v, availabilityRevision: result.revision } : v));
      const key = JSON.stringify([draft.scope, draft.vehicleId, result.revision, draft.pattern, draft.timezone, draft.clockOccurrence]);
      setPreviewEvidence({ key, result });
    },
    onError: (e: PatternFailure, draft) => { if (draft.scope === currentScope.current && draft.epoch === draftEpoch.current) patternFailure(e); },
  });
  const patternMutation = useMutation({
    mutationFn: (draft: PatternDraft & { preview: Preview }) => {
      if (draft.key !== currentDraft.current || draft.epoch !== draftEpoch.current) throw new Error(labels.previewNeeded);
      if (draft.preview.commitments.length) throw new Error(labels.blocked);
      return draft.request<Vehicle>(`/api/partner/dispatch/fleet/${draft.vehicleId}/schedule`, { method: "PUT", body: JSON.stringify({ pattern: draft.pattern, expectedRevision: draft.preview.revision, confirmed: true, expectedCompanyId: draft.companyId }) });
    },
    onMutate: () => { setPatternError(""); },
    onSuccess: (updated, draft) => {
      if (draft.scope !== currentScope.current) return;
      const stillCurrent = draft.key === currentDraft.current && draft.epoch === draftEpoch.current;
      qc.setQueryData<Vehicle[]>(readKey("partner-fleet"), rows => rows?.map(v => v.id === updated.id ? updated : v));
      invalidate();
      if (!stillCurrent) return;
      setPreview(null); setPatternError(""); setPatternSaved(true);
      if (updated.availabilityPattern) { setPattern(updated.availabilityPattern); setDate(updated.availabilityPattern.effectiveFrom); updateUrl("availability", updated.id, updated.availabilityPattern.effectiveFrom); }
      toast.success(labels.save);
    },
    onError: (e: PatternFailure, draft) => { if (draft.scope !== currentScope.current || draft.epoch !== draftEpoch.current) return; setPreview(null); patternFailure(e); },
  });
  const overrideMutation = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error(labels.select);
      const inclusiveDays = Math.floor((Date.parse(`${override.toDate}T12:00:00Z`) - Date.parse(`${override.fromDate}T12:00:00Z`)) / 86400000) + 1;
      if (inclusiveDays < 1 || inclusiveDays > 62) throw new Error(es ? "El rango no puede superar 62 días." : "The date range cannot exceed 62 days.");
      const blockIndex = override.blockIndex === "all" ? null : Number(override.blockIndex);
      return dispatchRequest<{ success: true }>(`/api/partner/dispatch/fleet/${selected.id}/overrides`, { method: "POST", body: JSON.stringify({ fromDate: override.fromDate, toDate: override.toDate, blockIndex, isAvailable: override.isAvailable, expectedRevision: selected.availabilityRevision, confirmed: true, expectedCompanyId: companyId }) });
    },
    onMutate: () => editorScope,
    onSuccess: (_, __, scope) => { if (scope !== currentScope.current) return; invalidate(); setOverrideOpen(false); setConfirmOverride(false); setOverrideError(""); toast.success(labels.save); },
    onError: (e: Error & { status?: number }, _, scope) => { if (scope !== currentScope.current) return; const message = e.message || labels.saveError; setOverrideError(message); toast.error(message); },
  });
  const updateWindowMutation = useMutation({
    mutationFn: () => {
      if (!editingWindow) throw new Error(es ? "Selecciona una excepción." : "Choose an availability window.");
      const startsAt = localStamp(windowForm.date, windowForm.startsAt, timezone);
      const endsAt = localStamp(windowForm.endDate, windowForm.endsAt, timezone);
      if (startsAt >= endsAt) throw new Error(es ? "Revisa el rango horario." : "Check the time range.");
      return dispatchRequest(`/api/partner/dispatch/availability/${editingWindow.id}`, { method: "PATCH", body: JSON.stringify({ startsAt, endsAt, label: windowForm.label, isAvailable: windowForm.isAvailable, expectedCompanyId: companyId }) });
    },
    onMutate: () => editorScope,
    onSuccess: (_, __, scope) => { if (scope !== currentScope.current) return; invalidate(); setWindowOpen(false); setEditingWindow(null); setWindowError(""); toast.success(labels.save); },
    onError: (e: Error & { status?: number }, _, scope) => { if (scope !== currentScope.current) return; const message = e.message || labels.saveError; setWindowError(message); toast.error(message); },
  });
  const deleteWindowMutation = useMutation({
    mutationFn: (id: string) => dispatchRequest(`/api/partner/dispatch/availability/${id}`, { method: "DELETE", body: JSON.stringify({ expectedCompanyId: companyId }) }),
    onMutate: () => editorScope,
    onSuccess: (_, __, scope) => { if (scope === currentScope.current) invalidate(); },
    onError: (e: Error & { status?: number }, _, scope) => { if (scope !== currentScope.current) return; const message = e.message || labels.saveError; setWindowError(message); toast.error(message); },
  });
  const openVehicle = (v?: Vehicle) => {
    setVehicleError("");
    setEditing(v || null);
    setVehicleForm(v ? { name: v.name, make: v.make || "", model: v.model || "", registration: v.registration || "", truckTypeId: v.truckTypeId || "" } : { name: "", make: "", model: "", registration: "", truckTypeId: truckTypes.data?.[0]?.id || "" });
    setVehicleOpen(true);
  };
  const openExistingWindow = (w: Window) => {
    setWindowError("");
    setEditingWindow(w);
    setWindowForm({ date: dateInZone(w.startsAt, timezone), endDate: dateInZone(w.endsAt, timezone), startsAt: formatTime(w.startsAt, { timezone }), endsAt: formatTime(w.endsAt, { timezone }), label: w.label || "", isAvailable: w.isAvailable });
    setWindowOpen(true);
  };
  const weekdays = es ? ["D", "L", "M", "X", "J", "V", "S"] : ["S", "M", "T", "W", "T", "F", "S"];
  const blockRanges = (count: number, closing: string) => {
    const starts = count === 1 ? ["08:00"] : count === 2 ? ["08:00", "13:00"] : ["08:00", "11:30", "15:00"];
    return starts.map((s, i) => ({ startsAt: s, endsAt: starts[i + 1] || closing }));
  };
  const days = calendarMode === "week" ? Array.from({ length: 7 }, (_, i) => shiftDate(start, i)) : (() => {
    const [y, m] = monthCursor.split("-").map(Number);
    const first = `${monthCursor}-01`;
    const leading = new Date(y, m - 1, 1, 12).getDay();
    const count = new Date(y, m, 0).getDate();
    return Array.from({ length: Math.ceil((leading + count) / 7) * 7 }, (_, i) => shiftDate(first, i - leading));
  })();
  const rowsForDay = (day: string) => selectedEffective?.windows.filter(w => dateInZone(w.startsAt, timezone) === day) || [];
  const dayBlocks = (day: string) => {
    const ranges = blockRanges(committedPattern.blockCount, committedPattern.closingTime);
    return ranges.map((range, index) => {
      const blockStart = localStamp(day, range.startsAt, timezone);
      const blockEnd = localStamp(day, range.endsAt, timezone);
      const available = Boolean(selected?.isActive) && (selectedEffective?.intervals.some(item => new Date(item.startsAt) < new Date(blockEnd) && new Date(item.endsAt) > new Date(blockStart)) || false);
      const reservation = selectedEffective?.reservations.find(item => new Date(item.startsAt) < new Date(blockEnd) && new Date(item.endsAt) > new Date(blockStart));
      const partial = selectedEffective?.intervals.some(item => new Date(item.startsAt) < new Date(blockEnd) && new Date(item.endsAt) > new Date(blockStart) && (new Date(item.startsAt) > new Date(blockStart) || new Date(item.endsAt) < new Date(blockEnd))) || false;
      return { ...range, index, available, reservation, partial, windows: rowsForDay(day).filter(w => new Date(w.startsAt) < new Date(blockEnd) && new Date(w.endsAt) > new Date(blockStart)) };
    });
  };
  const chosenWeekdays = pattern.weekdays;
  const dateLabel = (d: string, options?: Intl.DateTimeFormatOptions) => {
    const [y, m, day] = d.split("-").map(Number);
    return new Intl.DateTimeFormat(es ? "es-MX" : "en-US", options || { weekday: "short", day: "numeric", month: "short" }).format(new Date(y, m - 1, day, 12));
  };
  const openBlockEditor = (day: string, index: number, currentlyAvailable: boolean) => {
    if (!canAvailability) return;
    setOverride({ fromDate: day, toDate: day, blockIndex: String(index), isAvailable: !currentlyAvailable });
    setConfirmOverride(false);
    setOverrideError("");
    setOverrideOpen(true);
  };

  const notice = <OperationalSetupNotice access={access} destination="fleet" />;
  if (!access.canRead) return notice;
  if (fleet.isLoading) return <div className="space-y-5">{notice}<div role="status" aria-label={es ? "Cargando flota" : "Loading fleet"} className="h-56 animate-pulse rounded-2xl bg-muted" /></div>;
  if (fleet.isError) return <div className="space-y-5">{notice}<OperationalResourceError error={fleet.error} retry={() => void fleet.refetch()} /></div>;

  return <div className="w-full min-w-0 max-w-full space-y-5 [overflow-wrap:anywhere] [&_*]:min-w-0 [&_select]:max-w-full [&_input]:max-w-full [&_button]:whitespace-normal">
    {notice}
    {truckTypes.isError && <OperationalResourceError error={truckTypes.error} retry={() => void truckTypes.refetch()} />}
    {!fleetEditable && !operationsView && <Button disabled>{labels.add}</Button>}
    {tab === "availability" && !canAvailability && !operationsView && <div role="status" className="space-y-2 rounded-xl border p-3 text-sm"><p>{!access.hasRole("availability:manage") ? (es ? "Tu rol no permite modificar disponibilidad. Solicita acceso al propietario de la empresa." : "Your role cannot change availability. Ask the company owner for access.") : (es ? "Para modificar disponibilidad se deben verificar los requisitos de empresa y cargar el calendario. Reintenta la consulta o actualiza los requisitos." : "Company requirements and the calendar must be verified before changing availability. Retry loading or refresh requirements.")}</p><Button variant="outline" onClick={() => { void access.retry(); void effective.refetch(); }}>{labels.retry}</Button></div>}
    {canAvailability && <ClockOccurrenceChoice value={clockOccurrence} onChange={setClockOccurrence} es={es} />}
    <header className="relative overflow-hidden rounded-2xl bg-[#382443] px-5 py-6 text-white shadow-sm sm:px-7">
      <div className="absolute -right-10 -top-16 h-56 w-56 rounded-full border-[32px] border-white/5" /><div className="relative flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div><p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#ffb26e]">U-Storage Go · Dispatch desk</p><h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{tab === "fleet" ? labels.fleet : labels.availability}</h2><p className="mt-1 max-w-xl text-sm text-white/70">{labels.help} <span className="text-white/50">· {timezone}</span></p></div>
        <div className="flex rounded-xl bg-white/10 p-1" role="tablist"><button type="button" role="tab" aria-selected={tab === "fleet"} onClick={() => { if (!patternDirty || window.confirm(es ? "¿Descartar el patrón sin guardar?" : "Discard the unsaved schedule pattern?")) updateUrl("fleet"); }} className={`rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${tab === "fleet" ? "bg-[#f4a261] text-[#32213d]" : "text-white/80 hover:bg-white/10"}`}><Truck className="mr-2 inline h-4 w-4" />{labels.fleet}</button><button type="button" role="tab" aria-selected={tab === "availability"} onClick={() => { if (!patternDirty || window.confirm(es ? "¿Descartar el patrón sin guardar?" : "Discard the unsaved schedule pattern?")) updateUrl("availability"); }} className={`rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${tab === "availability" ? "bg-[#f4a261] text-[#32213d]" : "text-white/80 hover:bg-white/10"}`}><CalendarDays className="mr-2 inline h-4 w-4" />{labels.availability}</button></div>
      </div>
    </header>
    {tab === "fleet" ? <section className="space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><p className="text-sm font-medium text-[var(--usg-ink)]">{fleet.data?.length || 0} {es ? "unidades registradas" : "registered vehicles"}</p><p className="text-xs text-muted-foreground">{es ? "La capacidad proviene del catálogo oficial." : "Capacity comes from the official catalogue."}</p></div><div className="flex flex-wrap gap-2"><Label className="sr-only" htmlFor="fleet-status-filter">{es ? "Estado de flotilla" : "Fleet status"}</Label><PlatformSelect id="fleet-status-filter" className="h-10 rounded-md border bg-background px-3 text-sm" value={vehicleFilter} onChange={e => setVehicleFilter(e.target.value as typeof vehicleFilter)}><option value="all">{es ? "Todos los vehículos" : "All vehicles"}</option><option value="active">{es ? "Activos" : "Active"}</option><option value="inactive">{es ? "Inactivos" : "Inactive"}</option></PlatformSelect>{canMutate && <Button onClick={() => openVehicle()} className="bg-[#ef7521] hover:bg-[#d96314]"><Plus className="mr-2 h-4 w-4" />{labels.add}</Button>}</div></div>
      {!fleet.data?.length ? <Card className="border-dashed"><CardContent className="flex flex-col items-center py-14 text-center"><CarFront className="h-10 w-10 text-[#9a789f]" /><h3 className="mt-3 font-semibold">{labels.noVehicles}</h3>{canMutate && <Button className="mt-4" variant="outline" onClick={() => openVehicle()}><Plus className="mr-2 h-4 w-4" />{labels.add}</Button>}</CardContent></Card> : !visibleVehicles.length ? <Card className="border-dashed"><CardContent className="py-12 text-center text-sm text-muted-foreground">{es ? "No hay vehículos en este estado." : "No vehicles match this status."}</CardContent></Card> :
        <div className="grid gap-3 xl:grid-cols-2">{visibleVehicles.map(v => {
          const type = v.truckType || truckTypes.data?.find(t => t.id === v.truckTypeId);
          const makeModel = [v.make, v.model].filter(Boolean).join(" ");
          return <Card key={v.id} className="overflow-hidden border-[#e9dfeb] transition-shadow hover:shadow-md"><CardContent className="p-0"><div className="flex gap-4 p-4 sm:p-5"><div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#f8ece3] text-[#9b4e18]"><Truck className="h-6 w-6" /></div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h3 className="truncate font-semibold text-[#382443]">{v.name}</h3><p className="mt-0.5 text-sm text-muted-foreground">{makeModel || (es ? "Marca y modelo sin registrar" : "Make and model not recorded")} · {v.registration || "—"}</p></div><Badge variant="outline" className={v.isActive ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-stone-300 text-stone-600"}>{v.isActive ? labels.active : labels.inactive}</Badge></div><p className="mt-3 text-sm font-medium">{type ? `${es ? type.nameEs : type.name} · ${formatQuantity(type.capacityKg, es ? "es" : "en")} kg${type.capacityM3 != null ? ` · ${formatQuantity(type.capacityM3, es ? "es" : "en")} m³` : ""}` : (es ? "Tipo oficial pendiente" : "Official type needed")}</p>{v.legacyCapacityNeedsReview && <Badge variant="outline" className="mt-2 border-amber-300 text-amber-800">{es ? "Revisión manual requerida" : "Manual review required"}</Badge>}
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-3">
              <Button size="sm" variant="outline" onClick={() => { setSelectedId(v.id); setDate(date); updateUrl("availability", v.id, date); }}><CalendarDays className="mr-1.5 h-4 w-4" />{labels.availability}</Button>
              <Link href={`/mover/dashboard/documents?vehicleId=${encodeURIComponent(v.id)}`} className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-3 text-sm font-medium hover:bg-accent"><FileText className="mr-1.5 h-4 w-4" />{labels.documents}</Link>
              {canMutate && <Button size="sm" variant="ghost" onClick={() => openVehicle(v)}><Pencil className="mr-1.5 h-4 w-4" />{labels.edit}</Button>}
              {canMutate && <Button size="sm" variant="ghost" disabled={toggleVehicle.isPending} onClick={() => toggleVehicle.mutate(v)}>{v.isActive ? (es ? "Desactivar" : "Deactivate") : (es ? "Activar" : "Activate")}</Button>}
            </div>
          </div></div></CardContent></Card>;
        })}</div>}
    </section> : <section className="space-y-4">
      {!fleet.data?.length ? <Card><CardContent className="py-12 text-center text-muted-foreground">{labels.noVehicles}</CardContent></Card> : <>
        <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
          <Card className="h-fit border-[#e9dfeb]"><CardHeader className="pb-3"><CardTitle className="text-base">{labels.select}</CardTitle></CardHeader><CardContent className="space-y-2">
            <PlatformSelect aria-label={labels.select} className="h-10 w-full rounded-lg border bg-background px-3 text-sm" value={selected?.id || ""} onChange={e => { if (patternDirty && !window.confirm(es ? "¿Descartar el patrón sin guardar?" : "Discard the unsaved schedule pattern?")) return; setSelectedId(e.target.value); setPreview(null); updateUrl("availability", e.target.value); }}><option value="">{labels.select}</option>{fleet.data.map(v => <option key={v.id} value={v.id}>{v.name}{!v.isActive ? ` · ${labels.inactive}` : ""}</option>)}</PlatformSelect>
            {selected && <div className="rounded-xl bg-[#f7f2f7] p-3"><div className="flex items-center justify-between gap-2"><span className="font-semibold text-[#382443]">{selected.name}</span><Badge variant="outline" className={selected.isActive ? "border-emerald-300 text-emerald-800" : ""}>{selected.isActive ? labels.active : labels.inactive}</Badge></div><p className="mt-1 text-xs text-muted-foreground">{selected.availabilityPattern ? `${selected.availabilityPattern.blockCount} ${es ? "bloques" : "blocks"} · ${selected.availabilityPattern.baseline === "available" ? labels.normallyAvailable : labels.normallyUnavailable}` : labels.setup}</p><Link href={`/mover/dashboard/documents?vehicleId=${encodeURIComponent(selected.id)}`} className="mt-3 inline-flex items-center text-xs font-semibold text-[#9b4e18] hover:underline"><FileText className="mr-1.5 h-3.5 w-3.5" />{labels.openDocs}</Link></div>}
            <p className="pt-2 text-[11px] leading-relaxed text-muted-foreground">{labels.recommended}</p>
          </CardContent></Card>
          <Card className="min-w-0 border-[#e9dfeb]"><CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between"><div><CardTitle className="flex items-center gap-2 text-base"><CalendarDays className="h-4 w-4 text-[#ef7521]" />{calendarMode === "week" ? labels.week : labels.month}</CardTitle><p className="mt-1 text-xs text-muted-foreground">{calendarMode === "week" ? `${dateLabel(start, { month: "long", day: "numeric" })} – ${dateLabel(shiftDate(start, 6), { month: "long", day: "numeric", year: "numeric" })}` : dateLabel(`${monthCursor}-01`, { month: "long", year: "numeric" })}</p></div><div className="flex flex-wrap items-center gap-1"><Button size="sm" variant={calendarMode === "week" ? "secondary" : "outline"} onClick={() => setCalendarMode("week")}>{labels.week}</Button><Button size="sm" variant={calendarMode === "month" ? "secondary" : "outline"} onClick={() => setCalendarMode("month")}>{labels.month}</Button><Button size="icon" variant="outline" aria-label={labels.previous} onClick={() => { if (calendarMode === "week") { const d = shiftDate(date, -7); setDate(d); updateUrl("availability", selected?.id, d); } else { const [y, m] = monthCursor.split("-").map(Number); const d = new Date(y, m - 2, 1, 12); setMonthCursor(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); } }}><ChevronLeft className="h-4 w-4" /></Button><Button size="sm" variant="outline" onClick={() => { const d = isoDate(new Date()); setDate(d); setMonthCursor(d.slice(0, 7)); updateUrl("availability", selected?.id, d); }}>{labels.today}</Button><Button size="icon" variant="outline" aria-label={labels.next} onClick={() => { if (calendarMode === "week") { const d = shiftDate(date, 7); setDate(d); updateUrl("availability", selected?.id, d); } else { const [y, m] = monthCursor.split("-").map(Number); const d = new Date(y, m, 1, 12); setMonthCursor(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); } }}><ChevronRight className="h-4 w-4" /></Button></div></CardHeader>
            <CardContent>
              {effective.isLoading ? <div className="space-y-3" aria-label={es ? "Cargando disponibilidad" : "Loading availability"}>{days.slice(0, 4).map(d => <div key={d} className="h-20 animate-pulse rounded-xl bg-muted" />)}</div> : effective.isError ? <div className="py-10 text-center"><p className="text-sm text-muted-foreground">{es ? "No se pudo cargar la disponibilidad efectiva." : "Effective availability could not be loaded."}</p><Button className="mt-3" variant="outline" onClick={() => void effective.refetch()}>{labels.retry}</Button></div> : <>
                <div className={`${calendarMode === "week" ? "hidden" : "grid"} grid-cols-7 gap-1 md:gap-2`}><div className="col-span-7 grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-muted-foreground">{weekdays.map((w, i) => <span key={i} className="py-1">{w}</span>)}</div>{days.map(day => { const inMonth = day.slice(0, 7) === monthCursor; return <button key={day} type="button" onClick={() => { setDate(day); updateUrl("availability", selected?.id, day); }} className={`min-h-14 min-w-0 rounded-lg border p-1 text-left md:min-h-24 md:p-2 ${day === date ? "border-[#ef7521] bg-[#fff5ec] ring-1 ring-[#ef7521]/30" : "border-[#eee7ef] hover:border-[#bda8c2]"} ${!inMonth ? "opacity-40" : ""}`}><div className="flex items-center justify-between"><span className={`text-xs font-semibold ${day === isoDate(new Date()) ? "text-[#ef7521]" : ""}`}>{Number(day.slice(-2))}</span>{dayBlocks(day).some(b => b.reservation) && <span className="h-1.5 w-1.5 rounded-full bg-[#664c72]" />}</div><div className="mt-1 hidden space-y-1 md:block">{dayBlocks(day).map(block => <div key={block.index} className={`truncate rounded px-1 py-0.5 text-[9px] ${block.reservation ? block.reservation.status === "confirmed" ? "bg-[#664c72] text-white" : "bg-amber-100 text-amber-900" : block.available ? "bg-emerald-100 text-emerald-900" : "bg-stone-100 text-stone-600"}`}>{block.startsAt} {block.reservation ? block.reservation.status : block.available ? labels.available : labels.unavailable}</div>)}</div></button>; })}</div>
                <div className={`${calendarMode === "week" ? "hidden md:grid" : "hidden"} grid-cols-7 gap-2`}>{days.map(day => <button key={day} type="button" onClick={() => { setDate(day); updateUrl("availability", selected?.id, day); }} className={`min-w-0 rounded-xl border p-2 text-left transition-colors ${day === date ? "border-[#ef7521] bg-[#fff5ec] ring-1 ring-[#ef7521]/30" : "border-[#eee7ef] hover:border-[#bda8c2]"}`}><div className="mb-2 flex items-baseline justify-between"><span className="text-[10px] font-bold uppercase text-muted-foreground">{dateLabel(day, { weekday: "short" })}</span><span className={`text-sm font-semibold ${day === isoDate(new Date()) ? "text-[#ef7521]" : ""}`}>{Number(day.slice(-2))}</span></div><div className="space-y-1.5">{dayBlocks(day).map(block => <div key={block.index} className={`rounded-md border px-1.5 py-1 text-[10px] leading-tight ${block.reservation ? block.reservation.status === "confirmed" ? "border-[#664c72] bg-[#664c72] text-white" : "border-amber-300 bg-amber-50 text-amber-900" : block.available ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-stone-200 bg-stone-100 text-stone-600"}`}><span className="block font-semibold">{block.reservation ? block.reservation.status === "confirmed" ? labels.confirmed : labels.tentative : block.partial ? (es ? "Parcial" : "Partial") : block.available ? labels.available : labels.unavailable}</span><span className="opacity-80">{block.startsAt}–{block.endsAt}</span></div>)}</div></button>)}</div>
                <div className="space-y-2 md:hidden">{dayBlocks(date).map(block => <div key={block.index} className="flex items-center justify-between gap-3 rounded-xl border p-3"><div><p className="text-xs font-semibold text-muted-foreground">{dateLabel(date, { weekday: "long", month: "short", day: "numeric" })} · {block.startsAt}–{block.endsAt}</p><p className="mt-1 font-medium">{block.reservation ? block.reservation.status === "confirmed" ? labels.confirmed : labels.tentative : block.partial ? (es ? "Disponibilidad parcial" : "Partially available") : block.available ? labels.available : labels.unavailable}</p></div><span className={`h-2.5 w-2.5 rounded-full ${block.reservation ? block.reservation.status === "confirmed" ? "bg-[#664c72]" : "bg-amber-500" : block.available ? "bg-emerald-500" : "bg-stone-400"}`} /></div>)}</div>
                <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t pt-3 text-[11px] text-muted-foreground"><span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-emerald-500" />{labels.available}</span><span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-stone-400" />{labels.unavailable}</span><span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-amber-500" />{labels.tentative}</span><span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-[#664c72]" />{labels.confirmed}</span></div>
                <div className="mt-4 rounded-xl border border-[#eee7ef] bg-[#fcfafc] p-3"><div className="flex items-center justify-between gap-3"><div><p className="text-sm font-semibold">{dateLabel(date, { weekday: "long", month: "long", day: "numeric" })}</p><p className="text-xs text-muted-foreground">{selectedEffective?.intervals.filter(x => dateInZone(x.startsAt, timezone) === date).length || 0} {es ? "intervalos efectivos" : "effective intervals"}</p></div>{canAvailability && <Button size="sm" variant="outline" onClick={() => { setOverride({ fromDate: date, toDate: date, blockIndex: "all", isAvailable: false }); setOverrideOpen(true); }}><Plus className="mr-1.5 h-4 w-4" />{labels.addOverride}</Button>}</div>
                  {canAvailability && <div className="mt-3 grid gap-2 sm:grid-cols-2">{dayBlocks(date).map(block => <Button key={`edit-${block.index}`} type="button" size="sm" variant="outline" className="justify-start whitespace-normal text-left" onClick={() => openBlockEditor(date, block.index, block.available)}><Pencil className="mr-1.5 h-3.5 w-3.5 shrink-0" />{es ? `Editar bloque ${block.index + 1} · ${block.startsAt}–${block.endsAt}` : `Edit block ${block.index + 1} · ${block.startsAt}–${block.endsAt}`} · {block.partial ? (es ? "parcial" : "partial") : block.available ? labels.available : labels.unavailable}</Button>)}</div>}
                  {selectedEffective?.reservations.filter(r => dateInZone(r.startsAt, timezone) === date).map(r => <div key={r.id} className="mt-2 flex items-center justify-between rounded-lg bg-white p-2 text-xs"><span>{formatDateTime(r.startsAt, { timezone })} – {formatTime(r.endsAt, { timezone })}</span><Badge variant="outline">{r.status === "confirmed" ? labels.confirmed : labels.tentative}</Badge></div>)}
                  {selectedEffective?.windows.filter(w => dateInZone(w.startsAt, timezone) === date).map(w => <div key={w.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-2"><div className="min-w-0"><p className="text-xs font-semibold">{w.label || (es ? "Excepción de disponibilidad" : "Availability override")}</p><p className="text-xs text-muted-foreground">{formatTime(w.startsAt, { timezone })}–{formatTime(w.endsAt, { timezone })} · {w.isAvailable ? labels.available : labels.unavailable}</p></div>{canAvailability && <div className="flex gap-1"><Button size="sm" variant="outline" onClick={() => openExistingWindow(w)}>{es ? "Editar" : "Edit"}</Button><Button size="sm" variant="ghost" disabled={deleteWindowMutation.isPending} onClick={() => { if (window.confirm(labels.restoreHelp)) deleteWindowMutation.mutate(w.id); }}>{es ? "Quitar / restaurar" : "Remove / restore"}</Button></div>}</div>)}
                  {selectedEffective?.windows.some(w => dateInZone(w.startsAt, timezone) === date) && <p className="mt-2 text-xs text-muted-foreground">{es ? "Al quitar una excepción se resuelve de nuevo el patrón base; las ventanas negativas y metadatos heredados pueden conservar prioridad." : "Removing an exception re-evaluates the baseline; negative windows and legacy metadata may still take precedence."}</p>}
                </div>
              </>}</CardContent>
          </Card>
        </div>
        {canAvailability && selected && <Card className="border-[#e9dfeb]"><CardHeader className="flex flex-row items-center gap-2 pb-3"><Settings2 className="h-5 w-5 text-[#824b85]" /><div><CardTitle className="text-base">{es ? "Regla habitual del vehículo" : "Vehicle's usual schedule"}</CardTitle><p className="mt-1 text-xs text-muted-foreground">{es ? "Sin patrón configurado, el vehículo no se considera disponible automáticamente." : "Without a configured pattern, the vehicle is not automatically considered available."}</p></div></CardHeader><CardContent className="space-y-5">
          <fieldset disabled={patternMutation.isPending} className="space-y-5">
          <div className="grid gap-4 md:grid-cols-2"><div className="space-y-2"><Label htmlFor="availability-baseline">{labels.baseline}</Label><PlatformSelect disabled={patternMutation.isPending} id="availability-baseline" className="h-10 w-full rounded-lg border bg-background px-3 text-sm" value={pattern.baseline} onChange={e => editPattern({ ...pattern, baseline: e.target.value as Pattern["baseline"] })}><option value="available">{labels.normallyAvailable}</option><option value="unavailable">{labels.normallyUnavailable}</option></PlatformSelect><p className="text-xs text-muted-foreground">{pattern.baseline === "available" ? (es ? "Los bloques marcados se abren; las excepciones y reservas siguen aplicando." : "Selected blocks open; exceptions and reservations still apply.") : (es ? "El patrón no abre bloques; solo las excepciones positivas explícitas pueden hacerlo." : "The pattern opens no blocks; only explicit positive exceptions can do so.")}</p></div>
            <div className="space-y-2"><Label htmlFor="availability-block-count">{labels.blocks}</Label><PlatformSelect disabled={patternMutation.isPending} id="availability-block-count" className="h-10 w-full rounded-lg border bg-background px-3 text-sm" value={pattern.blockCount} onChange={e => editPattern({ ...pattern, blockCount: Number(e.target.value) as Pattern["blockCount"] })}><option value="1">{labels.one}</option><option value="2">{labels.two}</option><option value="3">{labels.three}</option></PlatformSelect><div className="flex items-center gap-2"><Clock3 className="h-4 w-4 text-[#9a789f]" /><Label htmlFor="closing-time" className="text-xs">{labels.closing}</Label><Input id="closing-time" className="h-8 w-28" type="time" value={pattern.closingTime} onChange={e => editPattern({ ...pattern, closingTime: e.target.value })} /></div></div>
          </div>
          <div><Label>{labels.days}</Label><div className="mt-2 flex flex-wrap gap-2">{weekdays.map((name, index) => <button key={index} type="button" aria-pressed={chosenWeekdays.includes(index)} onClick={() => editPattern({ ...pattern, weekdays: chosenWeekdays.includes(index) ? chosenWeekdays.filter(d => d !== index) : [...chosenWeekdays, index].sort() })} className={`h-9 min-w-10 rounded-lg border px-3 text-sm font-semibold ${chosenWeekdays.includes(index) ? "border-[#78577f] bg-[#78577f] text-white" : "border-[#e4dce6] bg-white text-muted-foreground"}`}>{name}</button>)}</div></div>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end"><div><Label htmlFor="pattern-effective-from">{es ? "Vigente desde" : "Effective from"}</Label><Input id="pattern-effective-from" className="mt-1 max-w-xs" type="date" min={isoDate(new Date())} value={pattern.effectiveFrom} onChange={e => editPattern({ ...pattern, effectiveFrom: e.target.value })} />{patternDirty && <p className="mt-1 text-xs font-semibold text-amber-800">{es ? "Patrón modificado · sin guardar" : "Pattern changed · not saved"}</p>}</div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => previewMutation.mutate(capturePatternDraft())} disabled={previewMutation.isPending || !!patternValidation}><CalendarDays className="mr-1.5 h-4 w-4" />{previewMutation.isPending ? (es ? "Calculando…" : "Calculating…") : labels.preview}</Button><Button aria-describedby="pattern-save-guidance" onClick={() => { if (preview) patternMutation.mutate({ ...capturePatternDraft(), preview }); }} disabled={!preview || !!preview.commitments.length || patternMutation.isPending || !!patternValidation}><Save className="mr-1.5 h-4 w-4" />{labels.savePattern}</Button></div></div>
          </fieldset>
          <p className="text-xs text-muted-foreground">{es ? `Vigente desde ${pattern.effectiveFrom || "—"} en ${timezone}. No abre disponibilidad antes de esa fecha. Se conservan las excepciones, cierres y reservas; el calendario muestra solo lo guardado.` : `Effective from ${pattern.effectiveFrom || "—"} in ${timezone}. No availability opens before that date. Exceptions, closures and reservations are retained; the calendar shows saved availability only.`}</p>
          <p id="pattern-save-guidance" role="status" className="text-sm">{patternValidation || (patternMutation.isPending ? (es ? "Guardando patrón…" : "Saving pattern…") : patternSaved && !patternDirty ? (es ? "Patrón guardado. Calendario actualizado desde su fecha de vigencia." : "Pattern saved. Calendar updated from its effective date.") : previewMutation.isPending ? (es ? "Calculando la vista previa. Guardar estará disponible al terminar." : "Calculating preview. Saving becomes available when it completes.") : !preview ? (es ? 'Para habilitar Guardar patrón, selecciona “Previsualizar cambios”. Si cambias el patrón, vuelve a previsualizar.' : 'To enable Save pattern, select “Preview changes”. Preview again after editing the pattern.') : preview.commitments.length ? labels.blocked : (es ? "Vista previa lista. Revisa el alcance y guarda el patrón." : "Preview ready. Review the change scope and save the pattern."))}</p>
          {preview && <div className="rounded-xl border border-[#dfd3e1] bg-[#faf7fb] p-4"><div className="flex items-center gap-2 font-semibold"><Check className="h-4 w-4 text-emerald-700" />{labels.effects}</div><p className="mt-1 text-xs text-muted-foreground">{es ? `Vista desde ${pattern.effectiveFrom} por 30 días; las franjas previas se comparan con el patrón propuesto.` : `Preview from ${pattern.effectiveFrom} for 30 days; existing intervals are compared with the proposed pattern.`}</p><div className="mt-3 grid gap-3 sm:grid-cols-2"><div className="rounded-lg bg-white p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{es ? "Antes" : "Before"} · {preview.before.length}</p><p className="mt-1 text-xs">{preview.before.slice(0, 3).map(i => `${formatDateTime(i.startsAt, { timezone })}–${formatTime(i.endsAt, { timezone })}`).join(" · ") || "—"}</p></div><div className="rounded-lg bg-white p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{es ? "Después" : "After"} · {preview.after.length}</p><p className="mt-1 text-xs">{preview.after.slice(0, 3).map(i => `${formatDateTime(i.startsAt, { timezone })}–${formatTime(i.endsAt, { timezone })}`).join(" · ") || "—"}</p></div></div><div className="mt-3 border-t pt-3"><p className="text-xs font-semibold">{labels.commitments} · {preview.commitments.length}</p>{preview.commitments.length ? <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-rose-800">{labels.blocked}</p><Link href="/mover/dashboard/calendar?tab=services" className="text-xs font-semibold text-[#824b85] underline">{es ? "Ir a operaciones" : "Go to operations"}</Link></div> : <p className="mt-1 text-xs text-muted-foreground">{labels.noCommitments}</p>}</div></div>}
          {patternError && <div role="alert" className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900"><p>{patternError}</p><p>{patternIssue === "permission" ? (es ? "Tus cambios siguen aquí. Solicita acceso al propietario de la empresa y vuelve a previsualizar." : "Your edits are retained. Ask the company owner for access, then preview again.") : patternIssue === "setup" ? (es ? "Tus cambios siguen aquí. Solicita ayuda al equipo técnico para verificar la preparación de la base de datos y vuelve a previsualizar. Guardar el perfil no corrige este fallo." : "Your edits are retained. Ask the technical team to verify database prerequisites, then preview again. Saving the profile does not fix this failure.") : patternIssue === "revision" ? labels.conflict : patternIssue === "commitments" ? labels.blocked : (es ? "Tus cambios siguen aquí. Corrige los datos si corresponde y selecciona Previsualizar cambios para reintentar." : "Your edits are retained. Correct the inputs if needed and select Preview changes to retry.")}</p>{patternIssue === "commitments" && <Link href="/mover/dashboard/calendar?tab=services" className="font-semibold underline">{es ? "Ir a operaciones" : "Go to operations"}</Link>}{patternSupport && /^[0-9a-f-]{36}$/i.test(patternSupport) && <p>{es ? "Referencia de soporte" : "Support reference"}: {patternSupport}</p>}</div>}
          {selected.availabilityPattern && <Button variant="ghost" size="sm" onClick={() => { setPattern({ ...selected.availabilityPattern!, weekdays: [...selected.availabilityPattern!.weekdays] }); setPreview(null); setPatternError(""); }}><RotateCcw className="mr-1.5 h-4 w-4" />{es ? "Descartar cambios" : "Discard changes"}</Button>}
        </CardContent></Card>}
      </>}
    </section>}
    <Dialog open={vehicleOpen} onOpenChange={setVehicleOpen}><DialogContent>
      <DialogHeader><DialogTitle>{editing ? labels.edit : labels.add}</DialogTitle></DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        <Label className="sm:col-span-2">{labels.name}<Input autoFocus value={vehicleForm.name} onChange={e => setVehicleForm({ ...vehicleForm, name: e.target.value })} /></Label>
        <Label>{labels.make}<Input value={vehicleForm.make} onChange={e => setVehicleForm({ ...vehicleForm, make: e.target.value })} /></Label>
        <Label>{labels.model}<Input value={vehicleForm.model} onChange={e => setVehicleForm({ ...vehicleForm, model: e.target.value })} /></Label>
        <Label className="sm:col-span-2">{labels.plates}<Input value={vehicleForm.registration} onChange={e => setVehicleForm({ ...vehicleForm, registration: e.target.value })} /></Label>
        <Label className="sm:col-span-2">{labels.type}<PlatformSelect className="mt-1 h-10 w-full rounded-lg border bg-background px-3" value={vehicleForm.truckTypeId} onChange={e => setVehicleForm({ ...vehicleForm, truckTypeId: e.target.value })}><option value="">{es ? "Selecciona un tipo" : "Select a type"}</option>{truckTypes.data?.map(type => <option key={type.id} value={type.id}>{es ? type.nameEs : type.name} · {formatQuantity(type.capacityKg, es ? "es" : "en")} kg{type.capacityM3 != null ? ` · ${formatQuantity(type.capacityM3, es ? "es" : "en")} m³` : ""}</option>)}</PlatformSelect></Label>
      </div>
      {vehicleError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{vehicleError}</p>}
      <DialogFooter><Button variant="outline" onClick={() => setVehicleOpen(false)}>{labels.cancel}</Button><Button disabled={!vehicleForm.name.trim() || !vehicleForm.truckTypeId || !canMutate || vehicleMutation.isPending} onClick={() => vehicleMutation.mutate()}>{labels.save}</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={overrideOpen} onOpenChange={open => { setOverrideOpen(open); if (!open) setConfirmOverride(false); }}><DialogContent><DialogHeader><DialogTitle>{labels.override}</DialogTitle></DialogHeader><div className="grid gap-3 sm:grid-cols-2"><Label>{es ? "Desde" : "From"}<Input type="date" value={override.fromDate} onChange={e => setOverride({ ...override, fromDate: e.target.value, toDate: e.target.value > override.toDate ? e.target.value : override.toDate })} /></Label><Label>{es ? "Hasta · inclusive" : "Through · inclusive"}<Input type="date" value={override.toDate} min={override.fromDate} onChange={e => setOverride({ ...override, toDate: e.target.value })} /></Label><Label className="sm:col-span-2">{labels.block}<PlatformSelect className="mt-1 h-10 w-full rounded-lg border bg-background px-3" value={override.blockIndex} onChange={e => setOverride({ ...override, blockIndex: e.target.value })}><option value="all">{labels.wholeDay}</option>{blockRanges(committedPattern.blockCount, committedPattern.closingTime).map((b, i) => <option key={i} value={i}>{labels.block} {i + 1} · {b.startsAt}–{b.endsAt}</option>)}</PlatformSelect></Label><Label className="sm:col-span-2">{es ? "Resultado" : "Set availability"}<PlatformSelect className="mt-1 h-10 w-full rounded-lg border bg-background px-3" value={String(override.isAvailable)} onChange={e => setOverride({ ...override, isAvailable: e.target.value === "true" })}><option value="true">{labels.available}</option><option value="false">{labels.unavailable}</option></PlatformSelect></Label></div><div className="rounded-lg bg-[#f8f3f9] p-3 text-xs"><p className="font-semibold">{labels.scope}: {override.fromDate === override.toDate ? dateLabel(override.fromDate, { dateStyle: "long" }) : `${override.fromDate} – ${override.toDate}`}</p><p className="mt-1 text-muted-foreground">{override.blockIndex === "all" ? `${labels.day} · ${es ? "00:00 a 00:00 del día siguiente (24 horas, fuera del horario habitual incluido)." : "00:00 through the next midnight (24 hours, including outside the usual schedule)."} ` : `${labels.block} ${Number(override.blockIndex) + 1}`} · {override.isAvailable ? labels.available : labels.unavailable}. {es ? "Los compromisos existentes no se modifican." : "Existing commitments are not changed."}</p>{override.blockIndex !== "all" && <p className="mt-1 text-muted-foreground">{es ? "La excepción usa los límites del horario guardado; los cambios sin guardar no modifican bloques ni disponibilidad efectiva." : "The exception follows the saved schedule; unsaved edits do not change committed blocks or effective availability."}</p>}</div>{confirmOverride && <p role="alert" className="text-sm font-semibold text-amber-900">{es ? "Confirma el alcance mostrado. Si hay compromisos activos, el servidor rechazará el cambio y conservará tus datos." : "Confirm the scope above. Active commitments may reject this change; your inputs will remain available."}</p>}{overrideError && <p role="alert" className="text-sm text-rose-800">{overrideError} <Link href="/mover/dashboard/calendar" className="font-semibold underline">{es ? "Abrir Operaciones" : "Open Operations"}</Link></p>}<DialogFooter><Button variant="outline" onClick={() => setOverrideOpen(false)}>{labels.cancel}</Button>{!confirmOverride ? <Button onClick={() => setConfirmOverride(true)} disabled={!override.fromDate || !override.toDate || override.toDate < override.fromDate || (Date.parse(`${override.toDate}T12:00:00Z`) - Date.parse(`${override.fromDate}T12:00:00Z`)) / 86400000 >= 62}>{labels.saveOverride}</Button> : <><Button variant="outline" onClick={() => setConfirmOverride(false)}><X className="mr-1 h-4 w-4" />{labels.cancel}</Button><Button disabled={overrideMutation.isPending} onClick={() => overrideMutation.mutate()}><Check className="mr-1 h-4 w-4" />{es ? "Confirmar" : "Confirm"}</Button></>}</DialogFooter></DialogContent></Dialog>
    <Dialog open={windowOpen} onOpenChange={open => { setWindowOpen(open); if (!open) { setEditingWindow(null); setWindowError(""); } }}><DialogContent><DialogHeader><DialogTitle>{es ? "Editar ventana existente" : "Edit existing availability window"}</DialogTitle></DialogHeader><div className="grid gap-3 sm:grid-cols-2"><Label>{es ? "Fecha de inicio" : "Start date"}<Input type="date" value={windowForm.date} onChange={e => setWindowForm({ ...windowForm, date: e.target.value })} /></Label><Label>{es ? "Fecha de fin" : "End date"}<Input type="date" value={windowForm.endDate} min={windowForm.date} onChange={e => setWindowForm({ ...windowForm, endDate: e.target.value })} /></Label><Label>{es ? "Inicio" : "Start"}<Input type="time" value={windowForm.startsAt} onChange={e => setWindowForm({ ...windowForm, startsAt: e.target.value })} /></Label><Label>{es ? "Fin" : "End"}<Input type="time" value={windowForm.endsAt} onChange={e => setWindowForm({ ...windowForm, endsAt: e.target.value })} /></Label><Label className="sm:col-span-2">{es ? "Etiqueta" : "Label"}<Input value={windowForm.label} onChange={e => setWindowForm({ ...windowForm, label: e.target.value })} /></Label><Label className="sm:col-span-2">{es ? "Estado" : "Availability"}<PlatformSelect className="mt-1 h-10 w-full rounded-lg border bg-background px-3" value={String(windowForm.isAvailable)} onChange={e => setWindowForm({ ...windowForm, isAvailable: e.target.value === "true" })}><option value="true">{labels.available}</option><option value="false">{labels.unavailable}</option></PlatformSelect></Label></div><p className="rounded-lg bg-[#f8f3f9] p-3 text-xs text-muted-foreground">{restoreHelp}</p>{windowError && <p role="alert" className="text-sm text-rose-800">{windowError} <Link href="/mover/dashboard/calendar" className="font-semibold underline">{es ? "Abrir Operaciones" : "Open Operations"}</Link></p>}<DialogFooter><Button variant="outline" onClick={() => setWindowOpen(false)}>{labels.cancel}</Button><Button disabled={updateWindowMutation.isPending} onClick={() => updateWindowMutation.mutate()}>{labels.save}</Button></DialogFooter></DialogContent></Dialog>
  </div>;
}
