import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { users, quotes, quoteProspects, clientProspects, customerCommercialContacts,
  quoteActivityLog, assistedDraftClosures, quoteFinalOfferStates } from "@shared/schema";
import { canonical } from "@shared/finalOffer";
import { quoteStageForRecord, QUOTE_STAGE } from "@shared/workflowStages";
import { quoteContactEmailSchema } from "@shared/quoteSubmission";
import { inQuoteCommercialTransaction } from "../db";
import { commercialEvidence, setAuditActor } from "./quoteLifecycle";
import { requireSourcingStaffAuthority } from "./quoteSourcing";
import { lockAccountEmail } from "../accountEmail";

export const reviewContactInput = z.object({
  contactName: z.string().trim().min(1).max(300),
  contactEmail: quoteContactEmailSchema,
  contactPhone: z.string().trim().min(10).max(100).refine(v => /^\+?[\d ().-]+$/.test(v) &&
    v.replace(/\D/g, "").length >= 10 && v.replace(/\D/g, "").length <= 15, "Valid phone required"),
}).strict();
const openStages = new Set<string>([QUOTE_STAGE.DRAFT, QUOTE_STAGE.SUBMITTED_NEW, QUOTE_STAGE.UNDER_REVIEW,
  QUOTE_STAGE.SENT, QUOTE_STAGE.AWAITING_DECISION, QUOTE_STAGE.ACCEPTED_PENDING_BOOKING_PAYMENT]);
const error = (message: string, status = 409): never => { throw Object.assign(new Error(message), { status }); };
const contact = (q: any) => ({ contactName: q.contactName, contactEmail: q.contactEmail, contactPhone: q.contactPhone });
const digest = (v: unknown) => createHash("sha256").update(canonical(v)).digest("hex");
function tokenFor(value: unknown) {
  if (!process.env.SESSION_SECRET) error("Contact preview signing is unavailable", 503);
  return createHmac("sha256", process.env.SESSION_SECRET!).update(canonical(value)).digest("hex");
}

