import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db";
import { getPlatformAdminAccess } from "../authMiddleware";
import { canonical } from "@shared/finalOffer";
import { administrativeWorkStage } from "@shared/quoteAdministrativeProgression";
import { QuoteLifecycleError } from "./quoteLifecycle";
import { scheduledCorrectionReady } from "./scheduledCorrectionInstall";
import { scheduledCorrectionStatus } from "./scheduledCorrectionContract";
import { correctionSetupFailure } from "./scheduledCorrectionDiagnostics";

export type CorrectionActor = { id: string; activeRole?: string; impersonating?: boolean };
const fail = (message: string, status = 409): never => { throw new QuoteLifecycleError(message, status); };
const setup = (phase: "preview" | "execute" = "preview", error?: unknown) => correctionSetupFailure("dependency_schema_missing", phase, error);
const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
type Rule = { name: string; scope: string; disposition: "delete" | "retain" | "release"; label: string; block?: string };
const serviceScope = "service_id=$2";
// Missing tables are NOT empty dependencies. All these areas must be verifiable.
const rules: Rule[] = [
  { name: "service_execution_receipts", scope: serviceScope, disposition: "delete", label: "Comandos operativos" },
  { name: "service_preparations", scope: serviceScope, disposition: "delete", label: "Preparación" },
  { name: "service_checklist_items", scope: serviceScope, disposition: "delete", label: "Verificaciones" },
  { name: "service_timeline_events", scope: serviceScope, disposition: "delete", label: "Historial operativo" },
  { name: "service_collection_events", scope: "collection_id IN (SELECT id FROM service_collections WHERE service_id=$2)", disposition: "retain", label: "Eventos de cobro operativo",
    block: "Existe historial de cobro operativo; requiere revisión financiera." },
  { name: "service_collections", scope: serviceScope, disposition: "delete", label: "Cobro operativo pendiente" },
  { name: "service_confirmations", scope: "service_id=$2 OR quote_id=$1", disposition: "delete", label: "Confirmación no enviada" },
  { name: "delivery_operations", scope: "key IN (SELECT 'service-confirmation:'||id FROM service_confirmations WHERE quote_id=$1)",
    disposition: "retain", label: "Entregas de confirmación", block: "Existe una operación de entrega para la confirmación. Revisa su estado con soporte antes de corregir." },
  { name: "support_email_messages", scope: "intent_key IN (SELECT 'service-confirmation:'||id FROM service_confirmations WHERE quote_id=$1)",
    disposition: "retain", label: "Mensajes de confirmación", block: "Existe evidencia de mensaje de confirmación. Debe revisarse sin eliminar su historial." },
  { name: "service_feedback_requests", scope: serviceScope, disposition: "retain", label: "Evaluaciones", block: "Existen solicitudes de evaluación; revisa la ejecución con Operaciones." },
  { name: "partner_service_evidence", scope: serviceScope, disposition: "retain", label: "Evidencia del Mover", block: "Existe evidencia de ejecución del Mover; no puede eliminarse como error administrativo." },
  { name: "service_physical_completions", scope: serviceScope, disposition: "retain", label: "Realización física", block: "El servicio ya tiene constancia de realización." },
  { name: "quote_service_completions", scope: "quote_id=$1 OR service_id=$2", disposition: "retain", label: "Cierre realizado", block: "La oportunidad ya tiene un cierre Realizada." },
  ...[
    ["quote_payment_receipts", "Comprobantes de pago"],
    ["quote_additional_charge_receipts", "Pagos adicionales"],
    ["quote_refunds", "Reembolsos"],
    ["quote_adjustment_refunds", "Reembolsos de ajustes"],
    ["quote_cancellations", "Cancelaciones"],
    ["quote_additional_charges", "Cargos adicionales"],
    ["quote_price_adjustments", "Ajustes financieros"],
    ["toku_links", "Vínculos y actividad Toku"],
  ].map(([name, label]): Rule => ({ name, label, scope: "quote_id=$1", disposition: "retain",
    block: `${label}: existe una obligación financiera o actividad del proveedor. Requiere revisión individual; esta acción no reembolsa ni anula documentos.` })),
  { name: "quote_finance_events", scope: "quote_id=$1", disposition: "retain", label: "Historial financiero" },
  { name: "quote_offer_revisions", scope: "quote_id=$1", disposition: "retain", label: "Ofertas originales" },
  { name: "quote_final_offer_states", scope: "quote_id=$1", disposition: "retain", label: "Evidencia de envío" },
  { name: "quote_business_actions", scope: "quote_id=$1", disposition: "retain", label: "Comandos comerciales" },
  { name: "mover_incident_events", scope: "snapshot->>'serviceId'=$2", disposition: "retain", label: "Incidentes del Mover",
    block: "Existe un incidente vinculado al servicio; revisa su evidencia con Operaciones." },
  { name: "quote_reminder_intents", scope: "quote_id=$1", disposition: "retain", label: "Recordatorios" },
  { name: "dispatch_assignments", scope: "id=$3", disposition: "release", label: "Asignación conservada y retirada" },
  { name: "assignment_reservations", scope: "assignment_id=$3", disposition: "release", label: "Reservas de vehículos" },
  { name: "crew_assignment_reservations", scope: "assignment_id=$3", disposition: "release", label: "Reservas de personal" },
  { name: "service_allocations", scope: "assignment_id=$3", disposition: "retain", label: "Historial de personal" },
  { name: "service_vehicle_requests", scope: "assignment_id=$3", disposition: "retain", label: "Solicitudes de vehículos" },
  { name: "service_allocation_receipts", scope: "scope='allocation:'||$3", disposition: "retain", label: "Comandos de asignación" },
  { name: "assignment_vehicles", scope: "assignment_id=$3", disposition: "retain", label: "Vehículos de la asignación" },
  { name: "assignment_crews", scope: "assignment_id=$3", disposition: "retain", label: "Personal de la asignación" },
];
type TableSnapshot = Rule & { rows: any[] };
export async function requireCorrectionActor(actor: CorrectionActor) {
  if (!actor.id || actor.impersonating) fail("Solo el superadministrador activo, sin suplantación, puede corregir este cierre.", 403);
  const access = await getPlatformAdminAccess(actor.id, actor.activeRole);
  const user = (await pool.query("SELECT is_active FROM users WHERE id=$1", [actor.id])).rows[0];
  if (!user?.is_active || access.activePlatformRole !== "super_admin" || !access.effectivePermissions.includes("*"))
    fail("Selecciona tu rol de superadministrador activo para corregir este cierre.", 403);
}
export async function lockCorrectionTables(client: PoolClient) {
  // Rare destructive command: serialize soft references, claims and role changes
  // as well as FKs. A short lock timeout gives an actionable retry, not a queue.
  const tables = (await client.query(`SELECT c.oid::regclass::text AS name FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname`)).rows;
  for (const t of tables) await client.query(`LOCK TABLE ${t.name} IN SHARE ROW EXCLUSIVE MODE`);
}
export async function correctionPlan(client: PoolClient, quoteId: string, phase: "preview" | "execute" = "preview") {
  const readiness = await scheduledCorrectionStatus(client);
  if (!readiness.ready) correctionSetupFailure(readiness.code!, phase);
  // Check all dependencies before reading any opportunity. Absent evidence
  // storage is not equivalent to an empty financial/execution history.
  const missing = await client.query(`SELECT x FROM unnest($1::text[]) x WHERE to_regclass('public.'||x) IS NULL`,
    [[...rules.map(r => r.name), "quotes", "operational_services", "quote_activity_log", "quote_status_history"]]);
  if (missing.rowCount) setup(phase);
  const q = (await client.query("SELECT to_jsonb(q) AS row FROM quotes q WHERE id=$1", [quoteId])).rows[0]?.row;
  if (!q) fail("No se encontró la cotización.", 404);
  const services = (await client.query("SELECT to_jsonb(s) AS row FROM operational_services s WHERE quote_id=$1", [quoteId])).rows;
  if (services.length > 1) fail("Hay varios servicios vinculados; requiere revisión individual.");
  const s = services[0]?.row || null;
  const legacyConfirmed = !q.commercial_stage && !!q.commercial_confirmed_at && !!s;
  const stage = administrativeWorkStage(q.commercial_stage || (legacyConfirmed ? "confirmed" : "submitted_new"),
    { commercialStage: q.commercial_stage, isPartial: q.is_partial, finalReview: q.final_review });
  if (stage !== "confirmed" || q.is_partial || ["completed", "cancelled", "lost"].includes(q.commercial_stage) ||
    ["completed", "cancelled", "lost", "closed_lost", "service_performed"].includes(q.workflow_status))
    fail("La corrección solo está disponible en Cerrada – Programada.");
  if (s && (!s.service_number || s.started_at || s.finished_at || s.completed_at || s.cancelled_at ||
    !["confirmed", "scheduled", "preparation", "ready"].includes(s.stage)))
    fail("El servicio inició, terminó, fue cancelado o tiene una etapa no corregible. Revisa Operaciones.");
  const ids = [quoteId, s?.id || "", s?.assignment_id || ""];
  const tables: TableSnapshot[] = [];
  const blockers: string[] = [];
  for (const r of rules) {
    if (!(await client.query("SELECT to_regclass($1) IS NOT NULL AS present", ["public." + r.name])).rows[0].present) setup(phase);
    // Unused parameters must be typed too (PostgreSQL cannot infer $1/$2).
    const result = await client.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') AS rows
      FROM ${ident(r.name)} t WHERE ($1::text IS NOT NULL AND $2::text IS NOT NULL AND $3::text IS NOT NULL) AND (${r.scope})`, ids);
    const rows = result.rows[0].rows;
    tables.push({ ...r, rows });
    if (rows.length && r.block) blockers.push(r.block);
  }
  const rows = (name: string) => tables.find(t => t.name === name)!.rows;
  if (rows("service_preparations").some(r => r.departed_at)) blockers.push("La salida del servicio ya fue registrada.");
  if (rows("service_execution_receipts").some(r => /start|depart|finish|complet|perform/.test(JSON.stringify(r.result))))
    blockers.push("Existen comandos de ejecución física; requiere revisión de Operaciones.");
  if (rows("service_timeline_events").some(r => /^service\.(start|depart|finish|complet|perform|feedback)/.test(r.type)))
    blockers.push("El historial contiene ejecución física o cierre del servicio; requiere revisión de Operaciones.");
  if (rows("service_collections").some(r => r.status !== "pending" || r.method !== "manual" ||
    r.verified_at || r.submitted_at || r.refunded_at || r.provider || r.external_reference || r.evidence_reference))
    blockers.push("El cobro operativo tiene evidencia financiera o del proveedor. No se elimina.");
  if (rows("service_collection_events").length) blockers.push("Existe historial de cobro operativo; requiere revisión financiera.");
  if (rows("service_confirmations").some(r => r.service_id !== s?.id || r.status !== "suppressed" || r.attempts !== 0 || r.provider_id))
    blockers.push("La confirmación tiene envío pendiente, en curso o evidencia del proveedor. Resuélvela antes de corregir.");
  if (rows("quote_finance_events").some(r => /payment|receipt|refund|invoice|toku|charge|cancel/i.test(r.type)))
    blockers.push("El historial financiero contiene pagos, reembolsos o actividad del proveedor; debe conservarse y revisarse.");
  if (rows("quote_offer_revisions").some(r => r.payment_request?.hostedUrl || r.payment_request?.method === "hosted_link"))
    blockers.push("Una oferta conserva un vínculo de cobro externo. Debe revisarse con el proveedor antes de corregir; no se desactiva ni se borra automáticamente.");
  if (rows("dispatch_assignments").some(r => r.quote_id !== quoteId || !["proposed", "accepted", "cancelled", "rejected"].includes(r.status)))
    blockers.push("La asignación vinculada no corresponde a esta cotización o ya está en ejecución.");
  if (rows("service_vehicle_requests").some(r => !["cancelled", "rejected", "fulfilled"].includes(r.status)))
    blockers.push("Hay solicitudes de vehículos sin resolver. Resuélvelas desde Servicios.");
  if (rows("quote_reminder_intents").some(r => !["suppressed", "sent", "provider_accepted", "cancelled", "expired", "failed"].includes(r.status)))
    blockers.push("Hay recordatorios pendientes o inciertos; revisa su entrega antes de corregir.");
  // Detect new and unclassified cascades before any DELETE. Quote-owned sourcing,
  // fleet, files and assignments are retained, not traversed as service-owned.
  const edges = (await client.query(`SELECT c.conrelid::regclass::text AS child, a.attname AS col,
    c.confrelid::regclass::text AS parent, cardinality(c.conkey) AS width
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
    WHERE c.contype='f' AND c.confrelid=ANY($1::regclass[])`,
    [["operational_services", ...tables.filter(t => t.disposition === "delete").map(t => t.name)]])).rows;
  for (const edge of edges) {
    const known = tables.find(t => t.name === edge.child && t.scope.includes(edge.col));
    if (!known || edge.width !== 1) blockers.push(`Dependencia operativa no revisada (${edge.child}). Solicita revisión; no se eliminó nada.`);
  }
  const softEdges = (await client.query(`SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema='public' AND column_name IN ('service_id','collection_id') ORDER BY table_name,column_name`)).rows;
  for (const edge of softEdges) {
    if (tables.some(t => t.name === edge.table_name) || edge.table_name === "scheduled_closure_corrections") continue;
    const scope = edge.column_name === "service_id" ? `${ident(edge.column_name)}=$1` :
      `${ident(edge.column_name)} IN (SELECT id FROM service_collections WHERE service_id=$1)`;
    const n = (await client.query(`SELECT count(*)::int AS n FROM ${ident(edge.table_name)} WHERE ${scope}`, [ids[1]])).rows[0].n;
    if (n) blockers.push(`Hay evidencia operativa sin política revisada (${edge.table_name}). Solicita revisión; no se eliminó nada.`);
  }
  if (s) tables.push({ name: "operational_services", scope: "id=$2", disposition: "delete", label: "Servicio USG", rows: [s] });
  const snapshot = { quote: q, service: s, tables };
  const digest = createHash("sha256").update(canonical(snapshot)).digest("hex");
  return { snapshot, digest, blockers, quoteId, quoteNumber: q.quote_number || quoteId,
    serviceId: s?.id || null, serviceNumber: s?.service_number || null,
    affected: tables.map(t => ({ name: t.name, label: t.label, disposition: t.disposition, count: t.rows.length })) };
}
const sign = (body: string) => {
   if (!process.env.SESSION_SECRET) correctionSetupFailure("signing_unavailable", "preview");
  return createHmac("sha256", process.env.SESSION_SECRET!).update(body).digest("base64url");
};
export async function previewScheduledCorrection(actor: CorrectionActor, quoteId: string) {
  await requireCorrectionActor(actor);
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const plan = await correctionPlan(client, quoteId);
    await client.query("COMMIT");
    const body = Buffer.from(JSON.stringify({ actor: actor.id, quoteId, digest: plan.digest,
      serviceId: plan.serviceId, expires: Date.now() + 10 * 60_000 })).toString("base64url");
    return { quoteId, quoteNumber: plan.quoteNumber, serviceNumber: plan.serviceNumber, affected: plan.affected,
      blockers: plan.blockers, confirmation: `ELIMINAR ${plan.serviceNumber || "SIN SERVICIO"}`,
      token: `${body}.${sign(body)}` };
  } catch (e: any) {
    await client.query("ROLLBACK");
    if (["42P01", "42703", "42883"].includes(e.code)) setup("preview", e);
    if (!(e instanceof QuoteLifecycleError)) correctionSetupFailure("inspection_failed", "preview", e);
    throw e;
  }
  finally { client.release(); }
}
export async function executeScheduledCorrection(actor: CorrectionActor, quoteId: string,
  input: { token: string; reason: string; confirmation: string; permanentDeletion: true }) {
  await requireCorrectionActor(actor);
  if (!input.reason?.trim() || input.reason.trim().length > 2000 || input.permanentDeletion !== true)
    fail("Escribe el motivo y confirma la eliminación permanente.", 400);
  let token: any;
  try {
    const [body, mac, extra] = input.token.split(".");
    const expected = Buffer.from(sign(body)), supplied = Buffer.from(mac);
    if (extra || supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) throw new Error();
    token = JSON.parse(Buffer.from(body, "base64url").toString());
    if (token.actor !== actor.id || token.quoteId !== quoteId || token.expires < Date.now()) throw new Error();
  } catch { fail("La revisión venció o cambió la identidad. Abre de nuevo la corrección."); }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SET LOCAL statement_timeout='20s'");
    // Same lock order as commands; table locks serialize direct and worker writes.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["quote:" + quoteId]);
    await lockCorrectionTables(client);
    await requireCorrectionActor(actor);
    if (!await scheduledCorrectionReady(client)) {
      const status = await scheduledCorrectionStatus(client);
      correctionSetupFailure(status.code || "inspection_failed", "execute");
    }
    const prior = (await client.query(`SELECT id,request_digest,actor_id,reason,snapshot->>'confirmation' AS confirmation
      FROM scheduled_closure_corrections WHERE quote_id=$1 AND request_digest=$2`, [quoteId, token.digest])).rows[0];
    if (prior) {
      if (prior.actor_id !== actor.id || prior.reason !== input.reason.trim() || prior.confirmation !== input.confirmation)
        fail("Esta corrección ya se aplicó con otra confirmación.");
      await client.query("COMMIT");
      return { corrected: true, correctionId: prior.id, replayed: true };
    }
    const plan = await correctionPlan(client, quoteId, "execute");
    if (plan.digest !== token.digest || plan.serviceId !== token.serviceId)
      fail("Los registros cambiaron. Abre de nuevo la corrección y revisa los folios.");
    if (plan.blockers.length) fail(plan.blockers.join(" "));
    if (input.confirmation !== `ELIMINAR ${plan.serviceNumber || "SIN SERVICIO"}`) fail("La confirmación no coincide con el folio.", 400);
    const q = plan.snapshot.quote;
    const wasAuthoritativelyConfirmed = q.commercial_stage === "confirmed" || (!q.commercial_stage && !!q.commercial_confirmed_at);
    // Sent delivery truth stays unchanged. No payment or sending is invented.
    const nextQuote = { ...q, commercial_stage: wasAuthoritativelyConfirmed ? "sent" : q.commercial_stage,
      workflow_status: wasAuthoritativelyConfirmed ? "sent" : q.workflow_status,
      status: "pending", commercial_confirmed_at: null, owner_at_confirmation_id: null,
      commercial_version: q.commercial_version + 1,
      final_review: { ...q.final_review, administrativeOutcome: null, manualSendConfirmationRequired: false,
        administrativeProgression: { kind: "advanced_without_sending", actorId: actor.id, recordedAt: new Date().toISOString(),
          reason: "scheduled_closure_correction", prior: q.final_review?.administrativeProgression || null } } };
    const id = randomUUID();
    await client.query("SELECT set_config('app.quote_actor',$1,true),set_config('app.platform_role','super_admin',true),set_config('app.quote_reason',$2,true)",
      [actor.id, input.reason.trim()]);
    await client.query(`INSERT INTO scheduled_closure_corrections
      (id,quote_id,service_id,service_number,actor_id,reason,request_digest,transaction_id,snapshot)
      VALUES($1,$2,$3,$4,$5,$6,$7,txid_current()::text,$8)`, [
      id, quoteId, plan.serviceId || `no-service:${id}`, plan.serviceNumber || "SIN SERVICIO", actor.id,
      input.reason.trim(), plan.digest, JSON.stringify({ ...plan.snapshot, nextQuote, confirmation: input.confirmation }),
    ]);
    await client.query("SELECT set_config('app.scheduled_correction',$1,true)", [id]);
    for (const table of plan.snapshot.tables.filter(t => t.disposition === "delete")) {
      if (!table.rows.length) continue;
      const pk = table.name === "service_preparations" ? "service_id" : "id";
      await client.query(`DELETE FROM ${ident(table.name)} WHERE ${ident(pk)}=ANY($1::text[])`,
        [table.rows.map(r => r[pk])]);
    }
    // Quote-owned assignment history remains. Only this service's reservation
    // is released, never fleet inventory, calendars, or another assignment.
    const assignmentId = plan.snapshot.service?.assignment_id;
    if (assignmentId) {
      for (const table of ["assignment_reservations", "crew_assignment_reservations"])
        await client.query(`UPDATE ${ident(table)} SET status='released',released_at=now()
          WHERE assignment_id=$1 AND status IN ('tentative','confirmed')`, [assignmentId]);
      await client.query("UPDATE dispatch_assignments SET status='cancelled',updated_at=now() WHERE id=$1 AND status IN ('proposed','accepted')", [assignmentId]);
    }
    await client.query(`UPDATE quotes SET commercial_stage=$2,workflow_status=$3,status=$4,
      commercial_confirmed_at=NULL,owner_at_confirmation_id=NULL,commercial_version=$5,final_review=$6,updated_at=now() WHERE id=$1`,
      [quoteId, nextQuote.commercial_stage, nextQuote.workflow_status, nextQuote.status, nextQuote.commercial_version, JSON.stringify(nextQuote.final_review)]);
    await client.query(`INSERT INTO quote_activity_log(quote_id,actor_type,actor_id,action_type,description,description_es,metadata)
      VALUES($1,'admin',$2,'commercial.scheduled_closure_corrected',
        'Mistaken scheduled closure reversed; operational service permanently removed',
        'Cierre Programada corregido; servicio eliminado permanentemente',$3)`,
      [quoteId, actor.id, JSON.stringify({ correctionId: id, serviceId: plan.serviceId, serviceNumber: plan.serviceNumber, reason: input.reason.trim() })]);
    await client.query(`INSERT INTO quote_status_history(quote_id,from_status,to_status,actor_type,actor_id,note)
      VALUES($1,'confirmed','sent','admin',$2,$3)`, [quoteId, actor.id, input.reason.trim()]);
    await client.query("COMMIT");
    return { corrected: true, correctionId: id, serviceNumber: plan.serviceNumber };
  } catch (e: any) {
    await client.query("ROLLBACK");
    if (["55P03", "40P01", "57014", "40001"].includes(e.code))
      fail("Hay otra operación en curso. No se cambió nada; vuelve a abrir la corrección.");
    if (["42P01", "42703", "42883"].includes(e.code)) setup("execute", e);
    throw e;
  } finally { client.release(); }
}
