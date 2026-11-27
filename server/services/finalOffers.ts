import { loadEditorial, editorialText } from "./communicationEditorial";
import { recordDossierEntry } from "./dossier";
import { separatePaymentLinkText } from "@shared/finalOfferDelivery";
import { pastServiceDate, historicalCatchup, elapsedDateBlocks } from "@shared/historicalQuotation";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { db, inQuoteCommercialTransaction } from "../db";
import { quotes, users, inventoryItems, quoteServices, services, quoteAddOns, addOns, quoteIntakeAttachments,
  quoteOfferRevisions, quoteFinalOfferStates, quoteActivityLog, quoteCustomerDecisions, quoteCancellations, tokuLinks, tokuOperations } from "@shared/schema";
import { canonical, REVIEW_KEYS, finalOfferInput, reviewDetailsSchema } from "@shared/finalOffer";
import { z } from "zod";
import { commercialEvidence, retainedReviewOfferLocked, setAuditActor } from "./quoteLifecycle";
import { finalOfferPdf } from "../finalOfferPdf";
import { sendAutomatedSupportEmail } from "./supportInboxSend";
import { inboxPool, sharedMailboxKey } from "./supportInboxStore";
import { inboxEnvironment } from "./supportInboxRepository";
import { DefinitiveRejection, fingerprint } from "./durableDelivery";
import { quoteOfferPaymentWindows } from "@shared/schema";
import { COMMERCIAL_POLICY, paymentDeadline, paymentPolicyText } from "@shared/quoteFinance";
import { ancillaryReviewContext } from "./ancillaryServices";
import { ancillaryBreakdown } from "@shared/ancillaryServices";
import { priceDateDraft, archivedContractDraft, preparationDraftSchema, serviceDayProblem, reviewEstimateHistory, estimateRange, reconcileInclusiveTotal } from "@shared/reviewPreparation";
import { readExistingStorageMetadata } from "./existingStorageMetadata";
import { moneyMinor } from "@shared/quoteLifecycle";
import { outgoingOffer, outgoingPdf, paymentReadiness } from "./finalOfferPayments";
import { mailboxStatus } from "./supportMailboxControl";
import { requireSourcingForOffer, SourcingError } from "./quoteSourcing";
import { configuredAppointmentCity, resolveAppointmentInput } from "./cityAppointments";
import { formatAppointment } from "@shared/cityTime";
import { emailFrame, emailButton } from "./emailPresentation";
import { deliveryLanguage, assertFrozenSpanish, requireSpanish } from "./communicationLanguage";
import { safeMailText } from "./supportInboxMime";
import { reviewEstimateEvidence } from "./reviewEstimateEvidence";
import { estimateApprovalBinding, estimateInputs, estimateIsConfirmed } from "@shared/estimateEvidence";
import { localRoutePreparation, routeCityReview } from "./routeCityReview";
import { legacyFinalOfferEmail } from "./legacyFinalOfferEmail";
import { finalOfferPresentation, finalOfferRecipient, type RecipientBinding } from "@shared/finalOfferPresentation";
import { visualFinalOfferEmail } from "./visualFinalOfferEmail";
import { visualFinalOfferEmailV6 } from "./visualFinalOfferEmailV6";
import { prepareRouteImage, routeImagesEnabled, type OfferRouteImage } from "./finalOfferRouteImage";
import type { ReopenHold } from "@shared/quoteReopening";

