import type { OpportunityTimeline, TimelineActor, TimelineEvent, TimelineText } from "@shared/opportunityTimeline";
import { COMMERCIAL_LABELS } from "@shared/quoteLifecycle";
import { manualActivityStates } from "@shared/quoteManualActivity";

type Row = {
  id: string; quoteId?: string; createdAt: Date | string; actorId?: string | null; actorType?: string | null;
  actorName?: string | null; actionType?: string; eventType?: string; entityId?: string | null;
  metadata?: unknown; changes?: unknown; fromStatus?: string | null; toStatus?: string;
  note?: string | null; description?: string; descriptionEs?: string | null;
  userId?: string | null; action?: string; details?: unknown; actorRole?: string | null;
};
type QuoteEvidence = {
  id: string; createdAt: Date | string; createdByAdminId?: string | null; quoteOrigin?: string | null;
};
export type TimelineSources = {
  activity: Row[]; history: Row[]; audit: Row[]; platform: Row[];
};
export type TimelinePerson = { id: string; fullName: string | null };
const text = (es: string, en: string): TimelineText => ({ es, en });
const object = (v: unknown): Record<string, any> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, any> : {};

/** Free text is allowed only for recorded business notes, never unknown payloads.
 * Reject links/structured payloads and common credential formats, rather than
 * trusting descriptions assembled by old producers from arbitrary metadata. */
