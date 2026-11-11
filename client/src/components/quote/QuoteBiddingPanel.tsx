import { PlatformSelect } from "@/components/ui/platform-select";
import { formatQuantity } from "@shared/numberPresentation";
import { useCallback, useEffect, useState } from "react";
import { sourcingLabel } from "@shared/sourcing";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { wallClockToUTC, utcToWallClockInput } from "@shared/timezone";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BiddingJobPacket } from "./BiddingJobPacket";
import { RequestedScheduleContext } from "./RequestedScheduleContext";
import { PartnerCapacityAssessment } from "@/components/mover/PartnerCapacityAssessment";

export async function biddingRequest(url: string, body?: any) {
  const r = await fetch(url, { credentials: "include", ...(body === undefined ? {} :
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const data = await r.json();
  if (!r.ok) throw Object.assign(new Error(data.message || "Request failed"), { status: r.status });
  return data;
}
export function QuoteBiddingPanel({ quoteId, lang, editable, historyOnly = false }: { quoteId: string; lang: "es" | "en"; editable: boolean; historyOnly?: boolean }) {
  const t = (es: string, en: string) => lang === "es" ? es : en;
  const qc = useQueryClient(), base = `/api/admin/quotes/${quoteId}/sourcing/bidding`;
  const [expanded, setExpanded] = useState(false), [ids, setIds] = useState<string[]>([]);
  const [deadline, setDeadline] = useState(""), [timezone, setTimezone] = useState("");
  const [startsAt, setStartsAt] = useState(""), [endsAt, setEndsAt] = useState("");
  const [serviceTimezone, setServiceTimezone] = useState(""), [invitationTerms, setInvitationTerms] = useState("");
  const [bidValidUntil, setBidValidUntil] = useState(""), [validityEvidence, setValidityEvidence] = useState("");
  const [reviewed, setReviewed] = useState(false), [reason, setReason] = useState("");
  const [reasonType, setReasonType] = useState("other");
  const [pending, setPending] = useState<{ path: string; body: any } | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!expanded) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [expanded]);
  const summary = useQuery({ queryKey: [base], queryFn: async () => {
    const result = await biddingRequest(base);
    if (result.availability !== "setup_required" && !Array.isArray(result.rounds)) throw new Error(t("No se pudo verificar la licitación.", "Bidding could not be verified."));
    return result;
  }, refetchInterval: expanded ? 15000 : false });
  const ready = summary.isSuccess && summary.data.availability !== "setup_required";
  const preview = useQuery({ queryKey: [base, "preview"], queryFn: () => biddingRequest(`${base}/preview`), enabled: expanded && editable && ready });
  const partners = useQuery({ queryKey: [base, "partners"], queryFn: () => biddingRequest(`/api/admin/quotes/${quoteId}/sourcing/partners`), enabled: expanded && editable && ready });
  const eligibleIds: string[] = partners.data?.partners.filter((p: any) => p.eligibleBidding === true).map((p: any) => p.id) || [];
  const selectionCurrent = ids.length > 0 && ids.every(id => eligibleIds.includes(id));
  useEffect(() => {
    if (partners.isSuccess) setIds(current => current.filter(id => eligibleIds.includes(id)));
  }, [partners.data]);
  useEffect(() => { setReviewed(false); }, [preview.data?.jobHash, startsAt, endsAt, serviceTimezone, invitationTerms, bidValidUntil, validityEvidence, deadline, timezone, ids]);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: [base] });
    qc.invalidateQueries({ queryKey: ["/api/admin/quotes", quoteId, "sourcing"] });
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] });
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/commercial`] });
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] });
  };
  const command = useMutation({
    mutationFn: (v: { path: string; body: any }) => biddingRequest(`${base}/${v.path}`, v.body),
    onSuccess: () => { setPending(null); setReviewed(false); refresh(); },
    onError: (e: Error & { status?: number }) => { if (e.status && e.status < 500) { setPending(null); refresh(); } },
  });
  const data = summary.data, current = data?.rounds?.find((r: any) => r.current);
  const rounds = data?.rounds || [];
  const phaseStatus = current?.status;
  const hasRounds = rounds.length > 0;
  const selected = phaseStatus === "selected";
  const accepted = selected && current?.selection?.status === "accepted";
  const fallback = rounds.some((round: any) => round.status === "switched_direct");
  const closed = phaseStatus === "closed";
  const steps = [
    { label: t("Preparar licitación", "Prepare bidding"), state: hasRounds ? "done" : "current" },
    { label: t("Recibiendo propuestas", "Receiving bids"), state: phaseStatus === "open" ? "current" : hasRounds ? "done" : "pending" },
    { label: t("Comparar propuestas", "Compare bids"), state: closed ? "current" : selected || fallback ? "done" : "pending" },
    { label: t("Seleccionar Mover y confirmar condiciones", "Select mover & confirm terms"), state: accepted ? "done" : selected ? "current" : "pending" },
    { label: t("Definir propuesta al cliente", "Define customer proposal"), state: selected ? "next" : "pending" },
    { label: t("Preparar y confirmar envío", "Prepare and confirm delivery"), state: selected ? "next" : "pending" },
  ];
  const fields = () => ({ key: crypto.randomUUID(), expectedVersion: data.version, expectedReviewVersion: data.reviewVersion,
    expectedCommercialVersion: data.commercialVersion });
  const submit = (path: string, body: any) => {
    if (pending) return;
    const v = { path, body }; setPending(v); command.mutate(v);
  };
  const [localError, setLocalError] = useState("");
  const open = () => {
    try { setLocalError(""); submit("open", { ...fields(), expectedJobHash: preview.data.jobHash, partnerIds: ids,
      deadline: wallClockToUTC(deadline, timezone).toISOString(), timezone,
      startsAt: wallClockToUTC(startsAt, serviceTimezone).toISOString(), endsAt: wallClockToUTC(endsAt, serviceTimezone).toISOString(),
      serviceTimezone, invitationTerms, bidValidUntil: wallClockToUTC(bidValidUntil, serviceTimezone).toISOString(), validityEvidence }); }
    catch { setLocalError(t("Verifica fecha y zona horaria.", "Check date and timezone.")); }
  };
  if (historyOnly && !summary.isError && data?.availability !== "setup_required" && !data?.rounds?.length) return null;
  if (data?.availability === "setup_required") return <section className="space-y-3 rounded-xl border border-purple-200 bg-white p-4" data-testid="commercial-bidding">
    <p role="status">{t("La licitación requiere completar la configuración. No se puede verificar su historial y las acciones están deshabilitadas.",
      "Bidding setup is required. History cannot be verified and actions are disabled.")}</p>
    <Button variant="outline" size="sm" onClick={() => summary.refetch()}>{t("Reintentar", "Retry")}</Button>
  </section>;
  return <section className="space-y-3 rounded-xl border border-purple-200 bg-white p-4" data-testid="commercial-bidding">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">{historyOnly ? t("Historial de licitación", "Bidding history") : t("Licitación de Movers", "Mover bidding")}</h3>
      <p className="text-sm text-muted-foreground">{current ? t("Revisa respuestas y cierre antes de seleccionar.", "Review responses and closure before selection.") :
        t("Método alternativo a asignación directa. No envía la oferta al cliente.", "Alternative to direct allocation. Does not send a customer offer.")}</p></div>
      <Button variant="outline" onClick={() => setExpanded(!expanded)}>{expanded ? t("Ocultar", "Hide") : historyOnly ? t("Revisar historial", "Review history") : t("Elegir / revisar licitación", "Choose / review bidding")}</Button></div>
    {summary.isError && <p role="alert">{summary.error.message}</p>}
    {expanded && <>
      <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" aria-label={t("Seis subpasos de licitación", "Six bidding substeps")}>
        {steps.map((step, index) => <li key={step.label} className={`flex min-w-0 items-start gap-2 rounded-lg border p-2.5 text-xs ${step.state === "done" ? "border-[#c8dfd1] bg-[#f3f8f4] text-[#355b43]" : step.state === "current" ? "border-[#ff6c00]/40 bg-[#fff7ef] text-[#74411e]" : "border-[#e4dce5] bg-[#fbf9fb] text-[#6d6075]"}`}>
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white font-mono font-bold">{String(index + 1).padStart(2, "0")}</span>
          <span><strong className="block font-semibold">{step.label}</strong><span>{step.state === "done" ? t("Registrado", "Recorded") : step.state === "current" ? t("Estado vigente de ronda", "Current round state") : step.state === "next" ? t("Continúa en revisión final", "Continues in final review") : t("Pendiente", "Pending")}</span></span>
        </li>)}
      </ol>
      {!data?.enabled && <p role="status">{t("Nuevas licitaciones deshabilitadas para el lanzamiento directo. El historial sigue disponible.", "New bidding is disabled for direct-first launch. History remains available.")}</p>}
      {data && !current && editable && data.enabled && <div className="space-y-3">
        {preview.isLoading && <p>{t("Cargando revisión…", "Loading review…")}</p>}
        {preview.isError && <p role="alert">{preview.error.message}</p>}
        {preview.data && <><BiddingJobPacket packet={preview.data.packet} lang={lang} />
          <RequestedScheduleContext schedule={preview.data.requestedSchedule} lang={lang} />
          {!preview.data.ready && <p role="alert">{t("Completa la revisión y el cálculo vigente antes de abrir.", "Complete review and the current calculation before opening.")}</p>}
          <label className="flex items-center gap-2"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
            {t("Revisé este trabajo y ambos extremos del rango.", "I reviewed this job and both range endpoints.")}</label></>}
        {partners.isError && <p role="alert">{partners.error.message}</p>}
        <fieldset><legend className="font-medium">{t("Invitar Movers elegibles", "Invite eligible Movers")}</legend>
          {partners.data?.partners.filter((p: any) => p.eligibleBidding).map((p: any) => <label key={p.id} className="flex items-center gap-2 py-1">
            <input type="checkbox" checked={ids.includes(p.id)} onChange={e => setIds(e.target.checked ? [...ids, p.id] : ids.filter(id => id !== p.id))} />{p.companyName}</label>)}</fieldset>
        <label className="block text-sm">{t("Zona IANA explícita", "Explicit IANA timezone")}<Input value={timezone} onChange={e => setTimezone(e.target.value)} placeholder="America/Mexico_City" /></label>
        <label className="block text-sm">{t("Cierre en esa zona", "Deadline in that timezone")}<Input type="datetime-local" value={deadline} onChange={e => setDeadline(e.target.value)} /></label>
        <label className="block text-sm">{t("Zona del servicio", "Service timezone")}<Input value={serviceTimezone} onChange={e => setServiceTimezone(e.target.value)} /></label>
        <label className="block text-sm">{t("Inicio propuesto", "Proposed start")}<Input type="datetime-local" value={startsAt} onChange={e => setStartsAt(e.target.value)} /></label>
        <label className="block text-sm">{t("Fin propuesto", "Proposed end")}<Input type="datetime-local" value={endsAt} onChange={e => setEndsAt(e.target.value)} /></label>
        <label className="block text-sm">{t("Términos de invitación", "Invitation terms")}<Textarea value={invitationTerms} onChange={e => setInvitationTerms(e.target.value)} /></label>
        <label className="block text-sm">{t("Vigencia requerida", "Required bid validity")}<Input type="datetime-local" value={bidValidUntil} onChange={e => setBidValidUntil(e.target.value)} /></label>
        <label className="block text-sm">{t("Evidencia de vigencia", "Validity evidence")}<Textarea value={validityEvidence} onChange={e => setValidityEvidence(e.target.value)} /></label>
        <p className="text-sm">{t("Sin duración ni política financiera predeterminada: documenta las condiciones aprobadas. Se verifica capacidad al abrir; no se reservan recursos.", "No default duration or financial policy: document approved terms. Capacity is checked when opening; resources are not reserved.")}</p>
        {ids.map(id => <PartnerCapacityAssessment key={id} companyId={id} companyName={partners.data?.partners.find((p: any) => p.id === id)?.companyName}
          scope="bidding-invitation" es={lang === "es"} quoteId={quoteId} lockedWindow lockedMethod="bidding"
          initialWindow={{ startsAt, endsAt, timezone: serviceTimezone }} />)}
        <Button disabled={!preview.data?.ready || !reviewed || !selectionCurrent || partners.isError || !deadline || !timezone ||
          !startsAt || !endsAt || !serviceTimezone || !invitationTerms.trim() || !bidValidUntil || !validityEvidence.trim() || !!pending} onClick={open}>
          {t("Abrir ronda", "Open round")}</Button>
      </div>}
      {data?.rounds.map((r: any) => <article key={r.id} className="space-y-3 rounded-lg border p-3">
        <h4 className="font-semibold">{r.status === "open" ? t("Esperando propuestas", "Awaiting bids") : r.status === "closed" ? t("Requiere atención · compara y selecciona", "Needs action · compare and select") :
          r.status === "selected" ? r.selection?.status === "accepted"
            ? t("Ganador aceptó · continúa con la oferta final", "Winner accepted · continue with final offer")
            : r.selection?.status === "declined" || r.selection?.status === "cancelled"
              ? t("Selección no aceptada · requiere resolución", "Selection not accepted · resolution required")
              : t("Ganador seleccionado · aceptación pendiente", "Winner selected · acceptance pending") : t("Cambiada a asignación directa", "Switched to direct allocation")}</h4>
        <p className="text-sm">{t("Cierre", "Deadline")}: {new Date(r.deadline).toLocaleString(lang, { timeZone: r.timezone })} · {r.timezone}</p>
        <p className="text-xs text-muted-foreground">{t("Revisión del trabajo", "Job revision")}: {r.reviewVersion} · {r.id}</p>
        {r.status === "open" && <p role="timer" className="text-sm">{now >= +new Date(r.deadline)
          ? t("Plazo vencido. No se aceptan propuestas.", "Deadline passed. No bids accepted.")
          : `${t("Tiempo restante", "Time remaining")}: ${Math.floor((+new Date(r.deadline) - now) / 3600000)}h ${Math.floor((+new Date(r.deadline) - now) / 60000) % 60}m ${Math.floor((+new Date(r.deadline) - now) / 1000) % 60}s`}</p>}
        <p className="text-sm">{r.responses}/{r.invitations.length} {t("respuestas", "responses")} · {r.nonresponders} {t("sin responder", "nonresponders")}</p>
         {r.issue && <p role="alert">{r.issue === "historical_review_required"
           ? t("Ronda histórica sin intervalo y términos revisados. Conserva el historial y usa el cambio razonado a directa.", "Historical round lacks reviewed interval and terms. Keep history and use reasoned direct fallback.")
           : t("Cambió el trabajo. No selecciones sin resolver la revisión.", "Job changed. Resolve the revision before selecting.")}</p>}
        <BiddingJobPacket packet={r.packet} lang={lang} />
        <ul className="space-y-2 text-sm">{r.invitations.map(({ invitation: i, companyName }: any) => <li key={i.id}>
          <strong>{companyName}</strong> · {i.respondedAt ? t("Respondió", "Responded") : t("Sin respuesta", "No response")} · {t("Correo", "Email")}: {sourcingLabel(i.emailStatus, lang)}
           {r.current && editable && data.enabled && !r.issue && r.status === "open" && now < +new Date(r.deadline) && ["queued", "failed"].includes(i.emailStatus) && <Button size="sm" variant="outline" disabled={!!pending}
            onClick={() => submit(`invitations/${i.id}/send`, {})}>{t("Enviar invitación", "Send invitation")}</Button>}
           {editable && i.emailStatus === "sending" && <Button size="sm" variant="outline" disabled={!!pending}
            onClick={() => submit(`invitations/${i.id}/review`, {})}>{t("Revisar envío interrumpido (no reenviar)", "Review interrupted send (do not resend)")}</Button>}
        </li>)}</ul>
         {r.status === "open" && r.current && editable && data.enabled && <Button variant="outline" disabled={+new Date(r.deadline) > now || !!pending}
          onClick={() => submit("close", { ...fields(), roundId: r.id })}>{t("Cerrar al vencer el plazo", "Close after deadline")}</Button>}
        {r.bids.length === 0 && r.status !== "open" && <p>{t("No llegaron propuestas. Elige asignación directa o registra otra decisión.", "No bids received. Choose direct allocation or record another decision.")}</p>}
        {r.bids.map((b: any) => <div key={b.id} className="space-y-2 border-t pt-3">
          <p className="font-semibold">{r.invitations.find((i: any) => i.invitation.moverProfileId === b.moverProfileId)?.companyName} · {t("Costo del Mover, no precio al cliente", "Mover cost, not customer selling price")}: {formatQuantity(b.amount, lang)} {b.currency}</p>
          <p className="text-sm">{b.bidTerms?.amountBasis} · {b.bidTerms?.terms}</p>
          <p className="text-sm">{t("Horario propuesto", "Proposed schedule")}: {b.availabilityStart ? new Date(b.availabilityStart).toLocaleString(lang, { timeZone: b.bidTerms?.timezone || r.timezone }) : "—"} — {b.availabilityEnd ? new Date(b.availabilityEnd).toLocaleString(lang, { timeZone: b.bidTerms?.timezone || r.timezone }) : "—"} · {b.bidTerms?.timezone || r.timezone}</p>
          <p className="text-sm">{t("Cargadores / vehículos / horas", "Loaders / vehicles / hours")}: {b.crewSize ?? "—"} / {b.vehiclesNeeded ?? "—"} / {b.estimatedHours ?? "—"}</p>
          <p className="text-sm">{t("Vehículos y equipo", "Vehicles and equipment")}: {b.bidTerms?.vehicleInformation || t("No informado", "Not provided")}</p>
          <p className="text-sm">{t("Excepciones", "Exceptions")}: {b.bidTerms?.exceptions || t("No informadas; verifica con el Mover", "Not provided; verify with the Mover")}</p>
          <p className="text-sm">{t("Estado", "Status")}: {sourcingLabel(b.status, lang)} · {t("Válida hasta", "Valid until")}: {b.validUntil && new Date(b.validUntil).toLocaleString(lang, { timeZone: b.bidTerms?.timezone || r.timezone })}</p>
           {r.current && r.status === "closed" && b.status === "submitted" && editable && data.enabled && !r.issue &&
             <WinnerForm bid={b} round={r} quoteId={quoteId} lang={lang} disabled={!!pending} onSelect={body => submit("select", { ...fields(), ...body })} />}
        </div>)}
         {r.current && editable && data.enabled && !r.fallbackBlocker && <div className="space-y-2 border-t pt-3">
          <label className="block text-sm">{t("Motivo del cambio a directa", "Reason for switching to direct")}
            <PlatformSelect className="ml-2 rounded border p-2" value={reasonType} onChange={e => setReasonType(e.target.value)}>
              <option value="other">{t("Otro motivo / propuestas no adecuadas", "Other reason / unsuitable bids")}</option>
              <option value="no_bids">{t("No llegaron propuestas", "No bids received")}</option>
            </PlatformSelect></label>
          <Textarea aria-label={t("Explicación del cambio", "Switch explanation")} value={reason} onChange={e => setReason(e.target.value)} />
          <Button variant="outline" disabled={!reason.trim() || !!pending} onClick={() => submit("fallback", { ...fields(), roundId: r.id, reasonType, reason })}>
            {t("Retirar invitaciones y cambiar a directa", "Withdraw invitations and switch to direct")}</Button>
        </div>}
         {r.current && r.fallbackBlocker && <p role="status">{t("Las obligaciones existentes bloquean el cambio ordinario a directa. Requiere revisión de Comercial u Operaciones.", "Existing obligations block ordinary direct fallback. Commercial or Operations review is required.")}</p>}
        {r.fallbackReason && <p>{r.fallbackReason}</p>}
      </article>)}
      {(command.error || localError) && <p role="alert" className="text-destructive">{command.error?.message || localError}</p>}
      {pending && !command.isPending && <Button onClick={() => command.mutate(pending)}>{t("Reintentar el mismo comando", "Retry the same command")}</Button>}
      <p className="text-xs text-muted-foreground">{t("La selección no envía la cotización ni reserva flota. El socio acepta términos y Comercial revisa el precio final, vincula el pago y envía por separado.", "Selection neither sends the quote nor reserves fleet. The partner accepts terms; Commercial separately reviews the final price, binds payment and sends.")}</p>
    </>}
  </section>;
}
function WinnerForm({ bid, round, quoteId, lang, disabled, onSelect }: { bid: any; round: any; quoteId: string; lang: "es" | "en"; disabled: boolean; onSelect: (body: any) => void }) {
  const t = (es: string, en: string) => lang === "es" ? es : en;
  const [compensation, setCompensation] = useState(""), [terms, setTerms] = useState(""), [reason, setReason] = useState("");
  const [capacityReady, setCapacityReady] = useState(false);
  const capacityResult = useCallback((result: { state: string }) => setCapacityReady(result.state === "ready"), []);
  return <details><summary className="cursor-pointer font-semibold">{t("Seleccionar esta propuesta explícitamente", "Explicitly select this bid")}</summary>
    <div className="mt-2 space-y-2">
      <p className="text-sm">{t("Revisa compensación y términos sin convertir automáticamente la propuesta en pago al socio o precio del cliente.", "Review compensation and terms without automatically converting the bid into partner payout or customer price.")}</p>
      <PartnerCapacityAssessment companyId={bid.moverProfileId} scope="bidding-selection" es={lang === "es"} quoteId={quoteId}
        lockedWindow lockedMethod="bidding" onAssessment={capacityResult} initialWindow={{
          startsAt: utcToWallClockInput(bid.availabilityStart, bid.bidTerms.timezone),
          endsAt: utcToWallClockInput(bid.availabilityEnd, bid.bidTerms.timezone), timezone: bid.bidTerms.timezone }} />
      <label className="block text-sm">{t("Compensación revisada", "Reviewed compensation")} ({bid.currency})<Input value={compensation} onChange={e => setCompensation(e.target.value)} /></label>
      <label className="block text-sm">{t("Términos para aceptación del socio", "Terms for partner acceptance")}<Textarea value={terms} onChange={e => setTerms(e.target.value)} /></label>
      <label className="block text-sm">{t("Justificación y evidencia de vigencia", "Selection reason and validity evidence")}<Textarea value={reason} onChange={e => setReason(e.target.value)} /></label>
      <Button disabled={disabled || !capacityReady || !compensation || !terms.trim() || !reason.trim() || new Date(bid.validUntil) <= new Date()}
        onClick={() => onSelect({ roundId: round.id, bidId: bid.id, expectedBidVersion: bid.bidTerms.version,
          compensation, currency: bid.currency, terms, reason, startsAt: bid.availabilityStart, endsAt: bid.availabilityEnd,
          timezone: bid.bidTerms.timezone, validUntil: bid.validUntil, validityEvidence: reason })}>
        {t("Seleccionar y solicitar aceptación del socio", "Select and request partner acceptance")}</Button>
    </div>
  </details>;
}
