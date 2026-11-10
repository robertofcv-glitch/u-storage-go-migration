import { Router, type Response } from "express";
import { requireCommunicationAccess } from "./communicationAuthorization";
import { canReadCommunicationInbox } from "@shared/communicationAccess";
import { z, ZodError } from "zod";
import { pool as businessPool } from "./db";
import { inboxPool as pool, sharedMailboxKey, sharedStoreConfigured, sharedStoreBinding, supportStoreError } from "./services/supportInboxStore";
import { getCallerUserId, requireAdmin, requirePlatformPermission, getPlatformAdminAccess } from "./authMiddleware";
import { gmailProvider, InboxError } from "./services/supportGmailProvider";
import { mailboxStatus, createSwitchPreview, applySwitch, verifyMailbox, activateMailbox, pauseMailbox, hasRecordedRoundTrip } from "./services/supportMailboxControl";
import { activeMailbox, mailboxTransaction, mailboxRead, ticketTransaction, sharedContentMailbox, inboxEnvironment, staffIdentity, requireMailbox, ticketForMailbox, ticketDto, messageDto, auditInbox } from "./services/supportInboxRepository";
import { reconcileTicketEnvironments } from "./services/supportInboxEnvironments";
import { syncSupportInbox, invokeSupportSync } from "./services/supportInboxSync";
import { sendStaffEmail, replyRecipients, intentIdentity } from "./services/supportInboxSend";
import { migrationModeEnabled } from "./migrationSafety";
import { resolveInboxScope, inboxScopeSql, assertTicketInboxScope, scopedInbox, validateInboxLinks, scopedTicketDto, canReadInboxQuote, canReadInboxCustomer, inboxCustomerRecipients, assertInboxCustomerRecipients } from "./services/supportInboxScope";

