import { and, desc, eq, getTableColumns, sql } from "drizzle-orm";
import { db, inQuoteCommercialTransaction } from "../db";
import { manualSourcingCommands, manualSourcingInput, quotes, quoteActivityLog } from "@shared/schema";
import { sourcingRouteChoiceInput } from "@shared/sourcingSchema";
import { manualAssignmentInput, manualAssignmentCheckInput } from "@shared/manualSourcing";
import { serviceDayProblem } from "@shared/reviewPreparation";
import { lockedQuote, versions, protect, requireSourcingStaffAuthority, sourcingHash, sourcingJob, SourcingError } from "./quoteSourcing";
import { setAuditActor } from "./quoteLifecycle";

const unavailable = () => new SourcingError("Manual authority setup or protected sourcing history cannot be verified; no override was authorized.", 503);
export async function inspectManualSourcingInstallation(tx: any = db) {
  const columns = await tx.execute(sql`select column_name from information_schema.columns
    where table_schema='public' and table_name='manual_sourcing_commands'`);
  const present = new Set(columns.rows.map((r: any) => r.column_name));
  const missingColumns = Object.values(getTableColumns(manualSourcingCommands)).filter(c => !present.has(c.name)).map(c => c.name);
  if (missingColumns.length) return { ready: false, missingColumns, guardReady: false, keyReady: false, primaryReady: false };
  const guard = await tx.execute(sql`select 1 from pg_trigger t join pg_proc p on p.oid=t.tgfoid
    where t.tgrelid='public.manual_sourcing_commands'::regclass and t.tgname='manual_sourcing_command_guard'
      and t.tgtype=27 and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgqual is null and t.tgnargs=0 and p.pronargs=0
      and p.pronamespace='public'::regnamespace and p.proname='guard_manual_sourcing_command'
      and btrim(regexp_replace(p.prosrc,'[[:space:]]+',' ','g'))=
        'BEGIN RAISE EXCEPTION ''Manual sourcing receipts are append-only''; END'`);
  const key = await tx.execute(sql`select 1 from pg_index i
    where i.indrelid='public.manual_sourcing_commands'::regclass and i.indisunique and i.indisvalid and i.indisready
     and i.indpred is null and i.indexprs is null and i.indnkeyatts=2
     and pg_get_indexdef(i.indexrelid) like '%(quote_id, key)'`);
  const primary = await tx.execute(sql`select 1 from pg_index i
    where i.indrelid='public.manual_sourcing_commands'::regclass and i.indisprimary and i.indisvalid and i.indisready
    and pg_get_indexdef(i.indexrelid) like '%(id)'`);
  const guardReady = !!guard.rows.length, keyReady = !!key.rows.length, primaryReady = !!primary.rows.length;
  return { ready: guardReady && keyReady && primaryReady, missingColumns, guardReady, keyReady, primaryReady };
}
/** No unavailable-result cache: an approved installation repair is visible on
 * the very next status read and every protected write rechecks its own target. */
export async function manualSourcingSchemaReady(tx: any = db) {
  return (await inspectManualSourcingInstallation(tx)).ready;
}

/** Manual intent has its own prerequisites; optional partner launch guards
 * cannot veto it. Retained obligations and commercial protections still can. */
export async function manualRouteBlocker(tx: any, q: any): Promise<string | null> {
  if (!await manualSourcingSchemaReady(tx)) return "manual_authority_setup_required";
  try { await protect(tx, q); await assertNoMoverObligations(tx, q); }
  catch (error) {
    if (!(error instanceof SourcingError)) throw error;
    return error.message;
  }
  return null;
}

/** No participation, launch or optional sourcing guards needed. Actual retained
 * history must be readable. Absent optional tables are allowed only with durable
 * evidence this quote never used sourcing (zero version and no sourcing audit).
 * A partially installed table or query failure is NEVER interpreted as empty. */
