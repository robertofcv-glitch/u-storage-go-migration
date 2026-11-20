import { createHash, randomUUID } from "node:crypto";
import type { Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { quoteActivityLog, quotes, users, type User } from "@shared/schema";
import { db, inDatabaseTransaction } from "../db";
import { storage } from "../storage";
import { logEvent, safeErrorMetadata } from "../privateLogging";
import { assistedQuoteDraftSchema, normalizeEmail, normalizePhone, duplicateMatch } from "./assistedQuote";
import { assertDraftOpen, AssistedDraftError } from "./assistedDraftClosure";
import { sendQuoteSavingUnavailable } from "./quoteProspectReadiness";
import { QuoteEligibilityError } from "./quoteEligibilityService";
import { CoverageError } from "./serviceCoverage";
import type { z } from "zod";
import { resolvePlatformContext } from "../platformAccessPolicy";
import { PLATFORM_ADMIN_ROLE_VALUES, hasPlatformPermission } from "@shared/platformAdmin";
import { quoteAuditContext } from "../quoteAuditContext";
import { assistedWriteFailureStage, assistedWriteStage } from "./assistedWriteDiagnostics";
import { commercialCustomerContact, commercialCustomerContacts } from "./customerCommercialContact";
import { draftAddressReview } from "../../shared/quoteAddressSelection";

export const eligibleAssistedCustomer = (user: User) => user.userType === "client" && user.isActive === true;
export const assistedCustomerDto = (user: User) => ({
  id: user.id, fullName: user.fullName, email: user.email, phone: user.phone,
});
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const startKeyHash = (actorId: string, startKey: string) => hash([actorId, startKey]);
const priorStart = (actorId: string, key: string) => db.select({
  quoteId: quoteActivityLog.quoteId, metadata: quoteActivityLog.metadata,
}).from(quoteActivityLog).where(and(eq(quoteActivityLog.actorId, actorId),
  eq(quoteActivityLog.actionType, "assisted_draft_created"),
  sql`${quoteActivityLog.metadata}->>'startKey' = ${key}`)).limit(1);

/** Key-only recovery: identity comes from authentication, never from the caller.
 * Uses the general pool for reads only and never starts or modifies a quote. */
export async function recoverAssistedQuoteStart(actorId: string, startKey: string) {
  const key = startKeyHash(actorId, startKey);
  return inDatabaseTransaction(async () => {
    // Wait for an already-running create transaction before reading its result.
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
    const [prior] = await priorStart(actorId, key);
    if (!prior) return { state: "not_found" as const };
    const [quote] = await db.select({
      quoteId: quotes.id, quoteNumber: quotes.quoteNumber, contactName: quotes.contactName,
      isPartial: quotes.isPartial,
    }).from(quotes).where(and(eq(quotes.id, prior.quoteId), eq(quotes.quoteOrigin, "assisted"),
      eq(quotes.actingEmployeeId, actorId)));
    if (!quote) throw new AssistedStartError("ASSISTED_START_UNAVAILABLE", 409);
    let canResume = quote.isPartial === true;
    try { await assertDraftOpen(quote.quoteId); }
    catch (error) {
      if (error instanceof AssistedDraftError && error.code === "ASSISTED_DRAFT_DISCARDED") canResume = false;
      else throw error;
    }
    return { state: "saved" as const, saved: {
      quoteId: quote.quoteId, quoteNumber: quote.quoteNumber, contactName: quote.contactName, canResume,
    } };
  });
}

export class AssistedStartError extends Error {
  constructor(public code: string, public status = 400, public details: {
    customers?: ReturnType<typeof assistedCustomerDto>[]; quoteId?: string;
  } = {}) { super(code); }
}

/** Safe for both controlled failures and database exceptions; never relay messages. */
export function assistedStartFailure(res: Response, error: unknown, stage = "assisted-start") {
  if(error instanceof QuoteEligibilityError || error instanceof CoverageError) {
    return res.status(error instanceof QuoteEligibilityError?error.status:422).json({ok:false,code:error.code,message:error.message,...error.details});
  }
  if (sendQuoteSavingUnavailable(res, error)) return;
  const supportReference = randomUUID();
  const databaseCode = safeErrorMetadata(error).code;
  const controlled = error instanceof AssistedStartError || error instanceof AssistedDraftError;
  const unavailable = ["42P01", "42703", "42501", "25006"].includes(String(databaseCode));
  const code = controlled ? error.code : unavailable ? "ASSISTED_SAVING_UNAVAILABLE" : "ASSISTED_START_UNCONFIRMED";
  logEvent("quote.persistence_failed", { error, stage, writeStage: assistedWriteFailureStage(error), supportReference, result: "failed" }, "error");
  return res.status(controlled ? error.status : 503).json({
    code, supportReference, message: "The assisted quote operation could not be completed.",
    outcome: controlled || unavailable ? "not_saved" : "unknown",
    ...(error instanceof AssistedStartError ? error.details : {}),
  });
}

export async function startAssistedQuote(actorId: string, body: z.infer<typeof assistedQuoteDraftSchema>, selectedRole?: string | null) {
  const account = body.customerId ? await storage.getUser(body.customerId) : undefined;
  const selected = account ? await commercialCustomerContact(account) : undefined;
  if (body.customerId && (!selected || !eligibleAssistedCustomer(selected)))
    throw new AssistedStartError("ASSISTED_CUSTOMER_UNAVAILABLE", 404);
  const name = (body.customerName || body.contactName || selected?.fullName || "").trim();
  const email = normalizeEmail(body.customerEmail || body.contactEmail || selected?.email);
  const phone = normalizePhone(body.customerPhone || body.contactPhone || selected?.phone);
  if (name.length < 2 || (!email && !phone) || (phone && !/^\d{7,15}$/.test(phone)))
    throw new AssistedStartError("ASSISTED_CONTACT_REQUIRED", 422);
  const input = {
    customerId: selected?.id ?? null, name, email, phone,
    fromAddress: body.fromAddress || "Pending", toAddress: body.toAddress || "Pending",
    homeSize: body.homeSize || "Pending", storageOption: body.storageOption || "none",
    fromBranchId: body.fromBranchId ?? null, toBranchId: body.toBranchId ?? null,
    fromPlaceId: body.fromPlaceId ?? null, toPlaceId: body.toPlaceId ?? null,
    confirmNewLead: body.confirmNewLead === true,
  };
  const key = startKeyHash(actorId, body.startKey || randomUUID());
  const fingerprint = hash(input);

  // Allocation, company association and all creation evidence commit together.
  // This reuses the authorized request writer, never the general/account pool.
  return inDatabaseTransaction(async () => {
    // Recheck inside the write transaction, locking authority against concurrent
    // revocation. A middleware result or a caller-supplied role is not a grant.
    const [actor] = await db.select().from(users).where(eq(users.id, actorId)).for("share");
    const { roles, access } = await resolvePlatformContext(actorId, selectedRole, db);
    if (!actor?.isActive || quoteAuditContext.getStore()?.actorId !== actorId ||
        !(hasPlatformPermission(access.effectivePermissions, "module:quotes") &&
          hasPlatformPermission(access.effectivePermissions, "capability:quotes:assisted")))
      throw new AssistedStartError("PLATFORM_ROLE_DENIED", 403);
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
    const [prior] = await priorStart(actorId, key);
    if (prior) {
      const quote = await storage.getQuote(prior.quoteId);
      if (!quote || quote.quoteOrigin !== "assisted" || quote.actingEmployeeId !== actorId || !quote.isPartial)
        throw new AssistedStartError("ASSISTED_START_ALREADY_SAVED", 409, { quoteId: prior.quoteId });
      await assertDraftOpen(quote.id);
      if ((prior.metadata as any)?.startFingerprint !== fingerprint)
        throw new AssistedStartError("ASSISTED_START_ALREADY_SAVED", 409, { quoteId: quote.id });
      return { quote, duplicateMatches: [], recovered: true };
    }
    const clients = await commercialCustomerContacts((await storage.getAllUsers()).filter(eligibleAssistedCustomer));
    const exact = clients.filter(user => {
      const match = duplicateMatch({ email, phone }, user);
      return match.email || match.phone;
    });
    if (!selected && exact.length && !body.confirmNewLead)
      throw new AssistedStartError("ASSISTED_CUSTOMER_MATCH", 409, { customers: exact.map(assistedCustomerDto) });
    const readiness = await db.execute(sql`SELECT
      to_regclass('public.quote_number_seq') IS NOT NULL AND
      coalesce(has_sequence_privilege(to_regclass('public.quote_number_seq'), 'USAGE'), false)
      AND current_setting('transaction_read_only') = 'off' AS ready`);
    if (!readiness.rows[0]?.ready) throw new AssistedStartError("ASSISTED_SAVING_UNAVAILABLE", 503);
    // Transaction-local, server-authored authority for initial ownership only.
    // The installed guard also checks actor/provenance, active grants and draft
    // state. It cannot authorize reassignment or any downstream command.
    await db.execute(sql`SELECT
      set_config('app.assisted_initial_owner', ${actorId}, true),
      set_config('app.assisted_initial_role', ${access.activePlatformRole || ""}, true)`);
    const quote = await storage.createQuote({
      // Staff selection is a prospect association, not customer authorization.
      leadCustomerId: selected?.id,
      actingEmployeeId: actorId, createdByAdminId: actorId, followUpOwnerId: actorId,
      quoteOrigin: "assisted", contactName: name, contactEmail: email, contactPhone: phone,
      isPartial: true, fromAddress: input.fromAddress, toAddress: input.toAddress,
      finalReview: draftAddressReview(input),
      homeSize: input.homeSize, storageOption: input.storageOption,
      ...(body.fromBranchId !== undefined ? { fromBranchId: body.fromBranchId } : {}),
      ...(body.toBranchId !== undefined ? { toBranchId: body.toBranchId } : {}),
    }, { deferEligibility: true });
    await db.execute(sql`SELECT
      set_config('app.assisted_initial_owner', '', true),
      set_config('app.assisted_initial_role', '', true)`);
    const duplicateMatches = exact.map(user => duplicateMatch({ email, phone }, user));
    for (const [actionType, metadata] of [
      ["assisted_draft_created", { duplicateMatches, startKey: key, startFingerprint: fingerprint }],
      ["assisted_started", {}], [selected ? "identity_associated" : "identity_selected", { matched: !!selected }],
      ["draft_saved", {}],
    ] as const) await assistedWriteStage("assisted-start-audit", () => storage.createQuoteActivityLog({
      quoteId: quote.id, actorId, actorType: "admin", actionType, description: actionType, metadata,
    }));
    return { quote, duplicateMatches, recovered: false };
  });
}