export function safeTimelineText(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  if (/https?:\/\/|www\.|[{}<>]|(?:bearer|password|contraseña|secret|token|api[_ -]?key|authorization|cookie|credential|sessionid|signature|private[_ -]?key)\b|(?:sk|pk)_(?:live|test|ant)_|eyJ[A-Za-z0-9_-]+\./i.test(value)) return null;
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 1200);
}
const labels: Record<string, TimelineText> = {
  "payment.external_verified": text("Verificó un pago externo", "Verified an external payment"),
  "payment.historical_verified": text("Verificó un pago histórico · sin enviar", "Verified a historical payment · not sent"),
  "reminder.provider_accepted": text("El proveedor aceptó el recordatorio", "Provider accepted the reminder"),
  "reminder.manual_share_only": text("Preparó WhatsApp sin confirmar envío", "Prepared WhatsApp without confirming sending"),
  "reminder.suppressed": text("Se bloqueó el recordatorio", "Reminder was blocked"),
  "reminder.ambiguous": text("Resultado del recordatorio incierto", "Reminder outcome uncertain"),
  "reminder.failed": text("No se envió el recordatorio", "Reminder was not sent"),
  "additional_charge.create": text("Preparó un cobro adicional", "Prepared an additional charge"),
  "additional_charge.link": text("Creó la solicitud de pago adicional", "Created the additional payment request"),
  "additional_charge.sent": text("Registró evidencia de envío del cobro adicional", "Recorded additional-charge sending evidence"),
  "additional_charge.receipt": text("Registró un comprobante de cobro adicional", "Recorded an additional-charge receipt"),
  "additional_charge.verified": text("Verificó el pago de un cobro adicional", "Verified an additional-charge payment"),
  "refund.authorized": text("Autorizó un reembolso sin ejecutarlo", "Authorized a refund without executing it"),
  "refund.processing": text("Registró evidencia de reembolso en proceso", "Recorded evidence of a processing refund"),
  "refund.succeeded": text("Registró evidencia de reembolso completado", "Recorded evidence of a completed refund"),
  "refund.failed": text("Registró evidencia de reembolso fallido", "Recorded evidence of a failed refund"),
  assisted_draft_created: text("Creó un borrador en nombre del cliente", "Created a draft on behalf of the customer"),
  assisted_created: text("Creó la oportunidad en nombre del cliente", "Created the opportunity on behalf of the customer"),
  assisted_started: text("Inició la captura asistida", "Started assisted intake"),
  assisted_draft_updated: text("Actualizó el borrador asistido", "Updated the assisted draft"),
  assisted_draft_resumed: text("Retomó el borrador asistido", "Resumed the assisted draft"),
  assisted_resumed: text("Retomó el borrador asistido", "Resumed the assisted draft"),
  assisted_draft_finalized: text("Finalizó la captura asistida", "Finalized assisted intake"),
  assisted_converted: text("Convirtió el borrador en oportunidad", "Converted the draft into an opportunity"),
  assisted_draft_discarded: text("Descartó el borrador asistido", "Discarded the assisted draft"),
  identity_selected: text("Seleccionó la identidad del cliente", "Selected the customer identity"),
  identity_associated: text("Vinculó la identidad del cliente", "Linked the customer identity"),
  draft_saved: text("Guardó el borrador", "Saved the draft"),
  followup: text("Registró un seguimiento", "Recorded a follow-up"),
  note_added: text("Agregó una nota", "Added a note"),
  first_follow_up_recorded: text("Registró la primera atención", "Recorded the first follow-up"),
  follow_up_recorded: text("Registró un seguimiento", "Recorded a follow-up"),
  quote_submitted: text("Presentó la solicitud", "Submitted the request"),
  "quote.created": text("Creó la oportunidad", "Created the opportunity"),
  quote_created: text("Creó la oportunidad", "Created the opportunity"),
  follow_up_assigned: text("Asignó el seguimiento", "Assigned follow-up ownership"),
  client_reassigned: text("Cambió el cliente de la oportunidad", "Changed the opportunity customer"),
  quote_reassigned: text("Cambió el cliente de la oportunidad", "Changed the opportunity customer"),
  data_update: text("Actualizó datos de la oportunidad", "Updated opportunity details"),
  pricing_change: text("Actualizó el precio", "Updated pricing"),
  document_generated: text("Generó un documento", "Generated a document"),
  document_sent: text("Registró un envío de documento", "Recorded a document send"),
  partner_invited: text("Invitó a un socio", "Invited a partner"),
  partner_removed: text("Retiró una invitación de socio", "Removed a partner invitation"),
  partner_assigned: text("Asignó un socio", "Assigned a partner"),
  partner_finalized: text("Confirmó la selección del socio", "Finalized partner selection"),
  bid_received: text("Presentó una oferta de socio", "Submitted a partner bid"),
  bid_approved: text("Aprobó una oferta de socio", "Approved a partner bid"),
  bid_accepted: text("Aceptó una oferta de socio", "Accepted a partner bid"),
  bid_rejected: text("Rechazó una oferta de socio", "Rejected a partner bid"),
  client_selected_bid: text("Seleccionó una oferta de socio", "Selected a partner bid"),
  bidding_deadline_updated: text("Actualizó el plazo de licitación", "Updated the bidding deadline"),
  bidding_closed: text("Cerró la licitación", "Closed bidding"),
  "quote.review_workspace_updated": text("Actualizó datos de la cotización", "Updated quote details"),
  "quote.review_attachment_uploaded": text("Agregó un archivo de captura", "Added an intake attachment"),
  "quote.review_attachment_deleted": text("Eliminó un archivo de captura", "Removed an intake attachment"),
  "quote.review_validated": text("Validó la revisión de la cotización", "Validated the quote review"),
  "quote.final_offer_prepared": text("Preparó la cotización final", "Prepared the final quote"),
  "quote.final_offer_send_attempt": text("Intentó enviar la cotización final", "Attempted to send the final quote"),
  "quote.offer_sent": text("Envió la cotización: el proveedor aceptó el envío", "Sent the quote: provider accepted the send"),
  "quote.estimate_recalculated": text("Recalculó la estimación", "Recalculated the estimate"),
  "quote.inventory_revision_reopened": text("Reabrió la revisión del inventario", "Reopened inventory review"),
  "quote.payment_confirmed": text("Registró la confirmación de pago", "Recorded payment confirmation"),
  "quote.customer_decision": text("Registró una respuesta del cliente", "Recorded a customer response"),
  "quote.viewed": text("Consultó la cotización", "Viewed the quote"),
  quote_viewed: text("Consultó la cotización", "Viewed the quote"),
  "quote.delivered": text("Se registró la entrega de la cotización", "Quote delivery was recorded"),
  "quote.read": text("Se registró la lectura de la cotización", "Quote reading was recorded"),
  "dispatch.assignment_proposed": text("Propuso una asignación operativa", "Proposed an operational assignment"),
  "dispatch.assignment_released": text("Liberó una asignación operativa", "Released an operational assignment"),
  "dispatch.assignment_responded": text("Respondió a una asignación operativa", "Responded to an operational assignment"),
  "dispatch.collection_recovery": text("Registró una recuperación de cobro operativa", "Recorded operational collection recovery"),
};
const fields: Record<string, TimelineText> = {
  fromAddress: text("Origen", "Origin"), toAddress: text("Destino", "Destination"),
  contactName: text("Nombre de contacto", "Contact name"), contactEmail: text("Correo de contacto", "Contact email"),
  contactPhone: text("Teléfono de contacto", "Contact phone"), moveDate: text("Fecha de mudanza", "Move date"),
  preferredMoveDates: text("Fechas preferidas", "Preferred dates"), blockedMoveDates: text("Fechas no disponibles", "Unavailable dates"),
  homeSize: text("Tamaño de vivienda", "Home size"), inventory: text("Inventario", "Inventory"),
  services: text("Servicios", "Services"), addOns: text("Adicionales", "Add-ons"),
  adminNotes: text("Notas internas", "Internal notes"), clientNotes: text("Notas del cliente", "Customer notes"),
  needsPacking: text("Empaque", "Packing"), needsUnpacking: text("Desempaque", "Unpacking"),
  needsInsurance: text("Seguro", "Insurance"), needsBox: text("Cajas", "Boxes"),
  price_proposal_version: text("Versión de oferta", "Offer version"), quote_review_version: text("Versión de revisión", "Review version"),
  amount: text("Importe", "Amount"), currency: text("Moneda", "Currency"),
  status: text("Estado registrado", "Recorded status"), is_partial: text("Borrador", "Draft"),
  storageOption: text("Almacenamiento", "Storage"), serviceMode: text("Tipo de servicio", "Service type"),
  moveAvailabilityStart: text("Inicio de disponibilidad", "Availability start"),
  moveAvailabilityEnd: text("Fin de disponibilidad", "Availability end"),
};
const fieldName = (key: string) => {
  if (key.startsWith("intake.")) key = key.slice(7);
  if (key.startsWith("inventory.")) key = "inventory";
  return fields[key] || fields[key.replace(/_([a-z])/g, (_, c) => c.toUpperCase())];
};
const stageLabel = (value: unknown): TimelineText => {
  const label = typeof value === "string" ? COMMERCIAL_LABELS[value as keyof typeof COMMERCIAL_LABELS] : undefined;
  return label || text("Etapa no registrada", "Stage not recorded");
};
const legacyLabels: Record<string, TimelineText> = {
  intake: text("Recepción", "Intake"), triage: text("Evaluación", "Triage"),
  bidding_open: text("Licitación abierta", "Bidding open"), selection: text("Selección de socio", "Partner selection"),
  confirmed: text("Confirmada (flujo anterior)", "Confirmed (legacy workflow)"),
  cancelled: text("Cancelada (flujo anterior)", "Cancelled (legacy workflow)"),
  scheduled: text("Programada", "Scheduled"), in_progress: text("En curso", "In progress"), completed: text("Completada", "Completed"),
  closed_won: text("Cerrada ganada (flujo anterior)", "Closed won (legacy workflow)"),
  closed_lost: text("Cerrada perdida (flujo anterior)", "Closed lost (legacy workflow)"),
};
const legacyLabel = (v: unknown) => typeof v === "string"
  ? legacyLabels[v] || text("Estado histórico registrado", "Recorded historical status")
  : text("Sin estado anterior", "No previous status");