export async function assertNoMoverObligations(tx: any, q: any) {
  const activity = await tx.select({ id: quoteActivityLog.id }).from(quoteActivityLog).where(and(
    eq(quoteActivityLog.quoteId, q.id), sql`${quoteActivityLog.actionType} like 'sourcing.%'`));
   const routes = q.sourcingVersion > 0 ? await tx.select().from(manualSourcingCommands).where(and(
     eq(manualSourcingCommands.quoteId, q.id), sql`${manualSourcingCommands.kind} in ('route','assignment')`)) : [];
  for (const [name, fields, condition] of [
    ["sourcing_commitments", ["quote_id", "status"], sql`status not in ('declined','cancelled') or status is null`],
    ["sourcing_rounds", ["quote_id", "current"], sql`current is distinct from false`],
    ["quote_invitations", ["quote_id", "status"], sql`status in ('pending','accepted')`],
    ["quote_bids", ["quote_id", "status"], sql`status in ('accepted','selected')`],
  ] as const) {
    const columns = await tx.execute(sql`select column_name from information_schema.columns
      where table_schema='public' and table_name=${name}`);
    const present = new Set(columns.rows.map((r: any) => r.column_name));
    if (!present.size && name.startsWith("sourcing_") && q.sourcingVersion === 0 && !q.sourcingRequired && !activity.length) continue;
    // Manual-only route receipts do not masquerade as sourcing history. Once a
    // manual route is chosen, absent optional tables remain verifiable via ledger.
    if (!present.size && name.startsWith("sourcing_") && q.finalReview?.sourcingRoute === "manual") {
      const nonManual = activity.length;
      if (!nonManual && routes.length === q.sourcingVersion &&
          routes.every((r: any) => r.evidence.historyRelations?.[name] === null)) continue;
    }
    if (fields.some(f => !present.has(f))) throw unavailable();
    const result = await tx.execute(sql`select 1 from ${sql.identifier(name)} where quote_id=${q.id} and (${condition}) limit 1`);
    if (result.rows.length) throw new SourcingError(name === "sourcing_rounds"
      ? "Use the reasoned bidding-to-direct fallback to retire invitations before manual deferral."
      : "Resolve existing partner terms and retained Mover obligations before manual deferral; accepted terms require Operations.");
  }
}

async function schema(tx: any) {
  if (!await manualSourcingSchemaReady(tx)) throw unavailable();
}
async function replay(tx: any, quoteId: string, b: any, actorId: string, kind: string) {
  const previous = await tx.query.manualSourcingCommands.findFirst({ where: and(
    eq(manualSourcingCommands.quoteId, quoteId), eq(manualSourcingCommands.key, b.key)) });
  if (previous && previous.payloadHash !== sourcingHash({ b, actorId, kind }))
    throw new SourcingError("Command key already used for another exact manual agreement");
  return previous;
}
function review(q: any) {
  if (q.workflowMode !== "dispatch" || q.isPartial || q.commercialStage !== "under_review" || q.workflowStatus !== "under_review")
    throw new SourcingError("Open this submitted dispatch quote in Review first");
}
async function lockManualQuote(tx: any, quoteId: string) {
  // Same advisory lock ordering as every commercial command, plus an actual
  // row lock against writers which do not participate in that advisory contract.
  await lockedQuote(tx, quoteId);
  const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for("update");
  if (!q) throw new SourcingError("Quote not found", 404);
  return q;
}
async function receipt(tx: any, q: any, b: any, actorId: string, kind: string, evidence: any) {
  await setAuditActor(tx, actorId, "sourcing.manual_" + kind);
  const [row] = await tx.insert(manualSourcingCommands).values({
    quoteId: q.id, key: b.key, payloadHash: sourcingHash({ b, actorId, kind }), actorId, kind, evidence,
  }).returning();
  await tx.insert(quoteActivityLog).values({ quoteId: q.id, actorId, actorType: "admin",
    actionType: "quote.manual_sourcing_" + kind, description: "Audited manual Mover deferral",
    metadata: { receiptId: row.id, ...evidence } });
  return row;
}
export async function chooseManualSourcing(quoteId: string, input: unknown, actorId: string) {
  const b = sourcingRouteChoiceInput.parse(input);
  if (b.route !== "manual") throw new SourcingError("This command only chooses the manual route", 400);
  return inQuoteCommercialTransaction(async tx => {
    await requireSourcingStaffAuthority(tx, actorId); await schema(tx);
    const q = await lockManualQuote(tx, quoteId);
    const prior = await replay(tx, quoteId, b, actorId, "route"); if (prior) return { route: "manual" };
    versions(q, b); review(q); await protect(tx, q); await assertNoMoverObligations(tx, q);
    if (q.finalReview?.sourcingRoute && !b.reason) throw new SourcingError("A route change requires a reason", 400);
    const relations = await tx.execute(sql`select to_regclass('public.sourcing_commitments')::oid as commitments,
      to_regclass('public.sourcing_rounds')::oid as rounds`);
    await receipt(tx, q, b, actorId, "route", { reason: b.reason, previousRoute: q.finalReview?.sourcingRoute || null,
      route: "manual", key: b.key, historyRelations: { sourcing_commitments: relations.rows[0].commitments,
        sourcing_rounds: relations.rows[0].rounds },
      version: q.sourcingVersion + 1, reviewVersion: q.quoteReviewVersion, commercialVersion: q.commercialVersion });
    await tx.update(quotes).set({ sourcingRequired: true, sourcingVersion: q.sourcingVersion + 1,
      finalReview: { ...q.finalReview, sourcingRoute: "manual" } }).where(eq(quotes.id, quoteId));
    return { route: "manual" };
  });
}
export async function confirmManualSourcing(quoteId: string, input: unknown, actorId: string) {
  const b = manualSourcingInput.parse(input);
  return inQuoteCommercialTransaction(async tx => {
    await requireSourcingStaffAuthority(tx, actorId); await schema(tx);
    const q = await lockManualQuote(tx, quoteId);
    const prior = await replay(tx, quoteId, b, actorId, "confirm"); if (prior) return prior;
    versions(q, b); review(q); await protect(tx, q); await assertNoMoverObligations(tx, q);
    return authorizeManualPreparation(tx, q, b, actorId);
  });
}

