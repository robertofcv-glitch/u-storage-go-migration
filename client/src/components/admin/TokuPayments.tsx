import { PlatformSelect } from "@/components/ui/platform-select";
import { presentationNumberFormatter } from "@shared/numberPresentation";
import { serviceReasonText } from "@shared/serviceReadiness";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertCircle, ArrowDownToLine, ArrowUpRight, Check, ChevronLeft, ChevronRight, CircleDollarSign, Copy, ExternalLink, FileText, Link2, Loader2, Plus, RefreshCw, RotateCcw, ShieldCheck, X } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { TokuSetupStatus } from "@/components/admin/TokuSetupStatus";

type Lang = "en" | "es";
function paymentMethodLabel(method: string, lang: Lang) {
  const labels: Record<string, string> = lang === "es"
    ? { card: "Tarjeta", transfer_mx: "Transferencia SPEI", cash_mx: "Efectivo" }
    : { card: "Card", transfer_mx: "SPEI transfer", cash_mx: "Cash" };
  return labels[method] || method.replaceAll("_", " ");
}
type TokuConfig = { dryRun: boolean; blockedReason?: string | null; methods: string[]; deliveryChannels: string[]; cfdiEnabled: false };
type TokuLink = {
  id: string; concept: string; amount: string; currency: string; customerName: string; customerEmail?: string;
  customerPhone?: string; status: string; dryRun: boolean; expiresAt?: string; quoteId?: string;
  offerRevisionId?: string; createdAt: string; deliveryStatus?: string;
};
type TokuTransaction = {
  id: string; amount: string; currency: string; status: string; method?: string; customerName?: string;
  customerEmail?: string; createdAt: string; failureReason?: string; providerReference?: string; linkId?: string;
  quoteId?: string; offerRevisionId?: string;
};
type TokuRefund = { id: string; amount: string; currency: string; status: string; reason?: string; createdAt: string; transactionId?: string };
type Overview = {
  gross: string; refunds: string; chargebacks: string; net: string; averageTicket: string; paidLinks: number;
  pendingLinks: number; expiredLinks: number; approvalRate: number; failureRate: number; attempts: number;
  series: Array<{ date: string; amount: string }>; methods: Array<{ method: string; amount: string }>;
  failures: Array<{ reason: string; count: number }>; denominator?: string;
};
type TokuEvent = { eventId: string; eventType: string; state: string; receivedAt: string; attempts: number; safeError?: string | null };
type TokuReconciliation = { id: string; resource: string; providerId?: string | null; state: string; detail: string; createdAt: string };
type TokuOperation = { id: string; kind: string; state: string; payloadHash: string; attempts: number; safeError?: string | null; createdAt: string };

const words = {
  en: {
    eyebrow: "PAYMENTS · TOKU MEXICO", title: "Toku operations", intro: "Payment links, verified collections and local ledger insights. Stripe remains available below.",
    overview: "Overview", links: "Payment links", transactions: "Transactions", refunds: "Refunds",
    dryRun: "Dry run", liveBlocked: "Live processing is unavailable", timezone: "Dates shown in America/Mexico_City",
    collected: "Gross receipts", refundsTotal: "Completed refunds", chargebacks: "Chargebacks", net: "Net collected",
    avg: "Average ticket", paid: "Paid links", pending: "Pending links", expired: "Expired links", approval: "Approval rate",
    failure: "Failure rate", attempts: "Attempts", revenue: "Collected revenue", revenueSub: "Daily verified receipts · MXN",
    methodBreakdown: "By method", failureReasons: "Failed attempts", fiscal: "CFDI foundations", fiscalText: "Fiscal details can be captured, but issuance remains disabled pending Facturama setup and approval.",
    capture: "Fiscal capture", disabled: "Disabled", noData: "No ledger activity in this period.", noFailures: "No failed attempts recorded.",
    create: "Create payment link", customer: "Customer", customerName: "Customer name", email: "Email", phone: "Phone",
    amount: "Amount (MXN)", concept: "Concept / description", quote: "Quote ID (optional)", revision: "Final offer revision (optional)",
    expires: "Expires at", methods: "Allowed methods", allMethods: "All configured methods (recommended)",
    delivery: "Delivery", copyOnly: "Copy only", emailDelivery: "Toku email", smsDelivery: "SMS", waDelivery: "WhatsApp",
    deliveryNote: "Only delivery channels enabled by Toku configuration are selectable. Copy is the default.",
    wantsInvoice: "Customer requests factura", generalPublic: "Público en general", fiscalDetails: "Fiscal details",
    rfc: "RFC", legalName: "Razón social", regime: "Régimen fiscal", postal: "Código postal fiscal", cfdiUse: "Uso de CFDI", billingEmail: "Billing email",
    createAction: "Create link", cancel: "Cancel", linkCreated: "Payment link created", createdDry: "Saved as a local dry-run operation; no Toku request was made.",
    linksIntro: "Create and manage full-amount payment requests.", search: "Search customer or concept", status: "Status", date: "Created",
    action: "Actions", view: "View details", emptyLinks: "No payment links yet", emptyLinksSub: "Create a payment link to request a customer payment.",
    loading: "Loading payment records…", loadError: "Could not load Toku payment data.", retry: "Retry", copy: "Copy branded link",
    copied: "Link copied", expire: "Expire link", resend: "Resend", unavailable: "Unavailable", localOnly: "Local record only",
    actionNotice: "Action notice", dismissNotice: "Dismiss notice",
    resendUnavailableNotice: "Toku delivery is unavailable for this channel. No message was sent. Use Copy link for a verified manual handoff.",
    resendSimulationNotice: "No provider message was sent in simulation. This link remains simulation-only and cannot collect a live payment.",
    expireApprovalNotice: "The local payment link is blocked immediately. Expiry at Toku is awaiting approval, so the remote provider session may remain open until approved.",
    detail: "Payment link details", transactionsLabel: "Transactions", documents: "Billing documents", operations: "Operations",
    quoteContext: "Quote / final offer", deliveryStatus: "Delivery status", close: "Close", filters: "Filters", from: "From", to: "To",
    method: "Method", customerFilter: "Customer", apply: "Apply filters", clear: "Clear", rows: "Rows per page",
    previous: "Previous", next: "Next", page: "Page", of: "of", noTransactions: "No transactions match these filters.",
    transactionDetail: "Transaction details", providerRef: "Provider reference", failureReason: "Failure reason", remaining: "Remaining refundable",
    requestRefund: "Request refund", refund: "Refund", refundAmount: "Refund amount", reason: "Reason", confirmRefund: "Confirm refund request",
    policyApprovalId: "Policy approval / cancellation ID", policyApprovalRequired: "Linked quote refunds require the approved cancellation or policy approval ID.",
    refundWarning: "This records a refund request with Toku. A pending or ambiguous result is not a completed refund.",
    reviewRefund: "Review refund", noRefunds: "No refund records yet.", refundsIntro: "Refunds are shown by their local operation outcome; pending and ambiguous are not treated as success.",
    csv: "Export CSV", exportError: "CSV export failed.", issued: "Issued", emit: "Emit CFDI", cancelCfdi: "Cancel CFDI", creditNote: "Credit note",
    cfdiPending: "Pending Facturama setup", required: "Required", saved: "Saved", publicGeneralNote: "For público en general, RFC XAXX010101000 and the registered fiscal details are used.",
    needsEmail: "Enter a valid email address.", needsPhone: "Enter a phone number for this delivery channel.", needsFiscal: "Complete fiscal data or select público en general.",
    nameRequired: "Customer name is required.", amountInvalid: "Enter a positive amount with up to two decimals.", conceptRequired: "Concept is required.",
    expiresRequired: "Choose a future expiration date.", fixForm: "Review the highlighted required fields.", noCustomer: "Customer not available",
    safeActionError: "Action could not be completed. No success was assumed.", pendingStatus: "Status pending verification",
    methodUnknown: "Other", publicLink: "Public checkout", expiration: "Expires", noDocuments: "No billing documents yet",
    confirmed: "I have reviewed the customer, amount, currency and remaining refundable balance.", confirm: "Confirm", failed: "Failed",
    today: "Today", last7: "7 days", last30: "30 days", custom: "Custom", seriesWindow: "Overview period",
    expirePrompt: "Expire this payment link?", expireDescription: "Customers will no longer be able to start payment from this link.",
    activity: "Webhook & reconciliation activity", webhookEvents: "Webhook events", reconciliation: "Reconciliation", noEvents: "No webhook events received yet.",
    noDiscrepancies: "No reconciliation issues recorded.", approvalRequired: "Approval required", approveOperation: "Approve operation",
    operationApproval: "Review operation approval", payloadHash: "Payload hash", evidence: "Approval evidence", evidenceHint: "Record the reason and operational authorization; minimum 10 characters.",
    approvalReview: "I reviewed the operation and its exact payload hash.", approve: "Approve", approvalRecorded: "Approval recorded. Execution remains subject to the guarded worker.",
    simulationImmutable: "Simulation-pending operations are immutable and cannot be released by approval.", safeError: "Safe diagnostic",
    fiscalSnapshot: "Fiscal data snapshot", publicGeneral: "Público en general", superOnly: "Super admin only", yes: "Yes", no: "No",
    approvalDescription: "This approves only this exact payload for guarded execution; it does not mark a payment successful.",
  },
  es: {
    eyebrow: "PAGOS · TOKU MÉXICO", title: "Operación Toku", intro: "Enlaces de pago, cobros verificados e información del libro local. Stripe sigue disponible abajo.",
    overview: "Resumen", links: "Enlaces de pago", transactions: "Transacciones", refunds: "Reembolsos",
    dryRun: "Simulación", liveBlocked: "Los cobros reales no están disponibles", timezone: "Fechas en America/Mexico_City",
    collected: "Cobros brutos", refundsTotal: "Reembolsos completados", chargebacks: "Contracargos", net: "Cobro neto",
    avg: "Ticket promedio", paid: "Enlaces pagados", pending: "Enlaces pendientes", expired: "Enlaces vencidos", approval: "Tasa de aprobación",
    failure: "Tasa de fallos", attempts: "Intentos", revenue: "Ingresos cobrados", revenueSub: "Cobros verificados por día · MXN",
    methodBreakdown: "Por método", failureReasons: "Intentos fallidos", fiscal: "Fundamentos CFDI", fiscalText: "Se pueden capturar datos fiscales; la emisión sigue deshabilitada hasta configurar Facturama y recibir aprobación.",
    capture: "Captura fiscal", disabled: "Deshabilitado", noData: "No hay actividad del libro en este periodo.", noFailures: "No hay intentos fallidos registrados.",
    create: "Crear enlace de pago", customer: "Cliente", customerName: "Nombre del cliente", email: "Correo", phone: "Teléfono",
    amount: "Monto (MXN)", concept: "Concepto / descripción", quote: "ID de cotización (opcional)", revision: "Revisión de oferta final (opcional)",
    expires: "Vence el", methods: "Métodos permitidos", allMethods: "Todos los métodos configurados (recomendado)",
    delivery: "Entrega", copyOnly: "Solo copiar", emailDelivery: "Correo Toku", smsDelivery: "SMS", waDelivery: "WhatsApp",
    deliveryNote: "Solo se pueden seleccionar los canales habilitados en la configuración de Toku. Copiar es la opción predeterminada.",
    wantsInvoice: "El cliente solicita factura", generalPublic: "Público en general", fiscalDetails: "Datos fiscales",
    rfc: "RFC", legalName: "Razón social", regime: "Régimen fiscal", postal: "Código postal fiscal", cfdiUse: "Uso de CFDI", billingEmail: "Correo de facturación",
    createAction: "Crear enlace", cancel: "Cancelar", linkCreated: "Enlace de pago creado", createdDry: "Guardado como operación local de simulación; no se envió ninguna solicitud a Toku.",
    linksIntro: "Crea y administra solicitudes de pago por el monto total.", search: "Buscar cliente o concepto", status: "Estado", date: "Creado",
    action: "Acciones", view: "Ver detalles", emptyLinks: "Aún no hay enlaces de pago", emptyLinksSub: "Crea un enlace para solicitar un pago al cliente.",
    loading: "Cargando registros de pago…", loadError: "No se pudieron cargar los datos de pago de Toku.", retry: "Reintentar", copy: "Copiar enlace de marca",
    copied: "Enlace copiado", expire: "Vencer enlace", resend: "Reenviar", unavailable: "No disponible", localOnly: "Solo registro local",
    actionNotice: "Aviso de acción", dismissNotice: "Cerrar aviso",
    resendUnavailableNotice: "La entrega de Toku no está disponible para este canal. No se envió ningún mensaje. Usa Copiar enlace para compartirlo manualmente de forma verificada.",
    resendSimulationNotice: "No se envió ningún mensaje al proveedor durante la simulación. Este enlace sigue en modo de simulación y no puede cobrar en vivo.",
    expireApprovalNotice: "El enlace local se bloquea de inmediato. El vencimiento en Toku espera aprobación, por lo que la sesión remota podría seguir abierta hasta aprobarse.",
    detail: "Detalles del enlace", transactionsLabel: "Transacciones", documents: "Documentos fiscales", operations: "Operaciones",
    quoteContext: "Cotización / oferta final", deliveryStatus: "Estado de entrega", close: "Cerrar", filters: "Filtros", from: "Desde", to: "Hasta",
    method: "Método", customerFilter: "Cliente", apply: "Aplicar filtros", clear: "Limpiar", rows: "Filas por página",
    previous: "Anterior", next: "Siguiente", page: "Página", of: "de", noTransactions: "Ninguna transacción coincide con estos filtros.",
    transactionDetail: "Detalles de transacción", providerRef: "Referencia del proveedor", failureReason: "Motivo del fallo", remaining: "Reembolsable restante",
    requestRefund: "Solicitar reembolso", refund: "Reembolso", refundAmount: "Monto del reembolso", reason: "Motivo", confirmRefund: "Confirmar solicitud",
    policyApprovalId: "ID de aprobación de política / cancelación", policyApprovalRequired: "Los reembolsos vinculados a cotización requieren el ID aprobado de cancelación o aprobación de política.",
    refundWarning: "Esto registra una solicitud de reembolso a Toku. Un resultado pendiente o ambiguo no es un reembolso completado.",
    reviewRefund: "Revisar reembolso", noRefunds: "Aún no hay reembolsos registrados.", refundsIntro: "Los reembolsos se muestran por resultado local; pendiente y ambiguo no se consideran exitosos.",
    csv: "Exportar CSV", exportError: "Falló la exportación CSV.", issued: "Emitido", emit: "Emitir CFDI", cancelCfdi: "Cancelar CFDI", creditNote: "Nota de crédito",
    cfdiPending: "Pendiente de configuración de Facturama", required: "Obligatorio", saved: "Guardado", publicGeneralNote: "Para público en general se usan RFC XAXX010101000 y los datos fiscales registrados.",
    needsEmail: "Ingresa un correo válido.", needsPhone: "Ingresa un teléfono para este canal de entrega.", needsFiscal: "Completa los datos fiscales o selecciona público en general.",
    nameRequired: "El nombre del cliente es obligatorio.", amountInvalid: "Ingresa un monto positivo con hasta dos decimales.", conceptRequired: "El concepto es obligatorio.",
    expiresRequired: "Selecciona una fecha de vencimiento futura.", fixForm: "Revisa los campos obligatorios resaltados.", noCustomer: "Cliente no disponible",
    safeActionError: "No se pudo completar la acción. No se asumió ningún éxito.", pendingStatus: "Estado pendiente de verificación",
    methodUnknown: "Otro", publicLink: "Pago público", expiration: "Vence", noDocuments: "Aún no hay documentos fiscales",
    confirmed: "Revisé el cliente, monto, moneda y saldo restante reembolsable.", confirm: "Confirmar", failed: "Fallido",
    today: "Hoy", last7: "7 días", last30: "30 días", custom: "Personalizado", seriesWindow: "Periodo del resumen",
    expirePrompt: "¿Vencer este enlace de pago?", expireDescription: "Los clientes ya no podrán iniciar el pago con este enlace.",
    activity: "Actividad de webhooks y conciliación", webhookEvents: "Eventos webhook", reconciliation: "Conciliación", noEvents: "Aún no se reciben eventos webhook.",
    noDiscrepancies: "No hay incidencias de conciliación registradas.", approvalRequired: "Requiere aprobación", approveOperation: "Aprobar operación",
    operationApproval: "Revisar aprobación de operación", payloadHash: "Hash del contenido", evidence: "Evidencia de aprobación", evidenceHint: "Registra el motivo y autorización operativa; mínimo 10 caracteres.",
    approvalReview: "Revisé la operación y el hash exacto del contenido.", approve: "Aprobar", approvalRecorded: "Aprobación registrada. La ejecución sigue sujeta al trabajador protegido.",
    simulationImmutable: "Las operaciones de simulación pendiente son inmutables y no se pueden liberar con una aprobación.", safeError: "Diagnóstico seguro",
    fiscalSnapshot: "Instantánea de datos fiscales", publicGeneral: "Público en general", superOnly: "Solo superadministración", yes: "Sí", no: "No",
    approvalDescription: "Esto aprueba únicamente este contenido exacto para su ejecución protegida; no marca el pago como exitoso.",
  },
} satisfies Record<Lang, Record<string, string>>;

