/** Public authored classifications, never database/provider messages. */
export const SERVICE_COMMAND_FAILURES = {
  SERVICE_VERSION_CHANGED: ["El servicio cambió. Actualiza el estado, revisa los datos y vuelve a guardar.", "The service changed. Refresh its state, review the data and save again."],
  SERVICE_PERMISSION_REQUIRED: ["Tu rol activo no permite esta acción. Selecciona un rol autorizado o solicita acceso.", "Your active role cannot perform this action. Select an authorized role or request access."],
  SERVICE_SETUP_REQUIRED: ["Falta una protección del servicio. Solicita a soporte revisar la instalación; no se guardaron cambios.", "A service safeguard is unavailable. Ask support to review the installation; no changes were saved."],
  SERVICE_CONFIRMATION_REQUIRED: ["La cotización vinculada no tiene confirmación comercial verificada. Solicita a Comercial y Finanzas resolverla antes de registrar el servicio realizado. El avance administrativo no acredita esa confirmación.", "The linked quote has no verified commercial confirmation. Ask Commercial and Finance to resolve it before recording completion. Administrative advancement does not establish confirmation."],
  SERVICE_CANCELLATION_PENDING: ["La cotización tiene una cancelación pendiente. Solicita resolverla antes de registrar el servicio realizado.", "The quote has a pending cancellation. Ask for it to be resolved before recording completion."],
  SERVICE_NOT_READY: ["Los requisitos de ejecución ya no están vigentes. Actualiza el estado y resuelve los pendientes indicados.", "Execution prerequisites are no longer current. Refresh the state and resolve the listed issues."],
  SERVICE_EXECUTION_ORDER: ["Se requieren una salida real y un inicio real guardados, en ese orden, antes de registrar el servicio realizado.", "Saved actual departure and actual start, in that order, are required before completion."],
  SERVICE_NOT_ELIGIBLE: ["El estado actual no permite esta acción. Actualiza el estado y revisa los requisitos; no se guardaron cambios.", "The current state does not allow this action. Refresh the state and review the requirements; no changes were saved."],
  SERVICE_INVALID_INPUT: ["Revisa la referencia de evidencia y las listas de pendientes e incidentes antes de guardar.", "Review the evidence reference and outstanding-items and incidents lists before saving."],
  SERVICE_NOT_FOUND: ["El servicio ya no está disponible. Regresa a Servicios y verifica el registro.", "The service is no longer available. Return to Services and check the record."],
  SERVICE_OPERATION_FAILED: ["No se pudo confirmar el guardado. Actualiza el estado antes de volver a intentarlo. Si persiste, contacta a soporte.", "The save could not be confirmed. Refresh the state before trying again. If it persists, contact support."],
} as const;
export type ServiceCommandFailureCode = keyof typeof SERVICE_COMMAND_FAILURES;
export function serviceCommandFailureCode(value: unknown): value is ServiceCommandFailureCode {
  return typeof value === "string" && Object.hasOwn(SERVICE_COMMAND_FAILURES, value);
}
export function serviceCommandFailureMessage(code: ServiceCommandFailureCode, lang: "es" | "en") {
  return SERVICE_COMMAND_FAILURES[code][lang === "es" ? 0 : 1];
}
export function serviceCommandStatusCode(status: number): ServiceCommandFailureCode {
  return status === 401 || status === 403 ? "SERVICE_PERMISSION_REQUIRED" : status === 404 ? "SERVICE_NOT_FOUND"
    : status === 503 ? "SERVICE_SETUP_REQUIRED" : status === 409 || status === 410 ? "SERVICE_NOT_ELIGIBLE"
    : status >= 400 && status < 500 ? "SERVICE_INVALID_INPUT" : "SERVICE_OPERATION_FAILED";
}
