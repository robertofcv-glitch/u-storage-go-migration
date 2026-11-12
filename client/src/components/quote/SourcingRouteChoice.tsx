import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { SourcingRoute, SourcingRouteCommand as Command, RouteChoiceSummary } from "@shared/sourcingSchema";
export type { RouteChoiceSummary } from "@shared/sourcingSchema";
import { PlatformSelect } from "@/components/ui/platform-select";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

type Draft = { route: string; reason: string; base: string; pending: Command | null };
const versions = (data: RouteChoiceSummary) => `${data.version}:${data.reviewVersion}:${data.commercialVersion}`;

/** Intent only. A retry after an uncertain response must use the exact saved command. */
export function SourcingRouteChoice({ quoteId, data, editable, lang, refresh }: {
  quoteId: string; data: RouteChoiceSummary; editable: boolean; lang: "es" | "en"; refresh: () => Promise<unknown>;
}) {
  const tr = (es: string, en: string) => lang === "es" ? es : en;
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
  const conflict = !!draft.route && draft.base !== versions(data) && !draft.pending;
  const allowed = editable && data.routeChoice?.canChange === true;
  // Exploring a local choice is not a protected database command. The server
  // separately supplies present role/stage authority; unknown authority fails closed.
  const canSelect = editable && (data.routeChoice?.canSelect ?? data.routeChoice?.canChange) === true;
  const labels: Record<SourcingRoute, string> = { manual: tr("Envío sin Mover", "Send before Mover"), direct: tr("Asignación directa", "Direct allocation"), bidding: tr("Licitación", "Bidding") };
  const blockerText = (value: string) => ({
    manual_authority_setup_required: tr("Envío sin Mover no se puede guardar: falta completar o verificar su registro protegido. Puedes revisar las rutas; no se ha autorizado ningún envío.", "Send before Mover cannot be saved: its protected record is incomplete or unverified. You can review the routes; no sending has been authorized."),
    partner_history_setup_required: tr("Falta verificar el historial de Movers para esta ruta.", "Mover history setup must be verified for this route."),
    "Manual authority setup or protected sourcing history cannot be verified; no override was authorized.": tr("No se pudo verificar el historial protegido de Movers. Comercial debe resolver la configuración antes de autorizar el envío sin Mover.", "Protected Mover history could not be verified. Commercial must resolve setup before authorizing sending without a Mover."),
    "Resolve existing partner terms and retained Mover obligations before manual deferral; accepted terms require Operations.": tr("Resuelve las obligaciones del Mover antes de usar Envío sin Mover; los términos aceptados requieren Operaciones.", "Resolve retained Mover obligations first; accepted terms require Operations."),
    participation_setup_required: tr("Falta configurar la participación de Movers en Operaciones → Movers.", "Mover participation setup is missing in Operations → Movers."),
    direct_setup_disabled: tr("Asignación directa no está habilitada por el responsable de lanzamiento.", "Direct allocation has not been enabled by the release administrator."),
    bidding_setup_disabled: tr("Licitación no está habilitada por el responsable de lanzamiento.", "Bidding has not been enabled by the release administrator."),
    "Sourcing obligations and database guards could not be verified; review required.": tr("No se pudo verificar — revisión requerida. Pide a Comercial verificar el historial y las protecciones antes de cambiar la ruta.", "Could not verify — review required. Ask Commercial to verify history and protections before changing route."),
    "Use the reasoned bidding-to-direct fallback to retire invitations": tr("Usa la salida de Licitación a Asignación directa con motivo para retirar las invitaciones.", "Use the reasoned bidding-to-direct fallback to retire invitations."),
    "Resolve existing partner terms before changing route; accepted obligations require Operations": tr("Resuelve los términos actuales antes de cambiar la ruta. Las obligaciones aceptadas requieren Operaciones.", "Resolve existing partner terms before changing route; accepted obligations require Operations."),
    "Resolve sent or unresolved customer delivery before changing sourcing": tr("Comercial debe resolver el envío confirmado o incierto al cliente antes de cambiar la ruta.", "Commercial must resolve sent or uncertain customer delivery before changing route."),
    "Sent or paid obligations require controlled Commercial / Operations resolution": tr("Las obligaciones enviadas o pagadas requieren resolución controlada de Comercial / Operaciones.", "Sent or paid obligations require controlled Commercial / Operations resolution."),
    "Existing operational work requires Operations resolution": tr("El trabajo operativo actual requiere resolución de Operaciones.", "Existing operational work requires Operations resolution."),
  }[value] || value);
  const mutation = useMutation({
    mutationFn: async (body: Command) => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/sourcing/route`, {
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
  const submit = () => {
    if (draft.pending) { mutation.mutate(draft.pending); return; }
    if (!allowed || conflict || !selected || selected === data.route || data.routeChoice?.blockers[selected as SourcingRoute]) return;
    const command: Command = { key: crypto.randomUUID(), route: selected as SourcingRoute, reason: draft.reason.trim(),
      expectedVersion: data.version, expectedReviewVersion: data.reviewVersion, expectedCommercialVersion: data.commercialVersion };
    update({ ...draft, pending: command });
    mutation.mutate(command);
  };
  return <div className="min-w-0 space-y-3 rounded-xl border border-[#d9d0df] bg-[#fffdfa] p-4" data-testid="sourcing-route-choice">
    <p className="font-semibold">{tr("Método comercial", "Commercial route")}</p>
    <p className="text-sm" data-testid="saved-sourcing-route">{tr("Ruta registrada", "Recorded route")}: {data.route ? labels[data.route] : tr("Aún no elegido", "Not selected yet")}</p>
    <PlatformSelect id={`sourcing-route-${quoteId}`} aria-label={tr("Método comercial", "Commercial route")} value={selected}
      disabled={!canSelect || !!draft.pending || mutation.isPending}
      onChange={event => update({ ...draft, route: event.target.value, base: draft.route ? draft.base : versions(data) })}>
      <option value="">{tr("Elige una ruta", "Choose a route")}</option>
      {(["manual", "direct", "bidding"] as const).map(route => <option key={route} value={route}>{labels[route]}</option>)}
    </PlatformSelect>
    <p className="text-xs text-[#6d6075]">{tr("Elegir una ruta no confirma un Mover ni autoriza enviar. No crea pago, servicio o reserva de recursos.", "Choosing a route neither confirms a Mover nor authorizes sending. It creates no payment, service or resource reservation.")}</p>
    {draft.route && <p className="text-xs" role="status">{tr("Selección sin guardar. Revisa los requisitos de esta ruta antes de guardarla.", "Unsaved selection. Review this route's requirements before saving it.")}</p>}
    {data.routeChoice?.blocker && <div className="space-y-2"><p role="status" className="text-sm text-amber-900">{blockerText(data.routeChoice.blocker)}</p>
      <Button size="sm" variant="outline" onClick={() => void refresh()}>{tr("Verificar estado", "Verify state")}</Button></div>}
    {selected && data.routeChoice?.blockers[selected as SourcingRoute] &&
      <p className="text-xs text-amber-900">{blockerText(data.routeChoice.blockers[selected as SourcingRoute]!)}</p>}
    {data.routeChoice && Object.values(data.routeChoice.blockers).some(Boolean) && <details className="text-xs text-amber-900">
      <summary>{tr("Disponibilidad de rutas", "Route availability")}</summary>
      {(["manual", "direct", "bidding"] as const).map(route => data.routeChoice!.blockers[route] &&
        <p key={route} className="mt-2">{labels[route]}: {blockerText(data.routeChoice!.blockers[route]!)}</p>)}
    </details>}
    {(draft.route || draft.reason || draft.pending) && <Textarea aria-label={tr("Motivo del cambio de ruta", "Route change reason")}
      placeholder={tr("Motivo del cambio", "Route change reason")} maxLength={2000} value={draft.reason}
      disabled={!!draft.pending || mutation.isPending} onChange={event => update({ ...draft, reason: event.target.value })} />}
    {conflict && <div role="alert" className="text-sm text-amber-900">
      <p>{tr("Otro cambio actualizó la cotización. Tu elección y motivo se conservaron. Compara la ruta registrada antes de continuar.", "The quote changed. Your choice and reason were preserved. Compare the recorded route before continuing.")}</p>
      <Button variant="outline" onClick={() => update({ ...draft, base: versions(data) })}>{tr("Revisé los cambios", "Reviewed changes")}</Button>
    </div>}
    <Button onClick={submit} disabled={mutation.isPending || (!draft.pending && (!allowed || conflict || !selected || selected === data.route || !!data.route && !draft.reason.trim() || !!data.routeChoice?.blockers[selected as SourcingRoute]))}>
      {draft.pending ? tr("Reintentar elección", "Retry choice") : mutation.isPending ? tr("Guardando…", "Saving…") : tr("Guardar ruta", "Save route")}
    </Button>
    {!draft.pending && (draft.route || draft.reason) && <Button className="ml-2" variant="outline" disabled={mutation.isPending}
      onClick={() => update({ route: "", reason: "", base: versions(data), pending: null })}>{tr("Descartar cambios", "Discard changes")}</Button>}
    {draft.pending && !mutation.isPending && <p role="status" className="text-xs">{tr("Resultado sin verificar. Se conserva el mismo comando; no elijas otra ruta hasta resolverlo.", "Result unverified. The exact command is retained; resolve it before choosing another route.")}</p>}
    {mutation.isError && <p role="alert" className="text-sm text-red-800">{mutation.error.message}</p>}
  </div>;
}
