import { finiteQuantity, formatAmount, formatQuantity } from "@shared/numberPresentation";
import { formatAppointment, formatCalendarDate } from "@shared/cityTime";
import { requestedDayLabel } from "@shared/quoteDateDisplay";
import { COMMERCIAL_LABELS } from "@shared/quoteLifecycle";
import { ancillarySummarySelections } from "@shared/ancillaryServices";
import { getStorageMoveContext } from "@shared/storageMoveContext";
import { transferOriginMeasurements } from "@shared/storageTransfer";
import type { ReservationSummaryData } from "./reservationSummaryData";

export type SummarySection = { title: string; lines: string[] };
/** Explicit human-readable allowlist: never stringify a snapshot, audit payload or payment request. */
export function reservationSummarySections(data: ReservationSummaryData, lang: "es" | "en"): SummarySection[] {
  const es = lang === "es", t = (a: string, b: string) => es ? a : b;
  const missing = t("No registrado", "Not recorded");
  const q = data.quote, sections: SummarySection[] = [];
  const section = (title: string) => { const s = { title, lines: [] as string[] }; sections.push(s); return s; };
  let current = section(t("Referencia y estado", "Reference and status"));
  const line = (label: string, value: unknown) => current.lines.push(`${label}: ${value === null || value === undefined || value === "" ? missing : String(value)}`);
  const money = (amount: unknown, currency: string | null | undefined) => amount == null ? missing
    : `${formatAmount(amount as string, lang)} ${currency || t("(moneda no registrada)", "(currency not recorded)")}`;
  const person = (p: any) => p ? [p.fullName, p.email].filter(Boolean).join(" · ") : null;
  const statusLabel = (value: unknown) => {
    const labels: Record<string, [string, string]> = {
      existing: ["Bodega existente", "Existing unit"], needs_unit: ["Necesita unidad", "Needs a unit"],
      not_applicable: ["No aplica", "Not applicable"], reserve: ["Reservar", "Reserve"],
      no_reservation: ["Sin reserva", "No reservation"], not_started: ["No iniciada", "Not started"],
      handed_off: ["Transferida al proveedor", "Handed off to provider"], confirmed: ["Confirmada", "Confirmed"],
      verified: ["Verificado", "Verified"], awaiting_validation: ["Pendiente de validar", "Awaiting validation"],
      rejected: ["Rechazado", "Rejected"], reversed: ["Revertido", "Reversed"], refunded: ["Reembolsado", "Refunded"],
      studio: ["Estudio", "Studio"], "1br": ["1 habitación", "1 bedroom"], "2br": ["2 habitaciones", "2 bedrooms"],
      "3br": ["3 habitaciones", "3 bedrooms"], "4br": ["4+ habitaciones", "4+ bedrooms"],
      house: ["Casa", "House"], office: ["Oficina", "Office"],
      wrong_currency: ["Moneda incorrecta", "Wrong currency"], overpayment: ["Sobrepago", "Overpayment"],
      late_payment: ["Pago tardío", "Late payment"], duplicate_reference: ["Referencia duplicada", "Duplicate reference"],
    };
    return value == null ? null : labels[String(value)]?.[es ? 0 : 1] || String(value);
  };
  line(t("Referencia", "Reference"), q.quoteNumber || q.id);
  line(t("Generado", "Generated"), formatAppointment(data.generatedAt, { timezone: "UTC" }, lang));
  line(t("Etapa actual", "Current stage"), COMMERCIAL_LABELS[data.stage]?.[lang] || data.stage);
  line(t("Aviso", "Notice"), t("Resumen informativo. No es una nueva oferta, confirmación de reserva ni recibo de pago.",
    "Informational summary. Not a new offer, booking confirmation or payment receipt."));
  current = section(t("Cliente y responsables", "Customer and staff"));
  line(t("Cliente", "Customer"), q.contactName || data.customer?.fullName);
  line(t("Correo", "Email"), q.contactEmail || data.customer?.email);
  line(t("Teléfono", "Phone"), q.contactPhone || data.customer?.phone);
  line(t("Creado por", "Created by"), person(data.creator));
  line(t("Responsable", "Follow-up owner"), person(data.owner));
  const scope = (quote: any, inventory: any[], services: any[], addOns: any[], details: any) => {
    const context = getStorageMoveContext(quote);
    line(t("Tipo de mudanza", "Move type"), es ? context.labels.serviceEs : context.labels.serviceEn);
    line(t("Tamaño", "Home size"), statusLabel(quote.homeSize));
    line(t("Origen", "Origin"), quote.fromAddress);
    line(t("Acceso origen", "Origin access"), details?.originAccess);
    line(t("Destino", "Destination"), quote.toAddress);
    line(t("Acceso destino", "Destination access"), details?.destinationAccess);
    line(t("Disponibilidad solicitada (no es cita)", "Requested availability (not an appointment)"), requestedDayLabel(quote, lang));
    line(t("Fechas preferidas", "Preferred dates"), quote.preferredMoveDates?.map((x: string) => formatCalendarDate(x, lang)).join("; "));
    line(t("Fechas bloqueadas", "Blocked dates"), quote.blockedMoveDates?.map((x: string) => formatCalendarDate(x, lang)).join("; "));
    line(t("Horario registrado (no sustituye cita)", "Recorded hours (not an appointment)"), details?.agreedHours);
    line(t("Requisitos especiales", "Special requirements"), details?.specialRequirements);
    line(t("Notas del cliente", "Customer notes"), quote.clientNotes);
    line(t("Inventario", "Inventory"), inventory.length ? t("Detalle completo:", "Complete list:") : t("Sin artículos guardados", "No saved items"));
    for (const item of inventory) {
      line(item.itemName, `${formatQuantity(item.quantity, lang)} · ${item.room || "—"} · ${item.category || "—"} · ${item.notes || ""}`);
      if ([item.measuredLengthM, item.measuredWidthM, item.measuredHeightM].some(value => value != null))
        line(t("Medidas guardadas · largo × ancho × alto · m", "Saved measurements · length × width × height · m"),
          [item.measuredLengthM, item.measuredWidthM, item.measuredHeightM].map(value => value == null ? missing : formatQuantity(value, lang)).join(" × "));
    }
    line(t("Servicios", "Services"), services.map(s => es ? s.nameEs || s.name : s.name).join("; "));
    line(t("Adicionales solicitados (no cargos finales)", "Requested add-ons (not final charges)"), addOns.map(s => es ? s.nameEs || s.name : s.name).join("; "));
    for (const addon of addOns) for (const [id, qty] of Object.entries(addon.itemQuantities || {})) {
      const item = addon.items?.find((i: any) => i.id === id);
      line(item ? (es ? item.nameEs || item.name : item.name) : id, formatQuantity(qty as number, lang));
    }
    for (const [key, label] of [["needsInsurance", t("Seguro", "Insurance")], ["needsPacking", t("Empaque", "Packing")],
      ["needsUnpacking", t("Desempaque", "Unpacking")], ["needsBox", t("Cajas", "Boxes")]]) {
      line(label, quote[key] == null ? missing : quote[key] ? t("Sí", "Yes") : t("No", "No"));
    }
    if (context.isBranchConnected || quote.storageOption || quote.storageBranchName || quote.storageSelectedUnitSnapshot) {
      line(t("Dirección del servicio", "Service direction"), es ? context.labels.directionEs : context.labels.directionEn);
      line(t("Bodega", "Storage branch"), context.branch ? `${context.branch.brand} · ${context.branch.name} · ${context.branch.address}` : quote.storageBranchName);
      for (const [branch, label] of [[context.originBranch, t("Bodega de origen", "Origin branch")],
        [context.destinationBranch, t("Bodega de destino", "Destination branch")]] as const)
        if (branch) line(label, `${branch.brand} · ${branch.name} · ${branch.address}`);
      line(t("Modalidad de bodega", "Storage option"), quote.storageOption);
      line(t("Contrato", "Contract"), statusLabel(quote.storageContractStatus));
      line(t("Intención de renta", "Rental intent"), statusLabel(quote.storageRentalIntent));
      line(t("Estado de reserva de unidad", "Unit reservation status"), statusLabel(quote.storageReservationStatus));
      line(t("Inicio solicitado de renta", "Requested rental start"), quote.storageRentalStart ? requestedDayLabel({ moveDate: quote.storageRentalStart }, lang) : null);
      line(t("Tamaño de bodega", "Storage size"), quote.storageSizeLabel);
      line(t("Superficie seleccionada (m²)", "Selected area (m²)"), quote.storageSizeM2 == null ? null : formatQuantity(quote.storageSizeM2, lang));
      line(t("Superficie existente (m²)", "Existing area (m²)"), quote.storageExistingAreaM2 == null ? null : formatQuantity(quote.storageExistingAreaM2, lang));
      line(t("Altura estimada (m)", "Estimated height (m)"), quote.storageExistingHeightM == null ? null : formatQuantity(quote.storageExistingHeightM, lang));
      const origin = transferOriginMeasurements(quote.storageBranchSnapshot);
      if (origin.storageOriginAreaM2 || origin.storageOriginHeightM) {
        line(t("Área de bodega de origen (m²)", "Origin unit area (m²)"), formatQuantity(origin.storageOriginAreaM2, lang));
        line(t("Altura de bodega de origen (m)", "Origin unit height (m)"), formatQuantity(origin.storageOriginHeightM, lang));
      }
      if (quote.storageExistingMeasurementsAvailable === false)
        line(t("Evidencia de medidas", "Measurement evidence"), t("Metadatos no disponibles; no equivale a ausencia de medidas.", "Metadata unavailable; this does not establish absence of measurements."));
      const unit = quote.storageSelectedUnitSnapshot;
      if (unit) {
        line(t("Unidad seleccionada (no acredita reserva)", "Selected unit (not booking evidence)"), unit.code);
        line(t("Área útil (m²)", "Usable area (m²)"), unit.usableSizeM2 == null ? null : formatQuantity(unit.usableSizeM2, lang));
        line(t("Dimensiones", "Dimensions"), unit.dimensions);
        line(t("Piso", "Floor"), unit.floor);
        line(t("Precio guardado de unidad (separado de mudanza)", "Saved unit price (separate from move)"), money(unit.priceMxn, "MXN"));
        line(t("Promoción", "Promotion"), unit.promotion);
        line(t("Características", "Characteristics"), unit.characteristics?.join("; "));
      }
    }
  };
  current = section(t("Solicitud actual guardada", "Current saved request"));
  scope(q, data.inventory, data.services, ancillarySummarySelections({ ...q, quoteAddOns: data.addOns }), q.finalReview?.details);
  const currentScopeLines = [...current.lines];
  current = section(t("Distancia y tiempos estimados guardados", "Saved estimated distance and times"));
  const estimateQuantity = (value: unknown) => {
    const n = finiteQuantity(value);
    return n !== null && n >= 0 ? n : null;
  };
  const distance = estimateQuantity(q.estimatedDistanceKm) ?? estimateQuantity(data.savedEstimates?.distanceKm);
  const travelMinutes = estimateQuantity(data.savedEstimates?.travelMinutes);
  const moveHours = estimateQuantity(data.savedEstimates?.moveHours);
  line(t("Distancia estimada de la ruta (km)", "Estimated route distance (km)"), distance === null ? null : formatQuantity(distance, lang));
  line(t("Tiempo estimado de traslado (min)", "Estimated travel time (min)"), travelMinutes === null ? null : formatQuantity(travelMinutes, lang));
  line(t("Duración estimada de la mudanza (h)", "Estimated move duration (h)"), moveHours === null ? null : formatQuantity(moveHours, lang));
  line(t("Aviso", "Notice"), t(
    "Valores guardados, no recalculados para este PDF. El tiempo de traslado y la duración de la mudanza son estimaciones distintas; no se suman ni establecen una cita o duración garantizada. Pueden corresponder a una ruta o inventario anterior.",
    "Saved values, not recalculated for this PDF. Travel time and move duration are separate estimates; they are not added together and do not establish an appointment or guaranteed duration. They may reflect an earlier route or inventory."));
  current = section(t("Precios preliminares (no son precio final)", "Preliminary pricing (not final pricing)"));
  const original = q.finalReview?.estimateHistory?.original;
  const range = (r: any) => r ? `${money(r.low, r.currency)} – ${money(r.high, r.currency)}` : missing;
  line(t("Estimación inicial preservada", "Preserved initial estimate"), original ? range(original)
    : t("No hay evidencia histórica preservada; el valor actual no se identifica como original.", "No preserved historical evidence; current values are not identified as original."));
  const nowRange = { low: q.estimatedCost, high: q.estimatedCostHigh, currency: q.estimatedCurrency };
  line(t("Estimación actual", "Current estimate"), range(nowRange));
  if (q.finalReview?.estimateHistory?.previous) line(t("Estimación anterior registrada", "Recorded previous estimate"), range(q.finalReview.estimateHistory.previous));
  line(t("Aviso", "Notice"), t("Estimaciones sujetas a revisión; no acreditan reserva ni pago.", "Estimates are subject to review; not booking or payment evidence."));
  current = section(t("Ofertas finales y revisiones", "Final offers and revisions"));
  const frozen = data.offers.filter(o => o.snapshot);
  if (!frozen.length) line(t("Precio final", "Final price"), t("No establecido. No se sustituye por estimación, sugerencia ni propuesta.", "Not established. No estimate, suggestion or proposal is substituted."));
  else if (!frozen.some(o => o.version === q.priceProposalVersion && data.states.some(s => s.offerRevisionId === o.id && !s.supersededAt)))
    line(t("Precio final aplicable", "Applicable final price"), t("Sin revisión congelada aplicable; se muestra solo historia.", "No applicable frozen revision; history only is shown."));
  for (const offer of frozen) {
    const s = offer.snapshot!, state = data.states.find(x => x.offerRevisionId === offer.id);
    const window = data.windows.find(x => x.offerRevisionId === offer.id);
    const applicable = offer.version === q.priceProposalVersion && !!state && !state.supersededAt;
    current = section(`${t("Oferta final", "Final offer")} v${offer.version} · ${applicable ? t("Revisión aplicable registrada", "Recorded applicable revision") : t("Revisión histórica / sustituida", "Historical / superseded revision")}`);
    line(t("Importe de esta revisión (no se suma a otras)", "Revision amount (not added to other revisions)"), money(offer.amount, offer.currency));
    line(t("Preparada", "Prepared"), offer.preparedAt ? formatAppointment(offer.preparedAt, { timezone: "UTC" }, lang) : null);
    line(t("Envío", "Sending"), !state ? t("Evidencia de envío no disponible", "Sending evidence unavailable")
      : state.acceptedAt ? t("Aceptado por proveedor de envío; no es aceptación del cliente", "Accepted by sending provider; not customer acceptance")
      : state.deliveryState === "prepared" ? t("Preparada; no enviada", "Prepared; not sent") : t("Envío pendiente de verificación", "Sending needs verification"));
    line(t("Decisión del cliente", "Customer decision"), data.decisions.filter(d => d.offerRevisionId === offer.id && ["accepted", "rejected", "change_requested"].includes(d.decision))
      .map(d => d.decision === "accepted" ? t("Aceptada", "Accepted") : d.decision === "rejected" ? t("Rechazada", "Rejected") : t("Cambio solicitado", "Change requested")).join("; "));
    const deadline = window?.expiresAt || offer.deadline;
    const pickup = s.appointmentContext?.pickup || { timezone: s.serviceTimezone };
    line(t("Vigencia", "Validity"), deadline ? formatAppointment(deadline, pickup, lang) : null);
    if (deadline && new Date(deadline) <= data.generatedAt) line(t("Estado de vigencia", "Validity status"), t("Vencida", "Expired"));
    if (state?.supersededAt) line(t("Estado de revisión", "Revision status"), t("Sustituida", "Superseded"));
    if (state?.deactivated) line(t("Estado de cobro", "Collection status"), t("Desactivación registrada; este resumen no autoriza pago.", "Deactivation recorded; this summary does not authorize payment."));
    line(t("Recolección acordada (hora local del origen)", "Agreed pickup (origin-local time)"), s.agreedServiceStart ? formatAppointment(s.agreedServiceStart, pickup, lang) : null);
    line(t("Cita de entrega", "Delivery appointment"), t("No acordada; la duración no establece una cita.", "Not agreed; duration does not establish an appointment."));
    if (s.appointmentContext?.destination) line(t("Zona de entrega", "Delivery timezone"), s.appointmentContext.destination.timezone);
    for (const [key, label] of [["subtotal", t("Subtotal guardado", "Saved subtotal")], ["taxes", t("Impuestos guardados", "Saved taxes")], ["fees", t("Cargos guardados", "Saved fees")]])
      line(label, money(s[key], offer.currency));
    if (s.pricingAgreement) {
      line(t("Base antes de ajuste", "Base before adjustment"), money(s.pricingAgreement.baseAmount, offer.currency));
      line(t("Ajuste acordado", "Agreed adjustment"), money(s.pricingAgreement.maneuverAdjustment, offer.currency));
      line(t("Motivo del ajuste", "Adjustment reason"), s.pricingAgreement.reason);
    }
    if (s.ancillaryBreakdown) {
      line(t("Subtotal base", "Base subtotal"), money(s.ancillaryBreakdown.baseSubtotal, offer.currency));
      for (const item of s.ancillaryBreakdown.lines || []) {
        line(es ? item.nameEs || item.name : item.name, money(item.amount, item.currency));
        if (item.pricingMode === "percentage") line(t("Porcentaje y base", "Percentage and base"),
          `${formatQuantity(item.percentageRate, lang)}% · ${money(item.percentageBase, item.currency)}`);
        for (const entry of item.itemLines || []) line(`${es ? entry.nameEs || entry.name : entry.name} × ${formatQuantity(entry.quantity, lang)}`,
          `${money(entry.unitPrice, item.currency)} → ${money(entry.amount, item.currency)}`);
      }
      line(t("Adicionales incluidos en subtotal", "Add-ons included in subtotal"), money(s.ancillaryBreakdown.addOnTotal, offer.currency));
    }
    line(t("Términos guardados", "Saved terms"), s.terms || offer.terms);
    line(t("Exclusiones", "Exclusions"), s.exclusions);
    line(t("Versión de política", "Policy version"), s.policyVersion);
    line(t("Pago (registros separados, no recibo)", "Payment (separate records, not a receipt)"), data.receipts.filter(r => r.offerRevisionId === offer.id)
      .map(r => `${money(r.amount, r.currency)} · ${statusLabel(r.status)}`).join("; ") || t("Sin pagos registrados para esta revisión", "No recorded payments for this revision"));
    current = section(`${t("Alcance congelado", "Frozen scope")} v${offer.version}`);
    line(t("Comparación", "Comparison"), t("El alcance acordado/preparado se conserva abajo por separado. Los cambios en la solicitud actual no modifican esta revisión.",
      "Agreed/prepared scope is preserved separately below. Changes to the current request do not change this revision."));
    scope(s.quote || {}, s.inventory || [], s.services || [], s.ancillaryReview || s.addOns || [], s.details);
    if (JSON.stringify(current.lines.slice(1)) !== JSON.stringify(currentScopeLines))
      line(t("Cambios de alcance", "Scope changes"), t("Hay diferencias entre la solicitud actual y este alcance congelado. No se ha actualizado el acuerdo.", "The current request differs from this frozen scope. The agreement has not been updated."));
  }
  if (data.offers.some(o => !o.snapshot)) {
    current = section(t("Propuestas históricas sin alcance congelado", "Historical proposals without frozen scope"));
    line(t("Aviso", "Notice"), t("No establecen un precio final verificable.", "These do not establish verifiable final pricing."));
    for (const o of data.offers.filter(o => !o.snapshot)) line(`v${o.version}`, money(o.amount, o.currency));
  }
  if (data.charges.length) {
    current = section(t("Cargos suplementarios independientes", "Independent supplemental charges"));
    line(t("Aviso", "Notice"), t("No reemplazan ni se suman aquí al precio original; pagos independientes.", "Do not replace or get added here to the original price; payments are separate."));
    for (const charge of data.charges) {
      const version = data.offers.find(o => o.id === charge.offerRevisionId)?.version;
      line(`${charge.concept} · v${version ?? "—"}`, money(charge.amount, charge.currency));
      line(t("Envío del cargo", "Charge sending"), charge.sentAt ? t("Enviado", "Sent") : t("No enviado", "Not sent"));
      line(t("Pagos del cargo", "Charge payments"), data.chargeReceipts.filter(r => r.chargeId === charge.id)
        .map(r => `${money(r.amount, r.currency)} · ${statusLabel(r.status)}`).join("; ") || t("Sin pagos registrados", "No recorded payments"));
    }
  }
  return sections;
}
