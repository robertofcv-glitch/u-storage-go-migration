import { formatQuantity } from "@shared/numberPresentation";
/** Shared disclosure view. Only the server's whitelisted immutable packet enters here. */
export function BiddingJobPacket({ packet, lang }: { packet: any; lang: "es" | "en" }) {
  if (!packet) return null;
  const t = (es: string, en: string) => lang === "es" ? es : en;
  const q = packet.quote || {}, range = packet.preliminaryRange || {};
  return <div className="space-y-3 rounded-lg border bg-muted/20 p-4 text-sm" data-testid="bidding-job-packet">
    <div className="flex flex-wrap justify-between gap-2"><strong>{q.quoteNumber || q.id}</strong>
      <strong>{range.low ?? "—"} – {range.high ?? "—"} {range.currency}</strong></div>
    <p>{t("Rango preliminar de referencia, no oferta final, límite de propuesta ni pago prometido.", "Preliminary reference range, not a final offer, bid cap or promised payout.")}</p>
    <p>{q.fromAddress} → {q.toAddress}</p>
    <p>{t("Fecha del trabajo", "Job date")}: {String(q.moveDate || "—").slice(0, 10)} · {packet.details?.agreedHours}</p>
    {packet.proposedInterval && <p>{t("Intervalo propuesto, no cita final", "Proposed interval, not final appointment")}: {packet.proposedInterval.startsAt} — {packet.proposedInterval.endsAt} · {packet.proposedInterval.timezone}</p>}
    {packet.biddingTerms && <><p>{t("Términos de invitación", "Invitation terms")}: {packet.biddingTerms.terms}</p>
      <p>{t("Vigencia requerida", "Required bid validity")}: {packet.biddingTerms.validUntil} · {packet.biddingTerms.validityEvidence}</p></>}
    <p>{t("Capacidad requerida", "Required capacity")}: {formatQuantity(q.requiredVehicleWeightKg, lang)} kg · {formatQuantity(q.requiredVehicleVolumeM3, lang)} m³ · {q.requiredCrewCount ?? "—"} {t("personas", "people")}</p>
    <details><summary className="cursor-pointer font-semibold">{t("Revisar inventario, servicios y acceso", "Review inventory, services and access")}</summary>
      <ul className="my-2 list-disc pl-5">{packet.inventory?.map((i: any, n: number) => <li key={n}>{i.quantity} × {i.itemName}</li>)}</ul>
      <p>{t("Servicios", "Services")}: {packet.services?.map((s: any) => (lang === "es" ? s.nameEs : s.name) || s.serviceId).join(", ") || t("Ninguno", "None")}</p>
      <p>{t("Adicionales", "Add-ons")}: {[...(packet.addOns || []), ...(packet.ancillarySelections || [])].map((s: any) => (lang === "es" ? s.nameEs : s.name) || s.addOnId || s.id).join(", ") || t("Ninguno", "None")}</p>
      <p>{t("Acceso de origen", "Origin access")}: {packet.details?.originAccess}</p>
      <p>{t("Acceso de destino", "Destination access")}: {packet.details?.destinationAccess}</p>
      <p>{t("Requisitos especiales", "Special requirements")}: {packet.details?.specialRequirements}</p>
      <p>{t("Cálculo", "Calculation")}: {range.calculation?.calculatedAt || "—"} · {range.calculation?.fingerprint || t("Sin evidencia", "No evidence")}</p>
    </details>
  </div>;
}
