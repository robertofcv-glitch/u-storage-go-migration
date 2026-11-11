import { useState } from "react";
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

export function PartnerBidInvitations() {
  const { active, can } = usePartnerCompany();
  const companyId = active?.company.id, allowed = can("dispatch:manage");
  const { i18n } = useTranslation(), request = usePartnerRequest();
  const lang = i18n.language.startsWith("es") ? "es" : "en";
  const invitationFilter = new URLSearchParams(useSearch()).get("invitationId");
  const t = (es: string, en: string) => lang === "es" ? es : en;
  const invitations = useQuery({
    queryKey: ["partner-bidding-invitations", companyId, invitationFilter], enabled: !!companyId && allowed,
    staleTime: 0, gcTime: 0, refetchInterval: 15000,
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
    {invitations.data?.invitations.filter(i => !invitationFilter || i.id === invitationFilter).map(i => <PartnerBidForm key={`${companyId}:${i.id}`} invitation={i} companyId={companyId!} lang={lang} />)}
  </section>;
}
function PartnerBidForm({ invitation: i, companyId, lang }: { invitation: any; companyId: string; lang: "es" | "en" }) {
  const t = (es: string, en: string) => lang === "es" ? es : en;
  const request = usePartnerRequest(), qc = useQueryClient();
  const [amount, setAmount] = useState(i.bid?.amount || ""), [terms, setTerms] = useState(i.bid?.terms || "");
  const [basis, setBasis] = useState(i.bid?.amountBasis || "");
  const [timezone, setTimezone] = useState(i.bid?.timezone || i.packet?.proposedInterval?.timezone || i.timezone);
  const [startsAt, setStartsAt] = useState(i.bid?.startsAt || i.packet?.proposedInterval?.startsAt ? utcToWallClockInput(i.bid?.startsAt || i.packet.proposedInterval.startsAt, timezone) : "");
  const [endsAt, setEndsAt] = useState(i.bid?.endsAt || i.packet?.proposedInterval?.endsAt ? utcToWallClockInput(i.bid?.endsAt || i.packet.proposedInterval.endsAt, timezone) : "");
  const [validUntil, setValidUntil] = useState(i.bid?.validUntil ? utcToWallClockInput(i.bid.validUntil, timezone) : "");
  const [validityEvidence, setValidityEvidence] = useState(i.bid?.validityEvidence || "");
  const [crewSize, setCrewSize] = useState(i.bid?.crewSize?.toString() || "");
  const [vehiclesNeeded, setVehiclesNeeded] = useState(i.bid?.vehiclesNeeded?.toString() || "");
  const [estimatedHours, setEstimatedHours] = useState(i.bid?.estimatedHours?.toString() || "");
  const [vehicleInformation, setVehicleInformation] = useState(i.bid?.vehicleInformation || "");
  const [exceptions, setExceptions] = useState(i.bid?.exceptions || "");
  const [reviewed, setReviewed] = useState(false), [error, setError] = useState("");
  const [pending, setPending] = useState<any>(null);
  const submit = useMutation({
    mutationFn: (body: any) => request(`/api/partner/sourcing/bidding/${i.quoteId}/respond`, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => {
      setPending(null);
      qc.invalidateQueries({ queryKey: ["partner-bidding-invitations", companyId] });
      qc.invalidateQueries({ queryKey: ["mover-work", companyId] });
    },
    onError: (e: Error & { status?: number }) => {
      if (e.status && e.status < 500) { setPending(null); qc.invalidateQueries({ queryKey: ["partner-bidding-invitations", companyId] }); }
    },
  });
  const act = (action: "submit" | "withdraw" | "decline") => {
    try {
      setError("");
      const body = { key: crypto.randomUUID(), action, roundId: i.roundId, expectedCompanyId: companyId,
        expectedJobHash: i.jobHash, expectedBidVersion: i.bid?.version || 0,
        ...(action === "submit" ? { amount, currency: i.packet.preliminaryRange.currency, terms, amountBasis: basis,
          startsAt: wallClockToUTC(startsAt, timezone).toISOString(), endsAt: wallClockToUTC(endsAt, timezone).toISOString(),
          validUntil: wallClockToUTC(validUntil, timezone).toISOString(), timezone, validityEvidence, requiredServicesAccepted: true,
          ...(crewSize ? { crewSize: Number(crewSize) } : {}), ...(vehiclesNeeded ? { vehiclesNeeded: Number(vehiclesNeeded) } : {}),
          ...(estimatedHours ? { estimatedHours: Number(estimatedHours) } : {}), vehicleInformation, exceptions } : {}) };
      setPending(body); submit.mutate(body);
    } catch { setError(t("Verifica las fechas y la zona horaria.", "Check dates and timezone.")); }
  };
  const open = i.roundStatus === "open" && new Date(i.deadline) > new Date() && i.status !== "withdrawn";
  return <article className="space-y-3 rounded-xl border bg-white p-4">
    <div className="flex flex-wrap justify-between gap-2"><strong>{t("Licitación", "Bidding")}</strong><span>{open ? t("Abierta", "Open") : t("Cerrada / retirada", "Closed / withdrawn")}</span></div>
    <p className="text-sm">{t("Cierre", "Deadline")}: {new Date(i.deadline).toLocaleString(lang, { timeZone: i.timezone })} · {i.timezone}</p>
    <BiddingJobPacket packet={i.packet} lang={lang} />
    {i.bid && <div className="rounded border p-3 text-sm"><p>{t("Tu propuesta", "Your bid")}: {formatQuantity(i.bid.amount, lang)} {i.bid.currency} · {sourcingLabel(i.bid.status, lang)}</p>
      <p>{i.bid.terms} · {i.bid.amountBasis}</p></div>}
    {i.issue && <p role="status">{t("No se puede responder con la evidencia actual. Revisa con Comercial u Operaciones.", "Current evidence does not allow a response. Review with Commercial or Operations.")} · {i.issue}</p>}
    {i.capacity && <p className="text-sm">{t("Capacidad preliminar propia, sin reserva", "Own preliminary capacity, no reservation")}: {i.capacity.quoteSuitability.state}
      {i.capacity.quoteSuitability.reasons.map((r: any) => r.code).join(", ")}</p>}
    {open && !i.issue && <details><summary className="cursor-pointer font-semibold">{i.bid ? t("Editar / retirar propuesta", "Edit / withdraw bid") : t("Preparar propuesta", "Prepare bid")}</summary>
      <fieldset className="mt-3 space-y-3" disabled={!!pending || submit.isPending}>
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
        <label className="block text-sm">{t("Zona IANA de las fechas", "IANA timezone for dates")}<Input value={timezone} onChange={e => setTimezone(e.target.value)} /></label>
        <label className="block text-sm">{t("Inicio de servicio propuesto", "Proposed service start")}<Input type="datetime-local" value={startsAt} onChange={e => setStartsAt(e.target.value)} /></label>
        <label className="block text-sm">{t("Fin de servicio propuesto", "Proposed service end")}<Input type="datetime-local" value={endsAt} onChange={e => setEndsAt(e.target.value)} /></label>
        <label className="block text-sm">{t("Propuesta válida hasta (después del cierre)", "Bid valid until (after round deadline)")}<Input type="datetime-local" value={validUntil} onChange={e => setValidUntil(e.target.value)} /></label>
        <label className="block text-sm">{t("Evidencia de vigencia acordada", "Agreed validity evidence")}<Textarea value={validityEvidence} onChange={e => setValidityEvidence(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
          {t("Revisé el trabajo y cubro los servicios requeridos. No estoy reservando recursos.", "I reviewed the job and cover required services. I am not reserving resources.")}</label>
        <div className="flex flex-wrap gap-2"><Button disabled={!reviewed || !amount || !terms || !basis || !startsAt || !endsAt || !validUntil || !validityEvidence} onClick={() => act("submit")}>{t("Enviar propuesta", "Submit bid")}</Button>
          {i.bid && <Button variant="outline" onClick={() => act("withdraw")}>{t("Retirar propuesta", "Withdraw bid")}</Button>}
          <Button variant="outline" onClick={() => act("decline")}>{t("No participar", "Decline invitation")}</Button></div>
      </fieldset>
    </details>}
    {(submit.error || error) && <p role="alert" className="text-destructive">{submit.error?.message || error}</p>}
    {pending && !submit.isPending && <Button onClick={() => submit.mutate(pending)}>{t("Reintentar exactamente esta respuesta", "Retry this exact response")}</Button>}
  </article>;
}