const txKey = ["/api/admin/toku/transactions"];
function text(lang: Lang, key: keyof typeof words.en) { return words[lang][key]; }
const tokuGateReasons: Record<string, string> = {
  migration: "outbound_paused", missing_key: "toku_not_configured",
  activation_required: "toku_approval_required", account_setup: "toku_account_setup",
};
function tokuBlockedText(reason: string, lang: Lang) {
  return tokuGateReasons[reason] ? serviceReasonText(tokuGateReasons[reason], lang === "es").replace(/\.$/, "") : reason.replace(/[_-]+/g, " ");
}
function money(value: string | number | undefined, currency = "MXN", lang: Lang = "es") {
  return presentationNumberFormatter(lang, { style: "currency", currency, minimumFractionDigits: 2 }).format(value);
}
function localDate(value: string | undefined, lang: Lang) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(lang === "es" ? "es-MX" : "en-US", {
    timeZone: "America/Mexico_City", dateStyle: "medium", timeStyle: "short",
  }).format(date);
}
function mexicoLocalDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return new Date(value);
  const [, year, month, day, hour, minute] = match;
  const desired = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  let result = desired;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(result));
    const part = (name: string) => parts.find((entry) => entry.type === name)?.value || "0";
    const represented = Date.UTC(Number(part("year")), Number(part("month")) - 1, Number(part("day")), Number(part("hour")), Number(part("minute")));
    result += desired - represented;
  }
  return new Date(result);
}
function isOpenStatus(status: string) { return /^(open|pending)$/i.test(status); }
const statusLabels: Record<Lang, Record<string, string>> = {
  en: {
    open: "Open · awaiting payment", pending: "Pending verification", processing: "Processing", in_progress: "In progress",
    paid: "Paid", completed: "Completed", succeeded: "Successful", successful: "Successful", failed: "Failed",
    declined: "Declined", provider_declined: "Declined by provider", expired: "Expired", superseded: "Superseded",
    voided: "Voided", cancelled: "Cancelled", canceled: "Cancelled", requested: "Requested · awaiting provider",
    approval_required: "Approval required", approved: "Approved · worker gated", simulation_pending: "Simulation pending · not sent",
    simulation_requested: "Simulation request recorded", simulation_not_sent: "Not sent · simulation",
    quarantined: "Quarantined for review", unknown: "Unknown event or state", review: "Needs review",
    provider_replay_required: "Provider replay required", unavailable: "Unavailable", not_sent: "Not sent",
    ambiguous: "Ambiguous · review before retry", successful_refund: "Refund completed", refund_successful: "Refund completed",
    refund_pending: "Refund pending", refund_failed: "Refund failed", refunded: "Refunded", partially_refunded: "Partially refunded",
    chargeback: "Chargeback", chargeback_reversed: "Chargeback reversed", received: "Received", verified: "Verified",
    sent: "Sent", delivered: "Delivered", queued: "Queued", delivery_pending: "Delivery pending", delivery_unavailable: "Delivery unavailable",
    delivery_failed: "Delivery failed", copy: "Copy link", copy_only: "Copy only", email: "Email", sms: "SMS", whatsapp: "WhatsApp",
    reconciliation_required: "Reconciliation required", reconciled: "Reconciled", discrepancy: "Discrepancy", mismatch: "Mismatch",
    simulation_blocked: "Blocked · simulation", blocked: "Blocked", rejected: "Rejected", ignored: "Ignored", replay_required: "Replay required",
  },
  es: {
    open: "Abierto · pendiente de pago", pending: "Pendiente de verificación", processing: "En proceso", in_progress: "En curso",
    paid: "Pagado", completed: "Completado", succeeded: "Exitoso", successful: "Exitoso", failed: "Fallido",
    declined: "Rechazado", provider_declined: "Rechazado por el proveedor", expired: "Vencido", superseded: "Reemplazado",
    voided: "Anulado", cancelled: "Cancelado", canceled: "Cancelado", requested: "Solicitado · en espera del proveedor",
    approval_required: "Requiere aprobación", approved: "Aprobado · ejecución protegida", simulation_pending: "Simulación pendiente · no enviado",
    simulation_requested: "Solicitud de simulación registrada", simulation_not_sent: "No enviado · simulación",
    quarantined: "En cuarentena para revisión", unknown: "Evento o estado desconocido", review: "Requiere revisión",
    provider_replay_required: "Se requiere reenvío del proveedor", unavailable: "No disponible", not_sent: "No enviado",
    ambiguous: "Resultado ambiguo · revisar antes de reintentar", successful_refund: "Reembolso completado", refund_successful: "Reembolso completado",
    refund_pending: "Reembolso pendiente", refund_failed: "Reembolso fallido", refunded: "Reembolsado", partially_refunded: "Reembolso parcial",
    chargeback: "Contracargo", chargeback_reversed: "Contracargo revertido", received: "Recibido", verified: "Verificado",
    sent: "Enviado", delivered: "Entregado", queued: "En cola", delivery_pending: "Entrega pendiente", delivery_unavailable: "Entrega no disponible",
    delivery_failed: "Entrega fallida", copy: "Copiar enlace", copy_only: "Solo copiar", email: "Correo", sms: "SMS", whatsapp: "WhatsApp",
    reconciliation_required: "Requiere conciliación", reconciled: "Conciliado", discrepancy: "Discrepancia", mismatch: "Inconsistencia",
    simulation_blocked: "Bloqueado · simulación", blocked: "Bloqueado", rejected: "Rechazado", ignored: "Ignorado", replay_required: "Requiere reenvío",
  },
};
const diagnosticLabels: Record<Lang, Record<string, string>> = {
  en: {
    resend_unavailable: "Toku message delivery is not enabled for this channel.",
    simulation_not_sent: "No provider message was sent because this operation is simulation-only.",
    outbound_blocked: "Outbound provider actions are blocked by the current safety gate.",
    approval_required: "A super-admin approval is required before this operation can proceed.",
    refund_policy_approval_required: "The linked quote requires its approved cancellation or policy approval ID.",
    refund_limit: "The refund exceeds the remaining refundable amount.",
    delivery_not_enabled: "This delivery channel is not enabled; copy the branded link instead.",
    method_not_enabled: "This payment method is not enabled in Toku account configuration.",
    offer_link_exists: "A payment link already exists for this final-offer revision.",
    provider_replay_required: "Ask Toku to replay the event; do not infer a successful payment.",
    signature_invalid: "Webhook signature verification failed.",
    invalid_signature: "Webhook signature verification failed.",
    unknown_event: "The event type is not recognized and has been retained for review.",
    payload_mismatch: "The operation payload differs from its approved evidence.",
    provider_fact_mismatch: "Provider facts did not match the local payment record.",
    duplicate_event: "This event was already received and was not counted again.",
    not_found: "The requested payment record was not found.",
    identity_conflict: "The idempotency key was reused with different operation data.",
    operation_failed: "The operation did not complete; review its safe diagnostic before retrying.",
    webhook_quarantined: "The webhook was retained in quarantine and has not changed financial state.",
    cfdi_disabled: "CFDI issuance is disabled pending approved Facturama setup.",
    network_error: "Provider connectivity could not be confirmed.",
  },
  es: {
    resend_unavailable: "La entrega de mensajes de Toku no está habilitada para este canal.",
    simulation_not_sent: "No se envió ningún mensaje al proveedor porque esta operación es solo de simulación.",
    outbound_blocked: "Las acciones salientes están bloqueadas por la protección actual.",
    approval_required: "Se requiere aprobación de una persona superadministradora para continuar.",
    refund_policy_approval_required: "La cotización vinculada requiere el ID aprobado de cancelación o aprobación de política.",
    refund_limit: "El reembolso supera el saldo reembolsable restante.",
    delivery_not_enabled: "Este canal de entrega no está habilitado; copia el enlace de marca.",
    method_not_enabled: "Este método de pago no está habilitado en la configuración de Toku.",
    offer_link_exists: "Ya existe un enlace de pago para esta revisión de oferta final.",
    provider_replay_required: "Solicita a Toku el reenvío del evento; no deduzcas que el pago fue exitoso.",
    signature_invalid: "Falló la verificación de la firma del webhook.",
    invalid_signature: "Falló la verificación de la firma del webhook.",
    unknown_event: "El tipo de evento no se reconoce y quedó retenido para revisión.",
    payload_mismatch: "El contenido de la operación no coincide con la evidencia aprobada.",
    provider_fact_mismatch: "Los datos del proveedor no coinciden con el registro de pago local.",
    duplicate_event: "Este evento ya se recibió y no se volvió a contabilizar.",
    not_found: "No se encontró el registro de pago solicitado.",
    identity_conflict: "La clave de idempotencia se reutilizó con datos distintos.",
    operation_failed: "La operación no se completó; revisa el diagnóstico seguro antes de reintentar.",
    webhook_quarantined: "El webhook quedó en cuarentena y no modificó el estado financiero.",
    cfdi_disabled: "La emisión CFDI está deshabilitada hasta aprobar la configuración de Facturama.",
    network_error: "No se pudo confirmar la conexión con el proveedor.",
  },
};
function statusLabel(status: string, lang: Lang) {
  const normalized = (status || "unknown").toLowerCase();
  return statusLabels[lang][normalized] || `${lang === "es" ? "Otro estado" : "Other status"} · ${normalized.replace(/[_-]+/g, " ")}`;
}
function diagnosticLabel(code: string, lang: Lang) {
  const normalized = (code || "").trim();
  if (!normalized) return "";
  const codeKey = normalized.split(/[:\s]/, 1)[0].toLowerCase();
  if (diagnosticLabels[lang][codeKey]) return diagnosticLabels[lang][codeKey];
  if (!/^[a-z0-9_.-]+$/i.test(normalized)) return normalized;
  return `${lang === "es" ? "Diagnóstico adicional" : "Additional diagnostic"} · ${normalized.replace(/[_-]+/g, " ")}`;
}
function operationLabel(kind: string, lang: Lang) {
  const labels: Record<Lang, Record<string, string>> = {
    en: { create_link: "Create payment link", create_payment_link: "Create payment link", copy_link: "Copy payment link", copy: "Copy payment link", expire_link: "Expire payment link", expire: "Expire payment link", resend_link: "Resend payment link", resend: "Resend payment link", send_link: "Send payment link", request_refund: "Request refund", refund_request: "Request refund", refund: "Refund", approve_operation: "Approve operation", emit_cfdi: "Issue CFDI", cancel_cfdi: "Cancel CFDI" },
    es: { create_link: "Crear enlace de pago", create_payment_link: "Crear enlace de pago", copy_link: "Copiar enlace de pago", copy: "Copiar enlace de pago", expire_link: "Vencer enlace de pago", expire: "Vencer enlace de pago", resend_link: "Reenviar enlace de pago", resend: "Reenviar enlace de pago", send_link: "Enviar enlace de pago", request_refund: "Solicitar reembolso", refund_request: "Solicitar reembolso", refund: "Reembolso", approve_operation: "Aprobar operación", emit_cfdi: "Emitir CFDI", cancel_cfdi: "Cancelar CFDI" },
  };
  return labels[lang][kind] || `${lang === "es" ? "Operación" : "Operation"} · ${kind.replace(/[_-]+/g, " ")}`;
}
function queryString(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value !== "" && value !== undefined) search.set(key, String(value)); });
  return search.toString();
}
function makeKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure idempotency key generation is unavailable.");
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const memoryIntentKeys = new Map<string, string>();
async function stableIntentKey(kind: string, payload: unknown) {
  const serialized = JSON.stringify(payload);
  const digestBytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(serialized));
  const digest = Array.from(new Uint8Array(digestBytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const storageKey = `ruku:toku:intent:${kind}:${digest}`;
  const memoryKey = `${kind}:${digest}`;
  const cached = memoryIntentKeys.get(memoryKey);
  if (cached) return cached;
  try {
    const stored = sessionStorage.getItem(storageKey);
    if (stored) { memoryIntentKeys.set(memoryKey, stored); return stored; }
  } catch { /* Keep only the in-memory idempotency fallback if storage is unavailable. */ }
  const key = makeKey();
  memoryIntentKeys.set(memoryKey, key);
  try { sessionStorage.setItem(storageKey, key); } catch { /* No payload or customer data is persisted. */ }
  return key;
}
function StatusPill({ status, lang = "en" }: { status: string; lang?: Lang }) {
  const tone = /paid|completed|success|succeeded|issued/i.test(status) ? "border-emerald-300 bg-emerald-50 text-emerald-800"
    : /fail|declin|error/i.test(status) ? "border-rose-300 bg-rose-50 text-rose-800"
      : /expired|void|cancel/i.test(status) ? "border-stone-300 bg-stone-100 text-stone-700"
        : "border-amber-300 bg-amber-50 text-amber-800";
  return <Badge variant="outline" className={`font-medium ${tone}`}>{statusLabel(status, lang)}</Badge>;
}
function LoadingRows({ lang }: { lang: Lang }) { return <div className="space-y-3 p-1" aria-label={text(lang, "loading")}><div className="workspace-skeleton h-12"/><div className="workspace-skeleton h-12"/><div className="workspace-skeleton h-12"/></div>; }
function ErrorBlock({ message, retry, lang }: { message: string; retry: () => void; lang: Lang }) {
  return <Alert variant="destructive"><AlertCircle className="h-4 w-4"/><AlertDescription className="flex flex-wrap items-center justify-between gap-3">{message}<Button size="sm" variant="outline" onClick={retry}>{text(lang, "retry")}</Button></AlertDescription></Alert>;
}

type CreateValues = {
  customerName: string; customerEmail: string; customerPhone: string; amount: string; concept: string; quoteId: string;
  offerRevisionId: string; expiresAt: string; delivery: string; methods: string[]; wantsFactura: boolean; publicoGeneral: boolean;
  fiscal: { rfc: string; razonSocial: string; regimenFiscal: string; codigoPostalFiscal: string; usoCfdi: string; billingEmail: string };
};
const initialValues: CreateValues = {
  customerName: "", customerEmail: "", customerPhone: "", amount: "", concept: "", quoteId: "", offerRevisionId: "",
  expiresAt: "", delivery: "copy", methods: [], wantsFactura: false, publicoGeneral: false,
  fiscal: { rfc: "", razonSocial: "", regimenFiscal: "", codigoPostalFiscal: "", usoCfdi: "", billingEmail: "" },
};

export function TokuPayments({ lang }: { lang: Lang }) {
  const w = (key: keyof typeof words.en) => text(lang, key);
  const { toast } = useToast();
  const { user: currentUser, sessionData: currentIdentity, isImpersonated } = useAuth();
  const activeRole = isImpersonated ? currentIdentity?.operatorAccess?.activePlatformRole : currentUser?.activePlatformRole;
  const activePermissions = isImpersonated ? currentIdentity?.operatorAccess?.effectivePermissions : currentUser?.effectivePermissions;
  const canApproveOperations = activeRole === "super_admin" && !!activePermissions?.includes("*");
  const client = useQueryClient();
  const [tab, setTab] = useState("overview");
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [values, setValues] = useState<CreateValues>(initialValues);
  const actionKeysRef = useRef(new Map<string, string>());
  const [detailId, setDetailId] = useState<string | null>(null);
  const [expireLinkId, setExpireLinkId] = useState<string | null>(null);
  const [transactionId, setTransactionId] = useState<string | null>(null);
  const [refundTx, setRefundTx] = useState<{ id: string; amount: string; currency: string; remaining: string; customer?: string; quoteId?: string } | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [policyApprovalId, setPolicyApprovalId] = useState("");
  const [refundConfirmed, setRefundConfirmed] = useState(false);
  const [chartRange, setChartRange] = useState<"today" | "7d" | "30d" | "custom">("30d");
  const [chartCustom, setChartCustom] = useState({ from: "", to: "" });
  const [filters, setFilters] = useState({ from: "", to: "", status: "", method: "", customer: "", page: 1, pageSize: 10 });
  const [draftFilters, setDraftFilters] = useState({ from: "", to: "", status: "", method: "", customer: "" });
  const [linkSearch, setLinkSearch] = useState("");
  const mexicoToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const rangeDaysBack = chartRange === "7d" ? 6 : chartRange === "30d" ? 29 : 0;
  const overviewFrom = chartRange === "custom" ? chartCustom.from : rangeDaysBack
    ? (() => { const day = new Date(`${mexicoToday}T12:00:00Z`); day.setUTCDate(day.getUTCDate() - rangeDaysBack); return day.toISOString().slice(0, 10); })()
    : mexicoToday;
  const overviewTo = chartRange === "custom" ? chartCustom.to : mexicoToday;
  const overviewParams = useMemo(() => queryString({ from: overviewFrom, to: overviewTo }), [overviewFrom, overviewTo]);

  const config = useQuery<TokuConfig>({ queryKey: ["/api/admin/toku/config"] });
  const overview = useQuery<Overview>({
    queryKey: ["/api/admin/toku/overview", overviewParams],
    queryFn: async () => (await apiRequest("GET", `/api/admin/toku/overview?${overviewParams}`)).json(),
  });
  const links = useQuery<{ items: TokuLink[]; total: number }>({ queryKey: ["/api/admin/toku/links"] });
  const events = useQuery<{ items: TokuEvent[]; reconciliation: TokuReconciliation[] }>({
    queryKey: ["/api/admin/toku/events"],
    queryFn: async () => (await apiRequest("GET", "/api/admin/toku/events?page=1&pageSize=8")).json(),
  });
  const [approvalOperation, setApprovalOperation] = useState<TokuOperation | null>(null);
  const [approvalEvidence, setApprovalEvidence] = useState("");
  const [approvalReviewed, setApprovalReviewed] = useState(false);
  const transactionParams = useMemo(() => queryString(filters), [filters]);
  const transactions = useQuery<{ items: TokuTransaction[]; total: number }>({
    queryKey: [...txKey, transactionParams],
    queryFn: async () => (await apiRequest("GET", `/api/admin/toku/transactions?${transactionParams}`)).json(),
  });
  const refunds = useQuery<{ items: TokuRefund[]; total: number }>({ queryKey: ["/api/admin/toku/refunds"] });
  const linkDetail = useQuery<any>({
    queryKey: ["/api/admin/toku/links", detailId],
    enabled: !!detailId,
    queryFn: async () => (await apiRequest("GET", `/api/admin/toku/links/${detailId}`)).json(),
  });
  const txDetail = useQuery<any>({
    queryKey: ["/api/admin/toku/transactions", transactionId],
    enabled: !!transactionId,
    queryFn: async () => (await apiRequest("GET", `/api/admin/toku/transactions/${transactionId}`)).json(),
  });
  const approveMutation = useMutation({
    mutationFn: async () => {
      if (!approvalOperation || !canApproveOperations || approvalOperation.state !== "approval_required"
        || approvalEvidence.trim().length < 10 || !approvalReviewed) throw new Error(w("safeActionError"));
      return (await apiRequest("POST", `/api/admin/toku/operations/${approvalOperation.id}/approve`, {
        payloadHash: approvalOperation.payloadHash, evidence: approvalEvidence.trim(),
      })).json();
    },
    onSuccess: () => {
      if (detailId) client.invalidateQueries({ queryKey: ["/api/admin/toku/links", detailId] });
      client.invalidateQueries({ queryKey: ["/api/admin/toku/events"] });
      setApprovalOperation(null); setApprovalEvidence(""); setApprovalReviewed(false);
      toast({ title: w("approvalRecorded") });
    },
    onError: () => toast({ title: w("safeActionError"), variant: "destructive" }),
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.customerEmail);
      const amount = Number(values.amount);
      const date = mexicoLocalDate(values.expiresAt);
      const fiscalComplete = values.publicoGeneral || (
        !!values.fiscal.rfc.trim() && !!values.fiscal.razonSocial.trim() && !!values.fiscal.regimenFiscal.trim()
        && !!values.fiscal.codigoPostalFiscal.trim() && !!values.fiscal.usoCfdi.trim() && !!values.fiscal.billingEmail.trim()
      );
      if (!values.customerName.trim()) throw new Error(w("nameRequired"));
      if (!Number.isFinite(amount) || amount <= 0 || !/^\d+(\.\d{1,2})?$/.test(values.amount)) throw new Error(w("amountInvalid"));
      if (!values.concept.trim()) throw new Error(w("conceptRequired"));
      if (!values.expiresAt || Number.isNaN(date.getTime()) || date <= new Date()) throw new Error(w("expiresRequired"));
      if (values.delivery === "email" && !emailValid) throw new Error(w("needsEmail"));
      if (values.delivery !== "copy" && values.delivery !== "email" && !values.customerPhone.trim()) throw new Error(w("needsPhone"));
      if (values.delivery !== "copy" && !(config.data?.deliveryChannels || []).includes(values.delivery)) throw new Error(w("deliveryNote"));
      if (values.wantsFactura && !fiscalComplete) throw new Error(w("needsFiscal"));
      const intent = {
        customerName: values.customerName.trim(), customerEmail: values.customerEmail.trim(),
        customerPhone: values.customerPhone.trim(), amount: values.amount, concept: values.concept.trim(),
        ...(values.quoteId.trim() ? { quoteId: values.quoteId.trim() } : {}),
        ...(values.offerRevisionId.trim() ? { offerRevisionId: values.offerRevisionId.trim() } : {}),
        expiresAt: date.toISOString(), methods: values.methods, delivery: values.delivery as "copy" | "email" | "sms" | "whatsapp",
        wantsFactura: values.wantsFactura, publicoGeneral: values.publicoGeneral, fiscal: values.fiscal,
      };
      const body = { ...intent, key: await stableIntentKey("create", intent) };
      return await (await apiRequest("POST", "/api/admin/toku/links", body)).json() as TokuLink;
    },
    onSuccess: (created) => {
      client.invalidateQueries({ queryKey: ["/api/admin/toku/links"] });
      client.invalidateQueries({ queryKey: ["/api/admin/toku/overview"] });
      setCreateOpen(false); setCreateError(""); setValues(initialValues);
      toast({ title: w("linkCreated"), description: created.dryRun ? w("createdDry") : undefined });
      if (created.id) setDetailId(created.id);
    },
    onError: (err: Error) => {
      const known = [w("nameRequired"), w("amountInvalid"), w("conceptRequired"), w("expiresRequired"), w("needsEmail"), w("needsPhone"), w("needsFiscal"), w("deliveryNote")];
      setCreateError(known.includes(err.message) ? err.message : w("safeActionError"));
    },
  });
  const linkAction = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "copy" | "expire" | "resend" }) => {
      const key = `${id}:${action}`;
      if (!actionKeysRef.current.has(key)) actionKeysRef.current.set(key, makeKey());
      const response = await apiRequest("POST", `/api/admin/toku/links/${id}/${action}`, { key: actionKeysRef.current.get(key) });
      const result = await response.json();
      if (action === "copy") {
        const path = result.path;
        if (typeof path === "string" && path.startsWith("/pay/toku/")) await navigator.clipboard.writeText(`${window.location.origin}${path}`);
      }
      return { result, action };
    },
    onSuccess: ({ action, result }, variables) => {
      actionKeysRef.current.delete(`${variables.id}:${action}`);
      client.invalidateQueries({ queryKey: ["/api/admin/toku/links"] });
      if (detailId) client.invalidateQueries({ queryKey: ["/api/admin/toku/links", detailId] });
      if (action === "expire") setExpireLinkId(null);
      if (action === "resend" && (result?.code === "resend_unavailable" || result?.state === "unavailable" || result?.state === "simulation_not_sent")) {
        setActionNotice(result?.state === "simulation_not_sent" ? w("resendSimulationNotice") : w("resendUnavailableNotice"));
        return;
      }
      if (action === "expire" && result?.state === "approval_required") {
        setActionNotice(w("expireApprovalNotice"));
        return;
      }
      setActionNotice("");
      const key = action === "copy" ? "copied" : action === "expire" ? "expire" : "resend";
      toast({ title: w(key) });
    },
    onError: () => toast({ title: w("safeActionError"), variant: "destructive" }),
  });
  const refundMutation = useMutation({
    mutationFn: async () => {
      if (!refundTx || !refundConfirmed || !refundReason.trim()) throw new Error(w("safeActionError"));
      const amount = Number(refundAmount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > Number(refundTx.remaining)) throw new Error(w("amountInvalid"));
      if (refundTx.quoteId && !policyApprovalId.trim()) throw new Error(w("policyApprovalRequired"));
      const intent = {
        amount: refundAmount, reason: refundReason.trim(), confirmed: true,
        ...(policyApprovalId.trim() ? { policyApprovalId: policyApprovalId.trim() } : {}),
      };
      const key = await stableIntentKey(`refund:${refundTx.id}`, intent);
      return (await apiRequest("POST", `/api/admin/toku/transactions/${refundTx.id}/refunds`, { ...intent, key })).json();
    },
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["/api/admin/toku/refunds"] });
      client.invalidateQueries({ queryKey: txKey });
      client.invalidateQueries({ queryKey: ["/api/admin/toku/transactions", transactionId] });
      client.invalidateQueries({ queryKey: ["/api/admin/toku/overview"] });
      setRefundTx(null); setRefundConfirmed(false); setRefundAmount(""); setRefundReason(""); setPolicyApprovalId("");
      toast({ title: w("pendingStatus") });
    },
    onError: (error: Error) => toast({ title: [w("amountInvalid"), w("safeActionError")].includes(error.message) ? error.message : w("safeActionError"), variant: "destructive" }),
  });
  const exportCsv = async () => {
    try {
      const res = await apiRequest("GET", `/api/admin/toku/export.csv?${queryString({ ...filters, lang })}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = `toku-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
    } catch { toast({ title: w("exportError"), variant: "destructive" }); }
  };
  const refreshAll = () => {
    void config.refetch(); void overview.refetch(); void links.refetch(); void transactions.refetch(); void refunds.refetch(); void events.refetch();
  };
  const openRefund = (row: any) => {
    const transaction = row.transaction || row;
    const id = transaction.id;
    const remaining = String(row.remainingRefundable ?? transaction.remainingRefundable ?? transaction.amount ?? "0");
    setRefundTx({
      id, amount: String(transaction.amount ?? "0"), currency: transaction.currency ?? "MXN", remaining,
      customer: transaction.customerName || row.link?.customerName || row.link?.customerEmail,
      quoteId: row.link?.quoteId || transaction.quoteId || undefined,
    });
    setRefundAmount(remaining); setRefundReason(""); setPolicyApprovalId(""); setRefundConfirmed(false);
  };
  const filteredLinks = (links.data?.items || []).filter((link) => !linkSearch || `${link.customerName} ${link.concept} ${link.customerEmail || ""}`.toLowerCase().includes(linkSearch.toLowerCase()));

  const summary = overview.data;
  const chartRows = (summary?.series || []).map((row) => ({ ...row, amountNumber: Number(row.amount) || 0 }));
  const chartTable = chartRows.filter((row) => (!overviewFrom || row.date >= overviewFrom) && (!overviewTo || row.date <= overviewTo));
  const chartDescription = chartTable.length
    ? `${chartTable.length} ${lang === "es" ? "días con registros" : "days with records"}; ${w("revenueSub")}.`
    : w("noData");
  const amountMetric = (key: keyof Overview) => typeof summary?.[key] === "string" ? summary[key] as string : "0";
  const metricItems = [
    { label: w("collected"), value: money(amountMetric("gross"), "MXN", lang), accent: "text-[#4e2069]" },
    { label: w("refundsTotal"), value: money(amountMetric("refunds"), "MXN", lang), accent: "text-[#9b473d]" },
    { label: w("chargebacks"), value: money(amountMetric("chargebacks"), "MXN", lang), accent: "text-[#9b473d]" },
    { label: w("net"), value: money(amountMetric("net"), "MXN", lang), accent: "text-[#1e6b50]" },
  ];

  return (
    <section className="space-y-5" aria-label="Toku payment administration">
      <TokuSetupStatus lang={lang}/>
      <div className="relative overflow-hidden rounded-2xl border border-[#d9d0df] bg-[#f4eff7] p-5 sm:p-6">
        <div className="absolute -right-8 -top-10 h-44 w-44 rounded-full border border-[#4e2069]/15 shadow-[0_0_0_20px_rgba(78,32,105,.035),0_0_0_42px_rgba(78,32,105,.025)]" aria-hidden="true"/>
        <div className="relative flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <div className="workspace-kicker">{w("eyebrow")}</div>
            <h2 className="mt-1 text-2xl font-bold text-[#24152e] sm:text-3xl">{w("title")}</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[#6d6075]">{w("intro")}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Badge variant="outline" className={config.data?.dryRun ? "border-amber-400 bg-amber-50 text-amber-900" : "border-emerald-300 bg-emerald-50 text-emerald-800"}>
              <ShieldCheck className="mr-1 h-3.5 w-3.5"/>{config.data?.dryRun ? w("dryRun") : (lang === "es" ? "Configurado" : "Configured")}
            </Badge>
            <Button variant="outline" size="sm" onClick={refreshAll} aria-label={w("retry")}><RefreshCw className="h-4 w-4"/></Button>
            <Button onClick={() => { setCreateError(""); setCreateOpen(true); }} disabled={config.isLoading || config.isError} className="bg-[#ff6c00] text-[#24152e] hover:bg-[#eb6400]">
              <Plus className="mr-2 h-4 w-4"/>{w("create")}
            </Button>
          </div>
        </div>
        {config.data?.dryRun && <div className="relative mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50/90 px-3 py-2.5 text-sm text-amber-950">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0"/><span>{config.data.blockedReason ? tokuBlockedText(config.data.blockedReason, lang) : w("liveBlocked")}. {w("createdDry")}</span>
        </div>}
        <div className="relative mt-3 text-xs text-[#6d6075]">{w("timezone")}</div>
      </div>
      {config.isError && <ErrorBlock message={w("loadError")} retry={() => void config.refetch()} lang={lang}/>}
      {actionNotice && <Alert role="status" aria-live="polite" className="border-amber-300 bg-amber-50 text-amber-950">
        <AlertCircle className="h-4 w-4"/><AlertDescription className="flex w-full items-start justify-between gap-3">
          <span><strong>{w("actionNotice")}:</strong> {actionNotice}</span>
          <Button variant="ghost" size="icon" className="-mt-2 -mr-2 shrink-0 text-amber-950 hover:bg-amber-100" aria-label={w("dismissNotice")} onClick={() => setActionNotice("")}><X className="h-4 w-4"/></Button>
        </AlertDescription>
      </Alert>}
      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="grid h-auto w-full grid-cols-2 gap-1 rounded-xl bg-[#eee8f1] p-1 sm:grid-cols-4">
          <TabsTrigger className="gap-2 rounded-lg data-[state=active]:bg-card data-[state=active]:text-[#4e2069]" value="overview"><CircleDollarSign className="h-4 w-4"/>{w("overview")}</TabsTrigger>
          <TabsTrigger className="gap-2 rounded-lg data-[state=active]:bg-card data-[state=active]:text-[#4e2069]" value="links"><Link2 className="h-4 w-4"/>{w("links")}</TabsTrigger>
          <TabsTrigger className="gap-2 rounded-lg data-[state=active]:bg-card data-[state=active]:text-[#4e2069]" value="transactions"><ArrowUpRight className="h-4 w-4"/>{w("transactions")}</TabsTrigger>
          <TabsTrigger className="gap-2 rounded-lg data-[state=active]:bg-card data-[state=active]:text-[#4e2069]" value="refunds"><RotateCcw className="h-4 w-4"/>{w("refunds")}</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="space-y-4">
          {overview.isLoading ? <LoadingRows lang={lang}/> : overview.isError ? <ErrorBlock message={w("loadError")} retry={() => void overview.refetch()} lang={lang}/> : <>
            <Card className="workspace-card">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4">
                <div><div className="text-sm font-semibold">{w("seriesWindow")}</div><div className="text-xs text-muted-foreground">{w("timezone")}</div></div>
                <div className="flex flex-wrap items-center gap-1">
                  {(["today", "7d", "30d", "custom"] as const).map((range) => <Button key={range} size="sm" variant={chartRange === range ? "default" : "outline"} className="h-8 px-2.5 text-xs" onClick={() => setChartRange(range)}>{w(range === "today" ? "today" : range === "7d" ? "last7" : range === "30d" ? "last30" : "custom")}</Button>)}
                  {chartRange === "custom" && <div className="ml-2 flex flex-wrap items-center gap-2"><Label className="text-xs">{w("from")}</Label><Input aria-label={w("from")} type="date" className="h-8 w-auto" value={chartCustom.from} onChange={(e) => setChartCustom({ ...chartCustom, from: e.target.value })}/><Label className="text-xs">{w("to")}</Label><Input aria-label={w("to")} type="date" className="h-8 w-auto" value={chartCustom.to} onChange={(e) => setChartCustom({ ...chartCustom, to: e.target.value })}/></div>}
                </div>
              </CardContent>
            </Card>
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              {metricItems.map((metric, index) => <Card key={metric.label} className={`workspace-card ${index === 3 ? "bg-[#f5f8f4]" : ""}`}>
                <CardContent className="p-4 sm:p-5"><div className="text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{metric.label}</div><div className={`mt-2 font-mono text-xl font-semibold tracking-tight sm:text-2xl ${metric.accent}`}>{metric.value}</div></CardContent>
              </Card>)}
            </div>
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(280px,.8fr)]">
              <Card className="workspace-card">
                <CardHeader className="pb-1"><CardTitle>{w("revenue")}</CardTitle><CardDescription>{w("revenueSub")}</CardDescription></CardHeader>
                <CardContent>
                  <div role="img" aria-label={`${w("revenue")}. ${chartDescription}`} className="h-64 w-full" tabIndex={0}>
                    {chartTable.length ? <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chartTable} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                        <defs><linearGradient id="tokuRevenueFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#ff6c00" stopOpacity={0.25}/><stop offset="100%" stopColor="#ff6c00" stopOpacity={0.015}/></linearGradient></defs>
                        <CartesianGrid vertical={false} stroke="#e9e2eb" strokeDasharray="3 5"/>
                        <XAxis dataKey="date" tickFormatter={(v) => new Intl.DateTimeFormat(lang === "es" ? "es-MX" : "en-US", { timeZone: "America/Mexico_City", month: "short", day: "numeric" }).format(new Date(`${v}T12:00:00`))} tickLine={false} axisLine={false} fontSize={11}/>
                        <YAxis tickFormatter={(v) => new Intl.NumberFormat(lang === "es" ? "es-MX" : "en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v)} tickLine={false} axisLine={false} fontSize={11} width={48}/>
                        <Tooltip formatter={(value) => [money(Number(value), "MXN", lang), w("collected")]} labelFormatter={(v) => localDate(`${v}T12:00:00`, lang)} contentStyle={{ borderRadius: 12, borderColor: "#d9d0df", fontSize: 12 }}/>
                        <Area type="monotone" dataKey="amountNumber" name={w("collected")} stroke="#4e2069" strokeWidth={2.5} fill="url(#tokuRevenueFill)" activeDot={{ r: 4, stroke: "#ff6c00", strokeWidth: 2 }}/>
                      </AreaChart>
                    </ResponsiveContainer> : <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-[#d9d0df] bg-[#fbf9f6] px-4 text-center text-sm text-muted-foreground">{w("noData")}</div>}
                  </div>
                  <details className="mt-2 rounded-lg border border-border/70">
                    <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-muted-foreground">{lang === "es" ? "Ver datos accesibles" : "View accessible data"}</summary>
                    <div className="overflow-x-auto px-3 pb-3"><table className="w-full text-left text-xs"><thead><tr><th className="py-1">{w("date")}</th><th className="py-1 text-right">{w("collected")}</th></tr></thead><tbody>{chartTable.map((row) => <tr key={row.date} className="border-t"><td className="py-1">{row.date}</td><td className="py-1 text-right font-mono">{money(row.amount, "MXN", lang)}</td></tr>)}</tbody></table></div>
                  </details>
                </CardContent>
              </Card>
              <Card className="workspace-card">
                <CardHeader><CardTitle>{w("methodBreakdown")}</CardTitle><CardDescription>MXN</CardDescription></CardHeader>
                <CardContent className="space-y-4">
                  {(summary?.methods || []).length ? summary!.methods.map((item, index) => <div key={item.method}>
                    <div className="mb-1.5 flex items-center justify-between gap-3 text-sm"><span className="capitalize">{item.method.replaceAll("_", " ")}</span><span className="font-mono text-xs font-semibold">{money(item.amount, "MXN", lang)}</span></div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[#eee8f1]"><div className={`h-full rounded-full ${index === 0 ? "bg-[#ff6c00]" : "bg-[#4e2069]"}`} style={{ width: `${Math.min(100, Math.max(5, Number(item.amount) / Math.max(1, Number(summary?.gross)) * 100))}%` }}/></div>
                  </div>) : <p className="py-8 text-center text-sm text-muted-foreground">{w("noData")}</p>}
                </CardContent>
              </Card>
            </div>
            <div className="grid gap-4 lg:grid-cols-[1.2fr_.8fr]">
              <Card className="workspace-card">
                <CardHeader><CardTitle>{lang === "es" ? "Embudo de enlaces" : "Link pipeline"}</CardTitle></CardHeader>
                <CardContent className="grid grid-cols-3 gap-2">
                  {[["paid", summary?.paidLinks ?? 0], ["pending", summary?.pendingLinks ?? 0], ["expired", summary?.expiredLinks ?? 0]].map(([label, value]) =>
                    <div key={String(label)} className="rounded-xl bg-[#fbf9f6] p-3"><div className="text-xs text-muted-foreground">{w(label as "paid" | "pending" | "expired")}</div><div className="mt-1 font-mono text-2xl font-semibold">{value}</div></div>)}
                  <div className="rounded-xl bg-[#fbf9f6] p-3"><div className="text-xs text-muted-foreground">{w("avg")}</div><div className="mt-1 font-mono text-lg font-semibold">{money(amountMetric("averageTicket"), "MXN", lang)}</div></div>
                  <div className="rounded-xl bg-[#fbf9f6] p-3"><div className="text-xs text-muted-foreground">{w("approval")}</div><div className="mt-1 font-mono text-lg font-semibold">{(Number(summary?.approvalRate || 0) * 100).toLocaleString(lang === "es" ? "es-MX" : "en-US", { maximumFractionDigits: 1 })}%</div></div>
                  <div className="rounded-xl bg-[#fbf9f6] p-3"><div className="text-xs text-muted-foreground">{w("failure")}</div><div className="mt-1 font-mono text-lg font-semibold">{(Number(summary?.failureRate || 0) * 100).toLocaleString(lang === "es" ? "es-MX" : "en-US", { maximumFractionDigits: 1 })}%</div></div>
                  {summary?.denominator && <p className="col-span-3 text-xs leading-5 text-muted-foreground">{summary.denominator}</p>}
                </CardContent>
              </Card>
              <Card className="workspace-card">
                <CardHeader><CardTitle>{w("failureReasons")}</CardTitle><CardDescription>{w("attempts")}: {summary?.attempts ?? 0}</CardDescription></CardHeader>
                <CardContent>{summary?.failures?.length ? <div className="space-y-2">{summary.failures.map((failure) => <div key={failure.reason} className="flex items-center justify-between gap-3 border-b border-border/70 pb-2 text-sm last:border-0"><span>{failure.reason}</span><Badge variant="secondary">{failure.count}</Badge></div>)}</div> : <p className="py-5 text-center text-sm text-muted-foreground">{w("noFailures")}</p>}</CardContent>
              </Card>
            </div>
            <Card className="border-dashed border-[#b9a9c4] bg-[#fbf9f6]">
              <CardHeader className="flex flex-row items-start gap-3 space-y-0">
                <div className="rounded-lg bg-[#4e2069]/10 p-2 text-[#4e2069]"><FileText className="h-5 w-5"/></div>
                <div><CardTitle>{w("fiscal")}</CardTitle><CardDescription className="mt-1 max-w-3xl leading-5">{w("fiscalText")}</CardDescription></div>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center justify-between gap-3">
                <div><Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-900">{w("disabled")}</Badge><p className="mt-2 text-xs text-muted-foreground">{w("cfdiPending")}</p></div>
                <div className="flex flex-wrap gap-2"><Button variant="outline" disabled title={w("cfdiPending")}>{w("emit")}</Button><Button variant="outline" disabled title={w("cfdiPending")}>{w("cancelCfdi")}</Button><Button variant="outline" disabled title={w("cfdiPending")}>{w("creditNote")}</Button></div>
              </CardContent>
            </Card>
            <Card className="workspace-card">
              <CardHeader><CardTitle>{w("activity")}</CardTitle><CardDescription>{w("webhookEvents")} · {w("reconciliation")}</CardDescription></CardHeader>
              <CardContent>
                {events.isLoading ? <LoadingRows lang={lang}/> : events.isError ? <ErrorBlock message={w("loadError")} retry={() => void events.refetch()} lang={lang}/> :
                  <div className="grid gap-5 lg:grid-cols-2">
                    <section aria-labelledby="toku-event-heading">
                      <h3 id="toku-event-heading" className="mb-3 text-sm font-semibold">{w("webhookEvents")}</h3>
                      {events.data?.items.length ? <div className="space-y-2">{events.data.items.map((event) => <div key={event.eventId} className="rounded-lg border border-border/70 p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><div className="break-all font-mono text-xs">{event.eventType}</div><div className="mt-1 text-[11px] text-muted-foreground">{localDate(event.receivedAt, lang)} · {event.attempts} {w("attempts").toLowerCase()}</div></div><StatusPill status={event.state} lang={lang}/></div>
                        {event.safeError && <div className="mt-2 break-words border-t pt-2 text-xs text-[#9b473d]"><span className="font-semibold">{w("safeError")}: </span>{diagnosticLabel(event.safeError, lang)}</div>}
                      </div>)}</div> : <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{w("noEvents")}</p>}
                    </section>
                    <section aria-labelledby="toku-reconciliation-heading">
                      <h3 id="toku-reconciliation-heading" className="mb-3 text-sm font-semibold">{w("reconciliation")}</h3>
                      {events.data?.reconciliation.length ? <div className="space-y-2">{events.data.reconciliation.map((entry) => <div key={entry.id} className="rounded-lg border border-border/70 p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><div className="font-medium">{entry.resource}</div><div className="mt-1 text-[11px] text-muted-foreground">{localDate(entry.createdAt, lang)}{entry.providerId ? ` · ${entry.providerId}` : ""}</div></div><StatusPill status={entry.state} lang={lang}/></div>
                         <p className="mt-2 break-words border-t pt-2 text-xs text-muted-foreground">{diagnosticLabel(entry.detail, lang)}</p>
                      </div>)}</div> : <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{w("noDiscrepancies")}</p>}
                    </section>
                  </div>}
              </CardContent>
            </Card>
          </>}
        </TabsContent>
        <TabsContent value="links" className="space-y-4">
          <Card className="workspace-card">
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div><CardTitle>{w("links")}</CardTitle><CardDescription>{w("linksIntro")}</CardDescription></div>
              <div className="flex w-full gap-2 sm:w-auto"><Input aria-label={w("search")} placeholder={w("search")} value={linkSearch} onChange={(event) => setLinkSearch(event.target.value)} className="sm:w-64"/><Button onClick={() => setCreateOpen(true)} disabled={config.isLoading || config.isError}><Plus className="mr-2 h-4 w-4"/>{w("create")}</Button></div>
            </CardHeader>
            <CardContent>{links.isLoading ? <LoadingRows lang={lang}/> : links.isError ? <ErrorBlock message={w("loadError")} retry={() => void links.refetch()} lang={lang}/> : filteredLinks.length ? <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead><tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground"><th className="px-3 py-3">{w("customer")}</th><th className="px-3 py-3">{w("concept")}</th><th className="px-3 py-3">{w("amount")}</th><th className="px-3 py-3">{w("status")}</th><th className="px-3 py-3">{w("date")}</th><th className="px-3 py-3 text-right">{w("action")}</th></tr></thead>
                <tbody>{filteredLinks.map((link) => <tr key={link.id} className="border-b border-border/60 transition-colors hover:bg-[#f4eff7]/60">
                  <td className="px-3 py-3"><div className="font-semibold">{link.customerName || w("noCustomer")}</div><div className="text-xs text-muted-foreground">{link.customerEmail || link.customerPhone || "—"}</div></td>
                  <td className="max-w-[220px] truncate px-3 py-3">{link.concept}</td><td className="px-3 py-3 font-mono font-semibold">{money(link.amount, link.currency, lang)}</td>
                  <td className="px-3 py-3"><div className="flex flex-col items-start gap-1"><StatusPill status={link.status} lang={lang}/>{link.dryRun && <Badge variant="secondary" className="text-[10px]">{w("dryRun")}</Badge>}</div></td>
                  <td className="px-3 py-3 text-xs text-muted-foreground">{localDate(link.createdAt, lang)}</td>
                  <td className="px-3 py-3 text-right"><div className="inline-flex gap-1"><Button size="icon" variant="ghost" aria-label={w("copy")} onClick={() => linkAction.mutate({ id: link.id, action: "copy" })} disabled={linkAction.isPending || !isOpenStatus(link.status)}><Copy className="h-4 w-4"/></Button><Button size="icon" variant="ghost" aria-label={w("view")} onClick={() => setDetailId(link.id)}><ArrowUpRight className="h-4 w-4"/></Button></div></td>
                </tr>)}</tbody>
              </table>
              <div className="mt-3 flex justify-between text-xs text-muted-foreground"><span>{links.data?.total ?? 0} {w("links").toLowerCase()}</span><span>{w("timezone")}</span></div>
            </div> : <div className="rounded-xl border border-dashed border-[#d9d0df] bg-[#fbf9f6] px-4 py-12 text-center"><Link2 className="mx-auto h-8 w-8 text-[#4e2069]/55"/><p className="mt-3 font-semibold">{w("emptyLinks")}</p><p className="mt-1 text-sm text-muted-foreground">{w("emptyLinksSub")}</p><Button className="mt-4" onClick={() => setCreateOpen(true)} disabled={config.isLoading || config.isError}><Plus className="mr-2 h-4 w-4"/>{w("create")}</Button></div>}</CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="transactions" className="space-y-4">
          <Card className="workspace-card">
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><CardTitle>{w("transactions")}</CardTitle><CardDescription>{w("timezone")}</CardDescription></div><Button variant="outline" onClick={() => void exportCsv()}><ArrowDownToLine className="mr-2 h-4 w-4"/>{w("csv")}</Button></CardHeader>
            <CardContent>
              <div className="mb-4 grid gap-3 rounded-xl bg-[#f4eff7]/70 p-3 sm:grid-cols-2 xl:grid-cols-6">
                <div className="space-y-1"><Label>{w("from")}</Label><Input type="date" value={draftFilters.from} onChange={(e) => setDraftFilters({ ...draftFilters, from: e.target.value })}/></div>
                <div className="space-y-1"><Label>{w("to")}</Label><Input type="date" value={draftFilters.to} onChange={(e) => setDraftFilters({ ...draftFilters, to: e.target.value })}/></div>
                <div className="space-y-1"><Label>{w("status")}</Label><Input value={draftFilters.status} placeholder={lang === "es" ? "pagado / fallido" : "paid / failed"} onChange={(e) => setDraftFilters({ ...draftFilters, status: e.target.value })}/></div>
                <div className="space-y-1"><Label>{w("method")}</Label><Input value={draftFilters.method} placeholder="card / transfer_mx" onChange={(e) => setDraftFilters({ ...draftFilters, method: e.target.value })}/></div>
                <div className="space-y-1"><Label>{w("customerFilter")}</Label><Input value={draftFilters.customer} onChange={(e) => setDraftFilters({ ...draftFilters, customer: e.target.value })}/></div>
                <div className="flex items-end gap-2"><Button onClick={() => setFilters({ ...filters, ...draftFilters, page: 1 })}>{w("apply")}</Button><Button variant="ghost" onClick={() => { setDraftFilters({ from: "", to: "", status: "", method: "", customer: "" }); setFilters({ ...filters, from: "", to: "", status: "", method: "", customer: "", page: 1 }); }}>{w("clear")}</Button></div>
              </div>
              {transactions.isLoading ? <LoadingRows lang={lang}/> : transactions.isError ? <ErrorBlock message={w("loadError")} retry={() => void transactions.refetch()} lang={lang}/> : transactions.data?.items.length ? <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-sm"><thead><tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground"><th className="px-3 py-3">{w("customer")}</th><th className="px-3 py-3">{w("concept")}</th><th className="px-3 py-3">{w("method")}</th><th className="px-3 py-3">{w("amount")}</th><th className="px-3 py-3">{w("status")}</th><th className="px-3 py-3">{w("date")}</th><th className="px-3 py-3"/></tr></thead>
                  <tbody>{transactions.data.items.map((row) => <tr key={row.id} className="border-b border-border/60 hover:bg-[#f4eff7]/60"><td className="px-3 py-3"><div className="font-semibold">{row.customerName || row.customerEmail || w("noCustomer")}</div><div className="font-mono text-[10px] text-muted-foreground">{row.id}</div></td><td className="px-3 py-3">{row.quoteId ? `${lang === "es" ? "Cotización" : "Quote"} ${row.quoteId}` : row.linkId || "—"}</td><td className="px-3 py-3 capitalize">{(row.method || w("methodUnknown")).replaceAll("_", " ")}</td><td className="px-3 py-3 font-mono font-semibold">{money(row.amount, row.currency, lang)}</td><td className="px-3 py-3"><StatusPill status={row.status} lang={lang}/></td><td className="px-3 py-3 text-xs">{localDate(row.createdAt, lang)}</td><td className="px-3 py-3 text-right"><Button size="sm" variant="outline" onClick={() => setTransactionId(row.id)}>{w("view")}</Button></td></tr>)}</tbody>
                </table>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3"><div className="text-xs text-muted-foreground">{transactions.data.total} · {w("rows")} <PlatformSelect className="ml-2 rounded-md border bg-card px-2 py-1" value={filters.pageSize} aria-label={w("rows")} onChange={(e) => setFilters({ ...filters, pageSize: Number(e.target.value), page: 1 })}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></PlatformSelect></div><div className="flex items-center gap-2"><span className="text-xs">{w("page")} {filters.page} {w("of")} {Math.max(1, Math.ceil(transactions.data.total / filters.pageSize))}</span><Button variant="outline" size="icon" aria-label={w("previous")} disabled={filters.page <= 1} onClick={() => setFilters({ ...filters, page: filters.page - 1 })}><ChevronLeft className="h-4 w-4"/></Button><Button variant="outline" size="icon" aria-label={w("next")} disabled={filters.page >= Math.ceil(transactions.data.total / filters.pageSize)} onClick={() => setFilters({ ...filters, page: filters.page + 1 })}><ChevronRight className="h-4 w-4"/></Button></div></div>
              </div> : <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">{w("noTransactions")}</div>}
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="refunds">
          <Card className="workspace-card"><CardHeader><CardTitle>{w("refunds")}</CardTitle><CardDescription>{w("refundsIntro")}</CardDescription></CardHeader><CardContent>
            {refunds.isLoading ? <LoadingRows lang={lang}/> : refunds.isError ? <ErrorBlock message={w("loadError")} retry={() => void refunds.refetch()} lang={lang}/> : refunds.data?.items.length ? <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-sm"><thead><tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground"><th className="px-3 py-3">{w("date")}</th><th className="px-3 py-3">{w("refund")}</th><th className="px-3 py-3">{w("reason")}</th><th className="px-3 py-3">{w("status")}</th><th className="px-3 py-3">{w("providerRef")}</th></tr></thead><tbody>{refunds.data.items.map((refund) => <tr key={refund.id} className="border-b border-border/60"><td className="px-3 py-3 text-xs">{localDate(refund.createdAt, lang)}</td><td className="px-3 py-3 font-mono font-semibold">{money(refund.amount, refund.currency, lang)}</td><td className="px-3 py-3">{refund.reason || "—"}</td><td className="px-3 py-3"><StatusPill status={refund.status} lang={lang}/></td><td className="px-3 py-3 font-mono text-xs">{refund.transactionId || refund.id}</td></tr>)}</tbody></table></div> : <div className="rounded-xl border border-dashed p-12 text-center"><RotateCcw className="mx-auto h-8 w-8 text-muted-foreground"/><p className="mt-3 font-medium">{w("noRefunds")}</p><p className="mt-1 text-sm text-muted-foreground">{w("refundsIntro")}</p></div>}
          </CardContent></Card>
        </TabsContent>
      </Tabs>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto">
          <DialogHeader><DialogTitle>{w("create")}</DialogTitle><DialogDescription>{w("timezone")} · {config.data?.dryRun ? w("dryRun") : ""}</DialogDescription></DialogHeader>
          <div className="space-y-5 py-2">
            <fieldset className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2"><legend className="px-2 text-sm font-semibold">{w("customer")}</legend>
              <div className="space-y-1"><Label htmlFor="toku-customer">{w("customerName")} *</Label><Input id="toku-customer" value={values.customerName} onChange={(e) => setValues({ ...values, customerName: e.target.value })}/></div>
              <div className="space-y-1"><Label htmlFor="toku-email">{w("email")}</Label><Input id="toku-email" type="email" value={values.customerEmail} onChange={(e) => setValues({ ...values, customerEmail: e.target.value })}/></div>
              <div className="space-y-1"><Label htmlFor="toku-phone">{w("phone")}</Label><Input id="toku-phone" type="tel" value={values.customerPhone} onChange={(e) => setValues({ ...values, customerPhone: e.target.value })}/></div>
              <div className="space-y-1"><Label htmlFor="toku-amount">{w("amount")} *</Label><Input id="toku-amount" type="number" min="0.01" step="0.01" inputMode="decimal" value={values.amount} onChange={(e) => setValues({ ...values, amount: e.target.value })}/></div>
              <div className="space-y-1 sm:col-span-2"><Label htmlFor="toku-concept">{w("concept")} *</Label><Textarea id="toku-concept" rows={2} value={values.concept} onChange={(e) => setValues({ ...values, concept: e.target.value })}/></div>
            </fieldset>
            <fieldset className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2"><legend className="px-2 text-sm font-semibold">{w("quoteContext")}</legend>
              <div className="space-y-1"><Label htmlFor="toku-quote">{w("quote")}</Label><Input id="toku-quote" value={values.quoteId} onChange={(e) => setValues({ ...values, quoteId: e.target.value })}/></div>
              <div className="space-y-1"><Label htmlFor="toku-revision">{w("revision")}</Label><Input id="toku-revision" value={values.offerRevisionId} onChange={(e) => setValues({ ...values, offerRevisionId: e.target.value })}/></div>
              <div className="space-y-1"><Label htmlFor="toku-expires">{w("expires")} · America/Mexico_City *</Label><Input id="toku-expires" type="datetime-local" value={values.expiresAt} onChange={(e) => setValues({ ...values, expiresAt: e.target.value })}/></div>
              <fieldset className="space-y-2"><legend className="text-sm font-medium">{w("methods")}</legend>
                <p className="text-xs text-muted-foreground">{w("allMethods")}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-2">{(config.data?.methods || []).map((method) => <label key={method} className="flex cursor-pointer items-center gap-2 text-xs capitalize"><input type="checkbox" className="accent-[#4e2069]" checked={values.methods.length === 0 || values.methods.includes(method)} onChange={(e) => {
                  const selected = values.methods.length === 0 ? [...(config.data?.methods || [])] : [...values.methods];
                  const next = e.target.checked ? [...new Set([...selected, method])] : selected.filter((item) => item !== method);
                  setValues({ ...values, methods: next.length === (config.data?.methods.length || 0) ? [] : next });
                }}/>{paymentMethodLabel(method, lang)}</label>)}</div>
              </fieldset>
              <div className="space-y-1"><Label htmlFor="toku-delivery">{w("delivery")}</Label><PlatformSelect id="toku-delivery" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={values.delivery} onChange={(e) => setValues({ ...values, delivery: e.target.value })}><option value="copy">{w("copyOnly")}</option>{config.data?.deliveryChannels.includes("email") && <option value="email">{w("emailDelivery")}</option>}{config.data?.deliveryChannels.includes("sms") && <option value="sms">{w("smsDelivery")}</option>}{config.data?.deliveryChannels.includes("whatsapp") && <option value="whatsapp">{w("waDelivery")}</option>}</PlatformSelect><div className="text-xs text-muted-foreground">{w("deliveryNote")}</div></div>
            </fieldset>
            <fieldset className="space-y-3 rounded-xl border p-4"><legend className="px-2 text-sm font-semibold">{w("fiscal")}</legend>
              <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="accent-[#4e2069]" checked={values.wantsFactura} onChange={(e) => setValues({ ...values, wantsFactura: e.target.checked })}/>{w("wantsInvoice")}</label>
              {values.wantsFactura && <div className="space-y-3"><label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="accent-[#4e2069]" checked={values.publicoGeneral} onChange={(e) => setValues({ ...values, publicoGeneral: e.target.checked })}/>{w("generalPublic")}</label>
                {values.publicoGeneral ? <p className="rounded-lg bg-[#f4eff7] p-3 text-xs text-[#4e2069]">{w("publicGeneralNote")}</p> : <div className="grid gap-3 sm:grid-cols-2">{([
                  ["rfc", w("rfc")], ["razonSocial", w("legalName")], ["regimenFiscal", w("regime")], ["codigoPostalFiscal", w("postal")], ["usoCfdi", w("cfdiUse")], ["billingEmail", w("billingEmail")],
                ] as const).map(([key, label]) => <div key={key} className="space-y-1"><Label htmlFor={`fiscal-${key}`}>{label} *</Label><Input id={`fiscal-${key}`} type={key === "billingEmail" ? "email" : "text"} value={values.fiscal[key]} onChange={(e) => setValues({ ...values, fiscal: { ...values.fiscal, [key]: e.target.value } })}/></div>)}</div>}
                <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" disabled title={w("cfdiPending")}>{w("emit")}</Button><Button type="button" variant="outline" size="sm" disabled title={w("cfdiPending")}>{w("cancelCfdi")}</Button><Button type="button" variant="outline" size="sm" disabled title={w("cfdiPending")}>{w("creditNote")}</Button></div>
                <p className="text-xs text-muted-foreground">{w("cfdiPending")}</p>
              </div>}
            </fieldset>
            {createError && <Alert variant="destructive"><AlertCircle className="h-4 w-4"/><AlertDescription>{createError}</AlertDescription></Alert>}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setCreateOpen(false)}>{w("cancel")}</Button><Button onClick={() => createMutation.mutate()} disabled={createMutation.isPending} className="bg-[#ff6c00] text-[#24152e] hover:bg-[#eb6400]">{createMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin"/>}{w("createAction")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!detailId} onOpenChange={(open) => { if (!open) setDetailId(null); }}>
        <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
          <DialogHeader><DialogTitle>{w("detail")}</DialogTitle><DialogDescription>{w("timezone")}</DialogDescription></DialogHeader>
          {linkDetail.isLoading ? <LoadingRows lang={lang}/> : linkDetail.isError ? <ErrorBlock message={w("loadError")} retry={() => void linkDetail.refetch()} lang={lang}/> : linkDetail.data && (() => {
            const item: TokuLink = linkDetail.data.link;
            return <div className="space-y-4">
              <div className="rounded-xl bg-[#f4eff7] p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="text-xs uppercase tracking-wide text-muted-foreground">{w("customer")}</div><div className="mt-1 font-semibold">{item.customerName}</div><div className="text-sm text-muted-foreground">{item.customerEmail || item.customerPhone || "—"}</div></div><div className="text-right"><div className="font-mono text-2xl font-bold">{money(item.amount, item.currency, lang)}</div><StatusPill status={item.status} lang={lang}/></div></div><p className="mt-4 border-t border-[#d9d0df] pt-3 text-sm">{item.concept}</p><div className="mt-3 grid grid-cols-2 gap-3 text-xs"><div><span className="text-muted-foreground">{w("expiration")}</span><div className="mt-1">{localDate(item.expiresAt, lang)}</div></div><div><span className="text-muted-foreground">{w("deliveryStatus")}</span><div className="mt-1">{statusLabel(item.deliveryStatus || "unavailable", lang)}</div></div><div><span className="text-muted-foreground">{w("quoteContext")}</span><div className="mt-1">{item.quoteId || "—"} {item.offerRevisionId ? `· ${item.offerRevisionId}` : ""}</div></div><div><span className="text-muted-foreground">{w("date")}</span><div className="mt-1">{localDate(item.createdAt, lang)}</div></div></div></div>
              {item.dryRun && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">{w("createdDry")}</div>}
              {linkDetail.data.link.fiscal && <section className="rounded-xl border p-4"><h3 className="mb-3 text-sm font-semibold">{w("fiscalSnapshot")}</h3><div className="grid gap-3 text-sm sm:grid-cols-2">
                <div><span className="text-xs text-muted-foreground">{w("wantsInvoice")}</span><div>{linkDetail.data.link.wantsFactura ? w("yes") : w("no")}</div></div>
                <div><span className="text-xs text-muted-foreground">{w("publicGeneral")}</span><div>{linkDetail.data.link.publicoGeneral ? w("yes") : w("no")}</div></div>
                {([
                  ["rfc", w("rfc")], ["razonSocial", w("legalName")], ["regimenFiscal", w("regime")],
                  ["codigoPostalFiscal", w("postal")], ["usoCfdi", w("cfdiUse")], ["billingEmail", w("billingEmail")],
                ] as const).map(([key, label]) => <div key={key}><span className="text-xs text-muted-foreground">{label}</span><div className="break-words">{linkDetail.data.link.fiscal[key] || "—"}</div></div>)}
              </div><p className="mt-3 text-xs text-muted-foreground">{w("cfdiPending")}</p></section>}
               <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => linkAction.mutate({ id: item.id, action: "copy" })} disabled={linkAction.isPending || !isOpenStatus(item.status)}><Copy className="mr-2 h-4 w-4"/>{w("copy")}</Button><Button variant="outline" onClick={() => linkAction.mutate({ id: item.id, action: "resend" })} disabled={linkAction.isPending || !isOpenStatus(item.status) || !(config.data?.deliveryChannels || []).some((channel) => channel !== "copy")} title={w("deliveryNote")}><ExternalLink className="mr-2 h-4 w-4"/>{w("resend")}</Button><Button variant="outline" onClick={() => setExpireLinkId(item.id)} disabled={linkAction.isPending || !isOpenStatus(item.status)}><X className="mr-2 h-4 w-4"/>{w("expire")}</Button></div>
               <section><h3 className="mb-2 text-sm font-semibold">{w("transactionsLabel")}</h3>{linkDetail.data.transactions?.length ? linkDetail.data.transactions.map((tx: any) => <button key={tx.id} type="button" onClick={() => setTransactionId(tx.id)} className="mb-2 flex w-full items-center justify-between rounded-lg border p-3 text-left hover:bg-muted"><span className="font-mono text-xs">{tx.id}</span><span className="flex items-center gap-2">{money(tx.amount, tx.currency, lang)}<StatusPill status={tx.status} lang={lang}/></span></button>) : <p className="text-sm text-muted-foreground">—</p>}</section>
               <section><h3 className="mb-2 text-sm font-semibold">{w("documents")}</h3>{linkDetail.data.documents?.length ? linkDetail.data.documents.map((doc: any) => <div key={doc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"><span>{doc.type} · {doc.folio || statusLabel(doc.status, lang)}</span><span className="flex gap-2">{doc.pdfUrl && <a className="text-[#4e2069] underline" href={doc.pdfUrl} target="_blank" rel="noreferrer">PDF</a>}{doc.xmlUrl && <a className="text-[#4e2069] underline" href={doc.xmlUrl} target="_blank" rel="noreferrer">XML</a>}<StatusPill status={doc.status} lang={lang}/></span></div>) : <p className="text-sm text-muted-foreground">{w("noDocuments")}</p>}</section>
              <section><h3 className="mb-2 text-sm font-semibold">{w("operations")}</h3>{linkDetail.data.operations?.length ? <div className="space-y-2">{linkDetail.data.operations.map((op: TokuOperation) => <div key={op.id} className="rounded-lg border p-3">
                 <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{operationLabel(op.kind, lang)}</span><StatusPill status={op.state} lang={lang}/></div>
                <div className="mt-2 break-all font-mono text-[10px] text-muted-foreground">{w("payloadHash")}: {op.payloadHash}</div>
                <div className="mt-1 text-[11px] text-muted-foreground">{localDate(op.createdAt, lang)} · {w("attempts")}: {op.attempts}</div>
                 {op.safeError && <div className="mt-2 break-words text-xs text-[#9b473d]">{w("safeError")}: {diagnosticLabel(op.safeError, lang)}</div>}
                {op.state === "simulation_pending" && <p className="mt-2 text-xs text-amber-800">{w("simulationImmutable")}</p>}
                {op.state === "approval_required" && (canApproveOperations
                  ? <Button size="sm" className="mt-3" onClick={() => { setApprovalOperation(op); setApprovalEvidence(""); setApprovalReviewed(false); }}>{w("approveOperation")}</Button>
                  : <p className="mt-2 text-xs text-muted-foreground">{w("superOnly")}</p>)}
              </div>)}</div> : <p className="text-sm text-muted-foreground">{w("localOnly")}</p>}</section>
            </div>;
          })()}
          <DialogFooter><Button variant="outline" onClick={() => setDetailId(null)}>{w("close")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!transactionId} onOpenChange={(open) => { if (!open) setTransactionId(null); }}>
        <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto"><DialogHeader><DialogTitle>{w("transactionDetail")}</DialogTitle><DialogDescription>{w("pendingStatus")}</DialogDescription></DialogHeader>
          {txDetail.isLoading ? <LoadingRows lang={lang}/> : txDetail.isError ? <ErrorBlock message={w("loadError")} retry={() => void txDetail.refetch()} lang={lang}/> : txDetail.data && (() => {
            const detail = txDetail.data.transaction || txDetail.data;
            const remaining = txDetail.data.remainingRefundable ?? detail.remainingRefundable ?? "0";
            return <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#f4eff7] p-4 text-sm"><div><div className="text-xs text-muted-foreground">{w("amount")}</div><div className="font-mono text-lg font-semibold">{money(detail.amount, detail.currency, lang)}</div></div><div><div className="text-xs text-muted-foreground">{w("status")}</div><StatusPill status={detail.status} lang={lang}/></div><div><div className="text-xs text-muted-foreground">{w("customer")}</div>{txDetail.data.link?.customerName || txDetail.data.link?.customerEmail || "—"}</div><div><div className="text-xs text-muted-foreground">{w("method")}</div>{detail.method || "—"}</div><div><div className="text-xs text-muted-foreground">{w("providerRef")}</div><span className="break-all font-mono text-xs">{detail.providerId || detail.id}</span></div><div><div className="text-xs text-muted-foreground">{w("remaining")}</div><span className="font-mono font-semibold">{money(remaining, detail.currency, lang)}</span></div>{detail.failureReason && <div className="col-span-2"><div className="text-xs text-muted-foreground">{w("failureReason")}</div><div>{diagnosticLabel(detail.failureReason, lang)}</div></div>}<div><div className="text-xs text-muted-foreground">{w("quoteContext")}</div>{txDetail.data.link?.quoteId || "—"} {txDetail.data.link?.offerRevisionId ? `· ${txDetail.data.link.offerRevisionId}` : ""}</div></div>
              <div className="flex flex-wrap gap-2">{Number(remaining) > 0 && /completed|success|succeeded/i.test(detail.status) && <Button onClick={() => openRefund({ transaction: detail, link: txDetail.data.link, remainingRefundable: remaining })}><RotateCcw className="mr-2 h-4 w-4"/>{w("requestRefund")}</Button>}
                {txDetail.data.documents?.map((doc: any) => <span key={doc.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"><FileText className="h-4 w-4"/>{doc.type} · {doc.status}{doc.pdfUrl && <a href={doc.pdfUrl} target="_blank" rel="noreferrer" className="underline">{lang === "es" ? "PDF" : "PDF"}</a>}{doc.xmlUrl && <a href={doc.xmlUrl} target="_blank" rel="noreferrer" className="underline">XML</a>}</span>)}
              </div>
              <div className="rounded-lg border border-dashed p-3"><div className="flex items-center justify-between gap-3"><div><div className="text-sm font-medium">{w("fiscal")}</div><div className="text-xs text-muted-foreground">{w("cfdiPending")}</div></div><div className="flex gap-1"><Button size="sm" variant="outline" disabled title={w("cfdiPending")}>{w("emit")}</Button><Button size="sm" variant="outline" disabled title={w("cfdiPending")}>{w("cancelCfdi")}</Button><Button size="sm" variant="outline" disabled title={w("cfdiPending")}>{w("creditNote")}</Button></div></div></div>
            </div>;
          })()}
          <DialogFooter><Button variant="outline" onClick={() => setTransactionId(null)}>{w("close")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!expireLinkId} onOpenChange={(open) => { if (!open) setExpireLinkId(null); }}>
        <DialogContent className="max-w-md"><DialogHeader><DialogTitle>{w("expirePrompt")}</DialogTitle><DialogDescription>{w("expireDescription")}</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setExpireLinkId(null)}>{w("cancel")}</Button><Button variant="destructive" disabled={!expireLinkId || linkAction.isPending} onClick={() => expireLinkId && linkAction.mutate({ id: expireLinkId, action: "expire" })}>{w("expire")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!approvalOperation} onOpenChange={(open) => { if (!open) { setApprovalOperation(null); setApprovalEvidence(""); setApprovalReviewed(false); } }}>
        <DialogContent className="max-w-xl">
          <DialogHeader><DialogTitle>{w("operationApproval")}</DialogTitle><DialogDescription>{w("approvalDescription")}</DialogDescription></DialogHeader>
          {approvalOperation && <div className="space-y-4">
            <div className="rounded-xl bg-[#f4eff7] p-4 text-sm"><div className="flex items-center justify-between gap-3"><span className="font-medium">{operationLabel(approvalOperation.kind, lang)}</span><StatusPill status={approvalOperation.state} lang={lang}/></div><div className="mt-3 break-all font-mono text-xs">{w("payloadHash")}: {approvalOperation.payloadHash}</div><div className="mt-2 break-all font-mono text-[11px] text-muted-foreground">ID: {approvalOperation.id}</div></div>
            <div className="space-y-1"><Label htmlFor="toku-approval-evidence">{w("evidence")}</Label><Textarea id="toku-approval-evidence" rows={4} maxLength={500} value={approvalEvidence} onChange={(event) => setApprovalEvidence(event.target.value)} placeholder={w("evidenceHint")}/><p className="text-xs text-muted-foreground">{w("evidenceHint")}</p></div>
            <label className="flex items-start gap-2 text-sm leading-5"><input type="checkbox" className="mt-1 accent-[#4e2069]" checked={approvalReviewed} onChange={(event) => setApprovalReviewed(event.target.checked)}/>{w("approvalReview")}</label>
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => setApprovalOperation(null)}>{w("cancel")}</Button><Button disabled={!approvalOperation || !canApproveOperations || !approvalReviewed || approvalEvidence.trim().length < 10 || approveMutation.isPending} onClick={() => approveMutation.mutate()}>{approveMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin"/>}{w("approve")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!refundTx} onOpenChange={(open) => { if (!open) setRefundTx(null); }}>
        <DialogContent className="max-w-lg"><DialogHeader><DialogTitle>{w("reviewRefund")}</DialogTitle><DialogDescription>{w("refundWarning")}</DialogDescription></DialogHeader>
          {refundTx && <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#f4eff7] p-4 text-sm"><div><div className="text-xs text-muted-foreground">{w("customer")}</div><div>{refundTx.customer || w("noCustomer")}</div></div><div><div className="text-xs text-muted-foreground">{w("amount")}</div><div className="font-mono">{money(refundTx.amount, refundTx.currency, lang)}</div></div><div><div className="text-xs text-muted-foreground">{w("remaining")}</div><div className="font-mono font-semibold">{money(refundTx.remaining, refundTx.currency, lang)}</div></div><div><div className="text-xs text-muted-foreground">{lang === "es" ? "Moneda" : "Currency"}</div>{refundTx.currency}</div>{refundTx.quoteId && <div className="col-span-2"><div className="text-xs text-muted-foreground">{w("quoteContext")}</div><div className="font-mono text-xs">{refundTx.quoteId}</div></div>}</div>
            <div className="space-y-1"><Label htmlFor="refund-amount">{w("refundAmount")}</Label><Input id="refund-amount" type="number" step="0.01" min="0.01" max={refundTx.remaining} value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)}/></div>
            <div className="space-y-1"><Label htmlFor="refund-reason">{w("reason")}</Label><Textarea id="refund-reason" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} rows={3}/></div>
            {refundTx.quoteId && <div className="space-y-1"><Label htmlFor="refund-policy-approval">{w("policyApprovalId")} *</Label><Input id="refund-policy-approval" value={policyApprovalId} onChange={(event) => setPolicyApprovalId(event.target.value)} autoComplete="off"/><p className="text-xs text-muted-foreground">{w("policyApprovalRequired")}</p></div>}
            <label className="flex items-start gap-2 text-sm leading-5"><input type="checkbox" className="mt-1 accent-[#4e2069]" checked={refundConfirmed} onChange={(e) => setRefundConfirmed(e.target.checked)}/>{w("confirmed")}</label>
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => setRefundTx(null)}>{w("cancel")}</Button><Button variant="destructive" disabled={!refundConfirmed || !refundReason.trim() || (!!refundTx?.quoteId && !policyApprovalId.trim()) || refundMutation.isPending} onClick={() => refundMutation.mutate()}>{refundMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin"/>}{w("confirmRefund")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
