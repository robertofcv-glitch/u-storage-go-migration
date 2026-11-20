export type ReopenHold = {
  code: "stage" | "funds" | "service" | "delivery" | "managed" | "external" | "evidence" | "sourcing";
  offerId?: string;
  version?: number;
  canReconcile?: boolean;
};
export type ReopenReadiness = {
  version: number;
  offerRevisionId: string | null;
  ready: boolean;
  holds: ReopenHold[];
};
export function reopeningGuidance(code: ReopenHold["code"], lang: "es" | "en") {
  const labels: Record<ReopenHold["code"], [string, string]> = {
    stage: ["La etapa actual no permite regresar. Actualiza la cotización.", "The current stage cannot return. Refresh the quote."],
    funds: ["Hay fondos recibidos o inciertos. Revisa y concilia el pago en Ofertas y pagos.", "Received or uncertain funds exist. Reconcile payment in Offers & payments."],
    service: ["Existe una reserva, servicio o cierre protegido. Solicita conciliación a Operaciones.", "A protected booking, service or outcome exists. Ask Operations to reconcile it."],
    delivery: ["El envío está sin resolver. Revisa su resultado con el proveedor en Ofertas y pagos.", "Delivery is unresolved. Review the provider outcome in Offers & payments."],
    managed: ["Finanzas debe vencer o conciliar la operación de pago administrada en Ofertas y pagos.", "Finance must expire or reconcile the managed payment operation in Offers & payments."],
    external: ["El enlace externo necesita evidencia de desactivación o conciliación manual. Regístrala aquí antes de regresar.", "The external link needs deactivation or manual reconciliation evidence. Record it here before returning."],
    evidence: ["No se pudo verificar la evidencia de una oferta. Solicita revisión a soporte; no se modificó.", "Offer evidence could not be verified. Ask support to review it; nothing changed."],
    sourcing: ["Hay acuerdos aceptados o asignaciones vigentes. Solicita conciliación a Operaciones.", "Accepted agreements or live assignments exist. Ask Operations to reconcile them."],
  };
  return labels[code][lang === "es" ? 0 : 1];
}
