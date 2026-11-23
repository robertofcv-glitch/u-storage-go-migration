const blockers: Record<string, [string, string]> = {
  terminal_or_historical_requires_reconciliation: ["Registro terminal o histórico: requiere conciliación aprobada", "Terminal or historical record: approved reconciliation required"],
  verified_paid_booking_required: ["Se requiere reserva pagada y verificada", "Verified paid booking required"],
  quote_cancelled: ["Cotización cancelada", "Quote cancelled"],
  authoritative_schedule_and_city_timezone_required: ["Falta horario autorizado o zona horaria de la ciudad", "Authoritative schedule or service-city timezone missing"],
  missing_assignment: ["Falta asignación", "Assignment missing"],
  unrelated_assignment: ["La asignación no corresponde al servicio", "Assignment does not belong to this service"],
  accepted_linked_assignment_required: ["Falta aceptación de la asignación vinculada", "Linked assignment acceptance required"],
  partner_acceptance_pending: ["Aceptación del Mover pendiente", "Mover acceptance pending"],
  partner_ineligible: ["El Mover no está habilitado", "Mover is not eligible"],
  agreed_time_outside_assignment: ["Horario acordado fuera de la reserva", "Agreed time outside reservation"],
  expired_operating_window: ["Ventana operativa vencida o inválida", "Operating window expired or invalid"],
  vehicles_unavailable: ["Vehículos no disponibles o no habilitados", "Vehicles unavailable or ineligible"],
  crews_unavailable: ["Personal no disponible o no habilitado", "Personnel unavailable or ineligible"],
  insufficient_vehicle_capacity: ["Capacidad vehicular insuficiente", "Insufficient vehicle capacity"],
  working_inventory_capacity_incomplete: ["Completa las estimaciones de peso y volumen del inventario antes de autorizar la salida", "Complete the inventory weight and volume estimates before authorizing departure"],
  working_inventory_does_not_fit: ["Revisa la asignación: un artículo actualizado no cabe en los vehículos elegidos", "Review allocation: an updated item does not fit the selected vehicles"],
  insufficient_crew_capacity: ["Personal insuficiente", "Insufficient personnel"],
  vehicle_hold_missing_or_released: ["Reserva vehicular perdida, liberada o no confirmada", "Vehicle reservation lost, released or unconfirmed"],
  crew_hold_missing_or_released: ["Reserva de personal perdida, liberada o no confirmada", "Personnel reservation lost, released or unconfirmed"],
  vehicle_scheduling_conflict: ["Conflicto de horario vehicular", "Vehicle scheduling conflict"],
  crew_scheduling_conflict: ["Conflicto de horario del personal", "Personnel scheduling conflict"],
  vehicle_schedule_unavailable: ["Horario vehicular no disponible", "Vehicle schedule unavailable"],
  crew_schedule_unavailable: ["Horario del personal no disponible", "Personnel schedule unavailable"],
  operating_window_requires_review: ["La ventana operativa requiere revisión", "Operating window requires review"],
  personnel_pending: ["Falta personal individual identificado", "Individually identified personnel missing"],
  personnel_requires_review: ["Identidad o habilitación del personal requiere revisión", "Personnel identity or eligibility requires review"],
  customer_contact_and_addresses_required: ["Faltan contacto o direcciones del cliente", "Customer contact or addresses missing"],
};
export function serviceBlockerLabel(code: string, lang: "es" | "en") {
  if (code.startsWith("preparation:")) {
    const names: Record<string, [string, string]> = {
      equipment: ["equipo y materiales", "equipment and materials"], maneuvers: ["maniobras y capacidad", "maneuvers and capacity"],
      operational_blockers: ["incidencias operativas", "operational blockers"], customer_contact: ["cliente y contacto", "customer and contact"],
      agreed_scope: ["alcance acordado", "agreed scope"], addresses: ["direcciones", "addresses"],
      access_permissions: ["accesos y permisos", "access and permissions"], arrival_preparation: ["información de llegada y preparación", "arrival and preparation information"],
      special_requirements: ["requisitos especiales", "special requirements"],
    };
    const label = names[code.split(":")[1]]?.[lang === "es" ? 0 : 1] || "";
    return lang === "es" ? `Falta resolver o documentar: ${label}` : `Resolve or document: ${label}`;
  }
  if (code.includes("_not_allowed:")) return lang === "es" ? "La aplicabilidad o entrega no está permitida para este requisito" : "Applicability or handoff not permitted for this requirement";
  return blockers[code]?.[lang === "es" ? 0 : 1] || (lang === "es" ? "Cambió la evidencia o un requisito; revisa y aprueba de nuevo" : "Evidence or a prerequisite changed; review and approve again");
}
