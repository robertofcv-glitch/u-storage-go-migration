import { and, eq, inArray } from "drizzle-orm";
import { dispatchAssignments, operationalServices, quoteFinalOfferStates, quoteOfferRevisions, sourcingRounds, manualSourcingCommands } from "@shared/schema";
import { commercialEvidence } from "./quoteLifecycle";
import { SourcingError, sourcingHash, sourcingJob } from "./quoteSourcing";

export type FulfillmentReference = { serviceId: string; offerRevisionId: string };

/** Narrow post-payment exception. Never edits an offer, changes route, creates a
 * service, or resolves an existing accepted/operational obligation. */
export async function protectedDirectFulfillment(tx: any, q: any, expected?: FulfillmentReference) {
  const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) });
  const snapshot = service?.snapshot as any;
  const reference = snapshot?.fulfillment;
  const reject = (): never => { throw new SourcingError("Protected manual fulfillment requires the current confirmed deferred-Mover service and exact paid offer; Operations must resolve other obligations"); };
  if (!service || q.workflowMode !== "dispatch" || q.isPartial || q.commercialStage !== "confirmed" ||
      q.finalReview?.sourcingRoute !== "manual" || service.stage !== "confirmed" ||
      service.assignmentId || service.startedAt || service.completedAt || service.cancelledAt ||
      reference?.mode !== "deferred_mover" || !reference.manualSourcingAuthorityId ||
      !reference.offerRevisionId || !snapshot.serviceStart || !snapshot.timezone) return reject();
  if (expected && (expected.serviceId !== service.id || expected.offerRevisionId !== reference.offerRevisionId)) return reject();
  const offer = await tx.query.quoteOfferRevisions.findFirst({ where: and(eq(quoteOfferRevisions.id, reference.offerRevisionId),
    eq(quoteOfferRevisions.quoteId, q.id)) });
  const state = offer && await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, offer.id) });
  const evidence = await commercialEvidence(tx, q);
  const authority = await tx.query.manualSourcingCommands.findFirst({ where: and(
    eq(manualSourcingCommands.id, reference.manualSourcingAuthorityId), eq(manualSourcingCommands.quoteId, q.id),
    eq(manualSourcingCommands.kind, "confirm")) });
  if (!authority || authority.evidence.jobHash !== sourcingHash(await sourcingJob(tx, q)) ||
      !offer || evidence.offer?.id !== offer.id || !evidence.currentSend || !evidence.fullyPaid ||
      state?.deliveryState !== "accepted" || offer.version !== q.priceProposalVersion ||
      offer.snapshot?.fulfillment?.mode !== "deferred_mover" ||
      offer.snapshot?.manualSourcingAuthorityId !== reference.manualSourcingAuthorityId ||
      offer.snapshot?.agreedServiceStart !== snapshot.serviceStart ||
      offer.snapshot?.serviceTimezone !== snapshot.timezone) return reject();
  const assignments = await tx.query.dispatchAssignments.findFirst({ where: and(eq(dispatchAssignments.quoteId, q.id),
    inArray(dispatchAssignments.status, ["proposed", "accepted"])) });
  const round = await tx.query.sourcingRounds.findFirst({ where: and(eq(sourcingRounds.quoteId, q.id), eq(sourcingRounds.current, true)) });
  if (assignments || round) return reject();
  return { serviceId: service.id, offerRevisionId: offer.id, startsAt: snapshot.serviceStart as string, timezone: snapshot.timezone as string };
}