function transition(from: TimelineText, to: TimelineText) { return text(`${from.es} → ${to.es}`, `${from.en} → ${to.en}`); }
function actorKind(type?: string | null): TimelineActor["kind"] {
  return ({ admin: "staff", staff: "staff", employee: "staff", client: "customer", customer: "customer",
    mover: "partner", partner: "partner", system: "system", automated: "system", user: "user" } as const)[type as "admin"] || "unknown";
}
const when = (r: Row) => new Date(r.createdAt).toISOString();
const commercialHistory = (from: unknown, to: unknown) =>
  [from, to].some(v => ["submitted_new", "under_review", "sent", "lost"].includes(String(v))) &&
  [from, to].every(v => v == null || Object.hasOwn(COMMERCIAL_LABELS, String(v)));
const reasons: Record<string, TimelineText> = {
  price_declined: text("Precio rechazado", "Price declined"), competitor_selected: text("Eligió otro proveedor", "Competitor selected"),
  date_unavailable: text("Fecha no disponible", "Date unavailable"), scope_unserviceable: text("Alcance no disponible", "Scope cannot be serviced"),
  customer_no_longer_needs: text("El cliente ya no requiere el servicio", "Customer no longer needs the service"),
  customer_postponed: text("El cliente pospuso el servicio", "Customer postponed"),
  no_response_after_followup: text("Sin respuesta tras seguimiento", "No response after follow-up"),
  expired_offer_closed: text("Oferta vencida cerrada", "Expired offer closed"),
  customer_requested: text("A solicitud del cliente", "Customer requested"), duplicate_request: text("Solicitud duplicada", "Duplicate request"),
  invalid_request: text("Solicitud no válida", "Invalid request"), provider_unable_to_fulfil: text("El proveedor no puede cumplir", "Provider unable to fulfil"),
  force_majeure: text("Fuerza mayor", "Force majeure"), other: text("Otro motivo", "Other reason"),
};

