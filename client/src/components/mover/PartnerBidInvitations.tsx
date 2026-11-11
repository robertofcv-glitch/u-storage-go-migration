import { useEffect, useState } from "react";
import { formatQuantity } from "@shared/numberPresentation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { wallClockToUTC, utcToWallClockInput } from "@shared/timezone";
import { sourcingLabel } from "@shared/sourcing";
import { BiddingJobPacket } from "@/components/quote/BiddingJobPacket";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useSearch } from "wouter";
import { Link } from "wouter";
import { PartnerCapacityAssessment } from "./PartnerCapacityAssessment";
import { usePartnerResponseJournal } from "@/hooks/usePartnerResponseJournal";
import { ClockOccurrenceChoice } from "@/components/quote/ClockOccurrenceChoice";
import type { Disambiguation } from "@shared/cityTime";
type BidCommand = { body: Record<string, any>; uncertain: boolean };

export function PartnerBidInvitations() {
  const { active, can } = usePartnerCompany();
  const companyId = active?.company.id, allowed = can("dispatch:manage");
  const { i18n } = useTranslation(), request = usePartnerRequest();
  const lang = i18n.language.startsWith("es") ? "es" : "en";
  const invitationFilter = new URLSearchParams(useSearch()).get("invitationId");
  const t = (es: string, en: string) => lang === "es" ? es : en;
  const invitations = useQuery({
    queryKey: ["partner-bidding-invitations", companyId, invitationFilter], enabled: !!companyId && allowed,
    staleTime: 0, gcTime: 0, refetchInterval: 15000, retry: false,
    queryFn: async ({ signal }) => {
      const result = await request<{ invitations: any[] }>("/api/partner/sourcing/bidding", { signal });
      if (!Array.isArray(result.invitations)) throw new Error(t("No se pudieron verificar las invitaciones.", "Invitations could not be verified."));
      return result;
    },
  });
  if (!allowed) return null;
  return <section className="space-y-3" aria-label={t("Invitaciones a licitar", "Bid invitations")} data-testid="partner-bid-invitations">
    <h2 className="text-xl font-semibold">{t("Invitaciones a licitar", "Bid invitations")}</h2>
    <p className="text-sm text-muted-foreground">{t("Distintas de las propuestas directas. Enviar una propuesta no reserva flota ni confirma un servicio.", "Separate from direct proposals. Submitting a bid neither reserves fleet nor confirms service.")}</p>
    {invitations.isLoading && <p>{t("Cargando…", "Loading…")}</p>}
    {invitations.isError && <div role="alert"><p>{invitations.error.message}</p><Button onClick={() => invitations.refetch()}>{t("Reintentar", "Retry")}</Button></div>}
    {invitations.data?.invitations.length === 0 && <p>{t("No tienes invitaciones a licitar.", "You have no bid invitations.")}</p>}
    {invitationFilter && invitations.data && !invitations.data.invitations.some(i => i.id === invitationFilter) && <p role="status">{t("Esta invitación no está disponible para la empresa seleccionada.", "This invitation is not available to the selected company.")} <Link href="/mover/dashboard/jobs" className="underline">{t("Abrir trabajos", "Open jobs")}</Link></p>}
    <Button variant="outline" disabled={invitations.isFetching} onClick={() => void invitations.refetch()}>{t("Actualizar", "Refresh")}</Button>
    {!invitations.isError && invitations.data?.invitations.filter(i => !invitationFilter || i.id === invitationFilter).map(i => <PartnerBidForm key={`${companyId}:${active?.membership?.id}:${active?.membership?.role}:${i.id}`} invitation={i} companyId={companyId!} membershipId={active?.membership?.id || ""} lang={lang} />)}
  </section>;
}
function PartnerBidForm({ invitation: i, companyId, membershipId, lang }: { invitation: any; companyId: string; membershipId: string; lang: "es" | "en" }) {
  const t = (es: string, en: string) => lang === "es" ? es : en;
  const request = usePartnerRequest(), qc = useQueryClient();
  const [amount, setAmount] = useState(i.bid?.amount || ""), [terms, setTerms] = useState(i.bid?.terms || "");
  const [basis, setBasis] = useState(i.bid?.amountBasis || "");
  const [timezone, setTimezone] = useState(i.bid?.timezone || i.packet?.proposedInterval?.timezone || i.timezone);
  const [startsAt, setStartsAt] = useState(i.bid?.startsAt || i.packet?.proposedInterval?.startsAt ? utcToWallClockInput(i.bid?.startsAt || i.packet.proposedInterval.startsAt, timezone) : "");
  const [endsAt, setEndsAt] = useState(i.bid?.endsAt || i.packet?.proposedInterval?.endsAt ? utcToWallClockInput(i.bid?.endsAt || i.packet.proposedInterval.endsAt, timezone) : "");
  const [validUntil, setValidUntil] = useState(i.bid?.validUntil ? utcToWallClockInput(i.bid.validUntil, timezone) : "");
  const [occurrence, setOccurrence] = useState<Disambiguation>();
  const [validityEvidence, setValidityEvidence] = useState(i.bid?.validityEvidence || "");
  const [crewSize, setCrewSize] = useState(i.bid?.crewSize?.toString() || "");
  const [vehiclesNeeded, setVehiclesNeeded] = useState(i.bid?.vehiclesNeeded?.toString() || "");
  const [estimatedHours, setEstimatedHours] = useState(i.bid?.estimatedHours?.toString() || "");
  const [vehicleInformation, setVehicleInformation] = useState(i.bid?.vehicleInformation || "");
  const [exceptions, setExceptions] = useState(i.bid?.exceptions || "");
  const [reviewed, setReviewed] = useState(false), [error, setError] = useState("");
  const [pending, setPending] = usePartnerResponseJournal<BidCommand | null>(`bid:${companyId}:${membershipId}:${i.id}`, null);
  const [draftRevision, setDraftRevision] = useState(() => `${i.jobHash}:${i.bid?.version || 0}`);
  const staleDraft = draftRevision !== `${i.jobHash}:${i.bid?.version || 0}`;
  const reloadDraft = () => {
    setAmount(i.bid?.amount || ""); setTerms(i.bid?.terms || ""); setBasis(i.bid?.amountBasis || "");
    const zone = i.packet?.proposedInterval?.timezone || i.timezone;
    setTimezone(zone);
    setStartsAt(i.packet?.proposedInterval?.startsAt ? utcToWallClockInput(i.packet.proposedInterval.startsAt, zone) : "");
    setEndsAt(i.packet?.proposedInterval?.endsAt ? utcToWallClockInput(i.packet.proposedInterval.endsAt, zone) : "");
    setValidUntil(i.bid?.validUntil ? utcToWallClockInput(i.bid.validUntil, zone) : "");
    setValidityEvidence(i.bid?.validityEvidence || ""); setCrewSize(i.bid?.crewSize?.toString() || "");
    setVehiclesNeeded(i.bid?.vehiclesNeeded?.toString() || ""); setEstimatedHours(i.bid?.estimatedHours?.toString() || "");
    setVehicleInformation(i.bid?.vehicleInformation || ""); setExceptions(i.bid?.exceptions || "");
    setReviewed(false); setError(""); setOccurrence(undefined); submit.reset();
    setDraftRevision(`${i.jobHash}:${i.bid?.version || 0}`);
  };
  const submit = useMutation({
    mutationFn: (command: BidCommand) => request(`/api/partner/sourcing/bidding/${i.quoteId}/respond`, { method: "POST", body: JSON.stringify(command.body) }),
    onSuccess: () => {
      setPending(null);
      qc.invalidateQueries({ queryKey: ["partner-bidding-invitations", companyId] });
      qc.invalidateQueries({ queryKey: ["mover-work", companyId] });
    },
    onError: (e: Error & { status?: number }, command) => {
      const definitive = [400, 403, 404, 409, 422, 423].includes(e.status || 0);
      if (!definitive) { command.uncertain = true; setPending(command); }
      // A later denial before receipt lookup cannot prove an earlier uncertain
      // attempt failed. Keep its key and payload for authorized reconciliation.
      if (definitive && !command.uncertain) setPending(null);
      if (definitive) void qc.invalidateQueries({ queryKey: ["partner-bidding-invitations", companyId] });
    },
  });
  const act = (action: "submit" | "withdraw" | "decline") => {
    try {
      setError("");
      const body = { key: crypto.randomUUID(), action, roundId: i.roundId, expectedCompanyId: companyId,
        expectedJobHash: i.jobHash, expectedBidVersion: i.bid?.version || 0,
        ...(action === "submit" ? { amount, currency: i.packet.preliminaryRange.currency, terms, amountBasis: basis,
          // The reviewed interval already identifies the exact UTC occurrence,
          // including a repeated local clock hour. Never round-trip it through
          // the read-only local display.
          startsAt: new Date(i.packet.proposedInterval.startsAt).toISOString(), endsAt: new Date(i.packet.proposedInterval.endsAt).toISOString(),
          validUntil: wallClockToUTC(validUntil, timezone, occurrence).toISOString(), timezone, validityEvidence, requiredServicesAccepted: true,
          ...(crewSize ? { crewSize: Number(crewSize) } : {}), ...(vehiclesNeeded ? { vehiclesNeeded: Number(vehiclesNeeded) } : {}),
          ...(estimatedHours ? { estimatedHours: Number(estimatedHours) } : {}), vehicleInformation, exceptions } : {}) };
      const command = { body, uncertain: false };
      setPending(command); submit.mutate(command);
    } catch { setError(t("Verifica las fechas y la zona horaria.", "Check dates and timezone.")); }
  };
  const open = i.roundStatus === "open" && new Date(i.deadline) > new Date() && i.status !== "withdrawn";
  const hardIssue = !!i.issue && !i.issue.startsWith("capacity_");
  useEffect(() => {
    if (i.issue === "partner_ineligible" && !pending) reloadDraft();
  }, [i.issue]);
  return <article className="min-w-0 space-y-3 rounded-xl border bg-white p-4 [overflow-wrap:anywhere] [&_input]:max-w-full [&_button]:whitespace-normal">
    <div className="flex flex-wrap justify-between gap-2"><strong>{t("Licitación", "Bidding")}</strong><span>{open ? t("Abierta", "Open") : t("Cerrada / retirada", "Closed / withdrawn")}</span></div>
    <p className="text-sm">{t("Cierre", "Deadline")}: {new Date(i.deadline).toLocaleString(lang, { timeZone: i.timezone })} · {i.timezone}</p>
    <BiddingJobPacket packet={i.packet} lang={lang} />
    {i.bid && <div className="rounded border p-3 text-sm"><p>{t("Tu propuesta", "Your bid")}: {formatQuantity(i.bid.amount, lang)} {i.bid.currency} · {sourcingLabel(i.bid.status, lang)}</p>
      <p>{i.bid.terms} · {i.bid.amountBasis}</p></div>}
    {i.issue && <p role="status">{t("No se puede responder con la evidencia actual. Revisa con Comercial u Operaciones.", "Current evidence does not allow a response. Review with Commercial or Operations.")} · {i.issue}</p>}
    <PartnerCapacityAssessment companyId={companyId} scope={i.id} es={lang === "es"} quoteId={i.quoteId} lockedWindow lockedMethod="bidding" suppliedAssessment={i.capacity || null}
      initialWindow={{ startsAt: i.packet?.proposedInterval?.startsAt && i.packet?.proposedInterval?.timezone ? utcToWallClockInput(i.packet.proposedInterval.startsAt, i.packet.proposedInterval.timezone) : "", endsAt: i.packet?.proposedInterval?.endsAt && i.packet?.proposedInterval?.timezone ? utcToWallClockInput(i.packet.proposedInterval.endsAt, i.packet.proposedInterval.timezone) : "", timezone: i.packet?.proposedInterval?.timezone }} />
    {staleDraft && <div role="alert"><p>{t("La propuesta cambió. Recarga antes de preparar otra respuesta; un reintento pendiente conserva su contenido original.", "The bid changed. Reload before preparing another response; a pending retry keeps its original payload.")}</p><Button variant="outline" disabled={!!pending || submit.isPending} onClick={reloadDraft}>{t("Descartar y recargar", "Discard and reload")}</Button></div>}
    {open && !hardIssue && <details><summary className="cursor-pointer font-semibold">{i.bid ? t("Editar / retirar propuesta", "Edit / withdraw bid") : t("Preparar propuesta", "Prepare bid")}</summary>
      <fieldset className="mt-3 space-y-3" disabled={staleDraft || !!pending || submit.isPending}>
        <label className="block text-sm">{t("Importe de propuesta", "Bid amount")} ({i.packet.preliminaryRange.currency})<Input value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label className="block text-sm">{t("Qué representa el importe (sin asumir pago al socio)", "What the amount represents (no assumed partner payout)")}<Textarea value={basis} onChange={e => setBasis(e.target.value)} /></label>
        <label className="block text-sm">{t("Términos y alcance de la propuesta", "Bid terms and scope")}<Textarea value={terms} onChange={e => setTerms(e.target.value)} /></label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-sm">{t("Cargadores propuestos", "Proposed loaders")}<Input type="number" min={1} max={200} value={crewSize} onChange={e => setCrewSize(e.target.value)} /></label>
          <label className="block text-sm">{t("Vehículos propuestos", "Proposed vehicles")}<Input type="number" min={1} max={100} value={vehiclesNeeded} onChange={e => setVehiclesNeeded(e.target.value)} /></label>
          <label className="block text-sm">{t("Horas estimadas", "Estimated hours")}<Input type="number" min={0.1} max={1000} step="any" value={estimatedHours} onChange={e => setEstimatedHours(e.target.value)} /></label>
        </div>
        <label className="block text-sm">{t("Descripción de vehículos y equipo", "Vehicle and equipment information")}<Textarea maxLength={4000} value={vehicleInformation} onChange={e => setVehicleInformation(e.target.value)} /></label>
        <label className="block text-sm">{t("Excepciones o ninguna explícitamente", "Exceptions or explicit none")}<Textarea maxLength={4000} value={exceptions} onChange={e => setExceptions(e.target.value)} /></label>
        <label className="block text-sm">{t("Zona IANA de las fechas", "IANA timezone for dates")}<Input value={timezone || ""} readOnly /></label>
        <label className="block text-sm">{t("Inicio de servicio propuesto", "Proposed service start")}<Input type="datetime-local" value={startsAt} readOnly /></label>
        <label className="block text-sm">{t("Fin de servicio propuesto", "Proposed service end")}<Input type="datetime-local" value={endsAt} readOnly /></label>
        <label className="block text-sm">{t("Propuesta válida hasta (después del cierre)", "Bid valid until (after round deadline)")}<Input type="datetime-local" value={validUntil} onChange={e => setValidUntil(e.target.value)} /></label>
        <ClockOccurrenceChoice value={occurrence} onChange={setOccurrence} es={lang === "es"} />
        <label className="block text-sm">{t("Evidencia de vigencia acordada", "Agreed validity evidence")}<Textarea value={validityEvidence} onChange={e => setValidityEvidence(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
          {t("Revisé el trabajo y cubro los servicios requeridos. No estoy reservando recursos.", "I reviewed the job and cover required services. I am not reserving resources.")}</label>
        <div className="flex flex-wrap gap-2"><Button disabled={!!i.issue || !reviewed || !amount || !terms || !basis || !startsAt || !endsAt || !validUntil || !validityEvidence} onClick={() => act("submit")}>{t("Enviar propuesta", "Submit bid")}</Button>
          {i.bid && <Button variant="outline" onClick={() => act("withdraw")}>{t("Retirar propuesta", "Withdraw bid")}</Button>}
          <Button variant="outline" onClick={() => act("decline")}>{t("No participar", "Decline invitation")}</Button></div>
      </fieldset>
    </details>}
    {(submit.error || error) && <p role="alert" className="text-destructive">{submit.error?.message || error}</p>}
    {pending && !submit.isPending && <Button disabled={hardIssue} onClick={() => submit.mutate(pending)}>{t("Reintentar respuesta", "Retry response")}</Button>}
  </article>;
}
