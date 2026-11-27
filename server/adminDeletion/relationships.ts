import { accountIdentityLabel } from "@shared/accountIdentity";
import type { PoolClient } from "pg";
import type { DeletionDependency } from "@shared/adminDeletion";
import { ident, tableSql } from "./policy";
import { companyDeletionIdentity } from "./companyIdentity";

const labels: Record<string, [string, string]> = {
  users: ["Cuenta de usuario", "User account"], companies: ["Empresa", "Business"],
  mover_profiles: ["Perfil de Mover (misma empresa)", "Mover profile (same business)"],
  company_memberships: ["Membresías de empresa", "Business memberships"],
  partner_company_memberships: ["Membresías de Mover", "Mover memberships"],
  platform_invitations: ["Invitaciones de plataforma", "Platform invitations"],
  quote_invitations: ["Invitaciones a cotizar", "Quote invitations"],
  quote_bids: ["Propuestas del Mover", "Mover bids"], quotes: ["Cotizaciones", "Quotes"],
  operational_services: ["Servicios operativos protegidos", "Protected operational services"],
  partner_vehicles: ["Vehículos", "Vehicles"], partner_crews: ["Equipo de trabajo", "Crews"],
  partner_documents: ["Documentos de Mover", "Mover documents"],
  partner_document_events: ["Historial de documentos protegido", "Protected document history"],
  document_type_events: ["Historial de requisitos documentales", "Document requirement history"],
  ratings: ["Evaluaciones protegidas", "Protected ratings"],
  rating_requests: ["Solicitudes de evaluación", "Rating requests"],
  stripe_profiles: ["Configuración de pagos protegida", "Protected payment configuration"],
  partner_participation: ["Participación del Mover", "Mover participation"],
  vehicle_schedule_events: ["Historial de agenda protegido", "Protected schedule history"],
  partner_operating_schedules: ["Horarios", "Operating schedules"],
  partner_calendar_exceptions: ["Excepciones de calendario", "Calendar exceptions"],
  crew_availability_windows: ["Disponibilidad de equipo", "Crew availability"],
  vehicle_availability_windows: ["Disponibilidad de vehículos", "Vehicle availability"],
  partner_status_history: ["Historial de estado del Mover", "Mover status history"],
  saved_addresses: ["Direcciones guardadas", "Saved addresses"],
  user_roles: ["Roles de usuario", "User roles"], admin_permissions: ["Permisos administrativos", "Administrative permissions"],
  auth_identities: ["Acceso vinculado a Clerk", "Mapped Clerk sign-in"],
  existing_staff_signup_exemptions: ["Excepciones de registro", "Signup exemptions"],
  password_reset_tokens: ["Recuperación de contraseña", "Password recovery"],
  admin_access_requests: ["Solicitudes de acceso", "Access requests"],
  inventory_items: ["Inventario", "Inventory"], quote_services: ["Servicios cotizados", "Quoted services"],
  quote_add_ons: ["Servicios adicionales", "Add-ons"], quote_status_history: ["Estados de cotización", "Quote status history"],
  quote_activity_log: ["Actividad de cotización", "Quote activity"], quote_intake_attachments: ["Adjuntos", "Attachments"],
  dossier_entries: ["Procedencia de archivos", "File provenance"], service_evidence_files: ["Archivos del servicio", "Service evidence files"],
  dossier_binary_objects: ["Inventario privado de archivos", "Private file inventory"],
  quote_client_intakes: ["Registro de captura de cotización", "Quote intake record"],
  quote_prospects: ["Vínculo de cotización con prospecto", "Quote prospect link"],
  client_prospects: ["Perfil de prospecto del cliente", "Client prospect profile"],
  guest_quote_submissions: ["Capturas de invitados", "Guest submissions"], pre_quote_notifications: ["Notificaciones", "Notifications"],
  quote_calculations: ["Cálculos", "Calculations"], quote_documents: ["Documentos de cotización", "Quote documents"],
  crm_outbox: ["Entregas CRM", "CRM deliveries"],
  dispatch_assignments: ["Asignaciones de despacho protegidas", "Protected dispatch assignments"],
  assignment_vehicles: ["Vehículos asignados", "Assigned vehicles"], assignment_crews: ["Equipos asignados", "Assigned crews"],
  assignment_reservations: ["Reservas de vehículos", "Vehicle reservations"],
  crew_assignment_reservations: ["Reservas de equipo", "Crew reservations"],
  service_collections: ["Cobros del servicio", "Service collections"],
  service_collection_events: ["Historial de cobros", "Collection history"],
  service_checklist_items: ["Verificaciones del servicio", "Service checklist"],
  service_timeline_events: ["Historial del servicio", "Service timeline"],
  service_feedback_requests: ["Solicitudes de evaluación", "Service feedback requests"],
  quote_final_offer_states: ["Estado de oferta enviada", "Sent-offer state"],
  quote_vehicle_selections: ["Selección de vehículos", "Vehicle selection"],
  service_preparations: ["Preparación del servicio", "Service preparation"],
  service_confirmations: ["Confirmación del servicio", "Service confirmation"],
  service_allocations: ["Personal del servicio", "Service staffing"],
  service_allocation_receipts: ["Comandos de personal", "Staffing command receipts"],
  service_vehicle_requests: ["Solicitudes de vehículos", "Vehicle requests"],
  sourcing_commitments: ["Asignación comercial del Mover", "Mover commercial commitment"],
  sourcing_rounds: ["Rondas de propuestas", "Bidding rounds"],
  sourcing_commands: ["Historial de asignación", "Sourcing command history"],
  quote_followup_attempts: ["Seguimiento comercial", "Commercial follow-up"],
  quote_reminder_intents: ["Recordatorios", "Reminders"],
  toku_links: ["Vínculos Toku retenidos", "Retained Toku links"],
  toku_operations: ["Operaciones Toku retenidas", "Retained Toku operations"],
  toku_transactions: ["Transacciones Toku protegidas", "Protected Toku transactions"],
  toku_refunds: ["Reembolsos Toku protegidos", "Protected Toku refunds"],
  toku_billing_documents: ["Documentos fiscales Toku", "Toku tax documents"],
  quote_business_actions: ["Comandos comerciales retenidos", "Retained commercial commands"],
  quote_audit_events: ["Auditoría comercial retenida", "Retained commercial audit"],
  initial_admin_claims: ["Cuenta inicial protegida", "Protected initial account"],
  activity_logs: ["Historial de actividad", "Activity history"], email_logs: ["Historial de correo", "Email history"],
  marketing_page_views: ["Visitas de marketing", "Marketing visits"], conversations: ["Conversaciones", "Conversations"],
  conversation_assignments: ["Asignaciones de conversación", "Conversation assignments"],
  whatsapp_conversations: ["Conversaciones de WhatsApp", "WhatsApp conversations"],
  whatsapp_messages: ["Mensajes de WhatsApp", "WhatsApp messages"], support_tickets: ["Solicitudes de soporte", "Support tickets"],
  admin_workspace_sections: ["Secciones administrativas", "Administrative sections"],
  ai_pricing_prompts: ["Configuración de precios IA", "AI pricing settings"], blog_posts: ["Publicaciones", "Blog posts"],
  platform_roles: ["Roles de plataforma", "Platform roles"], platform_secrets: ["Configuración protegida", "Protected settings"],
  pricing_defaults: ["Precios predeterminados", "Pricing defaults"],
  pricing_formula_parameters: ["Parámetros de precios", "Pricing parameters"], seo_settings: ["Configuración SEO", "SEO settings"],
  whatsapp_config: ["Configuración WhatsApp", "WhatsApp settings"],
};
const protectedLabels: Record<string, [string, string]> = {
  quote_payment_receipts: ["Comprobantes de pago", "Payment receipts"],
  quote_finance_events: ["Historial financiero", "Financial history"],
  quote_offer_payment_windows: ["Plazos de pago", "Payment windows"],
  quote_cancellations: ["Cancelaciones", "Cancellations"], quote_refunds: ["Reembolsos", "Refunds"],
  quote_cancellation_authorizations: ["Autorizaciones de cancelación", "Cancellation authorizations"],
  quote_additional_charges: ["Cargos adicionales", "Additional charges"],
  quote_additional_charge_receipts: ["Comprobantes de cargos", "Charge receipts"],
  quote_offer_revisions: ["Ofertas enviadas", "Sent offers"],
};
export const bilingual = (es: string, en: string) => ({ es, en });
/** Explicit, read-only paths to the existing quote workspace; no new delete policy. */
export function quoteReference(table: string, columns: Set<string>) {
  if (columns.has(`${table}.quote_id`)) return "quote_id";
  if (["service_checklist_items", "service_timeline_events"].includes(table) && columns.has(`${table}.service_id`))
    return `(SELECT s.quote_id FROM operational_services s WHERE s.id=${ident(table)}.service_id)`;
  if (table === "service_collection_events" && columns.has(`${table}.collection_id`))
    return `(SELECT s.quote_id FROM service_collections c JOIN operational_services s ON s.id=c.service_id
      WHERE c.id=${ident(table)}.collection_id)`;
  if (["assignment_vehicles", "assignment_crews", "assignment_reservations", "crew_assignment_reservations"].includes(table)
    && columns.has(`${table}.assignment_id`))
    return `(SELECT a.quote_id FROM dispatch_assignments a WHERE a.id=${ident(table)}.assignment_id)`;
  return undefined;
}
export function relationshipReason(table: string, column: string) {
  const roles: Record<string, [string, string]> = {
    user_id: ["titular de la cuenta", "account holder"], company_id: ["empresa asociada", "associated business"],
    owner_user_id: ["propietario", "owner"], invited_by: ["autor de invitación", "invitation author"],
    issuer_id: ["emisor de invitación", "invitation issuer"], accepted_user_id: ["invitación aceptada", "accepted invitation"],
    updated_by: ["autor de actualización", "update author"], granted_by: ["otorgante del rol", "role grantor"],
    acting_employee_id: ["empleado asistente", "assisting employee"], lead_customer_id: ["cliente prospecto", "lead customer"],
    created_by_admin_id: ["administrador creador", "creating administrator"], follow_up_owner_id: ["responsable de seguimiento", "follow-up owner"],
    owner_at_send_id: ["responsable al enviar", "owner at send"], owner_at_confirmation_id: ["responsable al confirmar", "owner at confirmation"],
    price_proposed_by: ["autor del precio", "price author"], assigned_mover_profile_id: ["Mover asignado", "assigned Mover"],
    mover_profile_id: ["perfil del Mover", "Mover profile"], member_user_id: ["miembro del equipo", "crew member"],
    vehicle_id: ["vehículo asignado", "assigned vehicle"], crew_id: ["equipo asignado", "assigned crew"],
    customer_id: ["cliente del servicio", "service customer"], reviewed_by: ["revisor", "reviewer"],
    actor_id: ["autor del evento", "event author"], completed_by: ["autor de verificación", "checklist author"],
    proposed_by: ["autor de asignación", "assignment author"], sent_by: ["autor de oferta enviada", "sent-offer author"],
    reviewer_id: ["revisor del documento", "document reviewer"], uploaded_by: ["autor del archivo", "file uploader"],
    admin_reviewed_by: ["revisor de propuesta", "bid reviewer"], final_approved_by: ["aprobador de propuesta", "bid approver"],
    rater_user_id: ["autor de evaluación", "rating author"], target_user_id: ["persona evaluada", "rated person"],
    quote_id: ["cotización asociada", "associated quote"], owned: ["registro propio", "owned record"],
  };
  const label = labels[table] || protectedLabels[table] || ["Relación por revisar", "Relationship requiring review"];
  const role = roles[column] || ["referencia asociada", "associated reference"];
  return bilingual(`${label[0]}: ${role[0]}.`, `${label[1]}: ${role[1]}.`);
}