function errors(res: Response, error: unknown) {
  if (error instanceof InboxError) return res.status(error.status).json({ code: error.code, message: error.message });
  if (error instanceof ZodError) return res.status(400).json({ code: "INVALID_INPUT", message: "Review the supplied fields, recipient addresses and attachment limits." });
  if (["42P01", "42703", "42501", "25006"].includes((error as any)?.code)) {
    const storage = supportStoreError(error);
    return res.status(storage.status).json({ code: storage.code, message: storage.message });
  }
  // No SQL, provider responses or message content leak through error messages.
  return res.status(503).json({ code: "INBOX_UNAVAILABLE", message: "Inbox operation could not be completed. Preserve the send intent and review synchronization/provider acceptance before retrying." });
}
const id = z.string().uuid();
async function staffList() {
  const rows = (await businessPool.query(`SELECT DISTINCT u.id,COALESCE(u.full_name,u.first_name,'Staff') AS name
    FROM users u JOIN user_roles r ON r.user_id=u.id WHERE u.is_active=true AND r.is_active=true
    AND r.role NOT IN ('client','mover') ORDER BY name LIMIT 200`)).rows;
  const staff = [];
  for (const row of rows) {
    // Role assignment must grant communications in at least one selectable role.
    const access = await getPlatformAdminAccess(row.id);
    let allowed = canReadCommunicationInbox(access.effectivePermissions);
    for (const role of access.platformRoles) {
      if (allowed) break;
      const candidate = await getPlatformAdminAccess(row.id, role);
      allowed = canReadCommunicationInbox(candidate.effectivePermissions);
    }
    if (allowed) staff.push({ id: staffIdentity(row.id), name: row.name, environment: inboxEnvironment() });
  }
  if (!sharedStoreConfigured()) return staff;
  await pool.query("UPDATE support_staff SET active=false WHERE environment=$1 AND NOT(id=ANY($2::text[]))",
    [inboxEnvironment(), staff.map(s => s.id)]);
  await pool.query(`INSERT INTO support_staff(id,name,environment)
    SELECT id,name,environment FROM jsonb_to_recordset($1::jsonb) AS x(id text,name text,environment text)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,verified_at=now(),active=true`, [JSON.stringify(staff)]);
  return (await pool.query(`SELECT id,name,environment FROM support_staff
    WHERE active=true AND verified_at>now()-interval '1 hour' ORDER BY name,id LIMIT 400`)).rows;
}
export function registerSupportInboxRouter(connectionProvider = gmailProvider) {
  const r = Router();
  r.post("/internal/workers/email-sync", async (req, res) => {
    try {
      const { status, ...body } = await invokeSupportSync(req.get("x-worker-authorization"));
      res.status(status).json(body);
    } catch (error) { errors(res, error); }
  });
  r.use("/admin/email-inbox", requireAdmin, (req, res, next) => {
    const surface = /^\/status\/?$/.test(req.path) ? "status"
      : /^\/(?:connections|switch-preview|switch|verify|activation|pause|release|sync)\/?$/.test(req.path) ? "settings" : "inbox";
    return requireCommunicationAccess(surface)(req, res, next);
  });
  r.use("/admin/email-inbox", (_req, res, next) => { res.setHeader("Cache-Control", "private, no-store"); next(); });
  const owner = requirePlatformPermission("*");
  const actor = (req: any) => staffIdentity(getCallerUserId(req)!);
  r.get("/admin/email-inbox/status", async (req, res) => {
    try { res.json(await mailboxStatus((req as any).platformAdminAccess.effectivePermissions.includes("*"))); }
    catch (error) { errors(res, error); }
  });
  // Status remains inspectable, but preview must not reach Gmail metadata or
  // any ticket/control path under the production-only policy.
  r.use("/admin/email-inbox", (_req, res, next) => {
    if (sharedStoreBinding() === "production-only-paused")
      return errors(res, new InboxError("PRODUCTION_ONLY_PAUSED", "Inbox settings and provider operations are available only in production.", 423));
    next();
  });
  r.get("/admin/email-inbox/connections", owner, async (_req, res) => {
    try { res.json({ connections: await connectionProvider().connections(), sharingScopeVerified: false }); }
    catch (error) { errors(res, error); }
  });
  r.get("/admin/email-inbox/staff", async (_req, res) => {
    try { res.json({ staff: await staffList() }); } catch (error) { errors(res, error); }
  });
  r.use("/admin/email-inbox", async (req, res, next) => {
    if (!/^\/(?:tickets|messages|customer-recipients)(?:\/|$)/.test(req.path)) return next();
    try {
      res.locals.inboxScope = await resolveInboxScope(req.query, (req as any).platformAdminAccess.effectivePermissions);
      next();
    } catch (error) { errors(res, error); }
  });
  r.get("/admin/email-inbox/customer-recipients", async (_req, res) => {
    try { res.json({ to: await inboxCustomerRecipients(res.locals.inboxScope), customerId: res.locals.inboxScope.customerId,
      association: "customer" }); } catch (error) { errors(res, error); }
  });
  r.get("/admin/email-inbox/tickets", async (req, res) => {
    try {
      const query = z.object({
        q: z.string().max(200).default(""), status: z.enum(["all", "open", "pending", "resolved"]).default("all"),
        assignment: z.enum(["all", "mine", "unassigned"]).default("all"),
        offset: z.coerce.number().int().min(0).max(100_000).default(0),
        environment: z.enum(["all", "production", "development", "unclassified"]).default("all"),
      }).parse(req.query);
      const mailbox = await sharedContentMailbox();
      if (!mailbox) return res.json({ tickets: [], hasMore: false });
      const scope = inboxScopeSql(res.locals.inboxScope, 9);
      const rows = (await pool.query(`SELECT t.*,ARRAY(SELECT DISTINCT source_environment FROM support_email_messages WHERE ticket_id=t.id) AS environments
        FROM support_tickets t WHERE mailbox_id=$1 AND t.channel='email' AND ${scope.sql}
        AND ($2='all' OR status=$2) AND ($3='all' OR ($3='mine' AND assigned_to=$4) OR ($3='unassigned' AND assigned_to IS NULL))
        AND ($5='' OR subject ILIKE $6 OR participants::text ILIKE $6 OR EXISTS
          (SELECT 1 FROM support_email_messages m WHERE m.ticket_id=t.id AND m.body ILIKE $6))
        AND ($8='all' OR EXISTS(SELECT 1 FROM support_email_messages m WHERE m.ticket_id=t.id AND m.source_environment=$8)
          OR ($8='unclassified' AND NOT EXISTS(SELECT 1 FROM support_email_messages m WHERE m.ticket_id=t.id)))
        ORDER BY updated_at DESC,id DESC LIMIT 26 OFFSET $7`,
         [sharedMailboxKey, query.status, query.assignment, actor(req), query.q, `%${query.q.replace(/[\\%_]/g, "\\$&")}%`, query.offset, query.environment, ...scope.values])).rows;
      res.json({ tickets: await Promise.all(rows.slice(0, 25).map(row => scopedTicketDto(row, (req as any).platformAdminAccess.effectivePermissions))), hasMore: rows.length > 25 });
    } catch (error) { errors(res, error); }
  });
  r.get("/admin/email-inbox/tickets/:id", async (req, res) => {
    try {
      res.json(await mailboxRead(async (client, mailbox) => {
        requireMailbox(mailbox);
        const ticket = await ticketForMailbox(client, mailbox, id.parse(req.params.id), false);
        assertTicketInboxScope(ticket, res.locals.inboxScope);
        const messages = (await client.query("SELECT * FROM support_email_messages WHERE ticket_id=$1 ORDER BY created_at,id LIMIT 1000", [ticket.id])).rows;
        const notes = (await client.query(`SELECT id,body,actor_id AS "actorId",created_at AS "createdAt"
          FROM support_private_notes WHERE ticket_id=$1 ORDER BY created_at,id LIMIT 1000`, [ticket.id])).rows;
        return { ticket: await scopedTicketDto(ticket, (req as any).platformAdminAccess.effectivePermissions), messages: messages.map(messageDto), notes };
      }));
    } catch (error) { errors(res, error); }
  });
  r.get("/admin/email-inbox/tickets/:id/link-candidates", async (req, res) => {
    try {
      const input = z.object({ type: z.enum(["quote", "customer"]), q: z.string().trim().min(2).max(150) }).parse(req.query);
      const permissions = (req as any).platformAdminAccess.effectivePermissions;
      if (input.type === "quote" ? !canReadInboxQuote(permissions) : !canReadInboxCustomer(permissions))
        throw new InboxError("LINK_PERMISSION", "Record viewing permission is required to search links.", 403);
      await mailboxRead(async (client, mailbox) => {
        assertTicketInboxScope(await ticketForMailbox(client, mailbox, id.parse(req.params.id), false), res.locals.inboxScope);
      });
      const scope = res.locals.inboxScope;
      const match = `%${input.q.replace(/[\\%_]/g, "\\$&")}%`;
      // Search is explicit selection, not automatic matching or account merging.
      // Partial/discarded starts are not candidates for new operational links.
      const rows = input.type === "quote"
        ? (await businessPool.query(`SELECT q.id,q.quote_number AS label,q.contact_name AS name,q.contact_email AS email
            FROM quotes q WHERE q.is_partial=false
            AND (q.quote_number ILIKE $1 OR q.contact_name ILIKE $1 OR q.contact_email ILIKE $1 OR q.id::text=$2)
            AND ($3::text[] IS NULL OR q.id=ANY($3::text[]))
            AND ($4::text IS NULL OR COALESCE(q.user_id,q.lead_customer_id)=$4)
            ORDER BY q.created_at DESC,q.id LIMIT 20`, [match, input.q, scope.quoteIds, scope.customerId ?? null])).rows
        : (await businessPool.query(`SELECT id,full_name AS name,email FROM users
            WHERE (full_name ILIKE $1 OR email ILIKE $1 OR id::text=$2)
            AND ($3::text IS NULL OR id=$3)
            AND ($4::text[] IS NULL OR id IN (SELECT COALESCE(user_id,lead_customer_id) FROM quotes WHERE id=ANY($4::text[])))
            ORDER BY full_name,email,id LIMIT 20`, [match, input.q, scope.customerId ?? null, scope.quoteIds])).rows;
      res.json({ candidates: rows });
    } catch (error) { errors(res, error); }
  });
  r.patch("/admin/email-inbox/tickets/:id", async (req, res) => {
    try {
      const patch = z.object({ status: z.enum(["open", "pending", "resolved"]).optional(),
        assignedTo: z.string().regex(/^(development|production):[0-9a-f-]{36}$/).nullable().optional(), humanTakeover: z.boolean().optional(),
        quoteId: id.nullable().optional(), contactId: id.nullable().optional(),
        environment: z.enum(["development", "production"]).optional(),
      }).strict().refine(p => Object.keys(p).length > 0).parse(req.body);
      if (patch.assignedTo && !(await staffList()).some(s => s.id === patch.assignedTo))
        throw new InboxError("INVALID_ASSIGNEE", "Assign only active staff with communications access", 400);
      // Explicit links are never inferred from an email address and do not
      // grant the contact account access to private mailbox content.
      const access = (req as any).platformAdminAccess.effectivePermissions as string[];
      if (patch.quoteId !== undefined && !access.includes("*") && !access.includes("module:quotes"))
        throw new InboxError("LINK_PERMISSION", "Quote permission is required to alter quote links", 403);
      if (patch.contactId !== undefined && !access.includes("*") && !access.includes("module:users"))
        throw new InboxError("LINK_PERMISSION", "User permission is required to alter contact links", 403);
      res.json(await ticketTransaction(async (client, mailbox) => {
        requireMailbox(mailbox);
        const ticket = await ticketForMailbox(client, mailbox, id.parse(req.params.id));
        assertTicketInboxScope(ticket, res.locals.inboxScope);
        for (const [key, table] of [["quoteId", "quotes"], ["contactId", "users"]] as const) {
          if (patch[key] && !(await businessPool.query(`SELECT 1 FROM ${table} WHERE id=$1`, [patch[key]])).rowCount)
            throw new InboxError("INVALID_LINK", "Linked record not found", 400);
        }
        if (patch.quoteId !== undefined || patch.contactId !== undefined) {
          const candidate = { ...ticket,
            quote_id: patch.quoteId === undefined ? ticket.quote_id : patch.quoteId,
            contact_id: patch.contactId === undefined ? ticket.contact_id : patch.contactId,
            link_environment: inboxEnvironment() };
          await validateInboxLinks(candidate, access);
          assertTicketInboxScope(candidate, res.locals.inboxScope);
        }
        const fields = { status: "status", assignedTo: "assigned_to", humanTakeover: "human_takeover", quoteId: "quote_id", contactId: "contact_id", environment: "classified_environment" };
        if (patch.quoteId !== undefined || patch.contactId !== undefined) {
          if (ticket.link_environment && ticket.link_environment !== inboxEnvironment() &&
              ((ticket.quote_id && patch.quoteId === undefined) || (ticket.contact_id && patch.contactId === undefined)))
            throw new InboxError("LINK_SCOPE_CONFLICT", "Clear or replace both foreign-environment links before changing their source.", 400);
          await client.query("UPDATE support_tickets SET link_environment=$2 WHERE id=$1", [ticket.id, inboxEnvironment()]);
        }
        const entries = Object.entries(patch);
        const { rows: [updated] } = await client.query(`UPDATE support_tickets SET ${entries.map(([key], i) =>
          `${fields[key as keyof typeof fields]}=$${i + 2}`).join(",")},updated_at=now() WHERE id=$1 RETURNING *`,
          [ticket.id, ...entries.map(([, value]) => value)]);
        if (patch.humanTakeover === true) await client.query(`UPDATE support_email_messages SET state='cancelled'
          WHERE ticket_id=$1 AND origin='system' AND automation_policy='conversational' AND state IN ('pending','failed')`, [ticket.id]);
        await auditInbox(client, actor(req), "ticket.updated", ticket.id, { fields: Object.keys(patch) });
        if (patch.environment) {
          await client.query(`UPDATE support_email_messages SET source_environment=$2,environment_inherited=false
            WHERE ticket_id=$1 AND source_environment='unclassified'`, [ticket.id, patch.environment]);
          await reconcileTicketEnvironments(client, ticket.id);
        }
        return scopedTicketDto(await ticketForMailbox(client, mailbox, updated.id), access);
      }));
    } catch (error) { errors(res, error); }
  });
  r.post("/admin/email-inbox/tickets/:id/notes", async (req, res) => {
    try {
      const { body } = z.object({ body: z.string().trim().min(1).max(10_000) }).strict().parse(req.body);
      res.status(201).json(await ticketTransaction(async (client, mailbox) => {
        requireMailbox(mailbox);
        const ticket = await ticketForMailbox(client, mailbox, id.parse(req.params.id));
        assertTicketInboxScope(ticket, res.locals.inboxScope);
        const { rows: [note] } = await client.query(`INSERT INTO support_private_notes(ticket_id,actor_id,body)
          VALUES($1,$2,$3) RETURNING id,body,actor_id AS "actorId",created_at AS "createdAt"`, [ticket.id, actor(req), body]);
        await auditInbox(client, actor(req), "ticket.private_note_added", ticket.id);
        return note;
      }));
    } catch (error) { errors(res, error); }
  });
  r.get("/admin/email-inbox/tickets/:id/recipients", async (req, res) => {
    try {
      res.json(await mailboxRead(async (client, mailbox) => {
        requireMailbox(mailbox);
        assertTicketInboxScope(await ticketForMailbox(client, mailbox, id.parse(req.params.id), false), res.locals.inboxScope);
        const { parent: _parent, ...preview } = await replyRecipients(client, mailbox, id.parse(req.params.id),
          z.enum(["reply", "replyAll"]).parse(req.query.mode ?? "reply"), false);
        await assertInboxCustomerRecipients(res.locals.inboxScope, preview.to, preview.cc);
        return preview;
      }));
    } catch (error) { errors(res, error); }
  });
  r.post("/admin/email-inbox/tickets/:id/reply", async (req, res) => {
    try { res.json(await sendStaffEmail(req.body, intentIdentity(req.get("Idempotency-Key")), actor(req), id.parse(req.params.id),
      connectionProvider, ticket => assertTicketInboxScope(ticket, res.locals.inboxScope),
      { authorizeRecipients: (to, cc) => assertInboxCustomerRecipients(res.locals.inboxScope, to, cc) })); }
    catch (error) { errors(res, error); }
  });
  r.post("/admin/email-inbox/tickets", async (req, res) => {
    try {
      const scope = res.locals.inboxScope;
      if (scopedInbox(scope) && (!scope.customerId || scope.quoteIds !== null))
        throw new InboxError("SCOPED_CREATE_DENIED", "New email requires a resolved customer-wide context.", 403);
      res.status(201).json(await sendStaffEmail(req.body, intentIdentity(req.get("Idempotency-Key")), actor(req), undefined, connectionProvider,
        ticket => assertTicketInboxScope(ticket, scope), {
          customerId: scope.customerId,
          authorizeRecipients: (to, cc) => assertInboxCustomerRecipients(scope, to, cc),
        }));
    }
    catch (error) { errors(res, error); }
  });
  r.get("/admin/email-inbox/messages/:messageId/attachments/:attachmentId", async (req, res) => {
    try {
      const mailbox = await sharedContentMailbox(); requireMailbox(mailbox);
      const { rows: [message] } = await pool.query(`SELECT attachments,ticket_id FROM support_email_messages WHERE id=$1 AND mailbox_id=$2`,
        [id.parse(req.params.messageId), sharedMailboxKey]);
      if (!message) throw new InboxError("NOT_FOUND", "Message not found.", 404);
      await mailboxRead(async (client, contentMailbox) => {
        assertTicketInboxScope(await ticketForMailbox(client, contentMailbox, message.ticket_id, false), res.locals.inboxScope);
      });
      const attachment = message?.attachments.find((a: any) => a.id === id.parse(req.params.attachmentId));
      if (!attachment?.downloadable || !attachment.data) throw new InboxError("ATTACHMENT_UNAVAILABLE", "Attachment is blocked or unavailable", 404);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
      res.attachment(attachment.filename);
      res.type("application/octet-stream").send(Buffer.from(attachment.data, "base64"));
    } catch (error) { errors(res, error); }
  });
  r.post("/admin/email-inbox/sync", async (_req, res) => {
    try { res.json(await syncSupportInbox()); } catch (error) { errors(res, error); }
  });
  r.post("/admin/email-inbox/switch-preview", owner, async (req, res) => {
    try { res.json(await createSwitchPreview(req.body, actor(req))); } catch (error) { errors(res, error); }
  });
  r.post("/admin/email-inbox/switch", owner, async (req, res) => {
    try { res.json(await applySwitch(req.body, actor(req))); } catch (error) { errors(res, error); }
  });
  r.post("/admin/email-inbox/verify", owner, async (req, res) => {
    try { res.json(await verifyMailbox(actor(req))); } catch (error) { errors(res, error); }
  });
  r.post("/admin/email-inbox/activation", owner, async (req, res) => {
    try { res.json(await activateMailbox(req.body, actor(req))); } catch (error) { errors(res, error); }
  });
  r.post("/admin/email-inbox/pause", owner, async (req, res) => {
    try { res.json(await pauseMailbox(actor(req))); } catch (error) { errors(res, error); }
  });
  // General recipient release is separate from the controlled round-trip.
  r.post("/admin/email-inbox/release", owner, async (req, res) => {
    try {
      const p = z.object({ generation: z.number().int().positive(), evidence: z.string().trim().min(30).max(2000),
        releaseApproved: z.literal(true) }).strict().parse(req.body);
      if (migrationModeEnabled()) throw new InboxError("MIGRATION_PAUSED", "Outgoing services are paused in this environment", 423);
      await mailboxTransaction(async (client, mailbox) => {
        requireMailbox(mailbox);
        if (mailbox.generation !== p.generation || !mailbox.sendEnabled || !mailbox.verifiedAt)
          throw new InboxError("STALE_APPROVAL", "Current verified controlled-test mailbox approval required");
        await verifyMailboxForRelease(mailbox);
        if (!await hasRecordedRoundTrip(mailbox, client)) throw new InboxError("ROUND_TRIP_REQUIRED", "Automated send, customer reply and human reply must be recorded in the same conversation before general release.");
        await client.query("UPDATE support_mailboxes SET activation_recipient=NULL,round_trip_evidence=$2 WHERE id=$1", [mailbox.id, p.evidence]);
        await auditInbox(client, actor(req), "mailbox.general_release_approved", mailbox.id, { generation: mailbox.generation });
      });
      res.json(await mailboxStatus(true));
    } catch (error) { errors(res, error); }
  });
  return r;
}
async function verifyMailboxForRelease(mailbox: NonNullable<Awaited<ReturnType<typeof activeMailbox>>>) {
  const { verifyBoundProvider } = await import("./services/supportGmailProvider");
  await verifyBoundProvider(mailbox, gmailProvider());
}