/** Called inside preparation's commercial transaction. The deliberate prepare
 * command authorizes this exact saved agreement, never a future price or job. */
export async function authorizeManualPreparation(tx: any, q: any, b: any, actorId: string) {
    await requireSourcingStaffAuthority(tx, actorId); await schema(tx);
    review(q); await protect(tx, q); await assertNoMoverObligations(tx, q);
    const { finalReviewContext, currentGuidedPriceEvidence } = await import("./finalOffers");
    const agreement = currentGuidedPriceEvidence(q, await finalReviewContext(tx, q));
    if (q.finalReview?.sourcingRoute !== "manual" || !agreement || agreement.id !== b.agreementId)
      throw new SourcingError("Save and review the exact current price and appointment before confirming manual deferral");
    const draft = q.finalReview.preparationDraft;
    const confirmation = await currentManualAssignment(tx, q);
    const assignmentCheck = await currentManualAssignmentCheck(tx, q, confirmation);
    if (!assignmentCheck) throw new SourcingError("Marca Asignación confirmada antes de autorizar el acuerdo.", 400);
    const reason = b.reason || confirmation?.evidence.reason;
    if (!reason) throw new SourcingError("Confirma Asignación manual con una nota antes de autorizar el acuerdo.", 400);
    const command = b.key.startsWith("prepare-agreement:")
      ? { ...b, key: `${b.key}:${assignmentCheck.id}` } : b;
    return receipt(tx, q, command, actorId, "confirm", {
      authorityBasis: "platform-quote-administration:module-and-manage-or-wildcard",
      reason, assignmentConfirmationId: confirmation?.id || null, assignmentCheckId: assignmentCheck.id,
      acknowledged: true, agreementId: agreement.id,
      reviewVersion: q.quoteReviewVersion, sourcingVersion: q.sourcingVersion, commercialVersion: q.commercialVersion,
      preparationHash: sourcingHash(draft), jobHash: sourcingHash(await sourcingJob(tx, q)),
      appointmentInstant: agreement.appointmentInstant, timezone: draft.serviceTimezone,
      serviceEnd: null, amount: draft.amount, currency: draft.currency,
      scheduleDifference: serviceDayProblem(q, new Date(agreement.appointmentInstant), draft.serviceTimezone),
      scheduleDifferenceReason: draft.scheduleDifferenceReason || null,
      mover: "pending", resources: "not_reserved",
    });
}

/** Saves the method and note only. Explicit review and agreement authority are
 * separate commands; legacy assignment receipts are saved notes, not checks. */
