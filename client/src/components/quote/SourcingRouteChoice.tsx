import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { SourcingRoute, SourcingRouteCommand as Command, RouteChoiceSummary } from "@shared/sourcingSchema";
export type { RouteChoiceSummary } from "@shared/sourcingSchema";
import { PlatformSelect } from "@/components/ui/platform-select";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useManualSourcing } from "./ManualSourcingPanel";

type Draft = { route: string; reason: string; base: string; pending: Command | null };
const versions = (data: RouteChoiceSummary) => `${data.version}:${data.reviewVersion}:${data.commercialVersion}`;

/** Intent only. A retry after an uncertain response must use the exact saved command. */
export function SourcingRouteChoice({ quoteId, data, editable, lang, refresh, onPendingChange }: {
  quoteId: string; data: RouteChoiceSummary; editable: boolean; lang: "es" | "en"; refresh: () => Promise<unknown>;
  onPendingChange?: (pending: boolean) => void;
}) {
  const tr = (es: string, en: string) => lang === "es" ? es : en;
  const manual = useManualSourcing(quoteId);
  const storageKey = `sourcing-route-draft:${quoteId}`;
  const [draft, setDraft] = useState<Draft>(() => {
    try { const saved = sessionStorage.getItem(storageKey); if (saved) return JSON.parse(saved); } catch { /* storage may be disabled */ }
    return { route: "", reason: "", base: versions(data), pending: null };
  });
  const update = (next: Draft) => {
    setDraft(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* in-memory retry remains available */ }
  };
  const selected = draft.route || data.route || "";
  // A locally selected value is not an edit when it matches the saved method.
  // Keep real note edits and exact, unresolved commands protected.
  const editsPending = !!(draft.reason || draft.pending) || !!draft.route && draft.route !== data.route;
  const conflict = editsPending && draft.base !== versions(data) && !draft.pending;
  const allowed = editable && data.routeChoice?.canChange === true;
  // Exploring a local choice is not a protected database command. The server
  // separately supplies present role/stage authority; unknown authority fails closed.
  const canSelect = editable && (data.routeChoice?.canSelect ?? data.routeChoice?.canChange) === true;
  const manualConfirmed = manual.isSuccess && !!manual.data.confirmation && !manual.data.blocker && manual.data.version === data.version;
  const needsSave = selected === "manual" ? !manualConfirmed || data.route !== "manual" || !!draft.reason.trim() : selected !== data.route;
  const labels: Record<SourcingRoute, string> = { manual: tr("Asignación manual", "Manual assignment"), direct: tr("Asignación directa", "Direct allocation"), bidding: tr("Licitación", "Bidding") };
  const blockerText = (value: string) => ({
    manual_authority_setup_required: tr("Asignación manual no se puede guardar: falta completar o verificar su registro protegido. Puedes revisar los métodos; no se ha autorizado ningún envío.", "Manual assignment cannot be saved: its protected record is incomplete or unverified. You can review methods; no sending has been authorized."),
    partner_history_setup_required: tr("Falta verificar el historial de Movers para este método.", "Mover history setup must be verified for this method."),
    "Manual authority setup or protected sourcing history cannot be verified; no override was authorized.": tr("No se pudo verificar el registro protegido. Comercial debe resolver la configuración antes de confirmar Asignación manual.", "Protected records could not be verified. Commercial must resolve setup before confirming Manual assignment."),
    "Resolve existing partner terms and retained Mover obligations before manual deferral; accepted terms require Operations.": tr("Resuelve las obligaciones del Mover antes de usar Asignación manual; los términos aceptados requieren Operaciones.", "Resolve retained Mover obligations first; accepted terms require Operations."),
    participation_setup_required: tr("Falta configurar la participación de Movers en Operaciones → Movers.", "Mover participation setup is missing in Operations → Movers."),
    direct_setup_disabled: tr("Asignación directa no está habilitada por el responsable de lanzamiento.", "Direct allocation has not been enabled by the release administrator."),
    bidding_setup_disabled: tr("Licitación no está habilitada por el responsable de lanzamiento.", "Bidding has not been enabled by the release administrator."),
    "Sourcing obligations and database guards could not be verified; review required.": tr("No se pudo verificar — revisión requerida. Pide a Comercial verificar el historial y las protecciones antes de cambiar el método.", "Could not verify — review required. Ask Commercial to verify history and protections before changing method."),
    "Use the reasoned bidding-to-direct fallback to retire invitations": tr("Usa la salida de Licitación a Asignación directa con motivo para retirar las invitaciones.", "Use the reasoned bidding-to-direct fallback to retire invitations."),
    "Resolve existing partner terms before changing route; accepted obligations require Operations": tr("Resuelve los términos actuales antes de cambiar el método. Las obligaciones aceptadas requieren Operaciones.", "Resolve existing partner terms before changing method; accepted obligations require Operations."),
    "Resolve sent or unresolved customer delivery before changing sourcing": tr("Comercial debe resolver el envío confirmado o incierto al cliente antes de cambiar el método.", "Commercial must resolve sent or uncertain customer delivery before changing method."),
    "Sent or paid obligations require controlled Commercial / Operations resolution": tr("Las obligaciones enviadas o pagadas requieren resolución controlada de Comercial / Operaciones.", "Sent or paid obligations require controlled Commercial / Operations resolution."),
    "Existing operational work requires Operations resolution": tr("El trabajo operativo actual requiere resolución de Operaciones.", "Existing operational work requires Operations resolution."),
    "A reason is required when changing an existing sourcing route": tr("Escribe el motivo del cambio de método.", "A method change requires a reason."),
    "This sourcing route is disabled. Ask the release administrator to review its launch configuration.": tr("Este método está deshabilitado. Pide al responsable de lanzamiento revisar su configuración.", "This method is disabled. Ask the release administrator to review its configuration."),
  }[value] || value);
  const mutation = useMutation({
    mutationFn: async (body: Command) => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/${body.route === "manual" ? "manual-sourcing/assignment" : "sourcing/route"}`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) throw Object.assign(new Error((await response.json().catch(() => null))?.message || tr("No se pudo guardar", "Could not save")), { status: response.status });
      return response.json();
    },
    onSuccess: async () => {
      update({ route: "", reason: "", base: versions(data), pending: null });
      await refresh();
    },
    onError: (error: Error & { status?: number }) => {
      if (error.status && error.status >= 400 && error.status < 500 && error.status !== 408) {
        update({ ...draft, pending: null });
        void refresh();
      }
    },
  });
  useEffect(() => { onPendingChange?.(editsPending || mutation.isPending); },
    [editsPending, mutation.isPending, onPendingChange]);
  const submit = () => {
    if (draft.pending) { mutation.mutate(draft.pending); return; }
    if (!allowed || conflict || !selected || !needsSave || selected === "manual" && draft.reason.trim().length < 10 || data.routeChoice?.blockers[selected as SourcingRoute]) return;
    const command: Command = { key: crypto.randomUUID(), route: selected as SourcingRoute, reason: draft.reason.trim(),
      expectedVersion: data.version, expectedReviewVersion: data.reviewVersion, expectedCommercialVersion: data.commercialVersion };
    update({ ...draft, pending: command });
    mutation.mutate(command);
  };
  return <div className="min-w-0 space-y-3 rounded-xl border border-[#d9d0df] bg-[#fffdfa] p-4" data-testid="sourcing-route-choice">
    <p className="font-semibold">{tr("Método de asignación", "Assignment method")}</p>
    <p className="text-sm" data-testid="saved-sourcing-route">{tr("Método registrado", "Recorded method")}: {data.route ? labels[data.route] : tr("Aún no elegido", "Not selected yet")}</p>
    <PlatformSelect id={`sourcing-route-${quoteId}`} aria-label={tr("Método de asignación", "Assignment method")} value={selected}
      disabled={!canSelect || !!draft.pending || mutation.isPending}
      onChange={event => update({ ...draft, route: event.target.value, base: draft.route || draft.reason ? draft.base : versions(data) })}>
      <option value="">{tr("Elige un método", "Choose a method")}</option>
      {(["manual", "direct", "bidding"] as const).map(route => <option key={route} value={route}>{labels[route]}</option>)}
    </PlatformSelect>
    {selected === "manual" && manualConfirmed && !editsPending && <Button variant="outline" disabled={!canSelect}
      onClick={() => update({ route: "manual", reason: manual.data?.confirmation?.reason || "", base: versions(data), pending: null })}>
      {tr("Editar nota", "Edit note")}</Button>}
    <p className="text-xs text-[#6d6075]">{tr("Elegir un método no confirma un Mover ni autoriza enviar. No crea pago, servicio o reserva de recursos.", "Choosing a method neither confirms a Mover nor authorizes sending. It creates no payment, service or resource reservation.")}</p>
    {selected === "manual" && <p className="text-sm">{tr("La asignación del servicio se gestiona de forma manual, fuera de la plataforma.", "Service assignment is managed manually, outside the platform.")} {tr("No se registra aceptación de un Mover de la plataforma ni reserva de recursos.", "No platform Mover acceptance or resource reservation is recorded.")}</p>}
    {editsPending && <p className="text-xs" role="status">{tr("Selección sin guardar. Guarda el método; después marca la confirmación.", "Unsaved selection. Save the method, then check the confirmation.")}</p>}
    {data.routeChoice?.blocker && <div className="space-y-2"><p role="status" className="text-sm text-amber-900">{blockerText(data.routeChoice.blocker)}</p>
      <Button size="sm" variant="outline" onClick={() => void refresh()}>{tr("Verificar estado", "Verify state")}</Button></div>}
    {selected && data.routeChoice?.blockers[selected as SourcingRoute] &&
      <p className="text-xs text-amber-900">{blockerText(data.routeChoice.blockers[selected as SourcingRoute]!)}</p>}
    {data.routeChoice && Object.values(data.routeChoice.blockers).some(Boolean) && <details className="text-xs text-amber-900">
      <summary>{tr("Disponibilidad de métodos", "Method availability")}</summary>
      {(["manual", "direct", "bidding"] as const).map(route => data.routeChoice!.blockers[route] &&
        <p key={route} className="mt-2">{labels[route]}: {blockerText(data.routeChoice!.blockers[route]!)}</p>)}
    </details>}
    {(editsPending || selected === "manual" && !manualConfirmed) && <Textarea aria-label={selected === "manual" ? tr("Nota de asignación manual", "Manual assignment note") : tr("Motivo del cambio de método", "Method change reason")}
      placeholder={selected === "manual" ? tr("Describe cómo se gestionará la asignación (mínimo 10 caracteres)", "Describe how assignment will be managed (at least 10 characters)") : tr("Motivo del cambio de método", "Method change reason")} maxLength={2000} value={draft.reason}
      disabled={!!draft.pending || mutation.isPending} onChange={event => update({ ...draft,
        base: draft.route || draft.reason ? draft.base : versions(data), reason: event.target.value })} />}
    {conflict && <div role="alert" className="text-sm text-amber-900">
      <p>{tr("Otro cambio actualizó la cotización. Tu elección y nota se conservaron. Compara el método registrado antes de continuar.", "The quote changed. Your choice and note were preserved. Compare the recorded method before continuing.")}</p>
      <Button variant="outline" onClick={() => update({ ...draft, base: versions(data) })}>{tr("Revisé los cambios", "Reviewed changes")}</Button>
    </div>}
    <Button onClick={submit} disabled={mutation.isPending || (!draft.pending && (!allowed || conflict || !selected || !needsSave || selected === "manual" && draft.reason.trim().length < 10 || !!data.route && !draft.reason.trim() || !!data.routeChoice?.blockers[selected as SourcingRoute]))}>
      {draft.pending ? tr("Reintentar elección", "Retry choice") : mutation.isPending ? tr("Guardando…", "Saving…") : tr("Guardar método", "Save method")}
    </Button>
    {!draft.pending && editsPending && <Button className="ml-2" variant="outline" disabled={mutation.isPending}
      onClick={() => update({ route: "", reason: "", base: versions(data), pending: null })}>{tr("Descartar cambios", "Discard changes")}</Button>}
    {draft.pending && !mutation.isPending && <p role="status" className="text-xs">{tr("Resultado sin verificar. Se conserva el mismo comando; no elijas otro método hasta resolverlo.", "Result unverified. The exact command is retained; resolve it before choosing another method.")}</p>}
    {mutation.isError && <p role="alert" className="text-sm text-red-800">{blockerText(mutation.error.message)}</p>}
  </div>;
}
