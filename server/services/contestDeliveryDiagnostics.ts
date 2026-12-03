import { randomUUID } from "node:crypto";
import { contestDeliveryCodes } from "../contestDeliveryContract";
import { logEvent, safeErrorMetadata } from "../privateLogging";
import { DefinitiveRejection, isBeforeProviderDispatch } from "./durableDelivery";

const reasons: Record<string, string> = {
  OUTBOUND_PAUSED: "El envío está pausado por la configuración del correo.",
  CONTROLLED_TEST_ONLY: "La cuenta solo permite el destinatario de prueba autorizado.",
  EMAIL_DELIVERY_STORAGE_RESTRICTED: "El almacenamiento de evidencia no permite iniciar el envío. Solicita revisar sus permisos.",
  INVALID_RECIPIENTS: "Las direcciones de prueba requieren revisión.",
  INTENT_CONFLICT: "La identidad de esta operación ya corresponde a otro contenido. Revisa su evidencia.",
  OLD_INTENT_DENIED: "La operación pertenece a una conexión anterior y no se puede reenviar.",
  SEND_REVIEW_REQUIRED: "La operación retenida necesita revisión; no se creará otro envío.",
  HUMAN_TAKEOVER: "La atención humana registrada para este destinatario bloquea la automatización conversacional. Se requiere una decisión de política; no cambies la conexión ni reenvíes.",
  CONNECTION_CHANGED: "La conexión de Gmail no coincide con la cuenta aprobada. Solicita revisar la vinculación.",
  WRONG_MAILBOX: "La cuenta conectada no coincide con el remitente aprobado.",
  PROVIDER_PERMISSION: "Gmail no permitió verificar el acceso de la cuenta aprobada. Solicita revisar sus permisos.",
  CONNECTION_UNAVAILABLE: "No se pudo verificar la vinculación de Gmail.",
  SHARED_STORE_SCHEMA_REQUIRED: "Falta preparar el esquema del almacén de correo. No es un rechazo de Gmail.",
  SHARED_STORE_PERMISSION_REQUIRED: "El almacén de correo no permite guardar la evidencia. Solicita revisar sus permisos.",
  SHARED_STORE_UNAVAILABLE: "No se pudo acceder al almacén de correo.",
  MAILBOX_NOT_CONFIGURED: "El buzón no tiene la aprobación requerida en este entorno.",
  MAILBOX_BUSY: "Otra operación mantiene ocupado el buzón. Esta prueba no inició un envío.",
  READINESS_BLOCKED: "La comprobación del remitente no autorizó iniciar esta prueba. Revisa el estado del correo.",
};

export function contestDeliveryFailure(error: unknown, supportReference: string = randomUUID(),
  at?: "prepare" | "readiness" | "outcome-write") {
  const before = isBeforeProviderDispatch(error);
  const rejected = !before && error instanceof DefinitiveRejection;
  const stage = at ?? (before ? "before-provider" : rejected ? "provider-rejected" : "uncertain");
  // A failed result write may follow provider acceptance. Never downgrade it.
  const status = at === "outcome-write" || (!before && !rejected) ? "review" : "failed";
  const rawCode = String((error as any)?.code ?? "");
  const metadata = safeErrorMetadata(error);
  const code = contestDeliveryCodes.has(rawCode) ? rawCode :
    typeof metadata.code === "string" && /^[0-9A-Z]{5}$/.test(metadata.code) ? metadata.code : "UNKNOWN";
  const reason = status === "review"
    ? at === "outcome-write"
      ? "El proveedor pudo aceptar el correo, pero no se pudo guardar el resultado. Requiere revisión; no reenvíes."
      : "No pudimos confirmar si el proveedor aceptó el correo. Requiere revisión; no lo reenvíes automáticamente."
    : rejected
      ? "Gmail rechazó explícitamente la solicitud de envío. Esto no demuestra que la dirección de destino sea incorrecta. Solicita revisar el rechazo."
      : `Bloqueado antes de enviar. ${reasons[code] ?? (code === "42501" || code === "25006"
        ? "No se pudo guardar la evidencia por una restricción de almacenamiento."
        : "No se pudo completar la preparación segura del correo. Solicita revisar la evidencia; no se inició el envío.")}`;
  logEvent("contest.delivery_failed", { error: { code, status: metadata.providerStatus },
    stage, contestCode: code, supportReference, result: status }, "warn");
  return { status, reason, supportReference, stage, code,
    ...(metadata.providerStatus ? { providerStatus: metadata.providerStatus } : {}) };
}