export async function confirmManualAssignment(quoteId: string, input: unknown, actorId: string) {
  const b = manualAssignmentInput.parse(input);
  return inQuoteCommercialTransaction(async tx => {
    await requireSourcingStaffAuthority(tx, actorId); await schema(tx);
    const q = await lockManualQuote(tx, quoteId);
    const prior = await replay(tx, quoteId, b, actorId, "assignment"); if (prior) return prior;
    versions(q, b); review(q); await protect(tx, q); await assertNoMoverObligations(tx, q);
    const relations = await tx.execute(sql`select to_regclass('public.sourcing_commitments')::oid as commitments,
      to_regclass('public.sourcing_rounds')::oid as rounds`);
    const row = await receipt(tx, q, b, actorId, "assignment", {
      contract: "manual-assignment-v1", reason: b.reason, route: "manual",
      previousRoute: q.finalReview?.sourcingRoute || null,
      sourcingVersion: q.sourcingVersion + 1, reviewVersion: q.quoteReviewVersion,
      jobHash: sourcingHash(await sourcingJob(tx, q)),
      historyRelations: { sourcing_commitments: relations.rows[0].commitments, sourcing_rounds: relations.rows[0].rounds },
      mover: "not_recorded", resources: "not_reserved",
    });
    await tx.update(quotes).set({ sourcingRequired: true, sourcingVersion: q.sourcingVersion + 1,
      finalReview: { ...q.finalReview, sourcingRoute: "manual" } }).where(eq(quotes.id, quoteId));
    return row;
  });
}

export async function currentManualAssignmentCheck(tx: any, q: any, assignment?: any) {
  const saved = assignment === undefined ? await currentManualAssignment(tx, q) : assignment;
  if (!saved) return null;
  const row = await tx.query.manualSourcingCommands.findFirst({ where: and(
    eq(manualSourcingCommands.quoteId, q.id), eq(manualSourcingCommands.kind, "assignment_check")),
    orderBy: [desc(manualSourcingCommands.createdAt), desc(manualSourcingCommands.id)] });
  return row?.evidence.checked === true && row.evidence.assignmentId === saved.id &&
    row.evidence.sourcingVersion === q.sourcingVersion ? row : null;
}

export async function checkManualAssignment(quoteId: string, input: unknown, actorId: string) {
  const b = manualAssignmentCheckInput.parse(input);
  return inQuoteCommercialTransaction(async tx => {
    await requireSourcingStaffAuthority(tx, actorId); await schema(tx);
    const q = await lockManualQuote(tx, quoteId);
    const prior = await replay(tx, quoteId, b, actorId, "assignment_check"); if (prior) return prior;
    versions(q, b); review(q); await protect(tx, q);
    const saved = await currentManualAssignment(tx, q);
    if (!saved || saved.id !== b.assignmentId)
      throw new SourcingError("La asignación guardada cambió. Recarga antes de confirmar.");
    const row = await receipt(tx, q, b, actorId, "assignment_check", {
      assignmentId: saved.id, checked: b.checked, sourcingVersion: q.sourcingVersion,
      reviewVersion: q.quoteReviewVersion + 1,
    });
    const [updated] = await tx.update(quotes).set({
      quoteReviewVersion: q.quoteReviewVersion + 1, updatedAt: new Date(),
    }).where(eq(quotes.id, quoteId)).returning();
    await bindManualAssignmentReview(tx, updated, saved, actorId);
    return row;
  });
}

export async function currentManualAssignment(tx: any, q: any) {
  if (q.finalReview?.sourcingRoute !== "manual") return null;
  await schema(tx);
  const row = await tx.query.manualSourcingCommands.findFirst({ where: and(
    eq(manualSourcingCommands.quoteId, q.id), eq(manualSourcingCommands.kind, "assignment")),
    orderBy: [desc(manualSourcingCommands.createdAt), desc(manualSourcingCommands.id)] });
  const e = row?.evidence;
  if (!e || e.contract !== "manual-assignment-v1" || !row.actorId || !row.createdAt ||
      typeof e.reason !== "string" || e.reason.trim().length < 10 ||
      e.sourcingVersion !== q.sourcingVersion || e.jobHash !== sourcingHash(await sourcingJob(tx, q))) return null;
  if (e.reviewVersion !== q.quoteReviewVersion) {
    const bindings = await tx.select().from(manualSourcingCommands).where(and(
      eq(manualSourcingCommands.quoteId, q.id), eq(manualSourcingCommands.kind, "assignment_review")));
    if (!bindings.some((r: any) => r.evidence.confirmationId === row.id &&
      r.evidence.reviewVersion === q.quoteReviewVersion)) return null;
  }
  await assertNoMoverObligations(tx, q);
  return row;
}