/** Resolve durable links only; contact values are never association authority. */
async function identity(tx: any, q: any) {
  const link = await tx.query.quoteProspects.findFirst({ where: eq(quoteProspects.quoteId, q.id) });
  const ids = [...new Set([q.userId, q.leadCustomerId, link?.userId].filter(Boolean))] as string[];
  if (ids.length !== 1 || link?.state === "review") error("Customer identity needs deliberate resolution before contact propagation");
  return ids[0];
}
async function associated(tx: any, id: string) {
  const links = await tx.select().from(quoteProspects).where(eq(quoteProspects.userId, id));
  return tx.select().from(quotes).where(or(eq(quotes.userId, id), eq(quotes.leadCustomerId, id),
    ...(links.length ? [inArray(quotes.id, links.map((x: any) => x.quoteId))] : []))).orderBy(quotes.id);
}
async function collisions(tx: any, id: string, after: z.infer<typeof reviewContactInput>) {
  const phone = after.contactPhone.replace(/\D/g, "");
  const accountMatches = await tx.select({ id: users.id }).from(users).where(or(
    sql`lower(trim(${users.email})) = ${after.contactEmail}`,
    sql`regexp_replace(coalesce(${users.phone}, ''), '[^0-9]', '', 'g') = ${phone}`));
  const profileMatches = await tx.select({ id: clientProspects.userId }).from(clientProspects).where(or(
    sql`lower(trim(${clientProspects.email})) = ${after.contactEmail}`,
    sql`regexp_replace(coalesce(${clientProspects.phone}, ''), '[^0-9]', '', 'g') = ${phone}`));
  const commercialMatches = await tx.select({ id: customerCommercialContacts.userId }).from(customerCommercialContacts).where(or(
    eq(customerCommercialContacts.contactEmail, after.contactEmail),
    sql`regexp_replace(${customerCommercialContacts.contactPhone}, '[^0-9]', '', 'g') = ${phone}`));
  if ([...accountMatches, ...profileMatches, ...commercialMatches].some(row => row.id !== id))
    error("Email or phone belongs to another identity. Resolve the collision deliberately; no records were merged.");
}
async function snapshot(tx: any, quoteId: string, actorId: string, after: z.infer<typeof reviewContactInput>) {
  await requireSourcingStaffAuthority(tx, actorId);
  const readiness = await tx.execute(sql`select count(*) = 7 as ready from information_schema.columns
    where table_schema = 'public' and table_name = 'customer_commercial_contacts'
    and column_name in ('user_id', 'contact_name', 'contact_email', 'contact_phone', 'version', 'updated_at', 'updated_by')`);
  if (!readiness.rows[0]?.ready) throw Object.assign(new Error("Commercial contact schema is not ready"), {
    status: 503, code: "CONTACT_SETUP_REQUIRED",
  });
  const source = await tx.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  if (!source) error("Quote not found", 404);
  if (quoteStageForRecord(source) !== QUOTE_STAGE.UNDER_REVIEW || source.isPartial)
    error("Open the submitted quote in review before editing customer contact");
  const id = await identity(tx, source);
  // Same phone -> email order as prospect capture and account provisioning.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"prospect-phone:" + after.contactPhone.replace(/\D/g, "")}))`);
  await lockAccountEmail(tx, after.contactEmail);
  // One contact mutation per identity. Lock order is identity then sorted quotes.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"commercial-contact:" + id}, 0))`);
  const [customer] = await tx.select().from(users).where(eq(users.id, id)).for("update");
  if (!customer?.isActive) error("Active linked customer required");
  const rows = await associated(tx, id);
  for (const q of rows) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + q.id}, 0))`);
    await tx.select({ id: quotes.id }).from(quotes).where(eq(quotes.id, q.id)).for("update");
  }
  const current = await associated(tx, id);
  if (canonical(rows.map((q: any) => q.id)) !== canonical(current.map((q: any) => q.id)))
    error("Customer associations changed; preview the affected records again");
  await collisions(tx, id, after);
  const profile = await tx.query.customerCommercialContacts.findFirst({ where: eq(customerCommercialContacts.userId, id) });
  const closureReady = await tx.execute(sql`select to_regclass('public.assisted_draft_closures') is not null as ready`);
  const closures = closureReady.rows[0]?.ready
    ? await tx.select().from(assistedDraftClosures).where(inArray(assistedDraftClosures.quoteId, current.map((q: any) => q.id))) : [];
  const affected: any[] = [], protectedRecords: any[] = [], state: any[] = [];
  for (const q of current) {
    let reason: string | null = null;
    try { if (await identity(tx, q) !== id) reason = "Conflicting durable customer links"; }
    catch { reason = "Conflicting durable customer links"; }
    const stage = quoteStageForRecord(q);
    const evidence = await commercialEvidence(tx, q);
    const unresolved = await tx.select({ id: quoteFinalOfferStates.offerRevisionId }).from(quoteFinalOfferStates)
      .where(sql`${quoteFinalOfferStates.quoteId} = ${q.id} AND ${quoteFinalOfferStates.deliveryState} IN ('sending', 'review')`).limit(1);
    if (!openStages.has(stage)) reason = "Closed lifecycle record";
    if (closures.some((c: any) => c.quoteId === q.id)) reason = "Discarded draft";
    if (evidence.service || evidence.hasFundsOrUncertainty || evidence.hasOutcomeEvidence)
      reason = "Protected financial or operational evidence";
    if (unresolved.length) reason = "Unresolved provider delivery";
    const item = { id: q.id, quoteNumber: q.quoteNumber, stage, ...(reason ? { reason } : {}) };
    (reason ? protectedRecords : affected).push(item);
    state.push({ ...item, contact: contact(q), version: q.quoteReviewVersion,
      commercialVersion: q.commercialVersion, updatedAt: q.updatedAt });
  }
  if (!affected.some(q => q.id === quoteId)) error("Current quote has protected evidence; contact editing is unavailable");
  const before = profile ? contact(profile) : contact(current.find((q: any) => q.id === quoteId));
   const token = tokenFor({ actorId, quoteId, id, after, state, profile: profile || null,
    customerProfile: { name: customer.fullName, phone: customer.phone, updatedAt: customer.updatedAt } });
  return { token, customer: { id, name: profile?.contactName || customer.fullName },
    affected, protected: protectedRecords, before, after, rows: current, profile };
}
export async function previewReviewContact(quoteId: string, raw: unknown, actorId: string) {
  const after = reviewContactInput.parse(raw);
  return inQuoteCommercialTransaction(async tx => {
    const { rows, profile, ...preview } = await snapshot(tx, quoteId, actorId, after);
    const expiresAt = Date.now() + 10 * 60_000;
    return { ...preview, token: tokenFor({ snapshot: preview.token, expiresAt }), expiresAt };
  });
}
export async function saveReviewContact(quoteId: string, raw: unknown, actorId: string) {
  const { token, expiresAt, ...after } = reviewContactInput.extend({
    token: z.string().regex(/^[a-f0-9]{64}$/),
    expiresAt: z.number().int().positive(),
  }).parse(raw);
  return inQuoteCommercialTransaction(async tx => {
    const preview = await snapshot(tx, quoteId, actorId, after);
    if (expiresAt <= Date.now() || expiresAt > Date.now() + 10 * 60_000 ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(tokenFor({ snapshot: preview.token, expiresAt }))))
      error("Contact, quote or protected records changed. Preview again before saving.");
    await setAuditActor(tx, actorId, "quote.customer_contact_propagated");
    const now = new Date();
    await tx.insert(customerCommercialContacts).values({ userId: preview.customer.id, ...after, updatedBy: actorId })
      .onConflictDoUpdate({ target: customerCommercialContacts.userId,
        set: { ...after, updatedBy: actorId, updatedAt: now, version: (preview.profile?.version || 0) + 1 } });
    await tx.update(users).set({ fullName: after.contactName, phone: after.contactPhone, updatedAt: now })
      .where(eq(users.id, preview.customer.id));
    await tx.update(clientProspects).set({ phone: after.contactPhone.replace(/\D/g, "") })
      .where(eq(clientProspects.userId, preview.customer.id));
    for (const item of preview.affected) {
      const q = preview.rows.find((row: any) => row.id === item.id)!;
      if (canonical(contact(q)) === canonical(after)) continue;
      const checks = { ...q.finalReview?.checks };
      delete checks.contact;
      // Do not touch the artifact or its prepared recipient; its live fingerprint
      // now differs and the existing preparation/send guard requires re-preparation.
      await tx.update(quotes).set({ ...after, finalReview: { ...q.finalReview, checks, contactOutcome: "" },
        quoteReviewVersion: q.quoteReviewVersion + 1, updatedAt: now }).where(eq(quotes.id, q.id));
      await tx.insert(quoteActivityLog).values({ quoteId: q.id, actorId, actorType: "admin",
        actionType: "quote.customer_contact_propagated", description: "Live customer contact corrected; frozen commitments unchanged",
        metadata: { customerId: preview.customer.id, sourceQuoteId: quoteId, before: contact(q), after,
          affectedQuoteIds: preview.affected.map(x => x.id), protectedQuoteIds: preview.protected.map(x => x.id),
          customerBefore: preview.before, previewDigest: digest(token) } });
    }
    const { rows, profile, ...result } = preview;
    return { ...result, saved: true };
  });
}
