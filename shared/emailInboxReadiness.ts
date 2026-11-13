const explanations: Record<string, [string, string]> = {
  production_only_paused: ["La bandeja funciona solo en producción. La vista previa no accede a los tickets ni al correo.", "The inbox operates only in production. Preview does not access tickets or mailbox content."],
  shared_store_required: ["Falta configurar el almacén compartido aprobado.", "The approved shared store binding is missing."],
  shared_store_schema_required: ["Falta parte del esquema de soporte; revisar la publicación administrada.", "Support schema is incomplete; review the managed release."],
  shared_store_mismatch: ["Falta el marcador de identidad aprobado del almacén.", "The approved store identity marker is missing or does not match."],
  shared_store_permission_required: ["Revisar permisos de soporte sin cambiar las protecciones de negocio.", "Review support permissions without changing business protections."],
  shared_store_unavailable: ["No se pudo comprobar el almacén; Gmail se comprueba por separado.", "The store could not be checked; Gmail is checked separately."],
  owner_authorization_required: ["Falta aprobar el vínculo del buzón en este entorno.", "Mailbox binding approval is required for this environment."],
  outgoing_sender_ready: ["El remitente de la plataforma está verificado para enviar. La lectura de Gmail sigue sin activar.", "The platform sender is verified for outgoing email. Gmail reading is still inactive."],
  connection_changed: ["El vínculo de Gmail no coincide con el remitente aprobado. Revisa Comunicaciones sin reconectar automáticamente.", "The Gmail binding does not match the approved sender. Review Communications without automatically reconnecting."],
  wrong_mailbox: ["La cuenta de Gmail no es hola-go@u-storagelogistics.com. No se enviará correo.", "The Gmail account is not hola-go@u-storagelogistics.com. No email will be sent."],
  provider_permission: ["Gmail rechazó el acceso del remitente aprobado. Revisa los permisos de la conexión.", "Gmail denied access to the approved sender. Review connection permissions."],
  provider_unavailable: ["No se pudo verificar Gmail. Reintenta la comprobación antes de enviar.", "Gmail could not be verified. Retry the check before sending."],
  shared_scope_conflict: ["La identidad, el corte o la etiqueta no coinciden con el buzón compartido.", "Mailbox identity, cutoff or label differs from the shared scope."],
  identity_verification_required: ["Falta verificar la identidad del vínculo aprobado.", "The approved binding needs identity verification."],
  intake_approval_required: ["La lectura está pausada hasta su aprobación explícita.", "Reading is paused pending explicit approval."],
  sending_approval_required: ["El envío sigue pausado hasta su aprobación independiente.", "Sending remains paused pending separate approval."],
  outbound_paused: ["Los envíos salientes están pausados en este entorno; la lectura aprobada sigue disponible.", "Outgoing services are paused in this environment; approved reading still works."],
  configured_unverified_delivery: ["La preparación no demuestra recepción externa del correo.", "Readiness is not proof of external email receipt."],
  prelaunch_paused: ["Almacén de desarrollo; Gmail permanece inactivo.", "Development store; Gmail remains inactive."],
};
export function inboxReadinessExplanation(reason: string | null | undefined, es: boolean) {
  if (!reason) return "—";
  return explanations[reason.toLowerCase()]?.[es ? 0 : 1] ??
    (es ? "Revisar el estado del buzón y sus aprobaciones." : "Review mailbox status and approvals.");
}