/** Only explicit display fields leave the server; never invitation tokens or provider subjects. */
export async function describeRelationship(client: PoolClient, schema: string, table: string, scope: string,
  id: string, column: string, disposition: DeletionDependency["disposition"], count: number,
  columns: Set<string>): Promise<DeletionDependency> {
  const known = schema === "public" && (labels[table] || protectedLabels[table]);
  const label = known || ["Relación no reconocida — requiere revisión", "Unrecognized relationship — review required"];
  const dependency: DeletionDependency = {
    key: `${schema}.${table}:${column}:${scope}`, disposition, count,
    label: bilingual(label[0], label[1]),
    reason: !known ? bilingual(`Referencia poblada sin política aprobada (${schema}.${table}.${column}). No hay un destino conocido; solicita revisión del esquema.`,
      `Populated reference without an approved policy (${schema}.${table}.${column}). No known destination; request schema review.`)
      : disposition === "block" ? bilingual("Debe resolverse antes. Si es historial protegido, consérvalo; no lo borres para desbloquear.",
        "Must be resolved first. If this is protected history, retain it; do not erase it to unblock deletion.")
       : disposition === "retain" ? bilingual("Se conserva íntegro, con su identificador, fecha, autor y referencia original de cotización. No se elimina ni se desvincula.",
         "Retained unchanged, including its ID, timestamp, author and original quote reference. Not deleted or unlinked.")
       : disposition === "unlink" ? bilingual("Se conserva el registro y se quita únicamente este vínculo.",
        "The record remains; only this association is removed.")
      : bilingual("Se elimina únicamente este registro dependiente; las cuentas de miembros y sus empresas no se eliminan.",
        "Only this dependent record is deleted; member accounts and their businesses are not deleted."),
    records: [],
  };
  if (!known) return dependency;
  if (disposition === "delete" && table === "client_prospects") {
    dependency.reason = bilingual(
      "Se elimina el perfil duradero de prospecto de esta cuenta junto con el usuario. Ya no será posible vincular este perfil a una cuenta en el futuro. El estado del prospecto no concede autenticación ni acceso.",
      "This account's durable prospect profile is deleted with the user. Future claiming of this profile will no longer be possible. Prospect state does not grant authentication or access.");
  }
  if (disposition === "delete" && ["quote_client_intakes", "quote_prospects"].includes(table)) {
    dependency.reason = bilingual(
      "Solo se eliminan los registros de captura o vínculos de esta cotización. Se conservan la cuenta del cliente, su perfil duradero de prospecto, la empresa y los vínculos de otras cotizaciones para una posible vinculación posterior de la cuenta.",
      "Only this quote's intake or link records are deleted. The client account, durable prospect profile, business and other quotes' links remain available for later account claiming.");
  }
  const relationship = relationshipReason(table, column);
  dependency.reason = bilingual(`${relationship.es} ${dependency.reason.es}`, `${relationship.en} ${dependency.reason.en}`);
  const personColumns = ["user_id", "member_user_id", "actor_id", "completed_by", "invited_by", "updated_by",
    "issuer_id", "accepted_user_id", "reviewer_id", "uploaded_by", "rater_user_id", "target_user_id"];
  const fields = ["id", "name", "full_name", "company_name", "file_name", "label", "action", "email", "invited_email",
    "role", "status", "quote_id", "company_id", "mover_profile_id", "vehicle_id", "crew_id", "document_id",
    ...(table === "client_prospects" ? ["state"] : []), ...personColumns]
    .filter(field => columns.has(`${table}.${field}`));
  if (!fields.length) return dependency;
  const quoteExpression = quoteReference(table, columns);
  const { rows } = await client.query(`SELECT ${fields.map(ident).join(",")}${quoteExpression ? `,${quoteExpression} AS linked_quote_id` : ""}
    FROM ${tableSql(schema, table)} WHERE ${scope}`, [id]);
  for (const row of rows) {
    let person = "", personEs = "", business = "", href: string | undefined;
    // Membership effects must name the affected member, not merely repeat the
    // inviter/updater whose deletion prompted this preview.
    const personId = row.user_id || row.member_user_id || (personColumns.includes(column) && row[column]) || row.actor_id;
    if (personId) {
      const { rows: [user] } = await client.query("SELECT full_name,first_name,last_name,email FROM users WHERE id=$1", [personId]);
      const identity = { fullName: user?.full_name, firstName: user?.first_name, lastName: user?.last_name, email: user?.email };
      person = `${accountIdentityLabel(identity)} · ${personId}`;
      personEs = `${accountIdentityLabel(identity, true)} · ${personId}`;
      href = `/admin/dashboard/users/${encodeURIComponent(personId)}`;
    }
    let profileId = table === "partner_company_memberships" ? row.company_id
      : table === "mover_profiles" ? row.id : row.mover_profile_id;
    const companyId = table === "company_memberships" ? row.company_id : undefined;
    let resource = "";
    if (row.vehicle_id || row.crew_id || row.document_id) {
      const resourceTable = row.vehicle_id ? "partner_vehicles" : row.crew_id ? "partner_crews" : "partner_documents";
      const { rows: [record] } = await client.query(`SELECT ${row.document_id && !row.vehicle_id && !row.crew_id ? "file_name" : "name"} AS name,mover_profile_id FROM ${ident(resourceTable)} WHERE id=$1`,
        [row.vehicle_id || row.crew_id || row.document_id]);
      resource = record?.name || row.vehicle_id || row.crew_id || row.document_id;
      profileId ||= record?.mover_profile_id;
    }
    if (companyId || profileId) {
      const { rows: [company] } = await client.query(`SELECT id,name FROM companies WHERE ${companyId ? "id" : "mover_profile_id"}=$1`, [companyId || profileId]);
      business = company ? companyDeletionIdentity(company.id, company.name).label : companyId || profileId;
      // A compatibility profile without a canonical business needs mapping
      // review, not a guessed company URL (or a link back to its owner).
      href = company ? `/admin/dashboard/companies/${encodeURIComponent(company.id)}` : undefined;
      if (!company && profileId) {
        const { rows: [profile] } = await client.query("SELECT company_name FROM mover_profiles WHERE id=$1", [profileId]);
        business = companyDeletionIdentity(profileId, profile?.company_name).label;
        dependency.reason = bilingual(`${relationship.es} Revisa la identidad canónica antes de continuar; no se encontró su empresa.`,
          `${relationship.en} Review the canonical identity before continuing; its business mapping was not found.`);
      }
    }
    let quote = "";
    if (row.linked_quote_id) {
      const { rows: [q] } = await client.query("SELECT id,quote_number FROM quotes WHERE id=$1", [row.linked_quote_id]);
      if (q) { quote = q.quote_number || q.id; href = `/admin/dashboard/quotes/${encodeURIComponent(q.id)}`; }
    }
    const recordName = table === "companies" || table === "mover_profiles"
      ? companyDeletionIdentity(row.id, table === "companies" ? row.name : row.company_name).label
      : [row.name, row.full_name, row.company_name, row.file_name, row.label]
        .find(value => typeof value === "string" && value.trim());
    const displayFields = (personLabel: string, es = false) => [recordName,
      row.invited_email ? `${es ? "Correo de invitación" : "Invitation email"}: ${row.invited_email}` :
        row.email ? `${es ? "Correo de contacto (no es identidad de cuenta)" : "Contact email (not account identity)"}: ${row.email}` : "",
       personLabel, business, resource, quote, row.role, row.status, row.action,
       table === "client_prospects" ? `${es ? "Estado del prospecto" : "Prospect state"}: ${
         ({ unclaimed: es ? "sin vincular" : "unclaimed", claimed: es ? "vinculado" : "claimed",
           review: es ? "en revisión" : "review" } as Record<string, string>)[row.state] || (es ? "requiere revisión" : "requires review")}` : "",
     ].filter(Boolean).join(" · ") || String(row.id || personId || profileId || companyId);
    dependency.records.push({ id: String(row.id || personId || profileId || companyId),
      labelEs: displayFields(personEs, true),
      label: displayFields(person), href });
  }
  dependency.records.sort((a, b) => a.id.localeCompare(b.id) || a.label.localeCompare(b.label));
  return dependency;
}
