export const SERVICE_IDS = ["email", "notifications", "whatsapp", "payments", "toku", "crm", "audio"] as const;
export type ServiceId = typeof SERVICE_IDS[number];
export type CredentialPresence = "present" | "missing" | "unknown";
/** ready: configured and allowed to send. needs_setup: credentials, verification
 * or an approval is missing. turned_off: configured but deliberately switched off. */
export type ServiceState = "ready" | "needs_setup" | "turned_off";
export interface ServiceReadiness {
  state: ServiceState;
  available: boolean;
  reason: string;
  credentials: CredentialPresence;
  credentialSource: string;
}

export function serviceEntry(state: ServiceState, reason: string, credentials: CredentialPresence,
  credentialSource: string): ServiceReadiness {
  return { state, available: state === "ready", reason, credentials, credentialSource };
}

/** Plain-language reason for every readiness code: [Spanish, English]. */
const REASONS: Record<string, [string, string]> = {
  outbound_paused: ["Los envíos salientes están pausados en este entorno (vista previa o pruebas).", "Outgoing services are paused in this environment (preview or tests)."],
  go_live_retirement_pending: ["Los envíos están en espera hasta retirar los pendientes anteriores al lanzamiento; se reintenta automáticamente. Si continúa, vuelve a publicar.", "Sending is on hold until items queued before go-live are retired; it retries automatically. If it persists, republish."],
  // Email (support mailbox)
  email_ready: ["Envía desde el buzón de soporte verificado.", "Sends from the verified support mailbox."],
  email_controlled_recipient: ["Listo solo para el destinatario de prueba aprobado; el envío general requiere registrar la prueba de ida y vuelta.", "Ready for the approved test recipient only; general sending needs the recorded round-trip release."],
  production_only_paused: ["El correo funciona solo en el sitio en vivo; esta vista previa nunca envía.", "Email runs only on the live site; this preview never sends."],
  prelaunch_paused: ["El correo funciona solo en el sitio en vivo; esta vista previa nunca envía.", "Email runs only on the live site; this preview never sends."],
  owner_authorization_required: ["Conecta y aprueba el buzón de soporte en Configuración de comunicaciones.", "Connect and approve the support mailbox in Communication settings."],
  identity_verification_required: ["Verifica la identidad del buzón de soporte en Configuración de comunicaciones.", "Verify the support mailbox identity in Communication settings."],
  shared_scope_conflict: ["La identidad, el corte o la etiqueta del buzón no coinciden; revísalos en Configuración de comunicaciones.", "Mailbox identity, cutoff or label do not match; review them in Communication settings."],
  intake_approval_required: ["Aprueba la lectura del buzón en Configuración de comunicaciones.", "Approve mailbox reading in Communication settings."],
  sending_approval_required: ["El envío está desactivado en Configuración de comunicaciones.", "Sending is turned off in Communication settings."],
  shared_store_required: ["Falta configurar el almacén de soporte.", "The support store is not configured."],
  shared_store_schema_required: ["Falta parte del esquema de soporte; vuelve a publicar.", "Part of the support schema is missing; republish."],
  shared_store_mismatch: ["El almacén de soporte no coincide con el aprobado.", "The support store does not match the approved one."],
  shared_store_permission_required: ["Revisa los permisos del almacén de soporte.", "Review support store permissions."],
  shared_store_unavailable: ["No se pudo comprobar el almacén de soporte; inténtalo de nuevo.", "The support store could not be checked; try again."],
  mailbox_unavailable: ["No se pudo comprobar el buzón de soporte; inténtalo de nuevo.", "The support mailbox could not be checked; try again."],
  // Automatic notifications
  notifications_ready: ["Los acuses y confirmaciones automáticos se envían desde el buzón de soporte.", "Automatic receipts and confirmations send from the support mailbox."],
  notifications_email_not_ready: ["Las notificaciones automáticas usan el buzón de soporte, que aún no está listo.", "Automatic notifications use the support mailbox, which is not ready yet."],
  notifications_release_required: ["Registra la prueba de ida y vuelta y libera el envío general en Configuración de comunicaciones.", "Record the round-trip test and general release in Communication settings."],
  notifications_turned_off: ["Las notificaciones automáticas a clientes están desactivadas en Configuración de comunicaciones.", "Automatic customer notifications are turned off in Communication settings."],
  // WhatsApp
  whatsapp_ready: ["Twilio y el número de WhatsApp están configurados.", "Twilio and the WhatsApp number are configured."],
  twilio_not_configured: ["Faltan las credenciales de Twilio.", "Twilio credentials are missing."],
  whatsapp_number_missing: ["Falta el número remitente de WhatsApp.", "The WhatsApp sender number is missing."],
  whatsapp_turned_off: ["WhatsApp está desactivado en su configuración.", "WhatsApp is turned off in its settings."],
  wa_cloud_identity_required: ["Revisa los ID de Meta guardados.", "Check the saved Meta IDs."],
  wa_cloud_access_token_required: ["Falta el token de acceso de Meta en Secrets.", "The Meta access token is missing from Secrets."],
  wa_cloud_app_secret_required: ["Falta el secreto de la aplicación de Meta en Secrets.", "The Meta app secret is missing from Secrets."],
  wa_cloud_verify_token_required: ["Falta el token de verificación de Meta en Secrets.", "The Meta verify token is missing from Secrets."],
  wa_cloud_check_required: ["Comprueba la conexión con Meta.", "Check the connection to Meta."],
  wa_cloud_check_failed: ["No se pudo comprobar el número en Meta.", "The number could not be checked with Meta."],
  wa_cloud_identity_mismatch: ["El número devuelto por Meta no coincide con el esperado.", "The number returned by Meta does not match the expected identity."],
  wa_cloud_connected: ["Meta confirmó el ID del número; esto no verifica la recepción.", "Meta confirmed the phone ID; this does not verify receipt of messages."],
  wa_cloud_receiving_configured: ["La recepción está configurada localmente. Confirma la suscripción y prueba un mensaje en vivo.", "Receiving is configured locally. Confirm the subscription and test a live message."],
  wa_cloud_outbound_off: ["Las respuestas de Meta están desactivadas.", "Meta replies are turned off."],
  wa_cloud_reply_ready: ["Se permiten respuestas manuales de texto dentro de la ventana de atención.", "Manual text replies are allowed within the customer service window."],
  wa_cloud_wrong_thread: ["Esta conversación no pertenece al remitente de WhatsApp seleccionado.", "This conversation does not belong to the selected WhatsApp sender."],
  wa_cloud_window_closed: ["No hay un mensaje recibido por Meta en las últimas 24 horas.", "There is no Meta inbound message within the last 24 hours."],
  // Stripe
  stripe_ready_live: ["Las claves en vivo de Stripe se verificaron (solo lectura).", "Stripe live keys verified (read-only check)."],
  stripe_ready_sandbox: ["Las claves de prueba de Stripe se verificaron (solo lectura).", "Stripe test keys verified (read-only check)."],
  stripe_not_configured: ["No hay un perfil de Stripe activo.", "No active Stripe profile."],
  stripe_keys_incomplete: ["Al perfil de Stripe le falta la clave secreta o la publicable.", "The Stripe profile is missing its secret or publishable key."],
  stripe_mode_mismatch: ["Las claves de Stripe no coinciden con el modo seleccionado (en vivo o prueba).", "The Stripe keys do not match the selected mode (live or test)."],
  stripe_test_mode: ["Stripe está en modo de prueba; usa claves en vivo para cobrar pagos reales.", "Stripe is in test mode; switch to live keys to take real payments."],
  stripe_keys_invalid: ["Stripe rechazó las claves; actualízalas en Pagos.", "Stripe rejected the keys; update them in Payments."],
  stripe_check_failed: ["No se pudo contactar a Stripe para verificar las claves; inténtalo más tarde.", "Stripe could not be reached to verify the keys; try again later."],
  // Toku
  toku_ready: ["Toku está configurado y aprobado.", "Toku is configured and approved."],
  toku_not_configured: ["Falta la clave de API de Toku.", "The Toku API key is missing."],
  toku_approval_required: ["Toku requiere su aprobación de activación y evidencia.", "Toku needs its activation approval and evidence."],
  toku_account_setup: ["Faltan datos de la cuenta de Toku (cuenta, organización, flujo o métodos).", "Toku account details are missing (account, organization, flow or methods)."],
  // CRM
  crm_ready: ["Salesforce está conectado y la publicación aprobada.", "Salesforce is connected and release is approved."],
  salesforce_not_connected: ["Salesforce no está conectado.", "Salesforce is not connected."],
  salesforce_connection_unknown: ["No se pudo confirmar la conexión con Salesforce.", "The Salesforce connection could not be confirmed."],
  crm_approval_required: ["Faltan las aprobaciones de publicación y mapeo del CRM.", "CRM release and field-mapping approvals are missing."],
  // Audio
  audio_ready: ["La transcripción de audio está disponible.", "Audio transcription is available."],
  audio_not_configured: ["La transcripción de audio no está configurada.", "Audio transcription is not configured."],
  audio_turned_off: ["El asistente de audio está desactivado.", "The audio assistant is turned off."],
};

export function serviceReasonText(reason: string | null | undefined, es: boolean): string {
  const entry = reason ? REASONS[reason] : undefined;
  if (entry) return entry[es ? 0 : 1];
  return es ? "Revisa la configuración de este servicio." : "Review this service's setup.";
}

export function serviceStateLabel(state: ServiceState | undefined, es: boolean): string {
  return state === "ready" ? (es ? "Listo" : "Ready")
    : state === "turned_off" ? (es ? "Desactivado" : "Turned off")
      : (es ? "Requiere configuración" : "Needs setup");
}