/** Advance only across a verified unchanged job, including independent pricing
 * and sibling check saves. A changed/restored job cannot revive an old receipt. */
export async function bindManualAssignmentReview(tx: any, q: any, confirmation: any, actorId: string) {
  if (confirmation.evidence.jobHash !== sourcingHash(await sourcingJob(tx, q))) return;
  return receipt(tx, q, { key: `assignment-review:${confirmation.id}:${q.quoteReviewVersion}` }, actorId, "assignment_review", {
    confirmationId: confirmation.id, reviewVersion: q.quoteReviewVersion,
  });
}
/** Preparing the exact offer advances the general commercial mutation counter.
 * Append its resulting counter; never broaden the original approval to +1 or
 * ignore commercial drift. All later boundaries require this exact binding. */
export async function bindManualSourcingOffer(tx: any, q: any, authority: any, offer: any, actorId: string) {
  return receipt(tx, q, { key: `manual-offer:${offer.id}` }, actorId, "offer", {
    authorityId: authority.id, offerRevisionId: offer.id, offerVersion: offer.version,
    commercialVersion: q.commercialVersion,
  });
}
/** Only the review service calls this after an authority-only checkbox mutation.
 * Preserve the exact commercial counter without approving any saved-data drift. */
export async function bindManualSourcingReview(tx: any, q: any, authority: any, actorId: string) {
  return receipt(tx, q, { key: `manual-review:${authority.id}:${q.quoteReviewVersion}` }, actorId, "review", {
    authorityId: authority.id, reviewVersion: q.quoteReviewVersion, commercialVersion: q.commercialVersion,
  });
}
export async function currentManualSourcing(tx: any, q: any, expectedId?: string, expectedOfferId?: string) {
  if (q.finalReview?.sourcingRoute !== "manual") return null;
  await schema(tx);
  const row = await tx.query.manualSourcingCommands.findFirst({ where: and(
    eq(manualSourcingCommands.quoteId, q.id), eq(manualSourcingCommands.kind, "confirm")),
    orderBy: [desc(manualSourcingCommands.createdAt), desc(manualSourcingCommands.id)] });
  const e = row?.evidence, draft = q.finalReview?.preparationDraft, agreement = q.finalReview?.guidedPriceEvidence;
  // Review tokens also advance for sibling approval changes. The exact saved
  // agreement, job, sourcing and commercial bindings below are the authority.
  if (!e || expectedId && row.id !== expectedId ||
      e.sourcingVersion !== q.sourcingVersion ||
      e.agreementId !== agreement?.id || e.preparationHash !== sourcingHash(draft) ||
      e.jobHash !== sourcingHash(await sourcingJob(tx, q))) return null;
  // Already-sent offers keep their frozen authority. Preparing or sending an
  // under-review offer requires the current explicit check; withdrawing and
  // rechecking cannot revive a previous exact-agreement authorization.
  if (!expectedOfferId || q.commercialStage === "under_review") {
    const check = await currentManualAssignmentCheck(tx, q);
    if (!check || e.assignmentCheckId !== check.id) return null;
  }
  if (expectedOfferId || e.commercialVersion !== q.commercialVersion) {
    const bindings = await tx.select().from(manualSourcingCommands).where(eq(manualSourcingCommands.quoteId, q.id));
    if (!bindings.some((r: any) => r.evidence.authorityId === row.id &&
      r.evidence.commercialVersion === q.commercialVersion &&
      (r.kind === "review" && !expectedOfferId && r.evidence.reviewVersion === q.quoteReviewVersion ||
       r.kind === "offer" && r.evidence.offerVersion === q.priceProposalVersion &&
         (!expectedOfferId || r.evidence.offerRevisionId === expectedOfferId)))) return null;
  }
  await assertNoMoverObligations(tx, q);
  return row;
}