export class FinalOfferError extends Error {
  constructor(message: string, public status = 409, public fields?: string[]) { super(message); }
}
const hash = (v: any) => createHash("sha256").update(canonical(v)).digest("hex");
const fail = (message: string) => { throw new FinalOfferError(message); };
export async function lockFinalQuote(tx: any, id: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + id}, 0))`);
  const q = await tx.query.quotes.findFirst({ where: eq(quotes.id, id) });
  if (!q) throw new FinalOfferError("Quote not found", 404);
  return q;
}
async function context(tx: any, q: any, frozen?: any) {
  q = await readExistingStorageMetadata(q, tx);
  if (!frozen) q = { ...q, finalReview: { ...q.finalReview,
    preparationDraft: await localRoutePreparation(tx, q).catch(() => q.finalReview?.preparationDraft) } };
  const ancillary = frozen ? { selected: frozen.ancillaryReview || [], ready: true, fingerprint: "" } : await ancillaryReviewContext(tx, q);
  const inventory = await tx.select().from(inventoryItems).where(eq(inventoryItems.quoteId, q.id)).orderBy(inventoryItems.id);
  // A prepared revision preserves its original provenance independently of the
  // intake log's later availability; it never borrows today's mutable amounts.
  const evidenceQuote = frozen?.estimateEvidence?.original ? { ...q, finalReview: { ...q.finalReview,
    estimateHistory: { ...q.finalReview?.estimateHistory, original: frozen.estimateEvidence.original } } } : q;
  const estimateEvidence = !frozen || frozen.estimateEvidence ? await reviewEstimateEvidence(tx, evidenceQuote, inventory) : null;
   // A read projection, never a write or an automatic calculation.
  if (estimateEvidence?.applicability.range) q = { ...q,
    estimatedCost: Number(estimateEvidence.applicability.range.low).toFixed(2),
    estimatedCostHigh: Number(estimateEvidence.applicability.range.high).toFixed(2),
    estimatedCurrency: estimateEvidence.applicability.range.currency };
  const sv = await tx.select({ id: services.id, name: services.name, nameEs: services.nameEs })
    .from(quoteServices).innerJoin(services, eq(services.id, quoteServices.serviceId)).where(eq(quoteServices.quoteId, q.id)).orderBy(services.id);
  const ao = frozen?.addOns ?? await tx.select({ id: addOns.id, name: addOns.name, nameEs: addOns.nameEs })
    .from(quoteAddOns).innerJoin(addOns, eq(addOns.id, quoteAddOns.addOnId)).where(eq(quoteAddOns.quoteId, q.id)).orderBy(addOns.id);
  const details = q.finalReview?.details || { originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "" };
  const modern = (frozen?.fingerprintVersion ?? q.finalReview?.fingerprintVersion ?? 1) >= 2;
  const cityScoped = (frozen?.fingerprintVersion ?? q.finalReview?.fingerprintVersion ?? 1) >= 3;
  const reviewedCities = cityScoped ? {
    originCityId: q.finalReview?.preparationDraft?.originCityId || null,
    destinationCityId: q.finalReview?.preparationDraft?.destinationCityId || null,
  } : {};
  const pick = (...keys: string[]) => Object.fromEntries(keys.map(k => [k, q[k]]));
  const groups = {
    inventory: inventory.map(({ id, quoteId, ...item }: any) => item),
    route: { ...pick("fromAddress", "toAddress", "homeSize", "storageOption", "storageBranchSnapshot", "serviceMode"),
      ...((frozen?.fingerprintVersion ?? q.finalReview?.fingerprintVersion ?? 1) >= 4 ? pick("storageSizeLabel", "storageSizeM2") : {}),
      ...(cityScoped ? { appointmentCities: reviewedCities } : {}),
      ...(modern ? { ...pick("storageExistingAreaM2", "storageExistingHeightM", "storageContractStatus", "storageRentalIntent"),
        endpointIdentities: q.finalReview?.endpointIdentities } : {}),
       ...((frozen?.fingerprintVersion ?? q.finalReview?.fingerprintVersion ?? 1) < 5
         ? { originAccess: details.originAccess, destinationAccess: details.destinationAccess } : {}) },
    timing: { ...pick("moveDate", "moveAvailabilityStart", "moveAvailabilityEnd", "preferredMoveDates", "blockedMoveDates"), agreedHours: details.agreedHours, ...(cityScoped ? { appointmentCities: reviewedCities } : {}) },
    contact: { ...pick("contactName", "contactEmail", "contactPhone"),
      ...(modern && !(frozen ? frozen.contactDataOnly : q.finalReview?.contactDataOnly) ? { contactOutcome: q.finalReview?.contactOutcome } : {}) },
    scope: { ...pick("needsInsurance", "needsPacking", "needsUnpacking", "needsBox", "clientNotes"), specialRequirements: details.specialRequirements, services: sv, addOns: ao,
       ...((frozen?.fingerprintVersion ?? q.finalReview?.fingerprintVersion ?? 1) >= 5
         ? { originAccess: details.originAccess, destinationAccess: details.destinationAccess } : {}),
      ...(ancillary.selected.length ? { ancillary: ancillary.selected } : {}) },
  };
  const pricing = hash({ inventory: groups.inventory, route: groups.route, timing: groups.timing, scope: groups.scope });
  const fingerprints: Record<string, string> = { ...Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, hash(v)])),
    pricing: hash({ scope: pricing, estimate: q.estimatedCost, high: q.estimatedCostHigh, currency: q.estimatedCurrency }) };
  const checks = q.finalReview?.checks || {};
  const checklist = Object.fromEntries(REVIEW_KEYS.map(k => [k, checks[k]?.fingerprint === fingerprints[k]]));
  const missing: string[] = [];
  if (!inventory.length || inventory.some((x: any) => !x.itemName || x.quantity <= 0)) missing.push("inventory");
   if (!q.fromAddress?.trim() || !q.toAddress?.trim()) missing.push("route: saved origin and destination addresses required");
   // Generic operational observations and call comments are optional at quotation.
   // Their saved contents still participate in existing material-scope bindings.
  const guidedScheduleSaved = q.finalReview?.guidedPriceEvidence &&
    q.finalReview?.preparationDraft?.agreedServiceStart && q.finalReview?.preparationDraft?.serviceTimezone;
  if ((!q.moveDate || !details.agreedHours?.trim()) && !guidedScheduleSaved) missing.push("timing: agreed date and hours required");
   if (!guidedScheduleSaved && q.moveDate && q.blockedMoveDates?.includes(new Date(q.moveDate).toISOString().slice(0, 10))) missing.push("timing: agreed date is blocked");
  if (!q.contactName?.trim() || !z.string().email().safeParse(q.contactEmail).success) missing.push("contact");
  if (!frozen && ancillary.selected.some((s: any) => s.unavailable)) missing.push("scope: unavailable add-on cannot be included in a new offer");
  const calculation = q.finalReview?.calculation;
  const verifiedCalculation = !!frozen || (calculation?.outcome === "succeeded" &&
    calculation.inventoryFingerprint === fingerprints.inventory &&
    Number(calculation.result?.low) === Number(q.estimatedCost) &&
    Number(calculation.result?.high) === Number(q.estimatedCostHigh) &&
    calculation.result?.currency === q.estimatedCurrency);
  const legacyCalculated = verifiedCalculation && !calculation?.invalidatedAt &&
    calculation?.fingerprint === pricing && !!q.estimatedCost && !!q.estimatedCostHigh;
  const calculated = !!estimateEvidence?.applicability.range || (!!frozen && !frozen.estimateEvidence && legacyCalculated);
  // Sent snapshots keep their original contract; new work never infers approval.
  if (!frozen || estimateEvidence) checklist.pricing = !!estimateEvidence &&
    estimateIsConfirmed(checks.pricing, estimateEvidence.applicability, estimateInputs(q, inventory));
  return { quote: q, inventory, services: sv, addOns: ao, ancillary, details, fingerprints, pricingScopeFingerprint: pricing, checklist, missing, calculated,
    estimateEvidence };
}
export async function finalReviewContext(tx: any, q: any) { return context(tx, q); }
/** No global full legal contract exists. Reuse only the approved common policy;
 * never promote archived custom text or collection instructions to defaults. */
export function guidedStandardDefaults(_q: any) {
  return { terms: "", exclusions: "", policyVersion: COMMERCIAL_POLICY.version,
    paymentInstructions: "", paymentProvider: "existing", paymentAuthorization: "", hostedUrl: "", linkVerification: "" };
}
export function currentGuidedPriceEvidence(q: any, c: Awaited<ReturnType<typeof context>>) {
  const evidence = q.finalReview?.guidedPriceEvidence;
  const agreementInputs = (fingerprints: any) => {
    const { contact, ...inputs } = fingerprints || {};
    return inputs;
  };
  // Agreement authority depends on its saved inputs, not sibling approvals or
  // review-version increments caused by confirming/withdrawing those approvals.
  return evidence && c.calculated &&
    evidence.sourcingVersion === q.sourcingVersion &&
    (evidence.estimateEvidenceId !== undefined
      ? evidence.estimateEvidenceId === c.estimateEvidence?.applicability.evidenceId
      : evidence.calculationId === q.finalReview?.calculation?.id) &&
    canonical(agreementInputs(evidence.fingerprints)) === canonical(agreementInputs(c.fingerprints)) &&
    evidence.preparationHash === hash(q.finalReview?.preparationDraft) ? evidence : null;
}
export function guidedOfferCurrent(q: any, c: Awaited<ReturnType<typeof context>>, offer: any) {
  const evidence = currentGuidedPriceEvidence(q, c);
  return (offer.acceptedAt || offer.snapshot?.contractMode === "common_policy") && !!evidence &&
    (!offer.snapshot?.guidedAgreementId || offer.snapshot.guidedAgreementId === evidence.id) &&
    offer.snapshot?.guidedPreparationHash === hash(q.finalReview?.preparationDraft) &&
    offer.snapshot?.guidedSourcingVersion === q.sourcingVersion;
}
/** A prepared revision must use the independently saved commercial price.
 * Do not derive it from a bid, compensation, legacy finalPrice or an estimate. */
function requireSavedCustomerPrice(q: any, price: any, archivedContractBinding = false) {
  if (!q.sourcingRequired && !price.guided) return;
  const draft = q.finalReview?.preparationDraft;
  if (!draft || (moneyMinor(draft.amount) ?? 0n) <= 0n ||
    draft.currency !== price.currency || ["amount", "subtotal", "taxes", "fees"].some(key =>
      moneyMinor(draft[key]) === null || moneyMinor(draft[key]) !== moneyMinor(price[key])) ||
    archivedContractBinding && ["terms", "exclusions"].some(key => (draft[key] || "") !== (price[key] || "")))
    fail("Save the current final customer price, currency and exact breakdown before preparing/sending. Partner compensation is separate.");
  const signedMinor = (value: string) => value.startsWith("-")
    ? -(moneyMinor(value.slice(1)) ?? 0n) : moneyMinor(value);
  if (draft.baseAmount && moneyMinor(draft.baseAmount) !== moneyMinor(price.pricingAgreement?.baseAmount) ||
    draft.maneuverAdjustment !== undefined &&
      signedMinor(draft.maneuverAdjustment || "0") !== signedMinor(price.pricingAgreement?.maneuverAdjustment || "0") ||
    draft.pricingReason && draft.pricingReason !== price.pricingAgreement?.reason)
    fail("Save and review the exact base price, adjustment and pricing evidence before preparing/sending.");
}
function editable(q: any, expected: number) {
  if (q.quoteReviewVersion !== expected) fail("Quote changed; reload before continuing");
  if (q.commercialStage !== "under_review" || q.workflowMode !== "dispatch") fail("Final review requires an In review dispatch quote");
}
async function audit(tx: any, q: any, actorId: string, actionType: string, metadata: any = {}) {
  await setAuditActor(tx, actorId, actionType);
  await tx.insert(quoteActivityLog).values({ quoteId: q.id, actorId, actorType: "admin", actionType, description: actionType, metadata });
}
export async function finalOfferRows(tx: any, quoteId: string) {
  const rows = await tx.select().from(quoteOfferRevisions)
    .where(eq(quoteOfferRevisions.quoteId, quoteId)).orderBy(desc(quoteOfferRevisions.version));
  return Promise.all(rows.map(async (o: any) => {
    const s = await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) });
    if (!s) return { ...o, deliveryState: "historical", acceptedAt: null };
    const { pdfEs, pdfEn, paymentBinding, ...control } = s;
    const readiness = await paymentReadiness(tx, o, s);
    const outgoing = outgoingOffer(o, s);
    return { ...outgoing, ...control, paymentReadiness: readiness,
      paymentRequest: { ...outgoing.paymentRequest, ...(!readiness.ready ? { hostedUrl: undefined } : {}) } };
  }));
}
const confirmationWithdrawalInput = z.object({
  expectedReviewVersion: z.number().int().nonnegative(),
   withdraw: z.enum(REVIEW_KEYS),
}).strict();
export const reviewEvidenceInput = z.object({
  estimateConfirmed: z.boolean().optional(),
  agreementAction: z.literal("edit").optional(),
  guidedStep: z.enum(["contact", "route", "inventory", "price"]).optional(),
  expectedReviewVersion: z.number().int().nonnegative(), details: reviewDetailsSchema,
  contactOutcome: z.string().trim().max(4000).optional(), validate: z.array(z.enum(REVIEW_KEYS)),
  preparationDraft: preparationDraftSchema.optional(),
}).strict();
export async function saveFinalReview(quoteId: string, input: unknown, actorId: string) {
  // Select the strict command schema before parsing so existing field-level
  // validation errors keep their paths (a union would hide them at the root).
  const body = input && typeof input === "object" && "withdraw" in input
    ? confirmationWithdrawalInput.parse(input) : reviewEvidenceInput.parse(input);
  return inQuoteCommercialTransaction(async tx => {
    const q = await lockFinalQuote(tx, quoteId);
    editable(q, body.expectedReviewVersion);
    const e = await commercialEvidence(tx, q);
    if (e.service || e.hasFundsOrUncertainty || e.hasSentCommitment || e.hasOutcomeEvidence || await retainedReviewOfferLocked(tx, q))
      fail("Existing commitments remain protected; review ownership does not authorize editing them");
    if ("withdraw" in body) {
      const manual = q.finalReview?.sourcingRoute === "manual" ? await import("./manualSourcing") : null;
      const authority = manual && await manual.manualSourcingSchemaReady(tx) && await manual.currentManualSourcing(tx, q);
      const assignment = manual && await manual.manualSourcingSchemaReady(tx) && await manual.currentManualAssignment(tx, q);
      // Withdraw only authority, never saved data, calculations or agreements.
      // A narrow command also prevents unrelated local drafts being persisted.
      const groups = body.withdraw === "inventory" ? ["inventory", "scope"] : [body.withdraw];
      const checks = { ...q.finalReview?.checks };
      for (const key of groups) delete checks[key];
      await audit(tx, q, actorId, "quote.review_confirmation_withdrawn", {
        groups, at: new Date().toISOString(), reviewVersion: q.quoteReviewVersion + 1,
      });
      const [updated] = await tx.update(quotes).set({
        finalReview: { ...q.finalReview, checks },
        quoteReviewVersion: q.quoteReviewVersion + 1, updatedAt: new Date(),
      }).where(eq(quotes.id, quoteId)).returning();
      if (authority) await manual!.bindManualSourcingReview(tx, updated, authority, actorId);
      if (assignment) await manual!.bindManualAssignmentReview(tx, updated, assignment, actorId);
      return { quoteReviewVersion: updated.quoteReviewVersion };
    }
    // Resolve from the locked saved route, never caller-side address/city suggestions.
    const localDraft = await localRoutePreparation(tx, q).catch(() => {
      throw new FinalOfferError("City configuration could not be verified. Retry or review Settings → Cities.", 503);
    });
    const derivedLocal = localDraft !== q.finalReview?.preparationDraft;
    if (derivedLocal && body.preparationDraft) {
      for (const key of ["originCityId", "destinationCityId"] as const) {
        if (body.preparationDraft[key] && body.preparationDraft[key] !== localDraft[key])
          fail("Las ciudades no corresponden a la ruta guardada. Recarga antes de continuar.");
      }
    }
    // Retain archived metadata, not omitted price/expiry fields from an older agreement.
    const storedDraft = localDraft || {};
    const priceFields = priceDateDraft(storedDraft);
    const retainedMetadata = Object.fromEntries(Object.entries(storedDraft).filter(([key]) => !(key in priceFields)));
    let effectiveDraft = body.preparationDraft
      ? { ...(body.guidedStep === "price" ? retainedMetadata : {}),
        ...(body.guidedStep === "price" ? priceDateDraft(body.preparationDraft) :
          Object.fromEntries(Object.entries(body.preparationDraft).filter(([key]) =>
            !["terms", "exclusions", "policyVersion", "termsConfirmed"].includes(key)))),
        ...archivedContractDraft(localDraft), ...(derivedLocal ? {
        originCityId: localDraft.originCityId, destinationCityId: localDraft.destinationCityId,
        serviceTimezone: localDraft.serviceTimezone,
      } : {}) } : localDraft;
    if (body.preparationDraft) {
      for (const key of ["originCityId", "destinationCityId"] as const) {
        const id = body.preparationDraft[key];
        if (id && (body.guidedStep === "route" || id !== q.finalReview?.preparationDraft?.[key])) {
          try { await configuredAppointmentCity(tx, id); }
          catch { fail(`${key}: select an active configured city with a valid timezone before saving.`); }
        }
      }
    }
    if (body.guidedStep === "route" && body.preparationDraft &&
        (!effectiveDraft?.originCityId || !effectiveDraft?.destinationCityId))
      fail("Selecciona ambas ciudades de Ruta y bodega antes de confirmar.");
    const submittedCityChange = body.preparationDraft &&
      (["originCityId", "destinationCityId"] as const).some(key =>
        body.preparationDraft![key] !== undefined && body.preparationDraft![key] !== q.finalReview?.preparationDraft?.[key]);
    if ((body.guidedStep === "route" && effectiveDraft?.originCityId && effectiveDraft?.destinationCityId) || submittedCityChange) {
      const route = await routeCityReview(tx, { ...q, finalReview: { ...q.finalReview, preparationDraft: effectiveDraft } });
      if (route.pickup.issue || route.destination.issue)
        fail("Revisa las ciudades de Ruta y bodega: deben estar activas, con zona horaria válida y sin conflicto con las direcciones.");
      effectiveDraft = { ...effectiveDraft, originCityId: route.pickup.cityId,
        destinationCityId: route.destination.cityId, serviceTimezone: route.pickup.timezone };
    }
    const materialDetails = Object.keys(body.details).filter(key =>
      body.details[key as keyof typeof body.details] !== (q.finalReview?.details?.[key] ?? ""));
    // Do not turn an absent/empty review shape into job drift merely by saving price.
    // Keep existing frozen job hashes compatible; real changed details still invalidate scope.
    const details = materialDetails.length ? body.details : q.finalReview?.details;
    const citiesChanged = body.preparationDraft && ["originCityId", "destinationCityId"].some(key =>
      // Persisting an already resolved local context is not a route-input edit.
      (effectiveDraft as any)[key] !== (derivedLocal ? localDraft[key] : q.finalReview?.preparationDraft?.[key]));
    const approvalOnly = !materialDetails.length && !body.preparationDraft && !body.agreementAction &&
      (body.contactOutcome === undefined || body.contactOutcome === (q.finalReview?.contactOutcome || ""));
    const manual = q.finalReview?.sourcingRoute === "manual" ? await import("./manualSourcing") : null;
    const authority = approvalOnly && manual && await manual.manualSourcingSchemaReady(tx) && await manual.currentManualSourcing(tx, q);
    const assignment = manual && await manual.manualSourcingSchemaReady(tx) && await manual.currentManualAssignment(tx, q);
    const newEvidence = materialDetails.length > 0 || body.guidedStep || body.validate.length > 0 || citiesChanged;
    const finalReview = { ...q.finalReview, fingerprintVersion: newEvidence
      ? Math.max(5, q.finalReview?.fingerprintVersion || 1)
      : q.finalReview?.fingerprintVersion || 1, details,
      // Legacy clients cannot overwrite independently recorded call evidence.
      ...(!q.finalReview?.callSummary && body.contactOutcome !== undefined ? { contactOutcome: body.contactOutcome } : {}),
      ...(body.guidedStep === "contact" || body.validate.includes("contact") ? { contactDataOnly: true } : {}),
      ...(effectiveDraft ? { preparationDraft: effectiveDraft } : {}) };
    if (body.agreementAction && (body.guidedStep || !q.finalReview?.guidedPriceEvidence))
      fail("Only an existing unsent agreement can be opened for editing.");
    // Retire authority rather than letting restoring old field values resurrect
    // an earlier confirmation or preview.
    if (body.agreementAction || materialDetails.length || citiesChanged ||
        body.preparationDraft && hash(effectiveDraft) !== hash(q.finalReview?.preparationDraft))
      finalReview.guidedPriceEvidence = null;
    if (materialDetails.length) {
      const history = reviewEstimateHistory(q);
      finalReview.estimateHistory = { original: history.original, previous: q.estimatedCost != null ? estimateRange(q) : history.previous,
        staleChanges: [...new Set([...history.staleChanges, ...materialDetails.map(key => `review.${key}`)])] };
    }
    const c = await context(tx, { ...q, finalReview });
    if (finalReview.calculation && !finalReview.calculation.estimateInputs && finalReview.calculation.fingerprint !== c.pricingScopeFingerprint) {
      finalReview.calculation = { ...finalReview.calculation, invalidatedAt: new Date().toISOString(),
        invalidatedReviewVersion: q.quoteReviewVersion + 1 };
      if (!c.estimateEvidence?.applicability.range) c.calculated = false;
    }
    const checks = { ...finalReview.checks };
    if (body.estimateConfirmed !== undefined) {
      if (body.guidedStep || body.agreementAction || body.validate.length || materialDetails.length || body.preparationDraft)
        fail("Confirma la estimación por separado, sin cambiar otros datos.");
      if (!body.estimateConfirmed) delete checks.pricing;
    }
    // Upgrading address acknowledgement must not make access-note edits appear
    // to be address changes. Frozen offers keep their original hash contract.
    if ((q.finalReview?.fingerprintVersion || 1) < 5 && finalReview.fingerprintVersion >= 5) {
      const prior = await context(tx, q);
      if (!citiesChanged && prior.checklist.route && checks.route)
        checks.route = { ...checks.route, fingerprint: c.fingerprints.route };
      if (!materialDetails.some(key => ["originAccess", "destinationAccess", "specialRequirements"].includes(key)) &&
        prior.checklist.scope && checks.scope)
        checks.scope = { ...checks.scope, fingerprint: c.fingerprints.scope };
    }
    const reviewer = await tx.query.users.findFirst({ where: eq(users.id, actorId) });
    const actorName = reviewer?.fullName || reviewer?.email || null;
    if (body.estimateConfirmed === true) {
      const binding = c.estimateEvidence &&
        estimateApprovalBinding(c.estimateEvidence.applicability, estimateInputs(q, c.inventory));
      if (!binding) fail("Recalcula el rango vigente en Estimación antes de confirmarlo.");
      checks.pricing = { fingerprint: c.fingerprints.pricing, manualEstimateApproval: true, estimateBinding: binding,
        actorId, actorName, at: new Date().toISOString(), reviewVersion: q.quoteReviewVersion + 1 };
    }
    const validation = body.guidedStep === "contact" ? ["contact"] :
      body.guidedStep === "route" ? ["route"] :
      body.guidedStep === "inventory" ? ["inventory", "scope"] :
      body.guidedStep === "price" ? ["timing"] : body.validate;
    if (body.guidedStep === "price") {
      const draft = finalReview.preparationDraft;
      if (!c.calculated) fail("Recalcula el rango vigente con los datos guardados antes de guardar precio y fecha.");
      if (!draft?.agreedServiceStart) fail("Guarda la fecha y hora local del servicio.");
      try {
        const pickup = await configuredAppointmentCity(tx, draft.originCityId);
        await configuredAppointmentCity(tx, draft.destinationCityId);
        if (draft.serviceTimezone !== pickup.timezone) fail("La zona horaria debe corresponder a la ciudad de origen.");
        const start = resolveAppointmentInput({ local: draft.agreedServiceStart, timezone: pickup.timezone,
          disambiguation: draft.serviceDisambiguation || undefined });
        if (elapsedDateBlocks(start)) fail("La fecha del servicio debe ser futura.");
        const problem = serviceDayProblem(q, start, pickup.timezone);
        if (problem && !(finalReview.sourcingRoute === "manual" &&
          draft.scheduleDifferenceAcknowledged === true && (draft.scheduleDifferenceReason?.trim().length || 0) >= 10))
          fail(`${problem}. Acknowledge the schedule difference with a reason in the manual agreement.`);
      } catch (error) { fail((error as Error).message); }
      const service = moneyMinor(draft.baseAmount || draft.baseSubtotal);
      const total = moneyMinor(draft.amount);
      if (service === null || total === null || total <= 0n || draft.currency !== c.quote.estimatedCurrency ||
          moneyMinor(draft.subtotal) !== total || moneyMinor(draft.taxes) !== 0n || moneyMinor(draft.fees) !== 0n ||
          moneyMinor(draft.maneuverAdjustment || "0") !== 0n ||
          moneyMinor(draft.baseSubtotal) !== service)
        fail("El total con impuestos incluidos debe ser servicio más adicionales, sin cargos ni impuestos separados.");
      let expected = service;
      if (c.ancillary.selected.length) {
        try {
          const breakdown = ancillaryBreakdown(c.ancillary.selected, draft.currency, draft.baseSubtotal, {});
          expected = moneyMinor(breakdown.subtotal)!;
        } catch (error) { fail((error as Error).message); }
      }
      if (expected !== total) fail("El total debe incluir los adicionales exactamente una vez.");
      if (c.ancillary.selected.some((item: any) => item.unavailable || item.active === false))
        fail("Revisa los adicionales no disponibles antes de confirmar el acuerdo.");
      const reconciled = reconcileInclusiveTotal(draft.amount!, draft.currency!, c.ancillary.selected);
      if (moneyMinor(reconciled.serviceAmount) !== service)
        fail("El desglose debe conciliar con el total final y los adicionales seleccionados.");
      const low = moneyMinor(c.quote.estimatedCost), high = moneyMinor(c.quote.estimatedCostHigh);
      if (low === null || high === null) fail("Falta un rango calculado vigente.");
      if ((service! < low! || service! > high!) && (draft.pricingReason?.trim().length || 0) < 10)
        fail("Explica el importe del servicio fuera del rango calculado.");
    }
    for (const key of validation) {
      if (!(body.guidedStep === "price" && key === "timing") && c.missing.some(m => m.startsWith(key))) fail(`Complete missing ${key} details before validating`);
      const binding = key === "pricing" && c.estimateEvidence
        ? estimateApprovalBinding(c.estimateEvidence.applicability, estimateInputs(q, c.inventory)) : null;
      if (key === "pricing" && !binding) fail("Recalcula y confirma el rango vigente en Estimación.");
      checks[key] = { fingerprint: c.fingerprints[key], actorId, actorName, at: new Date().toISOString(), reviewVersion: q.quoteReviewVersion + 1,
        ...(binding ? { manualEstimateApproval: true, estimateBinding: binding } : {}) };
    }
    if (body.guidedStep === "price") finalReview.guidedPriceEvidence = { id: randomUUID(), actorId, actorName, at: new Date().toISOString(),
      reviewVersion: q.quoteReviewVersion + 1,
      amount: finalReview.preparationDraft.amount, currency: finalReview.preparationDraft.currency,
      appointmentInstant: resolveAppointmentInput({ local: finalReview.preparationDraft.agreedServiceStart,
        timezone: finalReview.preparationDraft.serviceTimezone,
        disambiguation: finalReview.preparationDraft.serviceDisambiguation || undefined }).toISOString(),
      sourcingVersion: q.sourcingVersion,
      calculationId: q.finalReview?.calculation?.id,
      ...(c.estimateEvidence?.applicability.range ? { estimateEvidenceId: c.estimateEvidence.applicability.evidenceId } : {}),
      fingerprints: c.fingerprints, preparationHash: hash(finalReview.preparationDraft) };
    await audit(tx, q, actorId, body.guidedStep === "price" ? "quote.agreement_confirmed" :
      body.agreementAction ? "quote.agreement_editing" :
      body.estimateConfirmed !== undefined ? "quote.estimate_approval_changed" : "quote.review_validated", {
      groups: body.validate, ...(body.estimateConfirmed !== undefined ? { confirmed: body.estimateConfirmed,
        previousApproval: q.finalReview?.checks?.pricing || null, approval: checks.pricing || null } : {}),
      ...(derivedLocal ? { localCityContext: { originCityId: localDraft.originCityId,
        destinationCityId: localDraft.destinationCityId, timezone: localDraft.serviceTimezone } } : {}),
      ...(body.guidedStep === "price" ? { agreement: finalReview.guidedPriceEvidence } : {}) });
    const [updated] = await tx.update(quotes).set({ finalReview: { ...finalReview, checks },
      quoteReviewVersion: q.quoteReviewVersion + 1, updatedAt: new Date() }).where(eq(quotes.id, quoteId)).returning();
    if (authority) await manual!.bindManualSourcingReview(tx, updated, authority, actorId);
    if (assignment) await manual!.bindManualAssignmentReview(tx, updated, assignment, actorId);
    return { quoteReviewVersion: updated.quoteReviewVersion };
  });
}
export const reviewCallInput = z.object({
  key: z.string().min(8).max(150),
  expectedReviewVersion: z.number().int().nonnegative(),
  expectedCallId: z.string().uuid().nullable(),
  text: z.string().max(4000).refine(value => value.trim().length >= 10, "Write at least 10 characters"),
}).strict();

/** Informational evidence has its own concurrency token; it never changes job fingerprints. */
export async function saveReviewCall(quoteId: string, input: unknown, actorId: string) {
  const body = reviewCallInput.parse(input);
  return inQuoteCommercialTransaction(async tx => {
    const q = await lockFinalQuote(tx, quoteId);
    const rows = await tx.select().from(quoteActivityLog).where(and(
      eq(quoteActivityLog.quoteId, quoteId), eq(quoteActivityLog.actionType, "quote.manual_activity")));
    const prior = rows.find(row => (row.metadata as any)?.source === "guided_review_call" && (row.metadata as any)?.key === body.key);
    if (prior) {
      if (prior.actorId !== actorId || (prior.metadata as any)?.requestHash !== hash(body)) fail("Call key already used with different content or author");
      return { callSummary: q.finalReview?.callSummary, quoteReviewVersion: q.quoteReviewVersion };
    }
    editable(q, body.expectedReviewVersion);
    if ((q.finalReview?.callSummary?.activityId || null) !== body.expectedCallId) fail("CALL_SUMMARY_CHANGED");
    const e = await commercialEvidence(tx, q);
    if (e.service || e.hasFundsOrUncertainty || e.hasSentCommitment || e.hasOutcomeEvidence || await retainedReviewOfferLocked(tx, q))
      fail("Existing commitments remain protected; review ownership does not authorize editing them");
    await setAuditActor(tx, actorId, "Recorded general review call");
    const actor = await tx.query.users.findFirst({ where: eq(users.id, actorId) });
    const at = new Date();
    const actorName = actor?.fullName || actor?.email || null;
    const [activity] = await tx.insert(quoteActivityLog).values({
      quoteId, actorId, actorName, actorType: "admin", actionType: "quote.manual_activity",
      description: "Recorded general review call", createdAt: at,
      metadata: { source: "guided_review_call", key: body.key, requestHash: hash(body), operation: "record",
        type: "call", classification: "commercial", channel: "phone", outcome: "recorded",
        notes: body.text, occurredAt: at.toISOString(), customerId: q.userId || q.leadCustomerId || null,
        policyEvidence: false },
    }).returning();
    const callSummary = { activityId: activity.id, text: body.text, actorId, actorName, recordedAt: at.toISOString() };
    await tx.update(quotes).set({ finalReview: { ...q.finalReview, callSummary }, updatedAt: at }).where(eq(quotes.id, quoteId));
    return { callSummary, quoteReviewVersion: q.quoteReviewVersion };
  });
}
/** Shared by every controlled reopening path. Never move received money to another revision. */
export async function finalOfferRetirementHolds(tx: any, q: any): Promise<ReopenHold[]> {
  const holds: ReopenHold[] = [];
  // Read authoritative stored links, never the customer-safe read projection:
  // that projection deliberately hides URLs when readiness is unavailable.
  const rows = await tx.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, q.id));
  for (const o of rows) {
    const state = await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) });
    if (state?.supersededAt) continue;
    const hold = (code: ReopenHold["code"], canReconcile?: boolean) => holds.push({ code, offerId: o.id, version: o.version, canReconcile });
    const unresolved = ["sending", "review"].includes(state?.deliveryState);
    if (unresolved) hold("delivery");
    const paymentRequest = state?.paymentBinding?.paymentRequest || o.paymentRequest;
    const managed = await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.offerRevisionId, o.id) });
    if (managed && !managed.dryRun && managed.expiresAt > new Date() && managed.providerState !== "EXPIRED") {
      const op = await tx.query.tokuOperations.findFirst({ where: and(eq(tokuOperations.linkId, managed.id), eq(tokuOperations.kind, "create")) });
      if (managed.providerSessionId || !op || op.attempts > 0 || !["approval_required", "pending"].includes(op.state))
        hold("managed");
      // The quote lock makes any later worker eligibility check reject this
      // superseded revision. No provider claim has existed on this branch.
    }
    if (!managed && (paymentRequest?.hostedUrl || o.paymentRequest?.hostedUrl) && !state?.deactivationEvidence)
      hold("external", !!state && !unresolved);
    if (o.snapshot && !state) hold("evidence");
  }
  return holds;
}
export async function supersedeFinalOffers(tx: any, q: any) {
  const e = await commercialEvidence(tx, q);
  if (e.hasFundsOrUncertainty || e.service) fail("Financial or service obligations require reconciliation before reissue");
  const holds = await finalOfferRetirementHolds(tx, q);
  const messages = {
    delivery: "Unresolved send requires provider reconciliation before revision",
    managed: "Finance must expire/reconcile the managed payment operation before revision",
    external: "Verify external link deactivation or record explicit manual reconciliation before revision",
    evidence: "Frozen offer retirement evidence is missing; reconcile before revision",
  };
  if (holds.length) fail(messages[holds[0].code as keyof typeof messages]);
  const rows = await tx.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, q.id));
  for (const o of rows) {
    const state = await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) });
    if (state?.supersededAt) continue;
    if (state) await tx.update(quoteFinalOfferStates).set({ supersededAt: new Date(), updatedAt: new Date() })
      .where(eq(quoteFinalOfferStates.offerRevisionId, o.id));
  }
}
export async function prepareFinalOffer(quoteId: string, input: unknown, actorId: string,
  imageProvider: typeof prepareRouteImage = prepareRouteImage) {
  // Guided preparation owns its bounded validity; legacy callers still provide a deadline.
  const candidate = input as Record<string, unknown> | null;
  const b = finalOfferInput.parse({ ...candidate, terms: "", exclusions: "", policyVersion: COMMERCIAL_POLICY.version,
    ...(candidate?.guided === true && candidate.deadline === undefined ? { deadline: new Date() } : {}) });
  let route: { binding: string; result: OfferRouteImage } | undefined;
  class NeedRouteImage extends Error {
    constructor(public binding: string, public from: string, public to: string) { super("Prepare route outside transaction"); }
  }
  const prepare = () => inQuoteCommercialTransaction(async tx => {
    let q = await lockFinalQuote(tx, quoteId);
    if (route && route.binding !== hash({ quoteId, review: b.expectedReviewVersion, from: q.fromAddress,
      to: q.toAddress, contact: finalOfferRecipient(q) }))
      fail("El contacto o la ruta cambiaron durante la preparación. Actualiza y revisa antes de continuar; no se sustituirá el destinatario.");
    editable(q, b.expectedReviewVersion);
    if (await retainedReviewOfferLocked(tx, q))
      fail("Existing frozen commitments remain protected; use controlled reopening before replacing an offer");
    const {revalidateQuoteCoverage}=await import("./serviceCoverage");
    await revalidateQuoteCoverage(q,tx);
    if (b.guided && q.finalReview?.sourcingRoute === "manual" && b.manualAgreementId) {
      const authority = await import("./manualSourcing");
      if (b.manualAgreementId !== q.finalReview?.guidedPriceEvidence?.id)
        throw new FinalOfferError("El acuerdo cambió. Revisa el total y la cita guardados antes de preparar.", 409, ["guidedAgreement"]);
      try {
        if (!await authority.currentManualSourcing(tx, q)) {
          await authority.authorizeManualPreparation(tx, q, {
            key: `prepare-agreement:${b.manualAgreementId}`, agreementId: b.manualAgreementId,
            acknowledged: true,
          }, actorId);
        }
      } catch (e) {
        if (e instanceof SourcingError) throw new FinalOfferError(e.message, e.status, ["manualAgreementId"]);
        throw e;
      }
    }
    let sourcing;
    try { sourcing = await requireSourcingForOffer(tx, q); }
    catch (e) { if (e instanceof SourcingError) fail(e.message); throw e; }
    const manual = q.finalReview?.sourcingRoute === "manual"
      ? await (await import("./manualSourcing")).currentManualSourcing(tx, q) : null;
    if (manual && !b.guided) fail("Manual authority requires the exact saved guided agreement");
    requireSavedCustomerPrice(q, b);
    const preparationHash = hash(b.guided
      ? { ...b, ...(!b.deadlineLocal && !b.deadlineOverrideReason && !b.deadlineOverrideEvidence ? { deadline: null, deadlineLocal: null } : {}),
        agreementId: q.finalReview?.guidedPriceEvidence?.id || null } : b);
    const prior = await tx.query.quoteOfferRevisions.findFirst({ where: and(eq(quoteOfferRevisions.quoteId, quoteId),
      eq(quoteOfferRevisions.version, q.priceProposalVersion)) });
    if (prior?.snapshot?.contractMode === "common_policy" && prior.paymentRequest?.preparationHash === preparationHash &&
        prior.deadline && prior.deadline > new Date()) {
      await assertFinalOfferCurrent(tx, q, prior.id);
      return prior;
    }
    const c = await context(tx, q);
    q = c.quote;
    if (!c.calculated || !c.checklist.pricing)
      fail("Confirma el rango vigente con Estimación confirmada en Estimación antes de preparar.");
    if (b.guided && !currentGuidedPriceEvidence(q, c))
      throw new FinalOfferError("Guarda el precio y la fecha del alcance vigente antes de preparar.", 409, ["guidedAgreement"]);
    if (b.guided) {
      const draft = q.finalReview.preparationDraft;
      if (moneyMinor(b.taxes) !== 0n || moneyMinor(b.fees) !== 0n ||
          moneyMinor(b.pricingAgreement?.maneuverAdjustment || "0") !== 0n ||
          moneyMinor(b.baseSubtotal ?? b.subtotal) !== moneyMinor(draft.baseSubtotal) ||
          moneyMinor(b.pricingAgreement?.baseAmount) !== moneyMinor(draft.baseAmount) ||
          b.agreedServiceLocal !== draft.agreedServiceStart || b.serviceTimezone !== draft.serviceTimezone ||
          (b.serviceDisambiguation || "") !== (draft.serviceDisambiguation || "") ||
          (q.finalReview.guidedPriceEvidence.appointmentInstant &&
            new Date(b.agreedServiceStart!).toISOString() !== q.finalReview.guidedPriceEvidence.appointmentInstant) ||
          b.pricingAgreement?.reason !== (draft.pricingReason || ""))
        fail("La preparación debe usar el precio y horario guardados sin impuestos ni cargos separados.");
      if ((b.deadlineLocal || "") !== (draft.deadline || "") ||
          (b.deadlineDisambiguation || "") !== (draft.deadlineDisambiguation || "") ||
          (b.deadlineOverrideReason || "") !== (draft.deadlineOverrideReason || "").trim() ||
          (b.deadlineOverrideEvidence || "") !== (draft.deadlineOverrideEvidence || "").trim())
        fail("La vigencia debe usar los valores guardados del acuerdo.");
    }
    if (c.missing.length || !c.calculated || REVIEW_KEYS.some(k => !c.checklist[k])) {
      const fields = [
        ...REVIEW_KEYS.filter(k => !c.checklist[k]),
      ];
      throw new FinalOfferError(`Complete customer validation and current calculation/approval before finalizing: ${c.missing.join(", ")}`, 409, fields);
    }
    const low = moneyMinor(q.estimatedCost), high = moneyMinor(q.estimatedCostHigh), total = moneyMinor(b.amount);
    if (b.currency !== q.estimatedCurrency || low === null || high === null || total === null)
      fail("Final customer price must use the latest valid calculated currency and range");
    if ((q.finalReview?.fingerprintVersion ?? 1) >= 2 && !b.pricingAgreement)
      fail("Document the exact pricing agreement and its customer-contact evidence before preparing");
    const comparedPrice = b.guided ? moneyMinor(b.pricingAgreement?.baseAmount) : total;
    if (comparedPrice === null || comparedPrice === undefined) fail("Falta el importe del servicio.");
    if ((comparedPrice! < low! || comparedPrice! > high!) && (b.pricingAgreement?.reason?.trim().length || 0) < 10)
      fail("Explain the discount/incentive or additional complexity when the customer total is outside the calculated range");
    if (b.pricingAgreement) {
      const { baseAmount, maneuverAdjustment, reason } = b.pricingAgreement;
      const negative = maneuverAdjustment.startsWith("-");
      const magnitude = moneyMinor(negative ? maneuverAdjustment.slice(1) : maneuverAdjustment)!;
      const exactBase = moneyMinor(baseAmount)! + (negative ? -magnitude : magnitude);
      if (exactBase < 0n || exactBase !== moneyMinor(b.baseSubtotal ?? b.subtotal))
        fail("Base amount plus maneuver adjustment must equal the exact base subtotal, excluding add-ons");
      if (!b.guided && reason.trim().length < 10)
        fail("Pricing agreement requires documented justification");
    }
    let breakdown;
    if (c.ancillary.selected.length) {
      if (b.currency !== q.estimatedCurrency)
        fail("Configured add-ons must use the quote currency");
      if (b.baseSubtotal === undefined) fail("Explicit base subtotal and reviewed add-on breakdown are required");
      breakdown = ancillaryBreakdown(c.ancillary.selected, b.currency, b.baseSubtotal!, b.addOnAmounts || {});
      if (breakdown.subtotal !== (await import("@shared/quoteFinance")).decimalMoney((await import("@shared/quoteLifecycle")).moneyMinor(b.subtotal)!))
        fail("Proposed subtotal must equal base subtotal plus add-ons exactly once. Review taxes, fees and final total explicitly.");
    } else if (b.addOnAmounts && Object.keys(b.addOnAmounts).length) fail("No selected add-ons match the supplied amounts");
    await supersedeFinalOffers(tx, q);
    if (b.policyVersion !== COMMERCIAL_POLICY.version || !b.agreedServiceStart || !b.serviceTimezone)
      fail("Select the approved commercial policy and explicitly agreed service instant/timezone");
    let pickup: Awaited<ReturnType<typeof configuredAppointmentCity>>;
    let destination: Awaited<ReturnType<typeof configuredAppointmentCity>>;
    let serviceStart!: Date;
    try {
      const reviewed = q.finalReview?.preparationDraft;
      if (!reviewed?.originCityId || !reviewed?.destinationCityId)
        fail("Save and validate both configured cities in the review before preparing an appointment. Check Settings → Cities if needed.");
      if (b.originCityId && reviewed?.originCityId && b.originCityId !== reviewed.originCityId ||
          b.destinationCityId && reviewed?.destinationCityId && b.destinationCityId !== reviewed.destinationCityId)
        fail("Save and review the changed origin/destination city selection before preparing an offer");
      pickup = await configuredAppointmentCity(tx, b.originCityId || reviewed?.originCityId);
      destination = await configuredAppointmentCity(tx, b.destinationCityId || q.finalReview?.preparationDraft?.destinationCityId);
      if (b.serviceTimezone !== pickup.timezone) fail("Pickup timezone must match the configured origin city; reload city settings");
      serviceStart = resolveAppointmentInput({ local: b.agreedServiceLocal, instant: b.agreedServiceStart,
        timezone: pickup.timezone, disambiguation: b.serviceDisambiguation });
      if (b.deadlineLocal) {
        const deadline = resolveAppointmentInput({ local: b.deadlineLocal, timezone: pickup.timezone,
          disambiguation: b.deadlineDisambiguation });
        if (deadline.getTime() !== b.deadline.getTime()) fail("Deadline and origin-local deadline disagree");
      }
    } catch (error) { fail((error as Error).message); }
    if (sourcing && (serviceStart < sourcing.startsAt || serviceStart >= sourcing.endsAt))
      fail("Agreed customer service start must fall within the selected partner's proposed window");
    const dayProblem = serviceDayProblem(q, serviceStart, b.serviceTimezone!);
    if (dayProblem && !manual) fail(dayProblem);
    const historicalService = pastServiceDate(serviceStart);
    if (historicalService && !historicalCatchup.enabled) fail("La fecha del servicio debe ser futura.");
    // Past appointments may be documented now. Never backdate the actual
    // dispatch or change the expiry of an already frozen customer revision.
    const expires = historicalCatchup.enabled ? Date.now() + 48 * 3600_000 :
      Math.min(Date.now() + 48 * 3600_000, serviceStart.getTime() - 24 * 3600_000);
    if (b.guided && !b.deadlineLocal && !b.deadlineOverrideReason && !b.deadlineOverrideEvidence) {
      if (expires <= Date.now()) throw new FinalOfferError("Servicio urgente: revisa la excepción de vigencia autorizada en Finanzas.", 409, ["deadlineOverrideReason"]);
      b.deadline = new Date(expires);
    }
    if (elapsedDateBlocks(b.deadline) || !historicalCatchup.enabled && b.deadline >= serviceStart)
      fail("La vigencia debe ser posterior al envío y, para servicios futuros, anterior al inicio acordado.");
    if (!historicalCatchup.enabled && b.deadline.getTime() > expires) {
      if (!b.deadlineOverrideReason || !b.deadlineOverrideEvidence) fail("Urgent/extended validity requires explicit supervisor authority, reason and renewed disclosed terms");
      await (await import("./quoteFinance")).requireFinanceAuthority(actorId, "supervisor");
    }
    const [latest] = await tx.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, quoteId)).orderBy(desc(quoteOfferRevisions.version)).limit(1);
    const previousSend = latest ? await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, latest.id) }) : null;
    if (!historicalCatchup.enabled && previousSend?.acceptedAt && latest?.deadline && b.deadline > latest.deadline) {
      await (await import("./quoteFinance")).requireFinanceAuthority(actorId, "supervisor");
      if (!b.deadlineOverrideReason || !b.deadlineOverrideEvidence) fail("Extension requires an authority/reason/evidence record and renewed reviewed terms");
    }
    const version = Math.max(latest?.version || 0, q.priceProposalVersion) + 1;
    const quote = Object.fromEntries(["id", "quoteNumber", "userId", "companyId", "contactName", "contactEmail", "contactPhone", "fromAddress", "toAddress",
      "moveDate", "moveAvailabilityStart", "moveAvailabilityEnd", "preferredMoveDates", "blockedMoveDates", "homeSize",
      "storageOption", "serviceMode", "storageBranchName", "storageBranchAddress", "storageBranchSnapshot",
      "storageExistingAreaM2", "storageExistingHeightM", "storageContractStatus", "storageRentalIntent",
      "needsInsurance", "needsPacking", "needsUnpacking", "needsBox", "clientNotes",
      "fromPlaceId", "toPlaceId", "fromBranchId", "toBranchId", "storageBranchId", "storageBranchBrand",
      "storageMoveType", "storageSizeLabel", "storageSizeM2", "storageSelectedUnitSnapshot", "storageReservationStatus",
      "requiredVehicleWeightKg", "requiredVehicleVolumeM3", "requiredCrewCount"].map(k => [k, (c.quote as any)[k]]));
    const dashboardUrl = finalOfferAccessUrl(q.quoteNumber);
    const attachments = await tx.select({ id: quoteIntakeAttachments.id, fileName: quoteIntakeAttachments.fileName,
      mimeType: quoteIntakeAttachments.mimeType, fileSize: quoteIntakeAttachments.fileSize })
      .from(quoteIntakeAttachments).where(and(eq(quoteIntakeAttachments.quoteId, q.id), eq(quoteIntakeAttachments.status, "ready")));
    const snapshot = JSON.parse(JSON.stringify({ quote, attachments, inventory: c.inventory, services: c.services, addOns: c.addOns,
      calculationSummary: q.finalReview?.calculation?.summary || null,
      ...(c.estimateEvidence?.applicability.range ? { estimateEvidence: c.estimateEvidence } : {}),
      // Internal linkage only. Partner compensation is never copied to customer price/PDF.
      ...(sourcing ? { sourcingCommitmentId: sourcing.id } : {}),
      ...(manual ? { manualSourcingAuthorityId: manual.id,
        fulfillment: { version: 1, mode: "deferred_mover", mover: "pending", resources: "not_reserved", serviceEnd: null } } : {}),
      ...(breakdown ? { ancillaryBreakdown: breakdown, ancillaryReview: c.ancillary.selected } : {}),
      details: c.details, terms: b.terms, exclusions: b.exclusions, subtotal: b.subtotal, taxes: b.taxes, fees: b.fees,
      ...(b.guided ? { taxInclusiveTotal: true, pricingConsiderationsInternal: true, guidedPreparationHash: hash(q.finalReview.preparationDraft),
        guidedAgreementId: q.finalReview.guidedPriceEvidence.id,
        guidedSourcingVersion: q.sourcingVersion } : {}),
      ...(b.pricingAgreement ? { pricingAgreement: b.pricingAgreement } : {}),
      editorial: await loadEditorial("reviewed_final_quote", tx),
      communicationVersion: 6, contractMode: "common_policy", customerDashboardUrl: dashboardUrl, policyVersion: b.policyVersion, paymentPolicy: COMMERCIAL_POLICY,
      ...(historicalCatchup.enabled ? { dateCatchup: { version: 1, preparedAt: new Date().toISOString() } } : {}),
      agreedServiceStart: serviceStart.toISOString(), serviceTimezone: b.serviceTimezone,
      ...(historicalService ? { historicalService: { version: 1, preparedAt: new Date().toISOString(),
        serviceDate: serviceStart.toISOString(), validityBasis: "48h_from_preparation" } } : {}),
      appointmentContext: { version: 1, pickup: { ...pickup!, local: b.agreedServiceLocal || null,
        disambiguation: b.serviceDisambiguation || null }, destination: destination!,
        deliveryAppointment: null, financialTimezone: pickup!.timezone },
      ...(!historicalCatchup.enabled && b.deadline.getTime() > expires ? { deadlineOverride: { reason: b.deadlineOverrideReason, evidence: b.deadlineOverrideEvidence, actorId } } : {}),
      ...(!historicalCatchup.enabled && previousSend?.acceptedAt && latest?.deadline && b.deadline > latest.deadline
        ? { renewalAuthorization: { actorId, reason: b.deadlineOverrideReason, evidence: b.deadlineOverrideEvidence } } : {}),
      paymentRequirement: "full_payment", reviewVersion: q.quoteReviewVersion,
      contactDataOnly: q.finalReview?.contactDataOnly === true,
      fingerprintVersion: q.finalReview?.fingerprintVersion || 1, fingerprints: c.fingerprints }));
    const routeBinding = hash({ quoteId, review: b.expectedReviewVersion, from: quote.fromAddress,
      to: quote.toAddress, contact: finalOfferRecipient(quote) });
    if (route && route.binding !== routeBinding) fail("La revisión cambió durante la preparación de la imagen. Revisa y vuelve a preparar.");
    if (!route && (routeImagesEnabled() || imageProvider !== prepareRouteImage))
      throw new NeedRouteImage(routeBinding, quote.fromAddress, quote.toAddress);
    snapshot.routeImage = route?.result || { state: "unavailable", reason: "disabled" };
    snapshot.presentation = finalOfferPresentation({ snapshot, version, amount: b.amount, currency: b.currency, deadline: b.deadline });
    const paymentRequest = { id: randomUUID(), quoteId, amount: b.amount, currency: b.currency,
      method: b.paymentProvider === "toku" ? "toku_pending" : b.hostedUrl ? "hosted_link" : b.paymentInstructions ? "authorized_existing" : "no_link",
      preparationHash, authorization: b.paymentAuthorization,
      instructions: b.paymentInstructions, hostedUrl: b.hostedUrl, linkVerification: b.linkVerification,
      enforcement: "application_only", expiry: b.deadline.toISOString() };
    await audit(tx, q, actorId, "quote.final_offer_prepared", { version, policyVersion: b.policyVersion });
    const [offer] = await tx.insert(quoteOfferRevisions).values({ quoteId, version, amount: b.amount, currency: b.currency,
      terms: b.terms, paymentTerms: b.paymentInstructions, deadline: b.deadline, sentBy: actorId,
      snapshot, paymentRequest, preparedAt: new Date() }).returning();
    const [pdfEs, pdfEn] = await Promise.all([finalOfferPdf(offer, "es"), finalOfferPdf(offer, "en")]);
    await tx.insert(quoteFinalOfferStates).values({ quoteId, offerRevisionId: offer.id,
      sendKey: `final-offer:${offer.id}`, pdfEs: pdfEs.toString("base64"), pdfEn: pdfEn.toString("base64") });
    await recordDossierEntry(tx, { quote: q, source: "final_offer", sourceId: offer.id,
      actorId, section: "preview", operation: "generation", system: true,
      binary: { bytes: pdfEs, mimeType: "application/pdf" },
      variants: { es: { bytes: pdfEs, mimeType: "application/pdf" }, en: { bytes: pdfEn, mimeType: "application/pdf" } } });
    const [preparedQuote] = await tx.update(quotes).set({ priceProposalAmount: b.amount, priceProposalCurrency: b.currency, priceProposalVersion: version,
      priceProposalNote: b.terms, priceProposedAt: null, priceProposedBy: actorId,
      priceClientResponse: null, priceClientRespondedAt: null, priceClientChangeRequest: null, updatedAt: new Date() }).where(eq(quotes.id, quoteId)).returning();
    if (manual) await (await import("./manualSourcing")).bindManualSourcingOffer(tx, preparedQuote, manual, offer, actorId);
    return offer;
  });
  try { return await prepare(); }
  catch (error) {
    if (!(error instanceof NeedRouteImage)) throw error;
    // The transaction has rolled back; no provider call holds the quote lock.
    let result: OfferRouteImage;
    try { result = await imageProvider(error.from, error.to); }
    catch { result = { state: "unavailable", reason: "unavailable" }; }
    route = { binding: error.binding, result };
    return prepare(); // All authority/contact/price/currentness checks run again.
  }
}
export async function assertFinalOfferCurrent(tx: any, q: any, offerId: string) {
  const o = await tx.query.quoteOfferRevisions.findFirst({ where: and(eq(quoteOfferRevisions.id, offerId), eq(quoteOfferRevisions.quoteId, q.id)) });
  const s = await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, offerId) });
  if (o?.snapshot && !s?.acceptedAt) assertFinalOfferContact(q, o);
  const window = await tx.query.quoteOfferPaymentWindows.findFirst({ where: eq(quoteOfferPaymentWindows.offerRevisionId, offerId) });
  if (!s?.acceptedAt) {
    if (o?.snapshot?.contractMode !== "common_policy")
      fail("Esta preparación conserva condiciones personalizadas archivadas. Prepara una nueva revisión con la política común antes de enviar.");
    if (q.sourcingRequired && !o?.snapshot?.sourcingCommitmentId && !o?.snapshot?.manualSourcingAuthorityId)
      fail("This prepared offer predates partner selection. Prepare a new reviewed revision.");
    try { await requireSourcingForOffer(tx, q, o?.snapshot?.sourcingCommitmentId, o?.snapshot?.manualSourcingAuthorityId, o?.id); }
    catch (e) { if (e instanceof SourcingError) fail(e.message); throw e; }
    requireSavedCustomerPrice(q, { ...o?.snapshot, amount: o?.amount, currency: o?.currency },
      o?.snapshot?.contractMode !== "common_policy");
  }
  const windowUsable = window && (["application_only", "external_unverified"].includes(window.deactivationStatus) ||
    historicalCatchup.enabled && window.deactivationStatus === "expired_external_reconciliation_required" &&
      !outgoingOffer(o, s).paymentRequest?.hostedUrl);
  if (s?.acceptedAt && (!window || elapsedDateBlocks(window.expiresAt) || !windowUsable ||
      await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, q.id) })))
    fail("Payment window is expired, closed, missing or pending cancellation");
  if (!o?.snapshot || !s) fail("Falta la preparación de esta revisión. Prepara la cotización antes de enviar.");
  if (s.supersededAt || q.priceProposalVersion !== o.version)
    fail("Esta revisión fue reemplazada. Abre la revisión actual antes de enviar.");
  if (elapsedDateBlocks(o.deadline!))
    fail("La vigencia de esta revisión terminó. Prepara una nueva revisión para enviar; la fecha histórica del servicio puede conservarse.");
  if (!["under_review", "sent", "confirmed"].includes(q.commercialStage))
    fail("El estado comercial actual no permite enviar. Revisa el estado de la cotización antes de continuar.");
  // Once sent, catalog edits cannot change the financial/scope commitment.
  // Old snapshots never acquire a newly inferred ancillary charge or fingerprint.
  const c = await context(tx, q, s.acceptedAt || !o.snapshot.ancillaryReview ? o.snapshot : undefined);
  if (!s.acceptedAt) {
    // Legacy unsent snapshots may retain old fingerprint compatibility, but
    // they never turn an automatic historical pricing check into manual approval.
    const approvalContext = c.estimateEvidence ? c : await context(tx, q);
    if (!approvalContext.calculated || !approvalContext.checklist.pricing)
      fail("Quote details changed: confirma el rango vigente con Estimación confirmada en Estimación antes de enviar.");
  }
  if (!s.acceptedAt && o.snapshot.estimateEvidence?.applicability.evidenceId !==
      c.estimateEvidence?.applicability.evidenceId)
    fail("Quote details changed: range evidence changed; prepare a new reviewed revision");
  if (!s.acceptedAt && o.snapshot.taxInclusiveTotal && !guidedOfferCurrent(q, c, o))
    fail("El precio, la fecha o la asignación cambiaron; prepara una nueva revisión antes de enviar.");
  if (s.acceptedAt) {
    // The sent recipient is contractual evidence, not today's mutable contact.
    // All other scope comparisons and payment-window protections remain active.
    c.fingerprints.contact = o.snapshot.fingerprints.contact;
  }
  if (canonical(c.fingerprints) !== canonical(o.snapshot.fingerprints)) fail("Quote details changed; prepare a new reviewed revision");
  if (!s.acceptedAt && (c.missing.length || !c.calculated || REVIEW_KEYS.some(key => !c.checklist[key])))
    fail("Recheck the current review sections and calculation before sending");
  return { offer: o, state: s };
}
const escape = (v: any) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
export function assertFinalOfferContact(q: any, offer: any, binding?: RecipientBinding) {
  const frozen = finalOfferRecipient(offer.snapshot?.quote);
  if (canonical(finalOfferRecipient(q)) !== canonical(frozen) ||
      binding && canonical(binding) !== canonical(frozen))
    fail("Quote details changed: el contacto cambió respecto a la revisión o confirmación. Actualiza y revisa el contacto por el flujo autorizado antes de continuar; no se sustituirá el destinatario.");
  return frozen;
}
export function finalOfferAccessUrl(reference: string | null | undefined) {
  if (!reference?.trim()) fail("Falta el folio público. Revisa la cotización antes de preparar el acceso.");
  return `${new URL(finalOfferDashboardUrl("")).origin}/quote-access?reference=${encodeURIComponent(reference!)}`;
}
export function finalOfferDashboardUrl(quoteId: string) {
  let origin: URL;
  try { origin = new URL(process.env.APP_URL || ""); }
  catch { throw new FinalOfferError("Configure the approved APP_URL before preparing customer dashboard links", 409); }
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.search || origin.hash ||
    origin.pathname !== "/")
    throw new FinalOfferError("APP_URL must be an approved HTTPS application origin", 409);
  return `${origin.origin}/dashboard/quotes/${encodeURIComponent(quoteId)}`;
}
export function finalOfferMessage(o: any, language: "es" | "en") {
  return renderFinalOfferPreview(o, deliveryLanguage(language));
}
export function renderFinalOfferPreview(o: any, language: "es" | "en") {
  if (o.snapshot?.communicationVersion === 6) return visualFinalOfferEmailV6(o);
  if (o.snapshot?.communicationVersion === 5) return visualFinalOfferEmail(o);
  if ((o.snapshot?.communicationVersion || 1) < 4) return legacyFinalOfferEmail(o, language);
  const es = language === "es";
  const snapshot = o.snapshot || {};
  const paymentRequest = o.paymentRequest || {};
  if (es) {
    if (snapshot.contractMode !== "common_policy") {
      requireSpanish(snapshot.terms, "términos");
      requireSpanish(snapshot.exclusions, "exclusiones");
    }
    if (paymentRequest.hostedUrl && paymentRequest.instructions) requireSpanish(paymentRequest.instructions, "instrucciones de pago");
  }
  const quote = snapshot.quote || {};
  const inventory = Array.isArray(snapshot.inventory) ? snapshot.inventory : null;
  const scopeUnits = inventory
    ? inventory.reduce((sum: number, item: any) => sum + (Number(item.quantity) || 0), 0) : null;
  const scopeServices = [...(snapshot.services || []), ...(snapshot.addOns || [])]
    .map((item: any) => es ? item.nameEs || item.name : item.name || item.nameEs).filter(Boolean).join(", ");
  const pickup = snapshot.appointmentContext?.pickup || { timezone: snapshot.serviceTimezone };
  const reference = quote.quoteNumber || o.quoteId || "";
  const nl = (value: unknown) => escape(value).replace(/\n/g, "<br>");
  const intro = editorialText(snapshot.editorial, language, "intro");
  const closing = editorialText(snapshot.editorial, language, "closing");
  const guided = snapshot.communicationVersion >= 3;
  const inventoryRows = inventory?.map((item: any) => `<li style="padding:3px 0;color:#24152E">${escape(item.itemName || item.name || (es ? "Artículo" : "Item"))} <span style="color:#62576A">· ${escape(item.quantity)} ${es ? "unidades" : "units"}</span></li>`).join("") || "";
  const storageDetails = [
    quote.storageBranchName,
    quote.storageBranchAddress,
    quote.storageSizeLabel,
    quote.storageSizeM2 ? `${quote.storageSizeM2} m²` : "",
    quote.storageExistingAreaM2 ? `${quote.storageExistingAreaM2} m² × ${quote.storageExistingHeightM || "—"} m` : "",
  ].filter(Boolean).map(escape).join(" · ");
  const hostedPayment = Boolean(paymentRequest.hostedUrl);
  const dashboard = guided && snapshot.customerDashboardUrl
    ? `<p style="margin:0 0 8px">${emailButton(snapshot.customerDashboardUrl, es ? "Abrir mi cotización" : "Open my quote")}</p><p style="margin:0 0 20px;color:#62576A;font-size:13px">${es ? "Requiere iniciar sesión como cliente autorizado. Contacto de esta revisión" : "Authorized customer sign-in required. This revision's contact"}: ${escape(quote.contactName)} · ${escape(quote.contactEmail)} · ${escape(quote.contactPhone)}</p>`
    : "";
  return emailFrame(`${intro ? `<p style="margin:0 0 18px">${nl(intro)}</p>` : ""}<h1 style="margin:0 0 8px;color:#4E2069;font-size:28px;line-height:1.2">${es ? "Tu cotización final" : "Your final quote"}</h1>
    <p style="margin:0 0 22px;color:#62576A">${es ? "Una revisión para consultar y responder; no confirma una reserva." : "A reviewed quotation to consider and reply to; it does not confirm a booking."}</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:0 0 24px;background:#F4EFF7;border-left:4px solid #FF6C00;border-radius:8px">
      <tr><td style="padding:18px 20px">
        <div style="color:#62576A;font-size:12px;letter-spacing:.06em;text-transform:uppercase">${snapshot.taxInclusiveTotal
          ? (es ? "Total final · impuestos incluidos" : "Final total · taxes included")
          : (es ? "Importe exacto · referencia · revisión" : "Exact amount · reference · revision")}</div>
        <div style="margin-top:5px;color:#4E2069;font-size:28px;line-height:1.2;font-weight:700;overflow-wrap:anywhere">${escape(o.amount)} ${escape(o.currency)}</div>
        <div style="margin-top:10px;color:#24152E">${es ? "Referencia" : "Reference"}: <strong>${escape(reference)}</strong></div>
        <div style="margin-top:3px;color:#24152E">${es ? "Revisión" : "Revision"}: <strong>v${escape(o.version)}</strong></div>
      </td></tr>
    </table>
    <h2 style="margin:0 0 12px;color:#4E2069;font-size:18px">${es ? "Ruta y servicio acordados" : "Agreed route and service"}</h2>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:0 0 22px">
      <tr><td style="padding:9px 12px 3px;background:#F4EFF7;color:#62576A;font-size:13px">${es ? "Origen" : "Origin"}</td></tr><tr><td style="padding:0 12px 10px;background:#F4EFF7;color:#24152E;overflow-wrap:anywhere">${escape(quote.fromAddress)}</td></tr>
      <tr><td style="padding:9px 12px 3px;background:#F4EFF7;color:#62576A;font-size:13px">${es ? "Destino" : "Destination"}</td></tr><tr><td style="padding:0 12px 10px;background:#F4EFF7;color:#24152E;overflow-wrap:anywhere">${escape(quote.toAddress)}</td></tr>
      ${guided ? `<tr><td style="padding:9px 12px 3px;background:#F4EFF7;color:#62576A;font-size:13px">${es ? "Bodega" : "Storage"}</td></tr><tr><td style="padding:0 12px 10px;background:#F4EFF7;color:#24152E;overflow-wrap:anywhere">${storageDetails || escape(quote.storageBranchName || (es ? "No aplica" : "Not applicable"))}</td></tr>` : ""}
      <tr><td style="padding:9px 12px 3px;background:#F4EFF7;color:#62576A;font-size:13px">${es ? "Servicio · hora local del origen" : "Service · origin local time"}</td></tr><tr><td style="padding:0 12px 10px;background:#F4EFF7;color:#24152E">${escape(formatAppointment(snapshot.agreedServiceStart, pickup, language))}</td></tr>
      ${snapshot.fulfillment?.mode === "deferred_mover" ? `<tr><td style="padding:9px 12px;background:#F4EFF7;color:#62576A">${es ? "Mover pendiente de asignación. Flota y personal no reservados; hora de término no acordada." : "Mover assignment pending. Fleet and personnel are not reserved; service end time is not agreed."}</td></tr>` : ""}
      <tr><td style="padding:9px 12px 3px;background:#F4EFF7;color:#62576A;font-size:13px">${es ? "Vigencia · hora local del origen" : "Valid until · origin local time"}</td></tr><tr><td style="padding:0 12px 12px;background:#F4EFF7;color:#24152E">${escape(formatAppointment(o.deadline, pickup, language))}</td></tr>
    </table>
    <h2 style="margin:0 0 8px;color:#4E2069;font-size:18px">${es ? "Alcance de esta revisión" : "This revision's scope"}</h2>
    <div style="margin:0 0 22px;padding:14px 16px;border:1px solid #D9D0DF;border-radius:8px">
      ${scopeUnits === null
        ? `<p style="margin:0 0 8px">${es ? "Consulta el inventario y el alcance acordados en el PDF de esta revisión." : "See this revision's PDF for the agreed inventory and scope."}</p>`
        : `<p style="margin:0 0 8px;color:#4E2069;font-weight:600">${escape(scopeUnits)} ${es ? "unidades de inventario" : "inventory units"}</p><ul style="margin:0 0 12px;padding-left:20px">${inventoryRows}</ul>`}
      ${scopeServices ? `<p style="margin:0 0 8px"><strong>${es ? "Servicios y complementos" : "Services and add-ons"}:</strong> ${escape(scopeServices)}</p>` : ""}
      ${guided ? `<p style="margin:0 0 8px"><strong>${es ? "Recursos estimados, no reservados" : "Estimated resources, not reserved"}:</strong> ${escape(snapshot.calculationSummary?.truckCount ?? "—")} ${es ? "camiones" : "trucks"} · ${escape(snapshot.calculationSummary?.loaders ?? quote.requiredCrewCount ?? "—")} ${es ? "cargadores" : "loaders"} · ${escape(snapshot.calculationSummary?.hours ?? "—")} h · ${escape(snapshot.calculationSummary?.volumeM3 ?? quote.requiredVehicleVolumeM3 ?? "—")} m³ · ${escape(snapshot.calculationSummary?.weightKg ?? quote.requiredVehicleWeightKg ?? "—")} kg</p>
        ${(snapshot.ancillaryBreakdown?.lines || []).map((line: any) => `<p style="margin:0 0 6px">${escape(es ? line.nameEs || line.name : line.name)}: ${(line.itemLines || []).map((item: any) => `${escape(item.quantity)} × ${escape(es ? item.nameEs || item.name : item.name)}`).join("; ") || escape(line.quantity || 1)}</p>`).join("")}` : ""}
      ${snapshot.details?.specialRequirements ? `<p style="margin:8px 0 0"><strong>${es ? "Requisitos acordados" : "Agreed requirements"}:</strong> ${nl(snapshot.details.specialRequirements)}</p>` : ""}
    </div>
    ${snapshot.contractMode === "common_policy" ? "" : `<h2 style="margin:0 0 8px;color:#4E2069;font-size:18px">${es ? "Términos aprobados" : "Approved terms"}</h2>
    <div style="margin:0 0 18px;padding:14px 16px;background:#F4EFF7;border-radius:8px;overflow-wrap:anywhere">${nl(snapshot.terms)}</div>
    <h2 style="margin:0 0 8px;color:#4E2069;font-size:18px">${es ? "Exclusiones" : "Exclusions"}</h2>
    <div style="margin:0 0 22px;padding:14px 16px;border:1px solid #D9D0DF;border-radius:8px;overflow-wrap:anywhere">${nl(snapshot.exclusions)}</div>`}
    <h2 style="margin:0 0 8px;color:#4E2069;font-size:18px">${es ? "Pago y confirmación" : "Payment and confirmation"}</h2>
    <p style="margin:0 0 12px">${es ? "El pago verificado del 100% en la moneda cotizada y la aceptación expresa de esta revisión son necesarios para confirmar. Esta cotización no es una reserva. Responder con aceptación o enviar un comprobante no confirma el servicio." : "Verified payment of 100% in the quoted currency and explicit acceptance of this revision are required to confirm. This quotation is not a booking. Replying with acceptance or sending a receipt does not confirm the service."}</p>
    ${hostedPayment && paymentRequest.instructions ? `<p style="margin:0 0 12px">${nl(paymentRequest.instructions)}</p>` : ""}
    ${hostedPayment ? `<p style="margin:0 0 12px">${emailButton(paymentRequest.hostedUrl, es ? "Abrir enlace de pago" : "Open payment link")}</p>` : `<p style="margin:0 0 12px">${nl(separatePaymentLinkText(language))}</p>`}
    <p style="margin:0 0 20px;padding:14px 16px;background:#F4EFF7;border-left:3px solid #FF6C00;color:#4E2069;font-size:14px">${escape(paymentPolicyText(language))}</p>
    ${dashboard}
    <p style="margin:0 0 18px">${es ? "Responde a este correo para dejar constancia de tu aceptación de esta revisión; la aceptación no sustituye el pago verificado." : "Reply to this email to record your acceptance of this revision; acceptance does not replace verified payment."}</p>
    <p style="margin:0;padding-top:14px;border-top:1px solid #D9D0DF;color:#62576A;font-size:14px;overflow-wrap:anywhere">${es
      ? `El PDF adjunto corresponde a la referencia ${escape(reference)}, revisión v${escape(o.version)}. Es el documento de esta oferta y conserva el mismo importe, alcance, horario, ${snapshot.contractMode === "common_policy" ? "y política comercial común" : "términos y exclusiones"}. Consulta ese PDF y verifica la vigencia antes de proceder.`
      : `The attached PDF is for reference ${escape(reference)}, revision v${escape(o.version)}. It is the document for this offer and preserves the same amount, scope, timing, ${snapshot.contractMode === "common_policy" ? "and common commercial policy" : "terms and exclusions"}. Consult that PDF and check its validity before proceeding.`}</p>${closing ? `<p style="margin:18px 0 0">${nl(closing)}</p>` : ""}`, language);
}
export function finalOfferSubject(o: any, language: "es" | "en" = "es") {
  return `${language === "es" ? "Cotización final" : "Final quote"} ${o.snapshot.quote.quoteNumber || o.quoteId} · v${o.version} — ${o.amount} ${o.currency}`.replace(/[\r\n]/g, " ");
}
export function finalOfferText(html: string) {
  return safeMailText(html.replace(/<\/(?:p|h1|td)>/g, "\n").replace(/<br\s*\/?>/g, "\n"));
}
type Transport = typeof sendAutomatedSupportEmail;
async function recordAcceptance(tx: any, q: any, o: any, s: any, actorId: string, messageId: string, reconciled = false) {
  const now = new Date();
  // Freeze on first durable success. Preserve any earlier deadline already
  // disclosed in the immutable PDF; network latency must never extend terms.
  const start = new Date(o.snapshot.agreedServiceStart);
  const deadline = o.snapshot.deadlineOverride || o.snapshot.historicalService || o.snapshot.dateCatchup ? new Date(o.deadline) :
    new Date(Math.min(paymentDeadline(now, start).getTime(), new Date(o.deadline).getTime()));
  if (elapsedDateBlocks(deadline, now)) fail("Disclosed deadline elapsed before provider acceptance; reconcile and reissue");
  await tx.insert(quoteOfferPaymentWindows).values({ quoteId: q.id, offerRevisionId: o.id,
    sentAt: now, expiresAt: deadline, serviceStart: start, timezone: o.snapshot.serviceTimezone, policy: o.snapshot.paymentPolicy,
    deactivationStatus: outgoingOffer(o, s).paymentRequest.hostedUrl ? "external_unverified" : "application_only" })
    .onConflictDoNothing({ target: quoteOfferPaymentWindows.offerRevisionId });
  await tx.update(quoteFinalOfferStates).set({ deliveryState: "accepted", acceptedAt: now,
    providerEvidence: { messageId, recipient: o.snapshot.quote.contactEmail, offerRevisionId: o.id, sendKey: s.sendKey,
      channel: "email", language: s.deliveryLanguage,
      pdfHash: hash(outgoingPdf(s, s.deliveryLanguage === "en" ? "en" : "es")),
      bindingHash: s.paymentBinding ? hash(s.paymentBinding) : null }, updatedAt: now })
    .where(eq(quoteFinalOfferStates.offerRevisionId, o.id));
  await tx.insert(quoteCustomerDecisions).values({ quoteId: q.id, offerRevisionId: o.id, decision: "offer_sent", deliveryKey: hash(s.sendKey), actorId, note: "Provider accepted; delivery/read not established" });
  await audit(tx, q, actorId, "quote.offer_sent", { offerRevisionId: o.id, providerAccepted: true, delivered: false,
    acceptanceSource: reconciled ? "reconciliation" : "send" });
  await tx.update(quotes).set({ commercialStage: "sent", workflowStatus: "sent", priceProposedAt: now,
    finalReview: { ...q.finalReview, manualSendConfirmationRequired: true }, updatedAt: now }).where(eq(quotes.id, q.id));
  return { state: "accepted" };
}
/** Local reconciliation only. A staff assertion never substitutes for provider evidence. */
export async function reconcileFinalOffer(quoteId: string, offerId: string, actorId: string) {
  return db.transaction(async tx => {
    const q = await lockFinalQuote(tx, quoteId);
    const { offer: o, state: s } = await assertFinalOfferCurrent(tx, q, offerId);
    if (s.acceptedAt) return { state: "accepted" };
    const result = await inboxPool.query(`SELECT m.* FROM support_email_messages m
      JOIN support_tickets t ON t.id=m.ticket_id WHERE m.mailbox_id=$1 AND m.dispatch_environment=$2
      AND m.intent_key LIKE $3 AND m.state IN ('accepted','review','sending') AND t.quote_id=$4`,
      [sharedMailboxKey, inboxEnvironment(), `%:${fingerprint(s.sendKey)}`, q.id]);
    const expectedPdf = outgoingPdf(s, s.deliveryLanguage === "en" ? "en" : "es");
    const message = result.rows.find((m: any) => canonical(m.to_addresses) === canonical([o.snapshot!.quote.contactEmail]) &&
      m.attachments?.some((a: any) => a.mimeType === "application/pdf" && a.data === expectedPdf));
    if (!message) fail("No durable provider acceptance found for this exact revision and recipient. Remains unresolved; do not resend");
    if (message.state !== "accepted" || !message.provider_id) {
      // A Gmail send can be durable even if the shared inbox transaction rolled
      // back. Match both the retained intent hash and provider response, never
      // dispatch or infer success from the mere existence of an operation.
      const result = await tx.execute(sql`SELECT provider_id FROM delivery_operations
        WHERE key=${message.intent_key} AND provider='gmail' AND state='accepted'
        AND payload_hash=${fingerprint({ hash: message.payload_hash })}`);
      let provider: any;
      try { provider = JSON.parse((result as any).rows[0]?.provider_id || "null"); } catch {}
      if (!provider?.id || !provider?.threadId) fail("No durable provider acceptance found for this exact revision and recipient. Remains unresolved; do not resend");
    }
    return recordAcceptance(tx, q, o, s, actorId, message.id, true);
  });
}
/** Hold the quote lock across provider dispatch: editing/reopening cannot overtake a send. */
export async function sendFinalOffer(quoteId: string, offerId: string, actorId: string, language: "es" | "en", transport: Transport = sendAutomatedSupportEmail, recipientBinding?: RecipientBinding) {
  language = deliveryLanguage(language);
  if (transport === sendAutomatedSupportEmail) {
    const mailbox = await mailboxStatus();
    if (!mailbox.sendReady)
      fail("Email needs setup or is turned off (see Service status in Communication settings); no provider dispatch was attempted");
    if (mailbox.transactionalPolicy !== "allow")
      fail("Customer emails are turned off in Communication settings; no provider dispatch was attempted");
  }
  // Persist an unresolved claim before networking. Crash/timeout remains blocked,
  // not an invitation to generate a new operation identity.
  let prepared: any;
  await db.transaction(async tx => {
    const q = await lockFinalQuote(tx, quoteId);
    const { administrativeUnsent } = await import("./quoteFinance");
    if (administrativeUnsent(q) && (await (await import("./quoteLifecycle")).commercialEvidence(tx, q)).hasFundsOrUncertainty)
      fail("Hay fondos registrados en el avance sin envío. Concílialos antes de enviar o reemplazar la oferta.");
    const candidate = await tx.query.quoteOfferRevisions.findFirst({ where: and(eq(quoteOfferRevisions.id, offerId), eq(quoteOfferRevisions.quoteId, quoteId)) });
    if (candidate) assertFinalOfferContact(q, candidate, recipientBinding);
    const { offer: o, state: s } = await assertFinalOfferCurrent(tx, q, offerId);
    if (s.deactivationEvidence) fail("Payment request was deactivated/reconciled; prepare a new offer");
    if (s.acceptedAt) { prepared = { accepted: true }; return; }
    if (s.deliveryLanguage && ![2, 3, 4, 5, 6].includes(o.snapshot?.communicationVersion))
      fail("Contenido histórico inmutable: prepara una nueva revisión autorizada en español.");
    if (s.deliveryLanguage) assertFrozenSpanish(s.deliveryLanguage);
    const {revalidateQuoteCoverage}=await import("./serviceCoverage");
    await revalidateQuoteCoverage(q,tx);
    if (!(await paymentReadiness(tx, o, s)).dispatchReady) fail("Bind a ready approved payment link before sending: resolve the existing collection hold");
    if (s.deliveryLanguage && s.deliveryLanguage !== language) fail("Retry must keep the original dispatch language and payload");
    if (["sending", "review"].includes(s.deliveryState)) fail("Send outcome unresolved; reconcile with the provider before retrying");
    await audit(tx, q, actorId, "quote.final_offer_send_attempt", { offerRevisionId: offerId, recipientHash: hash(o.snapshot!.quote.contactEmail) });
    await tx.update(quoteFinalOfferStates).set({ deliveryState: "sending", deliveryLanguage: language, updatedAt: new Date() }).where(eq(quoteFinalOfferStates.offerRevisionId, offerId));
    prepared = { offer: o, state: s };
  });
  if (prepared.accepted) return { state: "accepted" };
  try {
    return await db.transaction(async tx => {
      const q = await lockFinalQuote(tx, quoteId);
      const { offer: o, state: s } = await assertFinalOfferCurrent(tx, q, offerId);
      assertFinalOfferContact(q, o, recipientBinding);
      const {revalidateQuoteCoverage}=await import("./serviceCoverage");
      await revalidateQuoteCoverage(q,tx);
      if (!(await paymentReadiness(tx, o, s)).dispatchReady || s.deactivationEvidence) fail("Payment link is no longer ready");
      const html = finalOfferMessage(outgoingOffer(o, s), language);
      const evidence = await transport(o.snapshot!.quote.contactEmail, finalOfferSubject(o),
        html, { filename: `Cotizacion_final_v${o.version}.pdf`, mimeType: "application/pdf", data: outgoingPdf(s, language) },
        s.sendKey, { policy: "transactional", templateKey: "quote_pdf", quoteId, plainText: finalOfferText(html) });
      if (evidence.state !== "accepted" || !evidence.id) fail("Provider acceptance is unconfirmed");
      return recordAcceptance(tx, q, o, s, actorId, evidence.id);
    });
  } catch (e: any) {
    // Only preflight/explicit 4xx rejection proves no provider acceptance.
    const safe = e instanceof DefinitiveRejection || ["OUTBOUND_PAUSED", "CONTROLLED_TEST_ONLY", "TRANSACTIONAL_POLICY_PAUSED", "MAILBOX_REQUIRED", "HISTORICAL_SOURCE_DENIED", "PRELAUNCH_PAUSED", "SHARED_STORE_REQUIRED"].includes(e.code);
    await db.update(quoteFinalOfferStates).set({ deliveryState: safe ? "failed" : "review", updatedAt: new Date() })
      .where(and(eq(quoteFinalOfferStates.offerRevisionId, offerId), isNull(quoteFinalOfferStates.acceptedAt)));
    throw e;
  }
}
