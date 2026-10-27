import type { DeletionKind } from "@shared/adminDeletion";

export class DeletionError extends Error {
  constructor(public code: string, public status = 409) { super(code); }
}
export const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new DeletionError("UNSUPPORTED_SCHEMA", 503);
  return `"${name}"`;
};
export const tableSql = (schema: string, table: string) => `${ident(schema)}.${ident(table)}`;

const quoteChildren = new Set([
  "inventory_items", "quote_services", "quote_add_ons", "quote_invitations", "quote_bids",
  "quote_status_history", "quote_activity_log", "quote_intake_attachments",
  "guest_quote_submissions", "pre_quote_notifications", "quote_calculations", "quote_documents", "crm_outbox",
]);
const companyChildren = new Set([
  "company_memberships", "partner_company_memberships", "partner_documents",
  "partner_vehicles", "partner_crews", "partner_operating_schedules",
  "partner_calendar_exceptions", "crew_availability_windows", "vehicle_availability_windows",
  "partner_status_history", "saved_addresses",
]);
const userChildren: Record<string, string[]> = {
  user_roles: ["user_id"], admin_permissions: ["user_id"], auth_identities: ["user_id"],
  existing_staff_signup_exemptions: ["user_id"], company_memberships: ["user_id"],
  partner_company_memberships: ["user_id"], saved_addresses: ["user_id"],
  password_reset_tokens: ["user_id"],
  admin_access_requests: ["user_id"],
};
export function referenceAction(kind: DeletionKind, schema: string, child: string, column: string, nullable: boolean,
  parentSchema?: string, parentTable?: string, parentColumn?: string) {
  if (schema !== "public") return "block";
  if (kind === "quotes") {
    if (["quote_client_intakes", "quote_prospects"].includes(child)) {
      return column === "quote_id" && parentSchema === "public" && parentTable === "quotes" && parentColumn === "id"
        ? "delete" : "block";
    }
    if (column === "quote_id" && quoteChildren.has(child)) return "delete";
    if (column === "quote_id" && nullable && ["conversations", "whatsapp_conversations", "support_tickets"].includes(child)) return "unlink";
  }
  if (kind === "companies" && companyChildren.has(child)) return "delete";
  if (kind === "companies" && nullable && ["conversations", "whatsapp_conversations"].includes(child)) return "unlink";
  if (kind === "users") {
    // Approval is for this ownership edge only, not the table's other references.
    if (child === "client_prospects") {
      return column === "user_id" && parentSchema === "public" && parentTable === "users" && parentColumn === "id"
        ? "delete" : "block";
    }
    // Preserve consumed capability evidence. Null issuer fails closed for pending grants.
    if (child === "platform_invitations" && nullable &&
        ["issuer_id", "accepted_user_id"].includes(column)) return "unlink";
    if (userChildren[child]?.includes(column)) return "delete";
    // Preserve other people's permissions/memberships and their history.
    if (nullable && (
      (child === "user_roles" && column === "granted_by") ||
      (["company_memberships", "partner_company_memberships"].includes(child) && ["invited_by", "updated_by"].includes(column)) ||
      (["activity_logs", "email_logs", "marketing_page_views", "conversations", "conversation_assignments",
        "whatsapp_conversations", "whatsapp_messages", "admin_access_requests", "admin_permissions",
        "admin_workspace_sections", "ai_pricing_prompts", "blog_posts", "platform_roles", "platform_secrets",
        "pricing_defaults", "pricing_formula_parameters", "seo_settings", "whatsapp_config"].includes(child))
    )) return "unlink";
  }
  return "block";
}
export const financialQuoteTables = [
  "quote_payment_receipts", "quote_finance_events", "quote_offer_payment_windows",
  "quote_cancellations", "quote_refunds", "quote_cancellation_authorizations", "quote_service_completions",
  "quote_additional_charges", "quote_additional_charge_receipts",
  "quote_offer_revisions", "operational_services",
];