/** Pure evidence projection: ownerId/current customer/current roles are never actor evidence. */
export function normalizeTimeline(quote: QuoteEvidence, input: TimelineSources, people: TimelinePerson[]): TimelineEvent[] {
  const names = new Map(people.map(p => [p.id, safeTimelineText(p.fullName)]));
  const events = new Map<string, TimelineEvent>();
  const person = (id?: string | null, type?: string | null, recordedName?: string | null, audit = false): TimelineActor => {
    // The legacy audit trigger called every unattributed write "system".
    // That is not proof of automation; explicit activity system events are.
    const kind = audit && !id ? "unknown" : actorKind(type);
    if (kind === "system") return { kind, name: null, availability: "resolved" };
    if (id) return { kind, name: names.get(id) || null, availability: names.get(id) ? "resolved" : "unavailable" };
    const genericNames = /^(admin|administrator|administrador|client|customer|cliente|partner|socio|system|sistema|unknown|user|usuario)$/i;
    const name = recordedName && !genericNames.test(recordedName.trim()) ? safeTimelineText(recordedName) : null;
    return { kind, name, availability: name ? "recorded" : "unknown" };
  };
  const add = (source: string, row: Row, title: TimelineText, category: TimelineEvent["category"] = "activity") => {
    const event: TimelineEvent = { id: `${source}:${row.id}`, occurredAt: when(row),
      actor: person(row.actorId ?? row.userId, row.actorType ?? row.actorRole, row.actorName, source === "audit"),
      title, details: [], category, sources: [`${source}:${row.id}`] };
    events.set(event.id, event);
    return event;
  };
  const note = (event: TimelineEvent, value: unknown) => {
    const safe = safeTimelineText(value);
    if (safe) event.details.push(text(`Motivo / resultado: ${reasons[safe]?.es || safe}`, `Reason / outcome: ${reasons[safe]?.en || safe}`));
  };
  const assignment = (event: TimelineEvent, before: unknown, after: unknown, customer = false) => {
    const name = (id: unknown) => typeof id === "string" ? names.get(id) || null : null;
    const oldName = name(before), newName = name(after);
    event.details.push(text(
      `${customer ? "Cliente" : "Responsable de seguimiento"}: ${oldName || (before ? "Usuario no disponible o eliminado" : "Sin asignar")} → ${newName || (after ? "Usuario no disponible o eliminado" : "Sin asignar")}`,
      `${customer ? "Customer" : "Follow-up owner"}: ${oldName || (before ? "Unavailable or deleted user" : "Unassigned")} → ${newName || (after ? "Unavailable or deleted user" : "Unassigned")}`,
    ));
  };
  const changedFields = (event: TimelineEvent, changes: unknown) => {
    const entries = Array.isArray(changes) ? changes.map(c => [typeof c === "string" ? c : object(c).field, c] as const) : Object.entries(object(changes));
    const shown = new Set<string>();
    for (const [key, value] of entries) {
      if (typeof key !== "string") continue;
      const label = fieldName(key);
      if (!label || shown.has(label.en)) continue;
      shown.add(label.en);
      // Field names are safe; contacts, addresses and opaque internal payloads
      // are intentionally not copied into the timeline response.
      const delta = object(value);
      if (["amount", "price_proposal_version", "quote_review_version"].includes(key) &&
          [delta.before, delta.after].every(v => v == null || /^\d+(?:\.\d{1,2})?$/.test(String(v)))) {
        event.details.push(text(`${label.es}: ${delta.before ?? "—"} → ${delta.after ?? "—"}`, `${label.en}: ${delta.before ?? "—"} → ${delta.after ?? "—"}`));
      } else event.details.push(text(`${label.es}: actualizado`, `${label.en}: updated`));
    }
  };
  const manualStates = new Map(manualActivityStates(input.activity.filter(row => row.actionType === "quote.manual_activity")).map(row => [row.id, row.state]));
  for (const row of input.activity) {
    const key = row.actionType || "";
    const m = object(row.metadata);
    if ((key === "dossier.uploaded" || key === "dossier.generated") &&
      ["intake", "service_file", "legacy_pdf", "final_offer", "final_offer_bound"].includes(String(m.source)) &&
      typeof m.sourceId === "string") {
      const event = add("activity", row, key === "dossier.uploaded"
        ? text("Cargó un archivo", "Uploaded a file") : text("Generó un documento", "Generated a document"));
      event.dossierItem = { source: String(m.source), sourceId: m.sourceId };
      continue;
    }
    const event = add("activity", row, labels[key] || text("Se registró otra actividad en la oportunidad", "Another opportunity activity was recorded"),
      key.startsWith("dispatch.") || key.startsWith("service.") ? "operational" : "activity");
    if (key === "commercial.scheduled_closure_corrected") {
      event.title = text("Corrigió un cierre Programada por error", "Reversed a mistaken scheduled closure");
      event.category = "commercial";
      const folio = safeTimelineText(m.serviceNumber);
      if (folio) event.details.push(text(`USG eliminado permanentemente: ${folio}`, `Permanently removed USG: ${folio}`));
      note(event, m.reason);
      event.details.push(text("Regresó a Enviada al cliente. No es un reembolso ni acredita un nuevo envío.",
        "Returned to Sent to customer. This is not a refund or evidence of a new send."));
    }
    if (key.startsWith("service.")) {
      const serviceLabels: Record<string, TimelineText> = {
        "service.begin_preparation": text("Pasó el servicio a preparación", "Moved the service to preparation"),
        "service.complete_preparation": text("Finalizó la preparación del servicio", "Completed service preparation"),
        "service.save_details": text("Actualizó la preparación del servicio", "Updated service preparation"),
        "service.review_section": text(m.reviewed ? "Revisó una sección del servicio" : "Retiró la revisión de una sección", m.reviewed ? "Reviewed a service section" : "Cleared a service section review"),
        "service.edit_operations": text("Actualizó la preparación de Operaciones", "Updated Operations preparation"),
        "service.edit_cx": text("Actualizó la preparación de Atención al cliente", "Updated Customer Care preparation"),
        "service.approve_operations": text("Aprobó la preparación de Operaciones", "Approved Operations preparation"),
        "service.approve_cx": text("Aprobó la preparación de Atención al cliente", "Approved Customer Care preparation"),
        "service.depart": text("Registró la salida del servicio", "Recorded service departure"),
        "service.start": text("Registró el inicio del servicio", "Recorded service start"),
        "service.perform": text("Registró el servicio realizado", "Recorded service performance"),
      };
      event.title = serviceLabels[key] || text("Se registró actividad del servicio", "Service activity was recorded");
      const sectionNames: Record<string, TimelineText> = {
        contact: text("Cliente", "Customer"), route: text("Ruta y accesos", "Route & access"),
        inventory: text("Inventario", "Inventory"), appointment: text("Fecha y hora", "Date & time"),
        price: text("Ajustes y pagos", "Adjustments & payments"),
        allocation: text("Asignación", "Allocation"), delivery: text("Notas de seguimiento", "Follow-up notes"),
      };
      if (typeof m.section === "string" && sectionNames[m.section]) event.details.push(sectionNames[m.section]);
      note(event, row.note);
    }
    if (["payment.external_verified", "payment.historical_verified"].includes(key) &&
        /^\d+(\.\d{1,2})?$/.test(String(m.amount)) && /^[A-Z]{3}$/.test(String(m.currency))) {
      event.details.push(text(`${m.amount} ${m.currency}`, `${m.amount} ${m.currency}`));
    }
    if (key.startsWith("reminder.") && (m.channel === "email" || m.channel === "manual_whatsapp")) {
      event.details.push(m.channel === "email" ? text("Correo electrónico", "Email") : text("WhatsApp manual", "Manual WhatsApp"));
    }
    if (key === "quote.manual_activity") {
      if (event.actor.availability === "unavailable" && safeTimelineText(row.actorName))
        event.actor = { ...event.actor, name: safeTimelineText(row.actorName), availability: "recorded" };
      const types: Record<string, TimelineText> = {
        outbound_contact: text("Contacto saliente", "Outbound contact"), inbound_contact: text("Contacto entrante", "Inbound contact"),
        call: text("Llamada", "Call"), unanswered_call: text("Llamada sin respuesta", "Unanswered call"),
        external_message: text("Mensaje externo registrado (no enviado por la plataforma)", "External message logged (not sent by this platform)"),
        follow_up: text("Seguimiento registrado", "Follow-up logged"), change_request: text("Solicitud de cambio / nueva cotización", "Change request / requote"),
        service_update: text("Actualización de servicio", "Service update"), other: text("Otra actividad", "Other activity"),
      };
      const outcomes: Record<string, TimelineText> = {
        contacted: text("Contacto establecido", "Contacted"), no_answer: text("Sin respuesta", "No answer"),
        callback_requested: text("Devolución de llamada solicitada", "Callback requested"),
        changes_requested: text("Cambios solicitados", "Changes requested"), resolved: text("Resuelto", "Resolved"), recorded: text("Solo registrado", "Recorded only"),
      };
      const state = manualStates.get(row.id);
      event.title = m.operation === "void" ? text("Anuló una actividad manual", "Voided a manual activity") : types[m.type] || text("Actividad manual", "Manual activity");
      if (state === "voided") event.details.push(text("ANULADA · original conservado", "VOIDED · original retained"));
      if (state === "superseded") event.details.push(text("CORREGIDA · original conservado", "SUPERSEDED · original retained"));
      if (m.operation === "correct") event.details.push(text("Corrección de una actividad anterior; el original se conserva.", "Correction of an earlier activity; the original is retained."));
      if (typeof m.occurredAt === "string" && Number.isFinite(+new Date(m.occurredAt))) event.occurredAt = new Date(m.occurredAt).toISOString();
      event.details.push(text(`Registrada: ${when(row)}`, `Recorded: ${when(row)}`));
      event.details.push(m.classification === "customer_service" ? text("Atención al cliente", "Customer service") : text("Comercial", "Commercial"));
      if (typeof m.notes === "string") event.details.push(text(m.notes.slice(0, 4000), m.notes.slice(0, 4000)));
      if (typeof m.reason === "string") event.details.push(text(`Motivo de corrección / anulación: ${m.reason.slice(0, 2000)}`, `Correction / void reason: ${m.reason.slice(0, 2000)}`));
      if (outcomes[m.outcome]) event.details.push(outcomes[m.outcome]);
      if (m.followupAttemptId) event.details.push(text("Vínculo a evidencia existente de seguimiento; no crea un nuevo intento.", "Linked to existing follow-up evidence; does not create another attempt."));
      else event.details.push(text("Registro manual; no acredita envío por la plataforma ni satisface listas de seguimiento.", "Manual log; does not prove platform sending or satisfy follow-up checklists."));
      if (m.type === "change_request") event.details.push(text("Solicitud únicamente: no cambia la etapa ni revisa la oferta.", "Request only: does not change stage or revise the offer."));
    }
    if (["status_change", "quote.stage_changed"].includes(key)) {
      const from = m.fromStatus ?? m.fromStage ?? m.from;
      const to = m.toStatus ?? m.toStage ?? m.to;
      // This producer records commercial actions, with old UI aliases for the
      // same sales outcomes. Do not apply these aliases to untyped legacy rows.
      const salesAlias = (v: unknown) => v === "closed_won" ? "confirmed" : v === "closed_lost" ? "lost" : v;
      const commercial = key === "quote.stage_changed" && commercialHistory(salesAlias(from), salesAlias(to));
      event.category = commercial ? "commercial" : "legacy";
      event.title = commercial ? text("Cambió la etapa comercial", "Changed the sales stage") : text("Cambió el estado del flujo anterior", "Changed the legacy workflow status");
      event.details.push(transition(commercial ? stageLabel(salesAlias(from)) : legacyLabel(from), commercial ? stageLabel(salesAlias(to)) : legacyLabel(to)));
    }
    if (["followup", "note_added", "first_follow_up_recorded", "follow_up_recorded"].includes(key)) {
      note(event, m.note ?? m.outcome ?? row.description);
    } else if (labels[key] || ["status_change", "quote.stage_changed"].includes(key)) note(event, m.reason ?? m.note);
    const channels: Record<string, TimelineText> = { email: text("Correo", "Email"), phone: text("Teléfono", "Phone"), sms: text("SMS", "SMS"), whatsapp: text("WhatsApp", "WhatsApp") };
    if (typeof m.channel === "string" && channels[m.channel]) event.details.push(text(`Canal: ${channels[m.channel].es}`, `Channel: ${channels[m.channel].en}`));
    if (key === "quote.offer_sent") {
      if (m.acceptanceSource === "reconciliation") event.title = text("Verificó la aceptación de un envío anterior por el proveedor", "Verified provider acceptance of an earlier send");
      event.details.push(text("La aceptación del proveedor no demuestra entrega ni lectura.", "Provider acceptance does not establish delivery or reading."));
    }
    if (key === "document_sent") event.details.push(text("El registro de envío no demuestra entrega ni lectura.", "The send record does not establish delivery or reading."));
    if (key === "quote.final_offer_send_attempt") event.details.push(text("Intento registrado; no confirma el envío.", "Recorded attempt; sending is not confirmed."));
    if (key === "follow_up_assigned") assignment(event, m.previousOwnerId ?? m.fromOwnerId, m.followUpOwnerId ?? m.ownerId ?? m.toOwnerId);
    if (key === "client_reassigned") assignment(event, m.oldUserId, m.newUserId, true);
    changedFields(event, m.changes ?? m.fields);
  }
  for (const row of input.history) {
    const commercial = commercialHistory(row.fromStatus, row.toStatus);
    const event = add("history", row, commercial ? text("Cambió la etapa comercial", "Changed the sales stage") : text("Cambió el estado del flujo anterior", "Changed the legacy workflow status"), commercial ? "commercial" : "legacy");
    event.details.push(transition(commercial ? stageLabel(row.fromStatus) : legacyLabel(row.fromStatus), commercial ? stageLabel(row.toStatus) : legacyLabel(row.toStatus)));
    note(event, row.note);
  }
  // Trigger mirror records have the exact source row identity, not a time window.
  for (const row of input.audit) {
    const mirror = row.eventType === "quote_activity_log.insert" ? `activity:${row.entityId}`
      : row.eventType === "quote_status_history.insert" ? `history:${row.entityId}` : null;
    const mirrored = mirror ? [...events.values()].find(e => e.sources.includes(mirror)) : undefined;
    if (mirrored) { mirrored.sources.push(`audit:${row.id}`); continue; }
    const changes = object(row.changes);
    const stage = object(changes.commercial_stage);
    const event = add("audit", row, text("Se registró un cambio en la oportunidad", "An opportunity change was recorded"));
    if (row.eventType === "quotes.insert") {
      event.title = quote.quoteOrigin === "assisted" ? labels.assisted_created : text("Creó la oportunidad", "Created the opportunity");
      if (row.actorId === quote.createdByAdminId && row.actorId) event.actor.kind = "staff";
    } else if (row.eventType === "quotes.update" && changes.commercial_stage && stage.before !== stage.after) {
      event.title = text("Cambió la etapa comercial", "Changed the sales stage");
      event.category = "commercial";
      event.details.push(transition(stageLabel(stage.before), stageLabel(stage.after)));
      // A status row from this same transaction with identical actor AND exact
      // transition is the companion evidence, not a second sales action.
      const history = input.history.find(h => events.has(`history:${h.id}`) && when(h) === when(row) &&
        (h.actorId || null) === (row.actorId || null) && h.fromStatus === stage.before && h.toStatus === stage.after);
      if (history) {
        const companion = events.get(`history:${history.id}`)!;
        event.sources.push(...companion.sources);
        note(event, history.note);
        if (companion.actor.kind !== "unknown") event.actor = companion.actor;
        events.delete(companion.id);
      }
      // The business send/payment event and its stage mutation are one action,
      // but an attempted send can never absorb a successful send.
      const action = input.activity.find(a => events.has(`activity:${a.id}`) && when(a) === when(row) && a.actorId === row.actorId &&
        ((a.actionType === "quote.offer_sent" && stage.after === "sent") ||
         (a.actionType === "quote.payment_confirmed" && stage.after === "confirmed") ||
         (a.actionType === "quote.stage_changed" && object(a.metadata).fromStage === stage.before &&
           (object(a.metadata).toStage === stage.after || (object(a.metadata).toStage === "closed_lost" && stage.after === "lost")))));
      if (action) {
        const business = events.get(`activity:${action.id}`)!;
        event.sources.push(...business.sources);
        event.actor = business.actor;
        if (action.actionType !== "quote.stage_changed") event.title = business.title;
        event.details.push(...business.details.filter(d => !d.en.includes(" → ")));
        events.delete(business.id);
      }
    } else if (row.eventType === "quotes.update" && changes.workflow_status) {
      event.title = text("Cambió el estado del flujo anterior", "Changed the legacy workflow status");
      event.category = "legacy";
      const workflow = object(changes.workflow_status);
      event.details.push(transition(legacyLabel(workflow.before), legacyLabel(workflow.after)));
      const history = input.history.find(h => events.has(`history:${h.id}`) && when(h) === when(row) &&
        (h.actorId || null) === (row.actorId || null) && h.fromStatus === workflow.before && h.toStatus === workflow.after);
      if (history) {
        const companion = events.get(`history:${history.id}`)!;
        event.sources.push(...companion.sources);
        note(event, history.note);
        event.actor = companion.actor;
        events.delete(companion.id);
      }
    }
    const ownerChange = object(changes.follow_up_owner_id);
    if (changes.follow_up_owner_id && (ownerChange.before ?? null) !== (ownerChange.after ?? null)) {
      if (event.category !== "commercial" && row.eventType !== "quotes.insert") event.title = labels.follow_up_assigned;
      assignment(event, ownerChange.before, ownerChange.after);
      const assigned = input.activity.find(a => events.has(`activity:${a.id}`) && a.actionType === "follow_up_assigned" && when(a) === when(row) &&
        a.actorId === row.actorId && object(a.metadata).previousOwnerId === object(changes.follow_up_owner_id).before &&
        object(a.metadata).followUpOwnerId === object(changes.follow_up_owner_id).after);
      if (assigned) {
        const business = events.get(`activity:${assigned.id}`)!;
        event.sources.push(...business.sources);
        event.actor = business.actor;
        note(event, object(assigned.metadata).reason);
        events.delete(business.id);
      }
    }
    changedFields(event, changes);
    // Keep unsupported audit events visible but never expose raw JSON/type keys.
    if (row.eventType?.startsWith("inventory_items.")) event.title = text("Actualizó el inventario", "Updated inventory");
    if (row.eventType?.startsWith("quote_services.") || row.eventType?.startsWith("quote_add_ons.")) event.title = text("Actualizó el alcance del servicio", "Updated service scope");
    if (row.eventType?.startsWith("quote_offer_revisions.")) event.title = text("Registró una versión de oferta", "Recorded an offer revision");
    if (row.eventType?.startsWith("quote_customer_decisions.")) event.title = text("Registró evidencia de respuesta o envío", "Recorded response or send evidence");
    // A saved review includes an exact review revision and the identities of
    // edited inventory rows. Collapse its trigger evidence into that action,
    // not into other independent edits from the same second.
    const review = input.activity.find(a => {
      if (a.actionType !== "quote.review_workspace_updated" || !events.has(`activity:${a.id}`) ||
          a.actorId !== row.actorId || when(a) !== when(row)) return false;
      const m = object(a.metadata);
      return (row.eventType === "quotes.update" && m.reviewVersion != null &&
        object(changes.quote_review_version).after === m.reviewVersion && !changes.commercial_stage && !changes.follow_up_owner_id) ||
        (row.eventType?.startsWith("inventory_items.") && Array.isArray(m.changes) && m.changes.includes(`inventory.${row.entityId}`));
    });
    if (review) {
      const business = events.get(`activity:${review.id}`)!;
      business.sources.push(...event.sources);
      events.delete(event.id);
    }
  }
  for (const row of input.platform) {
    const event = add("platform", row, labels[row.action || ""] || text("Se registró actividad histórica", "Historical activity was recorded"));
    if (row.action === "quote_reassigned") {
      const d = object(row.details);
      assignment(event, d.oldUserId, d.newUserId, true);
    }
  }
  // Creation provenance is immutable. userId/contact/owner today cannot establish
  // who created a public historical record.
  const creations = [...events.values()].filter(e => e.sources.some(s => {
    if (s.startsWith("activity:")) return input.activity.some(a => `activity:${a.id}` === s && ["assisted_created", "assisted_draft_created"].includes(a.actionType || ""));
    return input.audit.some(a => `audit:${a.id}` === s && a.eventType === "quotes.insert") ||
      input.platform.some(a => `platform:${a.id}` === s && ["quote.created", "quote_created"].includes(a.action || ""));
  }));
  if (!creations.length) {
    add("creation", { id: quote.id, createdAt: quote.createdAt, actorId: quote.createdByAdminId, actorType: quote.createdByAdminId ? "admin" : null },
      quote.quoteOrigin === "assisted" ? labels.assisted_created : text("Se creó la oportunidad", "Opportunity created"));
  } else if (creations.length > 1) {
    const auditCreation = creations.find(e => e.id.startsWith("audit:"));
    const assisted = creations.find(e => e.id.startsWith("activity:"));
    if (auditCreation && assisted && auditCreation.actor.name === assisted.actor.name &&
        input.audit.find(a => `audit:${a.id}` === auditCreation.id)?.actorId ===
        input.activity.find(a => `activity:${a.id}` === assisted.id)?.actorId) {
      assisted.sources.push(...auditCreation.sources);
      events.delete(auditCreation.id);
    }
  }
  return [...events.values()].map(event => ({
    ...event,
    sources: [...new Set(event.sources)].sort(),
    details: event.details.filter((d, i, details) => details.findIndex(other => other.en === d.en && other.es === d.es) === i),
  })).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id));
}

/** Read each source independently; an optional table failure is not an empty timeline. */
export async function buildOpportunityTimeline(quote: QuoteEvidence, readers: {
  activity: () => Promise<Row[]>; history: () => Promise<Row[]>; audit: () => Promise<Row[]>; platform: () => Promise<Row[]>;
  service?: () => Promise<Row[]>;
  actors: (ids: string[]) => Promise<TimelinePerson[]>;
}): Promise<OpportunityTimeline> {
  const sources: OpportunityTimeline["sources"] = { activity: "ok", history: "ok", audit: "ok", platform: "ok", actors: "ok" };
  const input: TimelineSources = { activity: [], history: [], audit: [], platform: [] };
  await Promise.all((["activity", "history", "audit", "platform"] as const).map(async key => {
    try { input[key] = (await readers[key]()).filter(row => !row.quoteId || row.quoteId === quote.id); }
    catch { sources[key] = "unavailable"; }
  }));
  if (readers.service) {
    try {
      input.activity.push(...(await readers.service()).filter(row => row.quoteId === quote.id)
        .map(row => ({ ...row, id: `service:${row.id}` })));
      sources.service = "ok";
    } catch { sources.service = "unavailable"; }
  }
  const ids = new Set<string>();
  if (quote.createdByAdminId) ids.add(quote.createdByAdminId);
  for (const row of Object.values(input).flat()) {
    if (row.actorId) ids.add(row.actorId);
    if (row.userId) ids.add(row.userId);
    const m = object(row.metadata ?? row.details);
    for (const key of ["previousOwnerId", "fromOwnerId", "followUpOwnerId", "ownerId", "toOwnerId", "oldUserId", "newUserId"])
      if (typeof m[key] === "string") ids.add(m[key]);
    const owner = object(object(row.changes).follow_up_owner_id);
    for (const id of [owner.before, owner.after]) if (typeof id === "string") ids.add(id);
  }
  let people: TimelinePerson[] = [];
  try { people = ids.size ? await readers.actors([...ids]) : []; } catch { sources.actors = "unavailable"; }
  return { events: normalizeTimeline(quote, input, people), sources };
}
